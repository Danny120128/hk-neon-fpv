import {COMMON, SWEEP, WAVE} from './common';
import {TRAIL} from '../film/wave';

/**
 * 开场的颜料核与尾迹。整条尾迹是一串解析线段，每个像素直接求射线到它的最近点：
 * 没有贴片、没有广告牌，所以无论从侧面看还是从正后方追着看都是一股扭着往前拉的颜料。
 */
export const COMET = /* glsl */ `
const int TN = ${TRAIL.n};
uniform vec4 uTrail[TN]; // 核走过的位置（新 → 旧），w = 该点的累计航程（米）
uniform vec4 uComet;     // 总亮度、核半径、点燃冲量、近场光强度
uniform vec3 uCometV;    // 飞行方向
uniform float uPix;      // 1 米外一个像素的大小
uniform float uPxScale;  // 输出高度 / 1080，保证 4K 与 1080p 笔触一致

const vec3 GOLD = vec3(1.0, 0.40, 0.045);
const vec3 MAGENTA = vec3(1.0, 0.018, 0.34);

/** 返回自发光颜色；a = 颜料对背景的遮盖率 */
vec4 comet(vec3 ro, vec3 rd, float tmax) {
  vec3 e = vec3(0.0);
  float cov = 0.0;
  // ── 尾迹：最近的一段给出横向偏移 u、年龄 g 和钉在空间里的航程 l ──
  float best = 1.0e9, u = 0.0, g = 1.0, l = 0.0, w = 1.0, z = 0.0;
  for (int i = 0; i < TN - 1; i++) {
    vec3 a = uTrail[i].xyz - ro, s = uTrail[i + 1].xyz - uTrail[i].xyz;
    float sd = dot(s, rd);
    float k = sat((dot(a, rd) * sd - dot(a, s)) / max(dot(s, s) - sd * sd, 1.0e-5));
    vec3 q = a + s * k;
    float t = dot(q, rd);
    if (t < 0.15) continue;
    vec3 o = q - rd * t;
    float g0 = (float(i) + k) / float(TN - 1);
    float w0 = mix(0.20, 0.52, sqrt(g0)) * (1.0 + 0.5 * uComet.z);
    float d = length(o);
    if (d / w0 < best) {
      best = d / w0;
      u = d * sign(dot(o, cross(rd, s)));
      g = g0;
      l = mix(uTrail[i].w, uTrail[i + 1].w, k);
      w = w0;
      z = t;
    }
  }
  if (best < 3.2 && z < tmax) {
    float near = smoothstep(0.7, 3.2, z);              // 尾巴从镜头边掠过时淡出，不糊镜头
    float fade = pow(1.0 - g, 1.35) * near;
    // 湍流把颜料撕成丝：越老越散
    float tear = vnoise(vec2(l * 1.9, u / w * 2.1 + 9.0)) * 0.58 + vnoise(vec2(l * 5.3, u / w * 6.4)) * 0.42;
    float body = exp(-best * best * 1.7) * smoothstep(g * 0.80 - 0.05, g * 0.80 + 0.36, tear);
    body *= 0.45 + 1.1 * tear * tear;
    e += mix(GOLD * 1.7, MAGENTA * 1.5, smoothstep(0.03, 0.26, g + 0.35 * (tear - 0.5))) * body * fade * 1.9;
    cov = max(cov, sat(body * fade * 2.0));
    // 五股拧在一起的浓颜料：两股熔金、三股洋红，各自粗细和转速都不同
    float px = z * uPix * uPxScale; // 1080p 的一个像素：再细的丝也不窄于它
    for (int i = 0; i < 5; i++) {
      float fi = float(i);
      bool au = i == 0 || i == 3;
      float ph = l * (1.9 + 0.55 * fi) + fi * 1.2566 + 2.2 * vnoise(vec2(l * 0.9, fi * 7.0));
      float r = w * mix(0.12 + 0.05 * fi, 0.95 - 0.09 * fi, sqrt(g)) * sin(ph);
      float th = mix(0.060, 0.013, sqrt(g)) * (0.40 + 1.05 * vnoise(vec2(l * 3.7 + fi * 31.0, 3.0)));
      float q = abs(u - r);
      float s = smoothstep(th + px, max(th - px, 0.0) * 0.5, q) * min(1.0, th / px);
      s *= smoothstep(g * 1.0 - 0.10, g * 1.0 + 0.10, vnoise(vec2(l * 2.9 + fi * 13.0, 21.0)) + 0.18);
      float front = 0.55 + 0.45 * cos(ph);
      vec3 c = au ? mix(vec3(1.0, 0.62, 0.20), GOLD, smoothstep(0.0, 0.18, g)) : MAGENTA;
      // 圆柱截面的明暗 + 一线高光：近看是有厚度的浓浆，不是平涂的色带
      float cy = sqrt(max(1.0 - q * q / ((th + px) * (th + px)), 0.0));
      s *= 0.35 + 0.80 * cy;
      e += c * (s * (au ? 9.0 : 6.5) * (1.0 + 1.6 * pow(cy, 14.0)) + exp(-q * q / (0.012 + th * th * 6.0)) * 0.55) * front * (0.25 + fade) * (1.0 - g) * near;
      cov = max(cov, s * (1.0 - g) * near);
    }
    // 被尾迹自己照亮的雨雾
    e += mix(GOLD, MAGENTA, smoothstep(0.0, 0.22, g)) * exp(-best * best * 0.42) * fade * 0.16;
  }
  e *= uComet.x;
  // ── 颜料核：顺着飞行方向拉长的液滴，外壳洋红、里面是滚烫的熔金 ──
  vec3 c0 = uTrail[0].xyz - ro;
  float R = uComet.y;
  if (R > 0.0 && dot(c0, rd) > 0.0) {
    const float SQ = 0.60;
    vec3 m = c0 - uCometV * dot(c0, uCometV) * (1.0 - SQ);
    vec3 r2 = rd - uCometV * dot(rd, uCometV) * (1.0 - SQ);
    float tc = dot(r2, m) / dot(r2, r2);
    vec3 o = r2 * tc - m;
    float k = length(o) / R;
    if (tc < tmax + R) {
      float x = sqrt(max(1.0 - k * k, 0.0));
      vec3 n = o / max(R, 1.0e-3);
      // 表面张力扯不住的液面：轮廓起伏，里外两色不停翻卷
      float sw = noise3(vec3(n.yz * 2.1, uTime * 6.0) + 3.0) - 0.5;
      float sf = noise3(vec3(n.yz * 5.2 + sw * 2.0, uTime * 9.0) + 11.0) - 0.5;
      float edge = 1.0 + 0.24 * sw + 0.08 * sf;
      float in0 = smoothstep(edge, edge - 0.10, k);
      float heat = x + sw * 0.55 + sf * 0.42;
      vec3 molten = mix(MAGENTA * 3.2, GOLD * 5.0, smoothstep(0.46, 0.80, heat));
      molten = mix(molten, vec3(1.0, 0.72, 0.34) * 14.0, smoothstep(0.78, 1.04, heat));
      e = mix(e, molten * mix(1.0, uComet.x, 0.4), in0);
      cov = max(cov, in0);
      // 核周围的辉光：近处熔金、外圈洋红
      float h = 1.0 / (1.0 + k * k * 0.62);
      e += (GOLD * 1.5 * h * h * h + MAGENTA * 1.15 * h * h) * (1.0 - in0) * uComet.x;
      cov = max(cov, sat(1.5 * h * h));
    }
  }
  return vec4(e, cov);
}
`;

