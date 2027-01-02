import beats from '../data/beats.json';
import {clamp, smooth} from '../world/math';

/**
 * 全片时间线。所有爆点时刻都从 beats.json（真实音频检测结果）取，
 * 这里只写"第几拍发生什么"，不写死秒数。
 */
export const FPS = beats.fps;
export const FRAMES = beats.durationInFrames;
export const DURATION = FRAMES / FPS;
/** 快门开角：0.42 帧 ≈ 151° */
export const SHUTTER = 0.42;

type Hit = (typeof beats.hits)[number];

/** 取某一拍位（以 drop 为第 0 拍）对应的真实检测重音；没有检测到就退回网格时刻 */
export const beatFrame = (beat: number): number => {
  let best: Hit | null = null;
  // 同一拍位附近可能有装饰音：力度要高，但离网格越远扣分越多
  const score = (h: Hit): number => h.strength - Math.abs(h.gridErrorMs) * 0.006;
  for (const h of beats.hits) {
    if (Math.abs(h.beat - beat) < 0.13 && (!best || score(h) > score(best))) best = h;
  }
  const grid = beats.dropTime + beat * beats.beatPeriod;
  return best ? best.frame : Math.round(grid * FPS);
};

/** 事件时刻 = 命中帧快门刚打开的瞬间，保证爆点完整落在这一帧里 */
export const beatTime = (beat: number): number => (beatFrame(beat) - SHUTTER / 2) / FPS;

/** 结构点（单位：秒） */
export const T = {
  paint: beatTime(-2.5), //  0.56s  第一记拍掌：颜料核从头顶掠进画面
  subBoom: beatTime(-1), //  1.53s  低频预爆：颜料核点燃、加速
  drop: beatTime(0), //      2.17s  第 1 小节：色彩炸开
  clap1: beatTime(1), //     2.80s  第二波涌出，淹没整条巷
  kick2: beatTime(2.5), //   3.78s  穿水管/货箱缝
  clap3: beatTime(3), //     4.12s
  street: beatTime(4), //    4.78s  第 2 小节：冲出巷口，进大街
  clap5: beatTime(5), //     5.42s  双层巴士夹缝
  kick5: beatTime(5.5), //   5.75s
  kick6: beatTime(6.5), //   6.40s  钻竹棚
  clap7: beatTime(7), //     6.73s  出竹棚、拉升
  central: beatTime(8), //   7.39s  第 3 小节：越过天台，中环楼群
  clap9: beatTime(9), //     8.03s
  kick10: beatTime(10.5), // 9.01s  全曲最重一击：穿双塔缝
  clap11: beatTime(11), //   9.34s
  harbour: beatTime(12), //  9.99s  第 4 小节：俯冲维港
  clap13: beatTime(13), //  10.64s  掠过天星小轮，开始回望
  kick14: beatTime(14.5), //11.65s
  clap15: beatTime(15), //  11.95s
  finale: beatTime(16), //  12.62s  最后一击：全城满亮，镜头被"震"飞
  release: beats.lowEndReleaseFrame / FPS, // 13.23s 低频抽空：退出画面，落进茶餐厅
  end: DURATION,
};

export const BPM = beats.bpm;

const KICKS = beats.hits.filter((h) => h.low > 0.3 && h.strength > 0.28);
const CLAPS = beats.hits.filter((h) => h.high > 0.3 && h.strength > 0.2 && h.t > 2);

/** 每次底鼓的触发时刻，供追光灯计算"距上一次重拍多久" */
export const KICK_TIMES: number[] = KICKS.map((h) => (h.frame - SHUTTER / 2) / FPS);

const env = (hits: Hit[], t: number, decay: number, key: 'low' | 'high' | 'strength'): number => {
  let e = 0;
  for (const h of hits) {
    const t0 = (h.frame - SHUTTER / 2) / FPS;
    if (t < t0 || t > t0 + decay * 7) continue;
    e = Math.max(e, clamp(h[key] * 1.1) * Math.exp(-(t - t0) / decay));
  }
  return e;
};

/** 底鼓包络：瞬间到顶、指数回落 */
export const kick = (t: number, decay = 0.16): number => env(KICKS, t, decay, 'low');
/** 拍掌包络 */
export const clap = (t: number, decay = 0.12): number => env(CLAPS, t, decay, 'high');

/** 小节重拍（位置切换的五个大爆点）包络 */
export const downbeat = (t: number, decay = 0.28): number => {
  let e = 0;
  for (const t0 of [T.drop, T.street, T.central, T.harbour, T.finale]) {
    if (t >= t0) e = Math.max(e, Math.exp(-(t - t0) / decay));
  }
  return e;
};

const sampleEnv = (arr: number[], t: number): number => {
  const x = clamp(t * FPS, 0, FRAMES - 1.001);
  const i = Math.floor(x);
  return arr[i] + (arr[i + 1] - arr[i]) * (x - i);
};
export const lowEnergy = (t: number): number => sampleEnv(beats.env.low, t);
export const fullEnergy = (t: number): number => sampleEnv(beats.env.full, t);

/**
 * 每帧的子采样数：巡航 20，高速穿行与重鼓爆点平滑拉满到 40。
 * 收尾定格也保持 40：茶餐厅的薄透镜景深同样由子帧在光圈上采样得到，静止画面最容易看出噪点。
 * scale 供草稿/预览按比例降低，最终成片为 1。
 */
export const samplesForFrame = (frame: number, base: number, max: number): number => {
  const t = frame / FPS;
  const hit = Math.max(kick(t + 0.002, 0.13), 0.75 * clap(t + 0.002, 0.08));
  const fast = Math.max(
    smooth(T.street - 0.25, T.street, t) * (1 - smooth(T.central + 0.1, T.central + 0.4, t)) * 0.75,
    smooth(T.kick10 - 0.35, T.kick10 - 0.05, t) * (1 - smooth(T.clap13 + 0.1, T.clap13 + 0.5, t)) * 0.8,
    smooth(T.finale - 0.02, T.finale + 0.05, t),
  );
  const burst = smooth(T.drop - 0.02, T.drop, t) * (1 - smooth(T.drop + 0.25, T.drop + 0.5, t));
  const e = clamp(Math.max(hit * 0.95, fast, burst));
  return Math.max(1, Math.round(base + (max - base) * e));
};
