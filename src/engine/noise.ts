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

/**
 * 64² 蓝噪声阈值图（void-and-cluster，固定种子）：相邻像素取到的随机数尽量不同，
 * 残余误差全落在最高频，看上去是细腻的胶片颗粒，不会像交错梯度噪声那样排成一道道网点。
 */
export const makeBlue = (): THREE.DataTexture => {
  const N = 64;
  const n = N * N;
  const R = 7;
  const ker = new Float64Array((2 * R + 1) ** 2);
  for (let y = -R; y <= R; y++) for (let x = -R; x <= R; x++) ker[(y + R) * (2 * R + 1) + x + R] = Math.exp(-(x * x + y * y) / (2 * 1.9 * 1.9));
  const e = new Float64Array(n);
  const on = new Uint8Array(n);
  const put = (i: number, s: 1 | -1): void => {
    on[i] = s > 0 ? 1 : 0;
    const cx = i % N;
    const cy = (i / N) | 0;
    let k = 0;
    for (let y = -R; y <= R; y++) {
      const row = ((cy + y + N) % N) * N;
      for (let x = -R; x <= R; x++) e[row + ((cx + x + N) % N)] += s * ker[k++];
    }
  };
  /** 空隙最大处（点最稀）与最拥挤处 */
  const pick = (void_: boolean): number => {
    let b = -1;
    let best = void_ ? Infinity : -Infinity;
    for (let i = 0; i < n; i++) if (void_ ? !on[i] && e[i] < best : on[i] && e[i] > best) { best = e[i]; b = i; }
    return b;
  };
  const rng = new Rng(0xb10e);
  const m = n / 10 | 0;
  for (let k = 0; k < m;) { const i = Math.floor(rng.f() * n); if (!on[i]) { put(i, 1); k++; } }
  for (let guard = 0; guard < n; guard++) {
    const a = pick(false);
    put(a, -1);
    const b = pick(true);
    put(b, 1);
    if (a === b) break;
  }
  const rank = new Float32Array(n);
  const start = on.slice();
  for (let k = m - 1; k >= 0; k--) { const i = pick(false); put(i, -1); rank[i] = k; }
  start.forEach((v, i) => { if (v) put(i, 1); });
  for (let k = m; k < n; k++) { const i = pick(true); put(i, 1); rank[i] = k; }
  const t = new THREE.DataTexture(rank.map((v) => (v + 0.5) / n), N, N, THREE.RedFormat, THREE.FloatType);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.minFilter = t.magFilter = THREE.NearestFilter;
  t.unpackAlignment = 1;
  t.needsUpdate = true;
  return t;
};
