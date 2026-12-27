import {V3, add, mix, mix3, norm, sub} from './math';
import {Frame, Geo, MAT, Mat, SKIP, WORLD, catenary, hex, local} from './mesh';
import {buildPeak, terrain} from './peak';
import {Rng} from './rng';
import {NEON, SIGN_STYLE, World} from './world';
import {positionAt} from '../film/path';
import {T, beatTime} from '../film/timeline';

/**
 * 中环 → 维港。整体按真实尺寸约 0.58 倍缩放，保持天际线比例但让穿越机的速度感更强。
 * 坐标：海岸线在 z = SHORE，镜头最后从海上（-Z）回望 +Z；画面右侧 = -X = 西（国金一侧）。
 */
export const SHORE = -336;

/** 塔楼立面风格，写在 aDat.z */
export const TOWER = {
  OFFICE: 0, HOME: 1, BOC: 2, GRID: 3, CURTAIN: 4, HSBC: 5, MEDIA: 6, FINS: 7, ROUND: 8, PLAIN: 9, GOLD: 10, BOAT: 11, PEAK: 12, TWIN: 13,
} as const;

const tower = (style: number, c: V3, seed: number, h: number): Mat => ({id: MAT.TOWER, c, seed, p0: style, p1: h});
/** 建筑轮廓灯：p0 亮度，p1 动态模式（0 常亮 1 随底鼓 2 随拍掌 3 自下而上追光） */
const edge = (c: V3, p0: number, mode: number, seed = 0): Mat => ({id: MAT.EDGE, c, seed, p0, p1: mode});

const line = (g: Geo, a: V3, b: V3, r: number, m: Mat): void => {
  // 长线分段，追光与透视线宽才准确
  const L = Math.hypot(...sub(b, a));
  const n = Math.max(1, Math.ceil(L / 16));
  const pts: V3[] = [];
  for (let i = 0; i <= n; i++) pts.push([mix(a[0], b[0], i / n), mix(a[1], b[1], i / n), mix(a[2], b[2], i / n)]);
  g.tube(pts, r, 4, m, false);
};

const block = (w: World, x: number, z: number, sx: number, sz: number, y0: number, h: number, m: Mat, tag: string | null = 'tower'): void => {
  w.g.box(WORLD, x, y0 + h / 2, z, sx, h, sz, m, SKIP.V0);
  if (tag) w.collide([x - sx / 2, y0, z - sz / 2], [x + sx / 2, y0 + h, z + sz / 2], tag);
};

/** 多边形柱体，顶面可倾斜。平面点两种绕向都收，统一成外墙朝外——绕反了正面会被剔除，只剩一副灯线骨架。face > 0 时每个面的横向 uv 统一按这个宽度铺，棱线落在整数倍上 */
const prism = (w: World, pts: [number, number][], y0: number, tops: number[], m: Mat, cap: Mat, face = 0): void => {
  const n = pts.length;
  if (pts.reduce((s, p, i) => s + p[0] * pts[(i + 1) % n][1] - pts[(i + 1) % n][0] * p[1], 0) < 0) {
    prism(w, pts.slice().reverse(), y0, tops.slice().reverse(), m, cap, face);
    return;
  }
  let run = 0;
  for (let i = 0; i < n; i++) {
    const a = pts[i];
    const b = pts[(i + 1) % n];
    const L = face || Math.hypot(b[0] - a[0], b[1] - a[1]);
    // 外法线：xz 平面有向面积为正时，外侧为 (dz, -dx)
    const nn = norm([b[1] - a[1], 0, -(b[0] - a[0])]);
    const g = w.g;
    const i0 = g.vert([a[0], y0, a[1]], nn, run, 0, m);
    g.vert([b[0], y0, b[1]], nn, run + L, 0, m);
    g.vert([b[0], tops[(i + 1) % n], b[1]], nn, run + L, tops[(i + 1) % n] - y0, m);
    g.vert([a[0], tops[i], a[1]], nn, run, tops[i] - y0, m);
    g.idx.push(i0, i0 + 2, i0 + 1, i0, i0 + 3, i0 + 2);
    run += L;
  }
  const c: V3 = [0, 0, 0];
  pts.forEach((p, i) => { c[0] += p[0] / n; c[1] += tops[i] / n; c[2] += p[1] / n; });
  for (let i = 0; i < n; i++) {
    const a = pts[i];
    const b = pts[(i + 1) % n];
    w.g.tri([a[0], tops[i], a[1]], c, [b[0], tops[(i + 1) % n], b[1]], cap);
  }
};

// ───────────────────────── 地标 ─────────────────────────
/** 中银大厦：四个三棱柱逐级收分 + 白色斜撑灯线 */
const bankOfChina = (w: World, x: number, z: number): void => {
  w.chunk('c:boc');
  const s = 14.5;
  const U = 30; // 一个立方体模数
  const c: [number, number] = [x, z];
  const k: [number, number][] = [[x - s, z - s], [x + s, z - s], [x + s, z + s], [x - s, z + s]];
  // 四片三棱柱对应四条边：北（面向维港 -Z）最矮，南最高
  const tops = [2.5 * U, 4.6 * U, 6.0 * U, 3.7 * U];
  const glass = tower(TOWER.BOC, hex(0x9fb6c8), 88, 190);
  const cap = tower(TOWER.PLAIN, hex(0x6f8290), 88, 190);
  const L = edge([0.86, 0.94, 1], 7.0, 3, 5);
  for (let i = 0; i < 4; i++) {
    const a = k[i];
    const b = k[(i + 1) % 4];
    const h = tops[i];
    // 顶面从外边向中轴升起半个模数
    prism(w, [a, b, c], 0, [h, h, h + U * 0.8], glass, cap);
    const A = (p: [number, number], y: number): V3 => {
      const o = 0.16;
      return [p[0] + Math.sign(p[0] - x) * o, y, p[1] + Math.sign(p[1] - z) * o];
    };
    for (let j = 0; j * U < h - 1; j++) {
      const y0 = j * U;
      const y1 = Math.min(h, (j + 1) * U);
      const f = (y1 - y0) / U;
      const at = (t: number): [number, number] => [mix(a[0], b[0], t), mix(a[1], b[1], t)];
      const nx = Math.sign(b[1] - a[1]) * 0.16;
      const nz = -Math.sign(b[0] - a[0]) * 0.16;
      const P = (t: number, y: number): V3 => { const q = at(t); return [q[0] + nx, y, q[1] + nz]; };
      line(w.g, P(0, y0), P(f, y1), 0.17, L);
      line(w.g, P(1, y0), P(1 - f, y1), 0.17, L);
    }
    line(w.g, A(a, 0), A(a, Math.max(h, tops[(i + 3) % 4])), 0.2, L);
    line(w.g, A(a, h), A(b, h), 0.18, L);
    line(w.g, A(a, h), [x, h + U * 0.8, z], 0.18, L);
    line(w.g, A(b, h), [x, h + U * 0.8, z], 0.18, L);
  }
  for (const dx of [-2.6, 2.6]) line(w.g, [x + dx, 6.0 * U + 14, z + 3], [x + dx, 6.0 * U + 52, z + 3], 0.22, edge([1, 1, 1], 6, 0));
  w.collide([x - s, 0, z - s], [x + s, 204, z + s], 'tower');
};

