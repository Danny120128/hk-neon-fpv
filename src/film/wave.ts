import {Spline, V3, clamp, keyed, len, mul, norm, smooth, sub} from '../world/math';
import {Rng} from '../world/rng';
import {T, beatTime} from './timeline';

/**
 * 色彩波前。一滴霓虹颜料在 T.drop 砸进巷中水洼，颜料以"炸开 → 滞涨 → 二次涌出"三段推进：
 * 第一拍铺满镜头前的巷子，第二拍（拍掌）冲过镜头并一路淹没整条街。
 */
export const WAVE_ORIGIN: V3 = [45.6, 0.02, 0.05];

// 第一项是落地瞬间的溅射：重拍那一帧里圈就已经撑满巷宽，不会慢半拍
const burst = (x: number): number => 6.6 * (1 - Math.exp(-x / 0.0035)) + 3.4 * (1 - Math.exp(-x / 0.2)) + 5.4 * x;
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

/** 前沿平均半径走到 d 米的时刻（二分求逆） */
const arrivalAt = (d: number): number => {
  let a = T.drop;
  let b = T.clap1 + 4;
  for (let i = 0; i < 28; i++) {
    const m = (a + b) / 2;
    if (waveRadius(m) < d) a = m;
    else b = m;
  }
  return b;
};
/** 冲击波到达某点的时刻 */
export const waveArrival = (p: V3): number => arrivalAt(len(sub(p, WAVE_ORIGIN)));
/** 半径每增加 1 米对应的到达时刻：火星在顶点着色器里据此反查自己是什么时候被点着的 */
export const ARRIVAL: number[] = Array.from({length: 64}, (_, i) => arrivalAt(i));

/** 前沿沿途迸出的火星：出生点撒在墙面、地面和半空的雨雾里，出生时刻由着色器按前沿的真实形状推出 */
export const buildEmbers = (): {a: Float32Array; b: Float32Array; count: number} => {
  const count = 9000;
  const rng = new Rng(0xe3be5);
  const a = new Float32Array(count * 4);
  const b = new Float32Array(count * 4);
  for (let i = 0; i < count; i++) {
    const x = rng.range(20, 66);
    const kind = rng.f();
    const side = rng.f() < 0.5 ? -1 : 1;
    const p: V3 = kind < 0.46 ? [x, 0.1 + 6.2 * rng.f() ** 1.4, side * 2.52] : kind < 0.72 ? [x, 0.04, rng.range(-2.6, 2.6)] : [x, rng.range(0.3, 5.5), rng.range(-2.3, 2.3)];
    const n: V3 = kind < 0.46 ? [0, 0, -side] : kind < 0.72 ? [0, 1, 0] : [0, 0, 0];
    a.set([...p, rng.f()], i * 4);
    b.set([...n, rng.f()], i * 4);
  }
  return {a, b, count};
};

/**
 * 开场的主角：一滴滚烫的霓虹颜料。第一记拍掌从镜头头顶掠进画面，沿巷子中轴领飞，
 * 低频预爆那一下被点燃、加速俯冲，T.drop 砸进水洼。镜头一路追着它。
 */
const PATH: ReadonlyArray<readonly [number, V3]> = [
  [T.paint - 0.26, [80.8, 6.3, 1.0]],
  [T.paint, [74.8, 4.55, 0.62]],
  [0.76, [71.0, 3.72, -0.12]],
  [1.0, [66.8, 3.12, -0.62]],
  [1.22, [63.3, 2.86, -0.22]],
  [T.subBoom, [58.8, 2.62, 0.52]],
  [1.88, [52.0, 2.02, 0.16]],
  [T.drop, WAVE_ORIGIN],
];
const at = PATH.map((k) => k[0]);
const lane = [0, 1, 2].map((a) => new Spline(at, PATH.map((k) => k[1][a])));
/** 颜料核的位置；落地之后停在水洼里（供尾迹继续灌进去） */
export const cometAt = (t: number): V3 => {
  if (t >= T.drop) return WAVE_ORIGIN;
  const x = Math.max(t, at[0]);
  return [lane[0].at(x), Math.max(lane[1].at(x), WAVE_ORIGIN[1]), lane[2].at(x)];
};

