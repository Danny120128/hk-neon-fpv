import {COMMON, VOLUME, WAVE} from './common';
import {EDGE_FRAG, SAIL_FRAG, TOWER_FRAG} from './tower';

export const SOLID_VERT = /* glsl */ `
precision highp float;
precision highp int;
in vec3 position;
in vec3 normal;
in vec2 uv;
in vec4 aDat;
in vec4 aCol;
uniform mat4 modelMatrix;
uniform mat4 uVP;
uniform vec3 uEye;
uniform float uPix;
uniform float uPxScale;
out vec3 vP;
out vec3 vN;
out vec2 vUv;
out vec3 vCol;
out vec3 vLp;
flat out vec4 vDat;
flat out float vHub;
out float vThin;
void main() {
  vec4 w = modelMatrix * vec4(position, 1.0);
  vec3 N = mat3(modelMatrix) * normal;
  int id = int(aDat.x + 0.5);
  vThin = 1.0;
  if (id == 10 || id == 17) {
    // 细线：屏幕上至少约 1 像素宽，超出部分按比例降低不透明度
    float r = aDat.w;
    float rr = max(r, uPix * uPxScale * distance(w.xyz, uEye) * 0.6);
    w.xyz += N * rr;
    vThin = r / rr;
  } else if (id == 31) {
    // 远处的轮廓灯保持约一像素宽（按 1080p 折算），天际线的灯线才不会断续。aCol.a 是灯管半径
    w.xyz += N * max(uPix * uPxScale * distance(w.xyz, uEye) * 0.42 - aCol.a, 0.0);
  }
  vP = w.xyz;
  vLp = position;
  vN = N;
  vUv = uv;
  vDat = aDat;
  vHub = aCol.a;
  vec3 c = aCol.rgb;
  vCol = c * c * (c * 0.305306 + 0.682171) + c * 0.012523;
  gl_Position = uVP * w;
}`;

const HEAD = /* glsl */ `
${COMMON}
${VOLUME}
${WAVE}
in vec3 vP;
in vec3 vN;
in vec2 vUv;
in vec3 vCol;
in vec3 vLp;
flat in vec4 vDat;
flat in float vHub; // 所属楼栋的中轴 x
in float vThin;
layout(location = 0) out vec4 oC;
layout(location = 1) out vec4 oG;
uniform float uMirror;
uniform float uKick;
/** 表面的湿滑/金属程度，存进几何缓冲第 4 分量的负半轴：颜料核飞过时，合成通道据此给高光和勾边 */
float gGloss = 0.12;

/** 素描世界的光：冷月光从巷尾斜上方来，只用来决定铅笔的疏密 */
float sketchLight(vec3 N) {
  return 0.46 + 0.36 * dot(N, normalize(vec3(-0.55, 0.62, 0.38))) + 0.16 * abs(N.y);
}
/** 统一出口。mirror 通道把圈外物体写成灰阶，保证水面倒影也跟着"上色" */
void emit(vec3 col, vec3 N, float tone) {
  float dist = distance(vP, uEye);
  if (uMirror > 0.5) {
    if (vP.y < 0.0) discard;
    float m = waveCoarse(vP);
    oC = vec4(mix(vec3(tone * 0.8), col, smoothstep(-0.6, 0.6, m)), dist);
    oG = vec4(0.0);
    return;
  }
  oC = vec4(col, tone);
  oG = vec4(octEnc(N), dist, -gGloss);
}
vec3 shade(vec3 P, vec3 N, vec3 V, vec3 alb, float rough, float f0, float wet) {
  vec3 E, L, Lc;
  lightAt(P, N, E, L, Lc);
  E += uAmb * (0.55 + 0.45 * N.y);
  vec3 H = normalize(L + V);
  float nh = max(dot(N, H), 0.0);
  float e = 2.0 / max(rough * rough * rough * rough, 0.002);
  float spec = pow(nh, min(e, 260.0)) * (min(e, 260.0) + 2.0) * 0.125;
  float F = f0 + (1.0 - f0) * pow(1.0 - max(dot(N, V), 0.0), 5.0);
  vec3 c = alb * E / PI * 2.0 + Lc * spec * F * 0.32 * max(dot(N, L), 0.0);
  if (wet > 0.0) c += envSpec(P, reflect(-V, N), rough) * F * wet;
  return c;
}
/** 立面切线空间视线：x 沿墙、y 向上、z 射入墙内 */
vec3 tangentView(vec3 N, vec3 V) {
  vec3 T = normalize(cross(vec3(0.0, 1.0, 0.0), N));
  return vec3(-dot(V, T), -V.y, dot(V, N));
}
/** 从开口平面射入一个长方体房间，返回命中点（房间坐标）与命中面：0 侧墙 1 天地 2 后墙 */
vec3 roomHit(vec2 q, vec3 d, vec3 half3, out int face) {
  vec3 rd = d + sign(d) * 1e-4;
  float tx = (sign(rd.x) * half3.x - q.x) / rd.x;
  float ty = (sign(rd.y) * half3.y - q.y) / rd.y;
  float tz = 2.0 * half3.z / max(rd.z, 1e-3);
  float t = min(tx, min(ty, tz));
  face = t == tz ? 2 : (t == tx ? 0 : 1);
  return vec3(q, 0.0) + rd * t;
}
`;

