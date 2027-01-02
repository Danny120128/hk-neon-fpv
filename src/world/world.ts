import {positionAt} from '../film/path';
import {T} from '../film/timeline';
import {Cell, FontKey, GlyphAtlas} from './glyphs';
import {V3, add, cross, dot, mad, mul, norm, sub} from './math';
import {Frame, Geo, MAT, Mat, SKIP, WORLD, hex, local} from './mesh';
import {Rng} from './rng';

// ───────────────────────── 颜色 ─────────────────────────
/** 霓虹灯管的线性 RGB（气体放电的窄谱，刻意高饱和） */
export const NEON = {
  red: [1.0, 0.035, 0.03] as V3,
  orange: [1.0, 0.17, 0.025] as V3,
  amber: [1.0, 0.4, 0.05] as V3,
  yellow: [1.0, 0.68, 0.1] as V3,
  green: [0.06, 1.0, 0.24] as V3,
  teal: [0.03, 0.95, 0.62] as V3,
  cyan: [0.03, 0.7, 1.0] as V3,
  blue: [0.05, 0.18, 1.0] as V3,
  violet: [0.4, 0.07, 1.0] as V3,
  magenta: [1.0, 0.04, 0.55] as V3,
  pink: [1.0, 0.24, 0.46] as V3,
  warm: [1.0, 0.7, 0.4] as V3,
  white: [0.86, 0.94, 1.0] as V3,
} as const;
export type NeonName = keyof typeof NEON;

// ───────────────────────── 数据结构 ─────────────────────────
export interface Light {
  p: V3;
  /** 发光面朝向；[0,0,0] 表示全向 */
  n: V3;
  col: V3;
  power: number;
  radius: number;
  two: boolean;
  /** 归属招牌（-1 为常亮） */
  sign: number;
}
export interface Sign {
  id: number;
  c: V3;
  w: number;
  h: number;
  /** 节拍组：0 常亮，1 跟底鼓，2 跟拍掌 */
  group: number;
  /** 点亮时刻（秒）；巷内招牌由冲击波到达时间决定 */
  on: number;
  /** 坏灯管的闪烁强度 */
  buzz: number;
  gain: number;
}
export interface Collider {
  min: V3;
  max: V3;
  tag: string;
}

export const SIGN_STYLE = {OUTLINE: 0, SINGLE: 1, LIGHTBOX: 2, COLORBOX: 3, OPEN: 4, LED: 5} as const;

/** 招牌专用网格：面板 / 字身 / 悬空灯管三层 */
export class SignGeo {
  pos: number[] = [];
  nor: number[] = [];
  uv: number[] = [];
  a: number[] = [];
  col: number[] = [];
  col2: number[] = [];
  loc: number[] = [];
  idx: number[] = [];
  min: V3 = [1e9, 1e9, 1e9];
  max: V3 = [-1e9, -1e9, -1e9];

  quad(
    c: V3, r: V3, up: V3, n: V3, hw: number, hh: number,
    uv: [number, number, number, number],
    a: [number, number, number, number],
    col: V3, col2: V3,
    loc: (x: number, y: number) => [number, number, number, number],
  ): void {
    const b = this.pos.length / 3;
    const [u0, v0, u1, v1] = uv;
    for (const [x, y, u, v] of [[-1, -1, u0, v0], [1, -1, u1, v0], [1, 1, u1, v1], [-1, 1, u0, v1]]) {
      const p = mad(mad(c, r, x * hw), up, y * hh);
      this.pos.push(...p);
      this.nor.push(...n);
      this.uv.push(u, v);
      this.a.push(...a);
      this.col.push(...col);
      this.col2.push(...col2);
      this.loc.push(...loc(x * hw, y * hh));
      for (let k = 0; k < 3; k++) {
        if (p[k] < this.min[k]) this.min[k] = p[k];
        if (p[k] > this.max[k]) this.max[k] = p[k];
      }
    }
    this.idx.push(b, b + 1, b + 2, b, b + 2, b + 3);
  }
}

export interface Chunk {
  key: string;
  solid: Geo;
  sign: SignGeo;
}