/** 国金二期：方形平面逐级退台 + 爪形冠冕 */
const ifc = (w: World, x: number, z: number): void => {
  w.chunk('c:ifc');
  const H = 236;
  const tiers: [number, number, number][] = [[0, 0.40, 30], [0.40, 0.66, 28], [0.66, 0.84, 25.4], [0.84, 0.95, 22]];
  for (const [a, b, s] of tiers) block(w, x, z, s, s, a * H, (b - a) * H, tower(TOWER.FINS, hex(0xc4d2de), 51, H));
  const y0 = 0.95 * H;
  // 冠冕：四面向内弯的翼片，灯藏在根部往上洗，越往尖越暗；中间的机房压黑，翼片之间才看得见缝
  block(w, x, z, 16.5, 16.5, y0, 9.5, tower(TOWER.PLAIN, hex(0x1c2228), 9, H + 60), null);
  for (let i = 0; i < 4; i++) {
    const n: V3 = [[0, 0, -1], [1, 0, 0], [0, 0, 1], [-1, 0, 0]][i] as V3;
    const f: Frame = {o: [x, y0, z], u: [n[2], 0, -n[0]], v: [0, 1, 0], w: n};
    for (let k = -4; k <= 4; k++) {
      const u = k * 2.35;
      const h = 13.5 * (1 - 0.05 * k * k * 0.55);
      const at = (v: number): V3 => local(f, u * mix(1, 0.93, Math.max(0, v - 0.55) / 0.45), v * h, v < 0.55 ? 11.0 + 0.36 * v : mix(11.2, 9.6, (v - 0.55) / 0.45));
      const stops = [-0.22, 0.12, 0.42, 0.72, 1];
      for (let j = 0; j + 1 < stops.length; j++) {
        w.g.tube([at(stops[j]), at(stops[j + 1])], 0.30 - 0.03 * j, 4, edge([1, 0.93, 0.82], [2.3, 1.75, 1.15, 0.7][j], 1, k));
      }
    }
    w.g.box(f, 0, 0.6, 10.6, 21, 0.7, 0.5, edge([1, 0.92, 0.8], 1.3, 0));
  }
};

/** 汇丰总行：三跨吊架桁架 + 红白灯光 */
const hsbc = (w: World, x: number, z: number): void => {
  w.chunk('c:hsbc');
  const W = 30;
  const D = 17;
  const H = 98;
  block(w, x, z, W, D, 7, H * 0.72, tower(TOWER.HSBC, hex(0x8f9aa2), 23, H));
  block(w, x - 4, z, W * 0.7, D, 7 + H * 0.72, H * 0.17, tower(TOWER.HSBC, hex(0x8f9aa2), 24, H));
  block(w, x - 7, z, W * 0.36, D, 7 + H * 0.89, H * 0.1, tower(TOWER.HSBC, hex(0x8f9aa2), 25, H));
  for (const s of [-1, 1]) {
    const zf = z + s * (D / 2 + 0.7);
    const st: Mat = {id: MAT.METAL, c: hex(0xb8bec4), seed: 3};
    for (const px of [-12.4, -4.2, 4.2, 12.4]) w.g.box(WORLD, x + px, 44, zf, 1.0, 88, 0.9, st);
    for (const [i, y] of [24, 41, 58, 73].entries()) {
      const m = edge(i % 2 ? [1, 0.06, 0.05] : [0.95, 0.97, 1], 6.5, i % 2 ? 1 : 2, i);
      for (const cx of [-8.3, 0, 8.3]) {
        line(w.g, [x + cx - 8, y - 4.5, zf + s * 0.5], [x + cx, y + 3, zf + s * 0.5], 0.24, m);
        line(w.g, [x + cx + 8, y - 4.5, zf + s * 0.5], [x + cx, y + 3, zf + s * 0.5], 0.24, m);
      }
      line(w.g, [x - 15, y + 3.2, zf + s * 0.5], [x + 15, y + 3.2, zf + s * 0.5], 0.2, m);
    }
  }
  for (const px of [-12, 12]) w.g.box(WORLD, x + px, 3.5, z, 3, 7, D, {id: MAT.CONCRETE, c: hex(0x777d80), seed: 1});
};

/** 国金西侧的深色玻璃商厦：八角星平面、两级收分，楼顶只勾一圈细灯 */
const curtainTower = (w: World, x: number, z: number): void => {
  w.chunk('c:center');
  const H = 178;
  const pts: [number, number][] = [];
  for (let i = 0; i < 16; i++) {
    const a = -(i / 16) * Math.PI * 2;
    const r = i % 2 ? 12.2 : 15.2;
    pts.push([x + Math.cos(a) * r, z + Math.sin(a) * r]);
  }
  const glass = tower(TOWER.CURTAIN, hex(0x2c3a48), 77, H);
  const cap = tower(TOWER.PLAIN, hex(0x445060), 7, H);
  prism(w, pts, 0, pts.map(() => H), glass, cap);
  const top: [number, number][] = pts.map(([a, b]) => [x + (a - x) * 0.55, z + (b - z) * 0.55]);
  prism(w, top, H, top.map(() => H + 13), {...glass, p1: H + 13}, cap);
  const trim = edge([1, 0.86, 0.68], 2.2, 0);
  for (const [q, y, r] of [[pts, H + 0.1, 0.1], [top, H + 13.1, 0.08]] as [[number, number][], number, number][]) {
    q.forEach((p, i) => { const n = q[(i + 1) % q.length]; line(w.g, [p[0], y, p[1]], [n[0], y, n[1]], r, trim); });
  }
  w.g.cyl([x, H + 13, z], [x, H + 40, z], 0.32, 6, {id: MAT.METAL, c: hex(0x9aa4ac), seed: 6}, true, 0.08);
  w.g.box(WORLD, x, H + 40.3, z, 0.5, 0.5, 0.5, {id: MAT.LAMP, c: hex(0xff2a1a), p0: 9});
  w.collide([x - 15, 0, z - 15], [x + 15, H, z + 15], 'tower');
};

/** 中环广场（湾仔）：三角平面 + 金字塔尖 + 光之时钟 */
const centralPlaza = (w: World, x: number, z: number): void => {
  w.chunk('c:plaza');
  const H = 178;
  const R = 19;
  const pts: [number, number][] = [];
  for (let i = 0; i < 3; i++) {
    const a = -(i / 3) * Math.PI * 2 - Math.PI / 2;
    for (const d of [0.2, -0.2]) pts.push([x + Math.cos(a + d) * R, z + Math.sin(a + d) * R]);
  }
  const gold = tower(TOWER.GOLD, hex(0xc8a468), 63, H);
  prism(w, pts, 0, pts.map(() => H), gold, gold);
  const mid: [number, number][] = pts.map(([a, b]) => [x + (a - x) * 0.72, z + (b - z) * 0.72]);
  prism(w, mid, H, mid.map(() => H + 8), gold, gold);
  // 塔尖：四层灯环
  const apex: V3 = [x, H + 34, z];
  for (let i = 0; i < 6; i += 2) {
    const a = mid[i];
    line(w.g, [a[0], H + 8, a[1]], apex, 0.4, edge([1, 0.62, 0.2], 4.5, 0));
  }
  const lv: V3[] = [[1, 0.1, 0.3], [1, 0.5, 0.05], [0.4, 0.1, 1], [0.05, 0.9, 0.5]];
  lv.forEach((c, i) => line(w.g, [x, H + 34 + i * 7, z], [x, H + 40 + i * 7, z], 0.75, edge(c, 6, 1 + (i % 2))));
  w.collide([x - R, 0, z - R], [x + R, H, z + R], 'tower');
};

