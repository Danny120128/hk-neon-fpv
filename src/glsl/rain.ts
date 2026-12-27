import {COMMON, SWEEP, VOLUME, WAVE} from './common';

/**
 * 雨丝：每个子帧只画该子帧时间片内的位移，相邻子帧首尾相接，
 * 累积后就是连续的真实拖影，不会出现一串离散的点。
 */
export const RAIN_VERT = /* glsl */ `
${COMMON}
${VOLUME}
${WAVE}
in vec3 position;
in vec4 aSeed;
uniform mat4 uVP0;
uniform mat4 uVP1;
uniform vec3 uT;       // 子帧起、止、中点
uniform mat4 uVPa;     // 整次曝光起、止时刻的相机
uniform mat4 uVPb;
uniform vec3 uTf;      // 整次曝光的起、止、中点
uniform vec3 uBoxC;
uniform vec3 uBox;
uniform vec3 uWind;
uniform vec2 uRes;
uniform float uPix;
uniform float uPxScale;
uniform float uRainGain;
uniform float uShut;       // 快门开合的渐变，光迹两头自然收尖
out vec3 vCol;
out vec2 vS;
out float vD;
flat out float vH;     // 这个时间片走过的半程 ÷ 雨丝半宽
flat out vec2 vK;      // 圈内覆盖率、粉笔浓度
void main() {
  vec3 vel = uWind * (0.82 + 0.36 * aSeed.w);
  vec3 o = uBoxC - uBox * 0.5;
  vec3 pm = o + mod(aSeed.xyz * uBox + vel * uT.z - o, uBox);
  // 圈外是"画"出来的雨：每个子帧都落同一笔——雨滴在整次曝光里真正划过的那条线
  float ck = uWave.w > 400.0 ? 1.0 : smoothstep(-0.4, 0.4, waveCoarse(pm));
  bool drawn = ck < 0.5;
  vec3 pf = pm + vel * (uTf.z - uT.z);
  vec3 p0 = drawn ? pf + vel * (uTf.x - uTf.z) * 1.6 : pm + vel * (uT.x - uT.z);
  vec3 p1 = drawn ? pf + vel * (uTf.y - uTf.z) * 1.6 : pm + vel * (uT.y - uT.z);
  vec4 a = (drawn ? uVPa : uVP0) * vec4(p0, 1.0), b = (drawn ? uVPb : uVP1) * vec4(p1, 1.0);
  gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
  vCol = vec3(0.0); vS = vec2(0.0); vD = 0.0; vK = vec2(0.0); vH = 0.0;
  if (a.w < 0.12 || b.w < 0.12) return;
  vec2 sa = a.xy / a.w * uRes * 0.5, sb = b.xy / b.w * uRes * 0.5;
  vec2 d = sb - sa;
  float L = length(d);
  vec2 t = L > 1e-3 ? d / L : vec2(0.0, 1.0);
  float dist = distance(pm, uEye);
  float r = 0.0016 / (dist * uPix);
  float w = max(r, 0.75 * max(uPxScale, 0.67)); // 按输出高度等比加粗，4K 与 1080p 观感一致
  vec2 n = vec2(-t.y, t.x);
  vec2 s = mix(sa, sb, position.x) + t * (position.x * 2.0 - 1.0) * w + n * position.y * w;
  float z = mix(a.w, b.w, position.x);
  gl_Position = vec4(s / (uRes * 0.5), 0.0, 1.0);
  vS = vec2(position.x * 2.0 - 1.0, position.y);
  vD = dist;
  vH = 0.5 * L / w;
  float e = 1.5 * r / w * uShut;
  float fade = smoothstep(0.35, 1.4, dist) * smoothstep(uBox.x * 0.5, uBox.x * 0.32, dist);
  float roof = 1.0;
  vec3 f = fluence(pm) * 1.5 + uAmb * 6.0;
  vCol = f * e * fade * uRainGain * roof * (0.5 + aSeed.w);
  float chalk = min(r / w * 4.5, 1.0) * fade * (0.25 + 0.75 * aSeed.w);
  vK = vec2(ck, chalk);
}`;

export const RAIN_FRAG = /* glsl */ `
precision highp float;
precision highp sampler2D;
uniform sampler2D tG;
in vec3 vCol;
in vec2 vS;
in float vD;
flat in vec2 vK;
flat in float vH;
layout(location = 0) out vec4 oC;
layout(location = 1) out vec4 oS;
${SWEEP}
void main() {
  float z = texelFetch(tG, ivec2(gl_FragCoord.xy), 0).z;
  if (vD > z) discard;
  float a = max(1.0 - vS.y * vS.y, 0.0);
  oC = vec4(vCol * a * sweep(vS.x * (1.0 + vH), vH) * vK.x, 0.0);
  // 笔触两端收尖
  float taper = smoothstep(1.0, 0.45, abs(vS.x));
  oS = vec4(vec3(0.80, 0.86, 0.95) * a * vK.y * taper * 0.62 * (1.0 - vK.x), 0.0);
}`;

