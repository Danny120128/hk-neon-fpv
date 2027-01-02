/** 所有着色器共用的 GLSL 片段。噪声全部来自固定种子的程序化纹理，没有任何外部图片。 */
export const COMMON = /* glsl */ `
precision highp float;
precision highp int;
precision highp sampler2D;
precision highp sampler3D;

#define PI 3.14159265359
#define sat(x) clamp(x, 0.0, 1.0)

uniform sampler2D uNoise;
uniform sampler2D uBlue;
uniform float uTime;
uniform float uSub;
uniform vec3 uEye;

uint pcg(uint v) {
  uint s = v * 747796405u + 2891336453u;
  uint w = ((s >> ((s >> 28u) + 4u)) ^ s) * 277803737u;
  return (w >> 22u) ^ w;
}
float h1(float n) { return float(pcg(uint(int(floor(n * 97.0)) + 65536)) & 0xffffffu) / 16777216.0; }
float h2(vec2 p) { ivec2 i = ivec2(floor(p)); return float(pcg(uint(i.x + 32768) + pcg(uint(i.y + 32768))) & 0xffffffu) / 16777216.0; }
vec2 h22(vec2 p) { ivec2 i = ivec2(floor(p)); uint a = pcg(uint(i.x + 32768) + pcg(uint(i.y + 32768))); return vec2(float(a & 0xffffu), float(a >> 16u)) / 65536.0; }
vec3 h32(vec2 p) { float a = h2(p); return vec3(a, h1(a * 311.7 + 1.3), h1(a * 173.3 + 5.1)); }

/**
 * 低差异随机数：像素之间用蓝噪声错位，子帧之间按 R1/R2 序列推进。
 * 同一像素在 N 个子帧里取到的是分层均匀的样本，收敛速度远好于独立随机；剩下的一点误差是细腻的颗粒。
 */
float blue(vec2 p, vec2 k) { return texelFetch(uBlue, ivec2(p + floor(k)) & 63, 0).r; }
float ign(vec2 p, float k) { return fract(blue(p, k * vec2(13.71, 7.37)) + uSub * 0.61803398875); }
vec2 r2seq(vec2 p, float k) {
  return fract(vec2(blue(p, k * vec2(13.71, 7.37)), blue(p, k * vec2(5.31, 17.93) + 29.0)) + uSub * vec2(0.7548776662, 0.5698402910));
}
/** 二维高斯微表面斜率 */
vec2 slopeOf(vec2 u, float rough) {
  float a = u.x * 2.0 * PI;
  return vec2(cos(a), sin(a)) * rough * sqrt(-log(1.0 - u.y * 0.985));
}
vec2 slope2(vec2 p, float k, float rough) { return slopeOf(r2seq(p, k), rough); }
/** 每个子帧取 n 个样本时的第 i 个：各子帧接力走同一条序列，整次曝光的样本铺得最匀 */
vec2 slope2n(vec2 p, float k, int i, int n, float rough) {
  float j = mod(uSub * float(n) + float(i), 4096.0);
  return slopeOf(fract(vec2(blue(p, k * vec2(13.71, 7.37)), blue(p, k * vec2(5.31, 17.93) + 29.0)) + j * vec2(0.7548776662, 0.5698402910)), rough);
}

float vnoise(vec2 x) {
  vec2 i = floor(x), f = fract(x);
  f = f * f * (3.0 - 2.0 * f);
  return textureLod(uNoise, (i + f + 0.5) / 256.0, 0.0).r;
}
float noise3(vec3 x) {
  vec3 p = floor(x), f = fract(x);
  f = f * f * (3.0 - 2.0 * f);
  vec2 rg = textureLod(uNoise, (p.xy + vec2(37.0, 17.0) * p.z + f.xy + 0.5) / 256.0, 0.0).rg;
  return mix(rg.x, rg.y, f.z);
}
float fbm2(vec2 p) {
  return vnoise(p) * 0.5 + vnoise(p * 2.03 + 17.3) * 0.27 + vnoise(p * 4.11 + 5.7) * 0.15 + vnoise(p * 8.3 + 31.1) * 0.08;
}
float fbm3(vec3 p) {
  return noise3(p) * 0.55 + noise3(p * 2.07 + 11.3) * 0.29 + noise3(p * 4.3 + 3.1) * 0.16;
}
float lum(vec3 c) { return dot(c, vec3(0.2126, 0.7152, 0.0722)); }
vec3 toLin(vec3 c) { return c * c * (c * 0.305306 + 0.682171) + c * 0.012523; }

vec2 octEnc(vec3 n) {
  n /= abs(n.x) + abs(n.y) + abs(n.z);
  vec2 e = n.y >= 0.0 ? n.xz : (1.0 - abs(n.zx)) * vec2(n.x >= 0.0 ? 1.0 : -1.0, n.z >= 0.0 ? 1.0 : -1.0);
  return e;
}
vec3 octDec(vec2 e) {
  vec3 n = vec3(e.x, 1.0 - abs(e.x) - abs(e.y), e.y);
  if (n.y < 0.0) n.xz = (1.0 - abs(n.zx)) * vec2(n.x >= 0.0 ? 1.0 : -1.0, n.z >= 0.0 ? 1.0 : -1.0);
  return normalize(n);
}
`;

