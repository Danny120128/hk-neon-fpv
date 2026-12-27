/** 中环塔楼 / 轮廓灯 / 船帆。接在 solid.ts 的公共头之后使用。 */
import {SURGE_CORE, SURGE_SPEED, WAVE_CORE, WAVE_SPEED} from '../film/show';

export const CITY_HEAD = /* glsl */ `
const float WAVE_SPEED = ${WAVE_SPEED.toFixed(1)}, WAVE_CORE = ${WAVE_CORE.toFixed(1)}, SURGE_SPEED = ${SURGE_SPEED.toFixed(1)}, SURGE_CORE = ${SURGE_CORE.toFixed(1)};
uniform vec4 uPulse;  // x 底鼓 y 拍掌 z 小节重拍 w 连续拍数
uniform vec4 uIgn;    // 点亮波：起点 xyz + 半径
uniform float uSince; // 距离上一次底鼓的秒数
uniform vec4 uKow;    // 九龙：x 通电半径 y 天空辉光 z 探照灯
uniform vec4 uSkyline; // 天际线光波：x 最近一个八分音的时刻 y 再上一个 z 序号 w 强度
uniform vec4 uSurge;   // 双塔一击：起点 xyz + 已经过去的秒数，负数表示没有
uniform float uPix;
uniform float uPxScale;

/** 第 3 小节第一拍，整片中环由近及远通电 */
float power(vec3 P, float seed) {
  // 第 4 小节第一拍：对岸从尖沙咀向两侧亮起
  if (P.z < -990.0 || P.x > 640.0) {
    float k = uKow.x - length(P.xz - vec2(-30.0, -1090.0)) - (h1(seed * 3.1) - 0.5) * 50.0;
    // 合闸瞬间冲过头，再落回常亮
    return 0.10 + smoothstep(0.0, 16.0, k) * (0.90 + 0.75 * exp(-max(k, 0.0) / 90.0) + 0.70 * uPulse.z);
  }
  if (uIgn.w > 1500.0) return 1.0;
  float x = uIgn.w - distance(P, uIgn.xyz) - (h1(seed * 3.1) - 0.5) * 16.0;
  return 0.05 + smoothstep(0.0, 5.0, x) * (0.95 + 2.4 * exp(-max(x, 0.0) / 26.0));
}
/**
 * 天际线光波。每个八分音从画面正中起步，逐栋向两侧推开：轮到哪栋，一道光刃就从裙楼升到楼顶，身后的立面被洗亮，随即熄下去。
 * hub 楼栋中轴 x，y 离地高度，H 楼高。返回 x 洗光 y 光刃 z 冷暖。上一拍的光波还在两翼走着，所以同时算两道。
 */
vec3 skyline(float hub, float y, float H) {
  if (uSkyline.w <= 0.0) return vec3(0.0);
  vec3 o = vec3(0.0);
  float d = max(abs(hub) - WAVE_CORE, 0.0), late = d / WAVE_SPEED + 0.014 * h1(hub * 0.37 + H);
  for (int i = 0; i < 2; i++) {
    float a = uTime - (i == 0 ? uSkyline.x : uSkyline.y) - late;
    if (a <= 0.0 || a > 0.9) continue;
    float yf = (H + 10.0) * (1.0 - exp(-a / 0.045));
    float amp = (i == 0 ? uSkyline.w : 0.85) * mix(1.0, 0.62, smoothstep(60.0, 420.0, d));
    float wash = smoothstep(yf + 3.0, yf - 9.0, y) * exp(-a / 0.105) * mix(0.50, 1.0, sat(y / H));
    float q = (y - yf) / (2.5 + 0.035 * H);
    float blade = exp(-q * q) * exp(-a / 0.075);
    o += vec3(wash, blade, (wash + blade) * mod(uSkyline.z + float(i), 2.0)) * amp;
  }
  return vec3(o.xy, o.z / max(o.x + o.y, 1e-4));
}
/** 双塔一击：光从镜头穿过的夹缝推出来，走到哪栋哪栋就洗亮一下，随即熄下去 */
float surge(vec3 P) {
  if (uSurge.w < 0.0) return 0.0;
  float d = distance(P, uSurge.xyz), a = uSurge.w - max(d - SURGE_CORE, 0.0) / SURGE_SPEED;
  return a < 0.0 ? 0.0 : 0.50 * exp(-a / 0.15) * mix(1.0, 0.55, smoothstep(80.0, 420.0, d));
}
/** 光波的颜色：整拍香槟金、反拍冰蓝，都压得很淡 */
vec3 waveTint(float k) { return mix(vec3(1.0, 0.72, 0.42), vec3(0.44, 0.74, 1.0), k); }
/** 城市环境光：贴地是霓虹的洋红，往上迅速归于冷蓝；左前方来的一点天光让相邻两面墙分得开明暗 */
vec3 cityAmb(vec3 P, vec3 N) {
  float lo = exp(-max(P.y, 0.0) / 34.0);
  return mix(vec3(0.010, 0.014, 0.026), vec3(0.095, 0.050, 0.075), lo) * (0.75 + 0.25 * N.y) + vec3(0.020, 0.012, 0.022) * sat(-N.y)
    + vec3(0.012, 0.022, 0.042) * max(dot(N, vec3(0.74, 0.24, -0.63)), 0.0);
}
/**
 * 玻璃幕墙里映出来的城市：假想四十几米外还有一圈楼，有高低轮廓、逐层的灯、几条霓虹棱线。
 * 横向坐标带着位置项，镜头一动倒影就跟着错位滑动，玻璃才有"后面还有东西"的纵深。
 */
vec3 cityRefl(vec3 R, vec3 P) {
  float hz = max(length(R.xz), 0.06);
  vec2 d = R.xz / hz;
  float y = P.y + R.y / hz * 44.0;
  float s = atan(d.x, d.y) * 44.0 + P.x * d.y - P.z * d.x;
  float id = floor(s / 17.0), f = s - id * 17.0;
  vec2 r = h22(vec2(id, 5.0));
  float side = min(f, 17.0 - f);
  float in1 = smoothstep(0.7, -0.7, y - (24.0 + 96.0 * r.x * r.x)) * smoothstep(0.6, 1.4, side);
  // 仰视时玻璃照到的是夜空：靛蓝的云底，贴近地平线才泛起一点城市的暖紫
  float cl = vnoise(vec2(s * 0.05, R.y * 5.0 + 3.0));
  vec3 sky = mix(vec3(0.016, 0.022, 0.062) * (0.55 + 0.95 * cl), vec3(0.088, 0.054, 0.088), smoothstep(0.40, -0.20, R.y));
  float on = h2(vec2(id * 7.0 + floor(f / 3.6), floor(y / 2.05)));
  vec3 win = mix(vec3(1.0, 0.64, 0.34), vec3(0.62, 0.82, 1.0), step(0.56, fract(on * 17.0))) * smoothstep(0.60, 1.0, on) * smoothstep(0.14, 0.24, abs(fract(y / 2.05) - 0.12));
  vec3 nc = r.y < 0.34 ? vec3(1.0, 0.07, 0.38) : r.y < 0.62 ? vec3(0.05, 0.52, 1.0) : vec3(1.0, 0.60, 0.28);
  float e = exp(-abs(side - 1.5) * 2.4) * step(0.45, fract(r.y * 7.3));
  return mix(sky, vec3(0.009, 0.011, 0.020) + win * 0.75 + nc * e * 1.5, in1);
}
`;

