import {COMMON, VOLUME, WAVE} from './common';

export const GROUND_VERT = /* glsl */ `
precision highp float;
precision highp int;
in vec3 position;
in vec2 uv;
in vec4 aDat;
uniform mat4 uVP;
out vec3 vP;
out vec2 vUv;
flat out vec4 vDat;
void main() {
  vP = position;
  vUv = uv;
  vDat = aDat;
  gl_Position = uVP * vec4(position, 1.0);
}`;

/** 平面反射采样：镜像贴图的 alpha 里存着反射光线的命中距离，据此做正确视差的磨砂反射 */
export const REFLECT = /* glsl */ `
uniform sampler2D uMir;
uniform mat4 uVPmir;
uniform vec3 uEyeV; // 视点在这个子帧时间片里走过的位移

vec4 mirAt(vec3 H) {
  vec4 c = uVPmir * vec4(H, 1.0);
  vec2 uv = c.xy / max(c.w, 1e-3) * 0.5 + 0.5;
  uv.x = 1.0 - uv.x;
  uv = clamp(uv, vec2(0.002), vec2(0.998));
  return textureLod(uMir, uv, 0.0);
}
/** 沿镜面方向看，倒影里那样东西有多远。一个像素只需读一次，后面每多取一个磨砂样本只多一次贴图读取 */
float mirDist(vec3 P, vec3 V, float dg) { return max(mirAt(P + vec3(-V.x, V.y, -V.z) * 4.0).a - dg, 0.03); }
/**
 * n 个磨砂样本里第 i 个看向地面点的方向。倒影随视点走，比地面本身移动得快或慢；若整个子帧只用一个视点，
 * 积水里车灯的倒影每个子帧错开两三个像素，累积出来是一截梯子。把样本均匀铺在时间片里，拖影就连续了。
 */
vec3 viewAt(vec3 P, int i, int n) {
  return normalize(uEye + uEyeV * ((float(i) + ign(gl_FragCoord.xy, 47.0)) / float(n) - 0.5) - P);
}
/** P 地面点，V 指向视点，n 微表面法线，s 由 mirDist 给出 */
vec4 mirror(vec3 P, vec3 V, vec3 n, float s) {
  vec3 R = reflect(-V, n);
  R.y = abs(R.y) + 0.004;
  return mirAt(P + normalize(R) * s);
}
`;

/** 雨滴在积水上激起的同心波纹，返回法线 xz 扰动 */
export const RIPPLE = /* glsl */ `
vec2 rippleN(vec2 p, float t) {
  vec2 g = vec2(0.0);
  for (int k = 0; k < 2; k++) {
    float s = k == 0 ? 0.34 : 0.21;
    vec2 q = p / s + float(k) * 13.7;
    vec2 c = floor(q);
    for (int j = -1; j <= 1; j++) for (int i = -1; i <= 1; i++) {
      vec2 id = c + vec2(i, j);
      vec2 r = h22(id + float(k) * 91.0);
      float ph = t * (1.5 + r.x * 0.8) + r.y * 7.0;
      float cyc = floor(ph), a = fract(ph);
      vec2 o = h22(id + cyc * 17.0 + 5.0);
      vec2 d = q - (id + 0.15 + 0.7 * o);
      float L = length(d);
      float R = a * 1.25;
      float w = exp(-pow((L - R) / 0.085, 2.0)) * (1.0 - a) * (1.0 - a);
      g += d / max(L, 0.02) * cos((L - R) * 26.0) * w;
    }
  }
  return g;
}
`;

/** 街巷积水的分布，合成通道画颜料核的倒影时也要用 */
export const PUDDLE = /* glsl */ `
/** 返回：积水深度（>0 为水面） */
float puddle(vec2 p, float kind) {
  float n = fbm2(p * 0.42 + 3.3) * 0.72 + vnoise(p * 1.9 + 9.0) * 0.2 + vnoise(p * 5.7) * 0.08;
  float bias = kind < 0.5 ? 0.02 + 0.07 * smoothstep(0.7, 0.0, abs(p.y - 0.15)) : kind < 1.5 ? 0.06 * smoothstep(1.3, 0.0, min(abs(p.x + 3.3), abs(p.x + 15.7))) : -0.03;
  // 颜料落点必然是一汪水
  bias += 0.4 * smoothstep(2.3, 0.6, length(p - uWave.xz));
  return smoothstep(0.5, 0.57, n + bias);
}
`;