/** 霓虹光照体积采样（与 world/lightVolume.ts 的布局一致） */
export const VOLUME = /* glsl */ `
uniform sampler3D uVr, uVg, uVb, uVf;
uniform vec3 uAMin, uASize, uAN, uSMin, uSSize, uSN;
uniform float uSOx;
uniform vec3 uVolDim;
uniform vec3 uAmb;
uniform float uLightGain;

vec3 volTc(vec3 P, out float a) {
  if (P.x > -0.4 && abs(P.z) < 3.25 && P.x < 98.0) {
    vec3 q = (P - uAMin) / uASize;
    vec3 t = clamp(vec3(q.z, q.y, q.x) * uAN, vec3(0.5), uAN - 0.5);
    a = exp(-max(P.y - 16.0, 0.0) * 0.12);
    return t / uVolDim;
  }
  vec3 q = (P - uSMin) / uSSize;
  vec3 o = max(abs(q - 0.5) - 0.5, 0.0) * uSSize;
  a = exp(-dot(o, vec3(0.16, 0.085, 0.05)));
  vec3 t = clamp(q * uSN, vec3(0.5), uSN - 0.5);
  t.x += uSOx;
  return t / uVolDim;
}
/** 漫反射辐照度 + 主光方向/颜色（给湿墙、金属的高光用） */
void lightAt(vec3 P, vec3 N, out vec3 E, out vec3 L, out vec3 Lc) {
  float a;
  vec3 tc = volTc(P + N * 0.35, a);
  vec4 r = texture(uVr, tc), g = texture(uVg, tc), b = texture(uVb, tc);
  vec4 k = vec4(N * 0.5, 0.25);
  a *= uLightGain;
  // 背向主光的面不会全黑：窄巷里的光要弹好几次，朝下的面还能接到湿地返上来的
  vec3 bounce = vec3(r.w, g.w, b.w) * (0.040 + 0.045 * max(-N.y, 0.0));
  E = max(vec3(dot(r, k), dot(g, k), dot(b, k)), bounce) * a;
  vec3 d = r.xyz * 0.35 + g.xyz * 0.5 + b.xyz * 0.25;
  L = normalize(d + vec3(0.0, 1e-4, 0.0));
  Lc = max(vec3(dot(r.xyz, L), dot(g.xyz, L), dot(b.xyz, L)), 0.0) * a;
}
vec3 fluence(vec3 P) {
  float a;
  vec3 tc = volTc(P, a);
  return texture(uVf, tc).rgb * a * uLightGain;
}
/** 沿反射方向看到的"模糊霓虹环境"：光场给颜色，条纹噪声给招牌状的亮斑 */
vec3 envSpec(vec3 P, vec3 R, float rough) {
  float a;
  vec3 tc = volTc(P + R * 1.6, a);
  vec4 r = texture(uVr, tc), g = texture(uVg, tc), b = texture(uVb, tc);
  vec4 k = vec4(R * 0.75, 0.25);
  vec3 c = max(vec3(dot(r, k), dot(g, k), dot(b, k)), 0.0) * a * uLightGain;
  float s = vnoise(vec2(atan(R.x, R.z) * 9.0, R.y * 5.0) + P.xz * 0.35);
  float bars = pow(sat(s * 1.35), 6.0) * 7.0;
  return c * mix(bars + 0.12, 1.0, rough) * 0.42;
}
`;