// ───────────────────────── 0：结构类 ─────────────────────────
const STRUCT = /* glsl */ `
void main() {
  int id = int(vDat.x + 0.5);
  vec3 N = normalize(vN);
  vec3 V = normalize(uEye - vP);
  float seed = vDat.y;
  vec3 alb = vCol;
  float rough = 0.62, f0 = 0.04, wet = 0.5;
  float dist = distance(vP, uEye);
  float tone;
  // 雨水从上往下的污渍走向，墙与混凝土共用
  vec2 w = abs(N.y) > 0.6 ? vP.xz : vec2(dot(vP, normalize(cross(vec3(0.0, 1.0, 0.0), N))), vP.y);
  float n = fbm2(w * 0.55 + seed * 3.7);

  if (id == 1) {
    float streak = vnoise(vec2(w.x * 5.5 + seed, w.y * 0.23)) * 0.65 + vnoise(vec2(w.x * 17.0, w.y * 0.6 + seed)) * 0.35;
    float drip = smoothstep(0.5, 0.86, streak);
    alb *= 0.5 + 0.75 * n;
    alb *= 1.0 - 0.6 * drip;
    alb *= mix(0.42, 1.0, smoothstep(0.0, 1.7, vUv.y));
    float fine = texture(uNoise, w * 0.11).b;
    alb *= 0.86 + 0.28 * fine;
    if (vDat.z > 0.5 && vDat.z < 2.5) {
      // 马赛克 / 条形纸皮石外墙
      vec2 cell = vDat.z < 1.5 ? vec2(0.1, 0.1) : vec2(0.24, 0.075);
      vec2 g = abs(fract(vUv / cell) - 0.5);
      float fw = dist * 0.0016 / cell.y;
      float fade = 1.0 - smoothstep(0.12, 0.5, fw);
      float line = smoothstep(0.42 - fw, 0.47, max(g.x, g.y)) * fade;
      vec2 id2 = floor(vUv / cell);
      alb *= 1.0 - 0.5 * line;
      alb *= 1.0 + (h2(id2 + seed) - 0.5) * 0.4 * fade;
      rough = 0.42;
    } else {
      // 批荡剥落，露出更暗的底灰
      float peel = smoothstep(0.62, 0.66, fbm2(w * 0.9 + seed * 9.1));
      alb = mix(alb, vec3(0.11, 0.1, 0.095), peel * 0.65);
    }
    if (vDat.z > 2.5) {
      // 远处填充楼：直接画一层亮窗
      vec2 g = vUv / vec2(2.6, 3.0);
      vec2 c = fract(g) - 0.5;
      float in1 = step(abs(c.x), 0.3) * step(abs(c.y), 0.26) * step(abs(N.y), 0.5);
      vec3 r = h32(floor(g) + seed * 13.0);
      float on = step(0.55, r.x) * in1;
      vec3 lc = mix(vec3(1.0, 0.62, 0.28), vec3(0.75, 0.95, 1.0), step(0.55, r.y));
      vec3 cc = shade(vP, N, V, alb * mix(1.0, 0.25, in1), 0.5, 0.04, 0.2) + lc * on * (0.35 + 0.8 * r.z);
      emit(cc, N, mix(0.72, 0.3, in1));
      return;
    }
    rough = mix(rough, 0.3, drip);
    wet = 0.55 + 0.6 * drip;
    gGloss = 0.10 + 0.35 * drip;
    tone = 0.80 - 0.34 * drip - 0.22 * (1.0 - n) - 0.12 * (1.0 - smoothstep(0.0, 1.2, vUv.y));
  } else if (id == 4) {
    // 金属管/支架：锈斑 + 湿亮条
    float rust = smoothstep(0.46, 0.72, fbm2(w * 3.1 + seed));
    alb = mix(alb * 0.8, vec3(0.13, 0.05, 0.022), rust * 0.75);
    rough = mix(0.34, 0.7, rust);
    f0 = mix(0.3, 0.05, rust);
    wet = 1.0;
    gGloss = 1.0 - 0.65 * rust;
    tone = 0.58 - 0.2 * rust;
  } else if (id == 9) {
    if (vDat.z < 0.5) {
      float node = smoothstep(0.035, 0.0, abs(fract(vUv.y / 0.42 + seed) - 0.5) * 0.42);
      alb *= (0.7 + 0.5 * vnoise(vec2(vUv.x * 60.0, vUv.y * 2.0 + seed))) * (1.0 - 0.6 * node);
    } else {
      alb *= 0.55 + 0.7 * vnoise(vec2(w.x * 3.0, w.y * 40.0) + seed);
    }
    rough = 0.4;
    tone = 0.7;
  } else if (id == 19) {
    rough = 0.7;
    wet = 0.5;
    tone = 0.16;
  } else if (id == 15) {
    // 发泡胶箱 / 胶筐 / 蔬果
    if (vDat.z > 1.5 && N.y > 0.5) {
      vec2 g = vUv * 13.0;
      vec2 c = floor(g);
      vec2 o = h22(c + seed) * 0.5 + 0.25;
      float r = length(fract(g) - o);
      vec3 k = h32(c + seed * 7.0);
      vec3 fruit = k.x < 0.3 ? vec3(0.8, 0.12, 0.03) : k.x < 0.55 ? vec3(0.95, 0.42, 0.04) : k.x < 0.8 ? vec3(0.22, 0.5, 0.05) : vec3(0.85, 0.7, 0.2);
      alb = fruit * (1.0 - 0.7 * smoothstep(0.2, 0.62, r));
      N = normalize(N + vec3(fract(g) - o, 0.0).xzy * 1.2);
      rough = 0.3;
    } else {
      float rib = smoothstep(0.38, 0.48, abs(fract(vUv.x * 7.0) - 0.5)) * 0.35 + smoothstep(0.4, 0.5, abs(fract(vUv.y * 5.0) - 0.5)) * 0.25;
      alb *= (1.0 - rib) * (0.65 + 0.5 * n);
      rough = 0.45;
    }
    tone = 0.35 + 0.5 * lum(alb);
  } else if (id == 21) {
    tone = 0.5;
  } else {
    alb *= 0.5 + 0.8 * n;
    float up = smoothstep(0.5, 0.95, N.y);
    rough = mix(0.6, 0.22, up);
    wet = 0.6 + 0.8 * up;
    tone = 0.45 + 0.4 * lum(vCol) + 0.1 * n;
  }
  vec3 c = shade(vP, N, V, alb * 0.82, rough, f0, wet);
  emit(c, N, sat(tone * (0.45 + 0.75 * sketchLight(N))));
}`;

