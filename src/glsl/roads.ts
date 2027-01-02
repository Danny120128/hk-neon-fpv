/**
 * 中环的路网与车流，写在地面着色器里。整区按 0.58 倍建，车道宽 1.95 m、轿车长 2.7 m，和两旁的楼同一个比例。
 *
 * 每辆车是真的盒子：视线先和车身、车厢两个长方体求交，所以从五十米高往下看，车有顶、有侧面、
 * 车头两盏暖白大灯、车尾两盏红灯，而不是贴在地上的一团光。灯光落在湿沥青上走各向异性高光——
 * 朝镜头方向的粗糙度远大于横向，每一盏灯都拖出一道细长的竖向倒影。
 */
export interface Road {
  /** 0 = 沿 Z，1 = 沿 X */
  axis: 0 | 1;
  /** 中线坐标 */
  c: number;
  /** 单向车道数 */
  lanes: number;
  /** 车速 m/s，0 = 红灯前的车龙 */
  v: number;
  from: number;
  to: number;
}
export const LANE = 1.95;
export const ROADS: Road[] = [
  // 主干道：航线正下方，从双塔之间穿过去，直抵海滨；另一条接着旺角那条街往北
  {axis: 0, c: 13.8, lanes: 2, v: 9.5, from: -332, to: -128},
  {axis: 0, c: -9.5, lanes: 2, v: 8.0, from: -189.4, to: -128},
  // 横街：红灯，车停成一列。最宽的一条是贴着海边的干诺道
  {axis: 1, c: -130.6, lanes: 1, v: 0, from: -19, to: 42},
  {axis: 1, c: -186.9, lanes: 1, v: 0, from: -92, to: 37},
  {axis: 1, c: -222, lanes: 2, v: 0, from: -92, to: 86},
  {axis: 1, c: -276, lanes: 1, v: 0, from: -125, to: 89},
  {axis: 1, c: -309, lanes: 3, v: 0, from: -79, to: 111},
];
/** 半幅路宽：车道 + 中线 + 路边黄线 */
export const roadHalf = (r: Road): number => r.lanes * LANE + 0.58;
const N = ROADS.length;
const f = (x: number): string => x.toFixed(3);

