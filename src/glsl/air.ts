import {SHELLS, STARS} from '../film/show';
import {COMMON, DASH_FRAG, DASH_VERT} from './common';

const DEPTH = /* glsl */ `
uniform sampler2D tG;
uniform float uMirror;
void clipDepth(float d) {
  // 主画面与几何缓冲手动比较；镜像通道用自己的硬件深度
  if (uMirror < 0.5 && d > texelFetch(tG, ivec2(gl_FragCoord.xy), 0).z) discard;
}
`;

/**
 * 体积光柱：面向镜头的长条，宽度沿长度线性扩散。锥体里的光通量不变，截面越大越稀薄，
 * 所以亮度按 1/宽度 衰减，再叠一层雾的吸收；横截面是高斯，没有硬边。
 * 灯具藏在女儿墙后面：贴着屋顶的一段从零慢慢浮出来，看不到灯口，也没有一个亮疙瘩。
 */
export const BEAM_VERT = /* glsl */ `
precision highp float;
in vec3 position;
in vec4 aO;
in vec4 aD;
in vec4 aC;
in vec4 aW;   // 起点半径（米）、扩散率、亮度、底部渐隐长度（米）
uniform mat4 uVP;
uniform vec3 uEye;
uniform float uTime;
uniform float uPix;
uniform float uPxScale;
uniform vec4 uPulse;
uniform vec4 uSkyline;
uniform float uBeams;
uniform vec4 uKow;
out vec3 vP;
out vec3 vC;
out vec2 vS;
void main() {
  // 港岛的光柱朝 -Z 斜射上天；九龙（group 3）朝 +Z；4、5 是光波起拍时扫过的激光扇面
  bool kow = aC.w > 2.5 && aC.w < 3.5, fan = aC.w > 3.5;
  float age = uTime - uSkyline.x;
  float yaw = aD.x + aD.z * (fan ? age * 1.9 - 0.25 : sin(uTime * 0.85 + aD.w * 6.0));
  float pit = aD.y + (fan ? age * 0.10 : 0.05 * sin(uTime * 0.7 + aD.w * 11.0));
  vec3 d = vec3(sin(yaw) * cos(pit), sin(pit), (kow ? 1.0 : -1.0) * cos(yaw) * cos(pit));
  float s = position.x * position.x, l = s * aO.w;
  vec3 c = aO.xyz + d * l;
  vec3 side = normalize(cross(d, uEye - c));
  // 画出来的条带比光柱本身宽一倍，留给高斯的尾巴；再细也不小于一个半像素（按 1080p 折算）
  float core = aW.x + l * aW.y;
  float w = max(core * 2.1, distance(c, uEye) * uPix * uPxScale * 1.5);
  vP = c + side * position.y * w;
  float g = aC.w < 1.5 ? uPulse.x : uPulse.y;
  float gain = kow ? uKow.z * (0.40 + 0.40 * uPulse.x + 0.70 * uPulse.z)
    : fan ? (mod(uSkyline.z, 2.0) == aC.w - 4.0 ? uSkyline.w * smoothstep(0.0, 0.05, age) * exp(-age / 0.13) : 0.0)
    : (0.58 + 0.55 * g + 0.30 * uPulse.z) * uBeams;
  float foot = smoothstep(0.0, aW.w, l);
  vC = aC.rgb * gain * aW.z * foot * foot / core * exp(-l / (aO.w * 0.42));
  vS = vec2(s, position.y);
  gl_Position = uVP * vec4(vP, 1.0);
}`;
export const BEAM_FRAG = /* glsl */ `
${COMMON}
${DEPTH}
in vec3 vP;
in vec3 vC;
in vec2 vS;
layout(location = 0) out vec4 oC;
layout(location = 1) out vec4 oS;
void main() {
  float d = distance(vP, uEye);
  if (uMirror > 0.5 && vP.y < 0.0) discard;
  clipDepth(d);
  float a = max(exp(-vS.y * vS.y * 4.4) - 0.0123, 0.0) * smoothstep(1.0, 0.55, vS.x);
  // 飘过光柱的雨雾：大团缓慢，小团细碎，对比压低才像空气
  a *= 0.55 + 0.60 * noise3(vP * 0.022 + vec3(uTime * 0.5, 0.0, 0.0)) + 0.30 * noise3(vP * 0.085 + vec3(uTime * 1.1, uTime * 0.6, 0.0));
  a *= smoothstep(0.0, 25.0, d);
  oC = vec4(vC * a, 0.0);
  oS = vec4(0.0);
}`;