/** 会展中心：海边一对展翼屋顶 */
const conventionCentre = (w: World, x: number, z: number): void => {
  w.chunk('c:cec');
  const roof = tower(TOWER.PLAIN, hex(0xa9b6c2), 12, 40);
  block(w, x, z + 8, 74, 30, 0, 13, tower(TOWER.OFFICE, hex(0xb9c8d6), 41, 30));
  const wing = (dir: number, L: number, y: number, dz: number): void => {
    const N = 10;
    const M = 8;
    const p = (i: number, j: number): V3 => {
      const u = i / N;
      const v = j / M - 0.5;
      const lift = Math.sin(u * 1.75) * 11 * (1 - 0.25 * u) + 4 * u * u;
      return [x + dir * u * L, y + lift - v * v * 9 * (1 - u * 0.4), z + dz + v * 36 * (1 - 0.35 * u)];
    };
    for (let i = 0; i < N; i++) {
      for (let j = 0; j < M; j++) {
        const q = [p(i, j), p(i + 1, j), p(i + 1, j + 1), p(i, j + 1)];
        if (dir > 0) q.reverse();
        w.g.quad(q[0], q[1], q[2], q[3], roof, [i * 4, j * 4, i * 4 + 4, j * 4 + 4]);
        w.g.quad(q[3], q[2], q[1], q[0], roof, [i * 4, j * 4, i * 4 + 4, j * 4 + 4]);
      }
      line(w.g, p(i, 0), p(i + 1, 0), 0.22, edge([1, 0.8, 0.5], 6, 0));
      line(w.g, p(i, M), p(i + 1, M), 0.18, edge([1, 0.8, 0.5], 4, 0));
    }
    for (let j = 0; j < M; j++) line(w.g, p(N, j), p(N, j + 1), 0.22, edge([0.3, 0.75, 1], 6, 2));
  };
  wing(-1, 46, 15, -2);
  wing(1, 46, 15, -2);
  wing(-1, 28, 23, 2);
  wing(1, 28, 23, 2);
  for (let i = -8; i <= 8; i++) line(w.g, [x + i * 4.3, 0.5, z - 7.6], [x + i * 4.3, 13.5, z - 7.6], 0.16, edge([1, 0.82, 0.56], 4, 0));
};

/** 海滨摩天轮（正对维港） */
const wheel = (w: World, x: number, z: number, R: number): void => {
  w.chunk('c:wheel');
  const cy = R + 4.5;
  const ring = (r: number, dz: number, m: Mat, n = 64): void => {
    const pts: V3[] = [];
    for (let i = 0; i <= n; i++) pts.push([x + Math.cos((i / n) * 6.28319) * r, cy + Math.sin((i / n) * 6.28319) * r, z + dz]);
    w.g.tube(pts, 0.11, 4, m);
  };
  ring(R, 0.7, edge([1, 0.12, 0.45], 7, 1, 1));
  ring(R, -0.7, edge([1, 0.12, 0.45], 7, 1, 1));
  ring(R * 0.93, 0, edge([0.25, 0.55, 1], 5, 2, 2));
  for (let i = 0; i < 24; i++) {
    const a = (i / 24) * 6.28319;
    line(w.g, [x, cy, z], [x + Math.cos(a) * R * 0.93, cy + Math.sin(a) * R * 0.93, z], 0.055, edge(i % 2 ? [0.4, 0.3, 1] : [1, 0.25, 0.6], 3.2, 3, i));
    w.g.box(WORLD, x + Math.cos(a) * (R + 1.0), cy + Math.sin(a) * (R + 1.0) - 0.3, z, 1.0, 1.25, 1.1, {id: MAT.LAMP, c: hex(0xfff0d0), p0: 1.4});
  }
  for (const s of [-1, 1]) {
    for (const k of [-1, 1]) w.g.cyl([x, cy, z + s * 1.4], [x + k * R * 0.52, 0, z + s * 4.2], 0.42, 8, {id: MAT.METAL, c: hex(0xc9d0d6), seed: 4});
  }
  w.collide([x - R - 1.6, 0, z - 4], [x + R + 1.6, cy + R + 1.6, z + 4], 'wheel');
};

/** 力宝中心式双塔：八角平面 + 外凸体块 + 棱角上的金属灯槽。3 点 01 秒底鼓从两塔之间侧身穿过 */
const twins = (w: World, x: number, z: number, gap: number): void => {
  w.chunk('c:twins');
  const FACE = 2 * 11 * Math.sin(Math.PI / 8);
  for (const s of [-1, 1]) {
    const R = 11;
    const cx = x + s * (gap / 2 + R * 0.93);
    const H = s > 0 ? 118 : 106;
    const col: V3 = s > 0 ? NEON.cyan : NEON.magenta;
    const oct = (r: number): [number, number][] => Array.from({length: 8}, (_, i) => {
      const a = -((i + 0.5) / 8) * Math.PI * 2;
      return [cx + Math.cos(a) * r, z + Math.sin(a) * r];
    });
    const m = tower(TOWER.TWIN, hex(0x5f7f99), 30 + s, H);
    const cap = tower(TOWER.PLAIN, hex(0x5a6a78), 30, H);
    const alu: Mat = {id: MAT.TOWER, c: hex(0x8d9aa6), seed: 12, p0: TOWER.PLAIN, p1: H};
    const p = oct(R);
    prism(w, p, 0, p.map(() => H), m, cap, FACE);
    // 外凸"树熊"体块只朝外侧与前后，避开穿越通道；上下沿各有一圈收边，底面封住
    for (const y of [22, 48, 74]) {
      const y0 = y + (s > 0 ? 6 : 0);
      const q = oct(R).map(([a, b]) => [a + s * 2.6, z + (b - z) * 1.12] as [number, number]);
      prism(w, q, y0, q.map(() => y0 + 12), m, cap, FACE);
      const c0: V3 = [cx + s * 2.6, y0, z];
      q.forEach((a, i) => {
        const b = q[(i + 1) % 8];
        w.g.tri([b[0], y0, b[1]], [a[0], y0, a[1]], c0, cap);
        for (const yy of [y0, y0 + 12]) line(w.g, [a[0], yy, a[1]], [b[0], yy, b[1]], 0.17, alu);
        line(w.g, [a[0], y0 - 0.14, a[1]], [b[0], y0 - 0.14, b[1]], 0.05, edge([1, 0.84, 0.66], 2.6, 0));
      });
    }
    // 棱线：一根铝槽托着一条细灯。迎着通道的几条最亮，穿过时拉成光轨；背面的压暗
    p.forEach((a, i) => {
      const o = (d: number): [number, number] => [cx + (a[0] - cx) * (1 + d / R), z + (a[1] - z) * (1 + d / R)];
      const toward = -s * (a[0] - cx) > 0;
      line(w.g, [o(0.02)[0], 0, o(0.02)[1]], [o(0.02)[0], H + 0.4, o(0.02)[1]], 0.26, alu);
      line(w.g, [o(0.27)[0], 0, o(0.27)[1]], [o(0.27)[0], H, o(0.27)[1]], 0.065, edge(col, toward ? 6.5 : 2.8, 3, i));
    });
    // 每 12 米一道腰线：外挑的铝檐，灯藏在檐底往下洗
    for (let y = 12; y < H; y += 12) {
      const q = oct(R + 0.16);
      for (let i = 0; i < 8; i++) {
        const b = q[(i + 1) % 8];
        line(w.g, [q[i][0], y + 0.12, q[i][1]], [b[0], y + 0.12, b[1]], 0.16, alu);
        line(w.g, [q[i][0], y - 0.07, q[i][1]], [b[0], y - 0.07, b[1]], 0.035, edge(col, 1.8, s > 0 ? 1 : 2, y));
      }
    }
    w.collide([cx - R * 0.96, 0, z - R * 0.96], [cx + R * 0.96, H, z + R * 0.96], 'tower');
  }
};

