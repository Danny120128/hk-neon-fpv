import {COMMON, VOLUME, WAVE} from './common';
import {SKY} from './sky';

export const FULLSCREEN_VERT = /* glsl */ `
precision highp float;
in vec3 position;
out vec2 vUv;
void main() {
  vUv = position.xy * 0.5 + 0.5;
  gl_Position = vec4(position.xy, 1.0, 1.0);
}`;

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
${SKY}
uniform sampler2D tC;
uniform sampler2D tG;
uniform mat4 uInvVP;
uniform mat4 uVP;
uniform mat4 uVP0;        // 本子帧时间片起、止时刻的相机
uniform mat4 uVP1;
uniform vec2 uRes;
uniform float uPix;
uniform float uPxScale;   // 输出高度 / 1080，保证 4K 与 1080p 笔触一致
uniform float uDraw;      // 开场起稿进度 0..1
uniform float uBoil;      // 线条抖动的离散步
uniform float uInk;       // 预爆墨晕半径（米），<0 关闭
uniform vec4 uDrop;       // 坠落颜料滴 xyz + 半径
uniform vec4 uFogA;       // x 街巷雾密度 y 开阔雾密度 z 高度衰减 w 散射增益
uniform vec3 uFogCol;
uniform vec4 uFogB;       // 贴地雾颜色 + 厚度（米）
uniform float uFogK;      // 贴地雾浓度
uniform float uShell;     // 波前能量
uniform float uHit;       // 颜料落地瞬间的冲击光
uniform vec4 uShellP[12]; // 焰火位置 + 起爆时刻
uniform vec4 uShellC[12]; // 焰火颜色 + 半径
uniform float uFire;      // >0 时计算焰火照亮的烟雾
uniform float uPaper;     // 画纸亮度：城市点燃后人眼适应变暗
in vec2 vUv;
layout(location = 0) out vec4 oC;
layout(location = 1) out vec4 oS;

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

vec3 sketch(vec2 uv, vec4 c, vec4 g, vec3 P, vec3 N, float dist, bool isSky, out float chalk) {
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
  float line = max(e1 * (0.74 + 0.4 * vnoise(px * 0.03 + 11.0)), e2 * 0.42 * step(0.42, vnoise(px * 0.012 + uBoil)));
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
  chalk = lit * (1.0 - air * 0.4) * rHatch * (0.55 + 0.6 * grain);
  col = mix(col, vec3(0.93, 0.955, 0.985), sat(chalk));
  // 反差曲线：以中灰为轴，把墨压到底、把留白推到顶（保持冷调色相）
  return min(col * pow(max(lum(col), 1.0e-3) / 0.27, 0.42), vec3(1.12));
}