export interface SignItem {
  cell: Cell;
  x: number;
  y: number;
  /** 每 em 对应的米数 */
  em: number;
  col?: V3;
}

export interface SignSpec {
  c: V3;
  n: V3;
  w: number;
  h: number;
  d?: number;
  style: number;
  items: SignItem[];
  col: V3;
  border?: V3;
  /** 面板底色（sRGB） */
  panel?: V3;
  two?: boolean;
  group?: number;
  on?: number;
  gain?: number;
  buzz?: number;
  /** 支撑臂从墙伸出的方向与长度 */
  arm?: {dir: V3; len: number};
  /** 允许离航线很近（用于特意安排的贴脸穿越） */
  hero?: boolean;
}

/** 航线采样：生成物件时直接避让 */
const PATH: V3[] = [];
for (let t = -0.2; t < 9.0; t += 1 / 240) PATH.push(positionAt(t));

export class World {
  atlas = new GlyphAtlas();
  chunks = new Map<string, Chunk>();
  lights: Light[] = [];
  signs: Sign[] = [];
  colliders: Collider[] = [];
  cur!: Chunk;

  chunk(key: string): Chunk {
    let c = this.chunks.get(key);
    if (!c) {
      c = {key, solid: new Geo(), sign: new SignGeo()};
      this.chunks.set(key, c);
    }
    this.cur = c;
    return c;
  }
  get g(): Geo {
    return this.cur.solid;
  }

  collide(min: V3, max: V3, tag: string): void {
    this.colliders.push({
      min: [Math.min(min[0], max[0]), Math.min(min[1], max[1]), Math.min(min[2], max[2])],
      max: [Math.max(min[0], max[0]), Math.max(min[1], max[1]), Math.max(min[2], max[2])],
      tag,
    });
  }

  /** AABB 与航线之间的净空（米） */
  clearance(min: V3, max: V3): number {
    let best = 1e9;
    for (const p of PATH) {
      let d = 0;
      for (let k = 0; k < 3; k++) {
        const e = Math.max(min[k] - p[k], 0, p[k] - max[k]);
        d += e * e;
      }
      if (d < best) best = d;
    }
    return Math.sqrt(best);
  }

  /** 实心盒子，同时登记碰撞体 */
  solidBox(f: Frame, cu: number, cv: number, cw: number, su: number, sv: number, sw: number, m: Mat, skip = 0, tag?: string): void {
    this.g.box(f, cu, cv, cw, su, sv, sw, m, skip);
    if (tag) {
      const a = local(f, cu - su / 2, cv - sv / 2, cw - sw / 2);
      const b = local(f, cu + su / 2, cv + sv / 2, cw + sw / 2);
      this.collide(a, b, tag);
    }
  }

  light(l: Partial<Light> & {p: V3; col: V3; power: number}): void {
    this.lights.push({n: [0, 0, 0], radius: 9, two: false, sign: -1, ...l});
  }