/** 色彩波前的平均球面：到墨滴落点的带符号距离，>0 为圈内（米）。撕裂的真实边界见 front.ts */
export const WAVE = /* glsl */ `
uniform vec4 uWave;

float waveCoarse(vec3 P) {
  if (uWave.w > 400.0) return 400.0;
  if (uWave.w < 0.0) return -400.0;
  vec3 d = P - uWave.xyz;
  return uWave.w - length(d);
}
`;

/**
 * 截面是 1-u² 的光点沿直线走过 2h（以光点半径为单位）之后，离轨迹中点 u 处的平均亮度——积分的解析解，总能量与 h 无关。
 * 每个子帧只画自己时间片里的一段，段与段首尾相接，加起来正好是一笔连续的光，不会一节一节。
 */
export const SWEEP = /* glsl */ `
float cdf(float x) { x = clamp(x, -1.0, 1.0); return x - x * x * x / 3.0; }
float sweep(float u, float h) { h = max(h, 0.01); return (cdf(u + h) - cdf(u - h)) / (2.0 * h); }
/** 走过 2h 之后，再对宽 2b 的像素方格取平均。两次都是精确积分，相邻子帧拼起来不重叠也不留缝 */
float cdf2(float x) { x = abs(x); return x < 1.0 ? x * x * (0.5 - x * x / 12.0) : x * 2.0 / 3.0 - 0.25; }
float sweep(float u, float h, float b) {
  h = max(h, 0.01);
  b = max(b, 0.01);
  return max(cdf2(u + h + b) - cdf2(u + h - b) - cdf2(u - h + b) + cdf2(u - h - b), 0.0) / (4.0 * h * b);
}
/** 同上，截面换成平头的灯管：在 ±1 之间处处为 1 */
float box2(float x) { x = abs(x); return x < 1.0 ? 0.5 * x * x : x - 0.5; }
float sweepBox(float u, float h, float b) {
  h = max(h, 0.01);
  b = max(b, 0.01);
  return max(box2(u + h + b) - box2(u + h - b) - box2(u - h + b) + box2(u - h - b), 0.0) / (4.0 * h * b);
}
`;

/**
 * 会动的小光点（雨滴、飞沫、火星）在一个时间片里走过的一小段。
 * 抗锯齿抖动是整幅画面一起挪的：光点跟着挪，相邻子帧的小段就首尾对不齐，拖影断成一串小点。
 * 所以先把抖动扣掉，抗锯齿交给"路程 × 一个像素"的解析积分。
 */
export const DASH_VERT = /* glsl */ `
uniform vec2 uAA;
out vec2 vS;            // 离小段中点多远：沿去向、横向（以光点半径为单位）
flat out vec2 vH;       // 走过的半程、半个像素（同上）
/** a、b 是起止两个时刻的屏幕位置，w 是光点半径，都以像素计；返回这个顶点该画在哪里 */
vec2 dash(vec2 a, vec2 b, float w) {
  vec2 d = b - a;
  float L = length(d);
  vec2 t = L > 1.0e-3 ? d / L : vec2(0.0, 1.0);
  vH = vec2(0.5 * L, 0.5) / w;
  vS = vec2(position.x * 2.0 - 1.0, position.y) * (1.0 + vH.y + vec2(vH.x, 0.0));
  return 0.5 * (a + b) - uAA + (t * vS.x + vec2(-t.y, t.x) * vS.y) * w;
}
`;
export const DASH_FRAG = /* glsl */ `
in vec2 vS;
flat in vec2 vH;
${SWEEP}
float dash() { return sweep(vS.x, vH.x, vH.y) * sweep(vS.y, vH.y); }
`;
