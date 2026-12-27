/** 雨夜低云：被城市灯光从底下照亮。镜像通道与主画面共用。 */
export const SKY = /* glsl */ `
uniform vec4 uSky; // x 城市辉光强度  y 云亮度  z 节拍闪光  w 云漂移时间
uniform vec4 uKow; // 九龙：x 通电半径 y 天空辉光 z 探照灯

vec3 sky(vec3 d, vec3 eye) {
  float y = max(d.y, 0.0);
  vec3 zen = vec3(0.0035, 0.0065, 0.016);
  vec3 hor = mix(vec3(0.030, 0.030, 0.050), vec3(0.085, 0.040, 0.050), sat(d.z * 0.6 + 0.4));
  vec3 c = mix(hor * uSky.x, zen, pow(y, 0.38));
  // 回望港岛：天色从山脊后的紫灰光晕沉到墨蓝，云底只在楼群正上方被映亮
  float isl = smoothstep(0.0, 0.45, d.z);
  if (d.y > 0.004) {
    float k = (330.0 - eye.y) / max(d.y, 0.02);
    vec2 q = eye.xz + d.xz * k;
    float far = exp(-k * 0.00042);
    vec2 w = vec2(uSky.w * 5.0, uSky.w * 2.0);
    float f = fbm2(q * 0.0042 + w * 0.0042);
    float g = fbm2(q * 0.0135 + 7.0 - w * 0.006 + f * 1.4);
    float dens = smoothstep(0.34, 0.78, f * 0.62 + g * 0.42);
    float L = exp(-length((q - vec2(0.0, -230.0)) * vec2(0.8, 1.0)) / 430.0);
    vec3 warm = mix(vec3(0.17, 0.070, 0.045), vec3(0.075, 0.035, 0.12), smoothstep(0.35, 0.7, g));
    vec3 cool = mix(vec3(0.090, 0.036, 0.082), vec3(0.026, 0.036, 0.118), smoothstep(0.32, 0.62, g));
    c += mix(warm, cool, isl) * dens * (0.12 + 1.55 * L * (1.0 + uSky.z)) * far * uSky.y;
    if (uKow.y > 0.0) {
      // 对岸通电后，九龙上空的云底也被染亮
      float L2 = exp(-length((q - vec2(-30.0, -1250.0)) * vec2(0.55, 1.0)) / 560.0);
      vec3 tint = mix(vec3(0.26, 0.030, 0.11), vec3(0.055, 0.040, 0.20), smoothstep(0.40, 0.70, g));
      c += tint * pow(dens, 1.5) * 0.62 * L2 * (1.0 + 0.7 * uSky.z) * uKow.y;
    }
    c *= mix(1.0, 0.72 + 0.4 * g, far);
  }
  c = mix(c, c * vec3(0.62, 0.74, 1.0) + mix(vec3(0.062, 0.030, 0.056), vec3(0.018, 0.024, 0.066), sat(y * 2.4)) * exp(-y * 2.6) * uSky.x, isl);
  c += vec3(0.052, 0.020, 0.040) * uKow.y * exp(-y * 8.0) * sat(0.35 - d.z);
  return c;
}
`;
