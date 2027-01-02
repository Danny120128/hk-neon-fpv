import {V3} from './math';
import {MAT, Mat, SKIP, WORLD, hex} from './mesh';
import {NEON, SIGN_STYLE, World} from './world';

/**
 * 车辆全部用截面放样 + 盒体拼出，局部坐标系车头朝 -Z，原点在车底中心。
 * 每辆车是独立 chunk，由 modelMatrix 驱动，子帧内也在移动，因此灯光会拉出真实光轨。
 */
const RED = hex(0xb3151c);
const SILVER = hex(0xb9bec4);

const wheels = (w: World, xs: number[], zs: number[], r: number, width: number): void => {
  for (const z of zs) {
    for (const x of xs) {
      const s = Math.sign(x);
      w.g.cyl([x - (s * width) / 2, r, z], [x + (s * width) / 2, r, z], r, 16, {id: MAT.RUBBER, c: hex(0x17181a)}, true);
      w.g.cyl([x + s * (width / 2 + 0.004), r, z], [x + s * (width / 2 + 0.012), r, z], r * 0.6, 12, {id: MAT.METAL, c: hex(0x9aa0a6)}, true);
    }
  }
};

const lamp = (w: World, x: number, y: number, z: number, sx: number, sy: number, facing: number, c: V3, p: number): void => {
  const m: Mat = {id: MAT.LAMP, c, p0: p};
  const a: V3 = [x - (sx / 2) * -facing, y - sy / 2, z];
  const b: V3 = [x + (sx / 2) * -facing, y - sy / 2, z];
  // facing=-1 朝 -Z（车头），+1 朝 +Z（车尾）
  if (facing < 0) w.g.quad([b[0], b[1], z], [a[0], a[1], z], [a[0], a[1] + sy, z], [b[0], b[1] + sy, z], m, [0, 0, 1, 1], [0, 0, -1]);
  else w.g.quad([x - sx / 2, y - sy / 2, z], [x + sx / 2, y - sy / 2, z], [x + sx / 2, y + sy / 2, z], [x - sx / 2, y + sy / 2, z], m, [0, 0, 1, 1], [0, 0, 1]);
};

/** 常亮小字牌（的士顶灯、巴士路线牌），直接写进招牌网格 */
const label = (w: World, c: V3, n: V3, sw: number, sh: number, style: number, col: V3, bg: V3, font: 'hei', text: string, gain: number): void => {
  const id = w.signs.length;
  w.signs.push({id, c: [0, -1e3, 0], w: sw, h: sh, group: 0, on: -1e3, buzz: 0, gain});
  const r: V3 = [n[2], 0, -n[0]];
  const up: V3 = [0, 1, 0];
  w.cur.sign.quad(c, r, up, n, sw / 2, sh / 2, [0, 0, 0, 0], [id, 0, style, 0], bg, [0.02, 0.02, 0.02], (x, y) => [x, y, sw / 2, sh / 2]);
  const cell = w.atlas.word(font, text);
  const em = Math.min((sw * 0.94) / (cell.w - 0.2), (sh * 0.92) / 0.95);
  w.cur.sign.quad([c[0] + n[0] * 0.006, c[1], c[2] + n[2] * 0.006], r, up, n, (cell.w * em) / 2, (cell.h * em) / 2,
    [cell.u0, cell.v0, cell.u1, cell.v1], [id, 1, style, em], col, [0.02, 0.02, 0.02], (x, y) => [x, y, sw / 2, sh / 2]);
};

interface Ring {z: number; wb: number; yb: number; wr: number; yr: number; y0?: number; ym?: number}
const section = (r: Ring): V3[] => {
  const y0 = r.y0 ?? 0.26;
  const ym = r.ym ?? y0 + (r.yb - y0) * 0.55;
  const {wb, yb, wr, yr, z} = r;
  const right: [number, number][] = [
    [wb * 0.88, y0], [wb, y0 + 0.1], [wb, ym], [wb * 0.985, yb], [wr, yr - 0.05], [wr * 0.82, yr],
  ];
  return [...right.map(([x, y]) => [x, y, z] as V3), ...right.reverse().map(([x, y]) => [-x, y, z] as V3)];
};