// ───────────────────────── 1：住宅窗 ─────────────────────────
const WINDOW = /* glsl */ `
void main() {
  vec3 N = normalize(vN);
  vec3 V = normalize(uEye - vP);
  float seed = vDat.y, lit = vDat.z, asp = vDat.w;
  vec2 u = vUv;
  vec2 sz = vec2(1.3 * asp, 1.3);
  vec2 p = (u - 0.5) * sz;
  // 铝窗框：外框 + 中梃 + 上亮子
  float fr = max(abs(p.x) - sz.x * 0.5 + 0.07, abs(p.y) - sz.y * 0.5 + 0.07);
  fr = max(fr, 0.032 - abs(p.x));
  fr = max(fr, 0.026 - abs(p.y - sz.y * 0.22));
  float dist = distance(vP, uEye);
  float aa = max(dist * 0.0011, 0.004);
  float frame = smoothstep(-aa, aa, fr);
  vec3 R = reflect(-V, N);
  float F = 0.05 + 0.95 * pow(1.0 - max(dot(N, V), 0.0), 5.0);
  vec3 refl = envSpec(vP, R, 0.12) * (F + 0.05);
  vec3 col;
  float tone;
  if (lit > 0.01) {
    int face;
    vec3 d = tangentView(N, V);
    vec3 h = vec3(1.7, 1.35, 1.5);
    vec3 q = roomHit(p, d, h, face);
    vec3 lampP = vec3((h1(seed) - 0.5) * 1.6, 1.2, 1.5);
    vec3 dl = q - lampP;
    float fall = 1.0 / (0.55 + dot(dl, dl) * 0.42);
    vec3 wall = mix(vec3(0.85, 0.8, 0.7), vec3(0.55, 0.72, 0.66), step(0.6, h1(seed + 2.0)));
    float occ = 1.0;
    if (face == 2) {
      // 后墙家具剪影
      vec2 g = q.xy;
      float cab = step(abs(g.x - (h1(seed + 4.0) - 0.5) * 2.0), 0.55) * step(g.y, -0.1 + h1(seed + 5.0) * 0.9);
      occ = 1.0 - 0.7 * cab;
    }
    vec3 room = vCol * wall * fall * occ * 1.5;
    // 吸顶灯本体
    if (face == 1 && q.y > 0.0) room += vCol * 4.5 * smoothstep(0.34, 0.26, length((q - lampP).xz * vec2(0.6, 1.0)));
    // 窗帘：半透明、有褶
    float side = h1(seed + 7.0);
    float cw = mix(0.12, 0.92, h1(seed + 8.0));
    float cx = side < 0.5 ? u.x : 1.0 - u.x;
    float fold = 0.72 + 0.28 * sin(cx * 58.0 + sin(u.y * 3.0) * 1.5);
    vec3 cur = mix(vec3(0.9, 0.55, 0.35), vec3(0.5, 0.75, 0.8), h1(seed + 9.0)) * vCol * fold * 0.62;
    room = mix(room, cur, smoothstep(cw + 0.015, cw - 0.015, cx) * step(0.28, h1(seed + 10.0)));
    col = room * lit * 0.95 + refl * 0.5;
    tone = 0.72;
  } else {
    col = vec3(0.004, 0.006, 0.008) + refl * 1.2;
    tone = 0.2 + 0.25 * smoothstep(0.35, 0.6, fract((u.x + u.y * 0.7) * 1.3 + h1(seed)));
  }
  vec3 fc = shade(vP, N, V, mix(vCol, vec3(0.2), step(0.01, lit)) * 0.6, 0.4, 0.06, 0.5);
  col = mix(col, fc, frame);
  tone = mix(tone, 0.62, frame);
  emit(col, N, tone);
}`;

