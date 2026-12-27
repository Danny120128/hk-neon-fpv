import {CARD, CARD_FRAME, GLASS} from '../film/cafe';
import {COMMON} from './common';

const f = (x: number): string => (Number.isInteger(x) ? `${x}.0` : x.toFixed(6));
const v = (a: readonly number[]): string => `vec3(${a.map(f).join(', ')})`;

/** 圆形光圈散景：窗外的街景按真实弥散圆积分，亮点保持成清楚的圆斑 */
export const BOKEH_FRAG = /* glsl */ `
precision highp float;
precision highp sampler2D;
uniform sampler2D tA;
uniform vec2 uRad;
uniform float uBoost;
in vec2 vUv;
layout(location = 0) out vec4 o;
void main() {
  vec3 c = vec3(0.0);
  const int N = 112;
  for (int i = 0; i < N; i++) {
    float r = sqrt((float(i) + 0.5) / float(N)), a = float(i) * 2.39996323;
    vec3 s = textureLod(tA, vUv + vec2(cos(a), sin(a)) * r * uRad, 0.0).rgb;
    float l = max(s.r, max(s.g, s.b));
    if (uBoost > 0.0) s *= l / (l + 0.34) * (1.0 + uBoost * smoothstep(0.9, 4.0, l));
    c += min(s, vec3(uBoost > 0.0 ? 13.0 : 60.0));
  }
  o = vec4(c / float(N), 1.0);
}`;

/** 字形序号（与 engine/film.ts 登记顺序一致） */
export const CAFE_GLYPHS: readonly (readonly ['char' | 'word', string, string])[] = [
  ['char', 'retro', '茶'], ['char', 'retro', '餐'], ['char', 'retro', '廳'],
  ['word', 'script', 'Hong Kong'],
  ['char', 'song', '香'], ['char', 'song', '港'], ['char', 'song', '維'], ['char', 'song', '多'], ['char', 'song', '利'], ['char', 'song', '亞'],
  ['word', 'kai', '熱奶茶'], ['word', 'kai', '菠蘿油'], ['word', 'kai', '$22'], ['word', 'kai', '$19'], ['word', 'kai', '$41'],
  ['char', 'kai', '茶'],
];

/**
 * 茶餐厅窗边：解析求交（桌面/卡片/玻璃/窗框）+ 局部 SDF 光线步进（奶茶杯、菠萝油）。
 * 软阴影、磨砂反射、景深都在子帧之间做低差异采样，累积 20–40 次后收敛。
 */