  // ───────── 招牌 ─────────
  /** 返回 false 表示因离航线太近被放弃 */
  sign(s: SignSpec): boolean {
    const n = norm(s.n);
    const up: V3 = [0, 1, 0];
    const r = norm(cross(up, n));
    const d = s.d ?? 0.24;
    const ext: V3 = [
      Math.abs(r[0]) * s.w * 0.5 + Math.abs(n[0]) * (d * 0.5 + 0.1),
      s.h * 0.5,
      Math.abs(r[2]) * s.w * 0.5 + Math.abs(n[2]) * (d * 0.5 + 0.1),
    ];
    const lo = sub(s.c, ext);
    const hi = add(s.c, ext);
    if (this.clearance(lo, hi) < (s.hero ? 0.42 : 1.0)) return false;
    this.collide(lo, hi, 'sign');

    const id = this.signs.length;
    this.signs.push({
      id, c: s.c, w: s.w, h: s.h,
      group: s.group ?? 0,
      on: s.on ?? -1,
      buzz: s.buzz ?? 0,
      gain: s.gain ?? 1,
    });
    const border = s.border ?? s.col;
    const panel = s.panel ?? [0.07, 0.065, 0.075];
    const f: Frame = {o: s.c, u: r, v: up, w: n};
    const open = s.style === SIGN_STYLE.OPEN;
    const steel: Mat = {id: MAT.METAL, c: hex(0x4a4b50), seed: id * 0.37};

    if (open) {
      // 空心钢架：外框 + 横竖撑
      const t = 0.05;
      for (const y of [-1, 1]) this.g.box(f, 0, (y * s.h) / 2, 0, s.w, t, t, steel);
      for (const x of [-1, 1]) this.g.box(f, (x * s.w) / 2, 0, 0, t, s.h, t, steel);
      const nx = Math.max(1, Math.round(s.w / 1.1));
      const ny = Math.max(1, Math.round(s.h / 1.1));
      for (let i = 1; i < nx; i++) this.g.box(f, -s.w / 2 + (i * s.w) / nx, 0, 0, 0.028, s.h, 0.028, steel);
      for (let i = 1; i < ny; i++) this.g.box(f, 0, -s.h / 2 + (i * s.h) / ny, 0, s.w, 0.028, 0.028, steel);
    } else {
      this.g.box(f, 0, 0, 0, s.w, s.h, d, {id: MAT.METAL, c: mul(panel, 0.8), seed: id * 0.73}, SKIP.W0 | SKIP.W1);
    }

    const sides = s.two === false ? [1] : [1, -1];
    for (const side of sides) {
      const nn = mul(n, side);
      const rr = mul(r, side);
      const lift = open ? 0.05 : d / 2;
      if (!open) {
        this.cur.sign.quad(
          mad(s.c, nn, lift), rr, up, nn, s.w / 2, s.h / 2, [0, 0, 0, 0],
          [id, 0, s.style, 0], border, panel, (x, y) => [x, y, s.w / 2, s.h / 2],
        );
      }
      for (const it of s.items) {
        const hw = (it.cell.w * it.em) / 2;
        const hh = (it.cell.h * it.em) / 2;
        // 正反面文字都要正读：反面的局部 x 轴已随 rr 翻转
        const base = add(mad(s.c, rr, it.x), [0, it.y, 0]);
        const col = it.col ?? s.col;
        const uv: [number, number, number, number] = [it.cell.u0, it.cell.v0, it.cell.u1, it.cell.v1];
        const loc = (x: number, y: number): [number, number, number, number] => [it.x + x, it.y + y, s.w / 2, s.h / 2];
        if (!open) this.cur.sign.quad(mad(base, nn, lift + 0.006), rr, up, nn, hw, hh, uv, [id, 1, s.style, it.em], col, panel, loc);
        if (s.style === SIGN_STYLE.OUTLINE || s.style === SIGN_STYLE.SINGLE || open) {
          this.cur.sign.quad(mad(base, nn, lift + 0.075), rr, up, nn, hw, hh, uv, [id, 2, s.style, it.em], col, panel, loc);
        }
      }
    }

    // 支撑臂与拉索
    if (s.arm) {
      const {dir, len: L} = s.arm;
      const along = Math.abs(dot(dir, r)) * s.w * 0.5 + Math.abs(dot(dir, n)) * d * 0.5;
      const at = mad(s.c, dir, along);
      for (const y of [s.h * 0.36, -s.h * 0.36]) {
        const a = add(at, [0, y, 0]);
        this.g.cyl(a, mad(a, dir, L), 0.035, 5, steel);
      }
      const top = add(at, [0, s.h * 0.5, 0]);
      this.g.tube([top, add(mad(top, dir, L), [0, L * 0.9, 0])], 0.012, 4, {id: MAT.WIRE, c: [0.05, 0.05, 0.06]}, true);
      const far = add(mad(s.c, dir, -along * 0.8), [0, s.h * 0.5, 0]);
      this.g.tube([far, add(mad(at, dir, L), [0, s.h * 0.5 + L + s.w * 0.7, 0])], 0.012, 4, {id: MAT.WIRE, c: [0.05, 0.05, 0.06]}, true);
    }

    // 登记到光照体积：灯箱比霓虹管更"面"，功率按面积
    const area = s.w * s.h;
    const lit = s.style === SIGN_STYLE.LIGHTBOX || s.style === SIGN_STYLE.COLORBOX;
    const tint = lit
      ? s.style === SIGN_STYLE.LIGHTBOX ? mul(add(mul(border, 0.6), [0.35, 0.34, 0.32]), 1) : border
      : mul(add(mul(s.col, 0.62), mul(border, 0.38)), 1);
    const power = Math.sqrt(area) * area ** 0.32 * (lit ? 1.5 : 1.55) * (s.gain ?? 1);
    const cells = s.h > s.w * 1.8 ? 2 : 1;
    for (let i = 0; i < cells; i++) {
      const y = cells === 1 ? 0 : (i - 0.5) * s.h * 0.5;
      this.light({p: add(s.c, [0, y, 0]), n, col: tint, power: power / cells, radius: 6 + Math.sqrt(area) * 1.9, two: s.two !== false, sign: id});
    }
    return true;
  }
}

