import {V3} from './math';
import {Collider, Light, World} from './world';

/**
 * 霓虹光照体积
 *
 * 街巷里有几百个发光招牌/灯箱/灯罩，逐灯计算不现实。这里把每盏灯对体素的贡献
 * 预先算成稀疏列表（L0 + L1 球谐：总量 + 主方向），每帧按各招牌当下的亮度重新合成。
 * 墙面、行人、雨丝、雾气采样的都是同一份光场，所以招牌随鼓点一闪，整条街跟着一起亮。
 */
interface Region {
  min: V3;
  size: V3;
  /** 纹理轴 ← 世界轴 */
  axis: [number, number, number];
  n: [number, number, number];
  ox: number;
}
const ALLEY_VOX = 0.6;
const STREET_VOX = 1.0;
export const REGIONS: {alley: Region; street: Region} = {
  alley: {min: [-1.2, 0, -3], size: [98.4, 16.2, 6], axis: [2, 1, 0], n: [10, 27, 164], ox: 0},
  street: {min: [-19.5, 0, -118], size: [20, 27, 140], axis: [0, 1, 2], n: [20, 27, 140], ox: 10},
};
export const VOL = {w: 30, h: 27, d: 164};

const voxelCenter = (r: Region, i: number, j: number, k: number): V3 => {
  const t = [i, j, k];
  const p: V3 = [0, 0, 0];
  for (let a = 0; a < 3; a++) {
    const wa = r.axis[a];
    p[wa] = r.min[wa] + ((t[a] + 0.5) / r.n[a]) * r.size[wa];
  }
  return p;
};
const inside = (r: Region, p: V3): boolean => p.every((v, a) => v >= r.min[a] && v <= r.min[a] + r.size[a]);
const regionOf = (p: V3): Region => (p[0] > -0.4 && Math.abs(p[2]) < 3.2 ? REGIONS.alley : REGIONS.street);

const blocked = (a: V3, b: V3, boxes: Collider[]): boolean => {
  for (const c of boxes) {
    let t0 = 0.02;
    let t1 = 0.98;
    let hit = true;
    for (let k = 0; k < 3; k++) {
      const d = b[k] - a[k];
      if (Math.abs(d) < 1e-6) {
        if (a[k] < c.min[k] || a[k] > c.max[k]) { hit = false; break; }
        continue;
      }
      let u = (c.min[k] - a[k]) / d;
      let v = (c.max[k] - a[k]) / d;
      if (u > v) [u, v] = [v, u];
      t0 = Math.max(t0, u);
      t1 = Math.min(t1, v);
      if (t0 > t1) { hit = false; break; }
    }
    if (hit) return true;
  }
  return false;
};

interface Sparse {
  sign: number;
  col: V3;
  idx: Int32Array;
  /** x y z w × n */
  w: Float32Array;
}

export class LightVolume {
  readonly count = VOL.w * VOL.h * VOL.d;
  /** 四张 RGBA32F：R/G/B 的 (L1.xyz, L0)，以及雾用的 RGB 总量 */
  readonly r = new Float32Array(this.count * 4);
  readonly g = new Float32Array(this.count * 4);
  readonly b = new Float32Array(this.count * 4);
  readonly f = new Float32Array(this.count * 4);
  private base: Float32Array[];
  private sparse: Sparse[] = [];

  constructor(world: World) {
    const buildings = world.colliders.filter((c) => c.tag === 'building');
    this.base = [0, 1, 2].map(() => new Float32Array(this.count * 4));
    const bySign = new Map<number, Light[]>();
    for (const l of world.lights) {
      if (l.sign >= 0) bySign.set(l.sign, [...(bySign.get(l.sign) ?? []), l]);
      else this.splat(l, buildings, (v, wx, wy, wz, w0) => {
        for (let c = 0; c < 3; c++) {
          const a = this.base[c];
          a[v] += wx * l.col[c];
          a[v + 1] += wy * l.col[c];
          a[v + 2] += wz * l.col[c];
          a[v + 3] += w0 * l.col[c];
        }
      });
    }
    for (const [sign, ls] of bySign) {
      const acc = new Map<number, number[]>();
      for (const l of ls) {
        this.splat(l, buildings, (v, wx, wy, wz, w0) => {
          const e = acc.get(v);
          if (e) { e[0] += wx; e[1] += wy; e[2] += wz; e[3] += w0; }
          else acc.set(v, [wx, wy, wz, w0]);
        });
      }
      const idx = new Int32Array(acc.size);
      const w = new Float32Array(acc.size * 4);
      let i = 0;
      for (const [v, e] of acc) {
        idx[i] = v;
        w.set(e, i * 4);
        i++;
      }
      this.sparse.push({sign, col: ls[0].col, idx, w});
    }
  }

