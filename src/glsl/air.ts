import {COMMON} from './common';

const DEPTH = /* glsl */ `
uniform sampler2D tG;
uniform float uMirror;
void clipDepth(float d) {
  // 主画面与几何缓冲手动比较；镜像通道用自己的硬件深度
  if (uMirror < 0.5 && d > texelFetch(tG, ivec2(gl_FragCoord.xy), 0).z) discard;
}
`;

/** 楼顶激光：面向镜头的长条光束，由空气里的雨雾显形 */
export const BEAM_VERT = /* glsl */ `
precision highp float;
in vec3 position;
in vec4 aO;
in vec4 aD;
in vec4 aC;
uniform mat4 uVP;
uniform vec3 uEye;
uniform float uTime;
uniform float uPix;
uniform vec4 uPulse;
uniform float uBeams;
uniform vec4 uKow;
out vec3 vP;
out vec3 vC;
out vec2 vS;
void main() {
  float yaw = aD.x + aD.z * sin(uTime * 1.15 + aD.w * 6.0);
  float pit = aD.y + 0.10 * sin(uTime * 0.9 + aD.w * 11.0);
  // 港岛朝 -Z 射出激光；九龙（group 3）朝 +Z 射出更粗的探照灯
  bool kow = aC.w > 2.5;
  vec3 d = vec3(sin(yaw) * cos(pit), sin(pit), (kow ? 1.0 : -1.0) * cos(yaw) * cos(pit));
  float s = position.x * position.x;
  vec3 c = aO.xyz + d * s * aO.w;
  vec3 side = normalize(cross(d, uEye - c));
  float w = max(0.35 + 0.6 * s, distance(c, uEye) * uPix * 0.9);
  vP = c + side * position.y * w;
  float g = aC.w < 1.5 ? uPulse.x : uPulse.y;
  vC = aC.rgb * (0.25 + 1.25 * g + 0.5 * uPulse.z) * uBeams * (0.35 / w + 0.25);
  if (kow) {
    w = 1.5 + 11.0 * s;
    vP = c + side * position.y * w;
    vC = aC.rgb * uKow.z * (0.30 + 0.55 * uPulse.x + 0.75 * uPulse.z) / (0.55 + 1.6 * s);
  }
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
  float a = exp(-vS.y * vS.y * 5.0) * pow(1.0 - vS.x, 1.6);
  a *= 0.55 + 0.9 * noise3(vP * 0.045 + vec3(uTime * 0.6, 0.0, 0.0));
  a *= smoothstep(0.0, 25.0, d);
  oC = vec4(vC * a, 0.0);
  oS = vec4(0.0);
}`;

