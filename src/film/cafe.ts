import {V3, add, clamp, cross, mix, mul, norm, smooth, sub} from '../world/math';
import {FPS, SHUTTER, T} from './timeline';

/**
 * 尾声：茶餐厅窗边。单位厘米，x 向右、y 向上、z 朝室内；桌面 y=0，玻璃在 z=GLASS。
 * 明信片斜靠在玻璃上，画芯 16:9——城市最后一帧先严丝合缝地铺满画面，再随镜头后退缩成一张卡片。
 */
export const CARD = {w: 14.4, h: 8.1, side: 0.5, top: 0.5, bottom: 1.3, tilt: 0.19};
export const GLASS = -2.05;
/** 卡片局部坐标：画芯中心为原点 */
export const CARD_FRAME = (() => {
  const c = Math.cos(CARD.tilt);
  const s = Math.sin(CARD.tilt);
  const foot = CARD.h / 2 + CARD.bottom;
  return {o: [0, foot * c, -foot * s] as V3, r: [1, 0, 0] as V3, u: [0, c, -s] as V3, n: [0, s, c] as V3};
})();

const FOV = (36 * Math.PI) / 180;
const TAN = Math.tan(FOV / 2);
const D0 = CARD.h / 2 / TAN;
const END = {pos: [5.5, 10.4, 25.2] as V3, look: [2.75, 5.35, -0.6] as V3};

export interface CafeCam {
  pos: V3;
  right: V3;
  up: V3;
  fwd: V3;
  tan: number;
  /** 对焦距离与镜头半径（厘米）：真实薄透镜景深，由子帧在光圈上采样得到 */
  focus: number;
  lens: number;
  /** 0 = 画面本身在发光；1 = 印在纸上、靠室内灯照亮 */
  lit: number;
  /** 抗锯齿抖动幅度：画芯还铺满全屏时为 0，逐像素对应城市的最后一帧，不会突然糊一下 */
  jitter: number;
}

/**
 * 与城市里的抽离同一条临界阻尼曲线，两次后退听起来像同一口气。
 * 起步放在 T.release 那一帧快门合上之后：这一帧的画芯逐像素等于城市的最后一帧，下一帧才开始缩。
 */
const START = T.release + SHUTTER / 2 / FPS;
const settle = (t: number): number => {
  const x = Math.max(0, t - START) * 5.4;
  return 1 - (1 + x) * Math.exp(-x);
};

export const cafeCamera = (t: number): CafeCam => {
  const k = settle(t);
  const drift = Math.max(0, t - T.release);
  const {o, u, n} = CARD_FRAME;
  const d = sub(END.pos, END.look);
  const L1 = Math.hypot(...d);
  // 距离按对数插值：画面缩小的速率均匀，不会先猛后肉
  const dist = D0 * Math.pow(L1 / D0, k) * (1 + 0.030 * smooth(0.3, 1.8, drift));
  const w = smooth(0, 1, k);
  const dir = norm([mix(n[0], d[0] / L1, w), mix(n[1], d[1] / L1, w), mix(n[2], d[2] / L1, w)]);
  const look: V3 = [mix(o[0], END.look[0], w), mix(o[1], END.look[1], w), mix(o[2], END.look[2], w)];
  const sway = smooth(0.2, 0.9, drift);
  const pos = add(add(look, mul(dir, dist)), [0.10 * Math.sin(t * 1.3) * sway, 0.07 * Math.sin(t * 1.7 + 1) * sway, 0]);
  const fwd = norm(sub(look, pos));
  const up0: V3 = norm([0.018 * w, mix(u[1], 1, w), mix(u[2], 0, w)]);
  const right = norm(cross(fwd, up0));
  const up = cross(right, fwd);
  const rel = sub(o, pos);
  const focus = rel[0] * fwd[0] + rel[1] * fwd[1] + rel[2] * fwd[2];
  return {pos, right, up, fwd, tan: TAN, focus, lens: 0.46 * smooth(0.15, 0.95, k), lit: clamp(smooth(0.04, 0.72, k)), jitter: smooth(0, 0.012, k)};
};

/**
 * 窗外就是第一幕飞过的那条街：二楼窗口机位，按 12 拍（3 小节）平移时间轴，
 * 所以窗外招牌的明灭仍然落在正在播放的拍点上。
 */
export const STREET_SHIFT = T.finale - T.street;
export const WINDOW_VIEW = {pos: [-15.4, 5.6, 4.0] as V3, look: [-6.5, 3.6, -26] as V3, fov: (62 * Math.PI) / 180};