// ───────────────────────── 2：店铺与车厢内景 ─────────────────────────
const INTERIOR = /* glsl */ `
/** 货品的包装色：旧港铺那种红/金/米白/墨绿/藏青，刻意压住饱和度 */
vec3 pack(float k) {
  return k < 0.26 ? vec3(0.62, 0.56, 0.45) : k < 0.44 ? vec3(0.42, 0.045, 0.03) : k < 0.58 ? vec3(0.52, 0.30, 0.06)
       : k < 0.70 ? vec3(0.055, 0.17, 0.10) : k < 0.80 ? vec3(0.04, 0.08, 0.22) : k < 0.92 ? vec3(0.70, 0.70, 0.66) : vec3(0.05, 0.26, 0.30);
}
/** 货架：同款货品成排，层板遮出阴影，前沿有价签和灯带。s 单位米 */
vec3 shelf(vec2 s, float sd, float jar) {
  float rh = jar > 0.5 ? 0.44 : 0.36;
  float row = floor(s.y / rh), fy = fract(s.y / rh);
  float rw = 0.42 + 0.5 * h1(row * 3.1 + sd);
  float run = floor(s.x / rw + h1(row * 7.7 + sd) * 5.0);
  vec3 k = h32(vec2(run, row) + sd * 17.0);
  float iw = jar > 0.5 ? 0.19 : mix(0.05, 0.13, k.x);
  float fx = fract(s.x / iw), item = floor(s.x / iw);
  float ih = (jar > 0.5 ? 0.78 : mix(0.42, 0.84, k.y)) * (0.93 + 0.07 * h2(vec2(item, row + sd)));
  float on = step(0.05, fx) * step(fx, 0.95) * step(fy, ih);
  vec3 c = pack(k.z);
  float v = fy / ih;
  if (jar > 0.5) {
    // 玻璃罐：陈皮、瑶柱、花胶一类的琥珀色内容 + 红盖
    c = mix(vec3(0.42, 0.20, 0.06), vec3(0.62, 0.47, 0.26), k.x) * (0.55 + 0.6 * vnoise(s * 60.0));
    c = mix(c, vec3(0.45, 0.03, 0.02), step(0.84, v));
    c += 0.25 * smoothstep(0.08, 0.0, abs(fx - 0.24)) * step(v, 0.8);
    on *= smoothstep(0.0, 0.03, 0.47 - abs(fx - 0.5));
  } else {
    float lab = step(0.22, v) * step(v, 0.62) * step(0.14, fx) * step(fx, 0.86);
    c = mix(c, h1(run + row * 3.0) < 0.5 ? vec3(0.72, 0.68, 0.58) : c * 0.25, lab * 0.8);
  }
  c *= 0.5 + 0.5 * sin(fx * PI);
  c = mix(vec3(0.045, 0.038, 0.03), c, on);
  c *= mix(0.22, 1.0, smoothstep(1.02, 0.5, fy));
  float board = step(0.945, fy);
  c = mix(c, mix(vec3(0.33), vec3(0.75, 0.62, 0.12), step(0.72, h2(vec2(floor(s.x / 0.16), row)))), board);
  return c;
}
void main() {
  int id = int(vDat.x + 0.5);
  vec3 N = normalize(vN);
  vec3 V = normalize(uEye - vP);
  float seed = vDat.y;
  vec3 R = reflect(-V, N);
  float F = 0.045 + 0.95 * pow(1.0 - max(dot(N, V), 0.0), 5.0);
  vec3 refl = envSpec(vP, R, 0.1) * F;
  vec3 col;
  float tone;
  int face;
  if (id == 6) {
    float asp = mod(vDat.w, 100.0);
    float kind = floor(vDat.w / 100.0);
    float H = 2.8;
    vec2 p = vec2((vUv.x - 0.5) * asp, vUv.y - 0.5) * H;
    vec3 h = vec3(asp * H * 0.5, H * 0.5, 2.1);
    vec3 d = tangentView(N, V);
    vec3 q = roomHit(p, d, h, face);
    float zf = q.z / (2.0 * h.z);
    vec3 warm = vCol;
    vec3 c;
    // 两排日光灯盘的照度：离灯越近越亮，往里收暗
    vec2 lp = vec2(abs(abs(q.x) - h.x * 0.42), h.y - q.y);
    float il = 0.34 + 0.85 / (0.55 + dot(lp, lp) * 0.75);
    il *= mix(1.0, 0.62, zf);
    if (face == 1) {
      if (q.y > 0.0) {
        float strip = smoothstep(0.10, 0.07, abs(abs(q.x) - h.x * 0.42)) * smoothstep(0.02, 0.06, abs(fract(q.z * 0.62) - 0.5));
        vec2 t = abs(fract(q.xz / 0.6) - 0.5);
        c = vec3(0.26) * (1.0 - 0.4 * smoothstep(0.46, 0.49, max(t.x, t.y))) + 7.0 * strip;
        il = 1.0;
      } else {
        vec2 t = floor(q.xz / 0.3);
        c = mix(vec3(0.10, 0.095, 0.085), vec3(0.34, 0.32, 0.28), mod(t.x + t.y, 2.0)) * 0.8;
        c += envSpec(vP, vec3(R.x, abs(R.y), R.z), 0.4) * 0.05;
      }
    } else {
      vec2 s = face == 2 ? vec2(q.x + 7.0, q.y + h.y) : vec2(q.z + 23.0, q.y + h.y);
      if (kind > 2.5) {
        // 茶餐厅 / 烧腊：白瓷砖墙、手写餐牌、卡座靠背
        vec2 tt = abs(fract(s / vec2(0.15, 0.10)) - 0.5);
        c = mix(vec3(0.40, 0.47, 0.42), vec3(0.16), smoothstep(0.42, 0.48, max(tt.x, tt.y)));
        c = mix(c, vec3(0.05, 0.20, 0.13), step(s.y, 1.05));
        vec2 m = vec2(s.x / 0.30, (s.y - 1.42) / 0.92);
        vec2 mf = vec2(fract(m.x), m.y);
        float card = step(0.10, mf.x) * step(mf.x, 0.90) * step(0.0, mf.y) * step(mf.y, 1.0);
        float ink = step(0.45, h2(vec2(floor(m.x) * 9.0 + floor(mf.x * 5.0), floor(mf.y * 13.0)) + seed * 7.0)) * step(0.22, mf.x) * step(mf.x, 0.78) * step(0.06, mf.y) * step(mf.y, 0.94);
        vec3 paper = h1(floor(m.x) + seed) < 0.55 ? vec3(0.62, 0.05, 0.035) : vec3(0.72, 0.66, 0.50);
        vec3 inkC = paper.g < 0.2 ? vec3(0.78, 0.60, 0.18) : vec3(0.45, 0.03, 0.02);
        c = mix(c, mix(paper, inkC, ink), card);
        float seat = step(s.y, 1.02) * step(0.06, fract(s.x / 1.25));
        c = mix(c, vec3(0.20, 0.03, 0.02) * (0.6 + 0.5 * sin(fract(s.x / 1.25) * PI)), seat);
      } else c = shelf(s, seed, step(1.5, kind));
    }
    c *= warm * il * 1.35;
    // 近景：玻璃柜台、店主与客人（按各自深度做视差）
    vec2 cs = p + d.xy / max(d.z, 0.16) * 0.55;
    float ch = -h.y + 0.96;
    float inX = step(abs(cs.x + (h1(seed + 6.0) - 0.5) * h.x * 0.7), h.x * 0.46);
    if (cs.y < ch && inX > 0.5) {
      vec3 g = shelf(vec2(cs.x + 3.0, (cs.y + h.y) * 1.25), seed + 5.0, step(1.5, kind)) * warm * 0.55;
      g = mix(g, vec3(0.5) * warm, smoothstep(0.035, 0.015, ch - cs.y));
      c = g;
    }
    if (kind > 3.5) {
      // 玻璃橱窗里挂着的烧味 + 保温灯
      vec2 w = p + d.xy / max(d.z, 0.16) * 0.22;
      float gx = fract(w.x / 0.27) - 0.5, gi = floor(w.x / 0.27);
      float top = h.y - 0.72;
      float len = 0.52 + 0.2 * h1(gi + seed);
      float dk = length(vec2(gx * 0.27, max(abs(w.y - (top - len * 0.5)) - len * 0.30, 0.0))) - 0.075 * (0.8 + 0.3 * vnoise(vec2(w.y * 14.0, gi)));
      vec3 roast = mix(vec3(0.34, 0.075, 0.012), vec3(0.55, 0.20, 0.04), smoothstep(-0.05, 0.05, gx)) * (0.7 + 0.8 * vnoise(w * 34.0));
      c = mix(c, roast * 2.1, smoothstep(0.012, -0.012, dk) * step(abs(w.x), h.x));
      c += vec3(1.0, 0.36, 0.08) * 0.65 * exp(-pow((w.y - top - 0.1) / 0.28, 2.0));
    }
    for (int i = 0; i < 2; i++) {
      float hh = h1(seed + 1.0 + float(i) * 3.0);
      if (h1(seed + 3.0 + float(i) * 5.0) < 0.42) continue;
      vec2 b = p + d.xy / max(d.z, 0.16) * (0.9 + float(i) * 1.2) - vec2((hh - 0.5) * h.x * 1.5, -h.y + 1.52 + 0.1 * hh);
      float body = min(length(b) - 0.105, length(max(abs(b + vec2(0.0, 0.62)) - vec2(0.12, 0.34), 0.0)) - 0.10);
      vec3 cloth = mix(vec3(0.05, 0.05, 0.06), vec3(0.45, 0.44, 0.40), step(0.5, hh)) * warm;
      cloth *= b.y > -0.14 ? 0.35 : 0.5;
      c = mix(c, cloth, smoothstep(0.012, -0.012, body));
    }
    // 贴在玻璃上的告示
    vec2 nt = vec2((vUv.x - 0.12 - 0.62 * h1(seed + 11.0)) * asp / 0.15, (vUv.y - 0.40) / 0.20);
    if (abs(nt.x) < 0.5 && abs(nt.y) < 0.5 && h1(seed + 12.0) < 0.6) {
      float ln = step(0.45, h2(floor(vec2(nt.x * 5.0, nt.y * 9.0)) + seed * 3.0)) * step(max(abs(nt.x), abs(nt.y)), 0.42);
      c = mix(vec3(0.50, 0.44, 0.30), vec3(0.42, 0.02, 0.02), ln) * warm * 0.75;
    }
    col = c * vDat.z + refl;
    col *= mix(0.55, 1.0, smoothstep(0.0, 0.10, vUv.y));
    tone = sat(0.10 + 0.95 * pow(sat(lum(c) * 1.15), 0.5));
  } else {
    // 巴士车窗：座椅靠背、黄色扶手、日光灯带
    float deck = vDat.w;
    vec2 p = vUv;
    float pane = 1.42;
    float fx = fract(p.x / pane);
    float H = 0.92;
    float fr = smoothstep(0.035, 0.02, min(fx, 1.0 - fx) * pane) + smoothstep(0.05, 0.035, min(p.y, H - p.y));
    vec3 d = tangentView(N, V);
    vec3 h = vec3(40.0, 0.98, 1.2);
    vec2 q0 = vec2(p.x - 20.0, p.y - 0.28);
    vec3 q = roomHit(q0, d, h, face);
    vec3 c = vCol * 0.62;
    if (face == 1 && q.y > 0.0) c = vCol * (0.7 + 5.0 * smoothstep(0.09, 0.05, abs(abs(q.z - 1.2) - 0.55)));
    else if (face == 2) {
      float wx = fract(q.x / pane);
      c = mix(vCol * 0.5, vec3(0.015, 0.02, 0.03), step(0.05, wx) * step(wx, 0.95) * step(-0.45, q.y) * step(q.y, 0.5));
    } else if (face == 1) c = vec3(0.05, 0.05, 0.06);
    // 两排座椅（按深度分层，做出视差）
    for (int i = 0; i < 2; i++) {
      float z = i == 0 ? 0.42 : 1.7;
      vec2 s = q0 + d.xy / max(d.z, 0.12) * z;
      float t = z / max(d.z, 0.12);
      if (t < length(vec3(q.xy - q0, q.z)) + 0.05) {
        float sx = fract(s.x / 0.82) * 0.82;
        float ed = min(sx - 0.16, 0.62 - sx);
        float seat = step(0.0, ed) * step(s.y, -0.05 - 0.10 * pow(smoothstep(0.12, 0.0, ed), 2.0));
        vec3 sc = mix(vec3(0.030, 0.048, 0.115), vec3(0.075, 0.115, 0.24), smoothstep(-0.55, -0.04, s.y));
        sc *= 0.55 + 0.45 * smoothstep(0.0, 0.07, ed) + 0.35 * smoothstep(0.03, 0.0, abs(s.y + 0.13)) ;
        float rider = step(0.45, h1(floor(s.x / 0.82) * 3.1 + seed * 7.0 + float(i) * 13.0));
        float hd = smoothstep(0.012, -0.012, length(vec2(sx - 0.39, s.y - 0.16)) - 0.105);
        c = mix(c, sc * (i == 0 ? 0.75 : 0.45), seat);
        c = mix(c, vec3(0.03, 0.025, 0.025), hd * rider);
        float pole = smoothstep(0.022, 0.012, abs(sx - 0.05)) * float(1 - i);
        c = mix(c, vec3(1.0, 0.62, 0.05) * 0.8, pole);
      }
    }
    if (deck > 1.5) { c *= 0.6; }
    col = mix(c * vDat.z, vec3(0.006), sat(fr)) + refl;
    tone = mix(0.66, 0.2, sat(fr));
  }
  emit(col, N, tone);
}`;

