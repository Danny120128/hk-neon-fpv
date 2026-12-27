import {V3, mix, norm} from './math';
import {MAT, Mat, WORLD, hex} from './mesh';
import {Rng, hash} from './rng';
import {World} from './world';

/**
 * 太平山。山形取自尖沙咀海旁看过去的轮廓，从画面右（-X，西）到左：
 * 西高山 → 太平山 → 炉峰峡（凌霄阁）→ 歌赋山 → 金马伦山 → 聂高信山 → 渣甸山。
 * 海拔按"最后一镜里山脊约为国金高度的七成"换算，比实景略高一点，楼群后面才读得出山形。
 */
const RIDGE: [number, number][] = [
  [-1750, 38], [-1420, 70], [-1130, 112], [-900, 176], [-745, 236], [-610, 312], [-492, 284], [-345, 356], [-218, 306], [-96, 268], [-26, 267],
  [86, 304], [215, 250], [382, 312], [508, 240], [642, 300], [772, 236], [902, 268], [1085, 182], [1310, 120], [1750, 46],
];
const FOOT = 30;
const CREST = 262;
/** 凌霄阁：炉峰峡正中，在最后一镜里落在中银与国金之间的空档 */
export const PEAK_TOWER: V3 = [-60, 265, CREST - 6];

const base = (x: number): number => {
  if (x <= RIDGE[0][0]) return RIDGE[0][1];
  for (let i = 0; i + 1 < RIDGE.length; i++) {
    const [a, h0] = RIDGE[i];
    const [b, h1] = RIDGE[i + 1];
    if (x <= b) {
      const f = (x - a) / (b - a);
      return mix(h0, h1, f * f * (3 - 2 * f));
    }
  }
  return RIDGE[RIDGE.length - 1][1];
};
/** 一维值噪声，范围 ±0.5 */
const wob = (x: number, k: number): number => {
  const i = Math.floor(x);
  const f = x - i;
  return mix(hash(i + 4096, k), hash(i + 4097, k), f * f * (3 - 2 * f)) - 0.5;
};
const clamp01 = (x: number): number => Math.min(1, Math.max(0, x));

export const terrain = (x: number, z: number): number => {
  const u = clamp01((z - FOOT) / (CREST - FOOT));
  const rise = 0.5 * u * u * (3 - 2 * u) + 0.5 * u;
  const flat = Math.exp(-(((x - PEAK_TOWER[0]) / 34) ** 2)); // 山顶广场削平
  const crest = (17 * wob(x / 78, 1) + 9 * wob(x / 33, 2) + 4.5 * wob(x / 13, 3) + 2.2 * wob(x / 6.5, 4)) * (1 - flat);
  // 从山脊伸下来的支脉与山谷，山腰最明显
  const spur = 1 - 2 * Math.abs(wob((x + 60 * wob(z / 90, 9)) / 118, 5)) * 2;
  const mid = 4 * u * (1 - u);
  return (base(x) + crest) * rise + spur * 25 * mid + 8 * wob(x / 24 + z * 0.02, 6) * mid;
};

/** 合成器里的贴山薄雾也要知道山脊在哪：同一组控制点直接写进 GLSL */
export const RIDGE_GLSL = /* glsl */ `
const vec2 RIDGE[${RIDGE.length}] = vec2[${RIDGE.length}](${RIDGE.map(([x, h]) => `vec2(${x.toFixed(1)}, ${h.toFixed(1)})`).join(', ')});
float ridgeAt(float x) {
  float h = RIDGE[0].y;
  for (int i = 0; i < ${RIDGE.length - 1}; i++) h = mix(h, RIDGE[i + 1].y, smoothstep(RIDGE[i].x, RIDGE[i + 1].x, x));
  return h;
}
`;

const mount = (w: World): void => {
  w.chunk('h:peak');
  const m: Mat = {id: MAT.TOWER, c: hex(0x1d2a2a), seed: 5, p0: 12, p1: 300};
  const xs: number[] = [];
  for (let x = -1740; x <= 1740; x += Math.abs(x) < 820 ? 6 : 15) xs.push(x);
  const rows = 22;
  const zs = Array.from({length: rows + 2}, (_, j) => (j <= rows ? FOOT + ((CREST - FOOT) * j) / rows : CREST + 60));
  const H = (x: number, z: number): number => (z > CREST ? terrain(x, CREST) - 46 : terrain(x, z));
  const ix = xs.map((x) => zs.map((z) => {
    const e = 3;
    const n = norm([H(x - e, z) - H(x + e, z), 2 * e, H(x, Math.min(z - e, CREST - 2 * e)) - H(x, Math.min(z + e, CREST))]);
    return w.g.vert([x, H(x, z), z], n, x, z, m);
  }));
  for (let i = 0; i + 1 < xs.length; i++) {
    for (let j = 0; j + 1 < zs.length; j++) {
      const [a, b, c, d] = [ix[i][j], ix[i + 1][j], ix[i + 1][j + 1], ix[i][j + 1]];
      w.g.idx.push(a, d, c, a, c, b);
    }
  }
};