// ───────────────────────── 招牌内容库 ─────────────────────────
type Icon = 'bowl' | 'cup' | 'fish' | 'pawn' | 'arrow' | 'tile' | 'glass' | 'star';
export interface Copy {
  font: FontKey;
  text: string;
  icon?: Icon;
  latin?: string;
  col: NeonName;
  border: NeonName;
  /** 灯箱类：底色名 */
  box?: 'light' | 'color';
  single?: boolean;
}

export const COPY: Copy[] = [
  {font: 'wei', text: '金龍大酒樓', col: 'red', border: 'amber'},
  {font: 'song', text: '鐘錶珠寶', col: 'green', border: 'red'},
  {font: 'round', text: '茶餐廳', icon: 'cup', col: 'cyan', border: 'magenta', single: true},
  {font: 'hei', text: '麻雀耍樂', icon: 'tile', col: 'yellow', border: 'red'},
  {font: 'retro', text: '冰室', col: 'cyan', border: 'white', latin: 'CAFE'},
  {font: 'hei', text: '雲吞麵', icon: 'bowl', col: 'amber', border: 'red'},
  {font: 'wei', text: '海鮮酒家', icon: 'fish', col: 'red', border: 'blue'},
  {font: 'round', text: '酒吧', icon: 'glass', latin: 'BAR', col: 'magenta', border: 'cyan', single: true},
  {font: 'song', text: '參茸海味', col: 'red', border: 'yellow', box: 'light'},
  {font: 'retro', text: '涼茶', col: 'green', border: 'white', box: 'light'},
  {font: 'song', text: '跌打', col: 'red', border: 'warm', box: 'light'},
  {font: 'hei', text: '燒臘飯', col: 'yellow', border: 'red', box: 'color'},
  {font: 'wei', text: '藥房', col: 'red', border: 'green'},
  {font: 'round', text: '糖水甜品', col: 'pink', border: 'violet', single: true},
  {font: 'round', text: '卡拉OK', col: 'violet', border: 'cyan', single: true},
  {font: 'retro', text: '煲仔飯', icon: 'bowl', col: 'orange', border: 'amber'},
  {font: 'tube', text: 'HOTEL', col: 'red', border: 'blue', single: true},
  {font: 'wei', text: '上環', col: 'teal', border: 'cyan'},
  {font: 'song', text: '金行', col: 'amber', border: 'red'},
  {font: 'retro', text: '戲院', icon: 'star', col: 'magenta', border: 'yellow'},
  {font: 'round', text: '唱片', col: 'cyan', border: 'blue', single: true},
  {font: 'hei', text: '桌球', col: 'green', border: 'cyan'},
  {font: 'round', text: '髮型', col: 'pink', border: 'cyan', single: true},
  {font: 'hei', text: '士多', col: 'white', border: 'red', box: 'color'},
  {font: 'retro', text: '大排檔', col: 'amber', border: 'orange'},
  {font: 'hei', text: '電器', col: 'white', border: 'blue', box: 'color'},
  {font: 'song', text: '旅館', col: 'red', border: 'pink'},
  {font: 'wei', text: '龍鳳茶樓', col: 'green', border: 'red'},
  {font: 'hei', text: '眼鏡', col: 'cyan', border: 'white', box: 'light'},
  {font: 'song', text: '蛇王', col: 'green', border: 'amber'},
  {font: 'wei', text: '鴻運', col: 'red', border: 'amber'},
  {font: 'round', text: '通宵營業', col: 'red', border: 'red', single: true},
];