// ───────────────────────── 填充楼群 ─────────────────────────
const TINTS = [0x8fa3b5, 0x7d8ea0, 0xa7adb2, 0x6f8797, 0x9a8f86, 0x8796a8, 0xb0a698].map(hex);
const LEDS: V3[] = [NEON.cyan, NEON.magenta, NEON.blue, NEON.violet, NEON.amber, NEON.teal, NEON.red, NEON.pink];

const reserved: [number, number, number, number][] = [];
const free = (x: number, z: number, sx: number, sz: number): boolean =>
  reserved.every(([a, b, c, d]) => x + sx / 2 < a || x - sx / 2 > b || z + sz / 2 < c || z - sz / 2 > d);

const generic = (w: World, rng: Rng, x: number, z: number, sx: number, sz: number, h: number, near: boolean): void => {
  const r = rng.f();
  const style = r < 0.52 ? TOWER.OFFICE : r < 0.72 ? TOWER.HOME : r < 0.8 ? TOWER.GRID : r < 0.88 ? TOWER.FINS : r < 0.95 ? TOWER.CURTAIN : TOWER.MEDIA;
  const seed = rng.range(1, 90);
  const m = tower(style, rng.pick(TINTS), seed, h);
  const pod = rng.range(7, 13);
  block(w, x, z, sx + 3, sz + 3, 0, pod, tower(TOWER.OFFICE, rng.pick(TINTS), seed + 3, pod));
  const cut = rng.chance(0.45) ? rng.range(0.7, 0.9) : 1;
  block(w, x, z, sx, sz, pod, (h - pod) * cut, m);
  if (cut < 1) block(w, x, z, sx * 0.72, sz * 0.72, pod + (h - pod) * cut, (h - pod) * (1 - cut), {...m, seed: seed + 1});
  // 天台机房与航空障碍灯
  block(w, x + rng.range(-0.15, 0.15) * sx, z, sx * 0.4, sz * 0.4, h, rng.range(2, 6), tower(TOWER.PLAIN, hex(0x5b646c), seed, h), null);
  if (h > 95) line(w.g, [x, h, z], [x, h + rng.range(8, 24), z], 0.16, edge([1, 0.05, 0.03], 5, 0, seed));
  if (near && rng.chance(0.62)) {
    const c = rng.pick(LEDS);
    const mode = rng.int(1, 3);
    const o = 0.12;
    for (const a of [-1, 1]) for (const b of [-1, 1]) line(w.g, [x + a * (sx / 2 + o), pod, z + b * (sz / 2 + o)], [x + a * (sx / 2 + o), pod + (h - pod) * cut, z + b * (sz / 2 + o)], 0.13, edge(c, 6.5, mode, seed));
    if (rng.chance(0.6)) {
      const y = pod + (h - pod) * cut;
      const q: V3[] = [[-1, -1], [1, -1], [1, 1], [-1, 1], [-1, -1]].map(([a, b]) => [x + a * (sx / 2 + o), y, z + b * (sz / 2 + o)] as V3);
      for (let i = 0; i < 4; i++) line(w.g, q[i], q[i + 1], 0.15, edge(c, 7, mode, seed));
    }
  }
};

const ledSign = (w: World, text: string, c: V3, n: V3, ww: number, hh: number, col: V3, vertical: boolean, group: number): void => {
  const chars = [...text];
  const em = vertical ? Math.min(ww * 0.86, (hh * 0.92) / chars.length) : Math.min(hh * 0.8, (ww * 0.92) / chars.length);
  const items = chars.map((ch, i) => {
    const k = i - (chars.length - 1) / 2;
    return {cell: w.atlas.char('hei', ch), x: vertical ? 0 : k * em * 1.06, y: vertical ? -k * em * 1.06 : 0, em};
  });
  w.sign({c, n, w: ww, h: hh, d: 0.5, style: SIGN_STYLE.LED, items, col, border: col, panel: [0.015, 0.018, 0.03], two: false, group, gain: 1.15, on: T.central, hero: true});
};

/** 天星小轮：双头船，墨绿船身白色上层，两排暖黄舷窗。局部坐标船头朝 -Z，长约 30m */
export const starFerry = (w: World, key: string): void => {
  w.chunk(key);
  const L = 30;
  const N = 14;
  const hull = {id: MAT.PAINT, c: hex(0x14553a), seed: 2};
  const white = {id: MAT.PAINT, c: hex(0xe9ebe4), seed: 5};
  const deck: Mat = {id: MAT.CONCRETE, c: hex(0x3d5a4c), seed: 9};
  const half = (u: number): number => 3.9 * Math.pow(Math.max(0, 1 - Math.pow(Math.abs(u), 3.2)), 0.62) + 0.12;
  const secs: V3[][] = [];
  for (let i = 0; i <= N; i++) {
    const u = (i / N) * 2 - 1;
    const hw = half(u);
    const sheer = 0.55 * u * u;
    const z = (u * L) / 2;
    const r: [number, number][] = [[hw * 0.55, -0.4], [hw * 0.92, 0.5], [hw, 1.5 + sheer], [hw * 0.98, 1.75 + sheer]];
    secs.push([...r.map(([x, y]) => [x, y, z] as V3), ...r.slice().reverse().map(([x, y]) => [-x, y, z] as V3)]);
  }
  w.g.loft(secs, (_, k) => (k === 2 || k === 4 ? white : k === 3 ? deck : hull));
  // 两层客舱
  for (const [y0, h, len, inset, lit] of [[1.9, 2.1, 23.5, 0.35, 1.25], [4.1, 2.0, 20.5, 0.55, 1.4]] as number[][]) {
    const hw = 3.75 - inset;
    w.g.box(WORLD, 0, y0 + 0.32, 0, hw * 2, 0.64, len, white, SKIP.V0);
    w.g.box(WORLD, 0, y0 + h, 0, hw * 2 + 0.5, 0.16, len + 1.6, white);
    for (const s of [-1, 1]) {
      const x = s * hw;
      const a: V3 = [x, y0 + 0.64, s > 0 ? len / 2 : -len / 2];
      const b: V3 = [x, y0 + 0.64, s > 0 ? -len / 2 : len / 2];
      w.g.quad(a, b, [x, y0 + h - 0.08, b[2]], [x, y0 + h - 0.08, a[2]], {id: MAT.BUSWIN, c: hex(0xffd9a0), seed: y0 + s, p0: lit, p1: 0}, [0, 0, len, h - 0.72], [s, 0, 0]);
      for (let z = -len / 2; z <= len / 2 + 0.01; z += len / 12) w.g.box(WORLD, x + s * 0.03, y0 + h / 2 + 0.3, z, 0.12, h - 0.6, 0.12, white);
      const zz = s * (len / 2);
      w.g.quad([-hw * s, y0 + 0.64, zz], [hw * s, y0 + 0.64, zz], [hw * s, y0 + h - 0.08, zz], [-hw * s, y0 + h - 0.08, zz], {id: MAT.BUSWIN, c: hex(0xffd9a0), seed: 40 + y0, p0: lit * 0.9, p1: 3}, [0, 0, hw * 2, h - 0.72], [0, 0, s]);
    }
  }
  // 驾驶室、烟囱、桅杆
  for (const s of [-1, 1]) {
    w.g.box(WORLD, 0, 7.05, s * 7.2, 2.6, 1.75, 2.4, white);
    w.g.box(WORLD, 0, 7.35, s * 7.2, 2.66, 0.75, 2.46, {id: MAT.GLASS, c: hex(0x1a2226), seed: 3});
    w.g.cyl([0, 7.9, s * 5.4], [0, 11.2, s * 5.4], 0.06, 6, {id: MAT.METAL, c: hex(0xb9bec2), seed: 1});
    w.g.box(WORLD, 0, 11.2, s * 5.4, 0.2, 0.2, 0.2, {id: MAT.LAMP, c: hex(0xfff4e0), p0: 14});
  }
  w.g.cyl([0, 6.2, 0], [0, 9.4, 0], 0.95, 14, {id: MAT.PAINT, c: hex(0x1a1c1e), seed: 1}, true);
  w.g.cyl([0, 7.4, 0], [0, 8.5, 0], 0.98, 14, white);
  for (const s of [-1, 1]) {
    for (let z = -10; z <= 10; z += 2.2) w.g.box(WORLD, s * 3.55, 3.86, z, 0.14, 0.1, 0.5, {id: MAT.LAMP, c: hex(0xffe2ae), p0: 8});
    line(w.g, [s * 3.9, 6.3, -11], [s * 3.9, 6.3, 11], 0.05, edge([1, 0.72, 0.36], 6, 0));
  }
};

