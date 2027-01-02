import {V3, add, cross, mad, mul, norm, rotate} from './math';
import {Frame, MAT, Mat, SKIP, catenary, hex, local} from './mesh';
import {Rng} from './rng';
import {COPY, NEON, World, specFromCopy} from './world';

/** 由外法线与左下角建立立面局部坐标系：u 沿墙、v 向上、w 朝外 */
export const facadeFrame = (o: V3, n: V3): Frame => {
  const w = norm(n);
  return {o, u: norm(cross([0, 1, 0], w)), v: [0, 1, 0], w};
};

const WALLS = [0x8d9a92, 0xa89c8b, 0x9c8f92, 0x7f8f98, 0xb0a99a, 0x8a8578, 0x9aa39f, 0xa58d84, 0x868c94, 0x99a08a].map(hex);
const FRAMES = [0x3b4a46, 0x5a5f63, 0x4a3a34, 0x2f3a44, 0x6d6f70].map(hex);
const CLOTHS = [0xc9ccd2, 0x3f5c86, 0x8c2f38, 0xd9c9a8, 0x44464c, 0x6f8f86, 0xb76a7a, 0xe6e2da].map(hex);
/** 室内灯色：日光灯偏青绿、暖灯泡、冷白——香港住宅窗的典型混色 */
const ROOMS = [0xe9ffe9, 0xffd9a0, 0xf4fbff, 0xffc27a, 0xdfffee, 0xffe7c4, 0xffb46a].map(hex);

export interface Building {
  f: Frame;
  len: number;
  h: number;
  depth: number;
  seed: number;
  /** 底层净高 */
  gh: number;
  /** 细节楼层数（以上只画窗） */
  rich: number;
  ground: (b: Building, rng: Rng) => void;
  tag: string;
}

const tilt = (f: Frame, a: number, b: number, c: number, ang: number): Frame => ({
  o: local(f, a, b, c), u: f.u, v: rotate(f.v, f.u, ang), w: rotate(f.w, f.u, ang),
});

export const windowUnit = (w: World, rng: Rng, f: Frame, u: number, v: number, ww: number, wh: number, frame: V3, rich: boolean): void => {
  const lit = rng.chance(0.52) ? rng.range(0.35, 1.15) : 0;
  const m: Mat = {id: MAT.WINDOW, c: lit > 0 ? rng.pick(ROOMS) : frame, seed: rng.range(0, 97), p0: lit, p1: ww / wh};
  const P = (a: number, b: number): V3 => local(f, u + (a * ww) / 2, v + (b * wh) / 2, 0.02);
  w.g.quad(P(-1, -1), P(1, -1), P(1, 1), P(-1, 1), m, [0, 0, 1, 1], f.w);
  const fm: Mat = {id: MAT.CONCRETE, c: mul(frame, 1.2), seed: rng.f() * 50};
  w.g.box(f, u, v - wh / 2 - 0.05, 0.08, ww + 0.22, 0.09, 0.18, fm, SKIP.W0);
  if (lit > 0.5) w.light({p: local(f, u, v, 0.5), n: f.w, col: roomLinear(m.c!), power: lit * ww * wh * 0.16, radius: 4});
  if (!rich) return;

  // 雨篷
  if (rng.chance(0.55)) {
    const tf = tilt(f, u, v + wh / 2 + 0.2, 0, -0.35);
    w.g.box(tf, 0, 0, 0.3, ww + 0.3, 0.035, 0.62, {id: MAT.METAL, c: rng.pick(FRAMES), seed: rng.f() * 50});
  }
  // 冷气机
  if (rng.chance(0.62)) {
    const side = rng.sign();
    const au = rng.chance(0.5) ? u + side * (ww / 2 + 0.42) : u + side * 0.2;
    const av = au === u + side * 0.2 ? v - wh / 2 - 0.42 : v - wh / 2 + 0.25;
    acUnit(w, rng, f, au, av);
  }
  // 花笼
  if (rng.chance(0.3)) {
    const d = rng.range(0.42, 0.62);
    const cw = ww + 0.16;
    const ch = wh + 0.2;
    const gm: Mat = {id: MAT.GRILLE, c: mul(rng.pick(FRAMES), 0.9), seed: rng.f() * 50, p0: rng.pick([0.11, 0.14, 0.17]), p1: rng.int(0, 2)};
    w.g.box(f, u, v, 0.02 + d / 2, cw, ch, d, gm, SKIP.W0);
    w.g.box(f, u, v - ch / 2 + 0.02, 0.02 + d / 2, cw, 0.03, d, {id: MAT.METAL, c: rng.pick(FRAMES), seed: rng.f() * 9});
    const nb = rng.int(1, 3);
    for (let i = 0; i < nb; i++) {
      const s = rng.range(0.16, 0.3);
      w.g.box(f, u + rng.range(-0.4, 0.4) * ww, v - ch / 2 + 0.04 + s / 2, 0.05 + d * 0.5, s, s, s, {id: MAT.CRATE, c: rng.pick(CLOTHS), seed: rng.f() * 50});
    }
  }
  // 晾衫竹
  if (rng.chance(0.26)) laundry(w, rng, f, u, v - wh / 2 - 0.1);
};

