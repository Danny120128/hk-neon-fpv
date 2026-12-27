import {COMMON, VOLUME, WAVE} from './common';
import {REFLECT, RIPPLE} from './ground';
import {ROAD_GLSL} from './roads';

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
uniform float uPxScale;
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

/** 周期条纹在一个像素里的精确覆盖率（与 tower.ts 同） */
float band(float x, float w, float p, float px) {
  float a = x - px * 0.5, b = x + px * 0.5;
  return sat(((floor(b / p) - floor(a / p)) * w + min(b - p * floor(b / p), w) - min(a - p * floor(a / p), w)) / px);
}
${ROAD_GLSL}

void main() {
  vec3 V = uEye - vP;
  float dist = length(V);
  V /= dist;
  vec2 p = vP.xz;
  float px = dist * uPix;
  bool land = vDat.x > 4.5;

  if (land) {
    // 中环地面：多车道路网与车流（见 roads.ts），再叠一层拉长的城市倒影
    float pw = uIgn.w > 1500.0 ? 1.0 : smoothstep(0.0, 8.0, uIgn.w - distance(vP, uIgn.xyz)) + 0.12;
    float wet, road;
    vec3 col = streets(vP, V, px, pw, wet, road);
    // 湿沥青朝镜头方向粗、横向细：霓虹和窗灯的倒影被抻成一道道竖条
    vec2 e = normalize(V.xz + 1.0e-4);
    vec3 m = vec3(0.0);
    float hit = mirDist(vP, V, dist);
    for (int i = 0; i < 4; i++) {
      vec2 g2 = slope2n(gl_FragCoord.xy, 11.0, i, 4, 1.0);
      vec2 sl = e * g2.x * 0.13 + vec2(-e.y, e.x) * g2.y * 0.028;
      m += min(mirror(vP, viewAt(vP, i, 4), normalize(vec3(sl.x, 1.0, sl.y)), hit).rgb, vec3(16.0));
    }
    float F = 0.03 + 0.97 * pow(1.0 - max(V.y, 0.0), 4.6);
    col += m * 0.25 * F * wet;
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
  float hit = mirDist(vP, V, dist);
  for (int i = 0; i < 7; i++) {
    vec2 sl = n + slope2n(gl_FragCoord.xy, 11.0, i, 7, rough);
    refl += min(mirror(vP, viewAt(vP, i, 7), normalize(vec3(sl.x, 1.0, sl.y)), hit).rgb, vec3(18.0));
  }
  refl /= 7.0;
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