// ───────────────────────── 3：冷气机 / 卷闸 / 海报 / 布 ─────────────────────────
const SURFACE = /* glsl */ `
void main() {
  int id = int(vDat.x + 0.5);
  vec3 N = normalize(vN);
  vec3 V = normalize(uEye - vP);
  float seed = vDat.y;
  vec3 alb = vCol;
  float rough = 0.5, wet = 0.6, tone = 0.6;
  vec3 back = vec3(0.0);
  if (id == 3) {
    vec2 p = (vUv - 0.5) * vec2(vDat.w, 1.0);
    float grime = fbm2(vUv * 4.0 + seed);
    alb *= 0.45 + 0.7 * grime;
    float slat = smoothstep(0.15, 0.42, abs(fract(vUv.y * 13.0) - 0.5));
    if (vDat.z > 0.5) {
      float r = length(p - vec2(-0.18, 0.0));
      float fan = smoothstep(0.42, 0.4, r);
      float ring = smoothstep(0.1, 0.45, abs(fract(r * 17.0) - 0.5));
      float a = atan(p.y, p.x + 0.18);
      float blade = 0.5 + 0.5 * sin(a * 5.0 + r * 7.0);
      alb = mix(alb * (0.75 + 0.25 * slat), alb * mix(0.12, 0.42, ring) * (0.6 + 0.4 * blade), fan);
      tone = mix(0.7, 0.28 + 0.4 * ring, fan);
    } else {
      float inr = step(abs(p.x), 0.5 * vDat.w - 0.08) * step(abs(p.y), 0.38);
      alb = mix(alb, alb * mix(0.22, 0.9, slat), inr);
      tone = mix(0.72, 0.35 + 0.4 * slat, inr);
    }
  } else if (id == 5) {
    float g = fbm2(vUv * 1.7 + seed);
    alb *= 0.45 + 0.8 * g;
    if (vDat.z > 0.5 && vDat.z < 1.5) {
      float k = vUv.y / 0.085;
      float dist = distance(vP, uEye);
      float fade = 1.0 - smoothstep(12.0, 34.0, dist);
      N = normalize(N + vec3(0.0, cos(k * 6.2832) * 0.65 * fade, 0.0));
      alb *= 0.8 + 0.2 * sin(k * 6.2832);
      // 喷漆编号/涂鸦团块
      float tag = smoothstep(0.62, 0.65, fbm2(vUv * vec2(1.6, 2.2) + seed * 5.0)) * step(0.5, h1(seed));
      alb = mix(alb, h32(vec2(seed * 31.0, 2.0)) * 0.5, tag * 0.7);
      tone = 0.6 + 0.2 * sin(k * 6.2832) * fade - 0.25 * tag;
      gGloss = 0.85;
    } else if (vDat.z > 1.5) {
      float k = vUv.x / 0.12;
      vec3 T = abs(N.y) > 0.9 ? vec3(1.0, 0.0, 0.0) : normalize(cross(vec3(0.0, 1.0, 0.0), N)); // 风管顶、底面不能拿竖直方向叉乘
      N = normalize(N + T * cos(k * 6.2832) * 0.5);
      float rust = smoothstep(0.52, 0.78, fbm2(vUv * vec2(3.0, 0.7) + seed));
      alb = mix(alb, vec3(0.16, 0.06, 0.025), rust);
      tone = 0.62 + 0.14 * sin(k * 6.2832) - 0.25 * rust;
      gGloss = 0.9 - 0.6 * rust;
    } else {
      tone = 0.5;
    }
    rough = 0.42;
  } else if (id == 20) {
    if (vDat.z > 1.5) {
      // 巴士车身广告：大色块 + 斜切高光
      float k = fract(vUv.x * 0.16 + seed * 0.13);
      vec3 a = h32(vec2(seed, 1.0)), b = h32(vec2(seed, 7.0));
      vec3 base = mix(vCol, a * vec3(1.0, 0.5, 0.7), step(0.5, k + vUv.y * 0.4));
      base = mix(base, b, step(0.84, k));
      float letters = step(0.35, h2(floor(vUv * vec2(4.2, 1.0) + seed))) * step(0.16, vUv.y) * step(vUv.y, 0.36) * step(k, 0.45);
      alb = mix(base, vec3(0.92), letters);
      tone = 0.5 + 0.3 * lum(alb);
      back = alb * (fluence(vP + N * 1.4) * 0.7 + 0.11);
    } else {
      vec2 g = floor(vUv * vec2(6.0, 9.0));
      float blk = step(0.5, h2(g + seed));
      alb = mix(vCol, h32(vec2(seed, 3.0)) * 0.8, step(vUv.y, 0.35 + 0.3 * h1(seed)));
      alb = mix(alb, vec3(0.05), blk * step(0.55, vUv.y) * 0.8);
      alb *= 0.7 + 0.4 * vnoise(vUv * 9.0 + seed);
      tone = 0.75 - 0.5 * blk;
    }
    rough = 0.35;
  } else {
    // 布料：褶皱法线 + 透光
    float k = vUv.x * (vDat.z > 0.5 ? 9.0 : 26.0) + sin(vUv.y * 5.0 + seed) * 0.7;
    vec3 T = normalize(cross(vec3(0.0, 1.0, 0.0), N) + vec3(1e-4));
    N = normalize(N + T * cos(k) * 0.38);
    if (vDat.z > 1.5 && vDat.z < 2.5) {
      float s = fract(vUv.x / 0.3);
      alb = s < 0.34 ? vec3(0.6, 0.04, 0.04) : s < 0.67 ? vec3(0.7) : vec3(0.05, 0.12, 0.42);
    }
    alb *= 0.65 + 0.5 * vnoise(vUv * 6.0 + seed);
    vec3 E, L, Lc;
    lightAt(vP - N * 0.6, -N, E, L, Lc);
    back = alb * E * 0.3;
    rough = vDat.z > 2.5 ? 0.3 : 0.55;
    gGloss = vDat.z > 2.5 ? 0.7 : 0.45;
    tone = 0.3 + 0.55 * lum(alb) + 0.12 * cos(k);
  }
  vec3 c = shade(vP, N, V, alb * 0.85, rough, 0.04, wet) + back;
  emit(c, N, sat(tone * (0.5 + 0.7 * sketchLight(N))));
}`;

