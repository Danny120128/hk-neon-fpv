import {COMMON, SWEEP} from './common';
import {PEAK_MIST} from './composite';
import {CITY_HEAD, EDGE_LEVEL} from './tower';

/**
 * 楼体轮廓灯。灯管在屏幕上只有一两个像素宽，镜头横移时一个子帧却要跨过十几个像素：
 * 照"某一刻的样子"画 20 次再平均，得到的是 20 根并排的细线。这里换个算法——
 * 一段灯管在时间片起、止两个时刻各是屏幕上的一条直线，对每个像素直接求出灯管从它身上扫过去占了多大比例的时间，
 * 相邻子帧首尾相接，拖影就是一整条连续的光带；镜头不动时退化成普通的抗锯齿直线。
 */
const HEAD = /* glsl */ `
${COMMON}
${CITY_HEAD}
uniform mat4 uVP;
uniform vec2 uRes;
`;

export const EDGE_LINE_VERT = /* glsl */ `
${HEAD}
${PEAK_MIST}
in vec3 position;     // x 沿灯管 0/1，y 横向 ±1
in vec4 aA;           // 起点 + 半径
in vec4 aB;           // 终点 + 随机种子
in vec4 aC;           // 颜色 + 亮度
in vec2 aM;           // 动态模式、是否保底一像素宽
uniform mat4 modelMatrix;
uniform mat4 uVP0;    // 本子帧时间片起、止时刻的相机
uniform mat4 uVP1;
uniform vec2 uAA;
uniform vec4 uFogA;
uniform vec4 uFogB;
uniform float uFogK;
flat out vec4 vS0;    // 起始时刻：两端的屏幕坐标（像素，原点在画面中心）
flat out vec4 vS1;    // 结束时刻
flat out vec4 vW;     // 两端的 1/深度：起始时刻 xy，结束时刻 zw
flat out vec3 vP0;
flat out vec3 vP1;
flat out vec4 vC;     // 线性颜色 + 亮度
flat out vec4 vK;     // 半径、动态模式、种子、保底线宽
flat out vec2 vT;     // 两端到镜头之间，雨雾还剩多少透光

/** 与 composite.ts 同一套雨雾，只要透过率 */
float clear(vec3 P) {
  vec3 d = P - uEye;
  float dist = length(d), tm = min(dist, 78.0), od = 0.0;
  d /= dist;
  for (int i = 0; i < 6; i++) od += exp(-max(uEye.y + d.y * tm * (float(i) + 0.5) / 6.0 - 14.0, 0.0) * 0.085);
  od *= uFogA.x * 1.025 * 0.85 * tm / 6.0;
  od += uFogA.y * dist * 0.5 * (exp(-max(uEye.y, 0.0) * uFogA.z) + exp(-max(P.y, 0.0) * uFogA.z));
  if (uFogB.w > 0.0) {
    float dy = P.y - uEye.y, k = 1.0 / uFogB.w, e0 = exp(-max(uEye.y, 0.0) * k), e1 = exp(-max(P.y, 0.0) * k);
    od += uFogK * (abs(dy) > 0.5 ? dist * uFogB.w * abs(e0 - e1) / abs(dy) : dist * e0);
  }
  float t = exp(-od), tp = (196.0 - uEye.z) / max(d.z, 1.0e-3), f;
  if (uEye.z < -372.0 && d.z > 0.08 && dist > tp) t *= 1.0 - peakMist((uEye + d * tp).xy, f);
  return t;
}
/** 灯管只留两个时刻都在镜头前方的那一段 */
void keep(float a, float b, inout float u0, inout float u1) {
  const float NEAR = 0.35;
  if (a < NEAR && b < NEAR) u1 = -1.0;
  else if (a < NEAR) u0 = max(u0, (NEAR - a) / (b - a));
  else if (b < NEAR) u1 = min(u1, (NEAR - a) / (b - a));
}
void main() {
  gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
  vS0 = vS1 = vW = vC = vK = vec4(0.0);
  vP0 = vP1 = vec3(0.0);
  vT = vec2(0.0);
  vec4 pa = modelMatrix * vec4(aA.xyz, 1.0), pb = modelMatrix * vec4(aB.xyz, 1.0);
  vec4 a0 = uVP0 * pa, b0 = uVP0 * pb, a1 = uVP1 * pa, b1 = uVP1 * pb;
  float u0 = 0.0, u1 = 1.0;
  keep(a0.w, b0.w, u0, u1);
  keep(a1.w, b1.w, u0, u1);
  if (u1 - u0 < 1.0e-4) return;
  vec2 hr = uRes * 0.5;
  vec4 A0 = mix(a0, b0, u0), B0 = mix(a0, b0, u1), A1 = mix(a1, b1, u0), B1 = mix(a1, b1, u1);
  // 抗锯齿由片元里的积分负责；子帧的抖动要扣掉，不然相邻两段光带首尾对不齐
  vS0 = vec4(A0.xy / A0.w * hr, B0.xy / B0.w * hr) - uAA.xyxy;
  vS1 = vec4(A1.xy / A1.w * hr, B1.xy / B1.w * hr) - uAA.xyxy;
  vW = 1.0 / vec4(A0.w, B0.w, A1.w, B1.w);
  vP0 = mix(pa.xyz, pb.xyz, u0);
  vP1 = mix(pa.xyz, pb.xyz, u1);
  vC = vec4(toLin(aC.rgb), aC.a);
  vK = vec4(aA.w, aM.x, aB.w, aM.y * 0.42 * uPxScale);

  // 罩住整块扫掠面积的矩形
  vec2 d = vS0.zw + vS1.zw - vS0.xy - vS1.xy;
  float L = length(d), wd = max(aA.w * max(max(vW.x, vW.y), max(vW.z, vW.w)) / uPix, vK.w) + 1.5;
  vec2 t = L > 1.0e-3 ? d / L : vec2(1.0, 0.0), n = vec2(-t.y, t.x);
  vec4 e = vec4(dot(vS0.xy, t), dot(vS0.zw, t), dot(vS1.xy, t), dot(vS1.zw, t));
  vec4 f = vec4(dot(vS0.xy, n), dot(vS0.zw, n), dot(vS1.xy, n), dot(vS1.zw, n));
  vec2 lo = vec2(min(min(e.x, e.y), min(e.z, e.w)) - 1.0, min(min(f.x, f.y), min(f.z, f.w)) - wd);
  vec2 hi = vec2(max(max(e.x, e.y), max(e.z, e.w)) + 1.0, max(max(f.x, f.y), max(f.z, f.w)) + wd);
  vec2 q = mix(lo, hi, vec2(position.x, position.y * 0.5 + 0.5));
  gl_Position = vec4((t * q.x + n * q.y) / hr, 0.0, 1.0);
  vT = vec2(clear(vP0), clear(vP1));
}`;

