import {V3, add, cross, len, mad, mul, norm, sub} from './math';

/** 材质编号（与 src/glsl/solid.ts 中的 MAT_* 一一对应） */
export const MAT = {
  WALL: 1,
  WINDOW: 2,
  AC: 3,
  METAL: 4,
  SHUTTER: 5,
  SHOP: 6,
  GRILLE: 7,
  CLOTH: 8,
  BAMBOO: 9,
  WIRE: 10,
  LAMP: 11,
  PAINT: 12,
  GLASS: 13,
  CONCRETE: 14,
  CRATE: 15,
  NET: 16,
  TUBE: 17,
  BUSWIN: 18,
  RUBBER: 19,
  POSTER: 20,
  SKIN: 21,
  TOWER: 30,
  EDGE: 31,
  SAIL: 32,
} as const;

/** 轮廓灯每段占几个数，见 Geo.bars */
export const BAR = 14;

export interface Mat {
  id: number;
  /** sRGB 0..1 */
  c?: V3;
  seed?: number;
  p0?: number;
  p1?: number;
  /** 所属楼栋的中轴 x：天际线光波按它逐栋点亮，整栋楼同时亮，不会在墙面上切出一条竖线 */
  cx?: number;
}

export interface Frame {
  o: V3;
  u: V3;
  v: V3;
  w: V3;
}
export const WORLD: Frame = {o: [0, 0, 0], u: [1, 0, 0], v: [0, 1, 0], w: [0, 0, 1]};
export const local = (f: Frame, a: number, b: number, c: number): V3 =>
  mad(mad(mad(f.o, f.u, a), f.v, b), f.w, c);
export const localDir = (f: Frame, a: number, b: number, c: number): V3 =>
  norm(add(add(mul(f.u, a), mul(f.v, b)), mul(f.w, c)));

export const hex = (h: number): V3 => [((h >> 16) & 255) / 255, ((h >> 8) & 255) / 255, (h & 255) / 255];

/** 面片剔除掩码：哪些面不生成 */
export const SKIP = {U0: 1, U1: 2, V0: 4, V1: 8, W0: 16, W1: 32};

/** 可增长的交错属性缓冲 */
export class Geo {
  pos: number[] = [];
  nor: number[] = [];
  uv: number[] = [];
  dat: number[] = [];
  col: number[] = [];
  idx: number[] = [];
  /** 轮廓灯的灯管三角形：只进镜像通道。主画面里灯管比一个像素还细，由 glsl/edge.ts 按它在曝光里扫过的面积来画 */
  idxM: number[] = [];
  /** 轮廓灯逐段参数，每段 BAR 个数：起点 半径｜终点 种子｜颜色 亮度｜模式 是否保底一像素宽 */
  bars: number[] = [];
  min: V3 = [1e9, 1e9, 1e9];
  max: V3 = [-1e9, -1e9, -1e9];

  vert(p: V3, n: V3, u: number, v: number, m: Mat): number {
    const i = this.pos.length / 3;
    this.pos.push(p[0], p[1], p[2]);
    this.nor.push(n[0], n[1], n[2]);
    this.uv.push(u, v);
    this.dat.push(m.id, m.seed ?? 0, m.p0 ?? 0, m.p1 ?? 0);
    const c = m.c ?? [0.5, 0.5, 0.5];
    this.col.push(c[0], c[1], c[2], m.cx ?? 1);
    for (let k = 0; k < 3; k++) {
      if (p[k] < this.min[k]) this.min[k] = p[k];
      if (p[k] > this.max[k]) this.max[k] = p[k];
    }
    return i;
  }

  /** 四边形 a→b→c→d 逆时针；法线缺省由顶点求 */
  quad(a: V3, b: V3, c: V3, d: V3, m: Mat, uv: [number, number, number, number] = [0, 0, 1, 1], n?: V3): void {
    const nn = n ?? norm(cross(sub(b, a), sub(d, a)));
    const [u0, v0, u1, v1] = uv;
    const i = this.vert(a, nn, u0, v0, m);
    this.vert(b, nn, u1, v0, m);
    this.vert(c, nn, u1, v1, m);
    this.vert(d, nn, u0, v1, m);
    this.idx.push(i, i + 1, i + 2, i, i + 2, i + 3);
  }

  tri(a: V3, b: V3, c: V3, m: Mat, uv: number[] = [0, 0, 1, 0, 0, 1], n?: V3): void {
    const nn = n ?? norm(cross(sub(b, a), sub(c, a)));
    const i = this.vert(a, nn, uv[0], uv[1], m);
    this.vert(b, nn, uv[2], uv[3], m);
    this.vert(c, nn, uv[4], uv[5], m);
    this.idx.push(i, i + 1, i + 2);
  }