/**
 * 焰火。星药只有初速度，之后全靠空气阻力和重力：先冲开、再减速、最后往下坠。
 * 火丝不是画上去的直线，而是星药一路洒下的余烬——每段余烬停在当时的位置上，自己接着飘落、变红、熄灭。
 */
export const SHELL_N = SHELLS.length;
export const FIRE_RATE = 2.0; // 焰火时钟比实景快，片尾一秒里要走完"盛开—下坠"
export const FIREWORK_VERT = /* glsl */ `
${COMMON}
in vec3 position;
in vec4 aSeed;   // 方向 u v、速度差、随机
in vec2 aIdx;    // 弹序号、余烬段（100 散落火星，200 升空火尾）
uniform mat4 uVP;
uniform mat4 uVP0;      // 本子帧时间片起、止时刻的相机
uniform mat4 uVP1;
uniform float uShut;    // 快门开合的渐变：两头暗、中间亮，平均为 1
uniform float uMirror;
uniform float uPix;
uniform float uPxScale;
uniform vec2 uRes;
uniform vec4 uShellP[${SHELL_N}]; // 位置 + 起爆时刻
uniform vec4 uShellC[${SHELL_N}]; // 颜色 + 半径
uniform vec4 uShellK[${SHELL_N}]; // 花芯颜色 + 弹型（小数位是升空火尾强度）
out vec3 vC;
out float vD;
out vec3 vW;            // 火丝：离中线多远、被镜头横着扫过的半宽、半个像素（以火丝半宽为单位）
flat out float vDot;    // 单颗火星
${DASH_VERT}
const float RATE = ${FIRE_RATE.toFixed(2)};

vec3 star(vec3 o, vec3 d, float R, float k, float vt, float x) {
  float e = 1.0 - exp(-k * x);
  // 末速度下坠 + 弹体残余的上冲 + 风
  return o + d * R * e + vec3(5.0, 11.0, -3.0) * e - vec3(0.0, vt * (x - e / k), 0.0) + vec3(4.5 * x, 0.0, 0.0);
}
vec3 fall(float a) { return vec3(3.0 * a, -(2.5 * a + 9.0 * a * a), 0.0); }

void main() {
  gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
  vC = vW = vec3(0.0); vS = vH = vec2(0.0); vD = vDot = 0.0;
  int id = int(aIdx.x + 0.5);
  vec4 S = uShellP[id], C = uShellC[id], K = uShellK[id];
  float kind = floor(K.w + 0.001), rise = fract(K.w + 0.001) * 2.0;
  float real = uTime - S.w, x = real * RATE;
  if (real < -0.62 || x > 4.4) return;
  vec4 q = aSeed;
  vec3 p0, p1, c;
  float e, r;

  if (aIdx.y > 150.0) {
    // 升空：弹头一点亮火，后面拖着细细一缕火星。每颗火星落在弹体当时经过的位置上，自己飘散、变红、熄灭
    if (rise < 0.01 || real > 0.34) return;
    float a = q.x * q.x * 0.46, tb = real - a;
    if (tb > 0.0) return;
    float u = 1.0 + tb / 1.05, f = a / 0.46;
    if (q.w < f * 0.85) return; // 越往后越稀
    vec3 o = vec3(S.x * 0.94 + 9.0 * sin(float(id) * 2.4), 3.0, S.z);
    p1 = mix(o, S.xyz, 1.0 - pow(1.0 - u, 1.7));
    p1 += (vec3(q.y, q.z, fract(q.w * 7.0)) - 0.5) * vec3(1.36, 0.9, 1.36) * (0.22 + a * 5.0) - vec3(0.0, 60.0 * a * a, 0.0);
    p0 = p1 - vec3(0.0, mix(1.3, 0.35, sqrt(f)), 0.0);
    c = mix(vec3(1.0, 0.84, 0.60), vec3(1.0, 0.33, 0.06), smoothstep(0.0, 0.30, f));
    float tw = 0.35 + 1.3 * h1(q.y * 57.0 + floor(uTime * 60.0) * 1.3);
    e = rise * (3.4 * pow(1.0 - f, 1.7) * tw + 26.0 * exp(-a / 0.010)) * smoothstep(0.34, 0.02, real);
    r = mix(0.15, 0.07, sqrt(f));
  } else {
    if (x < 0.0) return;
    bool willow = kind == 1.0, palm = kind == 2.0, strobe = kind == 3.0;
    if (palm && q.w > 0.20 && aIdx.y < 50.0) return;
    if (strobe && aIdx.y > 0.5 && aIdx.y < 50.0) return;
    float inner = kind == 0.0 ? step(q.w, 0.28) : 0.0;
    float k = willow ? 2.0 : palm ? 2.5 : strobe ? 3.4 : 2.9;
    float vt = (willow ? 46.0 : palm ? 34.0 : strobe ? 12.0 : 27.0) * sqrt(C.w / 80.0);
    // 尾迹长度：柳的余烬几乎一路亮到起爆点，菊花只留外圈一截
    float tail = willow ? min(x, 2.3) : palm ? min(x, 1.1) : mix(0.66, 0.44, inner) * (0.7 + 0.6 * q.z);
    float life = (willow ? 4.0 : palm ? 2.7 : strobe ? 3.3 : 2.5) * (0.74 + 0.5 * q.z);
    float z = q.x * 2.0 - 1.0, a = q.y * 6.28318;
    vec3 d = vec3(cos(a) * sqrt(max(1.0 - z * z, 0.0)), z, sin(a) * sqrt(max(1.0 - z * z, 0.0)));
    // 装药、壳体都不均匀：速度有散布，整朵花略微压扁、歪斜
    d *= vec3(1.0, 0.92 + 0.12 * h1(float(id) + 3.0), 1.0) * (0.78 + (palm ? 0.40 : 0.30) * sqrt(q.z)) * mix(1.0, 0.45, inner);
    d *= 1.0 + 0.16 * (vnoise(d.xy * 1.7 + float(id) * 9.0) - 0.5) * 2.0;
    vec3 base = mix(C.rgb, K.rgb, inner);
    vec3 ember = vec3(1.0, 0.30, 0.055);
    if (aIdx.y > 50.0) {
      // 从火丝上迸出来的细碎火星，各自明灭
      float xe = mix(willow ? 0.35 : 0.55, willow ? 2.4 : 1.7, q.w), g = x - xe;
      float hold = 0.30 + 0.35 * q.z;
      if (g < 0.0 || g > hold) return;
      p1 = star(S.xyz, d, C.w, k, vt, xe) + fall(g) + (vec3(h1(q.x * 77.0), h1(q.y * 91.0), h1(q.z * 53.0)) - 0.5) * (1.0 + 7.0 * g);
      p0 = p1;
      float bl = h1(q.x * 131.0 + floor(uTime * 40.0) * 1.7);
      c = mix(vec3(1.0, 0.80, 0.52), base, 0.35);
      e = 8.0 * smoothstep(0.45, 0.75, bl) * (1.0 - g / hold);
      r = 0.22;
    } else {
      const float SEG = ${(STARS.segments - 1).toFixed(1)};
      // 颜色和亮度按顶点算：上一段的尾就是下一段的头，整条火丝没有接缝
      float j = aIdx.y, je = strobe ? 0.0 : j + 1.0 - position.x, age = je / SEG, head = strobe ? 1.0 : 2.0 * max(1.0 - je, 0.0);
      // 靠近星头的一段分得细：那里正在拐弯下坠
      float a0 = tail * pow(j / SEG, 1.45), a1 = tail * pow((j + 1.0) / SEG, 1.45);
      float x1 = x - a0, x0 = max(x - a1, 0.0);
      if (x1 <= 0.0) return;
      p1 = star(S.xyz, d, C.w, k, vt, x1) + fall(a0);
      p0 = strobe ? p1 : star(S.xyz, d, C.w, k, vt, x0) + fall(a1);
      float lf = smoothstep(life, life * 0.45, x);
      // 刚离开爆心的一瞬是白热的，马上落回本色；一部分星药烧到后段转成金银色
      c = mix(base, vec3(1.0, 0.86, 0.64), 0.50 * exp(-x * 9.0) + 0.12 * min(head, 1.0));
      if (kind == 0.0) c = mix(c, vec3(1.0, 0.72, 0.38), smoothstep(0.9, 1.3, x + 0.5 * q.z) * step(0.62, h1(q.w * 37.0)) * 0.85);
      c = mix(c, ember, smoothstep(0.0, 0.75, age) * (willow || palm ? 0.70 : 0.40));
      c = mix(c, vec3(0.55, 0.055, 0.010), smoothstep(0.60, 1.0, age) * 0.75);
      float tw = 0.25 + 1.45 * h1(q.w * 91.0 + floor(uTime * 30.0) + je * 3.7);
      e = lf * mix(1.0, tw, smoothstep(0.25, 1.1, x) * (0.40 + 0.60 * age)) * pow(max(1.0 - age * 0.95, 0.0), willow ? 1.15 : 1.8);
      // 星点还挤在一起时单颗压暗：绽开的瞬间是一团有丝缕的火，不是一只白球
      e *= pow(1.0 - exp(-k * x), 1.35) * (palm ? 8.0 : willow ? 3.6 : 4.8) * (0.35 + 1.1 * q.w * q.w + 0.5 * head);
      r = mix(palm ? 0.60 : 0.26, 0.09, sqrt(age));
      if (strobe) {
        e = 10.0 * lf * smoothstep(0.05, 0.3, x) * smoothstep(0.62, 0.80, h1(q.w * 57.0 + floor(uTime * 22.0 + q.z * 5.0) * 1.3));
        r = 0.30;
      }
    }
  }
  // 镜头在这个时间片里也在动：火丝扫过的是一块平行四边形，直接画出整块面积，相邻子帧严丝合缝。
  // 只画"某一刻的线"的话，横着甩镜头时 40 个子帧就是 40 根并排的线，像织物的纹路
  bool cam = uMirror < 0.5, point = p0 == p1;
  mat4 A = cam ? uVP0 : uVP, B = cam ? uVP1 : uVP;
  vec4 a0 = A * vec4(p0, 1.0), a1 = B * vec4(p0, 1.0), b0 = A * vec4(p1, 1.0), b1 = B * vec4(p1, 1.0);
  if (min(min(a0.w, a1.w), min(b0.w, b1.w)) < 0.5) return;
  vec2 hr = uRes * 0.5, pa0 = a0.xy / a0.w * hr, pa1 = a1.xy / a1.w * hr, pb0 = b0.xy / b0.w * hr, pb1 = b1.xy / b1.w * hr;
  float dist = distance(p1, uEye);
  r /= dist * uPix;
  float w = max(r, 0.75 * uPxScale), z = clamp(mix(a0.z / a0.w, b0.z / b0.w, position.x), -1.0, 1.0);
  vD = dist;
  vC = c * e * min(1.0, r / w) * (cam ? uShut : 1.0);
  if (point) {
    // 单颗火星没有长度，它的轨迹就是镜头扫过的那一小段。镜像通道没有时间片，保留抖动来抗锯齿
    vDot = 1.0;
    vC *= 0.75;
    gl_Position = vec4((dash(pb0, pb1, w) + (cam ? vec2(0.0) : uAA)) / hr, z, 1.0);
    return;
  }
  vec2 sa = 0.5 * (pa0 + pa1), sb = 0.5 * (pb0 + pb1);
  vec2 mv = position.x < 0.5 ? pa1 - pa0 : pb1 - pb0;
  vec2 dl = sb - sa;
  float L = length(dl);
  vec2 t = L > 1e-3 ? dl / L : vec2(0.0, 1.0), n = vec2(-t.y, t.x);
  float across = dot(mv, n);
  // 镜头静止时靠子像素抖动抗锯齿；扫起来以后扣掉抖动、改用像素宽的积分，相邻子帧的边才对得齐
  float still = cam ? 1.0 - smoothstep(0.3, 1.2, length(mv)) : 1.0;
  vW = vec3(0.0, 0.5 * abs(across) / w, 0.5 * (1.0 - still) / w);
  vW.x = position.y * (1.0 + vW.y + vW.z);
  // 只有星头要圆头，中间各段首尾相接、不出头
  float cap = aIdx.y > 50.0 ? 0.5 : aIdx.y < 0.5 ? 0.5 * position.x : 0.0;
  vec2 s = mix(sa, sb, position.x) - uAA * (1.0 - still) + t * (position.x * 2.0 - 1.0) * w * cap
    + position.y * (n * (w + 0.5 * (1.0 - still)) + 0.5 * mv * (across < 0.0 ? -1.0 : 1.0));
  gl_Position = vec4(s / hr, z, 1.0);
}`;
export const FIREWORK_FRAG = /* glsl */ `
precision highp float;
precision highp sampler2D;
${DEPTH}
in vec3 vC;
in float vD;
in vec3 vW;
flat in float vDot;
layout(location = 0) out vec4 oC;
layout(location = 1) out vec4 oS;
${DASH_FRAG}
void main() {
  clipDepth(vD);
  // 火丝横着被镜头扫过；单颗火星沿着去向被扫过
  float a = vDot > 0.5 ? dash() : sweep(vW.x, vW.y, vW.z);
  oC = vec4(vC * a, 0.0);
  oS = vec4(0.0);
}`;
