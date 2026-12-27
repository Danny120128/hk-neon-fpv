import * as THREE from 'three';
import {Rng} from '../world/rng';

/** 256² 固定种子噪声：R 白噪声，G 为 R 平移 (37,17)（供 3D 噪声插值），B 平滑颗粒，A 高频颗粒 */
export const makeNoise = (): THREE.DataTexture => {
  const N = 256;
  const rng = new Rng(0x48304b31);
  const r = new Uint8Array(N * N);
  for (let i = 0; i < r.length; i++) r[i] = Math.floor(rng.f() * 256);
  const white = new Float32Array(N * N);
  for (let i = 0; i < white.length; i++) white[i] = rng.f();
  const at = (a: Float32Array, x: number, y: number): number => a[((y + N) % N) * N + ((x + N) % N)];
  const blur = (a: Float32Array): Float32Array => {
    const o = new Float32Array(N * N);
    for (let y = 0; y < N; y++) {
      for (let x = 0; x < N; x++) {
        o[y * N + x] = (at(a, x, y) * 4 + 2 * (at(a, x - 1, y) + at(a, x + 1, y) + at(a, x, y - 1) + at(a, x, y + 1))
          + at(a, x - 1, y - 1) + at(a, x + 1, y - 1) + at(a, x - 1, y + 1) + at(a, x + 1, y + 1)) / 16;
      }
    }
    return o;
  };
  const stretch = (a: Float32Array): Float32Array => {
    let m = 0;
    for (const v of a) m += v;
    m /= a.length;
    let s = 0;
    for (const v of a) s += (v - m) ** 2;
    s = Math.sqrt(s / a.length);
    return a.map((v) => Math.min(1, Math.max(0, 0.5 + ((v - m) / s) * 0.19)));
  };
  const soft = stretch(blur(blur(blur(white))));
  const fine = stretch(blur(white));
  const data = new Uint8Array(N * N * 4);
  for (let y = 0; y < N; y++) {
    for (let x = 0; x < N; x++) {
      const i = (y * N + x) * 4;
      data[i] = r[y * N + x];
      data[i + 1] = r[((y + 17) % N) * N + ((x + 37) % N)];
      data[i + 2] = Math.round(soft[y * N + x] * 255);
      data[i + 3] = Math.round(fine[y * N + x] * 255);
    }
  }
  const t = new THREE.DataTexture(data, N, N, THREE.RGBAFormat, THREE.UnsignedByteType);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.magFilter = THREE.LinearFilter;
  t.generateMipmaps = true;
  t.needsUpdate = true;
  return t;
};
