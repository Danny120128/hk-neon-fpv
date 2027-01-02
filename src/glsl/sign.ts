import {COMMON, VOLUME, WAVE} from './common';

export const SIGN_VERT = /* glsl */ `
precision highp float;
precision highp int;
in vec3 position;
in vec3 normal;
in vec2 uv;
in vec4 aA;
in vec3 aCol;
in vec3 aCol2;
in vec4 aLoc;
uniform mat4 modelMatrix;
uniform mat4 uVP;
out vec3 vP;
out vec3 vN;
out vec2 vUv;
out vec2 vL;
flat out vec4 vA;
flat out vec3 vCol;
flat out vec3 vPanel;
flat out vec2 vHalf;
void main() {
  vec4 w = modelMatrix * vec4(position, 1.0);
  vP = w.xyz;
  vN = mat3(modelMatrix) * normal;
  vUv = uv;
  vL = aLoc.xy;
  vA = aA;
  vCol = aCol;
  vPanel = aCol2 * aCol2 * (aCol2 * 0.305306 + 0.682171) + aCol2 * 0.012523;
  vHalf = aLoc.zw;
  gl_Position = uVP * w;
}`;

/**
 * 霓虹招牌：
 *   layer 0  面板（锈迹/亚克力灯箱/LED 点阵）+ 边框灯管
 *   layer 1  贴在面板上的字身，以及灯管打在面板上的辉光
 *   layer 2  离面板 7.5cm 悬空的灯管本体，视差与遮挡都是真实几何
 */
