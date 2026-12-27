import {V3} from '../world/math';
import {Rng, hash} from '../world/rng';
import {NEON} from '../world/world';
import {BPM, T} from './timeline';

/**
 * 最后一击的焰火。三枚大弹拖着火尾从海面升空，与 T.finale 的底鼓同帧起爆，其余按十六分音符（0.163s）跟进；
 * 更早的两枚踩在前面的十六分音上，到高潮时已经在下坠，天上才有新旧层次。
 * kind：0 菊花（双层花芯、带尾）  1 金色垂柳（长尾下坠）  2 棕榈（少而粗的枝条）  3 闪星（无尾，一明一灭地飘落）
 */
export interface Shell {p: V3; t: number; col: V3; r: number; kind: number; core: V3; /** 升空火尾的强度 */ rise: number}
export const SHELLS: Shell[] = (() => {
  const S = 60 / BPM / 4;
  const mk = (x: number, y: number, z: number, step: number, col: V3, r: number, kind = 0, core: V3 = [1, 0.8, 0.5], rise = 0): Shell => ({p: [x, y, z], t: T.finale + step * S, col, r, kind, core, rise});
  const gold: V3 = [1, 0.50, 0.14];
  const red: V3 = [1, 0.045, 0.06];
  const mag: V3 = [1, 0.06, 0.42];
  const cyan: V3 = [0.07, 0.52, 1];
  const vio: V3 = [0.42, 0.13, 1];
  const silver: V3 = [1, 0.86, 0.66];
  return [
    // 前奏：一枚大金柳先在高空散开，高潮时正垂到一半，托住后面盛开的菊花。中间偏右留给凌霄阁
    mk(122, 266, -352, -2, gold, 104, 1, gold, 0.8), mk(196, 170, -356, -3, red, 32, 0, gold, 0.4),
    mk(-46, 266, -336, 0, gold, 74, 0, red, 1), mk(-182, 238, -348, 0, red, 70, 0, cyan, 0.9), mk(252, 224, -356, 0, mag, 64, 0, gold, 0.9),
    mk(-112, 300, -372, 0.9, cyan, 46, 0, mag, 0.4), mk(214, 304, -374, 1.1, vio, 46, 0, gold, 0.4),
    mk(-290, 204, -362, 1.7, gold, 60, 2), mk(342, 278, -372, 1.5, gold, 60, 1), mk(-132, 184, -384, 1.8, silver, 38, 3), mk(-268, 290, -366, 2.2, vio, 44, 0, silver),
    mk(322, 176, -392, 2.4, red, 34, 2), mk(22, 196, -400, 2.7, silver, 44, 3),
  ];
})();
export const FIRE_FROM = Math.min(...SHELLS.map((s) => s.t)) - 0.6;
/** 焰火照亮低云与雾 */
export const fireGlow = (t: number): number => {
  let e = 0;
  for (const s of SHELLS) if (t >= s.t) e += Math.exp(-(t - s.t) * 3.0) * (s.r / 50) * 0.30;
  return e;
};
/** 每枚弹：星药 × 余烬段、散落的火星、升空火尾 */
export const STARS = {perShell: 340, segments: 14, glitter: 420, rise: 200};

export const buildStars = (): {seed: Float32Array; idx: Float32Array; count: number} => {
  const n = SHELLS.length * (STARS.perShell * STARS.segments + STARS.glitter + STARS.rise);
  const seed = new Float32Array(n * 4);
  const idx = new Float32Array(n * 2);
  let k = 0;
  const put = (q: number[], s: number, j: number): void => {
    seed.set(q, k * 4);
    idx.set([s, j], k * 2);
    k++;
  };
  SHELLS.forEach((_, s) => {
    const rng = new Rng(9000 + s * 31);
    for (let i = 0; i < STARS.perShell; i++) {
      // 斐波那契球面打底再随手一抖：装药不可能摆得绝对匀
      const z = (i + 0.5) / STARS.perShell + (rng.f() - 0.5) * 0.05;
      const q = [Math.min(1, Math.max(0, z)), (i * 0.61803398875 + (rng.f() - 0.5) * 0.045 + 1) % 1, rng.f(), rng.f()];
      for (let j = 0; j < STARS.segments; j++) put(q, s, j);
    }
    for (let i = 0; i < STARS.glitter; i++) put([rng.f(), rng.f(), rng.f(), rng.f()], s, 100);
    for (let i = 0; i < STARS.rise; i++) put([rng.f(), rng.f(), rng.f(), rng.f()], s, 200);
  });
  return {seed, idx, count: n};
};

/** 楼顶射向夜空的光柱：从灯具口径慢慢扩散，靠雨雾显形，越远越淡 */
export interface Beam {o: V3; yaw: number; pitch: number; sweep: number; col: V3; group: number; len: number}
export const BEAMS: Beam[] = (() => {
  const out: Beam[] = [];
  const src: V3[] = [[-96, 246, -296], [62, 200, -246], [-176, 193, -262], [206, 216, -262], [100, 166, -226], [-134, 124, -300], [300, 97, -300], [-300, 93, -300]];
  const tint: V3[] = [[0.70, 0.85, 1], [1, 0.84, 0.64], [0.34, 0.70, 1], [0.78, 0.90, 1], [1, 0.42, 0.66]];
  src.forEach((o, i) => {
    for (let k = 0; k < 2; k++) {
      out.push({
        o, yaw: (k ? 1 : -1) * (0.15 + 0.80 * hash(i, k, 5)) + 0.7 * (hash(i, 7) - 0.5), pitch: 0.66 + 0.62 * hash(i, k, 9), sweep: (hash(i, k, 11) - 0.5) * 0.7,
        col: tint[(i * 2 + k * 3) % tint.length], group: 1 + ((i + k) % 2), len: 230 + 200 * hash(i, k, 13),
      });
    }
  });
  // 九龙沿岸的探照灯：冲出海堤的重拍齐射，照亮整片海面
  for (let i = 0; i < 18; i++) {
    const x = -640 + i * 74 + (hash(i, 21) - 0.5) * 30;
    const col = i % 3 === 0 ? NEON.cyan : i % 3 === 1 ? NEON.magenta : NEON.blue;
    out.push({o: [x, 34 + 40 * hash(i, 23), -1185], yaw: (hash(i, 25) - 0.5) * 1.3, pitch: 0.62 + 0.62 * hash(i, 27), sweep: (hash(i, 29) - 0.5) * 0.9, col, group: 3, len: 560});
  }
  return out;
})();
