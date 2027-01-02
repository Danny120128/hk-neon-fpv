import {V3} from '../world/math';
import {Rng, hash} from '../world/rng';
import {BPM, T, beatTime} from './timeline';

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

/**
 * 天际线光波：甩头回望之后的 8 个八分音（第 13 拍到第 16.5 拍）。每一拍从画面正中起步，
 * 两岸的立面逐栋被点亮、向两侧推开。时刻直接取节拍表，与别的爆点同源。
 */
export const WAVES: number[] = Array.from({length: 8}, (_, i) => beatTime(13 + i / 2));
/** 光波推进速度（米/秒）与正中先亮的半宽（米）：一个八分音正好从画面正中走到画外 */
export const WAVE_SPEED = 1150;
export const WAVE_CORE = 42;
/** t 时刻已经起步的最后一道光波，-1 表示还没有 */
export const waveIndex = (t: number): number => WAVES.reduce((n, x, i) => (x <= t ? i : n), -1);
/**
 * 全曲最重一击（第 10.5 拍）：镜头侧身穿过双塔的一刻，光从夹缝向四面推开。
 * 半径 SURGE_CORE 米以内当场洗亮，再以 SURGE_SPEED 一路推到海边。
 */
export const SURGE_SPEED = 1400;
export const SURGE_CORE = 110;
/** 每道光波的强度：整拍重、反拍轻，最后一击最重 */
export const waveGain = (i: number): number => (i < 0 ? 0 : i === 6 ? 1.3 : i === 7 ? 0.75 : i % 2 ? 0.8 : 1);

/**
 * 射向夜空的光柱。每一束单独布光：倾角、口径、扩散角、亮度、色温、底部渐隐长度都不一样，
 * 不成对、不对称；颜色只在暖白、淡青、浅金之间微微偏移。
 * group：1/2 随底鼓 / 拍掌呼吸  3 九龙沿岸  4/5 光波起拍时一闪而过的激光扇面（偶数拍 / 奇数拍）
 */
export interface Beam {o: V3; yaw: number; pitch: number; sweep: number; col: V3; group: number; len: number; core: number; spread: number; gain: number; foot: number}
export const BEAMS: Beam[] = (() => {
  const D = Math.PI / 180;
  const warm: V3 = [1, 0.885, 0.74];
  const cyan: V3 = [0.62, 0.86, 1];
  const gold: V3 = [1, 0.79, 0.47];
  const ice: V3 = [0.80, 0.91, 1];
  const out: Beam[] = [];
  // yaw 向 +X（回望时的画面左侧）为正；pitch 是仰角
  const add = (o: V3, yaw: number, pitch: number, sweep: number, col: V3, group: number, len: number, core: number, spread: number, gain: number, foot: number): void => {
    out.push({o, yaw: yaw * D, pitch: pitch * D, sweep: sweep * D, col, group, len, core, spread, gain, foot});
  };
  add([-96, 247, -296], -34, 72, 9, warm, 1, 360, 1.7, 0.042, 1.00, 42); //  国金二期：一束宽的，偏西
  add([-90, 246, -300], 63, 55, -13, cyan, 2, 300, 0.8, 0.019, 0.46, 24); //  同一屋顶另一束细的，压得更低
  add([206, 217, -262], 17, 81, 6, gold, 2, 330, 1.2, 0.030, 0.80, 30); //    中环广场：近乎直立
  add([62, 201, -246], -21, 61, 11, ice, 1, 380, 0.7, 0.017, 0.60, 22); //    中银：又细又长
  add([100, 167, -226], 52, 48, -8, warm, 1, 260, 2.2, 0.058, 0.72, 52); //   长江中心：宽而低
  add([-176, 194, -262], -61, 59, 10, cyan, 2, 320, 1.3, 0.034, 0.74, 34);
  add([300, 98, -300], 29, 67, 7, cyan, 2, 300, 2.0, 0.050, 0.55, 48); //     东翼
  add([-300, 94, -300], -9, 77, -5, warm, 1, 280, 1.5, 0.039, 0.52, 40); //   西翼
  add([-298, 93, -302], 44, 50, 14, gold, 2, 210, 0.7, 0.021, 0.30, 20);
  // 激光扇面：两处屋顶轮流，每次七线，由密到疏
  for (const [g, o, base, dir] of [[4, [-93, 246, -302], -8, 1], [5, [206, 217, -268], 6, -1]] as [number, V3, number, number][]) {
    for (let i = 0; i < 7; i++) add(o, base + dir * (i - 3) * 9.5 + dir * i * i * 0.5, 38 + i * 2.2, dir * 26, [0.56, 0.90, 0.96], g, 440, 0.22, 0.0032, 0.155, 30);
  }
  // 九龙沿岸：冲出海堤的重拍一起亮，同样只用冷暖白，疏密、粗细、倾角各不相同
  for (let i = 0; i < 11; i++) {
    const x = -470 + i * 96 + (hash(i, 21) - 0.5) * 70;
    const col = [cyan, ice, warm, cyan, gold][i % 5];
    add([x, 46 + 60 * hash(i, 23), -1130 - 40 * hash(i, 33)], (hash(i, 25) - 0.5) * 84, 44 + 38 * hash(i, 27), (hash(i, 29) - 0.5) * 44, col, 3, 380 + 220 * hash(i, 31), 1.6 + 2.4 * hash(i, 35), 0.030 + 0.034 * hash(i, 37), 1.1 + 1.0 * hash(i, 39), 70);
  }
  return out;
})();