/** 烟花：每颗星拖着若干段余烬，位置完全由解析弹道给出 */
export const FIREWORK_VERT = /* glsl */ `
${COMMON}
in vec3 position;
in vec4 aSeed;   // 方向 u v、速度差、随机
in vec2 aIdx;    // 弹序号、余烬段
uniform mat4 uVP;
uniform float uPix;
uniform vec2 uRes;
uniform vec4 uShellP[12]; // 位置 + 起爆时刻
uniform vec4 uShellC[12]; // 颜色 + 半径
uniform vec4 uShellK[12]; // 花芯颜色 + 弹型
out vec3 vC;
out vec2 vS;
out float vD;
vec3 star(vec4 S, float R, float x, float kind, float inner) {
  float z = aSeed.x * 2.0 - 1.0, a = aSeed.y * 6.28318;
  float r = sqrt(max(1.0 - z * z, 0.0));
  vec3 d = vec3(cos(a) * r, z, sin(a) * r);
  // 真实礼花弹的星药装填不均：速度有散布，棕榈弹的枝条差异更大
  float sp = (kind > 1.5 ? 0.74 + 0.36 * aSeed.z : 0.86 + 0.18 * aSeed.z) * mix(1.0, 0.44, inner);
  float drag = kind > 0.5 && kind < 1.5 ? 2.25 : 2.8;
  vec3 p = d * R * sp * (1.0 - exp(-drag * x)) * 1.05;
  float g = kind > 0.5 && kind < 1.5 ? 17.0 : (kind > 1.5 ? 10.0 : 5.5);
  p.y -= g * x * x * (0.8 + 0.4 * aSeed.w);
  p.x += 3.0 * x * x;
  return S.xyz + p;
}
void main() {
  gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
  vC = vec3(0.0); vS = vec2(0.0); vD = 0.0;
  int k = int(aIdx.x + 0.5);
  vec4 S = uShellP[k], C = uShellC[k], K = uShellK[k];
  float x = uTime - S.w;
  if (x < 0.0 || x > 2.6) return;
  bool willow = K.w > 0.5 && K.w < 1.5, palm = K.w > 1.5;
  if (palm && aSeed.w > 0.24) return;
  float inner = !willow && !palm ? step(aSeed.w, 0.30) : 0.0;
  float DT = willow ? 0.088 : palm ? 0.070 : mix(0.040, 0.030, inner);
  float x1 = x - aIdx.y * DT, x0 = x1 - DT * 1.04;
  if (x1 <= 0.0) return;
  vec3 p0 = star(S, C.w, max(x0, 0.0), K.w, inner), p1 = star(S, C.w, x1, K.w, inner);
  vec4 a = uVP * vec4(p0, 1.0), b = uVP * vec4(p1, 1.0);
  if (a.w < 0.5 || b.w < 0.5) return;
  vec2 sa = a.xy / a.w * uRes * 0.5, sb = b.xy / b.w * uRes * 0.5;
  vec2 d = sb - sa;
  float L = length(d);
  vec2 t = L > 1e-3 ? d / L : vec2(0.0, 1.0), n = vec2(-t.y, t.x);
  float dist = distance(p1, uEye);
  float age = aIdx.y / 10.0;
  float r = mix(palm ? 0.95 : 0.46, 0.13, sqrt(age)) / (dist * uPix);
  float w = max(r, 0.8);
  vec2 s = mix(sa, sb, position.x) + t * (position.x * 2.0 - 1.0) * w * 0.5 + n * position.y * w;
  float z = mix(a.z / a.w, b.z / b.w, position.x);
  gl_Position = vec4(s / (uRes * 0.5), clamp(z, -1.0, 1.0), 1.0);
  float life = smoothstep(willow ? 2.6 : 2.2, 1.1 + 0.6 * aSeed.w, x);
  float tw = 0.55 + 0.9 * h1(aSeed.w * 91.0 + floor(x * 26.0) + aIdx.y);
  float e = life * mix(1.0, tw, smoothstep(0.4, 1.0, x)) * pow(1.0 - age, willow ? 1.1 : 1.8);
  vec3 base = mix(C.rgb, K.rgb, inner);
  vec3 c = mix(base, vec3(1.0, 0.92, 0.78), 0.8 * exp(-x * 5.5) + 0.16 * step(aIdx.y, 0.5));
  c = mix(c, vec3(1.0, 0.42, 0.10), smoothstep(0.05, 1.0, age) * (willow || palm ? 0.8 : 0.35));
  // 刚起爆时所有星点挤在一处，单颗亮度要压低，否则会糊成一个白球
  float crowd = mix(0.25, 1.0, smoothstep(0.0, 0.22, x));
  vC = c * e * crowd * (palm ? 15.0 : willow ? 9.0 : 12.0) * (1.0 + 1.6 * exp(-x * 8.0)) * min(1.0, r / w);
  vS = vec2(position.x * 2.0 - 1.0, position.y);
  vD = dist;
}`;
export const FIREWORK_FRAG = /* glsl */ `
precision highp float;
precision highp sampler2D;
${DEPTH}
in vec3 vC;
in vec2 vS;
in float vD;
layout(location = 0) out vec4 oC;
layout(location = 1) out vec4 oS;
void main() {
  clipDepth(vD);
  float a = 1.0 - vS.y * vS.y;
  oC = vec4(vC * a, 0.0);
  oS = vec4(0.0);
}`;