export const taxi = (w: World, key: string): void => {
  w.chunk(key);
  const rings: Ring[] = [
    {z: -2.32, wb: 0.74, yb: 0.56, wr: 0.68, yr: 0.62, y0: 0.32},
    {z: -2.22, wb: 0.82, yb: 0.69, wr: 0.76, yr: 0.75, y0: 0.26},
    {z: -1.25, wb: 0.85, yb: 0.8, wr: 0.78, yr: 0.9},
    {z: -1.08, wb: 0.85, yb: 0.84, wr: 0.76, yr: 0.93},
    {z: -0.42, wb: 0.85, yb: 0.88, wr: 0.63, yr: 1.43},
    {z: -0.2, wb: 0.85, yb: 0.88, wr: 0.64, yr: 1.47},
    {z: 0.72, wb: 0.85, yb: 0.88, wr: 0.64, yr: 1.47},
    {z: 0.92, wb: 0.85, yb: 0.88, wr: 0.64, yr: 1.42},
    {z: 1.45, wb: 0.85, yb: 0.87, wr: 0.76, yr: 0.98},
    {z: 2.2, wb: 0.83, yb: 0.82, wr: 0.76, yr: 0.92},
    {z: 2.33, wb: 0.76, yb: 0.6, wr: 0.7, yr: 0.66, y0: 0.32},
  ];
  const body: Mat = {id: MAT.PAINT, c: RED, seed: 3};
  const roof: Mat = {id: MAT.PAINT, c: SILVER, seed: 5};
  const glass: Mat = {id: MAT.GLASS, c: hex(0x0c1013), seed: 7};
  w.g.loft(rings.map(section), (i, k) => {
    const cabin = i >= 3 && i <= 7;
    if (cabin && (k === 3 || k === 7)) return i >= 4 && i <= 6 ? glass : i === 3 || i === 7 ? glass : body;
    if ((i === 3 || i === 7) && (k === 4 || k === 5 || k === 6)) return glass;
    if (i >= 4 && i <= 6 && k >= 4 && k <= 6) return roof;
    return body;
  });
  // B 柱、门缝、保险杠
  for (const s of [-1, 1]) {
    w.g.box(WORLD, s * 0.745, 1.16, 0.3, 0.03, 0.5, 0.07, body);
    w.g.box(WORLD, s * 0.855, 0.62, 0.25, 0.012, 0.44, 0.012, {id: MAT.RUBBER, c: [0.02, 0.02, 0.02]});
    w.g.box(WORLD, s * 0.86, 0.56, 0, 0.02, 0.05, 3.6, {id: MAT.METAL, c: hex(0x333538)});
    w.g.box(WORLD, s * 0.98, 0.96, -0.86, 0.2, 0.13, 0.09, body);
  }
  w.g.box(WORLD, 0, 0.42, -2.34, 1.62, 0.17, 0.14, {id: MAT.PAINT, c: hex(0x9aa0a4), seed: 1});
  w.g.box(WORLD, 0, 0.42, 2.35, 1.62, 0.17, 0.14, {id: MAT.PAINT, c: hex(0x9aa0a4), seed: 1});
  w.g.box(WORLD, 0, 0.61, -2.325, 0.72, 0.12, 0.04, {id: MAT.METAL, c: hex(0x222426)});
  for (const s of [-1, 1]) {
    lamp(w, s * 0.56, 0.61, -2.345, 0.3, 0.14, -1, hex(0xfff3dc), 26);
    lamp(w, s * 0.6, 0.66, 2.345, 0.26, 0.17, 1, hex(0xff1408), 9);
    lamp(w, s * 0.38, 0.66, 2.343, 0.12, 0.12, 1, hex(0xff8a30), 2.2);
  }
  // 车顶灯箱
  w.g.box(WORLD, 0, 1.55, 0.1, 0.42, 0.17, 0.2, {id: MAT.LAMP, c: hex(0xfff4e0), p0: 1.6});
  label(w, [0, 1.55, 0.203], [0, 0, 1], 0.42, 0.17, SIGN_STYLE.LIGHTBOX, NEON.red, [1, 0.95, 0.85], 'hei', 'TAXI', 1.1);
  label(w, [0, 1.55, -0.003], [0, 0, -1], 0.42, 0.17, SIGN_STYLE.LIGHTBOX, NEON.red, [1, 0.95, 0.85], 'hei', '的士', 1.1);
  w.g.box(WORLD, 0, 0.45, 2.425, 0.5, 0.12, 0.012, {id: MAT.LAMP, c: hex(0xffd23a), p0: 0.7});
  w.g.box(WORLD, 0, 0.45, -2.415, 0.5, 0.12, 0.012, {id: MAT.LAMP, c: hex(0xffffff), p0: 0.6});
  wheels(w, [-0.74, 0.74], [-1.36, 1.38], 0.31, 0.2);
};

