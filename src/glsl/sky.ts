/** 雨夜低云：被城市灯光从底下照亮。镜像通道与主画面共用。 */
export const SKY = /* glsl */ `
uniform vec4 uSky; // x 城市辉光强度  y 云亮度  z 节拍闪光  w 云漂移时间
uniform vec4 uKow; // 九龙：x 通电半径 y 天空辉光 z 探照灯

/**
 * 底色是深邃的午夜靛蓝，云层也只比它亮一点点。城市的洋红与暖金只留在低云的底面：
 * 按云底到城区的距离衰减，越厚的云接得越多，楼群正上方才看得出来。
 */
vec3 sky(vec3 d, vec3 eye) {
  float y = max(d.y, 0.0);
  float isl = smoothstep(0.0, 0.45, d.z); // 1 = 回望港岛
  vec3 zen = vec3(0.0014, 0.0034, 0.0140);
  vec3 hor = mix(vec3(0.0085, 0.0170, 0.0460), vec3(0.0150, 0.0200, 0.0520), sat(d.z * 0.6 + 0.4));
  vec3 c = mix(hor * uSky.x, zen, pow(y, 0.36));
  if (d.y > 0.004) {
    float k = (330.0 - eye.y) / max(d.y, 0.02);
    vec2 q = eye.xz + d.xz * k;
    float far = exp(-k * 0.00042);
    vec2 w = vec2(uSky.w * 5.0, uSky.w * 2.0);
    // 贴近地平线时，一个像素就跨过好几团云：先收掉小团，再收掉大团，换成平均值，远处只剩一层均匀的薄云
    float f = mix(0.5, fbm2(q * 0.0042 + w * 0.0042), smoothstep(0.042, 0.110, d.y));
    float g = mix(0.5, fbm2(q * 0.0135 + 7.0 - w * 0.006 + f * 1.4), smoothstep(0.050, 0.150, d.y));
    float dens = smoothstep(0.34, 0.78, f * 0.62 + g * 0.42);
    // 云体：靛蓝，靠厚薄分层
    vec3 body = mix(vec3(0.0050, 0.0110, 0.0420), vec3(0.0105, 0.0215, 0.0740), smoothstep(0.30, 0.70, g));
    c += body * dens * (0.45 + 0.55 * far) * (1.0 + 0.35 * uSky.z) * uSky.y;
    // 云底：城市漫反射
    float L = exp(-length((q - vec2(0.0, -230.0)) * vec2(0.8, 1.0)) / 300.0);
    vec3 glow = mix(vec3(0.120, 0.020, 0.062), vec3(0.140, 0.066, 0.024), smoothstep(0.36, 0.64, g));
    // 只有最低最厚的那一团团云底接得到，而且抬头越高越看不见
    float low = pow(dens, 2.6) * smoothstep(0.92, 0.25, d.y);
    c += glow * low * L * (0.26 + 0.34 * uSky.z) * far * uSky.y * mix(1.0, 0.70, isl);
    if (uKow.y > 0.0) {
      // 对岸通电后，九龙上空的云底也接到一点
      float L2 = exp(-length((q - vec2(-30.0, -1150.0)) * vec2(0.55, 1.0)) / 420.0);
      c += mix(vec3(0.120, 0.022, 0.066), vec3(0.140, 0.070, 0.030), smoothstep(0.40, 0.66, g)) * low * 0.22 * L2 * (1.0 + 0.3 * uSky.z) * uKow.y;
    }
    c *= mix(1.0, 0.74 + 0.38 * g, far);
  }
  // 贴着天际线的一圈：山后与楼后的城市散射光，靛蓝里透一点点暖
  c += mix(vec3(0.0190, 0.0180, 0.0400), vec3(0.0070, 0.0140, 0.0460), sat(y * 3.0)) * exp(-y * 3.4) * uSky.x * isl;
  c += vec3(0.030, 0.021, 0.030) * uKow.y * exp(-y * 9.0) * sat(0.35 - d.z);
  return c;
}
`;