/** 红帆船（张保仔号一类的三桅硬帆船）：帆只由帆脚的几盏射灯打亮，桅索与船舷挂灯笼。局部坐标船头朝 -X */
export const junk = (w: World, key: string): void => {
  w.chunk(key);
  const L = 26;
  const N = 16;
  const wood: Mat = {id: MAT.BAMBOO, c: hex(0x6b3f22), seed: 3, p0: 1};
  const secs: V3[][] = [];
  for (let i = 0; i <= N; i++) {
    const u = i / N;
    const x = mix(-L / 2, L / 2, u);
    const hw = 3.4 * Math.pow(Math.sin(Math.PI * Math.min(1, 0.12 + u * 0.95)), 0.55) * (0.62 + 0.38 * Math.sin(u * 2.2 + 0.5)) + 0.1;
    const sheer = 3.0 * Math.pow(Math.abs(u - 0.42) / 0.58, 2.4) * (u > 0.42 ? 1.25 : 0.95);
    const r: [number, number][] = [[hw * 0.4, -0.6], [hw * 0.86, 0.6], [hw, 2.0 + sheer], [hw * 0.94, 2.55 + sheer]];
    secs.push([...r.map(([z, y]) => [x, y, -z] as V3), ...r.slice().reverse().map(([z, y]) => [x, y, z] as V3)]);
  }
  w.g.loft(secs, () => wood);
  w.g.box(WORLD, 7.6, 5.6, 0, 6.2, 2.1, 4.4, wood);
  for (const s of [-1, 1]) {
    const z = s * 2.22;
    const a: V3 = [s > 0 ? 4.8 : 10.4, 5.2, z];
    const b: V3 = [s > 0 ? 10.4 : 4.8, 5.2, z];
    w.g.quad(a, b, [b[0], 6.3, z], [a[0], 6.3, z], {id: MAT.BUSWIN, c: hex(0xffb866), seed: 61 + s, p0: 1.5, p1: 0}, [0, 0, 5.6, 1.1], [0, 0, s]);
    const pts: V3[] = [];
    for (let i = 0; i <= N; i++) pts.push([secs[i][3][0], secs[i][3][1] + 0.35, s * Math.abs(secs[i][3][2]) * 1.02]);
    w.g.tube(pts, 0.05, 4, edge([1, 0.46, 0.14], 2.6, 0));
  }
  // 帆：每片由撑竿分成若干幅，幅面微鼓；下方射灯让帆底更亮（着色器按 uv 处理）
  const sail = (mx: number, yb: number, h: number, wb: number, wt: number, rake: number): void => {
    w.g.cyl([mx, 1.6, 0], [mx + rake * 0.5, yb + h + 1.4, 0], 0.19, 8, wood, true, 0.09);
    const P = 7;
    const C = 6;
    const pt = (i: number, j: number, k: number): V3 => {
      const v = (i + j) / P;
      const u = k / C;
      const lead = -wb * 0.30 + rake * v * 0.6;
      const trail = mix(wb * 0.72, wt * 0.42 + rake * 0.6, Math.pow(v, 1.5)) + Math.sin(v * Math.PI) * wb * 0.10;
      const belly = Math.sin(j * Math.PI) * 0.35 + Math.sin(u * Math.PI) * 0.8;
      const y = yb + h * (v + (u - 0.3) * 0.16 * v + 0.03 * Math.sin(u * 3));
      return [mx + mix(lead, trail, u), y, -belly];
    };
    const S = 3;
    for (let i = 0; i < P; i++) {
      for (let k = 0; k < C; k++) {
        for (let j = 0; j < S; j++) {
          const a = pt(i, j / S, k);
          const b = pt(i, j / S, k + 1);
          const c = pt(i, (j + 1) / S, k + 1);
          const d = pt(i, (j + 1) / S, k);
          const m: Mat = {id: MAT.SAIL, c: [0.80, 0.115, 0.075], seed: mx, p0: P, p1: h};
          const uv: [number, number, number, number] = [k / C, (i + j / S) / P, (k + 1) / C, (i + (j + 1) / S) / P];
          w.g.quad(b, a, d, c, m, [uv[2], uv[1], uv[0], uv[3]]);
          w.g.quad(a, b, c, d, m, uv);
        }
      }
      const pts: V3[] = [];
      for (let k = 0; k <= C; k++) pts.push(add(pt(i, 0, k), [0, 0, -0.06]));
      w.g.tube(pts, 0.075, 5, {id: MAT.BAMBOO, c: hex(0x5a3a22), seed: i});
    }
  };
  sail(-8.2, 4.4, 11.5, 6.2, 3.2, -1.6);
  sail(-0.6, 4.6, 18.5, 9.4, 4.6, 0.4);
  sail(8.6, 8.6, 9.5, 5.4, 2.8, 1.5);
  // 灯笼：上下收口的鼓形，红纸罩里透出烛色；一串从船头经主桅拉到船尾，一串沿船舷
  const lantern = ([x, y, z]: V3, r: number, c: V3, p0: number): void => {
    const m: Mat = {id: MAT.LAMP, c, p0, p1: 1};
    w.g.cyl([x, y - r * 0.9, z], [x, y - r * 0.35, z], r * 0.5, 8, m, true, r);
    w.g.cyl([x, y - r * 0.35, z], [x, y + r * 0.35, z], r, 8, m);
    w.g.cyl([x, y + r * 0.35, z], [x, y + r * 0.9, z], r, 8, m, true, r * 0.5);
  };
  const paper: V3 = [1, 0.17, 0.05];
  const candle: V3 = [1, 0.56, 0.22];
  const top: V3 = [-0.4, 24.4, 0];
  for (const [a, b] of [[[-12.6, 6.2, 0], top], [top, [12.4, 8.4, 0]]] as [V3, V3][]) {
    const line2 = catenary(a, b, 1.6, 22);
    w.g.tube(line2, 0.02, 4, {id: MAT.WIRE, c: [0.05, 0.04, 0.04]}, true);
    line2.slice(1, -1).forEach((q, i) => { if (i % 2 === 0) lantern([q[0], q[1] - 0.34, q[2]], 0.26, i % 4 ? paper : candle, i % 4 ? 5 : 7); });
  }
  for (const s of [-1, 1]) {
    for (let i = 1; i < N; i++) {
      const [hx, hy, hz] = secs[i][3];
      lantern([hx, hy + 1.05, s * Math.abs(hz)], 0.22, i % 2 ? candle : paper, i % 2 ? 6 : 4.5);
    }
  }
  for (const s of [-1, 1]) lantern([12.7, 8.3, s * 1.5], 0.5, paper, 6);
};

