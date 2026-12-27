import {FIRE_RATE, SHELL_N} from './air';
import {COMMON, VOLUME, WAVE} from './common';
import {FRONT} from './front';
import {PUDDLE} from './ground';
import {COMET} from './paint';
import {SKY} from './sky';
import {RIDGE_GLSL} from '../world/peak';
import {WAVE_CORE, WAVE_SPEED} from '../film/show';

export const FULLSCREEN_VERT = /* glsl */ `
precision highp float;
in vec3 position;
out vec2 vUv;
void main() {
  vUv = position.xy * 0.5 + 0.5;
  gl_Position = vec4(position.xy, 1.0, 1.0);
}`;

/** 贴山薄雾：一层挂在山腰以上的云带，从海上看盖住山脊的一部分，山谷里最浓。q 是视线穿过雾面（z = 196）的位置，返回不透明度 */
export const PEAK_MIST = /* glsl */ `
${RIDGE_GLSL}
float peakMist(vec2 q, out float f) {
  float y = q.y / ridgeAt(q.x);
  vec2 w = vec2(vnoise(q * 0.012 + 5.0), vnoise(q * 0.012 + 31.0)) - 0.5;
  f = fbm2(vec2(q.x * 0.0062 - uTime * 0.035, q.y * 0.021) + w * 1.3);
  // 越高越稀：浓度阈值随高度抬升，雾的上缘自己散成一缕一缕，不会切出一条圆滑的边
  float th = mix(0.30, 0.92, smoothstep(0.62, 1.32, y + 0.35 * (vnoise(q * 0.021 + 77.0) - 0.5)));
  float a = smoothstep(th, th + 0.30, f) * smoothstep(0.34, 0.60, y) * 0.78;
  a = max(a, 0.70 * exp(-max(q.y - 40.0, 0.0) / 70.0) * (0.55 + 0.8 * f));
  // 凌霄阁前面让开，轮廓灯不被雾吃掉
  return sat(a * (1.0 - 0.85 * exp(-pow((q.x + 60.0) / 52.0, 2.0)) * smoothstep(0.80, 0.95, y)));
}
`;

/** 镜像通道里的天空（先画，作为所有未命中光线的背景） */
export const MIRROR_SKY_FRAG = /* glsl */ `
${COMMON}
${WAVE}
${SKY}
uniform mat4 uInvVP;
in vec2 vUv;
layout(location = 0) out vec4 oC;
void main() {
  vec4 p = uInvVP * vec4(vUv * 2.0 - 1.0, 1.0, 1.0);
  vec3 d = normalize(p.xyz / p.w - uEye);
  vec3 c = sky(d, uEye);
  float m = uWave.w > 400.0 ? 1.0 : smoothstep(-1.0, 1.0, waveCoarse(uEye + d * 26.0));
  oC = vec4(mix(vec3(0.42), c, m), 1.0e4);
}`;

/**
 * 合成：屏幕空间环境光遮蔽 + 体积雾步进 + 铅笔素描 + 色彩波前。
 * 输出 0：HDR 彩色世界（alpha = 彩色覆盖率）；输出 1：显示空间的素描画面。
 */