/** 颜料落地炸起的飞沫：确定性弹道，自发光。细而亮，飞出去就迅速变细、熄灭，不留一地彩色纸屑 */
export const SPLASH_VERT = /* glsl */ `
${COMMON}
${WAVE}
in vec3 position;
in vec4 aSeed;
uniform mat4 uVP0;
uniform mat4 uVP1;
uniform vec3 uT;
uniform float uT0;
uniform vec2 uRes;
uniform float uPix;
uniform float uPxScale;
uniform float uShut;       // 快门开合的渐变，光迹两头自然收尖
out vec3 vCol;
out vec2 vS;
out float vD;
flat out float vH;
vec3 at(float x) {
  float a = aSeed.x * 6.28318;
  float el = mix(0.25, 1.35, aSeed.y);
  float sp = mix(3.0, 17.0, aSeed.z * aSeed.z);
  vec3 v = vec3(cos(a) * cos(el), sin(el), sin(a) * cos(el) * 0.55) * sp;
  // 空气阻力 + 重力
  float k = 1.9;
  vec3 p = v * (1.0 - exp(-k * x)) / k;
  p.y -= 4.4 * x * x;
  return uWave.xyz + p;
}
void main() {
  gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
  vCol = vec3(0.0); vS = vec2(0.0); vD = 0.0; vH = 0.0;
  float x = uT.z - uT0;
  if (x < 0.0 || x > 1.6) return;
  vec3 pm = at(x);
  if (pm.y < 0.02) return;
  vec3 p0 = at(max(uT.x - uT0, 0.0)), p1 = at(max(uT.y - uT0, 0.0));
  vec4 a = uVP0 * vec4(p0, 1.0), b = uVP1 * vec4(p1, 1.0);
  if (a.w < 0.15 || b.w < 0.15) return;
  vec2 sa = a.xy / a.w * uRes * 0.5, sb = b.xy / b.w * uRes * 0.5;
  vec2 d = sb - sa;
  float L = length(d);
  vec2 t = L > 1e-3 ? d / L : vec2(0.0, 1.0);
  float dist = distance(pm, uEye);
  // 贴着镜头飞过的颜料滴会变成一根粗管子：越近越细，直至隐去
  float r = mix(0.0035, 0.0150, pow(aSeed.w, 4.0)) * exp(-x * 1.3) / (dist * uPix) * smoothstep(0.9, 5.0, dist);
  float w = max(r, 0.9 * uPxScale);
  vec2 n = vec2(-t.y, t.x);
  vec2 s = mix(sa, sb, position.x) + t * (position.x * 2.0 - 1.0) * w + n * position.y * w;
  gl_Position = vec4(s / (uRes * 0.5), 0.0, 1.0);
  vH = 0.5 * L / w;
  vS = vec2((position.x * 2.0 - 1.0) * (1.0 + vH), position.y);
  vD = dist;
  float h = fract(aSeed.x * 17.3 + aSeed.w * 5.1);
  vec3 c = h < 0.42 ? vec3(1.0, 0.012, 0.30) : h < 0.78 ? vec3(1.0, 0.38, 0.035) : vec3(0.03, 0.34, 1.0);
  c = mix(c, vec3(1.0, 0.82, 0.55), exp(-x * 14.0));
  vCol = c * (r / w) * uShut * (11.0 + 30.0 * exp(-x * 7.0)) * exp(-x * 2.6) * (0.35 + 1.3 * fract(aSeed.w * 29.0));
}`;

export const SPLASH_FRAG = /* glsl */ `
precision highp float;
precision highp sampler2D;
uniform sampler2D tG;
in vec3 vCol;
in vec2 vS;
in float vD;
flat in float vH;
layout(location = 0) out vec4 oC;
layout(location = 1) out vec4 oS;
${SWEEP}
void main() {
  if (vD > texelFetch(tG, ivec2(gl_FragCoord.xy), 0).z) discard;
  float a = max(1.0 - vS.y * vS.y, 0.0) * sweep(vS.x, vH);
  oC = vec4(mix(vCol, vec3(max(vCol.r, max(vCol.g, vCol.b))), a * a * 0.12) * a * 1.32, 0.0);
  oS = vec4(0.0);
}`;