/** 尾迹：核走过的 TRAIL.n 个位置，从新到旧 */
export const TRAIL = {n: 20, span: 0.82};
export interface Comet {
  /** 总亮度；0 = 不画 */
  glow: number;
  /** 核半径（米） */
  r: number;
  /** 点燃冲量 0..1 */
  punch: number;
  /** 投在两侧墙面、雨棚、管线上的近场光 */
  near: number;
  dir: V3;
  pts: V3[];
  /** 各点的累计航程（米）：尾迹的纹理钉在空间里，而不是跟着核跑 */
  run: number[];
}
/** 航程表：离线积分一次，查表插值 */
const STEP = 1 / 480;
const RUN = (() => {
  const out = [0];
  for (let x = at[0]; x < T.drop; x += STEP) out.push(out[out.length - 1] + len(sub(cometAt(x + STEP), cometAt(x))));
  return out;
})();
const runAt = (t: number): number => {
  const x = clamp((t - at[0]) / STEP, 0, RUN.length - 1.001);
  const i = Math.floor(x);
  return RUN[i] + (RUN[i + 1] - RUN[i]) * (x - i);
};
/** 落地前的三记拍掌各给颜料核一次脉冲 */
const PULSES = [beatTime(-2.5), beatTime(-1.5), beatTime(-0.5)];
export const cometState = (t: number): Comet | null => {
  if (t < at[0] + 0.02 || t > T.drop + 0.4) return null;
  const pts: V3[] = [];
  const run: number[] = [];
  for (let i = 0; i < TRAIL.n; i++) {
    const a = (i / (TRAIL.n - 1)) ** 1.35 * TRAIL.span;
    const p = cometAt(t - a);
    // 留在空中的颜料被气流带着慢慢散开、下坠
    pts.push([p[0], Math.max(0.03, p[1] - 0.9 * a * a), p[2] + Math.sin((t - a) * 9.1) * 0.3 * a]);
    run.push(runAt(t - a));
  }
  const ignite = t < T.subBoom ? 0 : Math.exp(-(t - T.subBoom) / 0.16);
  let pulse = 0;
  for (const p of PULSES) if (t >= p) pulse = Math.max(pulse, Math.exp(-(t - p) / 0.1));
  const live = t < T.drop ? 1 : Math.exp(-(t - T.drop) / 0.09);
  const glow = (keyed([[T.paint - 0.12, 0], [T.paint, 0.9], [T.subBoom - 0.01, 0.95], [T.subBoom, 1.15], [T.drop, 1.45]], t) + 0.9 * ignite + 0.35 * pulse) * live;
  const r = t < T.drop ? 0.34 + 0.08 * smooth(T.subBoom, T.drop, t) + 0.11 * ignite + 0.04 * pulse : 0;
  // 白纸起稿那半秒（第 0–15 帧）不碰；第一记拍掌颜料核掠进画面，墙面才开始接它的光
  const near = 1.75 * smooth(T.paint - 0.05, T.paint + 0.12, t) * live;
  return {glow, r, punch: ignite, near, dir: norm(sub(cometAt(Math.min(t, T.drop - 0.004) + 0.003), cometAt(Math.min(t, T.drop - 0.004) - 0.003))), pts, run};
};

/** 核上甩落的飞沫 */
export const buildSpray = (): {a: Float32Array; b: Float32Array; count: number} => {
  const count = 1400;
  const rng = new Rng(0xc0a7);
  const a = new Float32Array(count * 4);
  const b = new Float32Array(count * 4);
  for (let i = 0; i < count; i++) {
    // 点燃之后甩得更密
    const late = rng.f() < 0.55;
    const t = late ? rng.range(T.subBoom, T.drop) : rng.range(T.paint - 0.1, T.subBoom);
    const p = cometAt(t);
    const v = mul(sub(cometAt(t + 0.004), cometAt(t - 0.004)), 1 / 0.008);
    const q = [rng.gauss(), rng.gauss(), rng.gauss()];
    const s = late ? 1.5 : 0.95;
    const drag = rng.range(0.1, 0.62);
    a.set([p[0] + q[0] * 0.06, p[1] + q[1] * 0.06, p[2] + q[2] * 0.06, t], i * 4);
    b.set([v[0] * drag + q[0] * s, v[1] * drag * 0.5 + q[1] * s + 0.5, v[2] * drag + q[2] * s, rng.f()], i * 4);
  }
  return {a, b, count};
};
