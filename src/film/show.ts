import {V3} from '../world/math';
import {Rng, hash} from '../world/rng';
import {NEON} from '../world/world';
import {BPM, T} from './timeline';

/**
 * 最后一击的焰火。第一批三枚与 T.finale 的底鼓同帧起爆，其余按十六分音符（0.163s）跟进。
 * kind：0 牡丹（双层花芯）  1 金色垂柳（长尾下坠）  2 棕榈（少而粗的枝条）
 */
export interface Shell {p: V3; t: number; col: V3; r: number; kind: number; core: V3}
export const SHELLS: Shell[] = (() => {
  const S = 60 / BPM / 4;
  const mk = (x: number, y: number, z: number, step: number, col: V3, r: number, kind = 0, core: V3 = [1, 0.8, 0.5]): Shell => ({p: [x, y, z], t: T.finale + step * S, col, r, kind, core});
  const gold: V3 = [1, 0.46, 0.11];
  const red: V3 = [1, 0.05, 0.07];
  const mag: V3 = [1, 0.07, 0.46];
  const cyan: V3 = [0.08, 0.6, 1];
  const vio: V3 = [0.40, 0.12, 1];
  const grn: V3 = [0.14, 1, 0.42];
  return [
    mk(34, 252, -330, 0, gold, 96, 1), mk(-158, 234, -340, 0, red, 66, 0, cyan), mk(186, 226, -350, 0, mag, 60, 0, gold),
    mk(-62, 280, -350, 1, cyan, 50, 0, mag), mk(118, 284, -360, 1, vio, 46, 0, gold),
    mk(-256, 196, -360, 2, gold, 52, 2), mk(262, 272, -370, 2, red, 44, 2), mk(-116, 184, -380, 2, mag, 30, 0, cyan),
    mk(98, 190, -390, 3, cyan, 32, 0, red), mk(-228, 280, -360, 3, vio, 40, 0, gold), mk(272, 176, -390, 3, grn, 30, 0, gold), mk(-12, 188, -410, 3, red, 28, 0, gold),
  ];
})();
/** 焰火照亮低云与雾 */
export const fireGlow = (t: number): number => {
  let e = 0;
  for (const s of SHELLS) if (t >= s.t) e += Math.exp(-(t - s.t) * 3.2) * (s.r / 50) * 0.32;
  return e;
};
export const STARS = {perShell: 170, segments: 10};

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
  // 九龙沿岸的探照灯：冲出海堤的重拍齐射，照亮整片海面
  for (let i = 0; i < 18; i++) {
    const x = -640 + i * 74 + (hash(i, 21) - 0.5) * 30;
    const col = i % 3 === 0 ? NEON.cyan : i % 3 === 1 ? NEON.magenta : NEON.blue;
    out.push({o: [x, 34 + 40 * hash(i, 23), -1185], yaw: (hash(i, 25) - 0.5) * 1.3, pitch: 0.62 + 0.62 * hash(i, 27), sweep: (hash(i, 29) - 0.5) * 0.9, col, group: 3, len: 620});
  }
  return out;
})();