/** 凌霄阁：两堵墙托起一只镬。远处只看得到剪影，所以整体放大约一倍半，轮廓灯勾边 */
const peakTower = (w: World): void => {
  w.chunk('h:lugard');
  const [x, y, z] = PEAK_TOWER;
  const shell: Mat = {id: MAT.TOWER, c: hex(0x9fb0bd), seed: 71, p0: 9, p1: 40};
  const lit: Mat = {id: MAT.TOWER, c: hex(0xd9d2c0), seed: 73, p0: 11, p1: 40};
  const box = (dx: number, dy: number, sx: number, sy: number, sz: number, m: Mat): void => w.g.box(WORLD, x + dx, y + dy, z, sx, sy, sz, m);
  box(0, -6, 62, 14, 20, shell);
  box(0, 4.5, 44, 7, 14.4, lit);
  for (const s of [-1, 1]) box(s * 11.5, 13, 6.5, 12, 13, shell);
  box(0, 12, 14, 8, 9, lit);
  const N = 22;
  const W = 29;
  const rim = (u: number): number => y + 32 + 2.6 * u * u;
  const bot = (u: number): number => y + 30.4 - 12.5 * Math.pow(Math.max(0, 1 - u * u), 0.62) + 1.6 * u * u;
  const at = (i: number): number => -1 + (2 * i) / N;
  const ln = (p: V3[], r: number, c: V3, p0: number): void => w.g.tube(p, r, 4, {id: MAT.EDGE, c, seed: 0, p0, p1: 0});
  for (let i = 0; i < N; i++) {
    const [u, v] = [at(i), at(i + 1)];
    const [xa, xb] = [x + u * W, x + v * W];
    for (const s of [-1, 1]) {
      const zf = z + s * 9;
      const q: [V3, V3, V3, V3] = [[xa, bot(u), zf], [xb, bot(v), zf], [xb, rim(v), zf], [xa, rim(u), zf]];
      if (s < 0) q.reverse();
      w.g.quad(q[0], q[1], q[2], q[3], shell, [0, 0, 5, 5], [0, 0, s]);
      // 镬身中段一圈观景窗
      const k = Math.abs(u + v) / 2;
      if (k < 0.8) {
        const [y0, y1] = [y + 25.4 + 2 * k, y + 28.6 + 1.4 * k];
        const e: [V3, V3, V3, V3] = [[xa, y0, zf + s * 0.2], [xb, y0, zf + s * 0.2], [xb, y1, zf + s * 0.2], [xa, y1, zf + s * 0.2]];
        if (s < 0) e.reverse();
        w.g.quad(e[0], e[1], e[2], e[3], lit, [0, 0, 3.2, 3], [0, 0, s]);
      }
    }
    w.g.quad([xa, bot(u), z - 9], [xb, bot(v), z - 9], [xb, bot(v), z + 9], [xa, bot(u), z + 9], shell, [0, 0, 5, 5]);
    w.g.quad([xa, rim(u), z + 9], [xb, rim(v), z + 9], [xb, rim(v), z - 9], [xa, rim(u), z - 9], shell, [0, 0, 5, 5]);
  }
  const curve = (f: (u: number) => number): V3[] => Array.from({length: N + 1}, (_, i): V3 => [x + at(i) * W, f(at(i)), z - 9.4]);
  // 隔着一公里多的雨雾，只该是一道微光
  ln(curve(rim), 0.42, [0.72, 0.86, 1], 0.60);
  ln(curve(bot), 0.32, [0.38, 0.64, 1], 0.42);
  ln([[x - 22, y + 8.3, z - 7.6], [x + 22, y + 8.3, z - 7.6]], 0.25, [1, 0.78, 0.5], 2.6);
};

/** 山顶发射塔的障碍灯，以及沿等高线走的山路灯 */
const ridgeLights = (w: World): void => {
  w.chunk('h:mast');
  const steel: Mat = {id: MAT.METAL, c: hex(0x59636b), seed: 2};
  const lamp = (p: V3, s: number, c: V3, p0: number): void => w.g.box(WORLD, p[0], p[1], p[2], s, s, s, {id: MAT.LAMP, c, p0});
  for (const [x, h] of [[-352, 26], [-336, 38], [-321, 22], [384, 24]]) {
    const y = terrain(x, CREST);
    w.g.cyl([x, y - 3, CREST - 2], [x, y + h, CREST - 2], 0.55, 5, steel, false, 0.22);
    lamp([x, y + h, CREST - 2], 1.3, [1, 0.10, 0.06], 9);
    lamp([x, y + h * 0.55, CREST - 2], 1.0, [1, 0.10, 0.06], 5);
  }
  const rng = new Rng(552);
  // 卢吉道、山顶道、旧山顶道：三段断断续续的灯串，被树林和山坳遮掉一部分
  for (const [x0, x1, u0, u1, step] of [[-520, -110, 0.80, 0.90, 12], [-20, 330, 0.66, 0.84, 14], [-300, 60, 0.50, 0.70, 15], [330, 700, 0.60, 0.68, 17]]) {
    for (let x = x0; x < x1; x += step * rng.range(0.8, 1.25)) {
      const f = (x - x0) / (x1 - x0);
      if (wob(x / 46, 21) < -0.12) continue;
      const z = FOOT + (CREST - FOOT) * (mix(u0, u1, f) + 0.05 * wob(x / 60, 22));
      lamp([x, terrain(x, z) + 3.2, z - 2], rng.range(0.7, 1.0), [1, 0.72, 0.42], rng.range(3, 6.5));
    }
  }
};

export const buildPeak = (w: World): void => {
  mount(w);
  peakTower(w);
  ridgeLights(w);
};