  /** 局部坐标系内的长方体（中心 + 尺寸），uv 以米为单位 */
  box(f: Frame, cu: number, cv: number, cw: number, su: number, sv: number, sw: number, m: Mat, skip = 0): void {
    const P = (a: number, b: number, c: number): V3 =>
      local(f, cu + (a * su) / 2, cv + (b * sv) / 2, cw + (c * sw) / 2);
    if (!(skip & SKIP.W1)) this.quad(P(-1, -1, 1), P(1, -1, 1), P(1, 1, 1), P(-1, 1, 1), m, [0, 0, su, sv], f.w);
    if (!(skip & SKIP.W0)) this.quad(P(1, -1, -1), P(-1, -1, -1), P(-1, 1, -1), P(1, 1, -1), m, [0, 0, su, sv], mul(f.w, -1));
    if (!(skip & SKIP.U1)) this.quad(P(1, -1, 1), P(1, -1, -1), P(1, 1, -1), P(1, 1, 1), m, [0, 0, sw, sv], f.u);
    if (!(skip & SKIP.U0)) this.quad(P(-1, -1, -1), P(-1, -1, 1), P(-1, 1, 1), P(-1, 1, -1), m, [0, 0, sw, sv], mul(f.u, -1));
    if (!(skip & SKIP.V1)) this.quad(P(-1, 1, 1), P(1, 1, 1), P(1, 1, -1), P(-1, 1, -1), m, [0, 0, su, sw], f.v);
    if (!(skip & SKIP.V0)) this.quad(P(-1, -1, -1), P(1, -1, -1), P(1, -1, 1), P(-1, -1, 1), m, [0, 0, su, sw], mul(f.v, -1));
  }

  /**
   * 沿折线的圆管。thin=true 时顶点只存中心线，半径放在 p1，由顶点着色器保证
   * 至少约 1 像素宽并按比例降低亮度（避免远处电线/灯管闪烁断裂）。
   */
  tube(pts: V3[], r: number, seg: number, m: Mat, thin = false): void {
    const n = pts.length;
    let prev: V3 = [0, 1, 0];
    const base = this.pos.length / 3;
    const light = m.id === MAT.EDGE;
    const tri = light ? this.idxM : this.idx;
    let along = 0;
    for (let i = 0; i < n; i++) {
      if (light && i) this.bars.push(...pts[i - 1], r, ...pts[i], m.seed ?? 0, ...(m.c ?? [0.5, 0.5, 0.5]), m.p0 ?? 0, m.p1 ?? 0, m.cx === undefined ? 0 : 1);
      const t = norm(sub(pts[Math.min(n - 1, i + 1)], pts[Math.max(0, i - 1)]));
      let side = cross(t, prev);
      if (len(side) < 0.1) side = cross(t, [1, 0, 0]);
      if (len(side) < 0.1) side = cross(t, [0, 0, 1]);
      side = norm(side);
      const up = norm(cross(side, t));
      prev = up;
      if (i) along += len(sub(pts[i], pts[i - 1]));
      for (let k = 0; k <= seg; k++) {
        const a = (k / seg) * Math.PI * 2;
        const d = add(mul(side, Math.cos(a)), mul(up, Math.sin(a)));
        this.vert(thin ? pts[i] : mad(pts[i], d, r), d, (k / seg) * Math.PI * 2 * r, along, thin ? {...m, p1: r} : m);
      }
    }
    for (let i = 0; i < n - 1; i++) {
      for (let k = 0; k < seg; k++) {
        const a = base + i * (seg + 1) + k;
        const b = a + seg + 1;
        // (side, up, t) 是左手系，k 增大时绕轴顺时针转，三角形要反着写外壁才朝外
        tri.push(a, b + 1, a + 1, a, b, b + 1);
      }
    }
  }

  /** 远看只有一两个像素的小灯（中心、三边尺寸）：当成一小截轮廓灯，按曝光里扫过的面积来画，甩镜头时不会断成一串点 */
  bulb(p: V3, [sx, sy, sz]: V3, c: V3, p0: number, mode = 0): void {
    const m = Math.max(sx, sy, sz);
    const d: V3 = m === sy ? [0, m / 2, 0] : m === sz ? [0, 0, m / 2] : [m / 2, 0, 0];
    this.tube([sub(p, d), add(p, d)], Math.sqrt((sx * sy * sz) / m) / 2, 4, {id: MAT.EDGE, c, seed: 0, p0, p1: mode});
  }

