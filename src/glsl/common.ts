/** 所有着色器共用的 GLSL 片段。噪声全部来自固定种子的程序化纹理，没有任何外部图片。 */
export const COMMON = /* glsl */ `
precision highp float;
precision highp int;
precision highp sampler2D;
precision highp sampler3D;

#define PI 3.14159265359
#define sat(x) clamp(x, 0.0, 1.0)

uniform sampler2D uNoise;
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
 * 低差异随机数：像素之间用交错梯度噪声错位，子帧之间按 R1/R2 序列推进。
 * 同一像素在 N 个子帧里取到的是分层均匀的样本，收敛速度远好于独立随机。
 */
float ign(vec2 p, float k) {
  p += k * vec2(13.71, 7.37);
  return fract(52.9829189 * fract(dot(p, vec2(0.06711056, 0.00583715))) + uSub * 0.61803398875);
}
vec2 r2seq(vec2 p, float k) {
  vec2 a = p + k * vec2(13.71, 7.37), b = p.yx * vec2(1.0, -1.0) + k * vec2(5.31, 17.93) + 41.0;
  vec2 u = vec2(dot(a, vec2(0.06711056, 0.00583715)), dot(b, vec2(0.06711056, 0.00583715)));
  return fract(52.9829189 * fract(u) + uSub * vec2(0.7548776662, 0.5698402910));
}
/** 二维高斯微表面斜率 */
vec2 slope2(vec2 p, float k, float rough) {
  vec2 u = r2seq(p, k);
  float a = u.x * 2.0 * PI;
  return vec2(cos(a), sin(a)) * rough * sqrt(-log(1.0 - u.y * 0.985));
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

/** 色彩波前：与墨滴落点的距离场 + 颜料撕裂噪声。返回值 >0 为圈内（米） */
export const WAVE = /* glsl */ `
uniform vec4 uWave;
uniform float uWaveSoft;

float waveCoarse(vec3 P) {
  if (uWave.w > 400.0) return 400.0;
  if (uWave.w < 0.0) return -400.0;
  vec3 d = P - uWave.xyz;
  return uWave.w - length(d);
}
float ridge(float n) { n = 1.0 - abs(2.0 * n - 1.0); return n * n; }
/**
 * 被撕开的边界：大瓣定轮廓，沿放射方向拉长的裂口定走势，三维脊状噪声把边缘咬碎。
 * 边界附近的零线会断成许多孤岛——圈外先烧穿几个洞，圈内还剩几片没烧完的纸。
 */
float waveField(vec3 P) {
  if (uWave.w > 400.0) return 400.0;
  if (uWave.w < 0.0) return -400.0;
  vec3 d = P - uWave.xyz;
  float r = length(d);
  vec3 dir = d / max(r, 0.01);
  float R = uWave.w;
  float amp = 1.0 - exp(-R * 0.16);
  float big = noise3(dir * 2.6 + vec3(3.1, 7.7, 1.9)) - 0.5;
  float rip = ridge(noise3(dir * 7.5 + vec3(9.2, 1.4, r * 0.10)));
  float m = R * (1.0 + (0.30 * big + 0.30 * (rip * rip - 0.22)) * amp) - r;
  // 离边界远的地方不必算细节
  if (abs(m) > 5.0) return m;
  float n0 = noise3(P * 1.15 + 2.7), n1 = ridge(noise3(P * 2.9 + 8.1)), n2 = ridge(noise3(P * 7.3 + 1.7)), n3 = noise3(P * 19.0);
  m += ((n0 - 0.5) * 2.0 + (n1 - 0.32) * 1.35 + (n2 - 0.32) * 0.55 * (0.4 + n1) + (n3 - 0.5) * 0.16) * amp;
  return m;
}
`;