export const COMPOSITE_FRAG = /* glsl */ `
${COMMON}
${VOLUME}
${WAVE}
${FRONT}
${SKY}
${PUDDLE}
${COMET}
uniform sampler2D tC;
uniform sampler2D tG;
uniform mat4 uInvVP;
uniform mat4 uVP;
uniform mat4 uVP0;        // 本子帧时间片起、止时刻的相机
uniform mat4 uVP1;
uniform vec2 uRes;
uniform float uDraw;      // 开场起稿进度 0..1
uniform float uBoil;      // 线条抖动的离散步
uniform float uInk;       // 预爆墨晕半径（米），<0 关闭
uniform vec3 uInkO;       // 墨晕圆心：点燃那一刻颜料核的位置
uniform vec4 uSkyline;    // 天际线光波：x 最近一个八分音的时刻 y 再上一个 z 序号 w 强度
uniform vec4 uFogA;       // x 街巷雾密度 y 开阔雾密度 z 高度衰减 w 散射增益
uniform vec3 uFogCol;
uniform vec4 uFogB;       // 贴地雾颜色 + 厚度（米）
uniform float uFogK;      // 贴地雾浓度
uniform float uShell;     // 波前能量
uniform float uWaveV;     // 波前自身在一个子帧里推进的距离（米）
uniform float uHit;       // 颜料落地瞬间的冲击光
uniform vec4 uShellP[${SHELL_N}]; // 焰火位置 + 起爆时刻
uniform vec4 uShellC[${SHELL_N}]; // 焰火颜色 + 半径
uniform float uFire;      // >0 时计算焰火照亮的烟雾
uniform float uPaper;     // 画纸亮度：城市点燃后人眼适应变暗
in vec2 vUv;
layout(location = 0) out vec4 oC;
layout(location = 1) out vec4 oS;

${PEAK_MIST}
vec3 rayAt(vec2 uv) {
  vec4 p = uInvVP * vec4(uv * 2.0 - 1.0, 1.0, 1.0);
  return normalize(p.xyz / p.w - uEye);
}

/**
 * 时间片内的逐像素抖动。N 个子帧各占快门的 1/N，画面快速移动时相邻子帧之间会留下空隙，
 * 细线和霓虹管就成了一排复制品。这里让每个像素在自己的时间片里再取一个随机时刻 j：
 * 屏幕速度 = 旋转项 + 平移项 / 深度，沿这条线由近到远找到那一刻真正可见的表面。
 * 位移永远不超过一个子帧间距，累积后光轨是连续的。
 */
vec2 snap(vec2 q) { return (floor(clamp(q, vec2(0.0), vec2(0.99999)) * uRes) + 0.5) / uRes; }
vec2 slice(vec2 uv, float j, out vec2 v) {
  vec3 d = rayAt(uv);
  vec4 a = uVP0 * vec4(d, 0.0), b = uVP1 * vec4(d, 0.0);
  vec2 vR = (b.xy / b.w - a.xy / a.w) * 0.5;
  vec3 Q = uEye + d * 4.0;
  a = uVP0 * vec4(Q, 1.0);
  b = uVP1 * vec4(Q, 1.0);
  vec2 vT = ((b.xy / b.w - a.xy / a.w) * 0.5 - vR) * 4.0;
  float z = textureLod(tG, uv, 0.0).z;
  v = vR + vT / z;
  if (length((abs(vR) + abs(vT) * 1.25) * uRes) < 0.6) return uv;
  for (int k = 0; k < 7; k++) {
    float w = 1.25 * (1.0 - float(k) / 7.0);
    w *= w;
    z = textureLod(tG, snap(uv - (vR + vT * w) * j), 0.0).z;
    if (1.0 / z >= w * 0.92) break;
  }
  v = vR + vT / z;
  return snap(uv - v * j);
}

// ───────── 素描 ─────────
float stroke(vec2 q, float ang, float sp, float cover, float aa, float seed) {
  float ca = cos(ang), sa = sin(ang);
  float u = (q.x * ca + q.y * sa) / sp + seed;
  float v = (q.y * ca - q.x * sa) / sp;
  u += (vnoise(vec2(v * 0.045 + seed * 3.0, u * 0.13)) - 0.5) * 2.6;
  float id = floor(u);
  u += (vnoise(vec2(v * 0.21 + id * 5.3, id * 1.7)) - 0.5) * 0.42;
  float f = abs(fract(u) - 0.5);
  float len = vnoise(vec2(v * 0.085 + id * 9.7, id * 3.3 + seed));
  float w = cover * (0.35 + 0.75 * len);
  return smoothstep(w + aa, w - aa, f) * smoothstep(0.16, 0.36, len + cover * 0.6);
}
float hatch(vec2 q, float tone, float pitch, float pxm) {
  // pitch：目标笔距（米）；在两级 2 倍频之间交叉淡化，推进时笔触会自然"加密"
  float l = log2(pitch / 0.01);
  float l0 = floor(l), f = l - l0;
  float ink = 0.0;
  for (int k = 0; k < 2; k++) {
    float sp = 0.01 * exp2(l0 + float(k));
    float w = k == 0 ? 1.0 - f : f;
    float aa = clamp(pxm / sp * 0.8, 0.05, 0.5);
    float a = 0.0;
    float d1 = sat((0.80 - tone) * 2.1), d2 = sat((0.54 - tone) * 2.4), d3 = sat((0.32 - tone) * 3.4);
    if (d1 > 0.0) a = max(a, stroke(q, 0.82, sp, 0.10 + 0.22 * d1, aa, 1.7) * (0.45 + 0.4 * d1));
    if (d2 > 0.0) a = max(a, stroke(q, -0.66, sp * 1.07, 0.09 + 0.23 * d2, aa, 7.1) * (0.5 + 0.4 * d2));
    if (d3 > 0.0) a = max(a, stroke(q, 0.12, sp * 0.93, 0.10 + 0.30 * d3, aa, 3.9) * (0.55 + 0.45 * d3));
    ink += a * w;
  }
  return ink;
}
float edges(vec2 uv, float r) {
  vec2 e = r / uRes;
  vec4 c = textureLod(tG, uv, 0.0);
  vec4 a = textureLod(tG, uv + vec2(e.x, 0.0), 0.0), b = textureLod(tG, uv - vec2(e.x, 0.0), 0.0);
  vec4 d = textureLod(tG, uv + vec2(0.0, e.y), 0.0), g = textureLod(tG, uv - vec2(0.0, e.y), 0.0);
  float ic = 1.0 / c.z;
  // 平面在 1/距离 空间是线性的，所以二阶差分只对真正的轮廓有响应
  float lap = (abs(1.0 / a.z + 1.0 / b.z - 2.0 * ic) + abs(1.0 / d.z + 1.0 / g.z - 2.0 * ic)) / ic;
  vec3 n = octDec(c.xy);
  float dn = 2.0 - dot(octDec(a.xy), octDec(b.xy)) - dot(octDec(d.xy), octDec(g.xy));
  float t = abs(textureLod(tC, uv + vec2(e.x, 0.0), 0.0).a - textureLod(tC, uv - vec2(e.x, 0.0), 0.0).a)
          + abs(textureLod(tC, uv + vec2(0.0, e.y), 0.0).a - textureLod(tC, uv - vec2(0.0, e.y), 0.0).a);
  return sat(max(smoothstep(0.035, 0.22, lap), max(smoothstep(0.25, 0.9, dn), 0.75 * smoothstep(0.16, 0.6, t))));
}

vec3 paperColor(vec2 px, float shade) {
  float g = textureLod(uNoise, px / 256.0 * 0.9, 0.0).b, f = textureLod(uNoise, px / 256.0 * 0.37 + 0.3, 0.0).a;
  vec3 c = mix(vec3(0.50, 0.545, 0.61), vec3(0.62, 0.66, 0.715), shade);
  return c * (0.93 + 0.10 * g + 0.05 * f);
}

vec3 sketch(vec2 uv, vec4 c, vec4 g, vec3 P, vec3 N, float dist, bool isSky, out float line) {
  vec2 px = vUv * uRes / uPxScale;          // 以 1080p 像素为单位的画纸坐标
  float px1 = dist * uPix * uPxScale;      // 1080p 像素对应的世界尺寸
  float air = 1.0 - exp(-max(dist - 5.0, 0.0) * 0.021);
  float grain = textureLod(uNoise, px / 256.0 * 1.35, 0.0).a;
  float grain2 = textureLod(uNoise, px / 256.0 * 0.52 + 0.17, 0.0).b;

  float tone = isSky ? 0.46 - 0.16 * smoothstep(0.55, 1.0, uv.y) : c.a;
  float rad = length((uv - vec2(0.5, 0.52)) * vec2(uRes.x / uRes.y, 1.0));
  // 起稿顺序：先透视骨架线，再排线，最后渲淡墨
  float n = rad * 0.62 + (vnoise(px * 0.011) - 0.5) * 0.35 + (vnoise(px * 0.05) - 0.5) * 0.12;
  float rLine = smoothstep(0.0, 0.10, uDraw * 1.55 - n);
  float rHatch = smoothstep(0.0, 0.26, uDraw * 1.55 - n - 0.22);
  float rWash = smoothstep(0.0, 0.45, uDraw * 1.6 - n - 0.42);

  float lit = isSky ? 0.0 : smoothstep(0.84, 1.0, tone);
  // 夜：中间调整体压向墨色，只给灯、店铺和积水留白；巷尾留一团被灯照亮的雨雾
  float t = mix(tone * (0.44 + 0.62 * tone), 0.66, air * 0.80);
  t *= mix(1.0, 0.58, smoothstep(0.30, 1.02, rad));

  // 淡墨：水彩边缘的沉积感
  float w = fbm2(px * 0.006 + 3.0);
  float wash = sat(1.0 - t + (w - 0.5) * 0.24);
  wash = floor(wash * 4.0 + 0.5 * smoothstep(0.3, 0.7, fract(wash * 4.0))) / 4.0 * 0.5 + wash * 0.5;

  vec2 q = abs(N.y) > 0.6 ? P.xz : vec2(abs(N.x) > abs(N.z) ? P.z : P.x, P.y);
  float nv = max(abs(dot(N, normalize(uEye - P))), 0.22);
  float ink = 0.0;
  if (!isSky) ink = hatch(q, t + (grain2 - 0.5) * 0.1, 7.2 * px1 / sqrt(nv), px1 / nv / uPxScale) * (1.0 - air * 0.72);
  else {
    // 天空：大排线
    ink = hatch(px * vec2(0.012, 0.012), 0.70 - 0.2 * smoothstep(0.5, 1.0, uv.y), 0.09, 0.012) * 0.55;
  }

  vec2 wob = vec2(vnoise(px * 0.021 + uBoil * 7.31), vnoise(px * 0.021 + 90.0 - uBoil * 3.77)) - 0.5;
  vec2 wo2 = vec2(vnoise(px * 0.034 + 31.0 + uBoil * 5.1), vnoise(px * 0.034 + 60.0 + uBoil * 9.3)) - 0.5;
  float s = uPxScale;
  float e1 = edges(uv + wob * 3.4 * s / uRes, 1.05 * s);
  float e2 = edges(uv + (wo2 * 6.5 + vec2(0.8, -0.5)) * s / uRes, 0.8 * s);
  line = max(e1 * (0.74 + 0.4 * vnoise(px * 0.03 + 11.0)), e2 * 0.42 * step(0.42, vnoise(px * 0.012 + uBoil)));
  line *= mix(1.0, 0.30, air);

  vec3 paper = paperColor(px, 0.5 + 0.5 * smoothstep(0.9, 0.2, rad));
  vec3 inkC = vec3(0.014, 0.019, 0.030);
  vec3 col = paper;
  col = mix(col, col * vec3(0.075, 0.095, 0.135), smoothstep(0.08, 0.92, wash) * 0.97 * rWash);
  float graph = sat(ink * (0.62 + 0.75 * grain) * 1.05) * rHatch;
  col = mix(col, inkC, graph * 0.86);
  // 亮处用墨线，暗处反过来用白粉笔勾边——黑卡纸上的明暗对照法
  vec3 lineC = mix(inkC * 0.8, vec3(0.50, 0.56, 0.64), smoothstep(0.36, 0.17, t) * rWash);
  col = mix(col, lineC, sat(line * (0.72 + 0.5 * grain)) * rLine * 0.96);
  // 白粉笔/白墨提亮：灯、店铺内景、雨痕高光
  float chalk = lit * (1.0 - air * 0.4) * rHatch * (0.55 + 0.6 * grain);
  col = mix(col, vec3(0.93, 0.955, 0.985), sat(chalk));
  // 反差曲线：以中灰为轴，把墨压到底、把留白推到顶（保持冷调色相）
  return min(col * pow(max(lum(col), 1.0e-3) / 0.27, 0.42), vec3(1.12));
}

/**
 * 颜料核的近场光：核心一盏熔金，尾迹上再排三盏渐弱的洋红，各自按平方反比衰减、9 米外归零。
 * 纸面只接很薄的一层漫反射；真正让人觉得"有个发光体贴着墙飞过去"的是边——
 * 卷闸的横棱、雨棚前沿、金属管线在掠射角上被勾出一道暖金/洋红，湿的地方再加一点高光。
 */
vec3 cometRim(vec3 P, vec3 N, vec3 dir, float gloss, float line, float paper) {
  vec3 s = vec3(0.0);
  float nv = max(-dot(N, dir), 0.0), graze = pow(1.0 - nv, 3.0);
  for (int i = 0; i < 4; i++) {
    vec3 o = uTrail[i * 5].xyz - P;
    float d2 = dot(o, o), fall = max(1.0 - d2 / 81.0, 0.0);
    if (fall <= 0.0) continue;
    vec3 L = o / sqrt(d2);
    float nl = dot(N, L);
    float spec = pow(max(dot(N, normalize(L - dir)), 0.0), mix(10.0, 56.0, gloss)) * gloss;
    float edge = (0.62 * graze * smoothstep(-0.35, 0.45, nl) * (0.35 + 0.65 * sat(dot(L, dir))) + 1.25 * line * sat(nl * 0.6 + 0.55)) * (0.30 + 0.85 * gloss);
    float e = max(nl * 0.8 + 0.2, 0.0) * 0.17 * paper + spec * 1.6 + edge;
    vec3 c = i == 0 ? mix(GOLD, MAGENTA, smoothstep(2.2, 5.5, sqrt(d2))) * 1.35 : MAGENTA * (1.05 - 0.24 * float(i));
    s += c * e * fall * fall / (0.6 + d2);
  }
  return s;
}

/**
 * 一条细线（截面 exp(-|m|/w)）在一个子帧时间片里扫过像素，前沿场从 a 变到 b：直接给出这段时间的平均亮度。
 * 各子帧的时间片首尾相接，加起来就是整次曝光的精确积分，再快的甩动拖出来的也是连续的光，不是一排复制品。
 */
float sweepLine(float a, float b, float w) {
  float d = a - b;
  if (abs(d) < 0.02 * w) return exp(-abs(0.5 * (a + b)) / w);
  return w * (sign(a) * (1.0 - exp(-abs(a) / w)) - sign(b) * (1.0 - exp(-abs(b) / w))) / d;
}
float stepArea(float x, float s) { float u = sat((x + s) / (2.0 * s)); return x >= s ? x : 2.0 * s * u * u * u * (1.0 - 0.5 * u); }
/** 同理：smoothstep(-s, s, m) 在这段时间里的平均值 */
float sweepStep(float a, float b, float s) {
  float d = a - b;
  return abs(d) < 0.02 * s ? smoothstep(-s, s, 0.5 * (a + b)) : (stepArea(a, s) - stepArea(b, s)) / d;
}

void main() {
  vec2 vel;
  float jit = ign(gl_FragCoord.xy, 31.0);
  vec2 uv = slice(vUv, jit - 0.5, vel);
  vec4 c = textureLod(tC, uv, 0.0);
  vec4 g = textureLod(tG, uv, 0.0);
  // 这个像素在时间片里扫过的那一小段路，逐像素都取到：只取三四处的话，一两个像素宽的窗框、灯线会时有时无，拖影里织出一层布纹
  float path = length(vel * uRes);
  if (path > 1.0) {
    int taps = int(min(ceil(path), 16.0 * max(uPxScale, 0.5)));
    float n = 1.0;
    // 从命中的那一刻往两头走，深度逐步接得上才算同一表面：掠射的墙面一路缓缓变深，楼与天空之间才是断口
    for (int e = -1; e < 2; e += 2) {
      float z = g.z;
      for (int k = 1; k < taps; k++) {
        float s = jit + float(e * k) / float(taps);
        if (s < 0.0 || s >= 1.0) break;
        vec2 q = snap(vUv - vel * (s - 0.5));
        float zq = textureLod(tG, q, 0.0).z;
        if (abs(zq - z) > z * 0.05) continue;
        c += textureLod(tC, q, 0.0);
        n += 1.0;
        z = zq;
      }
    }
    c /= n;
  }
  vec3 dir = rayAt(uv);
  bool isSky = g.z > 9.0e3;
  float dist = isSky ? 9.0e3 : g.z;
  // 天空没有深度：按 26m 处的球面参与波前，城市上空会跟着巷子一起被点燃
  float wd = isSky ? 26.0 : dist;
  vec3 P = uEye + dir * wd;
  vec3 N = isSky ? -dir : octDec(g.xy);

  bool full = uWave.w > 400.0, none = uWave.w < 0.0;
  vec3 aux = vec3(0.0), ax2 = vec3(0.0);
  float m = full ? 400.0 : (none ? -400.0 : frontField(P, aux));
  float px = wd * uPix * uPxScale; // 1080p 的一个像素盖住多少米：火边的粗细按它算，4K 只是更锐，不会更细
  float ma = m, mb = m, m1 = m;    // 时间片起、止时刻的前沿场
  bool front = !full && !none && abs(m) < 4.2;
  if (front) {
    // 沿着同一块墙面、地面走，而不是绕着镜头走：巷子里几乎都是掠射面，同样一个像素要多跨好几倍的距离
    vec3 d1 = rayAt(uv + vel);
    float t1 = isSky ? wd : clamp(dot(P - uEye, N) / min(dot(d1, N), -1.0e-3), 0.5 * wd, 2.0 * wd);
    m1 = frontField(uEye + d1 * t1, ax2);
    ma = m + (m1 - m) * jit - 0.5 * uWaveV;
    mb = ma - (m1 - m) + uWaveV;
  }
  float cover = full ? 1.0 : (none ? 0.0 : sweepStep(ma, mb, 0.03 + px * 0.7));

  // ───────── 彩色世界 ─────────
  vec3 col = vec3(0.0);
  if (cover > 0.0) {
    col = isSky ? sky(dir, uEye) : c.rgb;
    if (!isSky) {
      // 屏幕空间环境光遮蔽：每个子帧换一组方向，累积后等效上百次采样
      float occ = 0.0;
      float R = clamp(dist * 0.09, 0.18, 1.6);
      float a0 = ign(gl_FragCoord.xy, 21.0) * 2.0 * PI;
      for (int i = 0; i < 4; i++) {
        float a = a0 + float(i) * 2.39996;
        float z = fract(ign(gl_FragCoord.yx, 23.0) + float(i) * 0.618);
        float r = sqrt(1.0 - z * z);
        vec3 h = vec3(cos(a) * r, sin(a) * r, z);
        h *= sign(dot(h, N));
        vec3 S = P + N * 0.02 + (h * 0.8 + N * 0.35) * R * (0.25 + 0.75 * fract(z * 7.13 + float(i) * 0.37));
        vec4 sc = uVP * vec4(S, 1.0);
        vec2 su = sc.xy / sc.w * 0.5 + 0.5;
        float sd = textureLod(tG, su, 0.0).z;
        float dl = distance(S, uEye) - sd;
        occ += step(0.02, dl) * smoothstep(R * 2.4, R * 0.7, dl);
      }
      col *= mix(1.0, 1.0 - 0.82 * occ / 4.0, 1.0 - max(g.w, 0.0));
    }
  }

  // 体积雾：沿视线步进光照体积。圈外没有光，所以颜色只会从圈内"漏"出来
  float tm = min(dist, 78.0);
  const int STEPS = 9;
  float j0 = ign(gl_FragCoord.xy, 1.0);
  vec3 scat = vec3(0.0);
  float tr = 1.0;
  float prev = 0.0;
  for (int i = 0; i < STEPS; i++) {
    float x = (float(i) + j0) / float(STEPS);
    float tk = tm * x * x;
    float x1 = (float(i) + 1.0) / float(STEPS);
    float nxt = tm * x1 * x1;
    float dt = nxt - prev;
    prev = nxt;
    vec3 S = uEye + dir * tk;
    float mist = 0.55 + 0.95 * noise3(S * vec3(0.17, 0.26, 0.17) + vec3(uTime * 0.35, -uTime * 0.5, uTime * 0.2));
    float dn = uFogA.x * mist * exp(-max(S.y - 14.0, 0.0) * 0.085);
    float inside = full ? 1.0 : (none ? 0.0 : smoothstep(-0.8, 1.6, waveCoarse(S)));
    if (inside > 0.0 && dn > 1.0e-5) {
      vec3 f = fluence(S) + uAmb * 2.0;
      scat += f * inside * tr * dn * dt;
    }
    tr *= exp(-dn * dt * 0.85);
  }
  scat *= uFogA.w;
  // 多盏灯叠加后容易糊成白雾：压缩亮部、保留色相
  scat *= 1.0 / (1.0 + lum(scat) * 1.6);
  vec3 hdr = col * tr + scat;
  // 开阔尺度的城市霾
  if (!isSky) {
    float h0 = exp(-max(uEye.y, 0.0) * uFogA.z), h1f = exp(-max(P.y, 0.0) * uFogA.z);
    float od = uFogA.y * dist * 0.5 * (h0 + h1f);
    float a = 1.0 - exp(-od);
    // 高处的霾映的是夜空，贴地才是城市的暖色
    vec3 hc = uEye.z < -340.0 && P.z > -345.0 ? mix(uFogCol, vec3(0.020, 0.024, 0.050) * (1.0 + 0.5 * uSky.z), smoothstep(20.0, 190.0, P.y)) : uFogCol;
    // 几百米以外，霾的颜色就是那个方向贴着地平线的天色：远楼、远海化进夜空里，不会在天际留下一块色板
    // 海面上没有招牌给雾染色，更早就归于天色
    float aer = uEye.z < -100.0 ? smoothstep(330.0, 950.0, dist) : 0.0;
    float open = uEye.z < -100.0 ? max(aer, smoothstep(-340.0, -380.0, P.z) * smoothstep(80.0, 340.0, dist)) : 0.0;
    vec3 hzn = open > 0.0 ? sky(normalize(vec3(dir.x, 0.04, dir.z)), uEye) : vec3(0.0);
    hc = mix(hc, hzn, aer);
    hdr = mix(hdr, hc, a);
    // 贴地一层更浓的雨雾，被街灯和霓虹从里面点亮
    if (uFogB.w > 0.0) {
      float dy = P.y - uEye.y, k = 1.0 / uFogB.w;
      float e0 = exp(-max(uEye.y, 0.0) * k), e1 = exp(-max(P.y, 0.0) * k);
      float lowOd = abs(dy) > 0.5 ? dist * uFogB.w * abs(e0 - e1) / abs(dy) : dist * e0;
      lowOd *= uFogK * (0.7 + 0.6 * vnoise(P.xz * 0.02 + uTime * 0.3));
      // 雾被不同颜色的招牌染成一段洋红、一段青蓝
      float hue = smoothstep(0.36, 0.64, vnoise(vec2(P.x * 0.0075 + 7.0, P.z * 0.004)));
      vec3 fc = mix(uFogB.rgb, uFogB.rgb * vec3(0.28, 1.15, 1.7), hue);
      fc = mix(fc, hzn * 1.12, open);
      hdr = mix(hdr, fc, 1.0 - exp(-lowOd));
    }
  }

  // 天际线光波也把楼群之间、楼顶上方的雨雾带亮一层：薄光跟着刚点亮的那几栋楼往两侧走
  if (uSkyline.w > 0.0 && dir.z > 0.05 && uEye.z < -380.0) {
    float tp = (-306.0 - uEye.z) / dir.z;
    vec2 q = (uEye + dir * tp).xy;
    if (dist > tp * 0.80 && q.y > 0.0) {
      vec3 glow = vec3(0.0);
      for (int i = 0; i < 2; i++) {
        float a = uTime - (i == 0 ? uSkyline.x : uSkyline.y);
        if (a < 0.0 || a > 0.8) continue;
        float x = (abs(q.x) - ${WAVE_CORE.toFixed(1)} * 0.6 - ${WAVE_SPEED.toFixed(1)} * a) / 52.0;
        glow += mix(vec3(1.0, 0.72, 0.42), vec3(0.44, 0.74, 1.0), mod(uSkyline.z + float(i), 2.0)) * exp(-x * x) * exp(-a / 0.17) * (i == 0 ? uSkyline.w : 0.85);
      }
      hdr += glow * 0.050 * exp(-max(q.y - 24.0, 0.0) / 70.0) * (0.55 + 0.9 * vnoise(q * 0.03 + uTime * 0.4));
    }
  }

  // 贴山薄雾
  if (uEye.z < -372.0 && dir.z > 0.08) {
    float tp = (196.0 - uEye.z) / dir.z;
    if (dist > tp) {
      vec2 q = (uEye + dir * tp).xy;
      float f, a = peakMist(q, f);
      vec3 mc = mix(vec3(0.066, 0.044, 0.070), vec3(0.026, 0.034, 0.076), sat(q.y / 200.0)) * (0.75 + 0.5 * f) * (1.0 + 0.45 * uSky.z);
      hdr = mix(hdr, mc, a);
    }
  }

  // 硝烟是整片随风飘的薄雾，焰火只负责把它照亮：离哪朵花近，就染上哪朵花的颜色
  if (uFire > 0.0 && dir.z > 0.05) {
    float tp = (-352.0 - uEye.z) / dir.z;
    if (tp > 0.0 && dist > tp - 50.0) {
      vec2 q = (uEye + dir * tp).xy;
      vec3 L = vec3(0.0);
      float own = 0.0;
      for (int i = 0; i < ${SHELL_N}; i++) {
        float x = (uTime - uShellP[i].w) * ${FIRE_RATE.toFixed(2)};
        if (x < 0.0) continue;
        vec2 o = q - uShellP[i].xy - vec2(6.0 * x, -7.0 * x);
        float R = uShellC[i].w * (0.40 + 0.75 * (1.0 - exp(-2.6 * x)));
        float b2 = dot(o, o) / (R * R);
        float e = (0.62 * exp(-x * 2.4) + 0.20 * exp(-x * 0.7)) * smoothstep(-0.02, 0.22, x) * sat(uShellC[i].w / 85.0);
        L += mix(uShellC[i].rgb, vec3(1.0, 0.66, 0.42), 0.30) * e * (0.34 * exp(-b2 * 1.3) + 0.055 / (1.0 + b2 * 1.8));
        own += exp(-b2 * 1.1) * (1.0 - exp(-x * 1.8));
      }
      if (own + L.r + L.b > 1.0e-3) {
        vec2 w = vec2(vnoise(q * 0.016 + 3.0), vnoise(q * 0.016 + 57.0)) - 0.5;
        float D = smoothstep(0.30, 0.76, fbm2(q * 0.021 + w * 1.9 - vec2(uTime * 0.06, 0.0)));
        hdr += L * (0.05 + D * (0.45 + 1.05 * min(own, 1.6)));
      }
    }
  }

  // ───────── 开场的颜料核：黑白世界里唯一的光源 ─────────
  vec4 ink = vec4(0.0);
  if (uComet.x > 0.0) {
    ink = comet(uEye, dir, dist);
    if (!isSky) {
      // 擦着墙面和湿地飞过，近处的纸面被它烤成金红
      vec3 o = uTrail[0].xyz - P;
      float d2 = dot(o, o);
      float lit = uComet.x * max(dot(N, o / sqrt(d2)) * 0.8 + 0.2, 0.0) / (0.5 + d2);
      ink.rgb += mix(GOLD, MAGENTA, smoothstep(0.5, 3.0, sqrt(d2))) * lit * (0.10 + 0.95 * c.a * c.a) * 1.5;
      if (N.y > 0.9 && P.y < 0.25) {
        // 湿石板里的倒影：积水近乎镜面，石板把它拉成一条竖向的火
        float pud = puddle(P.xz, 0.0);
        float F = 0.05 + 0.95 * pow(1.0 - max(-dir.y, 0.0), 4.0);
        for (int i = 0; i < 2; i++) {
          // 粗糙度沿视线方向远大于横向，倒影才会拉长而不是糊成一团
          vec2 sl = slope2(gl_FragCoord.xy, 27.0 + float(i) * 9.0, mix(0.105, 0.022, pud)) * vec2(1.0, 0.38);
          vec3 r = reflect(dir, normalize(vec3(sl.x, 1.0, sl.y)));
          r.y = abs(r.y) + 0.002;
          ink.rgb += min(comet(P + vec3(0.0, 0.01, 0.0), r, 1.0e3).rgb, vec3(12.0)) * F * mix(0.40, 0.75, pud);
        }
      }
    }
  }

  if (uHit > 0.0) {
    // 落点本身的火球：一两帧的熔金强光
    vec3 q = uWave.xyz + vec3(0.0, 0.7, 0.0) - uEye;
    float al = dot(q, dir);
    if (al > 0.0 && al < dist + 2.5) {
      float b = length(q - dir * al);
      float h = 1.0 / (1.0 + b * b * 1.1);
      ink.rgb += uHit * (GOLD * 7.0 * h * h + MAGENTA * 0.9 / (1.0 + b * b * 0.30));
      ink.a = max(ink.a, sat(uHit * 1.4 * h));
    }
  }

  // ───────── 素描世界 ─────────
  vec3 sk = vec3(0.0);
  if (cover < 1.0) {
    float line = 0.0;
    sk = sketch(uv, c, g, P, N, dist, isSky, line);
    // 近场光染在画出来的那一层上：纸的明暗、排线的疏密都还在
    if (uComet.w > 0.0 && !isSky) ink.rgb += cometRim(P, N, dir, max(-g.w, 0.0), line, 0.25 + 1.5 * lum(sk)) * uComet.x * uComet.w;
    if (uInk >= 0.0) {
      // 低频预爆：颜料核点燃的一瞬，一圈墨晕从它身上炸开、冲过镜头
      float r = distance(P, uInkO);
      float k = uInk + (fbm3(P * 0.55) - 0.5) * 5.0;
      float ring = exp(-pow((r - k) / 1.5, 2.0));
      float inn = smoothstep(k + 1.0, k - 5.0, r);
      sk *= 1.0 - 0.62 * ring - 0.16 * inn;
    }
    if (uHit > 0.0) {
      // 落地的一瞬，冲击光贴着地面横扫整条巷子：迎光面炸白，背光面反而更黑
      vec3 o = uWave.xyz + vec3(0.0, 0.7, 0.0) - P;
      float d2 = dot(o, o);
      float lam = max(dot(N, o / sqrt(d2)), 0.0);
      float k = uHit * (60.0 / (24.0 + d2)) * (0.08 + 1.5 * lam);
      sk = pow(max(sk, vec3(1.0e-3)), vec3(1.0 + 0.35 * uHit)) * (1.0 + 2.6 * k) + vec3(0.92, 0.96, 1.0) * k * c.a * 0.40;
      sk = min(sk, vec3(1.12));
    }
  }

  // ───────── 波前 ─────────
  vec3 rim = vec3(0.0);
  float smoke = 0.0;
  if (!full && !none) {
    if (front) {
      // 熔金为主，夹着几段电光蓝；同一处的火边、余温、火星用同一种颜色。
      // 底色压得又深又纯，只有芯部一线烧到发白：高光经过 ACES 才是滚烫的金，不是粉彩
      float el = frontHue(P);
      vec3 hot = mix(vec3(1.0, 0.20, 0.010), vec3(0.010, 0.10, 1.0), el);
      vec3 core = mix(vec3(1.0, 0.62, 0.18), vec3(0.34, 0.78, 1.0), el);
      vec3 pig = mix(vec3(1.0, 0.012, 0.30), hot, smoothstep(-0.10, 0.45, aux.y));
      // 亮度沿着边缓慢起伏，像火舌在喘；起伏来自与前沿同源的噪声，和轮廓一起连续变化
      float heat = 0.35 + 1.3 * smoothstep(-0.55, 0.75, aux.z);
      // 一线白热 + 窄窄的一圈余温。亮度给在线上，不给在雾里，所以边缘锐利而不糊
      float w = 0.016 + px * 0.9;
      float line = sweepLine(ma, mb, w), white = sweepLine(ma, mb, 0.33 * w), warm = sweepLine(ma, mb, 0.10 + px);
      rim += (hot * line * 7.0 + core * white * 11.0) * heat + hot * warm * 1.5 * heat;
      // 圈外：纸面先被烤焦，再有两缕更细的火丝抢在前面，和主边时而缠上、时而分开
      if (m < 0.6) {
        for (int k = 0; k < 2; k++) {
          float off = k == 0 ? 0.30 : 0.85, am = k == 0 ? 0.62 : 0.95;
          float f0 = off + am * (k == 0 ? aux.x : aux.y), df = am * (k == 0 ? ax2.x - aux.x : ax2.y - aux.y);
          float th = sweepLine(ma + f0 + df * jit, mb + f0 - df * (1.0 - jit), w * 0.62) * smoothstep(-2.6 + float(k), -0.15, m) * smoothstep(0.6, 0.1, m);
          rim += (hot * 4.6 + core * 2.2) * th * heat * (k == 0 ? 0.85 : 0.5);
          cover = max(cover, th * 0.6);
        }
      }
      if (m < 0.0) sk *= 1.0 - 0.88 * exp(m / 0.75);
      else {
        // 圈内：刚上色的表面还挂着一层湿颜料，越靠边越浓
        float wet = exp(-m / 0.9);
        hdr = mix(hdr, hdr * (0.35 + 2.2 * pig) + pig * c.a * c.a * 0.42, wet * 0.8 * min(uShell, 1.0));
      }
      cover = max(cover, line * 0.95);
      rim *= uShell;
    }
    // 三维波壳：视线掠过球壳的地方卷着一层浓墨般的烟，本身很暗，只在脊线上透出火光
    vec3 oc = uEye - uWave.xyz;
    float b = dot(oc, dir);
    float cl = sqrt(max(dot(oc, oc) - b * b, 0.0));
    float R = uWave.w;
    float th = R * R - cl * cl;
    if (th > 0.0) {
      float s = sqrt(th);
      for (int i = 0; i < 2; i++) {
        float tt = -b + (i == 0 ? -s : s);
        if (tt > 0.1 && tt < dist) {
          vec3 S = uEye + dir * tt;
          vec3 q = S * 0.42 + vec3(0.0, -uTime * 0.8, 3.0);
          vec3 v0 = sn3(q), v1 = sn3(q * 2.2 + v0 * 0.7), v2 = sn3(q * 4.6 + v1 * 0.8);
          float v = 0.5 + 0.52 * v0.x + 0.30 * v1.x + 0.14 * v2.x, vein = 1.0 - abs(v1.y + 0.35 * v2.y);
          vein *= vein;
          vec3 vc = mix(vec3(1.0, 0.03, 0.34), vec3(0.03, 0.34, 1.0), smoothstep(0.0, 0.35, v0.y));
          float a = smoothstep(0.42, 0.86, v) * 0.24 * uShell * min(2.2, R / max(s, 0.3)) * smoothstep(0.1, 1.6, tt);
          a = sat(a);
          rim = mix(rim, vc * (0.045 + 0.9 * vein * vein * vein), a * 0.85);
          smoke = max(smoke, a);
        }
      }
    }
  }
  oC = vec4(max((hdr * cover + scat * (1.0 - cover) * 0.35) * (1.0 - smoke) + rim + ink.rgb, 0.0), cover);
  oS = vec4(max(sk, 0.0) * (1.0 - cover) * max(1.0 - ink.a, 0.0) * (1.0 - smoke) * uPaper, 1.0);
}`;