export const roomLinear = (c: V3): V3 => [c[0] ** 2.2, c[1] ** 2.2, c[2] ** 2.2];

export const acUnit = (w: World, rng: Rng, f: Frame, u: number, v: number): void => {
  const aw = rng.range(0.68, 0.86);
  const ah = rng.range(0.44, 0.56);
  const ad = rng.range(0.4, 0.58);
  const c: V3 = mul(hex(0xb9b8ae), rng.range(0.7, 1));
  const seed = rng.f() * 60;
  w.g.box(f, u, v, 0.06 + ad / 2, aw, ah, ad, {id: MAT.CONCRETE, c, seed}, SKIP.W1 | SKIP.W0);
  const P = (a: number, b: number): V3 => local(f, u + (a * aw) / 2, v + (b * ah) / 2, 0.06 + ad);
  w.g.quad(P(-1, -1), P(1, -1), P(1, 1), P(-1, 1), {id: MAT.AC, c, seed, p0: rng.chance(0.5) ? 1 : 0, p1: aw / ah}, [0, 0, 1, 1], f.w);
  const br: Mat = {id: MAT.METAL, c: hex(0x55504a), seed};
  for (const s of [-0.38, 0.38]) w.g.box(f, u + s * aw, v - ah / 2 - 0.03, 0.05 + ad / 2, 0.04, 0.05, ad + 0.05, br);
};

const laundry = (w: World, rng: Rng, f: Frame, u: number, v: number): void => {
  const L = rng.range(1.0, 1.7);
  const a = local(f, u, v, 0.05);
  const b = add(mad(a, f.w, L), [0, 0.12, 0]);
  w.g.cyl(a, b, 0.018, 5, {id: MAT.BAMBOO, c: hex(0x9a8458), seed: rng.f() * 9});
  const n = rng.int(2, 4);
  for (let i = 0; i < n; i++) {
    const t = 0.22 + (i / n) * 0.72;
    const o = add(mul(a, 1 - t), mul(b, t));
    const cw = rng.range(0.22, 0.36);
    const ch = rng.range(0.4, 0.85);
    const m: Mat = {id: MAT.CLOTH, c: rng.pick(CLOTHS), seed: rng.f() * 80, p0: 0};
    const q = (s: number, y: number): V3 => add(mad(o, f.w, s * cw * 0.5), [0, y, 0]);
    w.g.quad(q(-1, -ch), q(1, -ch), q(1, 0), q(-1, 0), m, [0, 0, cw, ch], f.u);
    w.g.quad(q(1, -ch), q(-1, -ch), q(-1, 0), q(1, 0), m, [0, 0, cw, ch], mul(f.u, -1));
  }
};

export const pipeRun = (w: World, rng: Rng, f: Frame, u: number, v0: number, v1: number): void => {
  const r = rng.range(0.04, 0.075);
  const m: Mat = {id: MAT.METAL, c: rng.pick([hex(0x6d6a62), hex(0x5c4a3e), hex(0x7d8584), hex(0x4c5a55)]), seed: rng.f() * 80, p0: 1};
  w.g.cyl(local(f, u, v0, 0.09 + r), local(f, u, v1, 0.09 + r), r, 7, m);
  for (let y = v0 + rng.range(0.6, 2); y < v1; y += rng.range(2.4, 3.2)) {
    w.g.cyl(local(f, u, y, 0.09 + r), local(f, u, y + 0.13, 0.09 + r), r * 1.4, 7, m);
  }
};

