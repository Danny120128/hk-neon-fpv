import {keyed} from '../world/math';
import {hash} from '../world/rng';
import {Sign} from '../world/world';
import {T, clap, downbeat, kick} from './timeline';
import {waveArrival} from './wave';

/**
 * 招牌调光台：点火瞬间的过冲与跳火、跟随底鼓/拍掌的分组脉冲、坏灯管的随机抖动。
 * 同一份亮度既喂给招牌着色器，也喂给光照体积，所以一闪则满街皆亮。
 */
export class SignBoard {
  readonly on: Float32Array;
  readonly level: Float32Array;
  constructor(private signs: Sign[]) {
    this.on = new Float32Array(signs.length);
    this.level = new Float32Array(signs.length);
    signs.forEach((s, i) => {
      // on = -1：由冲击波到达时刻点亮；on < -100：常亮（车灯、路线牌）
      this.on[i] = s.on < -100 ? -1e3 : Math.max(s.on, waveArrival(s.c));
    });
  }

  update(t: number, frame: number): Float32Array {
    const k = kick(t, 0.2);
    const c = clap(t, 0.15);
    const d = downbeat(t, 0.3);
    for (let i = 0; i < this.signs.length; i++) {
      const s = this.signs[i];
      const x = t - this.on[i];
      if (x < 0) {
        this.level[i] = 0;
        continue;
      }
      let e = s.group === 1 ? 0.74 + 0.72 * k : s.group === 2 ? 0.74 + 0.66 * c : 0.92 + 0.2 * k;
      e += 0.45 * d;
      if (this.on[i] > -100) {
        // 点火：先过曝，再跳一两下火，随后稳定
        e *= 1 + 1.3 * Math.exp(-x / 0.1);
        const h = hash(i, 3);
        const gap = 0.07 + h * 0.09;
        if (h < 0.62 && x > gap && x < gap + 0.05) e *= 0.12;
        if (h < 0.25 && x > gap + 0.1 && x < gap + 0.14) e *= 0.2;
      }
      if (s.buzz > 0) {
        const n = hash(i, Math.floor(frame / 2));
        if (n < 0.28 * s.buzz) e *= 0.25 + 0.5 * hash(i, frame, 7);
      }
      this.level[i] = e * s.gain;
    }
    return this.level;
  }
}

/** 常亮光源（店铺、灯罩、路灯）的总增益：素描阶段压低，城市点燃后再放开 */
export const ambientGain = (t: number): number => {
  if (t < T.drop) return 0.55;
  // 巷子里先让霓虹当主光，店铺的暖白光压住，冲进大街再放开
  return keyed([[T.drop, 0.46], [T.kick2, 0.56], [T.street, 0.8]], t) + 0.22 * downbeat(t, 0.35) + 0.1 * kick(t, 0.2);
};
