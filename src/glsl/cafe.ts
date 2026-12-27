import {CARD, CARD_FRAME, GLASS} from '../film/cafe';
import {T} from '../film/timeline';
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
export const CAFE_GLYPHS: readonly (readonly ['char' | 'word', string, string, number?])[] = [
  // 玻璃上的字号贴着镜头，用三倍分辨率的单元（最后一个字"室"排在表尾）
  ['char', 'song', '香', 3], ['char', 'song', '港', 3], ['char', 'song', '冰', 3],
  ['word', 'script', 'Hong Kong'],
  ['char', 'song', '香'], ['char', 'song', '港'], ['char', 'song', '維'], ['char', 'song', '多'], ['char', 'song', '利'], ['char', 'song', '亞'],
  ['char', 'kai', '茶'],
  ['char', 'song', '室', 3],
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
uniform vec4 uGl[${CAFE_GLYPHS.length}];
uniform vec2 uGw[${CAFE_GLYPHS.length}];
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

/**
 * 镜头上的点、灯面上的点、微表面的倾角是三组互相独立的随机数，必须各走各的步长。
 * 共用一条序列的话，三者会锁死成一套固定的组合，虚焦边缘和软阴影里就总留着粗颗粒，采样再多也收敛不了。
 * 这三组步长两两搭配时在四维里也铺得均匀（数值搜索得到）。
 */
const vec2 LENS = vec2(0.7548776662, 0.5698402910), LIGHT = vec2(0.92293265, 0.44988815), ROUGH = vec2(0.09422185, 0.77725527);
float gI;                        // 这是本像素的第几个采样
vec2 seq(vec2 a) {
  vec2 k = a * 97.0;
  return fract(vec2(blue(gl_FragCoord.xy, k), blue(gl_FragCoord.xy, k.yx + 29.0)) + gI * a);
}

float sq(float x) { return x * x; }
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
vec3 gradAt(vec3 p, float id) {
  vec2 e = vec2(0.012, -0.012);
  return e.xyy * mapAll(p + e.xyy, id).x + e.yyx * mapAll(p + e.yyx, id).x + e.yxy * mapAll(p + e.yxy, id).x + e.xxx * mapAll(p + e.xxx, id).x;
}
vec3 normalAt(vec3 p, float id) { return normalize(gradAt(p, id)); }
/** 沿切面挪开 o 之后，法线偏了多少（平方）。薄片的正中间梯度为零，当作没有偏 */
float bend(vec3 P, vec3 N, vec3 o, float id) {
  vec3 g = gradAt(P + o - N * dot(o, N), id);
  float l = length(g);
  return l > 1.0e-5 ? min(2.0 - 2.0 * dot(g / l, N), 2.0) : 0.0;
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
/** 一盏灯在反射方向上的光斑，与方差 s2 的高斯卷积：灯糊开，总光量不变 */
float lamp(vec3 d, vec3 l, float k, float s2) { float g = 1.0 / (1.0 + k * s2); return g * exp(-(1.0 - dot(d, normalize(l))) * k * g); }
/** 半宽 w 的光带与标准差 s 的高斯卷积（tanh 近似误差函数；参数不夹住的话，有的显卡会算出 NaN） */
float strip(float x, float w, float s) { vec2 e = tanh(clamp(vec2(x + w, x - w) / s, -9.0, 9.0)); return 0.5 * (e.x - e.y); }
/**
 * 室内：暖色吊灯、一根老日光灯、暗红卡座；给玻璃、瓷器和桌面当反射源。
 * s2 是反射方向的方差（弧度²）：粗糙度、虚焦造成的散布都折进来直接积分，不靠撒点去撞那几盏小灯，所以没有盐粒
 */
vec3 room(vec3 d, float s2) {
  vec3 c = mix(vec3(0.030, 0.014, 0.007), vec3(0.150, 0.082, 0.038), smoothstep(-0.3, 0.8, d.y));
  c += vec3(1.0, 0.60, 0.27) * 9.0 * lamp(d, vec3(-0.46, 0.72, 0.52), 260.0, s2);
  c += vec3(1.0, 0.62, 0.30) * 5.0 * lamp(d, vec3(0.34, 0.62, 0.71), 420.0, s2);
  c += vec3(1.0, 0.64, 0.33) * 3.0 * lamp(d, vec3(-0.12, 0.46, 0.88), 700.0, s2);
  float y = max(d.y, 0.02), s = 1.18 * sqrt(s2) / y;
  vec2 t = vec2(d.x / y - 0.55, d.z / y - 1.5);
  c += vec3(0.80, 0.95, 0.88) * 1.5 * strip(t.y, 0.07, length(vec2(0.024, s * 2.0))) * strip(t.x, 0.685, length(vec2(0.05, s * 1.3))) * smoothstep(0.02, 0.10, d.y);
  return c;
}
vec3 outside(vec3 d, float blur) {
  // 57° 以内是平面投影，和窗外那台镜头一致；再往两侧按角度匀速展开，否则掠射的倒影会把整条街反复折进几个像素，闪成颗粒
  vec2 q = d.xy / max(-d.z, 0.02);
  float l = length(q);
  if (l > 1.54) q *= (1.54 + 3.37 * (atan(l) - 0.9950)) / l;
  vec2 uv = q / vec2(uOutTan * 1.77778, uOutTan) * 0.5 + 0.5;
  uv = 1.0 - abs(1.0 - mod(uv, 2.0));
  return mix(textureLod(tBokA, uv, 0.0).rgb, textureLod(tBokB, uv, 0.0).rgb, blur);
}
vec3 env(vec3 P, vec3 R, float blur, float s2) {
  if (R.z < -0.02) {
    float t = (GZ - P.z) / R.z, w = 1.2 * sqrt(s2) * min(t, 60.0);
    vec3 h = P + R * t;
    float in1 = smoothstep(-0.4 - w, 1.4 + w, h.y) * smoothstep(-15.6 - w, -14.2 + w, h.x);
    return mix(room(R, s2) * 0.35, outside(R, sat(blur + 2.2 * sqrt(s2))), in1);
  }
  return room(R, s2);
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
  float a = glyph(3, q, vec2(-IMG.x + uGw[3].x * 0.49, y + 0.05), 0.98, 0.10);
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
  vec2 u = seq(LIGHT);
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
      alb = mix(alb, vec3(0.50, 0.018, 0.02), max(ring, glyph(10, u, vec2(0.0), 2.05, 0.06)));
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
    c += room(R, 0.0128) * F * 0.55;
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
    return a * (fill(H, n) + LAMPC / 3600.0 * max(dot(n, l), 0.0)) + env(H, reflect(R, n), 0.6, 0.0) * 0.05;
  }
  return env(P, R, blur, 0.0);
}

// ───────── 雨窗 ─────────
// 老唐楼临街加的双层窗：明信片靠着、写着金漆字号的是里面一层，几乎就在焦平面上；雨打在外面一层，隔着 12 厘米空气，
// 早已离开景深。外层的弥散圆由同一枚薄透镜算出（镜头半径 × 离焦距离 / 对焦距离），水珠和水痕都是与这个圆卷积之后的
// 解析结果——不靠撒点采样，所以任何分辨率下都是干净的软边，没有颗粒。
const float RAINZ = GZ - 12.0;
/** 玻璃上那行字的中心（厘米），以及它落在外层玻璃上的位置 */
const vec2 SIGN = vec2(12.15, 11.20), SIGN2 = vec2(15.17, 11.30);
/** 五道下淌的水痕：横向位置、镜头退出来那一刻水头的高度、速度（厘米/秒）、种子。都避开明信片和字号 */
const vec4 TRAIL[5] = vec4[5](vec4(-20.0, 9.8, 4.0, 1.0), vec4(-15.6, 13.4, 3.5, 2.0), vec4(-7.1, 14.8, 2.8, 3.0), vec4(3.2, 14.0, 2.3, 4.0), vec4(22.2, 12.8, 3.7, 5.0));
float trailX(vec4 k, float y) { return k.x + 0.12 * sin(y * 0.41 + k.w * 2.1) + 0.045 * sin(y * 1.6 + k.w * 4.7) + 0.018 * sin(y * 4.1 + k.w); }
/** 水头此刻的高度。走走停停：攒够重量才往下滑一截 */
float trailY(vec4 k) { float s = (uTime - ${f(T.release)}) * k.z; return k.y - s - 0.32 * sin(s * 2.4 + k.w * 5.0); }

/** 一颗离焦的水珠叠到 c 上：半径 R 的小鱼眼与半径 C 的弥散圆卷积。里面是倒过来的街景，透着背后的颜色，边缘只比背景沉一点 */
vec3 drop(vec3 c, vec2 q, float R, float C, vec3 dir) {
  // 表面张力 + 重力：下圆上尖
  q.y *= q.y > 0.0 ? 0.80 : 1.06;
  q.x *= 1.0 + 0.20 * sat(q.y / R);
  float d = length(q);
  if (d >= R + C) return c;
  float A = smoothstep(R + C, abs(R - C) * 0.9, d) * min(1.0, sq(R / C));
  // 离焦之后看不清里面的街景，只剩一团透亮的颜色：倒像，所以上暗下亮
  vec2 n = q / (R + C);
  float k = length(n), sharp = R / (R + C);
  vec3 sky = outside(normalize(vec3(dir.xy * 0.35 + vec2(0.0, 0.20), -1.0)), 0.9), road = outside(normalize(vec3(dir.xy * 0.35 - vec2(0.0, 0.18), -1.0)), 0.9);
  vec3 w = mix(c, mix(sky, road, smoothstep(-0.75, 0.75, n.y)), 0.34);
  w *= (1.0 - 0.36 * sharp * smoothstep(0.10, 1.0, k)) * (1.0 - 0.20 * n.y);
  // 顶上一点柔和的高光：室内吊灯
  float h2r = sq(0.36 * R), hv = h2r + 0.42 * C * C;
  vec2 hq = q - vec2(-0.06, 0.32) * R;
  w += vec3(1.0, 0.83, 0.64) * 0.34 * h2r / hv * exp(-dot(hq, hq) / hv);
  return mix(c, w, A);
}
/** 一层水珠。只看最近的四格，水珠连同弥散圆都不会伸得更远 */
vec3 beads(vec3 c, vec2 p, float cell, float keep, float seed, float C, vec3 dir) {
  vec2 g = p / cell + seed * 7.31, o = floor(g - 0.5);
  for (int j = 0; j < 4; j++) {
    vec2 id = o + vec2(j & 1, j >> 1), m = (id + 0.5 - seed * 7.31) * cell;
    vec3 r = h32(id + seed * 31.0);
    float kp = keep * (0.35 + 0.95 * smoothstep(0.30, 0.68, vnoise(m * 0.27 + 5.0) * 0.65 + vnoise(m * 0.71 + 11.0) * 0.35));
    // 字缝后面少留水珠，笔画才一眼认得清
    vec2 z = abs(m - SIGN2);
    if (z.x < 6.8 && z.y < 2.5) kp *= 0.08;
    if (r.z > kp * 1.16) continue;
    float rad = 0.15 + 0.30 * r.x * r.x;
    vec2 at = (vec2(r.y, h1(r.x * 91.7)) - 0.5) * (1.0 - 2.0 * rad) * cell + m;
    rad *= cell;
    // 一成多的水珠是镜头退出来之后才陆续打上去的
    if (r.z > kp) rad *= smoothstep(0.0, 0.07, uTime - ${f(T.release)} - 1.9 * h1(r.x * 57.0 + r.y));
    // 水痕淌过的地方已经被带走了
    for (int i = 0; i < 5; i++) if (abs(at.x - trailX(TRAIL[i], at.y)) < 0.34 + rad && at.y > trailY(TRAIL[i]) - 0.3) rad = 0.0;
    if (rad < 0.02) continue;
    vec2 q = p - at;
    q += (vec2(vnoise(p * 3.1 + seed), vnoise(p * 3.1 + 40.0 + seed)) - 0.5) * 0.30 * rad;
    c = drop(c, q, rad, C, dir);
  }
  return c;
}
/** 外层玻璃：dir 是视线方向，决定窗外看到哪里；C 是这一点的弥散圆半径（厘米） */
vec3 pane(vec2 p, vec3 dir, float C) {
  // 室内外温差让玻璃起了一层薄雾，角落更厚，水痕划过的地方透亮
  float mist = sat(0.10 + 0.50 * smoothstep(5.0, -1.0, p.y) + 0.35 * (fbm2(p * 0.11 + 3.0) - 0.45) + 0.25 * smoothstep(9.0, 25.0, abs(p.x - 2.0)));
  float wipe = 0.0, thread = 0.0, tu = 0.0, hl = 0.0, yh = 0.0;
  vec4 near = vec4(0.0);
  for (int i = 0; i < 5; i++) {
    vec4 k = TRAIL[i];
    if (abs(p.x - k.x) > 1.5) continue;
    near = k;
    yh = trailY(k);
    float up = p.y - yh;
    if (up < -C) continue;
    float dx = p.x - trailX(k, p.y), w = mix(0.120, 0.055, sat(up * 0.09)) * (0.62 + 0.76 * vnoise(vec2(p.y * 1.25, k.w * 13.0))), on = smoothstep(-C, C, up);
    wipe = smoothstep(0.50 + C, 0.12, abs(dx)) * on;
    tu = dx / (w + 0.7 * C);
    thread = smoothstep(w + C, abs(w - C) * 0.9, abs(dx)) * min(1.0, 1.15 * w / C) * on * exp(-max(up, 0.0) * 0.045) * (0.50 + 0.50 * vnoise(vec2(p.y * 0.7, k.w * 7.0)));
    float hv = sq(0.32 * w) + 0.45 * C * C;
    hl = 0.32 * w / sqrt(hv) * exp(-sq(dx + 0.30 * w) / hv);
  }
  mist *= 1.0 - 0.85 * wipe;
  vec3 c = outside(dir, mist);
  c = mix(c, c * 0.86 + vec3(0.020, 0.013, 0.010), mist * 0.6);
  // 水痕是一根竖着的水线：柱面透镜，把左右两侧的灯火对调着压成一条细光
  if (thread > 0.0) {
    vec3 w = 0.5 * (outside(normalize(vec3(dir.x + 0.24, dir.y * 0.8, dir.z)), 0.6) + outside(normalize(vec3(dir.x - 0.24, dir.y * 0.8, dir.z)), 0.6));
    c *= 1.0 - 0.20 * thread;
    c = mix(c, w * 1.15 + vec3(1.0, 0.82, 0.62) * 0.55 * hl, thread * exp(-tu * tu * 1.6) * 0.90);
  }
  c = beads(c, p, 0.44, 0.10, 3.0, C, dir);
  c = beads(c, p, 0.84, 0.26, 2.0, C, dir);
  c = beads(c, p, 1.52, 0.38, 1.0, C, dir);
  if (near.w > 0.0) {
    vec2 q = p - vec2(trailX(near, yh), yh);
    q.y *= q.y > 0.0 ? 0.62 : 1.0;
    c = drop(c, q, 0.25 + 0.05 * sin(near.w * 9.0), C, dir);
  }
  return c;
}
/** 四个字并排的有向距离（0.5 为轮廓） */
float signage(vec2 q) {
  const float EM = 2.06, GAP = 2.22;
  return max(max(glyphD(0, q, vec2(-1.5 * GAP, 0.0), EM), glyphD(1, q, vec2(-0.5 * GAP, 0.0), EM)),
             max(glyphD(2, q, vec2(0.5 * GAP, 0.0), EM), glyphD(11, q, vec2(1.5 * GAP, 0.0), EM)));
}
vec3 glass(vec3 P, vec3 rd, vec3 d0) {
  vec2 p = P.xy;
  vec3 dir = normalize(d0);
  // d0 沿光轴的分量是 1，所以 z 就是外层玻璃在这条视线上的景深距离
  float z = (RAINZ - uCP.z) / d0.z;
  vec3 c = pane((uCP + d0 * z).xy, dir, max(uCL.w * abs(z - uCL.z) / uCL.z, 0.004));
  // 玻璃内侧的金漆字号"香港冰室"：写给堂食的客人看，从室内读是正的。金字、暗红落影，六十年代招牌的写法
  vec2 q = p - SIGN;
  if (abs(q.x) < 5.6 && abs(q.y) < 2.2) {
    float face = signage(q), shade = 0.0;
    for (int i = 1; i <= 7; i++) shade = max(shade, signage(q + vec2(-0.028, 0.028) * float(i)));
    float rule = smoothstep(0.045, 0.025, abs(q.y + 1.50)) * smoothstep(4.26, 4.20, abs(q.x));
    float A = smoothstep(0.475, 0.525, face), S = max(smoothstep(0.475, 0.525, shade), smoothstep(0.35, 0.41, face));
    vec3 Lk, E = keyLight(vec3(p, GZ + 0.05), vec3(0.0, 0.0, 1.0), Lk) + fill(vec3(p, GZ + 0.3), vec3(0.0, 0.0, 1.0));
    vec3 back = outside(dir, 1.0);
    float leaf = 0.80 + 0.30 * vnoise(p * vec2(2.2, 7.0)) + 0.16 * q.y;
    c = mix(c, vec3(0.105, 0.004, 0.005) * E + back * vec3(0.030, 0.004, 0.004), S * 0.97);
    c = mix(c, vec3(0.80, 0.53, 0.19) * E * leaf + back * vec3(0.05, 0.04, 0.02), max(A, rule * 0.9));
  }
  // 玻璃内表面映出室内暖灯
  float F = 0.045 + 0.95 * pow(1.0 - abs(rd.z), 5.0);
  c += room(vec3(rd.xy, -rd.z), 0.0) * F * 0.9;
  return c;
}

/** 无散度的涡旋速度场：噪声势函数的旋度 */
vec2 curl(vec2 p) {
  float n = vnoise(p), e = 0.12;
  return vec2(vnoise(p + vec2(0.0, e)) - n, n - vnoise(p + vec2(e, 0.0))) / e;
}
/**
 * 奶茶热气：q 从茶面中心量起（厘米），返回不透明度，封顶 0.18。
 * 倒着追踪这一小团水汽是从杯口哪里、什么时候升上来的——上升气流加两级涡旋，细烟于是自己打起旋来，而不是整片平移。
 */
float steam(vec2 q) {
  float h = q.y;
  if (h < 0.0 || h > 13.5 || abs(q.x) > 8.0) return 0.0;
  const float UP = 3.4;
  float t = uTime, dt = h / UP / 12.0;
  vec2 p = q;
  for (int i = 0; i < 12; i++) {
    float g = smoothstep(0.0, 4.0, p.y);
    vec2 v = curl(vec2(p.x * 0.30, p.y * 0.30 - t * 0.75) + 3.0) * 3.4 + curl(vec2(p.x * 0.74 + 9.0, p.y * 0.74 - t * 2.1)) * 1.7;
    p -= (vec2(0.0, UP) + v * g) * dt;
    t -= dt;
  }
  // 杯口上的源：四缕细丝各自缓慢游走、时浓时淡，外加一层更淡的散雾；越往上扩散得越宽
  float a = 0.22 * smoothstep(0.35, 0.75, vnoise(vec2(p.x * 0.7 + 70.0, t * 0.9))), w = 0.13 + 0.030 * h;
  for (int i = 0; i < 4; i++) {
    float k = float(i), c = (k - 1.5) * 1.15 + 1.3 * (vnoise(vec2(k * 9.0 + 2.0, t * 0.55)) - 0.5), dx = (p.x - c) / w;
    // 一侧利落、一侧拖着薄雾，像被气流卷起的薄纱
    a += (exp(-dx * dx) + 0.42 * exp(-abs(dx) * 0.42) * smoothstep(-0.6, 0.6, dx)) * smoothstep(0.26, 0.62, vnoise(vec2(k * 5.0 + 60.0, t * 0.75)));
  }
  a *= exp(-sq(p.x / 3.0)) * smoothstep(0.1, 2.8, h) * exp(-h * 0.080);
  return min(0.18, 0.17 * a);
}

void main() {
  gI = mod(uSub, 4096.0);
  vec2 ndc = (gl_FragCoord.xy + uJit) / uRes * 2.0 - 1.0;
  vec3 d0 = uCF + uCR * ndc.x * uCL.x * uCL.y + uCU * ndc.y * uCL.x;
  // 薄透镜：光圈上取一点，指向对焦平面上的同一点
  vec2 lu = seq(LENS);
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
    vec3 N = vec3(0.0, 1.0, 0.0);
    float ao = 1.0;
    if (length(w - CUP.xz) < 11.0 || length(w - BUN.xz) < 11.0) ao = occ(P, N, 0.0);
    ao *= 0.45 + 0.55 * smoothstep(0.0, 2.4, length(vec2(max(abs(w.x) - IMG.x - SIDE, 0.0), w.y)));
    col = alb * (keyLight(P, N, L) + fill(P, N) * ao) * (1.0 - 0.35 * wet);
    vec2 sl = slopeOf(seq(ROUGH), rough) + (vec2(vnoise(w * 0.5), vnoise(w * 0.5 + 30.0)) - 0.5) * 0.012;
    vec3 R = reflect(rd, normalize(vec3(sl.x, 1.0, sl.y)));
    R.y = abs(R.y);
    float F = 0.045 + 0.955 * pow(1.0 - max(V.y, 0.0), 5.0);
    F = mix(F, min(F * 2.0, 1.0), wet);
    col += min(reflected(P + vec3(0.0, 0.01, 0.0), R, 0.25), vec3(9.0)) * F;
  } else if (kind == 3) {
    col = glass(P, rd, d0);
  } else if (kind == 4) {
    // 老式绿漆钢窗：边角磕掉漆，露出底漆与锈
    vec2 w = mat > 0.5 ? P.yx : P.xy;
    float chip = smoothstep(0.76, 0.82, fbm2(w * 0.7 + 4.0) + 0.22 * vnoise(w * 4.0) * (mat > 0.5 ? smoothstep(0.5, 1.0, abs(P.x + 15.4)) : smoothstep(0.4, 0.9, P.y)));
    vec3 alb = mix(vec3(0.022, 0.095, 0.060), vec3(0.15, 0.060, 0.026), chip);
    alb *= 0.75 + 0.4 * fbm2(w * 0.35);
    vec3 N = n4;
    col = alb * (keyLight(P, N, L) + fill(P, N));
    float F = 0.045 + 0.95 * pow(1.0 - max(dot(N, V), 0.0), 5.0);
    col += min(env(P, reflect(rd, N), 0.7, 0.0288), vec3(6.0)) * F * (1.0 - chip * 0.8);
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
    // 虚焦时一个像素的几十条视线散在半径 C 的一片表面上；匙羹这样弯得厉害的小件，法线在这片里差得很远，
    // 灯的倒影只有一两条视线碰得到，画面上就是盐粒。把法线的散布并进高光和倒影的宽度，每条视线看到的都是一盏糊过的灯
    float C = uCL.w * abs(dot(P - uCP, uCF) - uCL.z) / uCL.z, nv = 0.0;
    if (C > 0.01) nv = (bend(P, N, uCR * C, id) + bend(P, N, uCU * C, id)) / 32.0;
    vec3 Lc = LAMP - P;                      // 高光按整个灯面算：方向取灯心，灯的张角并进粗糙度
    float d2 = dot(Lc, Lc), al = sq(max(rough, 0.12));
    al = sqrt(al * al + 5.2 * 5.2 / d2 / 8.0 + 2.0 * nv);
    vec3 H = normalize(Lc / sqrt(d2) + V);
    float fr = f0 + (1.0 - f0) * pow(1.0 - max(dot(N, V), 0.0), 5.0);
    vec3 sc = metal > 0.5 ? alb : vec3(1.0);
    if (lum(E) > 0.0) col += min(sc * E * ggx(max(dot(N, H), 0.0), sqrt(al)) * fr * 0.22, vec3(3.5));
    col += sc * min(env(P, reflect(rd, N), sat(rough * 1.5), 0.605 * rough * rough + 4.0 * nv), vec3(8.0)) * fr * mix(0.55, 1.0, ao);
  }

  // 奶茶热气：立在杯轴平面上的几缕细烟，被吊灯照亮，不透明度最高 0.18
  float ts = (CUP.z - ro.z) / rd.z;
  if (ts > 0.0 && ts < best) {
    vec3 s = ro + rd * ts;
    float a = steam(vec2(s.x - CUP.x, s.y - 6.0)) * uLit;
    vec3 sc = vec3(1.0, 0.79, 0.58) * 1.30 + textureLod(tBokB, vec2(0.62, 0.55), 0.0).rgb * 0.60;
    col = mix(col, sc, a);
    sk *= 1.0 - a;
  }
  oC = vec4(col, 1.0);
  oS = vec4(sk, 1.0);
}`;