/** 双层巴士 11.3 × 2.5 × 4.35 m */
export const bus = (w: World, key: string, livery: V3, band: V3, route: string, dest: string): void => {
  w.chunk(key);
  const L = 11.3;
  const H = 4.35;
  const W2 = 1.25;
  const body: Mat = {id: MAT.PAINT, c: livery, seed: 11};
  const dark: Mat = {id: MAT.RUBBER, c: hex(0x101113)};
  const sec = (z: number, inset: number, top: number): V3[] => {
    const hw = W2 - inset;
    const right: [number, number][] = [[hw * 0.96, 0.3], [hw, 0.42], [hw, 2.4], [hw, top - 0.24], [hw - 0.08, top - 0.07], [hw - 0.26, top]];
    return [...right.map(([x, y]) => [x, y, z] as V3), ...right.reverse().map(([x, y]) => [-x, y, z] as V3)];
  };
  const F = -L / 2;
  const R = L / 2;
  w.g.loft([sec(F, 0.1, H - 0.1), sec(F + 0.12, 0.02, H - 0.02), sec(F + 0.4, 0, H), sec(R - 0.25, 0, H), sec(R, 0.06, H - 0.08)], () => body);
  for (const s of [-1, 1]) {
    const x = s * (W2 + 0.006);
    const n: V3 = [s, 0, 0];
    const strip = (y0: number, y1: number, z0: number, z1: number, m: Mat): void => {
      if (s > 0) w.g.quad([x, y0, z1], [x, y0, z0], [x, y1, z0], [x, y1, z1], m, [0, 0, z1 - z0, y1 - y0], n);
      else w.g.quad([x, y0, z0], [x, y0, z1], [x, y1, z1], [x, y1, z0], m, [0, 0, z1 - z0, y1 - y0], n);
    };
    const win = (deck: number): Mat => ({id: MAT.BUSWIN, c: hex(deck ? 0xf2fbff : 0xfff6df), seed: deck + (s > 0 ? 0 : 5), p0: 1.25, p1: deck});
    strip(1.22, 2.14, F + 0.75, R - 0.9, win(0));
    strip(2.92, 3.84, F + 0.3, R - 0.35, win(1));
    strip(2.3, 2.78, F + 1.2, R - 0.6, {id: MAT.POSTER, c: band, seed: s > 0 ? 31 : 47, p0: 2, p1: 1});
    strip(0.62, 1.08, F + 0.5, R - 0.4, {id: MAT.PAINT, c: band, seed: 13});
    strip(0.34, 0.6, F + 0.5, R - 0.4, dark);
  }
  // 车头：上下层挡风 + 路线牌；车尾
  const fz = F - 0.01;
  const front = (y0: number, y1: number, hw: number, m: Mat): void =>
    w.g.quad([hw, y0, fz], [-hw, y0, fz], [-hw, y1, fz], [hw, y1, fz], m, [0, 0, hw * 2, y1 - y0], [0, 0, -1]);
  front(1.05, 2.2, 1.06, {id: MAT.BUSWIN, c: hex(0xe8f4ff), seed: 21, p0: 0.5, p1: 2});
  front(2.86, 3.88, 1.08, {id: MAT.BUSWIN, c: hex(0xf2fbff), seed: 22, p0: 1.05, p1: 3});
  label(w, [0.18, 2.53, fz - 0.012], [0, 0, -1], 1.5, 0.36, SIGN_STYLE.LED, [1.0, 0.5, 0.04], [0.01, 0.01, 0.01], 'hei', dest, 1.5);
  label(w, [-0.84, 2.53, fz - 0.012], [0, 0, -1], 0.46, 0.36, SIGN_STYLE.LED, [1.0, 0.5, 0.04], [0.01, 0.01, 0.01], 'hei', route, 1.5);
  const bz = R + 0.006;
  w.g.quad([-1.02, 2.95, bz], [1.02, 2.95, bz], [1.02, 3.75, bz], [-1.02, 3.75, bz], {id: MAT.BUSWIN, c: hex(0xf2fbff), seed: 24, p0: 0.9, p1: 3}, [0, 0, 2.04, 0.8], [0, 0, 1]);
  label(w, [0.62, 2.5, bz + 0.01], [0, 0, 1], 0.6, 0.36, SIGN_STYLE.LED, [1.0, 0.5, 0.04], [0.01, 0.01, 0.01], 'hei', route, 1.4);
  w.g.box(WORLD, -0.2, 1.55, bz, 1.1, 1.1, 0.03, {id: MAT.POSTER, c: band, seed: 77, p0: 2, p1: 1});
  w.g.box(WORLD, 0, 0.42, bz + 0.02, 2.3, 0.26, 0.08, dark);
  for (const s of [-1, 1]) {
    lamp(w, s * 0.92, 0.78, fz - 0.02, 0.34, 0.2, -1, hex(0xfff6e4), 24);
    lamp(w, s * 1.08, 1.0, bz + 0.02, 0.15, 0.42, 1, hex(0xff1206), 8);
    lamp(w, s * 1.08, 4.0, bz + 0.0, 0.14, 0.08, 1, hex(0xff1206), 4);
    // 后视镜
    w.g.box(WORLD, s * 1.36, 2.05, F - 0.12, 0.16, 0.36, 0.1, dark);
  }
  wheels(w, [-1.1, 1.1], [F + 2.6, R - 3.0, R - 1.65], 0.48, 0.28);
};

