/** 中环塔楼 / 轮廓灯 / 船帆。接在 solid.ts 的公共头之后使用。 */
const CITY_HEAD = /* glsl */ `
uniform vec4 uPulse;  // x 底鼓 y 拍掌 z 小节重拍 w 连续拍数
uniform vec4 uIgn;    // 点亮波：起点 xyz + 半径
uniform float uSince; // 距离上一次底鼓的秒数
uniform vec4 uKow;    // 九龙：x 通电半径 y 天空辉光 z 探照灯
uniform float uPix;

/** 第 3 小节第一拍，整片中环由近及远通电 */
float power(vec3 P, float seed) {
  // 第 4 小节第一拍：对岸从尖沙咀向两侧亮起
  if (P.z < -990.0 || P.x > 640.0) {
    float k = uKow.x - length(P.xz - vec2(-30.0, -1200.0)) - (h1(seed * 3.1) - 0.5) * 50.0;
    return 0.16 + smoothstep(0.0, 16.0, k) * (2.0 + 3.4 * exp(-max(k, 0.0) / 110.0));
  }
  if (uIgn.w > 1500.0) return 1.0;
  float x = uIgn.w - distance(P, uIgn.xyz) - (h1(seed * 3.1) - 0.5) * 16.0;
  return 0.05 + smoothstep(0.0, 5.0, x) * (0.95 + 2.4 * exp(-max(x, 0.0) / 26.0));
}
/** 城市环境光：贴地是霓虹的洋红，往上迅速归于冷蓝 */
vec3 cityAmb(vec3 P, vec3 N) {
  float lo = exp(-max(P.y, 0.0) / 34.0);
  return mix(vec3(0.010, 0.014, 0.026), vec3(0.095, 0.050, 0.075), lo) * (0.75 + 0.25 * N.y) + vec3(0.020, 0.012, 0.022) * sat(-N.y);
}
vec3 cityRefl(vec3 R, vec3 P) {
  float g = smoothstep(0.35, -0.25, R.y);
  vec3 c = mix(vec3(0.010, 0.014, 0.028), vec3(0.090, 0.050, 0.075), g);
  // 对面楼的霓虹在玻璃幕墙里的倒影：竖向细长的色条
  float s = vnoise(vec2(atan(R.x, R.z) * 34.0 + P.y * 0.012, R.y * 5.0 + P.y * 0.05));
  vec3 neon = mix(vec3(1.0, 0.12, 0.40), vec3(0.10, 0.55, 1.0), smoothstep(0.4, 0.6, vnoise(vec2(R.x * 6.0, 7.0 + P.z * 0.03))));
  return c + neon * pow(sat(s * 1.22), 12.0) * 1.1 * (0.25 + g);
}
`;