export const EDGE_LINE_FRAG = /* glsl */ `
${HEAD}
${EDGE_LEVEL}
${SWEEP}
uniform sampler2D tG;
uniform float uShut;
flat in vec4 vS0;
flat in vec4 vS1;
flat in vec4 vW;
flat in vec3 vP0;
flat in vec3 vP1;
flat in vec4 vC;
flat in vec4 vK;
flat in vec2 vT;
layout(location = 0) out vec4 oC;
layout(location = 1) out vec4 oS;
float depthAt(vec2 q) { return texelFetch(tG, ivec2(clamp(q, vec2(0.0), uRes - 1.0)), 0).z; }
void main() {
  vec2 p = gl_FragCoord.xy - 0.5 * uRes;
  vec2 e0 = vS0.zw - vS0.xy, e1 = vS1.zw - vS1.xy;
  float L0 = length(e0), L1 = length(e1);
  if (min(L0, L1) < 1.0e-3) discard;
  e0 /= L0;
  e1 /= L1;
  // 像素到两条直线的有向距离：灯管在这个时间片里从 d0 走到 d1
  vec2 n0 = vec2(-e0.y, e0.x), n1 = vec2(-e1.y, e1.x);
  if (dot(n0, n1) < 0.0) discard;
  float d0 = dot(p - vS0.xy, n0), d1 = dot(p - vS1.xy, n1);
  float s = abs(d0 - d1) > 1.0e-3 ? clamp(d0 / (d0 - d1), 0.0, 1.0) : 0.5; // 正压在这个像素上的时刻
  float L = mix(L0, L1, s), x = mix(dot(p - vS0.xy, e0), dot(p - vS1.xy, e1), s);
  float along = clamp(min(x + 0.5, L) - max(x - 0.5, 0.0), 0.0, 1.0);
  if (along <= 0.0) discard;
  x = clamp(x / L, 0.0, 1.0);
  float wa = mix(vW.x, vW.z, s), wb = mix(vW.y, vW.w, s), iw = mix(wa, wb, x), u = x * wb / iw;
  float hw = max(0.92 * vK.x * iw / uPix, vK.w);
  // 横向：灯管走过 d0→d1 这段路，在一个像素里平均留下多少光
  float c = 0.5 * (d0 + d1) / hw, h = 0.5 * abs(d1 - d0) / hw, b = 0.5 / hw;
  float cover = min(sweepBox(c, h, b), 1.0) * along;
  if (cover <= 0.0) discard;
  float core = sweep(c, h, b) * along;

  // 遮挡看的是灯管自己此刻在哪儿，不是这个像素：贴着楼角的灯横扫过墙面时，墙并没有挡住它。
  // 灯管半嵌在铝槽里，要拿它朝着镜头的那一面去比；顺着灯管看过去时，这一面比轴线近得多。轴线和两侧边缘有一处露得出来就算看得见
  vec3 P = mix(vP0, vP1, u);
  float dist = distance(P, uEye);
  float front = dist * 0.998 - 0.10 - hw * uPix / iw / max(length(cross(P - uEye, normalize(vP1 - vP0))) / dist, 0.04);
  vec4 q = uVP * vec4(P, 1.0);
  vec2 a = (q.xy / q.w * 0.5 + 0.5) * uRes, n = normalize(n0 + n1) * (hw + 1.0);
  if (front > max(depthAt(a), max(depthAt(a + n), depthAt(a - n)))) discard;
  if (min(front, dist * 0.80 - 2.0) > depthAt(gl_FragCoord.xy)) discard;

  float k = vC.a * edgeLevel(P, int(vK.y + 0.5), vK.z) * mix(vT.x, vT.y, u);
  // 贴脸掠过的灯管会铺满小半个画面，压下去，别糊成一块平涂的颜色
  k *= mix(0.06, 1.0, smoothstep(4.0, 48.0, dist));
  vec3 e = (vC.rgb * cover + (1.0 - vC.rgb) * 0.38 * core) * k;
  // 亮着的灯盖住身后的墙，没通电的灯不留黑线
  oC = vec4(e * uShut, min(cover * min(uShut, 1.0), 1.0) * sat(2.5 * k * max(vC.r, max(vC.g, vC.b))));
  oS = vec4(0.0);
}`;