/** 公共小巴 */
export const minibus = (w: World, key: string): void => {
  w.chunk(key);
  const L = 6.4;
  const F = -L / 2;
  const R = L / 2;
  const cream: Mat = {id: MAT.PAINT, c: hex(0xe6dcc0), seed: 4};
  const green = hex(0x1e7a4e);
  const sec = (z: number, hw: number, top: number, y0 = 0.32): V3[] => {
    const right: [number, number][] = [[hw * 0.94, y0], [hw, y0 + 0.12], [hw, 1.4], [hw * 0.97, top - 0.24], [hw * 0.9, top - 0.06], [hw * 0.72, top]];
    return [...right.map(([x, y]) => [x, y, z] as V3), ...right.reverse().map(([x, y]) => [-x, y, z] as V3)];
  };
  w.g.loft([sec(F, 0.86, 1.3, 0.42), sec(F + 0.3, 0.98, 2.2), sec(F + 0.62, 1.0, 2.62), sec(R - 0.2, 1.0, 2.62), sec(R, 0.94, 2.5)], (i, k) =>
    i >= 1 && k >= 3 && k <= 7 ? (k === 3 || k === 7 ? cream : {id: MAT.PAINT, c: green, seed: 6}) : i === 0 && k === 5 ? {id: MAT.GLASS, c: hex(0x0b0f12), seed: 2} : cream);
  for (const s of [-1, 1]) {
    const x = s * 1.008;
    const a: V3 = [x, 1.28, s > 0 ? R - 0.5 : F + 0.75];
    const b: V3 = [x, 1.28, s > 0 ? F + 0.75 : R - 0.5];
    w.g.quad(a, b, [x, 2.08, b[2]], [x, 2.08, a[2]], {id: MAT.BUSWIN, c: hex(0xf4ffee), seed: 9, p0: 1.1, p1: 0}, [0, 0, L - 1.25, 0.8], [s, 0, 0]);
    lamp(w, s * 0.7, 0.8, F - 0.02, 0.28, 0.18, -1, hex(0xfff3d8), 22);
    lamp(w, s * 0.84, 0.95, R + 0.01, 0.14, 0.34, 1, hex(0xff1206), 8);
  }
  w.g.box(WORLD, 0, 2.76, F + 1.0, 1.2, 0.26, 0.2, {id: MAT.LAMP, c: hex(0xfff6e6), p0: 1.2}, SKIP.V0);
  label(w, [0, 2.76, F + 0.89], [0, 0, -1], 1.2, 0.26, SIGN_STYLE.LIGHTBOX, NEON.red, [1, 0.96, 0.88], 'hei', '小巴', 1);
  w.g.quad([-0.8, 1.35, R + 0.004], [0.8, 1.35, R + 0.004], [0.8, 2.15, R + 0.004], [-0.8, 2.15, R + 0.004], {id: MAT.BUSWIN, c: hex(0xf4ffee), seed: 29, p0: 0.8, p1: 3}, [0, 0, 1.6, 0.8], [0, 0, 1]);
  wheels(w, [-0.86, 0.86], [F + 1.2, R - 1.25], 0.38, 0.22);
};