export const CAFE_FRAG = /* glsl */ `
${COMMON}
uniform sampler2D uAtlas;
uniform sampler2D tCard;
uniform sampler2D tBokA;
uniform sampler2D tBokB;
uniform vec3 uCP, uCR, uCU, uCF;
uniform vec4 uCL;            // tan(半视场)、宽高比、对焦距离、镜头半径
uniform vec2 uJit;
uniform vec2 uRes;
uniform float uLit;
uniform float uOutTan;
uniform vec4 uGl[16];
uniform vec2 uGw[16];
in vec2 vUv;
layout(location = 0) out vec4 oC;
layout(location = 1) out vec4 oS;

const vec3 CO = ${v(CARD_FRAME.o)}, CRt = ${v(CARD_FRAME.r)}, CUp = ${v(CARD_FRAME.u)}, CN = ${v(CARD_FRAME.n)};
const vec2 IMG = vec2(${f(CARD.w / 2)}, ${f(CARD.h / 2)});
const float SIDE = ${f(CARD.side)}, TOP = ${f(CARD.top)}, BOT = ${f(CARD.bottom)}, GZ = ${f(GLASS)};
const vec3 CUP = vec3(12.7, 0.0, 4.3);
const vec3 BUN = vec3(-10.6, 0.0, 7.6);
const vec3 LAMP = vec3(-27.0, 43.0, 31.0);
const vec3 LAMPC = vec3(1.0, 0.60, 0.29) * 3000.0;

float smin(float a, float b, float k) { float h = max(k - abs(a - b), 0.0) / k; return min(a, b) - h * h * k * 0.25; }
float smax(float a, float b, float k) { return -smin(-a, -b, k); }
float rbox(vec3 p, vec3 b, float r) { vec3 q = abs(p) - b + r; return length(max(q, 0.0)) + min(max(q.x, max(q.y, q.z)), 0.0) - r; }
mat2 rot(float a) { float c = cos(a), s = sin(a); return mat2(c, -s, s, c); }

// ───────── 物件 ─────────
float cupR(float y) { float t = sat((y - 0.9) / 5.9); return 2.45 + 1.75 * (1.0 - (1.0 - t) * (1.0 - t)); }
/** id：5 瓷 6 茶 8 不锈钢 9 面包 10 牛油 11 碟 */
vec2 mapCup(vec3 p) {
  vec3 q = p - CUP;
  float s = length(q.xz);
  float o = max(s - 2.5, 0.0);
  float ys = 0.26 + 0.050 * o * sqrt(o) * 1.15;
  float d = length(vec2(max(s - 6.45, 0.0), max(abs(q.y - ys) - 0.05, 0.0))) - 0.10;
  vec2 r = vec2(d * 0.82, 7.0);
  float R = cupR(q.y);
  float outer = max((s - R) * 0.86, max(0.45 - q.y, q.y - 6.8));
  float inner = max((s - R + 0.36) * 0.86, 1.2 - q.y);
  float c = smax(outer, -inner, 0.16);
  vec2 h = rot(0.55) * q.xz;
  vec3 hq = vec3(h.x - 4.25, q.y - 3.95, h.y);
  float ear = length(vec2(length(hq.xy * vec2(1.0, 0.84)) - 1.55, hq.z * 0.85)) - 0.33;
  ear = max(ear, (R - 0.22 - s) * 0.8);
  c = smin(c, ear, 0.28);
  if (c < r.x) r = vec2(c, 5.0);
  float men = 0.07 * smoothstep(R - 1.1, R - 0.36, s);
  float tea = max(max(q.y - 5.9 - men, (s - R + 0.3) * 0.86), 1.0 - q.y);
  if (tea < r.x) r = vec2(tea, 6.0);
  vec3 a = vec3(-4.55, 1.02, 2.5), b = vec3(-4.3, 1.42, -5.6), ab = b - a;
  float u = sat(dot(q - a, ab) / dot(ab, ab));
  float sp = length((q - a - ab * u) * vec3(1.0, 2.0, 1.0)) - mix(0.17, 0.33, u * u);
  vec3 e = q - a;
  sp = smin(sp * 0.6, (length(e / vec3(1.02, 0.34, 1.62)) - 1.0) * 0.32, 0.12);
  if (sp < r.x) r = vec2(sp, 8.0);
  return r;
}
/** 菠萝包脆皮的龟裂：返回到最近裂缝的距离 */
float cracks(vec2 x) {
  vec2 n = floor(x), fr = fract(x), mr = vec2(0.0);
  float md = 8.0;
  for (int j = -1; j <= 1; j++) for (int i = -1; i <= 1; i++) {
    vec2 g = vec2(i, j), r = g + h22(n + g) * 0.8 + 0.1 - fr;
    float d = dot(r, r);
    if (d < md) { md = d; mr = r; }
  }
  md = 8.0;
  for (int j = -1; j <= 1; j++) for (int i = -1; i <= 1; i++) {
    vec2 g = vec2(i, j), r = g + h22(n + g) * 0.8 + 0.1 - fr;
    vec2 d = r - mr;
    if (dot(d, d) > 1e-4) md = min(md, dot(0.5 * (mr + r), normalize(d)));
  }
  return md;
}
vec2 mapBun(vec3 p) {
  vec3 q = p - BUN;
  float s = length(q.xz);
  float o = max(s - 3.9, 0.0);
  float ys = 0.24 + 0.075 * o * sqrt(o);
  vec2 r = vec2((length(vec2(max(s - 7.2, 0.0), max(abs(q.y - ys) - 0.05, 0.0))) - 0.10) * 0.82, 11.0);
  vec3 k = q - vec3(0.0, 1.25, 0.0);
  k.y *= k.y > 0.0 ? 1.36 : 2.6;
  float wob = 0.24 * (vnoise(q.xz * 0.32 + 5.0) - 0.5);
  float d = (length(k) - 5.0 - wob) * 0.66;
  if (d < 0.4 && q.y > 1.7) {
    float e = cracks(q.xz * 0.66 + vec2(vnoise(q.xz * 0.9), vnoise(q.zx * 0.9 + 7.0)) * 0.5 + 3.3);
    d -= 0.15 * smoothstep(0.01, 0.13, e) * smoothstep(1.7, 2.5, q.y);
  }
  d = max(d, 0.4 - q.y);
  // 横切一刀，夹住一块厚切冻牛油
  vec3 b = q - vec3(1.7, 2.35, 2.9);
  b.xz = rot(0.52) * b.xz;
  d = smax(d, -(rbox(b - vec3(-0.6, 0.0, 0.0), vec3(4.6, 0.32, 5.2), 0.05)), 0.12);
  if (d < r.x) r = vec2(d, 9.0);
  float bt = rbox(b - vec3(0.35, -0.02, 0.0), vec3(3.1, 0.30, 1.9), 0.10);
  if (bt < r.x) r = vec2(bt, 10.0);
  return r;
}
vec2 mapAll(vec3 p, float id) { return id == 5.0 || id == 6.0 || id == 7.0 || id == 8.0 ? mapCup(p) : mapBun(p); }
vec3 normalAt(vec3 p, float id) {
  vec2 e = vec2(0.012, -0.012);
  return normalize(e.xyy * mapAll(p + e.xyy, id).x + e.yyx * mapAll(p + e.yyx, id).x + e.yxy * mapAll(p + e.yxy, id).x + e.xxx * mapAll(p + e.xxx, id).x);
}
bool sph(vec3 ro, vec3 rd, vec3 c, float r, out vec2 t) {
  vec3 o = ro - c;
  float b = dot(o, rd), h = b * b - dot(o, o) + r * r;
  if (h < 0.0) return false;
  h = sqrt(h);
  t = vec2(max(-b - h, 0.0), -b + h);
  return t.y > 0.0;
}
/** 只在包围球内步进；命中返回距离并写 id */
float trace(vec3 ro, vec3 rd, float tmax, int steps, out float id) {
  id = 0.0;
  float best = tmax;
  vec2 b;
  if (sph(ro, rd, CUP + vec3(0.2, 3.1, 0.4), 8.4, b)) {
    float t = b.x;
    for (int i = 0; i < steps; i++) {
      vec2 m = mapCup(ro + rd * t);
      if (m.x < 0.0035) { if (t < best) { best = t; id = m.y; } break; }
      t += m.x;
      if (t > min(b.y, best)) break;
    }
  }
  if (sph(ro, rd, BUN + vec3(0.0, 2.3, 0.0), 7.9, b)) {
    float t = b.x;
    for (int i = 0; i < steps; i++) {
      vec2 m = mapBun(ro + rd * t);
      if (m.x < 0.0035) { if (t < best) { best = t; id = m.y; } break; }
      t += m.x;
      if (t > min(b.y, best)) break;
    }
  }
  return best;
}
float cardHit(vec3 ro, vec3 rd, out vec2 q) {
  float dn = dot(rd, CN);
  float t = dot(CO - ro, CN) / (abs(dn) < 1e-5 ? 1e-5 : dn);
  vec3 p = ro + rd * t - CO;
  q = vec2(dot(p, CRt), dot(p, CUp));
  // 圆角
  vec2 lo = vec2(-IMG.x - SIDE, -IMG.y - BOT), hi = vec2(IMG.x + SIDE, IMG.y + TOP);
  vec2 c = (lo + hi) * 0.5, h = (hi - lo) * 0.5;
  vec2 k = abs(q - c) - h + 0.16;
  float sd = length(max(k, 0.0)) + min(max(k.x, k.y), 0.0) - 0.16;
  return t > 1e-3 && sd < 0.0 ? t : 1e9;
}
float aabb(vec3 ro, vec3 rd, vec3 lo, vec3 hi, out vec3 n) {
  vec3 iv = 1.0 / rd, a = (lo - ro) * iv, b = (hi - ro) * iv, mn = min(a, b), mx = max(a, b);
  float t0 = max(mn.x, max(mn.y, mn.z)), t1 = min(mx.x, min(mx.y, mx.z));
  n = -sign(rd) * step(mn.yzx, mn.xyz) * step(mn.zxy, mn.xyz);
  return t0 < t1 && t0 > 1e-3 ? t0 : 1e9;
}

// ───────── 环境 ─────────
/** 室内：暖色吊灯、一根老日光灯、暗红卡座；给玻璃、瓷器和桌面当反射源 */
vec3 room(vec3 d) {
  vec3 c = mix(vec3(0.030, 0.014, 0.007), vec3(0.150, 0.082, 0.038), smoothstep(-0.3, 0.8, d.y));
  c += vec3(1.0, 0.60, 0.27) * 9.0 * exp(-(1.0 - dot(d, normalize(vec3(-0.46, 0.72, 0.52)))) * 260.0);
  c += vec3(1.0, 0.62, 0.30) * 5.0 * exp(-(1.0 - dot(d, normalize(vec3(0.34, 0.62, 0.71)))) * 420.0);
  c += vec3(1.0, 0.64, 0.33) * 3.0 * exp(-(1.0 - dot(d, normalize(vec3(-0.12, 0.46, 0.88)))) * 700.0);
  vec2 t = vec2(d.x / max(d.y, 0.02) - 0.55, d.z / max(d.y, 0.02) - 1.5);
  c += vec3(0.80, 0.95, 0.88) * 1.5 * smoothstep(0.10, 0.04, abs(t.y)) * smoothstep(0.75, 0.62, abs(t.x)) * step(0.02, d.y);
  return c;
}
vec3 outside(vec3 d, float blur) {
  vec2 uv = d.xy / max(-d.z, 0.12) / vec2(uOutTan * 1.77778, uOutTan) * 0.5 + 0.5;
  uv = 1.0 - abs(1.0 - mod(uv, 2.0));
  return mix(textureLod(tBokA, uv, 0.0).rgb, textureLod(tBokB, uv, 0.0).rgb, blur);
}
vec3 env(vec3 P, vec3 R, float blur) {
  if (R.z < -0.02) {
    float t = (GZ - P.z) / R.z;
    vec3 h = P + R * t;
    float in1 = smoothstep(-0.4, 1.4, h.y) * smoothstep(-15.6, -14.2, h.x);
    return mix(room(R) * 0.35, outside(R, blur), in1);
  }
  return room(R);
}

// ───────── 字 ─────────
float glyph(int k, vec2 p, vec2 c, float em, float soft) {
  vec2 q = (p - c) / em / uGw[k] + 0.5;
  if (any(lessThan(q, vec2(0.0))) || any(greaterThan(q, vec2(1.0)))) return 0.0;
  float d = textureLod(uAtlas, mix(uGl[k].xy, uGl[k].zw, q), 0.0).r;
  return smoothstep(0.5 - soft, 0.5 + soft, d);
}
float glyphD(int k, vec2 p, vec2 c, float em) {
  vec2 q = (p - c) / em / uGw[k] + 0.5;
  if (any(lessThan(q, vec2(0.0))) || any(greaterThan(q, vec2(1.0)))) return 0.0;
  return textureLod(uAtlas, mix(uGl[k].xy, uGl[k].zw, q), 0.0).r;
}

// ───────── 卡片 ─────────
vec4 cardFace(vec2 q) {
  if (abs(q.x) < IMG.x && abs(q.y) < IMG.y) {
    return vec4(textureLod(tCard, q / IMG * 0.5 + 0.5, 0.0).rgb, 1.0);
  }
  float g = textureLod(uNoise, q * 0.11, 0.0).b;
  vec3 c = vec3(0.80, 0.765, 0.69) * (0.95 + 0.07 * g);
  float y = -IMG.y - BOT * 0.50;
  float a = glyph(3, q, vec2(-IMG.x + uGw[3].x * 0.575, y - 0.02), 1.15, 0.10);
  c = mix(c, vec3(0.52, 0.018, 0.028), a);
  float x = 2.75, em = 0.56, b = 0.0;
  // 香港 · 維多利亞港
  b = max(b, glyph(5, q, vec2(x, y), em, 0.12));
  b = max(b, glyph(9, q, vec2(x - 0.62, y), em, 0.12));
  b = max(b, glyph(8, q, vec2(x - 1.24, y), em, 0.12));
  b = max(b, glyph(7, q, vec2(x - 1.86, y), em, 0.12));
  b = max(b, glyph(6, q, vec2(x - 2.48, y), em, 0.12));
  b = max(b, smoothstep(0.075, 0.045, length(q - vec2(x - 2.98, y))));
  b = max(b, glyph(5, q, vec2(x - 3.48, y), em, 0.12));
  b = max(b, glyph(4, q, vec2(x - 4.10, y), em, 0.12));
  c = mix(c, vec3(0.035, 0.030, 0.034), b * 0.92);
  return vec4(c, 0.0);
}

// ───────── 光照 ─────────
float vis(vec3 P, vec3 L, float d) {
  vec2 q;
  if (cardHit(P, L, q) < d) return 0.0;
  float id;
  return trace(P, L, d, 30, id) < d ? 0.0 : 1.0;
}
vec3 keyLight(vec3 P, vec3 N, out vec3 L) {
  vec2 u = r2seq(gl_FragCoord.xy, 3.0);
  float a = u.x * 2.0 * PI, r = 5.2 * sqrt(u.y);
  vec3 l = LAMP + vec3(cos(a) * r, 0.0, sin(a) * r) - P;
  float d = length(l);
  L = l / d;
  float nl = dot(N, L);
  if (nl <= 0.0) return vec3(0.0);
  return LAMPC * nl / (d * d) * vis(P + N * 0.02, L, d - 1.0);
}
/** 室内环境光 + 窗外霓虹的大面积冷暖侧光 */
vec3 fill(vec3 P, vec3 N) {
  vec3 amb = mix(vec3(0.040, 0.019, 0.010), vec3(0.105, 0.060, 0.031), 0.5 + 0.5 * N.y) * (0.75 + 0.25 * N.z);
  float w = max(0.0, 0.32 - 0.68 * N.z);
  float fall = 10.0 / (10.0 + max(P.z - GZ, 0.0));
  vec3 neon = textureLod(tBokB, vec2(0.5 + P.x * 0.012, 0.55), 0.0).rgb;
  return amb + neon * w * fall * 2.1;
}
float occ(vec3 P, vec3 N, float id) {
  float o = 0.0, w = 1.0;
  for (int i = 1; i <= 3; i++) {
    float h = 0.32 * float(i);
    o += (h - min(mapCup(P + N * h).x, mapBun(P + N * h).x)) * w;
    w *= 0.6;
  }
  return sat(1.0 - 0.9 * o);
}
float ggx(float nh, float r) { float a = r * r, a2 = a * a, d = nh * nh * (a2 - 1.0) + 1.0; return a2 / (PI * d * d); }

/** 物件底色与材质；primary 与桌面倒影共用 */
void material(float id, vec3 P, vec3 N, out vec3 alb, out float rough, out float f0, out float metal, out float sss) {
  rough = 0.16; f0 = 0.045; metal = 0.0; sss = 0.0;
  if (id == 5.0) {
    vec3 q = P - CUP;
    alb = vec3(0.80, 0.775, 0.72);
    float s = length(q.xz);
    if (s > cupR(q.y) - 0.12) {
      // 杯口两道翠绿线 + 朝向镜头的红色"茶"字圆标
      float ln = smoothstep(0.03, 0.0, abs(q.y - 6.10) - 0.10) + smoothstep(0.02, 0.0, abs(q.y - 5.78) - 0.03);
      alb = mix(alb, vec3(0.012, 0.16, 0.085), sat(ln));
      vec2 u = vec2((atan(q.x, q.z) + 0.30) * 3.9, q.y - 3.55);
      float r = length(u);
      float ring = smoothstep(0.03, 0.0, abs(r - 1.42) - 0.07);
      alb = mix(alb, vec3(0.50, 0.018, 0.02), max(ring, glyph(15, u, vec2(0.0), 2.05, 0.06)));
    }
    alb = mix(alb, vec3(0.36, 0.19, 0.085), 0.55 * smoothstep(0.55, 0.0, q.y - 5.95) * step(s, cupR(q.y) - 0.2) * vnoise(vec2(atan(q.x, q.z) * 4.0, q.y * 2.0)));
  } else if (id == 6.0) {
    vec3 q = P - CUP;
    float s = length(q.xz) / (cupR(5.9) - 0.36);
    float swirl = fbm2(rot(s * 2.2) * q.xz * 0.55 + 3.0);
    alb = mix(vec3(0.46, 0.215, 0.085), vec3(0.56, 0.30, 0.135), swirl);
    float bub = smoothstep(0.90, 0.99, s) * step(0.35, vnoise(vec2(atan(q.x, q.z) * 13.0, s * 30.0)));
    alb = mix(alb, vec3(0.74, 0.55, 0.36), bub * 0.8);
    rough = 0.07; f0 = 0.022; sss = 0.35;
  } else if (id == 7.0) {
    float s = length((P - CUP).xz);
    alb = mix(vec3(0.80, 0.775, 0.72), vec3(0.012, 0.16, 0.085), smoothstep(0.03, 0.0, abs(s - 6.05) - 0.09));
  } else if (id == 8.0) {
    alb = vec3(0.62, 0.60, 0.57); rough = 0.14; f0 = 0.6; metal = 1.0;
  } else if (id == 9.0) {
    vec3 q = P - BUN;
    float top = smoothstep(1.6, 2.5, q.y);
    float e = cracks(q.xz * 0.66 + vec2(vnoise(q.xz * 0.9), vnoise(q.zx * 0.9 + 7.0)) * 0.5 + 3.3);
    float cr = smoothstep(0.02, 0.13, e);
    float bake = fbm2(q.xz * 0.55 + 9.0);
    vec3 crust = mix(vec3(0.74, 0.40, 0.085), vec3(0.52, 0.205, 0.036), smoothstep(0.35, 0.75, bake));
    vec3 dough = mix(vec3(0.52, 0.255, 0.090), vec3(0.26, 0.085, 0.022), smoothstep(1.2, 3.6, q.y));
    alb = mix(dough, mix(dough * 0.9, crust, cr), top);
    float sugar = step(0.80, vnoise(q.xz * 9.0)) * cr * top;
    alb += sugar * 0.10;
    // 切口里的面包芯
    float cut = smoothstep(0.42, 0.30, abs(q.y - 2.35)) * step(0.35, dot(normalize(q.xz + 1e-3), normalize(vec2(0.55, 0.85))));
    alb = mix(alb, vec3(0.80, 0.64, 0.36), cut * step(abs(N.x) + abs(N.z), 1.1));
    rough = mix(0.62, 0.40, cr * top); f0 = 0.035; sss = 0.25;
  } else if (id == 10.0) {
    alb = vec3(0.86, 0.66, 0.225); rough = 0.30; f0 = 0.04; sss = 0.5;
  } else {
    float s = length((P - BUN).xz);
    alb = vec3(0.50, 0.62, 0.50);
    alb = mix(alb, vec3(0.03, 0.18, 0.10), smoothstep(0.03, 0.0, abs(s - 6.75) - 0.07));
    rough = 0.24;
  }
}

vec3 cardLit(vec3 P, vec2 q, vec3 rd, bool simple) {
  vec4 k = cardFace(q);
  vec3 L, E = simple ? LAMPC / 3400.0 * 0.95 : keyLight(P, CN, L) * 1.55;
  E += fill(P, CN) * 1.2;
  // 眼睛会对室内暖光做部分白平衡：保留暖调，但不让画芯整体发橙
  float g = lum(E);
  E = mix(E, vec3(g), k.a > 0.5 ? 0.62 : 0.30);
  vec3 c = (k.a > 0.5 ? pow(k.rgb, vec3(1.16)) * 1.34 : k.rgb * 0.92) * E;
  if (!simple) {
    vec3 R = reflect(rd, CN);
    float F = 0.03 + 0.5 * pow(1.0 - max(dot(-rd, CN), 0.0), 5.0);
    c += room(normalize(R + vec3(slope2(gl_FragCoord.xy, 41.0, 0.16), 0.0))) * F * 0.55;
  }
  return c;
}
/** 桌面与瓷器倒影里看到的东西（简化着色） */
vec3 reflected(vec3 P, vec3 R, float blur) {
  vec2 q;
  float tc = cardHit(P, R, q);
  float id, t = trace(P, R, 40.0, 26, id);
  if (tc < t) return mix(cardFace(q).rgb * (cardFace(q).a > 0.5 ? 1.0 : 0.0), cardLit(P + R * tc, q, R, true), uLit);
  if (id > 0.0) {
    vec3 H = P + R * t, n = normalAt(H, id), a;
    float r0, f0, m, ss;
    material(id, H, n, a, r0, f0, m, ss);
    vec3 l = normalize(LAMP - H);
    return a * (fill(H, n) + LAMPC / 3600.0 * max(dot(n, l), 0.0)) + env(H, reflect(R, n), 0.6) * 0.05;
  }
  return env(P, R, blur);
}

// ───────── 雨珠玻璃 ─────────
/** 返回 xy 法线（单位半径）、z 覆盖率、w 边缘 */
vec4 beads(vec2 p, float cell, float keep, float seed) {
  vec2 g = p / cell + seed * 7.31, id = floor(g), fr = fract(g) - 0.5;
  vec3 r = h32(id + seed * 31.0);
  if (r.z > keep) return vec4(0.0);
  float rad = 0.15 + 0.30 * r.x * r.x;
  vec2 q = (fr - (vec2(r.y, h1(r.x * 91.7)) - 0.5) * (1.0 - 2.0 * rad)) / rad;
  // 表面张力 + 重力：下圆上尖，轮廓略不规则
  q.y *= q.y > 0.0 ? 0.80 : 1.06;
  q.x *= 1.0 + 0.22 * max(q.y, 0.0);
  q += (vec2(vnoise(p * 3.1 + seed), vnoise(p * 3.1 + 40.0 + seed)) - 0.5) * 0.35;
  float d = length(q);
  return d < 1.0 ? vec4(q, 1.0, d) : vec4(0.0);
}
vec4 runners(vec2 p, float t, float W, float seed, out float wipe) {
  wipe = 0.0;
  float id = floor(p.x / W + seed * 0.37);
  float cx = (id - seed * 0.37 + 0.5) * W;
  float a = h1(id * 1.7 + seed), b = h1(id * 3.1 + seed + 5.0), c = h1(id * 5.3 + seed + 9.0);
  if (c > 0.62) return vec4(0.0);
  float speed = 2.2 + 5.5 * b, H = 25.0;
  // 走走停停：雨珠攒够重量才往下滑
  float s = t * speed + 0.9 * sin(t * 2.1 + a * 6.0) + a * 60.0;
  float yh = H - mod(s, H + 6.0);
  float run = floor(s / (H + 6.0));
  float wig = (h1(id + run * 7.7) - 0.5) * W * 0.5;
  float x0 = cx + wig + 0.16 * sin(p.y * 1.3 + a * 9.0) + 0.10 * sin(p.y * 3.1 + b * 5.0);
  float xh = cx + wig + 0.16 * sin(yh * 1.3 + a * 9.0) + 0.10 * sin(yh * 3.1 + b * 5.0);
  float r = 0.20 + 0.13 * a;
  vec2 q = (p - vec2(xh, yh)) / r;
  q.y *= q.y > 0.0 ? 0.52 : 1.0;
  float d = length(q);
  if (d < 1.0) return vec4(q, 1.0, d);
  float up = p.y - yh;
  if (up > 0.0) {
    float dx = p.x - x0;
    wipe = smoothstep(r * 1.15, r * 0.4, abs(dx)) * exp(-up * 0.10);
    float gy = p.y / 0.62, iy = floor(gy);
    float h = h1(iy * 1.9 + id * 13.0 + run);
    float rr = (0.045 + 0.085 * h) * exp(-up * 0.05);
    vec2 k = vec2(dx + (h - 0.5) * 0.16, (fract(gy) - 0.5) * 0.62) / max(rr, 0.02);
    float dd = length(k);
    if (dd < 1.0 && h > 0.25) return vec4(k, 1.0, dd);
  }
  return vec4(0.0);
}
vec3 glass(vec3 P, vec3 rd) {
  vec2 p = P.xy;
  float t = uTime, wipe, w2;
  vec4 d = runners(p, t, 2.3, 1.0, wipe);
  if (d.z < 0.5) { d = runners(p + vec2(0.9, 0.0), t * 0.8, 3.4, 4.0, w2); wipe = max(wipe, w2); }
  float crowd = 0.35 + 0.95 * smoothstep(0.32, 0.66, fbm2(p * 0.21 + 5.0));
  float fine = 1.0;
  if (d.z < 0.5) d = beads(p, 0.98, 0.40 * crowd * (1.0 - wipe), 1.0);
  if (d.z < 0.5) d = beads(p, 0.50, 0.44 * crowd * (1.0 - wipe), 2.0);
  if (d.z < 0.5) { d = beads(p, 0.24, 0.34 * crowd * (1.0 - 0.7 * wipe), 3.0); fine = 0.35; }
  // 室内外温差让玻璃起了一层薄雾，角落更厚，水痕划过的地方透亮
  float mist = sat(0.10 + 0.50 * smoothstep(6.0, 0.0, p.y) + 0.35 * (fbm2(p * 0.12 + 3.0) - 0.45) + 0.25 * smoothstep(8.0, 22.0, abs(p.x - 2.0)));
  mist *= 1.0 - 0.85 * wipe;
  vec3 c = outside(rd, mist);
  c = mix(c, c * 0.86 + vec3(0.020, 0.013, 0.010), mist * 0.6);
  if (d.z > 0.5) {
    // 水珠是一枚强透镜：里面是上下颠倒的整条街
    float k = d.w;
    vec2 n = d.xy * (0.35 + 0.65 * k * k);
    vec3 r = normalize(vec3(rd.xy * 0.25 - n * 0.78, -1.0));
    vec3 w = min(outside(r, 0.0), vec3(2.6)) * mix(0.75, 1.1, fine);
    w *= mix(1.0, 0.16, smoothstep(0.62, 1.0, k));
    w += outside(rd, 1.0) * 0.12;
    // 室内灯在水珠内壁上的一点暖光
    float hi = smoothstep(0.36, 0.05, length(d.xy - vec2(-0.34, 0.46)));
    w += vec3(1.0, 0.70, 0.38) * hi * 1.3 * fine;
    w += vec3(1.0, 0.62, 0.32) * 0.10 * smoothstep(0.55, 0.95, k) * sat(-d.y);
    c = mix(c, w, smoothstep(1.0, 0.90, k));
  }
  // 内侧手绘红漆"茶餐廳"（从室内看是反的）
  vec2 q = vec2(-(p.x - 12.45), p.y - 11.0);
  float em = 2.95;
  float g = max(glyphD(0, q, vec2(-3.1, 0.0), em), max(glyphD(1, q, vec2(0.0), em), glyphD(2, q, vec2(3.1, 0.0), em)));
  float px = 0.03;
  float fillA = smoothstep(0.5 - px, 0.5 + px, g), lineA = smoothstep(0.30 - px, 0.30 + px, g);
  float wear = smoothstep(0.17, 0.27, fbm2(p * 1.4 + 11.0)) * (0.86 + 0.14 * vnoise(p * vec2(9.0, 1.2)));
  vec3 Lk, E = keyLight(vec3(p, GZ + 0.05), vec3(0.0, 0.0, 1.0), Lk) + fill(vec3(p, GZ + 0.3), vec3(0.0, 0.0, 1.0));
  vec3 back = outside(rd, 1.0);
  c = mix(c, vec3(0.62, 0.45, 0.20) * E + back * vec3(0.10, 0.08, 0.05), lineA * wear);
  c = mix(c, vec3(0.42, 0.012, 0.014) * E * 1.25 + back * vec3(0.22, 0.01, 0.01), fillA * wear);
  // 玻璃内表面映出室内暖灯
  float F = 0.045 + 0.95 * pow(1.0 - abs(rd.z), 5.0);
  c += room(vec3(rd.xy, -rd.z)) * F * 0.9;
  return c;
}

void main() {
  vec2 ndc = (gl_FragCoord.xy + uJit) / uRes * 2.0 - 1.0;
  vec3 d0 = uCF + uCR * ndc.x * uCL.x * uCL.y + uCU * ndc.y * uCL.x;
  // 薄透镜：光圈上取一点，指向对焦平面上的同一点
  vec2 lu = r2seq(gl_FragCoord.xy, 7.0);
  float la = lu.x * 2.0 * PI, lr = uCL.w * sqrt(lu.y);
  vec3 off = uCR * cos(la) * lr + uCU * sin(la) * lr;
  vec3 ro = uCP + off, rd = normalize(d0 * uCL.z - off);

  // —— 求交 ——
  float best = 1e8;
  int kind = 0; // 1 桌 2 卡 3 玻璃 4 窗框 5 物件
  vec2 cq = vec2(0.0), q;
  vec3 n4 = vec3(0.0), nb;
  float t = cardHit(ro, rd, q);
  if (t < best) { best = t; kind = 2; cq = q; }
  if (rd.y < 0.0) { t = -ro.y / rd.y; if (t < best) { best = t; kind = 1; } }
  if (rd.z < 0.0) { t = (GZ - ro.z) / rd.z; if (t < best && ro.y + rd.y * t > 0.0) { best = t; kind = 3; } }
  float mat = 0.0;
  t = aabb(ro, rd, vec3(-90.0, -1.0, GZ - 1.2), vec3(90.0, 0.92, GZ + 0.55), nb);
  if (t < best) { best = t; kind = 4; n4 = nb; mat = 0.0; }
  t = aabb(ro, rd, vec3(-16.4, -1.0, GZ - 1.4), vec3(-14.4, 90.0, GZ + 0.75), nb);
  if (t < best) { best = t; kind = 4; n4 = nb; mat = 1.0; }
  float id;
  t = trace(ro, rd, best, 72, id);
  if (id > 0.0) { best = t; kind = 5; }

  vec3 P = ro + rd * best, V = -rd, col = vec3(0.0), sk = vec3(0.0), L;
  if (kind == 2) {
    vec4 k = cardFace(cq);
    vec3 lit = uLit > 0.0 ? cardLit(P, cq, rd, false) : vec3(0.0);
    if (k.a > 0.5) { col = lit * uLit; sk = k.rgb * (1.0 - uLit); }
    else col = mix(k.rgb * 0.55, lit, sat(uLit * 1.6));
  } else if (kind == 1) {
    // 防火板桌面：红褐木纹、常年擦拭出来的哑光圈、杯印
    vec2 w = P.xz;
    float gr = fbm2(vec2(w.x * 0.085 + fbm2(w * 0.05) * 1.6, w.y * 0.95));
    float fine = vnoise(vec2(w.x * 0.55 + gr * 3.0, w.y * 12.0));
    vec3 alb = mix(vec3(0.105, 0.030, 0.014), vec3(0.265, 0.096, 0.040), smoothstep(0.25, 0.75, gr)) * (0.80 + 0.34 * fine);
    float worn = fbm2(w * 0.16 + 21.0);
    float rough = 0.030 + 0.085 * smoothstep(0.4, 0.75, worn);
    float ring = length(w - vec2(3.4, 9.4));
    float wet = smoothstep(0.16, 0.05, abs(ring - 3.1)) * smoothstep(0.25, 0.6, vnoise(vec2(atan(w.y - 9.4, w.x - 3.4) * 2.0, 3.0)));
    // 压在杯碟下的手写单
    vec2 b = rot(0.24) * (w - vec2(4.6, 11.6));
    float bill = step(max(abs(b.x) - 2.7, abs(b.y) - 4.3), 0.0);
    if (bill > 0.5) {
      vec2 m = vec2(b.x, -b.y);
      alb = vec3(0.74, 0.70, 0.60) * (0.92 + 0.1 * vnoise(b * 3.0));
      alb = mix(alb, vec3(0.32, 0.08, 0.07), 0.55 * smoothstep(0.035, 0.01, abs(abs(m.x) - 2.35)));
      alb = mix(alb, vec3(0.32, 0.08, 0.07), 0.40 * smoothstep(0.03, 0.01, abs(fract(m.y / 1.25 + 0.5) - 0.5) * 1.25) * step(abs(m.x), 2.35));
      float tx = max(glyph(10, m, vec2(-0.75, 1.88), 0.92, 0.10), glyph(12, m, vec2(1.55, 1.88), 0.80, 0.10));
      tx = max(tx, max(glyph(11, m, vec2(-0.75, 0.62), 0.92, 0.10), glyph(13, m, vec2(1.55, 0.62), 0.80, 0.10)));
      tx = max(tx, glyph(14, m, vec2(1.40, -1.88), 1.05, 0.10));
      alb = mix(alb, vec3(0.020, 0.045, 0.24), tx * 0.88);
      rough = 0.5;
    }
    vec3 N = vec3(0.0, 1.0, 0.0);
    float ao = 1.0;
    if (length(w - CUP.xz) < 11.0 || length(w - BUN.xz) < 11.0) ao = occ(P, N, 0.0);
    ao *= 0.45 + 0.55 * smoothstep(0.0, 2.4, length(vec2(max(abs(w.x) - IMG.x - SIDE, 0.0), w.y)));
    col = alb * (keyLight(P, N, L) + fill(P, N) * ao) * (1.0 - 0.35 * wet);
    vec2 sl = slope2(gl_FragCoord.xy, 13.0, rough) + (vec2(vnoise(w * 0.5), vnoise(w * 0.5 + 30.0)) - 0.5) * 0.012;
    vec3 R = reflect(rd, normalize(vec3(sl.x, 1.0, sl.y)));
    R.y = abs(R.y);
    float F = (bill > 0.5 ? 0.02 : 0.045) + (bill > 0.5 ? 0.15 : 0.955) * pow(1.0 - max(V.y, 0.0), 5.0);
    F = mix(F, min(F * 2.0, 1.0), wet);
    col += min(reflected(P + vec3(0.0, 0.01, 0.0), R, 0.25), vec3(9.0)) * F;
  } else if (kind == 3) {
    col = glass(P, rd);
  } else if (kind == 4) {
    // 老式绿漆钢窗：边角磕掉漆，露出底漆与锈
    vec2 w = mat > 0.5 ? P.yx : P.xy;
    float chip = smoothstep(0.76, 0.82, fbm2(w * 0.7 + 4.0) + 0.22 * vnoise(w * 4.0) * (mat > 0.5 ? smoothstep(0.5, 1.0, abs(P.x + 15.4)) : smoothstep(0.4, 0.9, P.y)));
    vec3 alb = mix(vec3(0.022, 0.095, 0.060), vec3(0.15, 0.060, 0.026), chip);
    alb *= 0.75 + 0.4 * fbm2(w * 0.35);
    vec3 N = n4;
    col = alb * (keyLight(P, N, L) + fill(P, N));
    vec2 sl = slope2(gl_FragCoord.xy, 17.0, 0.12);
    vec3 R = reflect(rd, normalize(N + vec3(sl.x, sl.y, sl.x * 0.5)));
    float F = 0.045 + 0.95 * pow(1.0 - max(dot(N, V), 0.0), 5.0);
    col += min(env(P, R, 0.7), vec3(6.0)) * F * (1.0 - chip * 0.8);
  } else if (kind == 5) {
    vec3 N = normalAt(P, id), alb;
    float rough, f0, metal, sss;
    material(id, P, N, alb, rough, f0, metal, sss);
    float ao = occ(P, N, id);
    vec3 E = keyLight(P, N, L);
    vec3 di = E + fill(P, N) * ao;
    // 奶茶、牛油、面包都有一点次表面散射：把暗部抬成暖色
    di += LAMPC / 3600.0 * vec3(0.55, 0.24, 0.10) * sss * ao * (0.5 + 0.5 * dot(N, normalize(LAMP - P)));
    col = alb * di * (1.0 - metal);
    vec3 H = normalize(L + V);
    float fr = f0 + (1.0 - f0) * pow(1.0 - max(dot(N, V), 0.0), 5.0);
    vec3 sc = metal > 0.5 ? alb : vec3(1.0);
    if (lum(E) > 0.0) col += sc * E * ggx(max(dot(N, H), 0.0), max(rough, 0.12)) * fr * 0.22;
    vec2 sl = slope2(gl_FragCoord.xy, 19.0, rough * 0.55);
    vec3 R = reflect(rd, normalize(N + uCR * sl.x + uCU * sl.y));
    col += sc * min(env(P, R, sat(rough * 1.5)), vec3(8.0)) * fr * mix(0.55, 1.0, ao);
  }

  // 奶茶热气：贴在杯轴平面上的一缕薄烟，被吊灯照亮
  float ts = (CUP.z - ro.z) / rd.z;
  if (ts > 0.0 && ts < best) {
    vec3 s = ro + rd * ts;
    vec2 q2 = vec2(s.x - CUP.x, s.y - 6.2);
    if (q2.y > 0.0 && q2.y < 13.0 && abs(q2.x) < 6.0) {
      float h = q2.y;
      q2.x += (fbm2(vec2(h * 0.16 - uTime * 0.55, 3.0)) - 0.5) * h * 0.62;
      float w = 1.5 + 0.14 * h;
      float n = fbm2(vec2(q2.x * 0.62, h * 0.20 - uTime * 0.75) + fbm2(vec2(q2.x * 0.3, h * 0.12 - uTime * 0.4)) * 1.3);
      float a = smoothstep(0.40, 0.78, n) * exp(-q2.x * q2.x / (w * w)) * smoothstep(0.0, 1.6, h) * exp(-h * 0.15);
      a *= 0.42 * uLit;
      vec3 sc = vec3(1.0, 0.70, 0.44) * 0.62 + textureLod(tBokB, vec2(0.62, 0.55), 0.0).rgb * 0.45;
      col = mix(col, sc, a);
      sk *= 1.0 - a;
    }
  }
  oC = vec4(col, 1.0);
  oS = vec4(sk, 1.0);
}`;