export const buildCentral = (w: World): void => {
  const rng = new Rng(19970701);
  reserved.length = 0;
  const R = (x0: number, x1: number, z0: number, z1: number): void => { reserved.push([x0, x1, z0, z1]); };

  twins(w, 14, -200, 9.2);
  R(-14, 42, -218, -182);
  bankOfChina(w, 62, -246); R(44, 80, -264, -228);
  hsbc(w, -36, -240); R(-54, -18, -252, -228);
  ifc(w, -96, -296); R(-116, -76, -316, -276);
  curtainTower(w, -176, -262); R(-195, -157, -281, -243);
  centralPlaza(w, 206, -262); R(184, 228, -286, -240);
  conventionCentre(w, 150, -326); R(98, 202, -345, -300);
  wheel(w, -34, -326, 18); R(-56, -10, -336, -314);

  // 长江中心（光点网格）、怡和大厦（圆窗）、国金一期、渣打一类
  w.chunk('c:marks');
  const mark = (x: number, z: number, sx: number, sz: number, h: number, style: number, c: V3, seed: number): void => {
    block(w, x, z, sx, sz, 0, h, tower(style, c, seed, h));
    block(w, x, z, sx * 0.5, sz * 0.5, h, 4, tower(TOWER.PLAIN, hex(0x56606a), seed, h), null);
    R(x - sx / 2 - 2, x + sx / 2 + 2, z - sz / 2 - 2, z + sz / 2 + 2);
  };
  mark(100, -226, 26, 26, 162, TOWER.GRID, hex(0x8d99a4), 14);
  mark(-62, -292, 21, 21, 104, TOWER.ROUND, hex(0xc9ccd0), 15);
  mark(-134, -300, 22, 22, 122, TOWER.FINS, hex(0xbccad6), 16);
  mark(-8, -262, 15, 15, 112, TOWER.OFFICE, hex(0x9fb0be), 17);
  // 镜头两侧的峡谷：近处做得更密，LED 巨幕贴脸掠过
  mark(-36, -138, 24, 22, 96, TOWER.HOME, hex(0xa89c8b), 18);
  mark(36, -146, 26, 24, 116, TOWER.OFFICE, hex(0x7d93a8), 19);
  mark(-30, -172, 25, 24, 134, TOWER.MEDIA, hex(0x59687a), 20);
  mark(48, -178, 20, 18, 92, TOWER.FINS, hex(0xa8b6c4), 21);
  mark(42, -290, 22, 22, 88, TOWER.OFFICE, hex(0x8fa6b8), 22);
  mark(-150, -210, 24, 24, 118, TOWER.OFFICE, hex(0x7f95a8), 26);
  mark(138, -222, 22, 22, 128, TOWER.FINS, hex(0x9db0c0), 27);
  // 东西两翼各立一栋酒店，楼顶是光柱的灯位（见 show.ts 的 BEAMS）
  mark(300, -300, 24, 22, 92, TOWER.CURTAIN, hex(0x7f95a8), 33);
  mark(-300, -300, 24, 22, 88, TOWER.FINS, hex(0x9db0c0), 34);
  R(-19, 32, -345, -125); // 飞行通道

  // 街区网格填充：岸线一排矮、往里渐高，靠近中环更密
  const rows = [-316, -288, -260, -232, -204, -176, -148];
  for (const z of rows) {
    for (let x = -560; x <= 560; x += rng.range(21, 31)) {
      const sx = rng.range(14, 23);
      const sz = rng.range(14, 21);
      const cx = x + rng.range(-3, 3);
      const cz = z + rng.range(-3, 3);
      if (!free(cx, cz, sx + 4, sz + 4)) continue;
      if (rng.chance(0.08)) continue;
      // 两翼（湾仔、上环）压低，让出后面的山脊
      const env = 42 + 70 * Math.exp(-((cx / 200) ** 2)) + 10 * Math.exp(-(((cx + 330) / 120) ** 2)) + 12 * Math.exp(-(((cx - 330) / 130) ** 2));
      const h = Math.max(30, env * rng.range(0.62, 1.32) * (z < -310 ? 0.62 : 1));
      w.chunk(`c:${Math.floor(cx / 140)}`);
      generic(w, rng, cx, cz, sx, sz, h, Math.abs(cx) < 260);
    }
  }
  // 半山住宅：沿山势爬升的铅笔楼，越往上越疏、越矮
  for (let i = 0; i < 230; i++) {
    const x = rng.range(-700, 700);
    const u = Math.pow(rng.f(), 1.35);
    const z = 38 + 118 * u;
    const y0 = terrain(x, z) - 6;
    const h = rng.range(34, 60) * (1 - 0.55 * u);
    const s = rng.range(8, 12);
    w.chunk(`h:${Math.floor(x / 280)}`);
    block(w, x, z, s, s * rng.range(0.8, 1.3), y0, h, tower(TOWER.HOME, rng.pick(TINTS), rng.range(1, 90), y0 + h), null);
  }
  buildPeak(w);
  kowloon(w);
  fairway(w);

  // —— 楼体巨幕（LED 点阵字，沿用同一张字形 SDF） ——
  w.chunk('c:led');
  ledSign(w, '香港', [-30 + 12.5 + 0.4, 62, -172], [1, 0, 0], 13, 30, NEON.red, true, 1);
  ledSign(w, '維多利亞', [36 - 13 - 0.4, 60, -146], [-1, 0, 0], 11, 46, NEON.cyan, true, 2);
  ledSign(w, '中環', [-8, 74, -262 - 7.9], [0, 0, -1], 11, 24, NEON.amber, true, 1);
  ledSign(w, '海港', [42, 58, -290 - 11.4], [0, 0, -1], 14, 30, NEON.magenta, true, 2);

  // —— 海滨：堤岸、码头、路灯 ——
  w.chunk('c:shore');
  const con: Mat = {id: MAT.TOWER, c: hex(0x7c868c), seed: 3, p0: TOWER.PLAIN, p1: 4};
  w.g.box(WORLD, 0, 1.0, SHORE + 1.2, 1240, 2.0, 2.4, con, SKIP.V0);
  for (let x = -420; x <= 420; x += 14) {
    if (Math.abs(x - 4) < 9) continue;
    w.g.cyl([x, 2, SHORE + 1.8], [x, 6.6, SHORE + 1.8], 0.07, 5, {id: MAT.METAL, c: hex(0x8a9298), seed: x});
    w.g.box(WORLD, x, 6.7, SHORE + 1.8, 0.42, 0.42, 0.42, {id: MAT.LAMP, c: hex(0xffd9a0), p0: 15});
  }
  for (const [x, sx] of [[-64, 22], [34, 20], [62, 20]] as [number, number][]) {
    const z = SHORE - 9;
    block(w, x, z, sx, 20, 0, 5.2, tower(TOWER.BOAT, hex(0xd9d2c0), x, 6));
    w.g.box(WORLD, x, 6.0, z, sx + 2, 0.5, 22, tower(TOWER.PLAIN, hex(0x2f6a55), 2, 6));
    w.g.box(WORLD, x, 7.2, z, sx * 0.5, 1.9, 11, tower(TOWER.BOAT, hex(0xd9d2c0), x + 5, 6));
    for (const s of [-1, 1]) line(w.g, [x + s * (sx / 2 + 0.8), 5.8, z - 11], [x + s * (sx / 2 + 0.8), 5.8, z + 11], 0.1, edge([1, 0.74, 0.4], 6, 0));
    line(w.g, [x - sx / 2 - 0.8, 5.8, z - 11], [x + sx / 2 + 0.8, 5.8, z - 11], 0.1, edge([1, 0.74, 0.4], 6, 0));
  }
};