export const ROAD_GLSL = /* glsl */ `
const int RN = ${N};
const float LW = ${f(LANE)}, MED = 0.28;
const vec4 RD[RN] = vec4[RN](${ROADS.map((r) => `vec4(${f(r.axis)}, ${f(r.c)}, ${f(r.lanes)}, ${f(r.v)})`).join(', ')});
const vec2 RS[RN] = vec2[RN](${ROADS.map((r) => `vec2(${f(r.from)}, ${f(r.to)})`).join(', ')});
float roadHalf(int i) { return RD[i].z * LW + MED + 0.30; }

/** 细线在一个像素里的覆盖率：再细也只是变淡，不会断 */
float stripe(float d, float w, float px) { return sat((w * 0.5 + px * 0.5 - abs(d)) / px) * min(1.0, w / px); }

struct Car { bool on; float s; vec3 h; vec3 r; float kind; };
/** 第 i 条路、第 lane 条车道（带符号）、第 k 格里的车。位置只由帧时刻决定 */
Car carAt(int i, float lane, float k, float dir, float cell) {
  Car c;
  vec2 id = vec2(k, lane * 7.0 + float(i) * 31.0);
  vec3 a = h32(id + 211.0), b = h32(id * vec2(1.0, 3.0) + 877.0);
  c.kind = a.y < 0.36 ? 1.0 : a.y < 0.46 ? 2.0 : a.y < 0.54 ? 3.0 : 0.0; // 1 的士 2 小巴 3 双层巴士 0 私家车
  c.h = c.kind == 3.0 ? vec3(3.05, 1.22, 0.70) : c.kind == 2.0 ? vec3(1.85, 0.74, 0.58) : vec3(1.32 + 0.12 * b.x, 0.43, 0.50);
  c.s = (k + 0.5 + (a.z - 0.5) * 0.30) * cell + dir * RD[i].w * uTime;
  c.r = b;
  c.on = a.x < (RD[i].w > 0.0 ? 0.66 : 0.82) && c.s > RS[i].x + 4.0 && c.s < RS[i].y - 4.0;
  if (!c.on) return c;
  // 横街的车都停在路口外面，把主干道让出来
  if (RD[i].w == 0.0) for (int j = 0; j < RN; j++) {
    if (RD[j].x != RD[i].x && RD[i].y > RS[j].x - 6.0 && RD[i].y < RS[j].y + 6.0 && abs(c.s - RD[j].y) < roadHalf(j) + 3.1 + c.h.x) c.on = false;
  }
  return c;
}
/** 视线与长方体求交：P 是地面点，V 指向镜头；返回离镜头最近的命中距离，n 为命中面 */
float boxHit(vec3 P, vec3 V, vec3 c, vec3 h, out vec3 n) {
  vec3 iv = 1.0 / V, a = (c - h - P) * iv, b = (c + h - P) * iv;
  vec3 hi = max(a, b), lo = min(a, b);
  float t1 = min(hi.x, min(hi.y, hi.z)), t0 = max(lo.x, max(lo.y, lo.z));
  n = step(hi, vec3(t1)) * sign(V);
  return t1 > max(t0, 0.0) ? t1 : -1.0;
}
/** 湿沥青上的一盏灯：各向异性高斯微表面，朝镜头方向粗、横向细。q 为灯相对地面点的位置 */
float streak(vec3 q, vec3 V, float px) {
  float d2 = dot(q, q) + 0.02;
  vec3 H = normalize(q / sqrt(d2) + V);
  vec2 e = normalize(V.xz + 1.0e-4), h = H.xz / max(H.y, 0.05);
  float al = dot(h, e) / 0.46, ac = dot(h, vec2(-e.y, e.x)) / (0.085 + min(px * uPxScale * 0.25, 0.2));
  return exp(-al * al - ac * ac) / (0.10 + d2 * 0.55);
}

/**
 * 地面着色。wet 返回积水程度，给城市倒影用。
 */
vec3 streets(vec3 P, vec3 V, float px, float pw, out float wet, out float road) {
  vec3 glow = vec3(0.0), car = vec3(0.0);
  float best = 0.0;
  road = 0.0;
  float gz = px / max(V.y, 0.12), g1 = gz * uPxScale;
  // 路网以外：深色花岗岩铺地，方格缝，几块绿化，草坪灯一点一点排过去
  vec2 pv = P.xz / 2.4, pc = floor(pv);
  float joint = max(stripe((fract(pv.x) - 0.5) * 2.4, 0.07, gz), stripe((fract(pv.y) - 0.5) * 2.4, 0.07, gz));
  vec2 bc = floor(P.xz / vec2(9.6, 14.4)), bq = abs(fract(P.xz / vec2(9.6, 14.4)) - 0.5) * vec2(9.6, 14.4);
  float bd = max(bq.x - 3.3, bq.y - 5.7), bed = step(0.52, h2(bc + 71.0));
  float green = bed * sat(0.5 - bd / gz);
  vec3 col = vec3(0.024, 0.022, 0.025) * (0.75 + 0.5 * h2(pc)) * (1.0 - 0.55 * joint);
  col = mix(col, vec3(0.0045, 0.0100, 0.0055) * (0.35 + 1.5 * fbm2(P.xz * 1.6)), green);
  col = mix(col, vec3(0.060, 0.055, 0.052), bed * stripe(bd, 0.22, gz) * 0.8);
  vec2 lq = (fract(P.xz / 7.2) - 0.5) * 7.2;
  float ld = dot(lq, lq);
  col += vec3(1.0, 0.66, 0.34) * (0.050 * exp(-ld * 0.9) + 0.9 * exp(-ld / (0.02 + g1 * g1 * 0.4)) * 0.02 / (0.02 + g1 * g1 * 0.4)) * step(0.35, h2(floor(P.xz / 7.2) + 9.0)) * pw;
  wet = mix(0.45, 0.10, green);
  // 路口：两条路都盖住的地方不画车道线
  int hits = 0;
  for (int i = 0; i < RN; i++) {
    bool z = RD[i].x < 0.5;
    float l = (z ? P.x : P.z) - RD[i].y, s = z ? P.z : P.x;
    if (abs(l) < roadHalf(i) && s > RS[i].x && s < RS[i].y) hits++;
  }
  float film = vnoise(P.xz * 0.33 + 7.0) * 0.6 + vnoise(P.xz * 1.1 + 3.0) * 0.4;
  for (int i = 0; i < RN; i++) {
    bool z = RD[i].x < 0.5;
    float l = (z ? P.x : P.z) - RD[i].y, s = z ? P.z : P.x;
    float hw = roadHalf(i), n = RD[i].z;
    if (abs(l) > hw + 5.0 || s < RS[i].x - 3.0 || s > RS[i].y + 3.0) continue;
    bool inR = s > RS[i].x && s < RS[i].y;
    float al = abs(l), pl = z ? px : gz, ps = z ? gz : px;
    // 路灯：两侧交错，隔 12 米一盏；光斑很软，只让路面有明暗起伏
    float ls = (fract(s / 12.0 + (l > 0.0 ? 0.0 : 0.5)) - 0.5) * 12.0;
    float lamp = 0.30 + 0.70 * exp(-(ls * ls * 0.050 + (al - hw) * (al - hw) * 0.035));
    vec3 E = vec3(1.0, 0.74, 0.50) * lamp * 0.62 * pw + vec3(0.05, 0.045, 0.07);
    if (inR && al < hw) {
      road = 1.0;
      wet = max(wet, 0.70 + 0.75 * smoothstep(0.40, 0.72, film));
      vec3 asp = vec3(0.030, 0.031, 0.035) * (0.75 + 0.5 * film);
      float paint = 0.0, yel = 0.0;
      if (hits < 2) {
        // 离最近一个路口还有多远：停止线、斑马线都按它来放
        float gap = 1.0e3;
        for (int j = 0; j < RN; j++) if (RD[j].x != RD[i].x && RD[i].y > RS[j].x && RD[i].y < RS[j].y) gap = min(gap, abs(s - RD[j].y) - roadHalf(j));
        float body = smoothstep(2.9, 3.3, gap);
        // 中线：双白线；车道分界：虚线；路边：双黄线
        paint = max(stripe(al - 0.13, 0.09, pl), 0.0) * body;
        for (float k = 1.0; k < n; k += 1.0) paint = max(paint, stripe(al - MED - k * LW, 0.10, pl) * band(s, 1.8, 4.6, ps) * body);
        yel = max(stripe(al - hw + 0.16, 0.06, pl), stripe(al - hw + 0.30, 0.06, pl)) * body;
        // 斑马线 + 停止线（香港靠左：只有驶向路口的那一半画停止线）
        float zeb = smoothstep(0.5, 0.6, gap) * smoothstep(2.3, 2.2, gap);
        paint = max(paint, zeb * band(l + 40.0, 0.36, 0.72, pl) * step(al, hw - 0.35));
        paint = max(paint, stripe(gap - 2.95, 0.22, ps) * step(0.16, al) * step(al, hw - 0.35));
      } else if (n > 1.5) {
        // 黄格路口
        vec2 q = vec2(P.x + P.z, P.x - P.z) / 1.4142;
        yel = max(stripe(fract(q.x / 1.7) * 1.7 - 0.85, 0.09, gz), stripe(fract(q.y / 1.7) * 1.7 - 0.85, 0.09, gz)) * 0.8;
      }
      float wear = 0.55 + 0.45 * vnoise(P.xz * 2.3);
      asp = mix(asp, vec3(0.50, 0.50, 0.48), sat(paint) * wear * 0.85);
      asp = mix(asp, vec3(0.55, 0.36, 0.04), sat(yel) * wear * 0.80);
      col = asp * E;
      for (float m = -1.0; m < 2.0; m += 2.0) {
        // 位置与 central.ts 的 streetLamps 一致：两侧交错，灯头伸到路面上方
        float s0 = (m > 0.0 ? 6.0 : 0.0), sn = floor((s - s0) / 12.0 + 0.5) * 12.0 + s0;
        for (float k = -1.0; k < 2.0; k += 1.0) {
          vec3 L = vec3(sn + k * 12.0 - s, 5.2, m * (hw - 0.6) - l);
          glow += vec3(1.0, 0.72, 0.44) * streak(z ? L.zyx : L, V, px) * (1.1 + 1.6 * film) * pw;
        }
      }
    } else if (inR && al < hw + 1.9 && hits == 0) {
      // 人行道：浅色铺砖、路缘石一条亮边
      vec3 pv = vec3(0.115, 0.108, 0.102) * (0.72 + 0.5 * film) * (0.86 + 0.14 * band(s, 0.5, 1.0, ps));
      col = mix(pv, vec3(0.26), stripe(al - hw - 0.08, 0.14, pl)) * E * 0.85;
      wet = 0.55;
    }
    // —— 车 ——
    float cell = RD[i].w > 0.0 ? 11.0 : 7.7;
    vec3 Vr = z ? vec3(V.z, V.y, V.x) : V, Pr = vec3(s, 0.0, l);
    for (float k = 0.5; k < n; k += 1.0) for (int side = 0; side < 2; side++) {
      float sd = side == 0 ? -1.0 : 1.0, lc = sd * (k * LW + MED);
      if (abs(l - lc) > 4.6) continue;
      float dir = z ? sd : -sd;
      float base0 = floor((s - dir * RD[i].w * uTime) / cell);
      for (int c = -1; c <= 1; c++) {
        Car q = carAt(i, sd * (k + 0.5), base0 + float(c), dir, cell);
        if (!q.on) continue;
        vec3 o = vec3(q.s, q.h.y + 0.10, lc + (q.r.z - 0.5) * 0.24);
        vec3 nn, n2;
        bool tall = q.kind > 1.5;
        float t = boxHit(Pr, Vr, tall ? o : vec3(o.x, 0.36, o.z), tall ? q.h : vec3(q.h.x, 0.26, q.h.z), nn);
        bool cab = false;
        if (!tall) {
          float t2 = boxHit(Pr, Vr, vec3(o.x - dir * 0.10, 0.72, o.z), vec3(q.h.x * 0.52, 0.17, q.h.z * 0.86), n2);
          if (t2 > t) { t = t2; nn = n2; cab = true; }
        }
        if (t > best) {
          best = t;
          vec3 X = Pr + Vr * t;
          vec3 paintC = q.kind == 1.0 ? (cab && nn.y > 0.5 ? vec3(0.42, 0.43, 0.45) : vec3(0.42, 0.018, 0.016))
            : q.kind == 2.0 ? (nn.y > 0.5 ? vec3(0.03, 0.20, 0.10) : vec3(0.44, 0.40, 0.30))
            : q.kind == 3.0 ? (nn.y > 0.5 ? vec3(0.22, 0.20, 0.17) : vec3(0.36, 0.030, 0.026))
            : q.r.x < 0.34 ? vec3(0.40) : q.r.x < 0.62 ? vec3(0.018) : q.r.x < 0.84 ? vec3(0.17, 0.18, 0.20) : vec3(0.02, 0.05, 0.14);
          float sky = nn.y > 0.5 ? 1.0 : 0.46;
          vec3 cc = paintC * (E * sky + vec3(0.03, 0.028, 0.045)) + vec3(0.020, 0.018, 0.030) * sky;
          float along = (X.x - o.x) * dir;
          if (cab && nn.y < 0.5) cc = vec3(0.010, 0.012, 0.016) + vec3(0.05, 0.045, 0.06) * (0.3 + 0.7 * q.r.y);
          if (tall && nn.y < 0.5) {
            // 巴士、小巴：亮着的车窗。每扇明暗不一，下半截有乘客挡着；窗柱只比玻璃暗一点，俯瞰时不会像一排琴键
            float y = X.y / (2.0 * q.h.y), dk = q.kind == 3.0 ? floor(y * 2.0) : 0.0, lv = q.kind == 3.0 ? fract(y * 2.0) : y;
            float xw = X.x - q.s + 20.0, fw = max(ps, px), one = sat(1.3 - fw / 0.64);
            float w = smoothstep(0.42, 0.50, lv) * smoothstep(0.92, 0.84, lv) * (abs(nn.x) > 0.5 ? 1.0 : mix(0.45, 1.0, band(xw, 0.55, 0.64, fw)));
            vec2 hv = mix(vec2(0.5), h22(vec2(floor(xw / 0.64), q.r.x * 97.0 + dk * 7.0)), one);
            float sit = mix(1.0, 0.45, step(0.42, hv.y) * smoothstep(0.74, 0.62, lv));
            cc = mix(cc, vec3(1.0, 0.82, 0.56) * (0.24 + 0.46 * hv.x) * sit * pw, w * 0.85);
          }
          if (abs(nn.x) > 0.5 && !cab) {
            // 车头、车尾各两盏灯：小于一个像素时保持总能量
            bool head = along > 0.0;
            float rr = 0.085, ry = max(rr, px * uPxScale * 0.62);
            vec2 e = vec2(abs(X.z - o.z) - q.h.z * 0.70, X.y - (tall ? 0.42 : 0.40));
            float g = exp(-dot(e, e) / (ry * ry)) * rr * rr / (ry * ry);
            cc += (head ? vec3(1.0, 0.86, 0.66) * 46.0 : vec3(1.0, 0.030, 0.012) * (RD[i].w > 0.0 ? 11.0 : 19.0)) * g * pw;
          }
          if (q.kind == 1.0 && cab && nn.y > 0.5) {
            // 的士顶灯
            vec2 e = vec2(X.x - o.x + dir * 0.10, X.z - o.z) / vec2(0.09, 0.20);
            cc += vec3(1.0, 0.93, 0.80) * 1.5 * exp(-dot(e, e)) * step(0.5, q.r.y) * pw;
          }
          car = cc;
        }
        // 灯光落到路面：车头前一片暖白、车尾后一小片红，加上湿沥青里拖长的倒影
        float ahead = (s - q.s) * dir - q.h.x;
        bool head = ahead > -q.h.x;
        float x = head ? ahead : -ahead - 2.0 * q.h.x;
        if (x > -0.4 && x < 10.0) {
          vec3 lc3 = head ? vec3(1.0, 0.84, 0.62) : vec3(1.0, 0.030, 0.014);
          float w = 0.52 + (head ? 0.15 : 0.10) * max(x, 0.0), y = (l - o.z) / w;
          float pool = exp(-y * y) * smoothstep(-0.2, 0.7, x) * exp(-max(x, 0.0) / (head ? 2.9 : 0.9)) * (head ? 0.115 : 0.085);
          float st = 0.0;
          for (float m = -1.0; m < 2.0; m += 2.0) {
            vec3 L = vec3(q.s + (head ? dir : -dir) * q.h.x - s, 0.40, o.z + m * q.h.z * 0.70 - l);
            st += streak(z ? L.zyx : L, V, px);
          }
          glow += lc3 * (pool + st * (head ? 0.62 : 0.36) * smoothstep(-0.3, 0.1, x) * road * (0.45 + 0.75 * film)) * pw * (RD[i].w > 0.0 || head ? 1.0 : 1.5);
        }
      }
    }
  }
  if (best > 0.0) { wet = 0.12; return car; }
  return col + glow;
}
`;