const PANELS = [0x14100f, 0x0f1614, 0x1b0d0f, 0x10121c, 0x171310];

/** 竖招：图标/汉字自上而下排列 */
export const verticalItems = (w: World, c: Copy, sw: number, sh: number): SignItem[] => {
  const items: SignItem[] = [];
  const chars = [...c.text];
  const latinH = c.latin ? 0.62 : 0;
  const slots = chars.length + (c.icon ? 0.95 : 0) + latinH;
  const m = 0.14;
  const em = Math.min((sw - 2 * m) / 1.0, (sh - 2 * m) / slots);
  const pitch = Math.min(em * 1.12, (sh - 2 * m) / slots);
  let y = (pitch * slots) / 2;
  if (c.icon) {
    y -= pitch * 0.475;
    items.push({cell: w.atlas.icon(c.icon), x: 0, y, em: em * 0.86, col: NEON[c.border]});
    y -= pitch * 0.475;
  }
  for (const ch of chars) {
    y -= pitch / 2;
    items.push({cell: w.atlas.char(c.font, ch), x: 0, y, em: em * 0.98});
    y -= pitch / 2;
  }
  if (c.latin) {
    const cell = w.atlas.word('tube', c.latin);
    y -= (pitch * latinH) / 2;
    items.push({cell, x: 0, y, em: Math.min(em * 0.5, (sw - 2 * m) / cell.w), col: NEON[c.border]});
  }
  return items;
};

/** 横招 */
export const horizontalItems = (w: World, c: Copy, sw: number, sh: number): SignItem[] => {
  const items: SignItem[] = [];
  const chars = [...c.text];
  const m = 0.14;
  const slots = chars.length + (c.icon ? 1 : 0);
  const latin = c.latin ? 0.4 : 0;
  const em = Math.min((sw - 2 * m) / slots, (sh - 2 * m) / (1 + latin));
  const pitch = Math.min(em * 1.14, (sw - 2 * m) / slots);
  const cy = (latin * em) / 2;
  let x = (-pitch * slots) / 2;
  if (c.icon) {
    items.push({cell: w.atlas.icon(c.icon), x: x + pitch / 2, y: cy, em: em * 0.88, col: NEON[c.border]});
    x += pitch;
  }
  for (const ch of chars) {
    items.push({cell: w.atlas.char(c.font, ch), x: x + pitch / 2, y: cy, em: em * 0.96});
    x += pitch;
  }
  if (c.latin) {
    const cell = w.atlas.word('tube', c.latin);
    items.push({cell, x: 0, y: -em * 0.56, em: em * 0.36, col: NEON[c.border]});
  }
  return items;
};

/** 由文案直接生成一块招牌的规格 */
export const specFromCopy = (
  w: World, rng: Rng, c: Copy,
  o: {c: V3; n: V3; w: number; h: number; vertical: boolean} & Partial<SignSpec>,
): SignSpec => {
  const style = c.box === 'light' ? SIGN_STYLE.LIGHTBOX : c.box === 'color' ? SIGN_STYLE.COLORBOX : c.single ? SIGN_STYLE.SINGLE : SIGN_STYLE.OUTLINE;
  return {
    style,
    col: NEON[c.col],
    border: NEON[c.border],
    panel: hex(rng.pick(PANELS)),
    items: o.vertical ? verticalItems(w, c, o.w, o.h) : horizontalItems(w, c, o.w, o.h),
    group: rng.chance(0.4) ? 1 : rng.chance(0.5) ? 2 : 0,
    buzz: rng.chance(0.12) ? rng.range(0.5, 1) : 0,
    ...o,
  };
};

export const facing = (n: V3): Frame => ({...WORLD, w: n});
export const STREET_LIGHTS_ON = T.street;