export const TOWER_FRAG = /* glsl */ `
${CITY_HEAD}
uniform vec4 uSky;
/** 周期条纹在一个像素里的精确覆盖率：每个周期 p 的前 w 米为 1。再远也不会锯齿或闪烁 */
float band(float x, float w, float p, float px) {
  float a = x - px * 0.5, b = x + px * 0.5;
  return sat(((floor(b / p) - floor(a / p)) * w + min(b - p * floor(b / p), w) - min(a - p * floor(a / p), w)) / px);
}
/** 一个像素在墙面上横、竖两个方向各盖住多少米 */
vec2 footprint(vec3 tv) {
  return distance(vP, uEye) * uPix / sqrt(max(vec2(1.0) - tv.xy * tv.xy, vec2(0.03)));
}
/**
 * 办公楼的灯：分区 → 楼层 → 租户 → 单扇窗，逐级细分。有整层通宵的，有整层熄掉的，
 * 色温按租户走（暖白 / 中性 / 冷白），亮度偏向"多数暗、少数亮"。像素盖不住的层级直接取期望值。
 */
vec3 lamps(vec2 c, float seed, float dens, vec2 k) {
  float zone = dens * mix(0.35, 1.55, vnoise(vec2(c.y * 0.085 + seed * 3.1, seed * 7.7)));
  float r = h2(vec2(c.y, 3.0) + seed * 7.0);
  float p = sat(mix(r < 0.07 ? 0.96 : r > 0.84 ? zone * 0.15 : zone, zone, smoothstep(0.35, 0.9, k.y)));
  float gw = 4.0 + floor(8.0 * h2(vec2(c.y, 17.0) + seed * 1.3));
  vec3 a = h32(vec2(floor((c.x + floor(h2(vec2(c.y, 29.0) + seed) * gw)) / gw) + 31.0, c.y) + seed * 5.0);
  float t = a.z + (h1(seed * 4.7) - 0.5) * 0.40;
  vec3 lc = t < 0.44 ? vec3(1.0, 0.63, 0.32) : t < 0.72 ? vec3(1.0, 0.86, 0.68) : vec3(0.64, 0.83, 1.0);
  float w = h2(c + seed * 11.0);
  float wn = w < 0.17 ? 0.06 : 0.55 + 0.90 * fract(w * 9.0);
  vec3 l = mix(lc * (0.14 + 1.25 * a.y * a.y) * step(a.x, p), vec3(0.90, 0.78, 0.66) * 0.556 * p, smoothstep(0.45, 1.1, k.x * 3.0 / gw));
  return l * mix(wn, 0.84, smoothstep(0.45, 1.1, k.x));
}
/** 花纹比像素还密时换成它的平均值。cyc：一个像素跨过几个周期 */
float soft(float x, float avg, float cyc) { return mix(x, avg, smoothstep(0.12, 0.45, cyc)); }
/** 近看能望进去：天花灯盘、隔断、家具剪影、拉了一半的百叶，都随视角滑动。px 是一个像素在墙面上盖住的米数 */
float room(vec2 uv, vec2 c, float y, vec2 cs, float sill, vec3 tv, float seed, vec2 px) {
  float tc = tv.y > 1e-3 ? (cs.y - 0.10 - y) / tv.y : 1.0e3;
  float tf = tv.y < -1e-3 ? -y / tv.y : 1.0e3;
  float tb = 7.0 / max(tv.z, 0.05);
  float t = min(tb, min(tc, tf));
  vec3 q = vec3(uv.x, y, 0.0) + tv * t;
  float L;
  // 仰视时视线在天花上掠得很远，一个像素往里能跨过好几排灯
  vec2 run = vec2(px.x + px.y * abs(tv.x / tv.y), px.y * tv.z / abs(tv.y));
  if (t == tc) L = 0.24 + 3.2 * soft(smoothstep(0.24, 0.14, abs(fract(q.z / 1.7 + 0.2) - 0.5) * 1.7), 0.224, run.y / 1.7) * soft(step(0.24, fract(q.x / 1.3)), 0.76, run.x / 1.3);
  else if (t == tf) L = 0.08 + 0.10 * soft(step(0.55, h2(floor(q.xz * vec2(0.9, 1.3)) + c.y)), 0.45, max(run.x * 0.9, run.y * 1.3));
  else {
    L = 0.24 + 0.32 * h2(vec2(floor(q.x * 0.62), c.y * 3.0) + seed);
    L *= mix(0.30, 1.0, smoothstep(0.50, 0.56, q.y - 0.55 * h2(vec2(floor(q.x * 1.7), c.y + 9.0))));
  }
  L *= exp(-q.z * 0.075);
  float b = h2(c + seed * 19.0);
  if (b < 0.26 && y > cs.y - (cs.y - sill) * mix(0.25, 1.1, fract(b * 31.0))) L = 0.36 * (0.74 + 0.26 * sin(y * 74.0) * smoothstep(0.050, 0.018, px.y));
  return L;
}
/**
 * 玻璃幕墙单元：窗间墙、外挑竖梃与横向遮阳（侧面随视角露出来）、每块略微歪斜的玻璃、室内灯。
 * fin = 竖梃厚 / 外挑、横梁厚 / 外挑（米）。
 */
vec3 curtain(vec2 uv, vec3 tv, vec3 N, vec3 V, vec2 cs, vec4 fin, float sill, float seed, float dens, float f0, vec3 tint, vec3 amb, float pw) {
  vec2 px = footprint(tv), k = px / cs;
  vec2 c = floor(uv / cs), f = uv - c * cs;
  // 幕墙板不可能装得绝对平：相邻两块的倒影在拼缝处错开
  vec2 tilt = (h22(c + seed * 3.0) - 0.5) * 0.036 * (1.0 - smoothstep(0.4, 1.2, k.x));
  vec3 T = normalize(cross(vec3(0.0, 1.0, 0.0), N));
  vec3 n = normalize(N + T * tilt.x + vec3(0.0, tilt.y, 0.0));
  float F = f0 + (1.0 - f0) * pow(1.0 - max(dot(n, V), 0.0), 5.0);
  vec3 env = cityRefl(reflect(-V, n), vP) * F * 1.6;
  vec3 l = lamps(c, seed, dens, k) * pw;
  float det = smoothstep(0.34, 0.12, k.x * uPxScale); // 从多近开始看得见室内，按 1080p 算：两种分辨率里同一栋楼一样亮
  float L = det > 0.0 ? mix(0.50, room(uv, c, f.y, cs, sill, tv, seed, px), det) : 0.50;
  vec3 o = tint * amb * 0.12 + env + l * L * 1.55 * (1.0 - F);
  // 窗间墙是背漆玻璃：同样反光，但不透光
  o = mix(o, tint * amb * 0.62 + env * 0.62, band(uv.y, sill, cs.y, px.y));
  float sx = min(fin.y * abs(tv.x) / max(tv.z, 0.05), cs.x * 0.62);
  float sy = min(fin.w * abs(tv.y) / max(tv.z, 0.05), cs.y * 0.50);
  // 仰视时看到遮阳板的底面，被下一层窗里的灯打亮
  if (fin.z > 0.0) o = mix(o, tint * amb * 1.0 + l * (tv.y > 0.0 ? 0.24 : 0.04), band(tv.y > 0.0 ? uv.y : -uv.y, fin.z + sy, cs.y, px.y));
  return mix(o, tint * amb * (0.75 + 0.55 * h2(vec2(c.x, floor(c.y / 2.0)) + seed)) + env * 0.35 + l * 0.10, band(tv.x > 0.0 ? uv.x : -uv.x, fin.x + sx, cs.x, px.x));
}
/** 双塔互相照镜子：反射光线打到对面那座塔（按圆柱近似），把它的棱线灯、腰线和楼层灯映进这边的玻璃 */
vec4 twinMirror(vec3 P, vec3 R, vec3 oth, float cx) {
  vec2 o = P.xz - vec2(cx, -200.0);
  float a = dot(R.xz, R.xz), b = dot(o, R.xz), q = b * b - a * (dot(o, o) - 112.0);
  if (q < 0.0 || b > 0.0) return vec4(0.0);
  vec3 Q = P + R * ((-b - sqrt(q)) / max(a, 1e-4));
  if (Q.y < 0.0 || Q.y > 112.0) return vec4(0.0);
  float ex = abs(fract(atan(Q.z + 200.0, Q.x - cx) / (2.0 * PI) * 8.0) - 0.5) * 8.42;
  float ey = abs(fract(Q.y / 12.0 + 0.5) - 0.5) * 12.0;
  float r = h2(vec2(floor(ex / 1.2) + 40.0, floor(Q.y / 2.0)));
  vec3 w = mix(vec3(1.0, 0.70, 0.42), vec3(0.66, 0.84, 1.0), step(0.5, fract(r * 13.0))) * smoothstep(0.62, 1.0, r) * step(0.3, fract(Q.y / 2.0));
  return vec4(vec3(0.004, 0.006, 0.012) + w * 0.6 + oth * (4.5 * exp(-ex / 0.13) + 0.35 * exp(-ex / 1.3) + 1.0 * exp(-ey / 0.12)), 1.0);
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
  vec3 c;
  bool roof = abs(N.y) > 0.6;
  float px = dist * uPix / max(nv, 0.15);
  // 从海上回望：越靠里的楼越沉进雨雾里，前后排才拉得开层次
  float back = smoothstep(-300.0, -120.0, vP.z) * smoothstep(-350.0, -440.0, uEye.z) * step(-420.0, vP.z);

  if (st == 12) {
    // 太平山：近黑的林木。支脉一明一暗靠天光分开，山脚被城市映出一点暖色，焰火亮时整座山跟着浮出来
    float n = fbm2(vP.xz * 0.045 + vP.y * 0.03), leaf = vnoise(vec2(vP.x * 0.50, vP.y * 0.62));
    float face = max(dot(N, vec3(0.22, -0.08, -0.97)), 0.0);
    c = vec3(0.0036, 0.0064, 0.0078) * (0.45 + 0.8 * n + 0.6 * leaf);
    c += vec3(0.007, 0.011, 0.020) * pow(max(dot(N, vec3(0.80, 0.30, -0.52)), 0.0), 1.6) * (0.5 + 0.7 * leaf);
    c += vec3(0.052, 0.031, 0.044) * face * exp(-vP.y / 55.0) * (0.4 + 0.9 * n);
    c += vec3(0.020, 0.012, 0.017) * face * uSky.z * (0.4 + 0.9 * n);
    // 别墅和低层屋苑：成簇，一排两三扇窗，越往上越疏
    vec2 cs = vec2(13.0, 8.0), g = vP.xy / cs, id = floor(g);
    vec3 r = h32(id + 40.0);
    float cl = smoothstep(0.46, 0.70, vnoise(vP.xy * vec2(0.013, 0.021) + 3.0)) * smoothstep(265.0, 110.0, vP.y);
    if (r.x < 0.62 * cl) {
      vec2 o = (g - id - vec2(0.2 + 0.4 * r.y, 0.3 + 0.4 * r.z)) * cs;
      float rr = max(0.42, dist * uPix * uPxScale * 0.62);
      float k = 0.0;
      for (int i = 0; i < 3; i++) k += step(float(i), 1.0 + 2.0 * r.y) * exp(-(pow(o.x - float(i) * 1.7, 2.0) + o.y * o.y) / (rr * rr));
      c += (r.z < 0.72 ? vec3(1.0, 0.68, 0.38) : vec3(0.82, 0.92, 1.0)) * k * 0.176 / (rr * rr) * (2.0 + 5.0 * r.z);
    }
    emit(c, N, 0.3);
    return;
  }
  if (st == 16) {
    // 会展中心的曲面屋顶：直立锁边的铝板从檐口铺向屋脊，每隔一米半一道肋。洗墙灯藏在檐口，六米一盏，贴着屋面往上扫——
    // 肋朝灯的一侧接到光、背灯的一侧是暗的，离檐口越远越沉进夜色。uv.x 沿檐口、uv.y 从檐口量到屋脊，单位都是米
    vec2 uv = vUv, dx = dFdx(uv), dy = dFdy(uv), fw = max(abs(dx) + abs(dy), vec2(1e-3));
    vec3 px3 = dFdx(vP), py3 = dFdy(vP);
    float sg = sign(dx.x * dy.y - dx.y * dy.x);
    vec3 Tu = normalize((px3 * dy.y - py3 * dx.y) * sg + vec3(1e-6, 0.0, 0.0)), Tv = normalize((py3 * dx.x - px3 * dy.x) * sg + vec3(0.0, 1e-6, 0.0));
    const float RIB = 1.55;
    float r = (fract(uv.x / RIB) - 0.5) * RIB, det = smoothstep(0.80, 0.24, fw.x / RIB);
    float seam = exp(-r * r / 0.028);
    vec3 n = normalize(N + Tu * r * seam * 8.0 * det);
    vec2 pn = floor(uv / vec2(RIB, 4.6));
    float tone = 0.84 + 0.30 * mix(0.5, h2(pn + seed * 3.0), det) + 0.16 * (vnoise(uv * vec2(0.35, 0.16) + seed) - 0.5);
    tone *= 1.0 - 0.35 * band(uv.y, 0.16, 4.6, fw.y) - 0.22 * band(uv.x + 0.09, 0.18, RIB, fw.x) * (1.0 - det);
    float on = mix(0.15, 1.0, sat(pw));
    if (N.y > 0.0) {
      vec3 sk = mix(vec3(0.018, 0.026, 0.060), vec3(0.034, 0.048, 0.100), sat(n.y));
      c = vCol * tone * (sk * (0.6 + 0.5 * n.y) + amb * 0.30);
      float E = 0.0, S = 0.0;
      for (int i = -1; i <= 1; i++) {
        vec2 q = vec2((floor(uv.x / 6.2) + 0.5 + float(i)) * 6.2 - uv.x, -uv.y - 1.3);
        vec3 L = Tu * q.x + Tv * q.y + N * 1.5;
        float d2 = dot(L, L);
        L /= sqrt(d2);
        E += max(dot(n, L), 0.0) * 30.0 / (9.0 + d2);
        S += pow(max(dot(n, normalize(L + V)), 0.0), 36.0) * 9.0 / (4.0 + d2);
      }
      c += vec3(1.0, 0.66, 0.36) * (vCol * tone * E * 1.55 + S * 0.050) * on;
      c += cityRefl(reflect(-V, n), vP) * (0.08 + 0.50 * pow(1.0 - max(dot(n, V), 0.0), 4.0)) * 0.42;
    } else {
      // 挑檐底面：门厅的灯从下面映上来，越靠里越亮
      c = vCol * vec3(1.0, 0.66, 0.38) * (0.05 + 0.13 * smoothstep(0.0, 9.0, uv.y)) * (0.7 + 0.3 * band(uv.x, 1.1, RIB, fw.x)) * on;
    }
    vec3 wv = skyline(vHub, vP.y, Ht);
    c += vCol * waveTint(wv.z) * (wv.x + wv.y) * (0.07 + 0.30 * seam * det);
    emit(c, n, 0.6);
    return;
  }
  if (roof) {
    float n = fbm2(vP.xz * 0.4);
    c = vCol * (0.35 + 0.6 * n) * amb * 0.9 + cityRefl(R, vP) * F * (st == 9 ? 0.16 : 0.5);
    emit(c, N, 0.5);
    return;
  }
  vec3 tv = tangentView(N, V);
  vec2 uv = vUv;

  if (st == 1) {
    // 住宅：小窗、凹入的天井、外墙水渍。同一户的两三扇窗一起亮，暖光居多
    vec2 cs = vec2(1.20, 1.66), fp = footprint(tv), k = floor(uv / cs), f = uv - k * cs;
    float bay = step(0.8, fract((k.x + 0.5) / 6.0));
    vec3 a = h32(vec2(floor((k.x + floor(3.0 * h2(vec2(k.y, 7.0) + seed))) / 3.0), k.y) + seed * 13.0);
    float w = h2(k + seed * 5.0);
    vec3 lc = a.y < 0.50 ? vec3(1.0, 0.58, 0.27) : a.y < 0.78 ? vec3(1.0, 0.82, 0.60) : a.y < 0.95 ? vec3(0.76, 0.92, 1.0) : vec3(0.46, 0.42, 1.0);
    vec3 lit = lc * (0.12 + 1.05 * a.z * a.z) * step(a.x, 0.50) * (w < 0.28 ? 0.05 : 0.5 + 0.8 * fract(w * 7.0));
    lit = mix(lit, vec3(0.92, 0.70, 0.48) * 0.17, smoothstep(0.5, 1.2, max(fp.x / cs.x, fp.y / cs.y)));
    float open = band(uv.x - 0.22, 0.76, cs.x, fp.x) * band(uv.y - 0.50, 0.90, cs.y, fp.y) * (1.0 - bay);
    vec3 wall = vCol * (0.50 + 0.55 * fbm2(uv * 0.25 + seed)) * (0.80 + 0.35 * vnoise(vec2(uv.x * 2.6, uv.y * 0.09) + seed)) * amb * 1.7 * (1.0 - 0.65 * bay);
    wall *= 1.0 - 0.35 * band(uv.y, 0.10, cs.y, fp.y);
    vec3 win = cityRefl(R, vP) * F * 1.4 + lit * pw * (0.72 + 0.45 * smoothstep(0.5, 1.4, f.y)) * 0.95;
    c = mix(wall, win, open);
  } else if (st == 2) {
    // 中银：冷灰镀膜玻璃，灯线由几何给出
    c = curtain(uv, tv, N, V, vec2(1.02, 2.0), vec4(0.06, 0.08, 0.06, 0.06), 0.46, seed, 0.30, 0.17, vCol, amb, pw);
    c += vec3(0.10, 0.16, 0.24) * 0.10 * exp(-abs(fract(uv.y / 30.0) - 0.5) * 6.0) * pw;
  } else if (st == 3) {
    // 长江中心：不锈钢网格 + 光纤点，随鼓点做斜向扫光
    vec2 cs = vec2(2.0, 2.05), fp = footprint(tv);
    vec2 f = fract(uv / cs) - 0.5, k = floor(uv / cs);
    float d = length(f * cs);
    float sw = 0.30 + 0.60 * pow(0.5 + 0.5 * sin(k.x * 0.35 + k.y * 0.22 - uPulse.w * PI * 0.5), 3.0) + 0.9 * uPulse.x;
    float rr = max(0.10, max(fp.x, fp.y) * uPxScale * 0.62);
    c = curtain(uv + cs * 0.5, tv, N, V, vec2(1.0, 2.05), vec4(0.10, 0.14, 0.12, 0.14), 0.42, seed, 0.34, 0.15, vCol, amb, pw);
    c += vec3(0.80, 0.90, 1.0) * exp(-d * d / (rr * rr)) * 0.075 / (rr * rr) * sw * pw;
  } else if (st == 4) {
    // 深色玻璃幕墙商厦：细密的冷暖办公灯，深竖梃，楼冠只留一层柔和的灯带
    c = curtain(uv, tv, N, V, vec2(0.98, 2.05), vec4(0.09, 0.30, 0.07, 0.10), 0.50, seed, 0.44, 0.15, vCol, amb, pw);
    float up = Ht - vP.y;
    float crown = smoothstep(9.0, 0.0, up) * step(-20.0, up);
    c += vec3(1.0, 0.84, 0.64) * crown * crown * 0.30 * (0.35 + 0.65 * band(uv.x, 0.45, 0.98, footprint(tv).x)) * pw;
  } else if (st == 5) {
    // 汇丰：灰色模块幕墙 + 分段变色灯光
    vec2 fp = footprint(tv);
    float m = max(band(uv.x, 0.34, 2.7, fp.x), band(uv.y, 0.30, 2.2, fp.y));
    float sec = floor(uv.y / 17.0);
    vec3 wash = mix(vec3(1.0, 0.05, 0.04), vec3(0.75, 0.86, 1.0), step(0.5, fract((sec + floor(uPulse.w)) * 0.5)));
    c = curtain(uv, tv, N, V, vec2(1.35, 2.2), vec4(0.05, 0.10, 0.06, 0.10), 0.36, seed, 0.62, 0.09, vCol, amb, pw);
    c = mix(c, vCol * amb * 1.8 + wash * 0.30 * exp(-fract(uv.y / 17.0) * 1.6) * pw * (0.7 + 0.8 * uPulse.x), m);
  } else if (st == 6) {
    // 媒体立面：透空的 LED 网挂在真幕墙外面，底下的办公灯仍看得见。画面只用一种主色，一道道光雨往下落
    vec2 k = floor(uv / 0.62), f = fract(uv / 0.62) - 0.5;
    float h = h1(seed * 2.3 + 4.0);
    vec3 a = h < 0.45 ? vec3(0.16, 0.52, 1.0) : h < 0.75 ? vec3(1.0, 0.56, 0.24) : vec3(1.0, 0.10, 0.42);
    float hc = h2(vec2(floor(k.x / 2.0), 3.0) + seed * 5.0);
    float run = fract(k.y * 0.62 / (30.0 + 34.0 * hc) + uPulse.w * (0.16 + 0.14 * hc) + hc * 9.0);
    float rain = pow(run, 9.0) * step(0.30, fract(hc * 5.0)) * step(0.04, 1.0 - run);
    float wash = 0.10 + 0.16 * vnoise(vec2(k.x * 0.05 + seed, k.y * 0.03 + uPulse.w * 0.25)) + 0.12 * uPulse.x;
    float dotm = mix(smoothstep(0.40, 0.22, max(abs(f.x), abs(f.y))), 0.36, smoothstep(0.10, 0.45, px));
    c = curtain(uv, tv, N, V, vec2(1.10, 2.05), vec4(0.07, 0.12, 0.08, 0.10), 0.50, seed, 0.34, 0.12, vCol, amb, pw);
    c += mix(a, vec3(1.0), 0.45 * rain) * (rain * 2.6 + wash) * dotm * pw;
  } else if (st == 7) {
    // 国金：竖向鳍片洗墙灯，越近收分处越亮
    c = curtain(uv, tv, N, V, vec2(1.35, 2.1), vec4(0.20, 0.34, 0.07, 0.08), 0.48, seed, 0.46, 0.14, vCol, amb, pw);
    float fin = band(uv.x, 0.24, 1.35, footprint(tv).x);
    float up = exp(-(Ht - vP.y) / 26.0) * 1.15 + 0.10 * exp(-fract(vP.y / 47.0) * 3.0);
    c += vec3(1.0, 0.92, 0.80) * up * (0.8 + 0.7 * uPulse.x) * pw * fin;
  } else if (st == 8) {
    // 怡和大厦：圆窗
    vec2 cs = vec2(1.62, 1.95);
    vec2 f = (fract(uv / cs) - 0.5) * cs, k = floor(uv / cs);
    float d = length(f);
    float w = smoothstep(0.62 + px * 0.7, 0.58 - px * 0.3, d);
    vec3 win = cityRefl(R, vP) * F * 1.6 + lamps(k, seed, 0.50, footprint(tv) / cs) * (0.55 + 0.45 * smoothstep(-0.6, 0.6, f.y)) * pw;
    c = mix(vCol * amb * 1.9 * (1.0 - 0.45 * smoothstep(0.80, 0.60, d)), win, w);
  } else if (st == 10) {
    // 中环广场：金色幕墙，竖向暖灯
    c = curtain(uv, tv, N, V, vec2(1.10, 2.05), vec4(0.08, 0.16, 0.08, 0.10), 0.50, seed, 0.42, 0.16, vCol * vec3(1.3, 1.0, 0.6), amb, pw);
    float f = abs(fract(uv.x / 6.6) - 0.5) * 6.6;
    float rr = max(0.10, px * uPxScale * 0.7);
    c += vec3(1.0, 0.50, 0.17) * exp(-f * f / (rr * rr)) * 2.4 * min(1.0, 0.16 / rr) * (0.7 + 0.7 * uPulse.y) * pw;
  } else if (st == 11) {
    // 渡轮码头：连排拱窗暖光
    vec2 cs = vec2(1.6, 3.0);
    vec2 f = fract(uv / cs) - 0.5;
    float w = smoothstep(0.02, -0.02, max(abs(f.x) - 0.32, abs(f.y + 0.02) - 0.34));
    vec3 lc = vec3(1.0, 0.70, 0.36);
    if (Ht > 50.0) {
      // 邮轮：一间一间的舱房，有人熄了灯，有人还亮着
      vec3 r = h32(floor(uv / cs) + seed * 3.0);
      lc = (r.z < 0.80 ? vec3(1.0, 0.66, 0.34) : vec3(0.78, 0.89, 1.0)) * (r.x < 0.36 ? 0.06 : 0.28 + 1.0 * r.y * r.y);
    }
    c = mix(vCol * (amb * 2.4 + vec3(0.10, 0.065, 0.035)), lc * (0.55 + 0.5 * smoothstep(-0.4, 0.4, f.y)), w * sat(pw));
  } else if (st == 18) {
    // 会展门厅、渡轮码头：通高玻璃后面的暖色大厅。近看能望进去——天花灯带、隔断、人影都随视角滑动；远看是一段亮一段暗的连续灯光
    vec2 cs = vec2(1.30, 3.45), fp = footprint(tv), k = floor(uv / cs), f = uv - k * cs;
    float det = smoothstep(0.45, 0.16, fp.x / cs.x * uPxScale);
    float L = det > 0.0 ? mix(0.44, room(uv, k, f.y, cs, 0.24, tv, seed, fp), det) : 0.44;
    float bay = vnoise(vec2(uv.x * 0.13 + seed * 3.0, k.y * 5.0 + seed));
    vec3 lit = mix(vec3(1.0, 0.60, 0.29), vec3(1.0, 0.79, 0.56), h2(vec2(k.y, seed))) * L * (0.12 + 0.95 * bay * bay);
    float solid = max(max(band(uv.x, 0.09, cs.x, fp.x), band(uv.x, 0.26, cs.x * 4.0, fp.x)), max(band(uv.y, 0.46, cs.y, fp.y), 0.7 * band(uv.y - 2.5, 0.07, cs.y, fp.y)));
    c = cityRefl(R, vP) * F * 1.3 + mix(lit, vCol * (amb * 1.3 + vec3(0.026, 0.016, 0.009)), solid) * mix(0.25, 1.0, sat(pw));
  } else if (st == 9) {
    c = vCol * amb * 1.7 * (0.6 + 0.6 * fbm2(uv * 0.3 + seed)) + cityRefl(R, vP) * F * 0.9;
  } else if (st == 15) {
    // 九龙的高楼：深色玻璃上细密的冷暖窗格。隔着一公里海面，窗格取两三米一格，落在屏幕上恰好一两个像素——密，但不糊成色块。
    // 一栋楼一种性格：住宅碎而暖，写字楼整层整层的冷白，酒店一列列整齐的暖黄
    float kind = h1(seed * 1.9 + 2.0);
    vec2 cs = kind < 0.46 ? vec2(2.3, 2.9) : kind < 0.80 ? vec2(2.9, 3.3) : vec2(2.1, 3.0);
    vec2 fp = footprint(tv), k = floor(uv / cs);
    vec3 a = h32(k + seed * 13.0), b = h32(vec2(floor((k.x + floor(4.0 * h2(vec2(k.y, 7.0) + seed))) / 4.0) + 17.0, k.y) + seed * 7.0);
    float zone = 0.55 + 0.75 * vnoise(vec2(k.x * 0.11 + seed * 3.0, k.y * 0.07 + seed));
    float on = kind < 0.46 ? step(a.x, 0.36 * zone) : kind < 0.80 ? step(b.x, 0.34 * zone) * step(0.14, a.x) : step(a.x, 0.52 * zone) * step(0.24, fract((k.x + 0.5) / 4.0));
    float t = kind < 0.46 ? a.z * 0.86 : kind < 0.80 ? 0.34 + b.z * 0.66 : a.z * 0.45;
    vec3 lc = t < 0.42 ? vec3(1.0, 0.60, 0.29) : t < 0.66 ? vec3(1.0, 0.83, 0.62) : vec3(0.60, 0.80, 1.0);
    vec3 lit = lc * on * (0.30 + 1.9 * a.y * a.y);
    lit = mix(lit, vec3(0.92, 0.76, 0.58) * 0.26, smoothstep(0.9, 1.9, max(fp.x / cs.x, fp.y / cs.y)));
    float open = band(uv.x - 0.18 * cs.x, 0.64 * cs.x, cs.x, fp.x) * band(uv.y - 0.22 * cs.y, 0.56 * cs.y, cs.y, fp.y);
    c = vCol * amb * 0.55 + vec3(0.012, 0.018, 0.042) * (0.35 + 2.0 * F) + lit * open * pw * 1.15;
    // 约三成的楼有洗冠灯，只在最顶上几米，暖白或淡青
    float up = max(Ht - vP.y, 0.0), h = h1(seed * 5.3 + 1.0);
    c += (h < 0.20 ? vec3(1.0, 0.72, 0.42) : vec3(0.55, 0.78, 1.0)) * step(h, 0.32) * exp(-up / 3.4) * 0.42 * pw;
  } else if (st == 14) {
    // 环球贸易广场：深蓝灰的鳞片玻璃，整面细 LED 竖线自下而上由暗到亮，光沿着塔身缓缓往上走
    vec2 cs = vec2(2.6, 3.3), fp = footprint(tv), k = floor(uv / cs);
    vec3 a = h32(k + 5.0), b = h32(vec2(floor(k.x / 5.0) + 3.0, k.y) + 61.0);
    float on = step(b.x, 0.40) * step(0.12, a.x), y = vP.y / Ht;
    vec3 lit = (b.z < 0.45 ? vec3(1.0, 0.80, 0.58) : vec3(0.66, 0.84, 1.0)) * on * (0.25 + 1.4 * a.y * a.y);
    float open = band(uv.x - 0.4, 1.9, cs.x, fp.x) * band(uv.y - 0.8, 1.9, cs.y, fp.y);
    float shade = 0.70 + 0.30 * smoothstep(-0.2, 0.6, dot(N, normalize(vec3(0.45, 0.0, 0.9))));
    c = vCol * amb * 0.8 + vec3(0.014, 0.024, 0.050) * (0.5 + 2.4 * F) * shade + lit * open * pw * 0.75 * smoothstep(1.02, 0.90, y);
    float rib = 0.25 + 0.75 * band(uv.x, 0.9, 2.6, fp.x);
    float flow = 0.55 + 0.45 * pow(0.5 + 0.5 * sin((y * 2.2 - uPulse.w * 0.25) * 2.0 * PI), 2.0);
    c += mix(vec3(0.10, 0.34, 1.0), vec3(0.70, 0.87, 1.0), y * y) * (0.014 + 0.34 * pow(y, 2.8)) * rib * flow * shade * min(pw, 1.2);
    c += vec3(0.86, 0.94, 1.0) * smoothstep(Ht - 17.0, Ht, vP.y) * 0.40 * rib * min(pw, 1.2);
  } else if (st == 17) {
    // 射灯打亮的石墙：半岛酒店、钟楼、文化中心
    vec2 cs = vec2(2.6, 3.4), fp = footprint(tv);
    float win = band(uv.x - 0.8, 1.0, cs.x, fp.x) * band(uv.y - 0.9, 1.7, cs.y, fp.y);
    float y = vP.y / Ht;
    float stone = (0.78 + 0.40 * vnoise(uv * vec2(0.9, 2.3) + seed)) * (1.0 + 0.30 * band(uv.y, 0.35, cs.y, fp.y));
    c = vCol * stone * (vec3(1.0, 0.68, 0.40) * (0.06 + 0.42 * exp(-y * 2.8)) * pw + amb * 1.4);
    c = mix(c, vec3(1.0, 0.70, 0.40) * 0.50 * pw, 0.50 * win);
  } else if (st == 13) {
    // 穿行的双塔：墨蓝镀膜玻璃、每层铝横梁。棱线灯在玻璃上晕开，对面那座塔整个映在这边的幕墙里
    bool cy = seed > 30.0;
    vec3 cyan = vec3(0.02, 0.50, 1.0), mag = vec3(1.0, 0.025, 0.32);
    vec3 own = cy ? cyan : mag;
    const float FACE = 8.42;
    vec2 cs = vec2(FACE / 7.0, 2.0);
    c = curtain(uv, tv, N, V, cs, vec4(0.07, 0.15, 0.10, 0.20), 0.54, seed, 0.50, 0.20, vCol, amb, pw);
    vec2 q = floor(uv / cs);
    vec2 tilt = (h22(q + seed * 3.0) - 0.5) * 0.030;
    vec3 n = normalize(N + normalize(cross(vec3(0.0, 1.0, 0.0), N)) * tilt.x + vec3(0.0, tilt.y, 0.0));
    float Ft = 0.24 + 0.76 * pow(1.0 - max(dot(n, V), 0.0), 5.0);
    vec4 mr = twinMirror(vP, reflect(-V, n), cy ? mag : cyan, cy ? -0.83 : 28.83);
    vec2 fp = footprint(tv);
    float solid = max(band(uv.x, 0.09, cs.x, fp.x), band(uv.y, 0.12, cs.y, fp.y));
    c = mix(c, c * 0.55 + mr.rgb * Ft * pw, mr.a * (1.0 - 0.8 * solid));
    // 灯槽往两侧玻璃上洗出去的光，横梁和竖梃接得更亮
    float ex = abs(fract(uv.x / FACE + 0.5) - 0.5) * FACE;
    float ey = abs(fract(uv.y / 12.0 + 0.5) - 0.5) * 12.0;
    float spill = 0.34 * exp(-ex / 0.32) + 0.085 * exp(-ex / 1.5) + 0.10 * exp(-ey / 0.45);
    c += own * spill * (0.45 + 1.6 * solid) * pw * (0.75 + 0.5 * uPulse.z);
  } else {
    c = curtain(uv, tv, N, V, vec2(1.10, 2.05), vec4(0.07, 0.13, 0.08, 0.10), 0.52, seed, 0.46, 0.12, vCol, amb, pw);
  }
  if (st < 2) {
    // 一部分楼有洗楼灯，只打在楼冠：暖白、冰蓝为主，少数用霓虹色，随拍掌呼吸
    float h = h1(seed * 2.7 + 3.0);
    vec3 nc = h < 0.42 ? vec3(1.0, 0.70, 0.40) : h < 0.64 ? vec3(0.45, 0.74, 1.0) : h < 0.80 ? vec3(1.0, 0.07, 0.40) : h < 0.92 ? vec3(0.05, 0.50, 1.0) : vec3(0.40, 0.16, 1.0);
    float up = max(Ht - vP.y, 0.0);
    float on = step(0.52, h1(seed * 5.3 + 1.0));
    c += nc * exp(-up / (2.0 + Ht * 0.030)) * on * (0.22 + 0.34 * uPulse.y + 0.22 * uPulse.z) * pw * (0.35 + 0.65 * band(uv.x, 0.5, 1.1, footprint(tv).x));
  }
  if ((uSkyline.w > 0.0 || uSurge.w >= 0.0) && st != 9 && st != 17 && st != 18 && st != 11) {
    // 光波打在竖梃和隔几层一道的灯带上，玻璃里的灯只是跟着亮一下：是楼在发光，不是贴上去的色片
    vec3 wv = skyline(vHub, vP.y, Ht);
    wv.x += surge(vP);
    if (wv.x + wv.y > 0.002) {
      vec2 fp = footprint(tv);
      float floors = band(uv.y, 0.42, 6.4, fp.y), mull = band(uv.x, 0.16, 1.35, fp.x);
      c *= 1.0 + 0.70 * wv.x;
      c += waveTint(wv.z) * (wv.x * (0.060 + 1.35 * floors + 0.45 * mull) + wv.y * (0.16 + 1.0 * mull + 1.3 * floors));
    }
  }
  c = mix(c, vec3(0.030, 0.028, 0.056) * (0.55 + 0.75 * exp(-max(vP.y, 0.0) / 60.0)), 0.46 * back);
  emit(c, N, 0.5);
}`;

