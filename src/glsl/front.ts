import {COMMON, DASH_FRAG, DASH_VERT, WAVE} from './common';
import {ARRIVAL} from '../film/wave';

/**
 * 三维 simplex 噪声。格点是四面体、梯度来自整数哈希：没有值噪声那种沿坐标轴排开的方格，
 * 也不查噪声贴图，所以 4K 下放大到 100% 仍然是连续曲线。一次给出三路互不相关的结果，正好够域扭曲用。
 */
export const SIMPLEX = /* glsl */ `
uvec3 pcg3(uvec3 v) {
  v = v * 1664525u + 1013904223u;
  v.x += v.y * v.z; v.y += v.z * v.x; v.z += v.x * v.y;
  v ^= v >> 16u;
  v.x += v.y * v.z; v.y += v.z * v.x; v.z += v.x * v.y;
  return v;
}
vec3 snGrad(uint u) { return vec3(float(u & 1023u), float((u >> 10u) & 1023u), float((u >> 20u) & 1023u)) / 511.5 - 1.0; }
vec3 snCorner(vec3 i, vec3 x) {
  uvec3 h = pcg3(uvec3(ivec3(i) + 16384));
  return vec3(dot(snGrad(h.x), x), dot(snGrad(h.y), x), dot(snGrad(h.z), x));
}
/** 均方根约 0.36，99% 落在 ±1 以内 */
vec3 sn3(vec3 p) {
  vec3 s = floor(p + dot(p, vec3(1.0 / 3.0)));
  vec3 x0 = p - s + dot(s, vec3(1.0 / 6.0));
  vec3 e = step(x0.yzx, x0), l = 1.0 - e;
  vec3 i1 = min(e, l.zxy), i2 = max(e, l.zxy);
  vec3 x1 = x0 - i1 + 1.0 / 6.0, x2 = x0 - i2 + 1.0 / 3.0, x3 = x0 - 0.5;
  vec4 w = max(0.5 - vec4(dot(x0, x0), dot(x1, x1), dot(x2, x2), dot(x3, x3)), 0.0);
  w *= w;
  w *= w;
  return 100.0 * (w.x * snCorner(s, x0) + w.y * snCorner(s + i1, x1) + w.z * snCorner(s + i2, x2) + w.w * snCorner(s + 1.0, x3));
}
`;

/**
 * 颜料前沿的形状。先按方向取大瓣，定整圈轮廓；再把取样点做两层域扭曲，
 * 在揉过的坐标上累加五个倍频的 simplex 噪声——火舌互相缠绕，边缘越放大越细，看不出任何网格方向。
 */
export const FRONT = /* glsl */ `
${SIMPLEX}
/** 某个方向上前沿比平均半径多冲出去的比例 */
float frontLobe(vec3 dir) {
  vec3 a = sn3(dir * 1.55 + 3.1);
  float t = 1.0 - abs(sn3(dir * 3.4 + a * 0.45 + 11.0).x);
  return 0.20 * a.y + 0.34 * (t * t * t - 0.46);
}
/** 0 熔金 → 1 电光蓝。火边、余温、火星都查这一个函数，同一处永远是同一种颜色 */
float frontHue(vec3 P) {
  vec3 a = sn3(P * 0.17 + 5.3);
  return smoothstep(-0.02, 0.26, sn3(P * 0.23 + a * 0.55 + 31.0).x + 0.10 * a.z);
}
/** 只算大瓣、不算细节的前沿距离（米，>0 为圈内）。细节最多让它挪动两三米 */
float frontCoarse(vec3 P) {
  vec3 d = P - uWave.xyz;
  float r = length(d), R = uWave.w;
  return R * (1.0 + frontLobe(d / max(r, 0.01)) * (1.0 - exp(-R * 0.16))) - r;
}
/** 两层域扭曲。w1 = 第一层的位移噪声 */
vec3 frontWarp(vec3 P, out vec3 w1) {
  float lift = uTime * 0.9;
  w1 = sn3(P * 0.58 + vec3(1.7, -lift * 0.35, 9.2));
  vec3 q = P + w1 * vec3(0.62, 0.50, 0.62);
  return q + sn3(q * 1.55 + vec3(17.0, -lift * 0.8, 4.0)) * 0.25;
}
/**
 * 返回到前沿的带符号距离（米，>0 为圈内）；q、w1 = frontWarp(P) 揉出来的坐标和它的第一层位移，aux = 三路与前沿同源的细节噪声，给明暗和烟丝用。
 * foot = 画面上走一个像素，揉过的坐标走多远：扭曲会把局部压密好几倍，一圈不足四五个像素的倍频谁也采不准，
 * 只会织出指纹一样的细纹，所以按 foot 淡到它自己的平均值。
 */
float frontAt(vec3 P, vec3 q, vec3 w1, float foot, out vec3 aux) {
  float a = 0.82, f = 1.05, s = 0.0, rise = uTime * 0.45;
  aux = vec3(0.0);
  for (int i = 0; i < 5; i++) {
    float keep = 1.0 - smoothstep(0.16, 0.36, f * foot);
    // 低频取脊，拉出一条条火舌；高频取原值，把火舌的边撕毛
    if (keep > 0.0) {
      vec3 n = sn3(q * f + vec3(float(i) * 7.3, -rise, float(i) * 3.1));
      s += a * (i < 2 ? mix(0.19, 0.62 - 1.5 * abs(n.x), keep) : n.x * keep);
      aux += n * a * keep;
    } else if (i < 2) s += a * 0.19;
    a *= 0.50;
    f *= 2.13;
  }
  return frontCoarse(P) + (s + 0.35 * w1.x) * (1.0 - exp(-uWave.w * 0.16));
}
float frontField(vec3 P, float foot, out vec3 aux) {
  vec3 w1, q = frontWarp(P, w1);
  return frontAt(P, q, w1, foot, aux);
}
`;