// ───────────────────────── 4：镂空（花笼、绿网） ─────────────────────────
const CUTOUT = /* glsl */ `
void main() {
  int id = int(vDat.x + 0.5);
  vec3 N = normalize(vN);
  vec3 V = normalize(uEye - vP);
  float dist = distance(vP, uEye);
  float a, tone;
  vec3 alb = vCol;
  if (id == 7) {
    float s = vDat.z;
    vec2 g = abs(fract(vUv / s) - 0.5) * s;
    vec2 e = s * 0.5 - g;
    float aa = max(dist * 0.0012, 0.0015);
    float bar = 0.011;
    if (vDat.w > 1.5) {
      vec2 q = vec2(vUv.x + vUv.y, vUv.x - vUv.y) * 0.7071;
      e = s * 0.5 - abs(fract(q / s) - 0.5) * s;
    } else if (vDat.w > 0.5) e.y = s * 1.5 - abs(fract(vUv.y / (s * 3.0)) - 0.5) * s * 3.0;
    a = max(smoothstep(bar + aa, bar - aa * 0.5, e.x), smoothstep(bar + aa, bar - aa * 0.5, e.y));
    a *= min(1.0, bar * 2.4 / aa);
    tone = 0.3;
  } else {
    // 尼龙网：织纹 + 大尺度起伏，用随机透明度得到真正的半透明
    float wv = vnoise(vUv * vec2(0.8, 0.35) + vDat.y);
    a = vDat.z * (0.72 + 0.5 * wv);
    N = normalize(N + vec3(0.0, cos(vUv.y * 2.1 + wv * 6.0) * 0.18, sin(vUv.x * 2.7 + wv * 5.0) * 0.3));
    alb *= 0.6 + 0.6 * wv;
    tone = 0.55 + 0.25 * wv;
  }
  if (ign(gl_FragCoord.xy, 3.0) >= a) discard;
  vec3 c = shade(vP, N, V, alb, 0.5, 0.05, 0.5);
  gGloss = id == 7 ? 0.6 : 0.1;
  if (id == 16) {
    vec3 E, L, Lc;
    lightAt(vP - N * 0.8, -N, E, L, Lc);
    c += alb * E * 0.42;
  }
  emit(c, N, tone);
}`;