const wallCables = (w: World, rng: Rng, f: Frame, len: number, v: number): void => {
  const n = rng.int(2, 4);
  for (let k = 0; k < n; k++) {
    const pts: V3[] = [];
    let u = rng.range(-0.2, 0.2);
    const y = v + k * 0.055;
    while (u < len) {
      const L = Math.min(rng.range(1.8, 3.0), len - u + 0.01);
      pts.push(...catenary(local(f, u, y, 0.08 + 0.02 * k), local(f, u + L, y, 0.08 + 0.02 * k), rng.range(0.03, 0.16), 5));
      u += L;
    }
    w.g.tube(pts, 0.016, 4, {id: MAT.WIRE, c: rng.pick([[0.05, 0.05, 0.055], [0.16, 0.16, 0.17], [0.1, 0.09, 0.08]] as V3[])}, true);
  }
};

/** 整栋唐楼：墙体 + 逐窗细节 + 管线 + 天台 */
export const building = (w: World, b: Building): void => {
  const rng = new Rng(b.seed * 7919 + 17);
  const {f, len: L, h} = b;
  const wall = rng.pick(WALLS);
  const tile = rng.pick([0, 0, 1, 1, 2]);
  const frame = rng.pick(FRAMES);
  w.solidBox(f, L / 2, h / 2, -b.depth / 2, L, h, b.depth, {id: MAT.WALL, c: wall, seed: b.seed, p0: tile, p1: h}, SKIP.V0 | SKIP.W0, b.tag);
  // 楼层腰线
  const fh = rng.range(2.85, 3.1);
  const floors = Math.max(1, Math.floor((h - b.gh - 0.4) / fh));
  const bays = Math.max(1, Math.round(L / rng.range(2.3, 2.9)));
  const bw = L / bays;
  const ledge = rng.chance(0.5);
  for (let i = 0; i < floors; i++) {
    const v = b.gh + (i + 0.5) * fh;
    const rich = i < b.rich;
    if (ledge && rich) w.g.box(f, L / 2, b.gh + i * fh, 0.06, L, 0.12, 0.12, {id: MAT.CONCRETE, c: mul(wall, 0.9), seed: b.seed + i}, SKIP.W0);
    for (let k = 0; k < bays; k++) {
      const u = (k + 0.5) * bw;
      const r = rng.f();
      if (rich && r < 0.13) {
        // 僭建露台铁皮屋
        const d = rng.range(0.7, 1.05);
        const c = rng.pick([hex(0x6f8079), hex(0x7c7468), hex(0x5f6b78), hex(0x8a8f8c)]);
        w.g.box(f, u, v - 0.1, d / 2, bw * 0.86, fh * 0.82, d, {id: MAT.SHUTTER, c, seed: rng.f() * 40, p0: 2}, SKIP.W0);
        const ww = bw * 0.66;
        const wh = 0.95;
        const ff: Frame = {...f, o: local(f, 0, 0, d)};
        windowUnit(w, rng, ff, u, v + 0.2, ww, wh, frame, false);
        w.collide(local(f, u - bw * 0.43, v - fh * 0.51, 0), local(f, u + bw * 0.43, v + fh * 0.31, d), 'balcony');
      } else if (r < 0.95) {
        windowUnit(w, rng, f, u + rng.range(-0.08, 0.08), v, rng.range(1.2, Math.min(1.75, bw * 0.72)), rng.range(1.15, 1.45), frame, rich);
      }
    }
  }
  // 立管
  for (let k = 0; k <= bays; k++) if (rng.chance(0.42)) pipeRun(w, rng, f, Math.min(L - 0.15, Math.max(0.15, k * bw)), rng.chance(0.5) ? 0.1 : b.gh, h - 0.2);
  wallCables(w, rng, f, L, b.gh + rng.range(-0.25, 0.1));
  if (rng.chance(0.6)) wallCables(w, rng, f, L, b.gh + fh * rng.int(1, 2) - 0.3);

  // 天台：女儿墙、水箱、僭建屋、鱼骨天线
  const cm: Mat = {id: MAT.CONCRETE, c: mul(wall, 0.85), seed: b.seed};
  w.g.box(f, L / 2, h + 0.45, -0.12, L, 0.9, 0.24, cm);
  w.g.box(f, L / 2, h + 0.45, -b.depth + 0.12, L, 0.9, 0.24, cm);
  for (const s of [0.12, L - 0.12]) w.g.box(f, s, h + 0.45, -b.depth / 2, 0.24, 0.9, b.depth, cm);
  const nt = rng.int(1, 3);
  for (let i = 0; i < nt; i++) {
    const tw = rng.range(1.4, 2.8);
    const th = rng.range(1.2, 2.6);
    w.solidBox(f, rng.range(tw / 2, L - tw / 2), h + th / 2, -rng.range(1.6, b.depth - 1.6), tw, th, rng.range(1.4, 2.4), {id: rng.chance(0.5) ? MAT.CONCRETE : MAT.SHUTTER, c: rng.pick(WALLS), seed: rng.f() * 99, p0: 2}, SKIP.V0, 'roof');
  }
  const na = rng.int(1, 3);
  for (let i = 0; i < na; i++) {
    const o = local(f, rng.range(0.6, L - 0.6), h, -rng.range(0.6, b.depth - 0.6));
    const ah = rng.range(1.6, 3.2);
    const am: Mat = {id: MAT.WIRE, c: [0.09, 0.09, 0.1]};
    w.g.tube([o, add(o, [0, ah, 0])], 0.022, 4, am, true);
    const dir = norm([rng.range(-1, 1), 0, rng.range(-1, 1)]);
    const top = add(o, [0, ah - 0.1, 0]);
    w.g.tube([mad(top, dir, -0.7), mad(top, dir, 0.7)], 0.014, 4, am, true);
    for (let k = -3; k <= 3; k++) {
      const c = mad(top, dir, k * 0.2);
      const s = cross(dir, [0, 1, 0]);
      const ll = 0.24 - k * 0.025;
      w.g.tube([mad(c, s, -ll), mad(c, s, ll)], 0.009, 3, am, true);
    }
  }
  b.ground(b, rng);
};