/**
 * 倒飞出港时穿过的灯门：每个八分音一道，两侧灯桩，中间拉一串灯泡。
 * 只用点状灯，快门内掠过时拖成一条条细光轨；整根发光的灯管会拖成两块色板，把天际线挡掉。
 */
const fairway = (w: World): void => {
  w.chunk('c:fairway');
  const steel: Mat = {id: MAT.METAL, c: hex(0x4a5258), seed: 4};
  const bulb = ([x, y, z]: V3, s: number, c: V3, p0: number): void => w.g.box(WORLD, x, y, z, s, s, s, {id: MAT.LAMP, c, p0});
  const post = (x: number, z: number, H: number, inner: number, col: V3): void => {
    // 海面上没有光场：浮筒本体压到几乎全黑，只在顶沿留一圈细灯
    w.g.cyl([x, -1.2, z], [x, 1.5, z], 0.85, 12, {id: MAT.LAMP, c: mix3(col, [0.6, 0.6, 0.7], 0.55), p0: 0.022, p1: 1}, true);
    w.g.cyl([x, 1.44, z], [x, 1.49, z], 0.87, 12, {id: MAT.LAMP, c: col, p0: 0.85, p1: 1});
    const leg = (i: number, j: number, y: number): V3 => {
      const r = mix(0.42, 0.13, (y - 1.5) / (H - 1.5));
      return [x + i * r, y, z + j * r];
    };
    const C: [number, number][] = [[-1, -1], [1, -1], [1, 1], [-1, 1]];
    C.forEach(([i, j], k) => {
      const [i1, j1] = C[(k + 1) % 4];
      w.g.cyl(leg(i, j, 1.5), leg(i, j, H), 0.035, 4, steel);
      for (let y = 2.6; y < H; y += 1.7) w.g.cyl(leg(i, j, y), leg(i1, j1, y), 0.02, 3, steel);
    });
    for (let k = 0; k < 4; k++) bulb([x + inner * 0.4, mix(2.5, H - 0.7, k / 3), z], 0.2, col, 17);
    w.collide([x - 0.9, 0, z - 0.9], [x + 0.9, H + 0.2, z + 0.9], 'beacon');
  };
  for (let b = 13.5; b < 16; b += 0.5) {
    const [x, y, z] = positionAt(beatTime(b));
    // 镜头朝后，物体要落到机身后几米才进画，所以往岸边让一点，正好在拍点入画
    const gz = z + 6.5;
    const H = Math.min(16, Math.max(10.5, y + 5.4));
    post(x + 10.5, gz, H, -1, [1, 0.06, 0.16]);
    post(x - 10.5, gz, H, 1, [0.05, 1, 0.48]);
    const wire = catenary([x - 10.5, H, gz], [x + 10.5, H, gz], 0.9, 18);
    w.g.tube(wire, 0.014, 4, {id: MAT.WIRE, c: [0.04, 0.04, 0.045]}, true);
    wire.slice(1, -1).forEach(([px, py, pz], i) => bulb([px, py - 0.12, pz], 0.12, i % 3 === 1 ? [1, 0.2, 0.42] : [1, 0.62, 0.26], 15));
  }
};

/** 停在航道边的邮轮：满船舷窗与从船头拉到船尾的彩灯，机头甩过海面时提供一整排光源 */
export const cruise = (w: World, key: string): void => {
  w.chunk(key);
  const L = 148;
  const N = 18;
  const white: Mat = {id: MAT.PAINT, c: hex(0xf1f1ec), seed: 5};
  const navy: Mat = {id: MAT.PAINT, c: hex(0x16264a), seed: 2};
  const secs: V3[][] = [];
  for (let i = 0; i <= N; i++) {
    const u = i / N;
    const z = mix(-L / 2, L / 2, u);
    const hw = 9.2 * Math.pow(Math.max(0, 1 - Math.pow(Math.max(0, (u - 0.62) / 0.4), 2.2)), 0.8) * (u < 0.06 ? 0.86 + u * 2.3 : 1) + 0.15;
    const sheer = 2.6 * Math.pow(Math.max(0, (u - 0.7) / 0.3), 2);
    const r: [number, number][] = [[hw * 0.7, -0.6], [hw * 0.95, 1.8], [hw, 3.0 + sheer], [hw, 7.0 + sheer]];
    secs.push([...r.map(([x, y]) => [x, y, z] as V3), ...r.slice().reverse().map(([x, y]) => [-x, y, z] as V3)]);
  }
  w.g.loft(secs, (_, k) => (k === 1 || k === 5 ? navy : white));
  const decks = 7;
  for (let d = 0; d < decks; d++) {
    const y = 7 + d * 2.7;
    const z0 = -L / 2 + 6 + d * 2.2;
    const z1 = L / 2 - 26 - d * 4.6;
    const hw = 8.8 - d * 0.28;
    const len = z1 - z0;
    const cz = (z0 + z1) / 2;
    w.g.box(WORLD, 0, y + 2.55, cz, hw * 2 + 0.9, 0.3, len + 1.2, white);
    for (const s of [-1, 1]) {
      const x = s * hw;
      const a: V3 = [x, y, s > 0 ? z1 : z0];
      const b: V3 = [x, y, s > 0 ? z0 : z1];
      w.g.quad(a, b, [x, y + 2.4, b[2]], [x, y + 2.4, a[2]], tower(TOWER.BOAT, hex(0xe8e4d8), 30 + d * 3 + s, 60), [0, 0, len, 2.9], [s, 0, 0]);
      line(w.g, [s * (hw + 0.5), y + 2.75, z0], [s * (hw + 0.5), y + 2.75, z1], 0.09, edge(d % 2 ? [1, 0.72, 0.34] : [0.55, 0.8, 1], 3.2, 0));
      const zz = s > 0 ? z1 : z0;
      w.g.quad([-hw * s, y, zz], [hw * s, y, zz], [hw * s, y + 2.4, zz], [-hw * s, y + 2.4, zz], tower(TOWER.BOAT, hex(0xe8e4d8), 60 + d, 60), [0, 0, hw * 2, 2.9], [0, 0, s]);
    }
  }
  const top = 7 + decks * 2.7;
  w.g.box(WORLD, 0, top + 4.2, -24, 7, 8.4, 11, navy);
  for (const s of [-1, 1]) line(w.g, [s * 3.7, top + 1, -29.6], [s * 3.7, top + 8.2, -29.6], 0.12, edge([1, 0.2, 0.3], 7, 1));
  // 挂满全船的彩灯：两段悬链线
  const mast: V3 = [0, top + 15, 6];
  w.g.cyl([0, top, 6], mast, 0.22, 6, white);
  for (const [a, b] of [[[0, 10, L / 2 - 3], mast], [mast, [0, top + 9, -24]], [[0, top + 9, -24], [0, 9, -L / 2 + 2]]] as [V3, V3][]) {
    for (let i = 0; i <= 26; i++) {
      const u = i / 26;
      const y = mix(a[1], b[1], u) - 2.4 * 4 * u * (1 - u);
      w.g.box(WORLD, 0, y, mix(a[2], b[2], u), 0.42, 0.42, 0.42, {id: MAT.LAMP, c: hex(i % 3 === 0 ? 0xffd38a : i % 3 === 1 ? 0xff5a7a : 0x7ad8ff), p0: 13});
    }
  }
};