// ───────────────────────── 5：线缆 / 灯体 ─────────────────────────
const SIMPLE = /* glsl */ `
void main() {
  int id = int(vDat.x + 0.5);
  vec3 N = normalize(vN);
  vec3 V = normalize(uEye - vP);
  if (id == 10) {
    if (vThin < 0.999 && ign(gl_FragCoord.xy, 5.0) > vThin * 1.4) discard;
    vec3 c = shade(vP, N, V, vCol, 0.4, 0.05, 0.4);
    gGloss = 0.55;
    emit(c, N, 0.08);
    return;
  }
  // 灯体：大灯有指向性（正对镜头时炸亮），红灯罩边缘更透
  float p0 = vDat.z;
  float nv = max(dot(N, V), 0.0);
  float dir = p0 > 19.0 ? 0.12 + 1.5 * pow(nv, 3.0) : 1.0;
  if (vDat.w > 0.5) dir = 0.55 + 0.75 * nv + 0.25 * sin(vUv.x * 90.0) * 0.2;
  vec3 c = vCol * p0 * dir;
  c = mix(c, vec3(lum(c)), smoothstep(6.0, 26.0, p0 * dir) * 0.45);
  if (vDat.w < 0.5 && p0 > 7.0 && p0 < 10.0) {
    // 尾灯：黑色灯座里的圆灯杯，芯部烧成橙白。竖向灯组三段：刹车、转向、示宽
    bool stack = p0 < 8.5;
    float cell = stack ? floor(clamp(vUv.y, 0.0, 0.999) * 3.0) : 0.0;
    vec2 q = stack ? vec2(vUv.x - 0.5, (fract(vUv.y * 3.0) - 0.5) * 0.95) : (vUv - 0.5) * vec2(1.0, 0.8);
    float r = length(q) * 2.0;
    float cup = smoothstep(1.0, 0.84, r), core = exp(-r * r * 3.2);
    bool amber = cell == 1.0;
    c = (amber ? vec3(0.42, 0.13, 0.01) : vCol) * p0 * (0.28 + 1.6 * core) * cup;
    c += vec3(1.0, 0.40, 0.20) * core * core * (amber ? 1.5 : 11.0) * cup + vec3(0.02, 0.004, 0.004);
  }
  emit(c, N, vDat.w > 0.5 ? 0.45 : 0.93);
}`;

