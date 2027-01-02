export type V3 = [number, number, number];

export const add = (a: V3, b: V3): V3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
export const sub = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
export const mul = (a: V3, s: number): V3 => [a[0] * s, a[1] * s, a[2] * s];
export const mad = (a: V3, b: V3, s: number): V3 => [a[0] + b[0] * s, a[1] + b[1] * s, a[2] + b[2] * s];
export const dot = (a: V3, b: V3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
export const cross = (a: V3, b: V3): V3 => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
];
export const len = (a: V3): number => Math.hypot(a[0], a[1], a[2]);
export const norm = (a: V3): V3 => {
  const l = len(a) || 1;
  return [a[0] / l, a[1] / l, a[2] / l];
};
export const mix = (a: number, b: number, t: number): number => a + (b - a) * t;
export const mix3 = (a: V3, b: V3, t: number): V3 => [mix(a[0], b[0], t), mix(a[1], b[1], t), mix(a[2], b[2], t)];
export const clamp = (x: number, a = 0, b = 1): number => Math.min(b, Math.max(a, x));
export const smooth = (a: number, b: number, x: number): number => {
  const t = clamp((x - a) / (b - a));
  return t * t * (3 - 2 * t);
};

/** 绕任意轴旋转 */
export const rotate = (v: V3, axis: V3, ang: number): V3 => {
  const c = Math.cos(ang);
  const s = Math.sin(ang);
  return add(add(mul(v, c), mul(cross(axis, v), s)), mul(axis, dot(axis, v) * (1 - c)));
};

/** 自然三次样条（C2 连续）：非均匀节点 */
export class Spline {
  private m: number[];
  constructor(private t: number[], private v: number[]) {
    const n = t.length;
    const a = new Array(n).fill(0);
    const b = new Array(n).fill(1);
    const c = new Array(n).fill(0);
    const d = new Array(n).fill(0);
    for (let i = 1; i < n - 1; i++) {
      const h0 = t[i] - t[i - 1];
      const h1 = t[i + 1] - t[i];
      a[i] = h0 / 6;
      b[i] = (h0 + h1) / 3;
      c[i] = h1 / 6;
      d[i] = (v[i + 1] - v[i]) / h1 - (v[i] - v[i - 1]) / h0;
    }
    for (let i = 1; i < n; i++) {
      const w = a[i] / b[i - 1];
      b[i] -= w * c[i - 1];
      d[i] -= w * d[i - 1];
    }
    const m = new Array(n).fill(0);
    m[n - 1] = d[n - 1] / b[n - 1];
    for (let i = n - 2; i >= 0; i--) m[i] = (d[i] - c[i] * m[i + 1]) / b[i];
    this.m = m;
  }
  at(x: number): number {
    const {t, v, m} = this;
    const n = t.length;
    if (x <= t[0]) {
      const h = t[1] - t[0];
      const k = (v[1] - v[0]) / h - (h / 6) * (2 * m[0] + m[1]);
      return v[0] + (x - t[0]) * k;
    }
    if (x >= t[n - 1]) {
      const h = t[n - 1] - t[n - 2];
      const k = (v[n - 1] - v[n - 2]) / h + (h / 6) * (m[n - 2] + 2 * m[n - 1]);
      return v[n - 1] + (x - t[n - 1]) * k;
    }
    let lo = 0;
    let hi = n - 1;
    while (hi - lo > 1) {
      const mid = (lo + hi) >> 1;
      if (t[mid] <= x) lo = mid;
      else hi = mid;
    }
    const h = t[hi] - t[lo];
    const A = (t[hi] - x) / h;
    const B = (x - t[lo]) / h;
    return A * v[lo] + B * v[hi] + (((A ** 3 - A) * m[lo] + (B ** 3 - B) * m[hi]) * h * h) / 6;
  }
}

/** 带缓动的分段关键帧（不会过冲，用于 FOV / 权重 / 曝光） */
export const keyed = (keys: ReadonlyArray<readonly [number, number]>, t: number): number => {
  if (t <= keys[0][0]) return keys[0][1];
  for (let i = 1; i < keys.length; i++) {
    if (t <= keys[i][0]) {
      const [t0, v0] = keys[i - 1];
      const [t1, v1] = keys[i];
      return mix(v0, v1, smooth(t0, t1, t));
    }
  }
  return keys[keys.length - 1][1];
};