void main() {
  vec2 vel;
  float jit = ign(gl_FragCoord.xy, 31.0);
  vec2 uv = slice(vUv, jit - 0.5, vel);
  vec4 c = textureLod(tC, uv, 0.0);
  vec4 g = textureLod(tG, uv, 0.0);
  // 同一表面上再补三个时刻，霓虹面板的拖影更细腻
  if (length(vel * uRes) > 1.0) {
    float n = 1.0;
    for (int k = 1; k < 4; k++) {
      vec2 q = snap(vUv - vel * (fract(jit + float(k) * 0.25) - 0.5));
      if (abs(textureLod(tG, q, 0.0).z - g.z) < g.z * 0.05) {
        c += textureLod(tC, q, 0.0);
        n += 1.0;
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
  float m = full ? 400.0 : (none ? -400.0 : waveField(P));
  float cover = full ? 1.0 : (none ? 0.0 : smoothstep(-0.03 - wd * uPix * 0.7, 0.03 + wd * uPix * 0.7, m));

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
      col *= mix(1.0, 1.0 - 0.82 * occ / 4.0, 1.0 - g.w);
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
    hdr = mix(hdr, uFogCol, a);
    // 贴地一层更浓的雨雾，被街灯和霓虹从里面点亮
    if (uFogB.w > 0.0) {
      float dy = P.y - uEye.y, k = 1.0 / uFogB.w;
      float e0 = exp(-max(uEye.y, 0.0) * k), e1 = exp(-max(P.y, 0.0) * k);
      float lowOd = abs(dy) > 0.5 ? dist * uFogB.w * abs(e0 - e1) / abs(dy) : dist * e0;
      lowOd *= uFogK * (0.7 + 0.6 * vnoise(P.xz * 0.02 + uTime * 0.3));
      // 雾被不同颜色的招牌染成一段洋红、一段青蓝
      float hue = smoothstep(0.36, 0.64, vnoise(vec2(P.x * 0.0075 + 7.0, P.z * 0.004)));
      vec3 fc = mix(uFogB.rgb, uFogB.rgb * vec3(0.28, 1.15, 1.7), hue);
      hdr = mix(hdr, fc, 1.0 - exp(-lowOd));
    }
  }

  // 焰火的光打在硝烟和低云上：每枚弹周围一团有质感的彩色光雾
  if (uFire > 0.0) {
    for (int i = 0; i < 12; i++) {
      float x = uTime - uShellP[i].w;
      if (x < 0.0) continue;
      vec3 q = uShellP[i].xyz - uEye;
      float along = dot(q, dir);
      if (along < 0.0 || along > dist + 40.0) continue;
      float R = uShellC[i].w * (0.55 + 0.75 * (1.0 - exp(-3.0 * x)));
      vec3 c0 = q - dir * along;
      float b2 = dot(c0, c0) / (R * R);
      if (b2 > 6.0) continue;
      float smoke = fbm2((c0.xy + uShellP[i].xy) * 0.028 + float(i) * 3.7 + vec2(x * 0.25, -x * 0.1));
      float e = (0.10 + 0.62 * exp(-x * 5.0)) * exp(-b2 * 1.25) * (0.25 + 1.5 * smoke * smoke);
      hdr += mix(uShellC[i].rgb, vec3(1.0, 0.75, 0.55), 0.30 + 0.4 * exp(-x * 6.0)) * e;
    }
  }

  // ───────── 素描世界 ─────────
  vec3 sk = vec3(0.0);
  if (cover < 1.0) {
    float chalk;
    sk = sketch(uv, c, g, P, N, dist, isSky, chalk);
    if (uInk >= 0.0) {
      // 低频预爆：一圈墨晕从水洼向外冲过画面
      float r = distance(P, uWave.xyz);
      float k = uInk + (fbm3(P * 0.55) - 0.5) * 5.0;
      float ring = exp(-pow((r - k) / 1.5, 2.0));
      float inn = smoothstep(k + 1.0, k - 5.0, r);
      sk *= 1.0 - 0.62 * ring - 0.16 * inn;
    }
    if (uDrop.w > 0.0) {
      // 坠落的颜料滴把周围纸面染上一点红
      float r = distance(P, uDrop.xyz);
      vec3 q = uDrop.xyz - uEye;
      float b = length(cross(q, dir));
      float halo = 0.55 / (1.0 + pow(b / 0.35, 2.0)) * step(0.0, dot(q, dir));
      sk = mix(sk, sk * vec3(1.35, 0.32, 0.36) + vec3(0.12, 0.0, 0.01), sat(0.95 * exp(-r * 0.62) + halo * 0.35));
    }
    if (uHit > 0.0) {
      // 落地的一瞬，冲击光先于颜料扫过整张画纸；圈外仍是黑白
      vec3 o = uWave.xyz + vec3(0.0, 0.7, 0.0) - P;
      float lit = uHit * (0.45 + 0.55 * max(dot(N, normalize(o)), 0.0)) * (0.55 + 16.0 / (10.0 + dot(o, o)));
      sk = min(pow(max(sk, vec3(1.0e-3)), vec3(1.0 / (1.0 + 1.5 * lit))) * (1.0 + 0.6 * lit), vec3(1.12));
    }
  }

  // ───────── 波前 ─────────
  vec3 rim = vec3(0.0);
  if (!full && !none) {
    float w = max(0.02, wd * uPix * 1.2);
    float grit = noise3(P * 14.0);
    vec3 pigA = mix(vec3(1.0, 0.03, 0.36), vec3(0.01, 0.62, 1.0), smoothstep(0.35, 0.65, noise3(P * 0.7 + 4.0)));
    pigA = mix(pigA, vec3(1.0, 0.45, 0.04), smoothstep(0.58, 0.78, noise3(P * 0.9 + 19.0)));
    // 白热亮边 + 向内衰减的颜料堆积 + 向外的细碎飞沫
    float e0 = exp(-abs(m) / (0.035 + w));
    float e1 = m > 0.0 ? exp(-m / 0.42) : exp(m / 0.10);
    float fl = smoothstep(0.80, 0.90, noise3(P * 6.5 + 2.0) * 0.72 + noise3(P * 17.0) * 0.36) * smoothstep(-2.6, -0.1, m) * step(m, 0.05);
    rim += mix(vec3(1.0, 0.95, 0.9), pigA * 1.6, 0.35) * e0 * 4.4 * (0.4 + 1.2 * grit);
    rim += pigA * pigA * e1 * 3.0 * (0.35 + 1.1 * grit);
    rim += pigA * fl * 4.5;
    rim *= uShell;
    cover = max(cover, sat(fl * 0.95 * uShell + e0 * 0.9));
    // 刚被点燃的表面还带着颜料的饱和余辉
    hdr += pigA * c.a * 0.22 * exp(-max(m, 0.0) / 1.6) * step(0.0, m) * uShell;
    // 三维波壳：视线穿过球壳处的雾被照亮，证明它是体积而不是贴在屏幕上的遮罩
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
          float veil = pow(fbm3(S * 0.8 + vec3(0.0, -uTime * 1.5, 3.0)), 2.6);
          vec3 vc = mix(vec3(1.0, 0.08, 0.45), vec3(0.05, 0.65, 1.0), smoothstep(0.4, 0.6, noise3(S * 0.35)));
          rim += vc * veil * 0.12 * uShell * min(3.0, R / max(s, 0.3));
        }
      }
    }
  }
  oC = vec4(hdr * cover + rim + scat * (1.0 - cover) * 0.35, cover);
  oS = vec4(sk * (1.0 - cover) * uPaper, 1.0);
}`;
