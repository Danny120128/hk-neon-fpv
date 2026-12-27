import {V3, len, sub} from '../world/math';
import {T} from './timeline';

/**
 * 色彩波前。一滴红色霓虹在 T.drop 砸进巷中水洼，颜料以"炸开 → 滞涨 → 二次涌出"三段推进：
 * 第一拍铺满镜头前的巷子，第二拍（拍掌）冲过镜头并一路淹没整条街。
 */
export const WAVE_ORIGIN: V3 = [45.6, 0.02, 0.05];

// 第一项是落地瞬间的溅射：重拍那一帧里圈就已经张开，不会慢半拍
const burst = (x: number): number => 1.6 * (1 - Math.exp(-x / 0.006)) + 9.2 * (1 - Math.exp(-x / 0.15)) + 5.4 * x;
export const waveRadius = (t: number): number => {
  const x = t - T.drop;
  if (x < 0) return -1;
  const y = t - T.clap1;
  if (y < 0) return burst(x);
  // 二次涌出：在 3.34s 的 boom 上正好点亮巷尾的"香港"
  return burst(x) + 7 * (1 - Math.exp(-y / 0.05)) + 118 * y ** 1.55;
};

/** 半径足够大后直接视为全彩，着色器里可以跳过波前计算 */
export const waveUniform = (t: number): number => {
  const r = waveRadius(t);
  return r > 260 ? 1000 : r;
};

/** 冲击波到达某点的时刻（二分求逆） */
export const waveArrival = (p: V3): number => {
  const d = len(sub(p, WAVE_ORIGIN));
  let a = T.drop;
  let b = T.clap1 + 4;
  for (let i = 0; i < 28; i++) {
    const m = (a + b) / 2;
    if (waveRadius(m) < d) a = m;
    else b = m;
  }
  return b;
};

/** 坠落中的那滴颜料：低频预爆时出现，重拍落地 */
export const dropletAt = (t: number): {y: number; r: number} | null => {
  if (t < T.subBoom || t >= T.drop) return null;
  const k = (t - T.subBoom) / (T.drop - T.subBoom);
  return {y: 6.2 * (1 - k * k) + 0.1, r: 0.17 + 0.05 * k};
};
