const HEAD = /* glsl */ `
precision highp float;
precision highp int;
precision highp sampler2D;
in vec2 vUv;
layout(location = 0) out vec4 o;
`;

/** 子帧直接按 1/N 加进 32 位浮点累积缓冲 */
export const ACCUM_FRAG = /* glsl */ `
precision highp float;
precision highp sampler2D;
in vec2 vUv;
uniform sampler2D tA;
uniform sampler2D tB;
uniform float uWeight;
layout(location = 0) out vec4 o0;
layout(location = 1) out vec4 o1;
void main() {
  vec4 a = texelFetch(tA, ivec2(gl_FragCoord.xy), 0);
  vec4 b = texelFetch(tB, ivec2(gl_FragCoord.xy), 0);
  // 单个子帧内的极端高光限幅，避免"萤火虫"噪点；上限远高于白点，不影响光轨亮度
  a.rgb = min(max(a.rgb, 0.0), vec3(90.0));
  if (any(isnan(a)) || any(isinf(a))) a = vec4(0.0, 0.0, 0.0, 1.0);
  if (any(isnan(b)) || any(isinf(b))) b = vec4(0.0);
  o0 = a * uWeight;
  o1 = b * uWeight;
}`;

/** 高于 1080p 时先把画面还原到 1080p 的像素格，光晕与拉丝从这里起步：半径、强度都与 1080p 出片完全相同 */
export const FIT_FRAG = /* glsl */ `
${HEAD}
uniform sampler2D tA;
uniform vec2 uTexel;     // 一个输出像素的四分之一
void main() {
  o = 0.25 * (textureLod(tA, vUv + uTexel, 0.0) + textureLod(tA, vUv - uTexel, 0.0)
            + textureLod(tA, vUv + vec2(uTexel.x, -uTexel.y), 0.0) + textureLod(tA, vUv + vec2(-uTexel.x, uTexel.y), 0.0));
}`;

/** 13 点下采样（首级带 Karis 加权压制闪点） */
export const DOWN_FRAG = /* glsl */ `
${HEAD}
uniform sampler2D tA;
uniform vec2 uTexel;
uniform float uFirst;
uniform float uThresh;
vec3 s(vec2 d) {
  vec3 c = textureLod(tA, vUv + d * uTexel, 0.0).rgb;
  if (uFirst > 0.5) {
    float l = max(c.r, max(c.g, c.b));
    c *= smoothstep(uThresh * 0.25, uThresh * 1.6, l) * 0.94 + 0.06;
  }
  return c;
}
float kw(vec3 c) { return uFirst > 0.5 ? 1.0 / (1.0 + max(c.r, max(c.g, c.b)) * 0.18) : 1.0; }
void main() {
  vec3 a = s(vec2(-2, 2)), b = s(vec2(0, 2)), c = s(vec2(2, 2));
  vec3 d = s(vec2(-2, 0)), e = s(vec2(0, 0)), f = s(vec2(2, 0));
  vec3 g = s(vec2(-2, -2)), h = s(vec2(0, -2)), i = s(vec2(2, -2));
  vec3 j = s(vec2(-1, 1)), k = s(vec2(1, 1)), l = s(vec2(-1, -1)), m = s(vec2(1, -1));
  vec3 g0 = (j + k + l + m) * 0.25, g1 = (a + b + d + e) * 0.25, g2 = (b + c + e + f) * 0.25, g3 = (d + e + g + h) * 0.25, g4 = (e + f + h + i) * 0.25;
  float w0 = 0.5 * kw(g0), w1 = 0.125 * kw(g1), w2 = 0.125 * kw(g2), w3 = 0.125 * kw(g3), w4 = 0.125 * kw(g4);
  o = vec4((g0 * w0 + g1 * w1 + g2 * w2 + g3 * w3 + g4 * w4) / (w0 + w1 + w2 + w3 + w4), 1.0);
}`;

