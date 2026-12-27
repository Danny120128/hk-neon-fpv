/** 固定种子伪随机（mulberry32）。全片唯一的随机来源，禁止使用 Math.random / Date。 */
export class Rng {
  private a: number;
  constructor(seed: number) {
    this.a = seed >>> 0;
  }
  /** [0,1) */
  f(): number {
    this.a = (this.a + 0x6d2b79f5) | 0;
    let t = Math.imul(this.a ^ (this.a >>> 15), 1 | this.a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }
  range(a: number, b: number): number {
    return a + (b - a) * this.f();
  }
  int(a: number, b: number): number {
    return Math.floor(this.range(a, b + 1));
  }
  chance(p: number): boolean {
    return this.f() < p;
  }
  pick<T>(arr: readonly T[]): T {
    return arr[Math.min(arr.length - 1, Math.floor(this.f() * arr.length))];
  }
  sign(): number {
    return this.f() < 0.5 ? -1 : 1;
  }
  /** 近似正态，均值 0，标准差约 1 */
  gauss(): number {
    return (this.f() + this.f() + this.f() + this.f() - 2) * 1.732;
  }
}

/** 无状态哈希：同样的输入永远得到同样的 [0,1) */
export const hash = (...n: number[]): number => {
  let h = 2166136261;
  for (const v of n) {
    h = Math.imul(h ^ Math.floor(v * 1000003), 16777619);
    h ^= h >>> 13;
  }
  h = Math.imul(h ^ (h >>> 15), 0x85ebca6b);
  h ^= h >>> 13;
  return (h >>> 0) / 4294967296;
};