/**
 * 对岸九龙。冲出海堤的那一下重拍，从尖沙咀向两侧通电（见 tower.ts 的 power）。
 * 岸线在东端向南弯回来，机头甩过海面的一秒里地平线上始终有灯火。
 */
const KOWLOON_SHORE: [number, number][] = [[-1180, -1170], [-640, -1235], [-180, -1215], [330, -1205], [720, -1120], [1020, -940], [1180, -690], [1190, -470]];
const kowloon = (w: World): void => {
  const rng = new Rng(852);
  w.chunk('k:0');
  let next = 0;
  for (let i = 0; i + 1 < KOWLOON_SHORE.length; i++) {
    const [ax, az] = KOWLOON_SHORE[i];
    const [bx, bz] = KOWLOON_SHORE[i + 1];
    const L = Math.hypot(bx - ax, bz - az);
    const [nx, nz] = [(bz - az) / L, -(bx - ax) / L]; // 背海一侧
    for (; next < L; next += rng.range(15, 23)) {
      const u = next / L;
      for (let row = 0; row < 3; row++) {
        const back = 22 + row * 34 + rng.range(-5, 5);
        const x = mix(ax, bx, u) + nx * back + rng.range(-6, 6);
        const z = mix(az, bz, u) + nz * back;
        const env = 1 + 1.1 * Math.exp(-(((x + 290) / 150) ** 2)) + 0.8 * Math.exp(-(((x - 70) / 190) ** 2));
        const h = rng.range(24, 58) * env * (0.62 + row * 0.34);
        const kind = rng.f();
        const st = kind < 0.42 ? TOWER.HOME : kind < 0.80 ? TOWER.OFFICE : kind < 0.88 ? TOWER.GOLD : kind < 0.94 ? TOWER.GRID : TOWER.FINS;
        block(w, x, z, rng.range(13, 21), rng.range(13, 19), 0, h, tower(st, rng.pick(TINTS), rng.range(1, 90), h), null);
      }
    }
    next -= L;
  }
  // 环球贸易广场（整面灯光幕墙）、尖沙咀海旁的几栋地标与巨型外墙屏幕
  const mark = (x: number, z: number, sx: number, h: number, st: number, col: V3, mode: number): void => {
    block(w, x, z, sx, sx, 0, h, tower(st, hex(0x8ba0b2), x * 0.13 + 40, h), null);
    for (const [i, j] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) line(w.g, [x + (i * sx) / 2, 0, z + (j * sx) / 2], [x + (i * sx) / 2, h, z + (j * sx) / 2], 0.5, edge(col, 9, mode, x));
  };
  mark(-300, -1190, 34, 284, TOWER.MEDIA, [0.25, 0.65, 1], 3);
  mark(-222, -1196, 24, 158, TOWER.GOLD, [1, 0.5, 0.14], 1);
  mark(66, -1180, 24, 152, TOWER.CURTAIN, [1, 0.72, 0.42], 2);
  mark(400, -1172, 22, 118, TOWER.FINS, [0.2, 1, 0.6], 1);
  block(w, -40, -1186, 66, 12, 0, 40, tower(TOWER.MEDIA, hex(0x59687a), 91, 40), null);
  block(w, 190, -1184, 54, 12, 0, 46, tower(TOWER.MEDIA, hex(0x59687a), 92, 46), null);
  block(w, -470, -1200, 58, 12, 0, 36, tower(TOWER.MEDIA, hex(0x59687a), 93, 36), null);
  block(w, 780, -1090, 50, 12, 0, 40, tower(TOWER.MEDIA, hex(0x59687a), 94, 40), null);
  for (let i = 0; i + 1 < KOWLOON_SHORE.length; i++) {
    const [ax, az] = KOWLOON_SHORE[i];
    const [bx, bz] = KOWLOON_SHORE[i + 1];
    line(w.g, [ax, 3, az], [bx, 3, bz], 0.45, edge([1, 0.66, 0.32], 7, 0));
  }
};

/** 海上的船：pos 为 T.finale 时刻的位置，之后按匀速推算 */
export interface Boat {key: string; pos: V3; vel: V3; yaw: number; bob: number; scale?: number; /** 只在此刻之前出现 */ until?: number}
/** 前三艘带航迹（见 water.ts） */
export const BOATS: Boat[] = [
  {key: 'w:ferry', pos: [-22.5, 0, -413], vel: [0, 0, -4.5], yaw: 0, bob: 1.0},
  {key: 'w:ferry', pos: [-128, 0, -604], vel: [5, 0, 0], yaw: -Math.PI / 2, bob: 0.7},
  // 红帆船全片只有这一艘：冲出海堤时在右前方，机头从它身边甩过，倒飞时从画面左侧退进来，一直留到明信片里
  {key: 'w:junk', pos: [118, 0, -426], vel: [14, 0, -4], yaw: Math.PI + 0.16, bob: 0.5, scale: 2.1},
  {key: 'w:cruise', pos: [318, 0, -505], vel: [0, 0, 1.2], yaw: 0.27, bob: 0.25},
  // 机头甩过海面时的中景：三艘夜航渡轮，回望开始后就在画外
  {key: 'w:ferry', pos: [150, 0, -474], vel: [6, 0, 0], yaw: -Math.PI / 2, bob: 0.8, until: T.clap13 + 0.45},
  {key: 'w:ferry', pos: [74, 0, -566], vel: [-5, 0, -1], yaw: 1.35, bob: 0.9, until: T.clap13 + 0.45},
  {key: 'w:ferry', pos: [-150, 0, -640], vel: [5, 0, 0], yaw: -1.4, bob: 0.7, until: T.clap13 + 0.45},
];
export const boatAt = (b: Boat, t: number): V3 => {
  const x = t - T.finale;
  return [b.pos[0] + b.vel[0] * x, b.bob * 0.09 * Math.sin(t * 1.7 + b.pos[0]), b.pos[2] + b.vel[2] * x];
};
export const buildBoats = (w: World): void => {
  starFerry(w, 'w:ferry');
  junk(w, 'w:junk');
  cruise(w, 'w:cruise');
};
