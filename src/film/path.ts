import {Spline, V3, add, clamp, cross, keyed, mix, mul, norm, rotate, smooth, sub} from '../world/math';
import {T, clap, kick} from './timeline';

/**
 * 穿越机飞行路径（世界坐标，单位米，y 向上）
 *
 *   巷子沿 -X 方向（x: 90 → 0），大街沿 -Z 方向（z: 0 → -100），
 *   之后越过天台穿过中环楼群（z: -130 → -330），冲出海岸线进入维港（z < -340）。
 *
 * 位置是对节拍时刻打关键帧的 C2 样条：速度、加速度都连续，不会有任何"卡一下"的感觉。
 */
const KEYS: ReadonlyArray<readonly [number, V3]> = [
  [-0.6, [94.0, 1.45, 0.35]],
  [0.0, [87.0, 1.3, 0.35]],
  [0.75, [77.6, 0.95, -0.35]],
  [T.subBoom, [68.6, 0.62, -0.1]],
  [T.drop, [60.6, 0.82, 0.42]],
  [T.clap1, [47.5, 1.45, -0.42]],
  [3.32, [35.0, 1.55, 0.2]],
  [T.kick2, [24.0, 2.12, 0.55]],
  [T.clap3, [15.6, 1.75, -0.35]],
  [T.street, [0.6, 2.1, -0.35]],
  [5.08, [-6.4, 2.45, -5.0]],
  [T.clap5, [-9.15, 2.35, -12.5]],
  [T.kick5, [-9.1, 2.2, -23.8]],
  [6.08, [-5.6, 1.95, -32.0]],
  [T.kick6, [-1.95, 1.65, -39.8]],
  [T.clap7, [-1.8, 2.15, -49.4]],
  [7.02, [-4.6, 9.8, -58.2]],
  [T.central, [-7.8, 27.5, -69.5]],
  [7.7, [-8.2, 41.0, -84.0]],
  [T.clap9, [-6.0, 49.0, -107.0]],
  [8.55, [4.0, 52.0, -152.0]],
  [T.kick10, [14.0, 50.0, -200.0]],
  [T.clap11, [16.5, 44.0, -238.0]],
  [T.harbour, [6.0, 15.0, -322.0]],
  [10.3, [-4.0, 5.4, -364.0]],
  [T.clap13, [-11.0, 3.7, -406.0]],
  // 倒飞出港：在航道灯标之间压一个 S 弯
  [11.1, [-16.0, 4.3, -462.0]],
  [T.kick14, [3.5, 6.4, -534.0]],
  [T.clap15, [6.5, 7.6, -564.0]],
  [12.3, [-0.5, 10.0, -596.0]],
  [T.finale, [2.0, 12.2, -614.0]],
  [13.1, [3.0, 14.0, -628.0]],
  [13.8, [3.5, 15.0, -636.0]],
];

/** 最后一击的后坐力：临界阻尼式抽离，0.2 秒内拉到峰值速度，随后指数衰减 */
const PULL = {dist: 480, rise: 11, a: 4.5};
const pull = (t: number): number => {
  const x = Math.max(0, t - T.finale) * PULL.a;
  return 1 - (1 + x) * Math.exp(-x);
};

/**
 * 城市自己的时钟。低频抽空（T.release）之后时间流速平滑降到 0：
 * 雨丝、水面、车灯由慢放变成一张静止的照片——明信片就是这样"定格"的。
 */
const SLOW = 0.9;
export const cityTime = (t: number): number => {
  if (t <= T.release) return t;
  const x = Math.min(1, (t - T.release) / SLOW);
  return T.release + (SLOW / 3) * (1 - (1 - x) ** 3);
};
export const FREEZE = T.release + SLOW / 3;
/** 城市时钟完全停住的影片时刻；此后明信片画芯不再变化，可以只渲一次 */
export const FROZEN_AT = T.release + SLOW;