// ───────────────────────── 6：车漆 / 车窗玻璃 ─────────────────────────
const COAT = /* glsl */ `
/** 街谷反射：反射光线落到两侧楼面，取该处光场的颜色，再切成一块块招牌形状的亮斑 */
vec3 canyon(vec3 P, vec3 R) {
  float xw = R.x > 0.0 ? -1.4 : -17.6;
  float t = clamp((xw - P.x) / (abs(R.x) > 1e-3 ? R.x : 1e-3), 0.4, 70.0);
  vec3 Q = P + R * t;
  vec3 f = fluence(Q) * exp(-max(Q.y - 20.0, 0.0) * 0.2);
  vec2 g = vec2(Q.z / 1.7 + h1(floor(Q.y / 3.3) + 2.0) * 3.0, Q.y / 3.3);
  vec2 q = abs(fract(g) - 0.5);
  vec3 h = h32(floor(g) + (R.x > 0.0 ? 5.0 : 61.0));
  float blur = min(0.09 + 0.004 * t, 0.3);
  float box = smoothstep(0.36 + blur, 0.36 - blur, q.x) * smoothstep(0.40 + blur, 0.40 - blur, q.y);
  vec3 c = f * (0.10 + step(0.38, h.x) * 1.7 * box * (0.4 + h.y));
  return max(mix(vec3(lum(c)), c, 1.7), 0.0);
}
void main() {
  int id = int(vDat.x + 0.5);
  vec3 N = normalize(vN);
  vec3 V = normalize(uEye - vP);
  // 雨珠：高频法线扰动，只在近处可见
  float dist = distance(vP, uEye);
  float bead = smoothstep(0.62, 0.78, vnoise(vLp.xz * 46.0 + vLp.y * 31.0)) * (1.0 - smoothstep(6.0, 16.0, dist));
  vec3 Nb = normalize(N + (vec3(vnoise(vLp.zy * 90.0), vnoise(vLp.xy * 90.0 + 7.0), vnoise(vLp.xz * 90.0 + 3.0)) - 0.5) * bead * 0.8);
  float F = 0.05 + 0.95 * pow(1.0 - max(dot(Nb, V), 0.0), 5.0);
  vec3 refl = envSpec(vP, reflect(-V, Nb), 0.08);
  vec3 c;
  float tone;
  if (id == 13) {
    c = vCol * 0.4 + refl * (F + 0.12) * 1.3;
    tone = 0.18 + 0.4 * smoothstep(0.3, 0.7, N.y);
  } else {
    vec3 E, L, Lc;
    lightAt(vP, Nb, E, L, Lc);
    E += uAmb;
    // 清漆层像镜子：沿街霓虹在车身上拖成流光，近处招牌再把整片漆面染上颜色
    bool street = vP.x < 0.5 && vP.z > -130.0 && vP.y < 6.0;
    if (street) {
      vec3 Nw = normalize(Nb + (vec3(0.0, vnoise(vLp.zy * vec2(1.7, 6.0)), vnoise(vLp.zy * vec2(2.3, 5.0) + 9.0)) - vec3(0.0, 0.5, 0.5)) * 0.022);
      refl = canyon(vP, reflect(-V, Nw));
      F = 0.05 + 0.95 * pow(1.0 - max(dot(Nw, V), 0.0), 3.8);
    }
    c = vCol * E / PI * 2.2 + refl * (F * 1.1 + 0.05);
    if (street) c = c * vec3(1.15, 1.0, 1.0) + vCol * (fluence(vP + N * 1.4) * 0.75 + 0.085);
    vec3 H = normalize(L + V);
    c += Lc * pow(max(dot(Nb, H), 0.0), 160.0) * 1.2;
    // 车头车尾：下半截糊着轮胎溅起的泥水，越往上越亮
    float ends = smoothstep(0.6, 0.95, abs(N.z));
    float mud = smoothstep(0.2, 2.8, vLp.y + (vnoise(vLp.xy * vec2(5.0, 1.3)) - 0.5) * 0.9);
    c *= mix(1.0, 0.36 + 0.80 * mud, ends);
    tone = 0.3 + 0.55 * lum(vCol) + 0.25 * smoothstep(0.4, 1.0, N.y);
  }
  emit(c, N, sat(tone * (0.5 + 0.7 * sketchLight(N))));
}`;

export const SOLID_FRAGS = [STRUCT, WINDOW, INTERIOR, SURFACE, CUTOUT, SIMPLE, COAT, TOWER_FRAG, EDGE_FRAG, SAIL_FRAG].map((b) => HEAD + b);

/** 材质编号 → 着色器类别 */
export const CLASS_OF: Record<number, number> = {
  1: 0, 4: 0, 9: 0, 14: 0, 15: 0, 19: 0, 21: 0,
  2: 1,
  6: 2, 18: 2,
  3: 3, 5: 3, 8: 3, 20: 3,
  7: 4, 16: 4,
  10: 5, 11: 5, 17: 5,
  12: 6, 13: 6,
  30: 7, 31: 8, 32: 9,
};
export const CLASS_COUNT = 10;