// ───────────────────────── 底层单元 ─────────────────────────
const SHOPCOL = [0xf4fff2, 0xfff1d6, 0xffe2b0, 0xeaf6ff, 0xfff6ea].map(hex);

export const shopFront = (w: World, rng: Rng, f: Frame, u: number, ww: number, gh: number, opts: {sign?: boolean; bright?: number; awning?: boolean} = {}): void => {
  const kind = rng.int(0, 4);
  const c = rng.pick(SHOPCOL);
  const bright = opts.bright ?? rng.range(0.8, 1.35);
  const sh = gh - 1.0;
  const P = (a: number, b: number): V3 => local(f, u + (a * ww) / 2, 0.06 + b * sh, 0.03);
  w.g.quad(P(-1, 0), P(1, 0), P(1, 1), P(-1, 1), {id: MAT.SHOP, c, seed: rng.range(0, 90), p0: bright, p1: ww / sh + kind * 100}, [0, 0, 1, 1], f.w);
  const pm: Mat = {id: MAT.METAL, c: hex(0x6b6c6e), seed: rng.f() * 40};
  for (const s of [-1, 1]) w.g.box(f, u + (s * ww) / 2, gh / 2, 0.1, 0.16, gh, 0.22, pm, SKIP.W0);
  w.light({p: local(f, u, 1.7, 0.9), n: f.w, col: roomLinear(c), power: bright * ww * 1.05, radius: 8});
  if (opts.sign !== false) {
    const cp = rng.pick(COPY.filter((x) => x.text.length >= 2 && !x.icon));
    const box = rng.chance(0.7) ? (rng.chance(0.5) ? 'light' : 'color') : cp.box;
    w.sign(specFromCopy(w, rng, {...cp, box, latin: undefined}, {
      c: local(f, u, gh - 0.48, 0.24), n: f.w, w: ww * 0.96, h: 0.82, d: 0.3, vertical: false, two: false, gain: 0.8, group: 0,
    }));
  }
  if (opts.awning !== false && rng.chance(0.6)) awning(w, rng, f, u, gh - 0.98, ww, rng.range(0.9, 1.4));
};