/** 9 点帐篷上采样，与同级下采样结果混合 */
export const UP_FRAG = /* glsl */ `
${HEAD}
uniform sampler2D tA;
uniform sampler2D tB;
uniform vec2 uTexel;
uniform float uMix;
uniform vec3 uTint;
void main() {
  vec3 c = vec3(0.0);
  for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) {
    float w = (x == 0 ? 2.0 : 1.0) * (y == 0 ? 2.0 : 1.0) / 16.0;
    c += textureLod(tA, vUv + vec2(x, y) * uTexel, 0.0).rgb * w;
  }
  o = vec4(textureLod(tB, vUv, 0.0).rgb + c * uTint * uMix, 1.0);
}`;

export const FINAL_FRAG = /* glsl */ `
${HEAD}
uniform sampler2D tHdr;
uniform sampler2D tSk;
uniform sampler2D tBloom;
uniform sampler2D tStreak;
uniform sampler2D uNoise;
uniform vec2 uRes;
uniform float uPxScale;
uniform float uExposure;
uniform float uBloom;
uniform float uFrame;
uniform float uGrain;
uniform float uVig;
uniform float uCa;
uniform float uLinearOut;
uniform float uFlash;
uniform float uStreak;
uniform float uContrast;
uniform vec4 uHalo;   // 八分音的广角边缘微光晕：颜色（已乘强度）+ 光晕中心的画面高度

vec3 aces(vec3 x) {
  return clamp((x * (2.51 * x + 0.03)) / (x * (2.43 * x + 0.59) + 0.14), 0.0, 1.0);
}
float aces1(float x) { return clamp((x * (2.51 * x + 0.03)) / (x * (2.43 * x + 0.59) + 0.14), 0.0, 1.0); }
/** 逐通道 ACES 会把纯红霓虹推成橙粉；与保色相版本混合，芯部仍然烧白 */
vec3 tonemap(vec3 c) {
  float m = max(c.r, max(c.g, c.b)) + 1e-5;
  vec3 hue = c / m;
  float tm = aces1(m);
  float white = smoothstep(2.2, 16.0, m);
  vec3 keep = mix(hue, vec3(1.0), white * 0.85) * tm;
  return mix(aces(c), keep, 0.62);
}
vec3 oetf(vec3 c) {
  return mix(c * 12.92, 1.055 * pow(max(c, vec3(0.0031308)), vec3(1.0 / 2.4)) - 0.055, step(0.0031308, c));
}
uint pcg(uint v) { uint s = v * 747796405u + 2891336453u; uint w = ((s >> ((s >> 28u) + 4u)) ^ s) * 277803737u; return (w >> 22u) ^ w; }
float rnd(ivec2 p, uint k) { return float(pcg(uint(p.x) + pcg(uint(p.y) + pcg(uint(uFrame) * 7u + k))) & 0xffffffu) / 16777216.0; }

/** 三次 B 样条放大：光晕缓冲在 4K 里要放大四倍，双线性会在小灯周围留下菱形 */
vec3 soft(sampler2D t, vec2 uv) {
  if (uPxScale < 1.01) return textureLod(t, uv, 0.0).rgb;
  vec2 n = vec2(textureSize(t, 0)), p = uv * n - 0.5, f = fract(p), e = 1.0 - f;
  vec2 w0 = e * e * e / 6.0, w1 = (4.0 - 6.0 * f * f + 3.0 * f * f * f) / 6.0, w3 = f * f * f / 6.0, g0 = w0 + w1, g1 = 1.0 - g0;
  vec2 a = (floor(p) - 0.5 + w1 / g0) / n, b = (floor(p) + 1.5 + w3 / g1) / n;
  return (textureLod(t, a, 0.0).rgb * g0.x + textureLod(t, vec2(b.x, a.y), 0.0).rgb * g1.x) * g0.y
       + (textureLod(t, vec2(a.x, b.y), 0.0).rgb * g0.x + textureLod(t, b, 0.0).rgb * g1.x) * g1.y;
}
/** 胶片颗粒：颗粒大小按画面高度走。4K 里一粒占四个像素，粒与粒之间平滑过渡，放大看也不是方块 */
float grain(uint k) {
  float s = max(uPxScale, 0.35);
  vec2 p = gl_FragCoord.xy / s - 0.5, f = s > 1.01 ? fract(p) : vec2(0.0);
  ivec2 i = s > 1.01 ? ivec2(floor(p)) : ivec2(gl_FragCoord.xy / s);
  if (s <= 1.01) return rnd(i, k) - 0.5;
  vec4 w = vec4((1.0 - f.x) * (1.0 - f.y), f.x * (1.0 - f.y), (1.0 - f.x) * f.y, f.x * f.y);
  vec4 g = vec4(rnd(i, k), rnd(i + ivec2(1, 0), k), rnd(i + ivec2(0, 1), k), rnd(i + ivec2(1), k)) - 0.5;
  return dot(g, w) / length(w); // 除以权重的模长，插值之后颗粒的强弱不变
}

void main() {
  vec2 q = vUv - 0.5;
  float r2 = dot(q * vec2(uRes.x / uRes.y, 1.0), q * vec2(uRes.x / uRes.y, 1.0));
  vec2 ca = q * r2 * uCa;
  // 横向色差：从蓝端到红端连续取样，边缘的细灯晕开成一小段柔和的光谱。
  // 只在红、绿、蓝三个位置各取一点的话，线条会裂成三个硬重影，4K 下像彩色条纹
  vec3 hdr = vec3(0.0), ws = vec3(0.0);
  for (int i = 0; i < 9; i++) {
    float x = float(i) / 4.0 - 1.0;
    vec3 w = max(1.0 - abs(x - vec3(0.6, 0.0, -0.6)) / 0.65, 0.0);
    hdr += textureLod(tHdr, vUv + ca * x, 0.0).rgb * w;
    ws += w;
  }
  hdr /= ws;
  vec3 bl = vec3(soft(tBloom, vUv + ca * 0.6).r, soft(tBloom, vUv).g, soft(tBloom, vUv - ca * 0.6).b);
  vec3 st = soft(tStreak, vUv);
  hdr = hdr + bl * uBloom + st * vec3(0.30, 0.34, 0.42) * uStreak;
  hdr *= uExposure * (1.0 + uFlash);
  // 镜头暗角只压彩色世界，画纸有自己的暗部
  hdr *= 1.0 - uVig * smoothstep(0.12, 0.95, r2);
  // 光波起拍的一瞬，广角镜头左右边缘各泛起一抹微光；很淡，只在暗部看得出来
  float ed = smoothstep(0.46, 1.04, abs(q.x) * 2.0), eh = (vUv.y - uHalo.w) / 0.36;
  hdr += uHalo.rgb * ed * ed * (0.25 + 0.75 * exp(-eh * eh));
  // 以 18% 灰为支点的对数反差：暗部沉下去，灯火不动
  hdr = pow(max(hdr, 0.0) / 0.18, vec3(uContrast)) * 0.18;
  vec3 c = tonemap(hdr);
  vec3 sk = textureLod(tSk, vUv, 0.0).rgb;
  // 颜料盖在纸上：越亮的颜色越不透明，灰阶画纸不会把它冲淡成粉彩
  c += sk * (1.0 - 0.88 * max(c.r, max(c.g, c.b)));
  if (uLinearOut > 0.5) { o = vec4(c, 1.0); return; }
  c = oetf(clamp(c, 0.0, 1.0));
  // 胶片颗粒：中间调最明显
  float g = grain(1u) + grain(2u);
  float l = dot(c, vec3(0.3, 0.6, 0.1));
  c += g * uGrain * (0.35 + 1.3 * l * (1.0 - l) * 2.0);
  c += (rnd(ivec2(gl_FragCoord.xy), 3u) - 0.5) / 255.0;
  o = vec4(clamp(c, 0.0, 1.0), 1.0);
}`;

/** 变形宽银幕镜头的横向拉丝（只对极亮的点起作用） */
export const STREAK_FRAG = /* glsl */ `
${HEAD}
uniform sampler2D tA;
uniform vec2 uTexel;
uniform float uFirst;
void main() {
  vec3 c = vec3(0.0);
  float ws = 0.0;
  for (int i = -4; i <= 4; i++) {
    float w = exp(-float(i * i) * 0.16);
    vec3 s = textureLod(tA, vUv + vec2(float(i) * uTexel.x, 0.0), 0.0).rgb;
    if (uFirst > 0.5) s = min(max(s - 5.0, 0.0), vec3(7.0));
    c += s * w;
    ws += w;
  }
  o = vec4(c / ws, 1.0);
}`;