const N = ARRIVAL.length;
/**
 * 前沿扫过墙面、地面和空中的雨雾时迸出来的火星。每一颗都是真实的三维粒子：
 * 出生在前沿刚好烧到的那一点那一刻，沿法线和扩散方向弹开，受阻力、热气上托和重力；
 * 画出来的是它在这个子帧里真正走过的那一小段，头亮尾尖。
 */
export const EMBER_VERT = /* glsl */ `
${COMMON}
${WAVE}
${FRONT}
in vec3 position;
in vec4 aA;            // 出生位置 + 随机数
in vec4 aB;            // 所在表面的法线（空中为 0）+ 随机数
uniform float uArr[${N}]; // 前沿平均半径走到第 i 格（见 film/wave.ts 的 ARRIVAL）的时刻
uniform mat4 uVP0;
uniform mat4 uVP1;
uniform vec3 uT;
uniform vec2 uRes;
uniform float uPix;
uniform float uPxScale;
uniform float uShut;       // 快门开合的渐变，光迹两头自然收尖
out vec3 vCol;
out float vD;
${DASH_VERT}
float arrive(float r) {
  float x = clamp(r, 0.0, ${(N - 1.001).toFixed(3)});
  int i = int(x);
  return mix(uArr[i], uArr[i + 1], x - float(i));
}
vec3 V0, SW;
vec3 at(float x) {
  const float k = 3.1;
  vec3 p = aA.xyz + V0 * (1.0 - exp(-k * x)) / k;
  p += SW * (1.0 - cos(x * (5.0 + 9.0 * aB.w))) * 0.10;
  p.y += 0.85 * x * x - 1.15 * x * x * x;
  return p;
}
void main() {
  gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
  vCol = vec3(0.0); vS = vec2(0.0); vD = 0.0; vH = vec2(0.0);
  vec3 d = aA.xyz - uWave.xyz;
  float r = length(d);
  vec3 dir = d / max(r, 0.01);
  vec3 h = h32(vec2(aA.w * 7919.0, aB.w * 6131.0));
  float t0 = arrive(r / (1.0 + frontLobe(dir) * (1.0 - exp(-r * 0.16)))) + 0.05 * (h.x - 0.35);
  float x = uT.z - t0, life = 0.16 + 0.62 * h.y * h.y;
  if (x < 0.0 || x > life) return;
  vec3 rnd = h32(vec2(aB.w * 4051.0, aA.w * 977.0)) * 2.0 - 1.0;
  V0 = normalize(dir * 0.75 + aB.xyz * 0.95 + rnd * 0.95) * mix(1.2, 8.5, h.z * h.z);
  SW = h32(vec2(aA.w * 313.0, aB.w * 211.0)) * 2.0 - 1.0;
  vec3 pm = at(x);
  if (pm.y < 0.015) return;
  vec3 p0 = at(max(uT.x - t0, 0.0)), p1 = at(max(uT.y - t0, 0.0));
  vec4 a = uVP0 * vec4(p0, 1.0), b = uVP1 * vec4(p1, 1.0);
  if (a.w < 0.3 || b.w < 0.3) return;
  vec2 hr = uRes * 0.5;
  float dist = distance(pm, uEye);
  float rad = mix(0.0022, 0.0085, h.x * h.x * h.x) / (dist * uPix) * smoothstep(0.35, 1.8, dist);
  float w = max(rad, 0.62 * uPxScale);
  gl_Position = vec4(dash(a.xy / a.w * hr, b.xy / b.w * hr, w) / hr, 0.0, 1.0);
  vD = dist;
  float el = frontHue(aA.xyz), hot = exp(-x * 7.0), k = x / life;
  vec3 c = mix(mix(vec3(1.0, 0.24, 0.012), vec3(1.0, 0.60, 0.20), hot), mix(vec3(0.02, 0.20, 1.0), vec3(0.32, 0.74, 1.0), hot), el);
  float tw = 0.72 + 0.28 * sin(x * (60.0 + 50.0 * h.z) + aA.w * 40.0);
  vCol = c * (rad / w) * uShut * (9.0 + 34.0 * hot) * tw * (1.0 - k * k) * smoothstep(0.0, 0.012, x);
}`;

export const EMBER_FRAG = /* glsl */ `
precision highp float;
precision highp sampler2D;
uniform sampler2D tG;
in vec3 vCol;
in float vD;
layout(location = 0) out vec4 oC;
layout(location = 1) out vec4 oS;
${DASH_FRAG}
void main() {
  if (vD > texelFetch(tG, ivec2(gl_FragCoord.xy), 0).z) discard;
  oC = vec4(vCol * dash() * 1.26, 0.0);
  oS = vec4(0.0);
}`;