export const TOWER_FRAG = /* glsl */ `
${CITY_HEAD}
vec3 hsv(float h) { return sat(abs(fract(h + vec3(0.0, 2.0, 1.0) / 3.0) * 6.0 - 3.0) - 1.0); }

/** 办公层：吊顶灯排随视角滑动（房间映射），整层/分租单元各自明灭 */
vec3 offices(vec2 uv, vec3 tv, vec2 cs, float seed, float dens, float lod) {
  vec2 g = uv / cs, c = floor(g), f = fract(g);
  float gw = 2.0 + floor(5.0 * h1(seed * 1.3 + c.y * 0.37));
  float grp = floor((c.x + c.y * 3.0) / gw);
  float r = h2(vec2(grp, c.y) + seed * 5.0);
  float on = step(1.0 - dens, r) * step(0.10, h2(vec2(c.y, 3.0) + seed * 7.0));
  float lv = mix(0.22, 1.0, h2(vec2(grp + 31.0, c.y) + seed));
  vec3 lc = h2(vec2(floor(c.y / 3.0), 9.0) + seed) < 0.34 ? vec3(1.0, 0.72, 0.42) : (r > 0.86 ? vec3(1.0, 0.86, 0.66) : vec3(0.74, 0.90, 1.0));
  vec2 p = (f - 0.5) * cs;
  float H = cs.y * 0.5 - 0.16;
  float tc = tv.y > 1e-3 ? (H - p.y) / tv.y : 1.0e3;
  float tf = tv.y < -1e-3 ? (-H - p.y) / tv.y : 1.0e3;
  float tb = 6.0 / max(tv.z, 0.05);
  float t = min(tb, min(tc, tf));
  vec3 q = vec3(uv.x, p.y, 0.0) + tv * t;
  vec3 ic;
  if (t == tc) ic = lc * (0.20 + 2.7 * smoothstep(0.20, 0.10, abs(fract(q.z / 1.4 + 0.1) - 0.5) * 1.4) * step(0.22, fract(q.x / 1.25)));
  else if (t == tf) ic = lc * (0.07 + 0.10 * step(0.55, h2(floor(q.xz * vec2(0.9, 1.3)) + c.y)));
  else ic = lc * (0.26 + 0.22 * h2(floor(vec2(q.x * 0.8, c.y * 3.0)) + seed));
  ic *= exp(-q.z * 0.07);
  if (h2(c + seed * 11.0) < 0.20) ic = lc * 0.30 * (0.75 + 0.25 * sin(f.y * 60.0));
  vec3 w = mix(ic, lc * 0.42, lod) * on * lv;
  // 竖梃与窗间墙
  float aa = 0.03 + lod * 0.2;
  float m = smoothstep(0.045 + aa, 0.045, min(f.x, 1.0 - f.x)) + smoothstep(0.17 + aa, 0.17, f.y);
  return w * (1.0 - sat(m) * (1.0 - 0.45 * lod));
}

void main() {
  int st = int(vDat.z + 0.5);
  vec3 N = normalize(vN);
  vec3 V = normalize(uEye - vP);
  float seed = vDat.y, Ht = vDat.w;
  float dist = distance(vP, uEye);
  float nv = max(dot(N, V), 0.0);
  float F = 0.05 + 0.95 * pow(1.0 - nv, 5.0);
  vec3 R = reflect(-V, N);
  float pw = power(vP, seed);
  vec3 amb = cityAmb(vP, N);
  vec3 refl = cityRefl(R, vP) * F * 1.3;
  vec3 c;
  bool roof = abs(N.y) > 0.6;
  float px = dist * uPix / max(nv, 0.15);

  if (st == 12) {
    // 太平山：近黑的林木 + 零星豪宅与山路灯
    float n = fbm2(vP.xz * 0.045 + vP.y * 0.03);
    c = vec3(0.0035, 0.0065, 0.0070) * (0.5 + 1.2 * n) + amb * 0.05;
    vec2 g = vP.xz / 9.0;
    vec2 o = h22(floor(g)) * 0.7 + 0.15;
    float d = length((fract(g) - o) * 9.0);
    float on = step(0.86, h2(floor(g) + 5.0)) * smoothstep(240.0, 30.0, vP.y);
    c += vec3(1.0, 0.66, 0.34) * on * exp(-d * d * 0.8) * 1.6;
    emit(c, N, 0.3);
    return;
  }
  if (roof) {
    float n = fbm2(vP.xz * 0.4);
    c = vCol * (0.35 + 0.6 * n) * amb * 0.9 + refl * 0.4;
    emit(c, N, 0.5);
    return;
  }
  vec3 tv = tangentView(N, V);
  vec2 uv = vUv;
  vec3 glass = vCol * 0.05 * amb * 6.0 + refl;
  float lod = smoothstep(0.35, 1.6, px / 0.9);

  if (st == 1) {
    // 住宅：密集小窗 + 凹槽天井
    vec2 cs = vec2(1.75, 1.72);
    vec2 g = uv / cs, k = floor(g), f = fract(g) - 0.5;
    float bay = step(0.8, fract(k.x / 5.0));
    vec3 wall = vCol * (0.55 + 0.5 * fbm2(uv * 0.25 + seed)) * amb * 1.5 * (1.0 - 0.6 * bay);
    float w = smoothstep(0.03, -0.03, max(abs(f.x) - 0.33, abs(f.y + 0.02) - 0.29)) * (1.0 - bay);
    vec3 r = h32(k + seed * 13.0);
    float on = step(0.50, r.x);
    vec3 lc = r.y < 0.42 ? vec3(1.0, 0.60, 0.28) : r.y < 0.72 ? vec3(1.0, 0.84, 0.62) : r.y < 0.94 ? vec3(0.78, 1.0, 0.94) : vec3(0.55, 0.35, 1.0);
    vec3 win = mix(glass * 0.8, lc * mix(0.12, 0.85, r.z * r.z) * (0.75 + 0.5 * smoothstep(-0.3, 0.3, f.y)), on);
    c = mix(wall, win * mix(1.0, pw, on), w);
  } else if (st == 2) {
    // 中银：冷灰镀膜玻璃，灯线由几何给出
    vec2 g = abs(fract(uv / vec2(1.9, 1.9)) - 0.5);
    float m = smoothstep(0.44, 0.49, max(g.x, g.y));
    c = mix(glass * 1.5, vCol * amb * 0.9, m * 0.7);
    c += offices(uv, tv, vec2(1.9, 2.1), seed, 0.30, lod) * 0.55 * pw;
    c += vec3(0.10, 0.16, 0.24) * 0.18 * exp(-abs(fract(uv.y / 30.0) - 0.5) * 6.0) * pw;
  } else if (st == 3) {
    // 长江中心：整面光点，随鼓点做斜向扫光
    vec2 cs = vec2(2.2, 2.2);
    vec2 f = fract(uv / cs) - 0.5, k = floor(uv / cs);
    float d = length(f * cs);
    float sw = 0.35 + 0.65 * pow(0.5 + 0.5 * sin(k.x * 0.35 + k.y * 0.22 - uPulse.w * PI * 0.5), 3.0) + 1.3 * uPulse.x;
    float rr = max(0.16, px * 0.7);
    vec3 dc = mix(vec3(0.75, 0.88, 1.0), mix(vec3(1.0, 0.2, 0.5), vec3(0.2, 0.6, 1.0), 0.5 + 0.5 * sin(k.y * 0.12 + uPulse.w * 0.7)), 0.55);
    c = glass + offices(uv, tv, vec2(1.8, 2.15), seed, 0.42, lod) * 0.45 * pw;
    c += dc * exp(-d * d / (rr * rr)) * 5.0 * (0.16 * 0.16) / (rr * rr) * 2.2 * sw * pw;
  } else if (st == 4) {
    // 中环中心：由下到上的彩虹灯带，每拍换一次相位
    float y = uv.y;
    float b = abs(fract(y / 3.1) - 0.5) * 3.1;
    float rr = max(0.16, px * 0.7);
    float step1 = floor(uPulse.w);
    vec3 hc = hsv(y / Ht * 0.92 + step1 * 0.085 + 0.52);
    hc = hc * hc;
    float run = 0.55 + 0.9 * exp(-pow((y - mod(uSince * 260.0, 520.0)) / 16.0, 2.0)) + 0.5 * uPulse.x;
    c = glass * 0.8 + offices(uv, tv, vec2(1.7, 2.1), seed, 0.28, lod) * 0.35 * pw;
    c += hc * exp(-b * b / (rr * rr)) * 5.2 * min(1.0, 0.24 / rr) * run * pw;
    c += hc * 0.10 * run * pw;
  } else if (st == 5) {
    // 汇丰：灰色模块幕墙 + 分段变色灯光
    vec2 g = abs(fract(uv / vec2(2.7, 2.2)) - 0.5);
    float m = smoothstep(0.40, 0.46, max(g.x, g.y));
    float sec = floor(uv.y / 17.0);
    vec3 wash = mix(vec3(1.0, 0.05, 0.04), vec3(0.55, 0.75, 1.0), step(0.5, fract((sec + floor(uPulse.w)) * 0.5)));
    c = mix(glass, vCol * amb * 1.6, m) + offices(uv, tv, vec2(2.7, 2.2), seed, 0.66, lod) * 0.8 * pw;
    c += wash * m * 0.34 * exp(-fract(uv.y / 17.0) * 1.6) * pw * (0.7 + 0.8 * uPulse.x);
  } else if (st == 6) {
    // 媒体幕墙：由拍数驱动的大像素动画
    vec2 k = floor(uv / 0.62), f = fract(uv / 0.62) - 0.5;
    float bt = uPulse.w;
    float eq = 0.25 + 0.75 * vnoise(vec2(floor(k.x / 3.0) * 1.7, floor(bt * 2.0) * 3.1)) ;
    float bars = step(k.y * 0.62 / Ht, eq * (0.55 + 0.45 * uPulse.x));
    float wv = 0.5 + 0.5 * sin(length(k * 0.62 - vec2(12.0, Ht * 0.55)) * 0.35 - bt * PI);
    vec3 a = mix(vec3(0.02, 0.55, 1.0), vec3(1.0, 0.04, 0.55), k.y * 0.62 / Ht);
    vec3 col = a * bars * 1.5 + mix(vec3(0.25, 0.03, 0.9), vec3(0.0, 0.8, 0.7), wv) * pow(wv, 4.0) * 0.8;
    float dotm = mix(smoothstep(0.46, 0.30, max(abs(f.x), abs(f.y))), 0.55, smoothstep(0.1, 0.5, px));
    c = glass * 0.5 + col * dotm * pw * 1.15;
  } else if (st == 7) {
    // 国金：竖向鳍片洗墙灯，越近收分处越亮
    float f = abs(fract(uv.x / 1.35) - 0.5);
    float fin = smoothstep(0.30, 0.44, f);
    c = glass + offices(uv, tv, vec2(1.35, 2.1), seed, 0.58, lod) * 0.75 * pw;
    float up = exp(-(Ht - vP.y) / 34.0) * 1.3 + 0.20 * exp(-fract(vP.y / 47.0) * 3.0);
    c = mix(c, vCol * amb * 1.4 + vec3(1.0, 0.94, 0.84) * up * (0.8 + 0.7 * uPulse.x) * pw, fin * 0.85);
  } else if (st == 8) {
    // 怡和大厦：圆窗
    vec2 cs = vec2(2.25, 2.25);
    vec2 f = (fract(uv / cs) - 0.5) * cs, k = floor(uv / cs);
    float d = length(f);
    float w = smoothstep(0.86 + px, 0.82, d);
    vec3 r = h32(k + seed);
    vec3 lc = r.y < 0.35 ? vec3(1.0, 0.75, 0.46) : vec3(0.82, 0.94, 1.0);
    vec3 win = mix(glass, lc * mix(0.25, 1.0, r.z) * (0.6 + 0.5 * smoothstep(-0.8, 0.8, f.y)), step(0.32, r.x) * pw);
    c = mix(vCol * amb * 2.0 * (1.0 - 0.35 * smoothstep(1.02, 0.84, d)), win, w);
  } else if (st == 10) {
    // 中环广场：金色幕墙
    c = glass * vec3(1.5, 1.1, 0.6) + offices(uv, tv, vec2(1.7, 2.1), seed, 0.5, lod) * vec3(1.0, 0.80, 0.52) * 0.8 * pw;
    float f = abs(fract(uv.x / 6.6) - 0.5) * 6.6;
    float rr = max(0.14, px * 0.7);
    vec3 nc = mix(vec3(1.0, 0.42, 0.10), vec3(1.0, 0.08, 0.30), smoothstep(0.2, 0.9, uv.y / Ht));
    c += nc * exp(-f * f / (rr * rr)) * 4.2 * min(1.0, 0.2 / rr) * (0.6 + 0.8 * uPulse.y) * pw;
  } else if (st == 11) {
    // 渡轮码头：连排拱窗暖光
    vec2 cs = vec2(1.6, 3.0);
    vec2 f = fract(uv / cs) - 0.5;
    float w = smoothstep(0.02, -0.02, max(abs(f.x) - 0.32, abs(f.y + 0.02) - 0.34));
    c = mix(vCol * (amb * 2.4 + vec3(0.10, 0.065, 0.035)), vec3(1.0, 0.70, 0.36) * (0.55 + 0.5 * smoothstep(-0.4, 0.4, f.y)), w * sat(pw));
  } else if (st == 9) {
    c = vCol * amb * 1.7 * (0.6 + 0.6 * fbm2(uv * 0.3 + seed)) + refl * 0.7;
  } else {
    c = glass + offices(uv, tv, vec2(1.55, 2.15), seed, 0.62, lod) * 0.85 * pw;
  }
  if (st < 2) {
    // 普通楼宇也有自己的洗楼灯：楼冠一圈、中段几道，颜色按楼号取自霓虹色盘，随拍掌呼吸
    float h = h1(seed * 2.7 + 3.0);
    vec3 nc = h < 0.24 ? vec3(1.0, 0.07, 0.42) : h < 0.46 ? vec3(0.05, 0.55, 1.0) : h < 0.62 ? vec3(1.0, 0.36, 0.06) : h < 0.80 ? vec3(0.36, 0.12, 1.0) : vec3(0.05, 0.95, 0.62);
    float up = Ht - vP.y;
    float mul = exp(-max(up, 0.0) / (3.0 + Ht * 0.07)) * 0.85 + 0.30 * exp(-fract(vP.y / (Ht * 0.34)) * 7.0);
    float on = step(0.30, h1(seed * 5.3 + 1.0));
    c += nc * mul * on * (0.42 + 0.55 * uPulse.y + 0.35 * uPulse.z) * pw * (0.65 + 0.35 * smoothstep(0.2, 0.8, fract(uv.x / 3.1)));
  }
  emit(c, N, 0.5);
}`;