/** 轮廓灯此刻的亮度倍数：0 常亮 1 随底鼓 2 随拍掌 3 自下而上追光 4 同 3，只在近处和海上看才全亮 5 路灯 */
export const EDGE_LEVEL = /* glsl */ `
float edgeLevel(vec3 P, int mode, float seed) {
  float k = 0.95;
  if (mode == 1) k = 0.55 + 1.0 * uPulse.x + 0.4 * uPulse.z;
  else if (mode == 2) k = 0.55 + 1.0 * uPulse.y + 0.4 * uPulse.z;
  else if (mode == 5) k = 1.0;
  else if (mode >= 3) k = 0.42 + 1.9 * exp(-pow((P.y - uSince * 240.0) / 17.0, 2.0)) + 0.55 * uPulse.z;
  if (mode == 4) k *= max(0.16, max(smoothstep(-300.0, -345.0, uEye.z), smoothstep(125.0, 70.0, distance(uEye.xz, P.xz))));
  if (!((P.z < -500.0 && P.z > -990.0) || (P.y < 9.0 && P.z > -990.0 && P.x < 640.0 && mode != 5))) k *= power(P, seed);
  if (P.y > 9.0) {
    vec3 wv = skyline(P.x, P.y, 110.0);
    k *= 1.0 + 1.1 * (wv.x + surge(P)) + 1.3 * wv.y;
  }
  return k * 1.15;
}
`;
/** 灯管实体：只用在镜像通道，外加少数做成灯箱的方块。主画面里的灯管见 edge.ts */
export const EDGE_FRAG = /* glsl */ `
${CITY_HEAD}
${EDGE_LEVEL}
void main() {
  vec3 N = normalize(vN);
  float nv = max(dot(N, normalize(uEye - vP)), 0.0);
  emit(mix(vCol, vec3(1.0), 0.38 * nv * nv) * vDat.z * edgeLevel(vP, int(vDat.w + 0.5), vDat.y), N, 0.95);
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
  // 夜航：射灯只够得着帆脚两三幅，往上迅速沉进夜色，剩灯笼的一点余光
  vec3 up = vec3(1.0, 0.44, 0.15) * (0.70 * exp(-vUv.y * 3.2) + 0.050);
  vec3 c = vCol * up * belly * mix(0.22, 1.0, seam) * mix(0.72, 1.0, cloth) * (0.45 + 1.05 * wr) * weave * stain;
  c += vCol * cityAmb(vP, N) * 1.6;
  c += vCol * vec3(0.60, 0.30, 0.34) * (0.055 + 0.20 * uSky.z) * mix(0.4, 1.0, seam) * (0.6 + 0.8 * wr);
  emit(c, N, 0.4);
}`;