  /** 圆柱 / 锥台（可带端盖）。inner：只画朝里的内壁，用于灯罩、烟囱口 */
  cyl(a: V3, b: V3, r: number, seg: number, m: Mat, caps = false, rb = r, inner = false): void {
    const t = norm(sub(b, a));
    let side = cross(t, [0, 1, 0]);
    if (len(side) < 0.1) side = cross(t, [1, 0, 0]);
    side = norm(side);
    const up = norm(cross(side, t));
    const L = len(sub(b, a));
    const base = this.pos.length / 3;
    for (let k = 0; k <= seg; k++) {
      const ang = (k / seg) * Math.PI * 2;
      const d = add(mul(side, Math.cos(ang)), mul(up, Math.sin(ang)));
      const n = inner ? mul(d, -1) : d;
      this.vert(mad(a, d, r), n, (k / seg) * Math.PI * 2 * r, 0, m);
      this.vert(mad(b, d, rb), n, (k / seg) * Math.PI * 2 * r, L, m);
    }
    for (let k = 0; k < seg; k++) {
      const i = base + k * 2;
      if (inner) this.idx.push(i, i + 2, i + 3, i, i + 3, i + 1);
      else this.idx.push(i, i + 3, i + 2, i, i + 1, i + 3);
    }
    if (caps) {
      for (const [c, n, rad, flip] of [[a, mul(t, -1), r, true], [b, t, rb, false]] as [V3, V3, number, boolean][]) {
        const ci = this.vert(c, n, 0, 0, m);
        for (let k = 0; k <= seg; k++) {
          const ang = (k / seg) * Math.PI * 2;
          const d = add(mul(side, Math.cos(ang)), mul(up, Math.sin(ang)));
          this.vert(mad(c, d, rad), n, Math.cos(ang) * rad, Math.sin(ang) * rad, m);
        }
        for (let k = 0; k < seg; k++) {
          if (flip) this.idx.push(ci, ci + k + 1, ci + k + 2);
          else this.idx.push(ci, ci + k + 2, ci + k + 1);
        }
      }
    }
  }

  /**
   * 截面放样：sections 为若干条同点数闭合截面（世界坐标），自动求平滑法线。
   * 用于车身、船体。
   */
  loft(sections: V3[][], m: (ring: number, k: number) => Mat, smoothAngle = 0.7, closeEnds = true): void {
    const R = sections.length;
    const K = sections[0].length;
    const face: V3[][] = [];
    for (let i = 0; i < R - 1; i++) {
      face.push([]);
      for (let k = 0; k < K; k++) {
        const a = sections[i][k];
        const b = sections[i][(k + 1) % K];
        const c = sections[i + 1][(k + 1) % K];
        const d = sections[i + 1][k];
        const n = cross(sub(c, a), sub(d, b));
        face[i].push(len(n) < 1e-9 ? [0, 1, 0] : norm(n));
      }
    }
    const vn = (i: number, k: number, fi: number, fk: number): V3 => {
      const f0 = face[fi][fk];
      let s: V3 = [0, 0, 0];
      for (const ii of [i - 1, i]) {
        if (ii < 0 || ii >= R - 1) continue;
        for (const kk of [(k - 1 + K) % K, k % K]) {
          const f = face[ii][kk];
          if (f[0] * f0[0] + f[1] * f0[1] + f[2] * f0[2] > smoothAngle) s = add(s, f);
        }
      }
      return norm(len(s) < 1e-6 ? f0 : s);
    };
    for (let i = 0; i < R - 1; i++) {
      for (let k = 0; k < K; k++) {
        const mt = m(i, k);
        const k1 = (k + 1) % K;
        const pts: [V3, V3, number, number][] = [
          [sections[i][k], vn(i, k, i, k), 0, 0],
          [sections[i][k1], vn(i, k1, i, k), 1, 0],
          [sections[i + 1][k1], vn(i + 1, k1, i, k), 1, 1],
          [sections[i + 1][k], vn(i + 1, k, i, k), 0, 1],
        ];
        const b = this.pos.length / 3;
        for (const [p, n, u, v] of pts) this.vert(p, n, u, v, mt);
        this.idx.push(b, b + 1, b + 2, b, b + 2, b + 3);
      }
    }
    if (closeEnds) {
      for (const [ring, flip] of [[0, true], [R - 1, false]] as [number, boolean][]) {
        const s = sections[ring];
        const c = mul(s.reduce((a, b) => add(a, b), [0, 0, 0] as V3), 1 / K);
        for (let k = 0; k < K; k++) {
          const a = s[k];
          const b = s[(k + 1) % K];
          if (flip) this.tri(c, b, a, m(ring, k));
          else this.tri(c, a, b, m(ring, k));
        }
      }
    }
  }
}

/** 悬链线采样 */
export const catenary = (a: V3, b: V3, sag: number, n: number): V3[] =>
  Array.from({length: n + 1}, (_, i) => {
    const t = i / n;
    const p = add(mul(a, 1 - t), mul(b, t));
    return [p[0], p[1] - sag * 4 * t * (1 - t), p[2]];
  });
