import {V3} from '../world/math';
import {Rng, hash} from '../world/rng';
import {NEON} from '../world/world';
import {T} from './timeline';

/** 最后一击的焰火：12 枚，第一批与 T.finale 的底鼓同帧起爆 */
export interface Shell {p: V3; t: number; col: V3; r: number}
export const SHELLS: Shell[] = (() => {
  const mk = (x: number, y: number, z: number, dt: number, col: V3, r: number): Shell => ({p: [x, y, z], t: T.finale + dt, col, r});
  const gold: V3 = [1, 0.5, 0.14];
  const red: V3 = [1, 0.06, 0.08];
  const mag: V3 = [1, 0.08, 0.5];
  const cyan: V3 = [0.1, 0.65, 1];
  const vio: V3 = [0.42, 0.14, 1];
  const grn: V3 = [0.16, 1, 0.42];
  return [
    mk(8, 226, -300, 0, gold, 62), mk(116, 208, -310, 0, red, 50), mk(-46, 196, -330, 0.02, mag, 46),
    mk(196, 184, -360, 0.10, cyan, 48), mk(66, 262, -330, 0.13, vio, 54), mk(-200, 196, -350, 0.12, gold, 48),
    mk(-150, 250, -340, 0.2, red, 48), mk(150, 268, -350, 0.24, gold, 60), mk(260, 238, -360, 0.27, mag, 48),
    mk(-270, 236, -360, 0.29, cyan, 46), mk(26, 176, -420, 0.33, grn, 32), mk(-88, 286, -350, 0.31, gold, 44),
  ];
})();
/** 焰火照亮低云与雾 */
export const fireGlow = (t: number): number => {
  let e = 0;
  for (const s of SHELLS) if (t >= s.t) e += Math.exp(-(t - s.t) * 3.2) * (s.r / 50) * 0.32;
  return e;
};
export const STARS = {perShell: 118, segments: 9};

export const buildStars = (): {seed: Float32Array; idx: Float32Array; count: number} => {
  const n = SHELLS.length * STARS.perShell * STARS.segments;
  const seed = new Float32Array(n * 4);
  const idx = new Float32Array(n * 2);
  let k = 0;
  SHELLS.forEach((_, s) => {
    const rng = new Rng(9000 + s * 31);
    for (let i = 0; i < STARS.perShell; i++) {
      // 斐波那契球面 + 轻微扰动：星点分布均匀，才像真的礼花弹
      const z = (i + 0.5) / STARS.perShell;
      const a = (i * 0.61803398875 + rng.f() * 0.02) % 1;
      const q = [Math.min(1, Math.max(0, z + (rng.f() - 0.5) * 0.012)), a, rng.f(), rng.f()];
      for (let j = 0; j < STARS.segments; j++) {
        seed.set(q, k * 4);
        idx.set([s, j], k * 2);
        k++;
      }
    }
  });
  return {seed, idx, count: n};
};

/** 楼顶激光 */
export interface Beam {o: V3; yaw: number; pitch: number; sweep: number; col: V3; group: number; len: number}
export const BEAMS: Beam[] = (() => {
  const out: Beam[] = [];
  const src: V3[] = [[-96, 240, -296], [62, 198, -246], [-176, 193, -262], [206, 214, -262], [100, 166, -226], [-36, 105, -240], [-134, 124, -300], [36, 118, -146]];
  src.forEach((o, i) => {
    for (let k = 0; k < 3; k++) {
      out.push({
        o, yaw: (hash(i, k, 5) - 0.5) * 2.0, pitch: 0.16 + 0.5 * hash(i, k, 9), sweep: (hash(i, k, 11) - 0.5) * 1.1,
        col: k === 0 ? NEON.green : k === 1 ? NEON.cyan : i % 2 ? NEON.magenta : NEON.blue, group: 1 + ((i + k) % 2), len: 560,
      });
    }
  });
  return out;
})();