// ───────────────────────── 车流编排 ─────────────────────────
export interface Mover {
  key: string;
  x: number;
  /** t=5.5s 时的 z */
  z: number;
  /** m/s，沿行驶方向 */
  v: number;
  /** -1 与镜头同向（见尾灯），+1 迎面（见大灯） */
  dir: number;
  half: V3;
}
const T_REF = 5.5;
const TAXI: V3 = [0.95, 0.86, 2.45];
const BUS: V3 = [1.42, 2.2, 5.8];
const MINI: V3 = [1.05, 1.45, 3.25];

/** 香港左行：同向在左（-X）见红尾灯，对向在右（+X）见白大灯 */
export const TRAFFIC: Mover[] = [
  {key: 'v:busA', x: -11.75, z: -17.6, v: 5.5, dir: -1, half: BUS},
  {key: 'v:busB', x: -6.45, z: -16.8, v: 6.5, dir: 1, half: BUS},
  {key: 'v:taxi', x: -14.75, z: -9.5, v: 6, dir: -1, half: TAXI},
  {key: 'v:taxi', x: -11.75, z: -6.2, v: 6, dir: -1, half: TAXI},
  {key: 'v:mini', x: -14.75, z: -20.5, v: 5, dir: -1, half: MINI},
  {key: 'v:taxi', x: -11.6, z: -31.5, v: 6.5, dir: -1, half: TAXI},
  {key: 'v:taxi', x: -14.7, z: -34.5, v: 6, dir: -1, half: TAXI},
  {key: 'v:busC', x: -14.75, z: -47.5, v: 5, dir: -1, half: BUS},
  {key: 'v:taxi', x: -11.5, z: -42.5, v: 6.8, dir: -1, half: TAXI},
  {key: 'v:taxi', x: -11.6, z: -58, v: 7, dir: -1, half: TAXI},
  {key: 'v:taxi', x: -14.6, z: -66, v: 7, dir: -1, half: TAXI},
  {key: 'v:taxi', x: -11.6, z: -78, v: 7, dir: -1, half: TAXI},
  {key: 'v:taxi', x: -4.35, z: -11.5, v: 6.5, dir: 1, half: TAXI},
  {key: 'v:taxi', x: -7.4, z: -53.5, v: 7.5, dir: 1, half: TAXI},
  {key: 'v:mini', x: -7.4, z: -63, v: 7, dir: 1, half: MINI},
  {key: 'v:taxi', x: -4.5, z: -60, v: 7.5, dir: 1, half: TAXI},
  {key: 'v:taxi', x: -4.5, z: -71, v: 7.5, dir: 1, half: TAXI},
  {key: 'v:busD', x: -7.4, z: -78, v: 6, dir: 1, half: BUS},
  {key: 'v:taxi', x: -4.5, z: -88, v: 7, dir: 1, half: TAXI},
  {key: 'v:taxi', x: -7.4, z: 3, v: 6, dir: 1, half: TAXI},
  {key: 'v:taxi', x: -11.75, z: 7, v: 6, dir: -1, half: TAXI},
  {key: 'v:mini', x: -14.75, z: 14, v: 6, dir: -1, half: MINI},
];
export const moverZ = (m: Mover, t: number): number => m.z + m.dir * m.v * (t - T_REF);

export const buildVehicles = (w: World): void => {
  taxi(w, 'v:taxi');
  minibus(w, 'v:mini');
  bus(w, 'v:busA', hex(0xa3181d), hex(0xe9d9a8), '1A', '尖沙咀碼頭');
  bus(w, 'v:busB', hex(0x9d1a1e), hex(0xf0ead8), '6', '中環');
  bus(w, 'v:busC', hex(0xc9a227), hex(0x3a1d5c), '104', '旺角');
  bus(w, 'v:busD', hex(0xa3181d), hex(0xe9d9a8), '9', '上環');
};