const ts = KEYS.map((k) => k[0]);
const sx = new Spline(ts, KEYS.map((k) => k[1][0]));
const sy = new Spline(ts, KEYS.map((k) => k[1][1]));
const sz = new Spline(ts, KEYS.map((k) => k[1][2]));

export const positionAt = (t: number): V3 => {
  const k = pull(t);
  return [sx.at(t), sy.at(t) + PULL.rise * k, sz.at(t) - PULL.dist * k];
};
export const velocityAt = (t: number, h = 1e-3): V3 => mul(sub(positionAt(t + h), positionAt(t - h)), 1 / (2 * h));

/** 机头朝向：看向航线前方（提前量让入弯前先转头），再叠加人工打的俯仰/偏航 */
const LEAD: ReadonlyArray<readonly [number, number]> = [
  [0, 0.32],
  [T.clap3, 0.3],
  [T.street, 0.24],
  [T.clap7, 0.2],
  [T.central, 0.3],
  [T.clap9, 0.42],
];
const PITCH: ReadonlyArray<readonly [number, number]> = [
  [0.0, 0.085],
  [T.subBoom, 0.12],
  [T.drop + 0.1, 0.1],
  [T.kick2, 0.0],
  [T.street, 0.13],
  [T.clap5, 0.07],
  [T.kick6, 0.05],
  [T.clap7, 0.02],
  [7.12, -0.12],
  [T.central, -0.42],
  [T.clap9, -0.13],
  [T.kick10, 0.02],
  [T.harbour, 0.06],
  [T.clap13, 0.02],
];

const headingRaw = (t: number): {yaw: number; pitch: number} => {
  const la = keyed(LEAD, t);
  const d = norm(sub(positionAt(t + la), positionAt(t - 0.02)));
  // yaw=0 朝 -Z，向左（-X）为正
  return {yaw: Math.atan2(-d[0], -d[2]), pitch: Math.asin(clamp(d[1], -1, 1))};
};

/** 维港回望：冲出海岸线后机身继续外飞，机头用不到 1 秒甩过 180°，倒飞着让整条天际线展开 */
const lookBack = (t: number): number => smooth(T.harbour + 0.1, T.harbour + 1.06, t);

export interface CameraState {
  pos: V3;
  fwd: V3;
  right: V3;
  up: V3;
  /** 垂直视场角（弧度） */
  fov: number;
  roll: number;
  speed: number;
}

const UP: V3 = [0, 1, 0];

const FOV: ReadonlyArray<readonly [number, number]> = [
  [0, 66],
  [T.subBoom, 62],
  [T.drop, 70],
  [T.clap1, 80],
  [T.clap3, 80],
  [T.street, 88],
  [T.kick6, 88],
  [T.clap7, 92],
  [T.central, 84],
  [T.clap9, 78],
  [T.kick10, 88],
  [T.harbour, 84],
  [T.clap13, 88],
  // 先保持广角，让城市真的退远；最后一拍前再推近蓄力
  [T.clap13 + 0.5, 84],
  [T.clap15, 80],
  [T.finale - 0.05, 62],
  [T.finale + 0.25, 66],
  [T.release, 46],
  [FREEZE, 36],
];

const orientation = (t: number): {yaw: number; pitch: number} => {
  const h = headingRaw(t);
  let yaw = h.yaw;
  let pitch = h.pitch * 0.86 + keyed(PITCH, t);
  const lb = lookBack(t);
  if (lb > 0) {
    // 从 -Z 向右甩到 +Z（正对港岛），最终对准画面主塔
    const target = -Math.PI + 0.035;
    yaw = mix(yaw, target, lb);
    const settle = keyed(
      [
        [T.clap13, 0.12],
        [T.clap13 + 0.45, 0.34],
        [T.kick14, 0.27],
        [T.finale, 0.20],
        [T.release, 0.085],
        [FREEZE, 0.062],
      ],
      t,
    );
    pitch = mix(pitch, settle, smooth(0.15, 0.9, lb));
  }
  return {yaw, pitch};
};