/** 轮廓灯：常亮 / 随底鼓 / 随拍掌 / 自下而上的追光 */
export const EDGE_FRAG = /* glsl */ `
${CITY_HEAD}
void main() {
  vec3 N = normalize(vN);
  vec3 V = normalize(uEye - vP);
  int mode = int(vDat.w + 0.5);
  float k = 0.95;
  if (mode == 1) k = 0.55 + 1.0 * uPulse.x + 0.4 * uPulse.z;
  else if (mode == 2) k = 0.55 + 1.0 * uPulse.y + 0.4 * uPulse.z;
  else if (mode == 3) {
    float y = vP.y;
    k = 0.42 + 1.9 * exp(-pow((y - uSince * 240.0) / 17.0, 2.0)) + 0.55 * uPulse.z;
  }
  float pw = (vP.z < -500.0 && vP.z > -990.0) || (vP.y < 9.0 && vP.z > -990.0 && vP.x < 640.0) ? 1.0 : power(vP, vDat.y);
  vec3 lin = vCol;
  float nv = max(dot(N, V), 0.0);
  vec3 c = mix(lin, vec3(1.0), 0.38 * nv * nv) * vDat.z * k * pw * 1.15;
  emit(c, N, 0.95);
}`;

/** 中式硬帆：底部射灯打亮、逐幅鼓起的布面、撑条阴影、焰火从背后透光 */
export const SAIL_FRAG = /* glsl */ `
${CITY_HEAD}
uniform vec4 uSky;
void main() {
  vec3 N = normalize(vN);
  float panels = vDat.z;
  float v = vUv.y * panels, f = fract(v), id = floor(v);
  // 每一幅布都向下兜风：下半幅迎着射灯，上半幅落在撑竿阴影里
  float belly = 0.30 + 0.85 * pow(1.0 - f, 1.7);
  float seam = smoothstep(0.0, 0.05, f) * smoothstep(1.0, 0.93, f);
  float cloth = smoothstep(0.0, 0.05, abs(fract(vUv.x * 5.0 + 0.5) - 0.5));
  float wr = fbm2(vec2(vUv.x * 8.0 + id * 3.1 + vDat.y, f * 2.4 + id));
  float weave = 0.90 + 0.10 * vnoise(vUv * vec2(120.0, 420.0));
  float stain = 0.55 + 0.75 * fbm2(vUv * vec2(3.0, 9.0) + vDat.y * 0.7);
  vec3 up = vec3(1.0, 0.44, 0.15) * (1.55 * exp(-vUv.y * 2.5) + 0.13);
  vec3 c = vCol * up * belly * mix(0.22, 1.0, seam) * mix(0.72, 1.0, cloth) * (0.45 + 1.05 * wr) * weave * stain;
  c += vCol * cityAmb(vP, N) * 1.6;
  c += vCol * vec3(0.60, 0.30, 0.34) * (0.10 + 0.22 * uSky.z) * mix(0.4, 1.0, seam) * (0.6 + 0.8 * wr);
  emit(c, N, 0.4);
}`;