export const GROUND_FRAG = /* glsl */ `
${COMMON}
${VOLUME}
${WAVE}
${REFLECT}
${RIPPLE}
${PUDDLE}
uniform sampler2D uAtlas;
uniform float uPix;
uniform float uPxScale;
uniform float uImpact;
uniform float uWet;       // 倒影增益：只推亮部，不抬高暗部
in vec3 vP;
in vec2 vUv;
flat in vec4 vDat;
layout(location = 0) out vec4 oC;
layout(location = 1) out vec4 oG;

void main() {
  vec3 V = uEye - vP;
  float dist = length(V);
  V /= dist;
  float kind = vDat.x;
  vec2 p = vP.xz;
  // 石板缝、车道线的粗细和消失距离都按 1080p 的像素算，4K 里的线稿才一样粗、一样密
  float px = dist * uPix * uPxScale;
  float gz = px / max(V.y, 0.03);

  float n1 = fbm2(p * 0.8 + 11.0);
  float fine = texture(uNoise, p * 0.37).b;
  float grit = texture(uNoise, p * 1.7).a;
  float detail = 1.0 - smoothstep(0.02, 0.2, gz);
  vec3 alb;
  float joint = 0.0;
  if (kind < 0.5) {
    // 巷：旧石板，错缝铺
    vec2 s = vec2(0.92, 0.62);
    vec2 q = p / s;
    q.x += 0.5 * mod(floor(q.y), 2.0);
    vec2 c = floor(q), f = abs(fract(q) - 0.5) * s;
    float e = min(s.x * 0.5 - f.x, s.y * 0.5 - f.y);
    joint = smoothstep(0.012 + gz, 0.004, e) * (1.0 - smoothstep(0.05, 0.3, gz));
    alb = vec3(0.105, 0.1, 0.094) * (0.65 + 0.6 * h2(c)) * (0.6 + 0.8 * n1);
    // 中央排水渠铁格
    float dr = abs(p.y - 0.15);
    float grate = step(dr, 0.17);
    float bar = smoothstep(0.25, 0.4, abs(fract(p.x / 0.07) - 0.5)) * detail;
    alb = mix(alb, vec3(0.03) * (0.4 + 1.6 * bar), grate * 0.85);
    joint = max(joint, smoothstep(0.02 + gz, 0.0, abs(dr - 0.18)) * 0.8);
  } else if (kind < 1.5) {
    alb = vec3(0.036, 0.037, 0.04) * (0.55 + 0.9 * n1) * mix(1.0, 0.45 + 1.1 * grit, detail);
    float wear = 0.55 + 0.45 * smoothstep(0.3, 0.62, vnoise(p * 3.1) * 0.6 + grit * 0.4);
    vec3 white = vec3(0.62, 0.63, 0.62) * wear, yellow = vec3(0.72, 0.46, 0.04) * wear;
    float w = 0.05;
    // 车道线（虚线）、路缘双黄线、过街条纹
    float la = smoothstep(w + gz, w - gz * 0.5, abs(abs(p.x + 9.5) - 0.0)) * step(0.38, fract(p.y / 6.0));
    float lb = max(smoothstep(w + gz, w - gz * 0.5, abs(p.x + 3.12)), smoothstep(w + gz, w - gz * 0.5, abs(p.x + 3.36)));
    lb = max(lb, max(smoothstep(w + gz, w - gz * 0.5, abs(p.x + 15.88)), smoothstep(w + gz, w - gz * 0.5, abs(p.x + 15.64))));
    float zebra = step(abs(p.y + 14.6), 1.7) * smoothstep(0.02, -0.02, abs(fract((p.x + 0.35) / 1.1) - 0.5) * 1.1 - 0.29) * step(p.x, -3.5) * step(-15.5, p.x);
    alb = mix(alb, white, sat(la) * 0.85);
    alb = mix(alb, yellow, sat(max(lb, zebra)) * 0.85);
    joint = max(max(la, lb), zebra) * 0.5;
  } else if (kind < 2.5) {
    // 人行道：八角/方砖
    vec2 s = vec2(0.3);
    vec2 c = floor(p / s), f = abs(fract(p / s) - 0.5) * s.x;
    float e = s.x * 0.5 - max(f.x, f.y);
    joint = smoothstep(0.008 + gz, 0.002, e) * (1.0 - smoothstep(0.03, 0.16, gz));
    float chk = mod(c.x + c.y, 2.0);
    alb = mix(vec3(0.15, 0.135, 0.12), vec3(0.12, 0.075, 0.06), step(0.5, chk) * 0.7) * (0.6 + 0.7 * n1) * (0.8 + 0.3 * h2(c));
  } else {
    // 路面白字（同一张字形 SDF）
    float sd = (texture(uAtlas, vUv).r - 0.5) * 0.28 * vDat.y;
    float a = smoothstep(-gz * 0.35 / uPxScale, gz * 0.35 / uPxScale + 0.004, sd);
    float wear = smoothstep(0.24, 0.5, vnoise(p * 4.1 + 3.0) * 0.55 + grit * 0.45);
    if (ign(gl_FragCoord.xy, 2.0) >= a * (0.35 + 0.65 * wear)) discard;
    alb = vec3(0.6, 0.6, 0.58);
  }
  alb *= 1.0 - 0.75 * joint * float(kind < 0.5 || kind > 1.5);

  float pud = puddle(p, kind);
  if (kind > 2.5) pud *= 0.4;
  float damp = 0.35 + 0.65 * smoothstep(0.25, 0.7, n1);
  float nearF = 1.0 - smoothstep(9.0, 26.0, dist);
  vec2 rp = nearF > 0.001 ? rippleN(p, uTime) * nearF : vec2(0.0);
  // 颜料落水的冲击环
  if (uImpact >= 0.0) {
    vec2 d = p - uWave.xz;
    float L = length(d);
    float R = uImpact * 9.0;
    rp += d / max(L, 0.05) * cos((L - R) * 7.0) * exp(-pow((L - R) / 0.55, 2.0)) * 1.6 * exp(-uImpact * 2.2);
  }
  vec2 swell = vec2(vnoise(p * 2.3 + uTime * 0.6), vnoise(p * 2.3 + 40.0 - uTime * 0.5)) - 0.5;

  // 干湿两层的微表面：积水近乎镜面，湿沥青拉出长条倒影
  // 涟漪的坡度在一个像素里就能从正翻到负：把跨过的那一段并进粗糙度，否则车灯的倒影在里面忽隐忽现，累积成一截梯子
  vec2 wave = swell * 0.014 + rp * 0.085, wx = dFdx(wave), wy = dFdy(wave);
  float still = min(sqrt(0.012 * 0.012 + 1.1 * (dot(wx, wx) + dot(wy, wy))), 0.12);
  float rough = mix(mix(0.115, 0.06, damp), still, pud);
  vec2 bump = mix((vec2(fine, grit) - 0.5) * 0.10 * detail, wave, pud);

  vec3 refl = vec3(0.0);
  float hit = mirDist(vP, V, dist);
  for (int i = 0; i < 6; i++) {
    vec2 sl = bump + slope2n(gl_FragCoord.xy, 11.0, i, 6, rough);
    refl += min(mirror(vP, viewAt(vP, i, 6), normalize(vec3(sl.x, 1.0, sl.y)), hit).rgb, vec3(14.0));
  }
  refl /= 6.0;
  refl *= mix(1.0, uWet, smoothstep(0.05, 0.9, max(refl.r, max(refl.g, refl.b))));
  vec3 N = normalize(vec3(bump.x, 1.0, bump.y));
  float nv = max(dot(N, V), 0.0);
  float F = 0.03 + 0.97 * pow(1.0 - nv, 4.6);
  float gloss = mix(mix(0.42, 0.8, damp), 1.12, pud) * (1.0 - 0.6 * joint * float(kind < 0.5 || kind > 1.5));
  vec3 E, L, Lc;
  lightAt(vP, vec3(0.0, 1.0, 0.0), E, L, Lc);
  E += uAmb;
  vec3 dif = alb * mix(0.72, 0.3, pud) * E / PI * 1.7 / uWet;
  vec3 col = dif * (1.0 - F) + refl * F * gloss * 1.25;
  // 水花：雨点砸下的瞬间亮点
  float sp = nearF * step(0.985, h2(floor(p * 21.0) + floor(uTime * 24.0) * 7.0)) * (1.0 - pud * 0.3);
  vec3 fl = fluence(vP + vec3(0.0, 0.25, 0.0));
  col += fl * sp * 0.05;

  // 素描：地面留白，积水以灰调映出倒影，砖缝是铅笔线
  float rt = lum(refl);
  float tone = mix(0.80 - 0.18 * (1.0 - n1), rt * 1.05, sat(F * gloss * 1.9 + 0.42 * pud));
  tone *= 1.0 - 0.45 * joint * (1.0 - smoothstep(10.0, 30.0, dist));
  tone -= 0.3 * sat(length(rp) * 1.2) * pud;
  oC = vec4(col, sat(tone));
  oG = vec4(octEnc(vec3(0.0, 1.0, 0.0)), dist, 0.25);
}`;