export const SIGN_FRAG = /* glsl */ `
${COMMON}
${VOLUME}
${WAVE}
uniform sampler2D uAtlas;
uniform sampler2D uSignTex;
uniform float uMirror;
uniform float uPix;
uniform float uPxScale;
uniform float uBeat;
in vec3 vP;
in vec3 vN;
in vec2 vUv;
in vec2 vL;
flat in vec4 vA;
flat in vec3 vCol;
flat in vec3 vPanel;
flat in vec2 vHalf;
layout(location = 0) out vec4 oC;
layout(location = 1) out vec4 oG;

void emit(vec3 col, vec3 N, float tone, float glow) {
  float dist = distance(vP, uEye);
  if (uMirror > 0.5) {
    if (vP.y < 0.0) discard;
    oC = vec4(mix(vec3(tone * 0.8), col, smoothstep(-0.6, 0.6, waveCoarse(vP))), dist);
    oG = vec4(0.0);
    return;
  }
  oC = vec4(col, tone);
  oG = vec4(octEnc(N), dist, glow);
}
float sdBox(vec2 p, vec2 b) {
  vec2 q = abs(p) - b;
  return length(max(q, 0.0)) + min(max(q.x, q.y), 0.0);
}
/** 灯管截面：芯白、边缘回到气体本色；窄于一个像素时保持总能量。px 是 1080p 的一个像素，4K 下灯管才不会变细 */
vec4 tube(float d, float r, float px, vec3 c, float I) {
  float w = max(r, px * 0.75);
  float x = d / w;
  float core = exp(-x * x * 1.7);
  float k = core * r / w;
  vec3 hot = mix(c, vec3(1.0), 0.62 * smoothstep(0.55, 1.0, core) * sat(r / (px * 0.9)));
  return vec4(hot * I * (0.35 + 0.65 * core), smoothstep(1.35, 0.75, x) * min(1.0, r / w * 1.3));
}

void main() {
  int layer = int(vA.y + 0.5), style = int(vA.z + 0.5);
  float em = vA.w, id = vA.x;
  float I = texelFetch(uSignTex, ivec2(int(id + 0.5), 0), 0).r;
  vec3 N = normalize(vN);
  vec3 V = normalize(uEye - vP);
  float nv = abs(dot(N, V));
  float dist = distance(vP, uEye);
  float px = dist * uPix / max(nv, 0.2), px1 = px * uPxScale;
  float seed = h1(id * 1.37 + 0.5);

  if (layer == 0) {
    vec2 b = vHalf;
    float edge = -sdBox(vL, b);
    // 招牌常常是侧着对镜头的：垂直于边框的方向上，一个像素到底盖住多宽，直接问屏幕导数。
    // 用统一的下限去估，侧面看过去的包边和灯管就会细到时有时无
    float ex = max(length(vec2(dFdx(edge), dFdy(edge))), dist * uPix), ex1 = ex * uPxScale;
    vec3 E, L, Lc;
    lightAt(vP + N * 0.2, N, E, L, Lc);
    E += uAmb;
    float grime = fbm2(vL * 1.6 + seed * 40.0);
    float streak = vnoise(vec2(vL.x * 9.0 + seed * 50.0, vL.y * 0.5));
    if (style == 2 || style == 3) {
      // 亚克力灯箱：内部几支竖/横灯管透出来的不均匀
      float bays = max(1.0, floor(b.x * 2.0 / 0.55 + 0.5));
      float t1 = abs(fract((vL.x / b.x * 0.5 + 0.5) * bays) - 0.5) * 2.0;
      float even = mix(1.0, 0.68, t1 * t1) * smoothstep(-0.02, 0.22, edge);
      vec3 base = style == 2 ? mix(vec3(1.0, 0.93, 0.8), vCol, 0.1) : vCol * 0.55 + 0.004;
      vec3 c = base * I * 1.55 * even * (0.72 + 0.4 * grime) * mix(1.0, 0.7, smoothstep(0.55, 0.9, streak));
      float rim = smoothstep(0.075 + ex, 0.075 - ex, edge);
      c = mix(c, vPanel * E * 1.2 + vec3(0.02), rim);
      c = mix(c * 0.02 + vPanel * E * 0.6, c, sat(I * 3.0));
      if (style == 2) c += vCol * I * 2.6 * smoothstep(0.035 + ex1, 0.0, abs(edge - 0.13)) * min(1.0, 0.035 / ex1 + 0.35) * 0.6;
      emit(c, N, mix(0.92, 0.25, rim), 0.6);
      return;
    }
    if (style == 5) {
      vec2 g = fract(vL / 0.05) - 0.5;
      float dot1 = smoothstep(0.42, 0.3, length(g));
      emit(vPanel * 0.3 + vCol * 0.015 * dot1 + vec3(0.002), N, 0.12, 0.3);
      return;
    }
    // 铁皮底板 + 两圈边框灯管
    vec3 alb = vPanel * (0.5 + 0.9 * grime);
    float rust = smoothstep(0.6, 0.85, fbm2(vL * 2.7 + seed * 91.0) + 0.25 * smoothstep(0.2, 0.0, edge));
    alb = mix(alb, vec3(0.1, 0.036, 0.014), rust * 0.7);
    vec3 H = normalize(L + V);
    vec3 c = alb * E * 0.7 + Lc * pow(max(dot(N, H), 0.0), 40.0) * 0.22;
    float ring = abs(edge - 0.085);
    float ring2 = abs(edge - 0.155);
    bool bulbs = seed > 0.7 && min(b.x, b.y) > 0.55;
    float r = 0.0135;
    vec4 t1 = tube(ring, r, ex1, vCol, I * 7.5);
    float glow = exp(-ring / 0.05) * 0.8 + exp(-abs(edge - 0.1) / 0.24) * 0.2;
    if (bulbs) {
      // 跑马灯泡：沿周长排布，按半拍跳格
      float per = abs(vL.x) * b.y > abs(vL.y) * b.x ? vL.y : vL.x + 50.0;
      float n = per / 0.17;
      float on = step(0.5, fract((floor(n) + floor(uBeat * 4.0)) / 3.0 + 0.1));
      vec2 q = vec2((fract(n) - 0.5) * 0.17, edge - 0.17);
      float dd = length(q);
      vec3 warm = vec3(1.0, 0.62, 0.22);
      c += warm * I * on * (9.0 * smoothstep(0.036 + px1, 0.018, dd) * min(1.0, 0.03 / px1) + 0.35 * exp(-dd / 0.05));
      glow *= 0.8;
    } else {
      vec4 t2 = tube(ring2, r * 0.8, ex1, vCol, I * 4.0);
      c = mix(c, t2.rgb, t2.a);
    }
    c += vCol * I * glow * (0.35 + 6.0 * lum(alb));
    c = mix(c, t1.rgb, t1.a);
    float ink = smoothstep(0.02 + ex1, 0.006, abs(edge - 0.1)) + 0.55 * smoothstep(0.015 + ex1, 0.004, abs(edge - 0.16));
    emit(c, N, sat(0.86 - 0.7 * ink - 0.16 * grime), 0.35);
    return;
  }

  float sd = (texture(uAtlas, vUv).r - 0.5) * 0.28 * em;
  float aa = max(px * 0.7, 0.0015 * em);
  if (style == 5) {
    vec2 cell = vec2(0.032);
    vec2 g = fract(vL / cell) - 0.5;
    float on = smoothstep(-0.004, 0.006, sd);
    float dt = mix(smoothstep(0.5, 0.22, length(g)), 0.5, smoothstep(0.006, 0.02, px));
    if (on < 0.02) discard;
    emit(vCol * I * 7.0 * dt * on, N, mix(0.12, 0.85, on), 0.0);
    return;
  }
  if (style == 2 || style == 3) {
    float a = smoothstep(-aa, aa, sd);
    if (ign(gl_FragCoord.xy, 7.0) >= a) discard;
    vec3 c = style == 2 ? (vCol * 0.62 + 0.004) * I * 1.35 : mix(vCol, vec3(1.0, 0.96, 0.9), 0.75) * I * 2.3;
    vec3 E, L, Lc;
    lightAt(vP + N * 0.2, N, E, L, Lc);
    c = max(c, vCol * E * 0.08);
    emit(c, N, style == 2 ? 0.1 : 0.98, 0.6);
    return;
  }
  if (layer == 1) {
    // 字身铁皮（褪色油漆）+ 灯管打在底板上的柔光
    float body = smoothstep(-aa, aa, sd - 0.012 * em);
    vec3 E, L, Lc;
    lightAt(vP + N * 0.2, N, E, L, Lc);
    float grime = fbm2(vL * 3.1 + seed * 11.0);
    vec3 paint = mix(vPanel * 0.6, vCol * 0.3 + 0.02, 0.85) * (0.4 + 0.7 * grime);
    float ad = abs(sd);
    vec3 g = vCol * I * (exp(-ad / (0.045 * em + 0.012)) * 1.15 + exp(-ad / (0.16 * em)) * 0.42);
    vec3 c = mix(vPanel * (0.5 + 0.9 * grime) * (E + uAmb) * 0.7, paint * (E + uAmb) * 1.1, body);
    c += g * mix(0.26, 0.75, body);
    float fade = smoothstep(0.0, 0.04, min(min(vUv.x, vUv.y), 1.0));
    float a = max(body, sat(exp(-max(-sd, 0.0) / (0.09 * em)) * 1.35 * fade - 0.12) * sat(I));
    if (ign(gl_FragCoord.xy, 7.0) >= a) discard;
    float ink = smoothstep(0.011 * em + aa, 0.004 * em, abs(sd));
    emit(c, N, mix(0.86, 0.6, body) * (1.0 - 0.9 * ink), 0.35);
    return;
  }
  // 悬空灯管
  vec4 t;
  float inkw;
  if (style == 1) {
    // 单管字：整笔发光，笔画中线最亮
    float x = smoothstep(-0.008 * em, 0.05 * em, sd);
    float a = smoothstep(-aa - 0.006 * em, aa, sd);
    t = vec4(mix(vCol, vec3(1.0), 0.6 * x * x) * I * (2.2 + 5.2 * x), a);
    inkw = a;
  } else {
    float r = max(0.016 * em, 0.012);
    t = tube(abs(sd - 0.004 * em), r, px1, vCol, I * 9.0);
    // 空心架招牌再补一圈内描边，远看笔画更饱满
    if (style == 4) {
      vec4 t2 = tube(abs(sd - 0.052 * em), r * 0.85, px1, vCol, I * 6.5);
      if (t2.a > t.a) t = t2;
    }
    inkw = t.a;
  }
  if (ign(gl_FragCoord.xy, 9.0) >= t.a) discard;
  vec3 dead = vec3(0.05, 0.055, 0.06);
  emit(mix(dead, t.rgb, sat(I * 4.0)), N, 0.06, 0.0);
}`;