/** 过弯侧倾：由横向加速度推出，平滑后限幅（真实穿越机靠倾斜产生向心力） */
const bank = (t: number): number => {
  let sum = 0;
  let w = 0;
  for (let k = -4; k <= 4; k++) {
    const tk = t + 0.05 + k * 0.03;
    const h = 0.02;
    const v = velocityAt(tk);
    const hs = Math.hypot(v[0], v[2]);
    const y0 = headingRaw(tk - h).yaw;
    const y1 = headingRaw(tk + h).yaw;
    let dy = y1 - y0;
    if (dy > Math.PI) dy -= 2 * Math.PI;
    if (dy < -Math.PI) dy += 2 * Math.PI;
    const a = (hs * dy) / (2 * h);
    const g = Math.exp(-0.5 * (k / 2.2) ** 2);
    sum += Math.atan(a / 30) * g;
    w += g;
  }
  return clamp((sum / w) * 0.74, -0.84, 0.84);
};

/** 回望段的压弯：机头朝后，侧倾方向取决于横向加速度落在画面左侧还是右侧 */
const sway = (t: number): number => {
  let a = 0;
  let w = 0;
  for (let k = -3; k <= 3; k++) {
    const tk = t + k * 0.035;
    const g = Math.exp(-0.5 * (k / 1.8) ** 2);
    a += ((positionAt(tk + 0.03)[0] - 2 * positionAt(tk)[0] + positionAt(tk - 0.03)[0]) / 0.0009) * g;
    w += g;
  }
  return clamp(a / w / 760, -0.3, 0.3);
};

/** 平滑的确定性手持抖动（几组不可约频率的正弦） */
const shake = (t: number, s: number): number =>
  Math.sin(t * 37.7 + s * 2.1) * 0.5 + Math.sin(t * 61.3 + s * 4.7) * 0.3 + Math.sin(t * 89.9 + s * 1.3) * 0.2;

/** t 为城市时间（见 cityTime） */
export const cameraAt = (t: number): CameraState => {
  const live = 1 - smooth(T.release, FREEZE, t);
  const pos = positionAt(t);
  const v = velocityAt(t);
  const speed = Math.hypot(v[0], v[1], v[2]);
  const {yaw, pitch} = orientation(t);

  const lb = lookBack(t);
  // 回望甩头时顺势压坡度，中段最深，到位时回平
  const whip = Math.sin(clamp(lb) * Math.PI) * 0.62;
  const roll = bank(t) * (1 - lb) - whip + sway(t) * smooth(0.6, 1, lb) * (1 - smooth(T.finale - 0.3, T.finale, t));

  const k = kick(t, 0.13);
  const c = clap(t, 0.09);
  const jitter = (0.0022 + 0.011 * k + 0.004 * c + clamp(speed / 60) * 0.0016) * live;

  let fwd: V3 = norm([-Math.sin(yaw) * Math.cos(pitch), Math.sin(pitch), -Math.cos(yaw) * Math.cos(pitch)]);
  let right = norm(cross(fwd, UP));
  let up = cross(right, fwd);
  fwd = rotate(fwd, right, shake(t, 1) * jitter);
  fwd = rotate(fwd, up, shake(t, 2) * jitter);
  right = norm(cross(fwd, UP));
  up = cross(right, fwd);
  const r = roll + shake(t, 3) * jitter * 1.6;
  right = rotate(right, fwd, -r);
  up = rotate(up, fwd, -r);

  // 重鼓冲击：视场角瞬间外扩再收回
  const punch = (3.6 * kick(t, 0.17) + 1.2 * clap(t, 0.09)) * live;
  const fov = ((keyed(FOV, t) + punch) * Math.PI) / 180;
  return {pos, fwd, right: norm(right), up: norm(up), fov, roll: r, speed};
};

export const lookPoint = (c: CameraState, d: number): V3 => add(c.pos, mul(c.fwd, d));
