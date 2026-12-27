import {COMMON, VOLUME, WAVE} from './common';
import {REFLECT, RIPPLE} from './ground';

/**
 * 维港海面与中环地面（同一平面 y=0）。
 * 可分辨的浪用噪声梯度给法线，分辨不出的浪并入随机微表面，
 * 所以远处的霓虹倒影会自然拉成长长的竖向光带。
 */
export const WATER_FRAG = /* glsl */ `
${COMMON}
${VOLUME}
${WAVE}
${REFLECT}
${RIPPLE}
uniform float uPix;
uniform vec4 uPulse;
uniform vec4 uIgn;
uniform vec4 uBoat[3]; // 船位 xz + 航向 xz
uniform float uBoatK[3]; // 船体放大倍数
in vec3 vP;
in vec2 vUv;
flat in vec4 vDat;
layout(location = 0) out vec4 oC;
layout(location = 1) out vec4 oG;

vec2 grad(vec2 p) {
  float a = vnoise(p), e = 0.18;
  return vec2(vnoise(p + vec2(e, 0.0)) - a, vnoise(p + vec2(0.0, e)) - a) / e;
}
/** 船尾 V 字航迹：返回高度起伏的梯度方向与泡沫量 */
float wake(vec2 p, vec4 b, float k) {
  vec2 d = (p - b.xy) / k;
  float back = -dot(d, b.zw);
  float side = dot(d, vec2(-b.w, b.z));
  if (back < -14.0) return 0.0;
  float arm = abs(abs(side) - 3.6 - max(back, 0.0) * 0.24);
  float f = exp(-arm * arm * 0.35) * exp(-max(back, 0.0) / 55.0) * step(0.0, back);
  f += exp(-side * side * 0.16) * exp(-max(back - 14.0, 0.0) / 32.0) * step(14.0, back);
  return f;
}

void main() {
  vec3 V = uEye - vP;
  float dist = length(V);
  V /= dist;
  vec2 p = vP.xz;
  float px = dist * uPix;
  bool land = vDat.x > 4.5;

  if (land) {
    // 中环地面：湿柏油路网，车流是跑动的红白光点
    vec2 g = vec2(38.0, 29.0);
    vec2 q = p + vec2(19.0, 6.0);
    vec2 f = abs(fract(q / g) - 0.5) * g;
    vec2 id = floor(q / g);
    float rx = g.x * 0.5 - f.x, rz = g.y * 0.5 - f.y;
    float road = smoothstep(5.2, 4.6, min(rx, rz));
    vec3 col = vec3(0.004, 0.004, 0.006) + vec3(0.05, 0.026, 0.036) * 0.25;
    vec2 sl = slope2(gl_FragCoord.xy, 11.0, 0.07);
    vec4 m = mirror(vP, V, normalize(vec3(sl.x, 1.0, sl.y)), dist);
    float F = 0.03 + 0.97 * pow(1.0 - max(V.y, 0.0), 4.6);
    col += min(m.rgb, vec3(16.0)) * F * mix(0.35, 0.9, road);
    bool alongZ = rx < rz;
    float s = alongZ ? p.y : p.x;
    float lane = (alongZ ? q.x - (floor(q.x / g.x + 0.5)) * g.x : q.y - (floor(q.y / g.y + 0.5)) * g.y);
    float dirn = sign(lane);
    float v = s + dirn * uTime * 14.0;
    float cell = floor(v / 7.0 + (alongZ ? id.x : id.y) * 3.7);
    float on = step(0.40, h1(cell * 1.7 + dirn * 9.0 + (alongZ ? id.x : id.y)));
    float cx = (fract(v / 7.0 + (alongZ ? id.x : id.y) * 3.7) - 0.5) * 7.0;
    float cy = abs(abs(lane) - 2.4);
    float rr = max(0.34, px * 0.8);
    float car = exp(-(cx * cx * 0.35 + cy * cy) / (rr * rr)) * on * road * min(1.0, 0.16 / (rr * rr) * 1.4);
    float pw = uIgn.w > 1500.0 ? 1.0 : smoothstep(0.0, 8.0, uIgn.w - distance(vP, uIgn.xyz)) + 0.12;
    col += (dirn > 0.0 ? vec3(1.0, 0.06, 0.03) : vec3(1.0, 0.88, 0.66)) * car * 7.0 * pw;
    // 路灯洒下的光斑
    vec2 lf = vec2(alongZ ? abs(lane) - 5.4 : abs(lane) - 5.4, (fract(s / 13.0) - 0.5) * 13.0);
    col += vec3(1.0, 0.60, 0.28) * 0.34 * exp(-dot(lf, lf) * 0.11) * road * pw;
    oC = vec4(col, 0.6);
    oG = vec4(octEnc(vec3(0.0, 1.0, 0.0)), dist, 0.25);
    return;
  }

  // 四级波浪：分辨率不足的一级转成粗糙度
  vec2 n = vec2(0.0);
  float var = 0.0;
  float t = uTime;
  float sc = 11.0, am = 0.075;
  for (int i = 0; i < 4; i++) {
    float vis = smoothstep(0.55, 0.16, px / max(V.y, 0.05) / sc * 0.7);
    vec2 dr = vec2(0.7 - 0.5 * float(i), 1.0) * t * (0.9 + 0.25 * float(i));
    if (vis > 0.01) n += grad((p + dr) / sc + float(i) * 19.7) * am * vis;
    var += am * am * 0.22 * (1.0 - vis);
    sc *= 0.38;
    am *= 0.86;
  }
  float wk = 0.0;
  for (int i = 0; i < 3; i++) wk += wake(p, uBoat[i], uBoatK[i]);
  n += grad(p * 1.4 + t) * 0.35 * wk;
  float nearF = 1.0 - smoothstep(10.0, 32.0, dist);
  if (nearF > 0.0) n += rippleN(p, t) * 0.11 * nearF;

  vec3 refl = vec3(0.0);
  float rough = sqrt(var + 0.0011);
  for (int i = 0; i < 3; i++) {
    vec2 sl = n + slope2(gl_FragCoord.xy, 11.0 + float(i) * 5.0, rough);
    vec3 m = normalize(vec3(sl.x, 1.0, sl.y));
    refl += min(mirror(vP, V, m, dist).rgb, vec3(18.0));
  }
  refl /= 3.0;
  vec3 N = normalize(vec3(n.x, 1.0, n.y));
  float F = 0.02 + 0.98 * pow(1.0 - max(dot(N, V), 0.0), 5.0);
  // 粗糙海面在掠射角的菲涅耳会被浪坡压低
  F = mix(F, F * 0.74, sat(rough * 6.0));
  F = max(F, 0.05);
  vec3 body = vec3(0.0016, 0.0050, 0.0068) + vec3(0.010, 0.014, 0.020) * sat(n.y * 2.0 + 0.2);
  vec3 col = body + refl * F * 1.28;
  float foam = wk * smoothstep(0.42, 0.75, fbm2(p * 1.7 + t * 0.4));
  col += vec3(0.22, 0.20, 0.22) * foam * 0.55;
  oC = vec4(col, 0.6);
  oG = vec4(octEnc(vec3(0.0, 1.0, 0.0)), dist, 0.6);
}`;