  private splat(l: Light, boxes: Collider[], put: (v: number, x: number, y: number, z: number, w: number) => void): void {
    const home = regionOf(l.p);
    const near = boxes.filter((c) => c.min[0] < 14 && c.max[0] > -1 && c.min[2] < 14 && c.max[2] > -14);
    for (const r of [REGIONS.alley, REGIONS.street]) {
      const lo = [0, 0, 0];
      const hi = [0, 0, 0];
      let empty = false;
      for (let a = 0; a < 3; a++) {
        const wa = r.axis[a];
        const s = r.n[a] / r.size[wa];
        lo[a] = Math.max(0, Math.floor((l.p[wa] - l.radius - r.min[wa]) * s));
        hi[a] = Math.min(r.n[a] - 1, Math.ceil((l.p[wa] + l.radius - r.min[wa]) * s));
        if (lo[a] > hi[a]) empty = true;
      }
      if (empty) continue;
      const cross = r !== home;
      const dir = Math.abs(l.n[0]) + Math.abs(l.n[1]) + Math.abs(l.n[2]) > 0.1;
      for (let k = lo[2]; k <= hi[2]; k++) {
        for (let j = lo[1]; j <= hi[1]; j++) {
          for (let i = lo[0]; i <= hi[0]; i++) {
            const p = voxelCenter(r, i, j, k);
            const dx = p[0] - l.p[0];
            const dy = p[1] - l.p[1];
            const dz = p[2] - l.p[2];
            const d2 = dx * dx + dy * dy + dz * dz;
            const q = d2 / (l.radius * l.radius);
            if (q >= 1) continue;
            const d = Math.sqrt(d2) + 1e-4;
            let e = (l.power / (d2 + 0.7)) * (1 - q * q) ** 2;
            if (dir) {
              const c = (dx * l.n[0] + dy * l.n[1] + dz * l.n[2]) / d;
              e *= 0.22 + 0.78 * (l.two ? Math.abs(c) : Math.max(0, c));
            }
            if (e < 0.0015) continue;
            if (cross && blocked(l.p, p, near)) continue;
            const v = ((k * VOL.h + j) * VOL.w + r.ox + i) * 4;
            put(v, (-dx / d) * e, (-dy / d) * e, (-dz / d) * e, e);
          }
        }
      }
    }
  }

  /** 用各招牌当前亮度合成本帧光场 */
  update(intensity: Float32Array, ambientGain: number): void {
    const out = [this.r, this.g, this.b];
    for (let c = 0; c < 3; c++) {
      const o = out[c];
      const b = this.base[c];
      for (let i = 0; i < o.length; i++) o[i] = b[i] * ambientGain;
    }
    const {r, g, b, f} = this;
    for (const s of this.sparse) {
      const k = intensity[s.sign];
      if (k < 0.004) continue;
      const cr = s.col[0] * k;
      const cg = s.col[1] * k;
      const cb = s.col[2] * k;
      const {idx, w} = s;
      for (let i = 0, n = idx.length; i < n; i++) {
        const v = idx[i];
        const j = i * 4;
        const x = w[j];
        const y = w[j + 1];
        const z = w[j + 2];
        const q = w[j + 3];
        r[v] += x * cr; r[v + 1] += y * cr; r[v + 2] += z * cr; r[v + 3] += q * cr;
        g[v] += x * cg; g[v + 1] += y * cg; g[v + 2] += z * cg; g[v + 3] += q * cg;
        b[v] += x * cb; b[v + 1] += y * cb; b[v + 2] += z * cb; b[v + 3] += q * cb;
      }
    }
    for (let i = 0; i < f.length; i += 4) {
      f[i] = r[i + 3];
      f[i + 1] = g[i + 3];
      f[i + 2] = b[i + 3];
      f[i + 3] = 1;
    }
  }
}

/** 供着色器使用的区域参数 */
export const volumeUniforms = () => {
  const {alley, street} = REGIONS;
  return {
    aMin: alley.min, aSize: alley.size, sMin: street.min, sSize: street.size,
    aN: alley.n, sN: street.n, sOx: street.ox,
  };
};
export const _voxel = {ALLEY_VOX, STREET_VOX, inside};