/** 帆布雨篷：红白蓝胶布或纯色 */
export const awning = (w: World, rng: Rng, f: Frame, u: number, v: number, ww: number, d: number): void => {
  const m: Mat = {id: MAT.CLOTH, c: rng.pick([hex(0x9c2b2b), hex(0x2f6f5c), hex(0x2c4f86), hex(0xb9b2a0)]), seed: rng.f() * 60, p0: rng.chance(0.45) ? 2 : 1};
  const a = local(f, u - ww / 2, v, 0.05);
  const b = local(f, u + ww / 2, v, 0.05);
  const c2 = local(f, u + ww / 2, v - d * 0.28, d);
  const d2 = local(f, u - ww / 2, v - d * 0.28, d);
  const n = norm(add(mul(f.v, 1), mul(f.w, 0.28)));
  w.g.quad(d2, c2, b, a, m, [0, 0, ww, d], n);
  w.g.quad(a, b, c2, d2, m, [0, 0, ww, d], mul(n, -1));
  const drop = 0.22;
  w.g.quad(add(d2, [0, -drop, 0]), add(c2, [0, -drop, 0]), c2, d2, {...m, seed: (m.seed ?? 0) + 1}, [0, 0, ww, drop], f.w);
};

export const shutter = (w: World, rng: Rng, f: Frame, u: number, ww: number, gh: number): void => {
  const sh = gh - 0.7;
  const c = rng.pick([hex(0x7c8a88), hex(0x6f7f94), hex(0x8f8a7c), hex(0x5e6d66), hex(0x94605a)]);
  w.g.box(f, u, sh / 2 + 0.04, 0.05, ww, sh, 0.06, {id: MAT.SHUTTER, c, seed: rng.f() * 90, p0: 1}, SKIP.W0);
  w.g.box(f, u, sh + 0.2, 0.17, ww + 0.1, 0.34, 0.34, {id: MAT.METAL, c: mul(c, 0.8), seed: rng.f() * 90}, SKIP.W0);
  if (rng.chance(0.55)) {
    const p = (a: number, b: number): V3 => local(f, u + rng.range(-0.1, 0.1) * 0 + a * 0.3 + (ww / 2 - 0.6) * 0.6, 1.35 + b * 0.42, 0.1);
    w.g.quad(p(-1, -1), p(1, -1), p(1, 1), p(-1, 1), {id: MAT.POSTER, c: rng.pick(CLOTHS), seed: rng.f() * 90, p1: 0.6}, [0, 0, 1, 1], f.w);
  }
};

/** 壁挂日光灯 */
export const tubeLamp = (w: World, f: Frame, u: number, v: number, col: V3, power: number, L = 1.1): void => {
  w.g.box(f, u, v + 0.05, 0.1, L + 0.1, 0.05, 0.12, {id: MAT.METAL, c: hex(0x777777)});
  w.g.box(f, u, v, 0.12, L, 0.045, 0.05, {id: MAT.LAMP, c: col, p0: 7});
  w.light({p: local(f, u, v - 0.1, 0.5), n: [0, 0, 0], col: roomLinear(col), power, radius: 8});
};

/** 街市红灯罩：半截锥形红胶灯罩 + 灯泡 */
export const marketLamp = (w: World, p: V3, cordTop: V3): void => {
  w.g.tube([cordTop, add(p, [0, 0.16, 0])], 0.012, 4, {id: MAT.WIRE, c: [0.03, 0.03, 0.03]}, true);
  w.g.cyl(add(p, [0, 0.17, 0]), add(p, [0, -0.05, 0]), 0.07, 12, {id: MAT.LAMP, c: hex(0xff2a1c), p0: 1.15, p1: 1}, false, 0.215);
  w.g.cyl(add(p, [0, -0.05, 0]), add(p, [0, 0.17, 0]), 0.21, 12, {id: MAT.LAMP, c: hex(0xffb27a), p0: 2.4, p1: 1}, false, 0.065, true);
  w.g.cyl(add(p, [0, -0.045, 0]), add(p, [0, 0.06, 0]), 0.055, 8, {id: MAT.LAMP, c: hex(0xffe0b0), p0: 13}, true, 0.03);
  w.light({p: add(p, [0, -0.25, 0]), col: [1.0, 0.36, 0.14], power: 1.15, radius: 5.5});
  w.collide(add(p, [-0.22, -0.06, -0.22]), add(p, [0.22, 0.2, 0.22]), 'lamp');
};