/** 从颜料核上甩下来的飞沫：每一滴的出生时刻、位置、初速都由航线算出，之后走带阻力的抛物线 */
export const PAINT_VERT = /* glsl */ `
${COMMON}
${WAVE}
in vec3 position;
in vec4 aA;            // 出生位置 + 出生时刻
in vec4 aB;            // 初速 + 随机数
uniform mat4 uVP0;
uniform mat4 uVP1;
uniform vec3 uT;
uniform vec2 uRes;
uniform float uPix;
uniform float uPxScale;
uniform float uShut;       // 快门开合的渐变，光迹两头自然收尖
out vec3 vCol;
out vec2 vS;
out float vD;
flat out float vH;      // 这个时间片走过的半程 ÷ 液滴半径
vec3 at(float x) {
  const float k = 2.6;
  vec3 p = aA.xyz + aB.xyz * (1.0 - exp(-k * x)) / k;
  p.y -= 3.6 * x * x;
  return p;
}
void main() {
  gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
  vCol = vec3(0.0); vS = vec2(0.0); vD = 0.0; vH = 0.0;
  float x = uT.z - aA.w, life = 0.30 + 0.75 * aB.w;
  if (x < 0.0 || x > life) return;
  vec3 pm = at(x);
  if (pm.y < 0.02) return;
  vec3 p0 = at(max(uT.x - aA.w, 0.0)), p1 = at(max(uT.y - aA.w, 0.0));
  vec4 a = uVP0 * vec4(p0, 1.0), b = uVP1 * vec4(p1, 1.0);
  if (a.w < 0.4 || b.w < 0.4) return;
  vec2 sa = a.xy / a.w * uRes * 0.5, sb = b.xy / b.w * uRes * 0.5;
  vec2 d = sb - sa;
  float L = length(d);
  vec2 t = L > 1e-3 ? d / L : vec2(0.0, 1.0), n = vec2(-t.y, t.x);
  float h = fract(aB.w * 37.7);
  float dist = distance(pm, uEye);
  float r = mix(0.006, 0.030, h * h * h * h) / (dist * uPix) * smoothstep(0.5, 2.8, dist);
  float w = max(r, 0.9 * uPxScale);
  vec2 s = mix(sa, sb, position.x) + t * (position.x * 2.0 - 1.0) * w + n * position.y * w;
  gl_Position = vec4(s / (uRes * 0.5), 0.0, 1.0);
  vH = 0.5 * L / w;
  vS = vec2((position.x * 2.0 - 1.0) * (1.0 + vH), position.y);
  vD = dist;
  float hot = exp(-x * 5.5);
  vec3 c = fract(aB.w * 91.3) < 0.46 ? mix(vec3(1.0, 0.36, 0.04), vec3(1.0, 0.72, 0.34), hot) : vec3(1.0, 0.02, 0.36);
  vCol = c * (r / w) * uShut * (7.0 + 16.0 * hot) * (1.0 - x / life);
}`;

export const PAINT_FRAG = /* glsl */ `
precision highp float;
precision highp sampler2D;
uniform sampler2D tG;
in vec3 vCol;
in vec2 vS;
in float vD;
flat in float vH;
layout(location = 0) out vec4 oC;
layout(location = 1) out vec4 oS;
${SWEEP}
void main() {
  if (vD > texelFetch(tG, ivec2(gl_FragCoord.xy), 0).z) discard;
  float a = max(1.0 - vS.y * vS.y, 0.0) * sweep(vS.x, vH);
  oC = vec4(vCol * a * 1.31, 0.0);
  oS = vec4(0.0);
}`;