export const crateStack = (w: World, rng: Rng, x: number, z: number, n: number, maxH = 1.2): void => {
  let y = 0;
  for (let i = 0; i < n && y < maxH; i++) {
    const sw = rng.range(0.42, 0.62);
    const sh = rng.range(0.2, 0.34);
    const sd = rng.range(0.34, 0.46);
    const a = rng.range(-0.12, 0.12);
    const f: Frame = {o: [x + rng.range(-0.03, 0.03), y, z + rng.range(-0.03, 0.03)], u: [Math.cos(a), 0, Math.sin(a)], v: [0, 1, 0], w: [-Math.sin(a), 0, Math.cos(a)]};
    const c = rng.pick([hex(0xd9dcd9), hex(0xcfd4d6), hex(0x2f5fa0), hex(0xa8322c), hex(0x9b7a4c), hex(0x2f7a55)]);
    w.g.box(f, 0, sh / 2, 0, sw, sh, sd, {id: MAT.CRATE, c, seed: rng.f() * 99, p0: 1});
    y += sh + 0.005;
  }
  w.collide([x - 0.36, 0, z - 0.3], [x + 0.36, y, z + 0.3], 'crate');
};

/** 打伞行人：伞面 + 大衣剪影 */
export const pedestrian = (w: World, rng: Rng, x: number, z: number): void => {
  const h = rng.range(0.93, 1.06);
  const coat = rng.pick([hex(0x1d1f26), hex(0x2a2430), hex(0x33383a), hex(0x4a2a2a), hex(0x20303c)]);
  const m: Mat = {id: MAT.CLOTH, c: coat, seed: rng.f() * 30};
  const yaw = rng.range(0, 6.28);
  const lx = Math.cos(yaw) * 0.09;
  const lz = Math.sin(yaw) * 0.09;
  for (const s of [-1, 1]) w.g.cyl([x + lx * s, 0, z + lz * s], [x + lx * s * 0.8, 0.82 * h, z + lz * s * 0.8], 0.055, 6, {id: MAT.CLOTH, c: [0.05, 0.05, 0.07]}, false, 0.08);
  w.g.cyl([x, 0.62 * h, z], [x, 1.42 * h, z], 0.24, 9, m, false, 0.17);
  w.g.cyl([x, 1.42 * h, z], [x, 1.5 * h, z], 0.17, 9, m, true, 0.06);
  w.g.cyl([x, 1.48 * h, z], [x, 1.72 * h, z], 0.085, 8, {id: MAT.SKIN, c: hex(0x6b4c3b)}, true, 0.09);
  const uc = rng.pick([hex(0x15161a), hex(0x15161a), hex(0x26324a), hex(0x7c1f26), hex(0xb8c4c8), hex(0x5c2f55), hex(0x2f5a50)]);
  const top: V3 = [x + lx, 2.12 * h, z + lz];
  const um: Mat = {id: MAT.CLOTH, c: uc, seed: rng.f() * 30, p0: 3};
  const N = 8;
  for (let i = 0; i < N; i++) {
    const a0 = (i / N) * 6.2832;
    const a1 = ((i + 1) / N) * 6.2832;
    const R = 0.56;
    const e0: V3 = [top[0] + Math.cos(a0) * R, top[1] - 0.27, top[2] + Math.sin(a0) * R];
    const e1: V3 = [top[0] + Math.cos(a1) * R, top[1] - 0.27, top[2] + Math.sin(a1) * R];
    const k0: V3 = [top[0] + Math.cos(a0) * R * 0.6, top[1] - 0.09, top[2] + Math.sin(a0) * R * 0.6];
    const k1: V3 = [top[0] + Math.cos(a1) * R * 0.6, top[1] - 0.09, top[2] + Math.sin(a1) * R * 0.6];
    w.g.tri(top, k1, k0, um);
    w.g.quad(e0, k0, k1, e1, um);
    w.g.tri(top, k0, k1, um);
    w.g.quad(k0, e0, e1, k1, um);
  }
  w.g.cyl([top[0], 0.95 * h, top[2]], top, 0.012, 4, {id: MAT.METAL, c: hex(0x888888)});
  w.collide([x - 0.6, 0, z - 0.6], [x + 0.6, 2.15 * h, z + 0.6], 'pedestrian');
};

export {NEON};
