import {T} from '../film/timeline';
import {
  Building, awning, building, crateStack, facadeFrame, marketLamp, pedestrian, pipeRun, roomLinear, shopFront, shutter, tubeLamp,
} from './facade';
import {V3, add, mad} from './math';
import {Frame, MAT, Mat, SKIP, WORLD, catenary, hex, local} from './mesh';
import {Rng, hash} from './rng';
import {COPY, Copy, NEON, SIGN_STYLE, World, horizontalItems, specFromCopy, verticalItems} from './world';

/** 巷宽 / 街宽等平面尺寸，着色器里的地面标线也用同一组数 */
export const ALLEY = {x0: 0, x1: 98, half: 2.7};
export const STREET = {x0: -19, x1: 0, z0: -128, z1: 42, walk: 2.8, curb: 0.13};

const copy = (text: string): Copy => {
  const c = COPY.find((x) => x.text === text);
  if (!c) throw new Error(`招牌文案不存在: ${text}`);
  return c;
};

// ───────────────────────── 巷 ─────────────────────────
const alleyGround = (rngSeed: number, side: number) => (b: Building, rng: Rng, w: World): void => {
  void rngSeed;
  let u = 0.3;
  while (u < b.len - 1.4) {
    const ww = Math.min(rng.range(2.2, 3.4), b.len - 0.3 - u);
    const cu = u + ww / 2;
    const r = rng.f();
    if (r < 0.34) shopFront(w, rng, b.f, cu, ww, b.gh, {sign: rng.chance(0.65), bright: rng.range(0.55, 1.0), awning: false});
    else if (r < 0.72) shutter(w, rng, b.f, cu, ww - 0.2, b.gh);
    else {
      // 后门 + 电箱 + 海报
      w.g.box(b.f, cu - 0.4, 1.05, 0.04, 0.95, 2.1, 0.08, {id: MAT.SHUTTER, c: hex(0x52605c), seed: rng.f() * 90, p0: 0}, SKIP.W0);
      w.g.box(b.f, cu + 0.65, 1.55, 0.12, 0.42, 0.6, 0.22, {id: MAT.METAL, c: hex(0x8b8f8a), seed: rng.f() * 90}, SKIP.W0);
      const p = (a: number, c: number): V3 => local(b.f, cu + 1.05 + a * 0.24, 1.6 + c * 0.34, 0.03);
      w.g.quad(p(-1, -1), p(1, -1), p(1, 1), p(-1, 1), {id: MAT.POSTER, c: hex(0xc8bfa8), seed: rng.f() * 90}, [0, 0, 1, 1], b.f.w);
    }
    if (rng.chance(0.34)) tubeLamp(w, b.f, cu, b.gh - 0.75, rng.pick([hex(0xe8fff0), hex(0xfff0d8)]), 1.5);
    u += ww + 0.12;
  }
  void side;
};

/** 街市档口：木台 + 帆布棚 + 一排红灯罩 */
const stall = (w: World, rng: Rng, x: number, side: number, L: number): void => {
  const z0 = side * 2.62;
  const z1 = side * 1.72;
  const zc = (z0 + z1) / 2;
  const wood: Mat = {id: MAT.BAMBOO, c: hex(0x5a4632), seed: rng.f() * 40, p0: 1};
  w.solidBox(WORLD, x, 0.74, zc, L, 0.06, 0.92, wood, 0, 'stall');
  for (const a of [-1, 1]) for (const zz of [z0 * 0.985, z1]) w.g.box(WORLD, x + a * (L / 2 - 0.06), 0.36, zz, 0.06, 0.72, 0.06, wood);
  const n = Math.floor(L / 0.52);
  for (let i = 0; i < n; i++) {
    const cx = x - L / 2 + ((i + 0.5) * L) / n;
    for (const k of [0, 1]) {
      const c = rng.pick([hex(0xd9dcd9), hex(0xd9dcd9), hex(0x2f6f4a), hex(0xa33a26), hex(0xc77f22), hex(0x7a8f2c)]);
      const h = rng.range(0.12, 0.2);
      w.g.box(WORLD, cx, 0.77 + h / 2 + k * 0.05, zc + side * (k - 0.5) * 0.44, 0.47, h, 0.4, {id: MAT.CRATE, c, seed: rng.f() * 99, p0: 2});
    }
    if (rng.chance(0.6)) {
      const h = rng.range(0.25, 0.4);
      w.g.box(WORLD, cx, h / 2, zc, 0.44, h, 0.5, {id: MAT.CRATE, c: rng.pick([hex(0xd9dcd9), hex(0x2f5fa0), hex(0xa8322c)]), seed: rng.f() * 99, p0: 1});
    }
  }
  w.collide([x - L / 2, 0, Math.min(z0, z1)], [x + L / 2, 1.05, Math.max(z0, z1)], 'stall');
  // 棚：从墙面 2.75m 斜到巷中 2.35m
  const f = facadeFrame([x + (side > 0 ? L / 2 : -L / 2), 0, side * 2.68], [0, 0, -side]);
  awning(w, rng, f, L / 2, 2.78, L + 0.3, 1.18);
  w.collide([x - L / 2 - 0.15, 2.2, side * 1.5], [x + L / 2 + 0.15, 2.8, side * 2.68], 'awning');
  const m = Math.max(2, Math.round(L / 0.62));
  for (let i = 0; i < m; i++) {
    const lx = x - L / 2 + ((i + 0.5) * L) / m;
    marketLamp(w, [lx, 1.72 + rng.range(-0.05, 0.05), side * 1.98], [lx, 2.5, side * 1.98]);
  }
};

const buildAlley = (w: World): void => {
  const rng = new Rng(20140717);
  for (const side of [1, -1]) {
    let x = 0.35;
    let k = 0;
    while (x < ALLEY.x1) {
      const L = rng.range(9, 13);
      const x1 = Math.min(ALLEY.x1, x + L);
      const setback = k === 0 ? 0 : rng.range(0, 0.22);
      const z = side * (ALLEY.half + setback);
      const f = facadeFrame([side > 0 ? x1 : x, 0, z], [0, 0, -side]);
      w.chunk(`a:${Math.floor((x + x1) / 2 / 14)}`);
      building(w, {
        f, len: x1 - x - 0.06, h: rng.range(19, 29), depth: 10, seed: 100 + k * 2 + (side > 0 ? 0 : 1), gh: rng.range(3.5, 3.9), rich: 4,
        ground: (b, r) => alleyGround(k, side)(b, r, w), tag: 'building',
      });
      x = x1;
      k++;
    }
  }

  // —— 精心编排的竖招（面向 +X，镜头迎面） ——
  const V: [number, number, number, number, number, string][] = [
    // x, side, yCenter, w, h, 文案
    [81, 1, 4.7, 0.95, 2.3, '涼茶'], [77, -1, 5.1, 1.0, 2.7, '跌打'], [72.5, 1, 4.6, 1.15, 3.5, '雲吞麵'],
    [67, -1, 5.0, 1.2, 4.1, '麻雀耍樂'], [62, 1, 5.0, 1.15, 3.8, '茶餐廳'], [56.5, -1, 4.4, 1.25, 2.9, '冰室'],
    [51.5, 1, 5.7, 1.2, 5.0, '海鮮酒家'], [47, -1, 5.2, 1.15, 4.3, '鐘錶珠寶'], [42.5, 1, 4.6, 1.15, 3.4, '酒吧'],
    [38, -1, 5.9, 1.25, 5.6, '金龍大酒樓'], [33.5, 1, 5.0, 1.1, 4.0, '糖水甜品'], [28.5, -1, 5.0, 1.2, 3.9, '煲仔飯'],
    [20, 1, 5.2, 1.2, 4.4, '龍鳳茶樓'], [15.5, -1, 4.6, 1.1, 2.5, '藥房'], [11, 1, 5.2, 1.15, 4.3, '卡拉OK'], [6.5, -1, 4.9, 1.2, 2.7, '桌球'],
  ];
  for (const [x, side, y, sw, sh, text] of V) {
    w.chunk(`a:${Math.floor(x / 14)}`);
    const arm = 0.3;
    w.sign(specFromCopy(w, rng, copy(text), {
      c: [x, y, side * (ALLEY.half - arm - sw / 2)], n: [1, 0, 0], w: sw, h: sh, vertical: true,
      arm: {dir: [0, 0, side], len: arm + 0.1},
    }));
  }
  // 横跨巷顶的招牌
  const H: [number, number, number, number, string, boolean][] = [
    [69.5, 7.9, 3.7, 1.25, '通宵營業', true], [54, 8.4, 3.9, 1.5, '大排檔', true], [44.5, 9.4, 3.6, 1.45, '戲院', false],
    [31, 8.2, 4.0, 1.4, '鴻運', false], [22.5, 7.6, 3.6, 1.3, '旅館', true], [9, 8.6, 4.0, 1.6, '金行', false],
  ];
  for (const [x, y, sw, sh, text, open] of H) {
    w.chunk(`a:${Math.floor(x / 14)}`);
    const spec = specFromCopy(w, rng, copy(text), {c: [x, y, 0], n: [1, 0, 0], w: sw, h: sh, vertical: false});
    if (open) spec.style = SIGN_STYLE.OPEN;
    w.sign(spec);
    for (const s of [-1, 1]) w.g.cyl([x, y + 0.3, (s * sw) / 2], [x, y + 0.3, s * 2.8], 0.035, 5, {id: MAT.METAL, c: hex(0x4a4b50)});
  }
  // 高处随机补充
  for (let i = 0; i < 26; i++) {
    const x = rng.range(3, 90);
    const side = rng.sign();
    const sw = rng.range(0.8, 1.25);
    const c = rng.pick(COPY);
    const sh = Math.min(5.2, sw * ([...c.text].length + (c.icon ? 1 : 0)) * 0.98 + 0.3);
    w.chunk(`a:${Math.floor(x / 14)}`);
    const y = rng.range(9.5, 17);
    w.sign(specFromCopy(w, rng, c, {c: [x, y, side * (2.4 - sw / 2)], n: [1, 0, 0], w: sw, h: sh, vertical: true, arm: {dir: [0, 0, side], len: 0.4}}));
  }

  // —— 街市档口、杂物 ——
  const stalls: [number, number, number][] = [[79.5, -1, 2.4], [74.8, 1, 2.6], [70.2, -1, 2.4], [64.6, 1, 2.6], [59, -1, 2.8], [53.8, 1, 2.2], [49.5, -1, 2.4], [44.6, 1, 2.6], [35.8, 1, 2.4], [31.5, -1, 2.6], [17.5, 1, 2.4], [12.8, -1, 2.6]];
  for (const [x, side, L] of stalls) {
    w.chunk(`a:${Math.floor(x / 14)}`);
    stall(w, rng, x, side, L);
  }
  for (const [x, z, n] of [[77, -2.25, 4], [67.3, 2.2, 5], [62, -2.2, 3], [56.2, 2.25, 4], [46.9, 2.3, 3], [40.3, -2.25, 5], [38.9, 2.2, 4], [27.8, 2.2, 3], [21.4, -2.2, 4], [14.7, 2.3, 3], [8.6, -2.25, 5], [5.2, 2.2, 3]] as [number, number, number][]) {
    w.chunk(`a:${Math.floor(x / 14)}`);
    crateStack(w, rng, x, z, n);
  }

  // —— 3.76s 底鼓：头顶水管桥 + 脚下货箱，中间一条缝 ——
  w.chunk('a:1');
  const px = 24.0;
  for (let i = 0; i < 5; i++) {
    const y = 2.92 + (i % 2) * 0.13;
    const x = px - 0.26 + i * 0.13;
    w.g.cyl([x, y, -2.85], [x, y, 2.85], 0.052, 8, {id: MAT.METAL, c: rng.pick([hex(0x6d6a62), hex(0x7a4a34), hex(0x55625e)]), seed: i * 3.1, p0: 1});
  }
  w.collide([px - 0.36, 2.84, -2.8], [px + 0.36, 3.15, 2.8], 'pipe-bridge');
  for (const z of [-1.9, -1.25, 1.95]) crateStack(w, rng, px + rng.range(-0.1, 0.1), z, 6, 1.35);
  crateStack(w, rng, px + 0.05, 0.4, 3, 0.75);
  crateStack(w, rng, px - 0.1, -0.45, 4, 0.95);

  // —— 横跨巷子的电线 ——
  for (let i = 0; i < 46; i++) {
    const x = rng.range(1, 92);
    const y0 = rng.range(3.5, 11);
    const a: V3 = [x, y0, -2.75];
    const b: V3 = [x + rng.range(-3.5, 3.5), y0 + rng.range(-0.8, 0.8), 2.75];
    w.chunk(`a:${Math.floor(x / 14)}`);
    w.g.tube(catenary(a, b, rng.range(0.15, 0.6), 12), rng.range(0.012, 0.02), 4, {id: MAT.WIRE, c: [0.04, 0.04, 0.045]}, true);
  }
  // 沿巷纵向的粗电缆束
  for (const [z, y] of [[-1.9, 4.05], [1.7, 4.4], [2.2, 6.6], [-2.1, 7.4]] as [number, number][]) {
    for (let k = 0; k < 3; k++) {
      for (let x = 0; x < 92; x += 11.5) {
        w.chunk(`a:${Math.floor((x + 5) / 14)}`);
        w.g.tube(catenary([x, y + k * 0.07, z + k * 0.05], [x + 11.5, y + k * 0.07, z + k * 0.05], 0.3 + k * 0.08, 12), 0.018, 4, {id: MAT.WIRE, c: [0.045, 0.045, 0.05]}, true);
      }
    }
  }
  // 晾在巷子上空的衫裤
  for (const [x, y] of [[73.5, 6.3], [59.4, 5.7], [40.2, 7.2], [26.4, 5.4], [13.2, 6.2]] as [number, number][]) {
    w.chunk(`a:${Math.floor(x / 14)}`);
    const pts = catenary([x, y, -2.75], [x - 0.6, y + 0.1, 2.75], 0.2, 14);
    w.g.tube(pts, 0.012, 4, {id: MAT.WIRE, c: [0.3, 0.3, 0.3]}, true);
    for (let i = 2; i < 13; i++) {
      if (!rng.chance(0.72)) continue;
      const p = pts[i];
      const cw = rng.range(0.24, 0.34);
      const ch = rng.range(0.4, 0.95);
      const m: Mat = {id: MAT.CLOTH, c: rng.pick([hex(0xd9d9d6), hex(0x3f5c86), hex(0x8c2f38), hex(0xc7b48a), hex(0x55606a)]), seed: rng.f() * 80};
      const q = (s: number, dy: number): V3 => [p[0], p[1] + dy, p[2] + s * cw * 0.5];
      w.g.quad(q(1, -ch), q(-1, -ch), q(-1, 0), q(1, 0), m, [0, 0, cw, ch], [1, 0, 0]);
      w.g.quad(q(-1, -ch), q(1, -ch), q(1, 0), q(-1, 0), m, [0, 0, cw, ch], [-1, 0, 0]);
    }
  }

  // —— 巷尾正中的主视觉：远处大街对面墙上的"香港" ——
  w.chunk('s:west0');
  const hk: Copy = {font: 'wei', text: '香港', col: 'red', border: 'amber'};
  w.sign({
    c: [-18.55, 9.4, 0.0], n: [1, 0, 0], w: 4.4, h: 8.6, d: 0.4, style: SIGN_STYLE.OUTLINE, two: false, gain: 1.5, group: 1,
    items: verticalItems(w, hk, 4.4, 8.6), col: NEON.red, border: NEON.amber, panel: hex(0x14090a),
  });
};

// ───────────────────────── 大街 ─────────────────────────
const buildStreet = (w: World): void => {
  const rng = new Rng(8848);
  const mk = (side: number, z0: number, z1: number, seed: number, h: number): void => {
    const x = side > 0 ? 0 : STREET.x0;
    // side>0: 东侧（x=0，法线 -X）；side<0: 西侧（x=-19，法线 +X）
    const f = facadeFrame([x, 0, side > 0 ? z0 : z1], [-side, 0, 0]);
    w.chunk(`s:${side > 0 ? 'e' : 'w'}${Math.floor((z0 + z1) / 2 / 18)}`);
    building(w, {
      f, len: z1 - z0 - 0.05, h, depth: side > 0 && z0 > -13.5 && z1 < 13.5 ? 0.35 : 11, seed, gh: 4.1, rich: 5,
      ground: (b, r) => {
        let u = 0.1;
        while (u < b.len - 1.5) {
          const ww = Math.min(r.range(3.2, 4.6), b.len - 0.1 - u);
          shopFront(w, r, b.f, u + ww / 2, ww - 0.1, b.gh, {bright: r.range(0.9, 1.5)});
          u += ww;
        }
      },
      tag: 'building',
    });
  };
  // 东侧：留出巷口 z∈[-2.7, 2.7]
  const east: [number, number][] = [[-13, -2.7], [-24, -13], [-34, -24], [-56, -34], [-68, -56], [-80, -68], [-93, -80], [-106, -93], [2.7, 13], [13, 26], [26, 40]];
  east.forEach(([a, b], i) => mk(1, a, b, 300 + i, a === -56 ? 23 : 18 + hash(i, 5) * 9));
  const west: [number, number][] = [[-8, 8], [-20, -8], [-31, -20], [-43, -31], [-55, -43], [-67, -55], [-80, -67], [-92, -80], [-106, -92], [8, 21], [21, 34]];
  west.forEach(([a, b], i) => mk(-1, a, b, 330 + i, 18 + hash(i, 9) * 9));

  // 人行道
  for (const [a, b, z0, z1] of [[-2.8, 0, -128, -2.9], [-2.8, 0, 2.9, 42], [-19, -16.2, -128, 42]] as [number, number, number, number][]) {
    w.chunk('s:walk');
    const m: Mat = {id: MAT.CONCRETE, c: hex(0x6f706e), seed: 4};
    w.g.box(WORLD, (a + b) / 2, STREET.curb / 2, (z0 + z1) / 2, b - a, STREET.curb, z1 - z0, m, SKIP.V0 | SKIP.V1);
  }

  // —— 竖向大招牌：从两侧楼面伸出，层层叠叠 ——
  const major: [number, number, number, number, number, string, number][] = [
    // side(+1 东), z, yCenter, w, h, 文案, 离墙臂长
    [-1, -7.5, 9.0, 1.9, 6.4, '海鮮酒家', 0.5], [1, -8.8, 7.6, 1.6, 4.6, '麻雀耍樂', 0.4], [-1, -13.5, 7.2, 1.7, 4.6, '茶餐廳', 0.5],
    [1, -15.5, 10.2, 2.0, 7.6, '金龍大酒樓', 0.6], [-1, -19.5, 11.0, 2.1, 7.0, '鐘錶珠寶', 0.6], [1, -21.5, 6.9, 1.6, 3.8, '酒吧', 0.4],
    [-1, -25.5, 7.4, 1.9, 5.0, '雲吞麵', 0.5], [1, -28.5, 9.6, 1.9, 6.4, '糖水甜品', 0.6], [-1, -31.5, 9.6, 2.2, 7.4, '龍鳳茶樓', 0.6],
    [-1, -38.0, 7.4, 1.8, 4.2, '戲院', 0.5], [-1, -44.0, 10.4, 2.1, 7.0, '卡拉OK', 0.6], [-1, -50.5, 7.8, 1.9, 5.2, '煲仔飯', 0.5],
    [-1, -57.0, 11.0, 2.2, 8.2, '金龍大酒樓', 0.7], [1, -59.5, 12.2, 1.9, 6.4, '海鮮酒家', 0.6], [-1, -63.5, 8.0, 1.9, 4.2, '冰室', 0.5],
    [1, -66.0, 8.8, 2.0, 6.6, '鐘錶珠寶', 0.6], [-1, -70.5, 11.0, 2.0, 5.6, '茶餐廳', 0.5], [1, -73.0, 11.5, 2.0, 7.0, '麻雀耍樂', 0.6],
    [-1, -78.0, 9.0, 2.0, 6.6, '參茸海味', 0.6], [1, -81.0, 9.0, 1.9, 4.2, '桌球', 0.5], [-1, -86.0, 11.0, 2.1, 7.2, '龍鳳茶樓', 0.6], [1, -90.0, 10.0, 2.0, 6.8, '糖水甜品', 0.6],
  ];
  for (const [side, z, y, sw, sh, text, arm] of major) {
    w.chunk(`s:${side > 0 ? 'e' : 'w'}${Math.floor(z / 18)}`);
    const wall = side > 0 ? 0 : STREET.x0;
    const x = wall - side * (arm + sw / 2);
    const spec = specFromCopy(w, rng, copy(text), {
      c: [x, y, z], n: [0, 0, 1], w: sw, h: sh, vertical: true, gain: 1.15, d: 0.3,
      arm: {dir: [side, 0, 0], len: arm + 0.1}, on: T.street + Math.max(0, -z - 6) * 0.0016,
    });
    w.sign(spec);
  }
  // —— 横跨半条街的巨型横招 ——
  const spans: [number, number, number, number, number, string, NeonStyle][] = [
    // side, z, y, w, h
    [-1, -11.0, 14.6, 6.2, 2.3, '大排檔', 'open'], [1, -18.5, 14.2, 6.6, 2.5, '鴻運', 'panel'], [-1, -28.5, 13.6, 6.8, 2.4, '通宵營業', 'open'],
    [1, -33.0, 9.4, 5.4, 2.1, '旅館', 'panel'], [-1, -41.0, 15.0, 6.6, 2.5, '海鮮酒家', 'open'], [-1, -54.0, 14.4, 6.6, 2.4, '麻雀耍樂', 'panel'],
    [1, -70.0, 15.4, 6.2, 2.4, '金行', 'open'], [-1, -74.5, 14.8, 7.0, 2.5, '戲院', 'panel'], [1, -86.0, 13.2, 6.4, 2.4, '通宵營業', 'open'],
  ];
  for (const [side, z, y, sw, sh, text, kind] of spans) {
    w.chunk(`s:${side > 0 ? 'e' : 'w'}${Math.floor(z / 18)}`);
    const wall = side > 0 ? 0 : STREET.x0;
    const x = wall - side * (0.5 + sw / 2);
    const spec = specFromCopy(w, rng, copy(text), {
      c: [x, y, z], n: [0, 0, 1], w: sw, h: sh, vertical: false, gain: 1.2, d: 0.34,
      arm: {dir: [side, 0, 0], len: 0.6}, on: T.street + Math.max(0, -z - 6) * 0.0016,
    });
    if (kind === 'open') spec.style = SIGN_STYLE.OPEN;
    w.sign(spec);
  }
  // 当铺"蝠鼠吊金钱"
  {
    w.chunk('s:e-2');
    const cell = w.atlas.icon('pawn', 0.016);
    const ya = w.atlas.char('hei', '押');
    w.sign({
      c: [-2.2, 6.6, -26.0], n: [0, 0, 1], w: 2.9, h: 3.1, d: 0.14, style: SIGN_STYLE.OPEN, col: NEON.red, border: NEON.red, gain: 1.3, group: 1,
      items: [{cell, x: 0, y: 0.05, em: 2.7, col: NEON.red}, {cell: ya, x: 0, y: -0.41, em: 0.98, col: NEON.green}],
      arm: {dir: [1, 0, 0], len: 0.8}, on: T.street + 0.03,
    });
  }
  // 随机填充：中高层
  for (let i = 0; i < 74; i++) {
    const side = rng.sign();
    const z = rng.range(-98, 14);
    if (side > 0 && Math.abs(z) < 4) continue;
    const c = rng.pick(COPY);
    const sw = rng.range(1.0, 1.9);
    const sh = Math.min(7.5, sw * ([...c.text].length + (c.icon ? 1 : 0) + (c.latin ? 0.6 : 0)) * 0.95 + 0.3);
    const y = rng.range(5.4, 17.5);
    const arm = rng.range(0.3, 0.8);
    const wall = side > 0 ? 0 : STREET.x0;
    const x = wall - side * (arm + sw / 2);
    if (side > 0 && z < -33 && z > -57 && x > -3.4) continue; // 竹棚范围
    w.chunk(`s:${side > 0 ? 'e' : 'w'}${Math.floor(z / 18)}`);
    if (overlaps(w, [x - sw / 2 - 0.2, y - sh / 2 - 0.2, z - 0.5], [x + sw / 2 + 0.2, y + sh / 2 + 0.2, z + 0.5])) continue;
    w.sign(specFromCopy(w, rng, c, {
      c: [x, y, z], n: [0, 0, 1], w: sw, h: sh, vertical: true, arm: {dir: [side, 0, 0], len: arm + 0.1},
      on: T.street + Math.max(0, -z - 6) * 0.0016 + rng.range(0, 0.04),
    }));
  }
  // 贴墙大横招（朝街心），从巷口一眼看到对面整面墙
  for (const [z, y, sw, sh, text] of [[4.9, 7.0, 4.6, 1.7, '茶餐廳'], [-5.0, 6.2, 4.4, 1.5, '雲吞麵'], [5.0, 13.2, 4.8, 1.8, '卡拉OK'], [-5.2, 12.4, 4.6, 1.8, '金龍大酒樓']] as [number, number, number, number, string][]) {
    w.chunk('s:west0');
    w.sign(specFromCopy(w, rng, copy(text), {c: [-18.7, y, z], n: [1, 0, 0], w: sw, h: sh, vertical: false, two: false, gain: 1.1}));
  }

  // —— 路灯、栏杆、行人 ——
  for (let z = -100; z < 40; z += 21) {
    for (const s of [-1, 1]) {
      const x = s > 0 ? -2.62 : -16.38;
      if (s > 0 && z < -30 && z > -62) continue; // 竹棚与拉升通道
      w.chunk(`s:${s > 0 ? 'e' : 'w'}${Math.floor(z / 18)}`);
      const m: Mat = {id: MAT.METAL, c: hex(0x7a7f82), seed: z};
      w.g.cyl([x, 0.1, z], [x, 8.6, z], 0.085, 8, m, false, 0.055);
      w.g.tube([[x, 8.6, z], [x - s * 0.5, 9.0, z], [x - s * 1.9, 9.15, z]], 0.045, 6, m);
      w.g.box(WORLD, x - s * 2.0, 9.12, z, 0.75, 0.1, 0.28, m);
      w.g.box(WORLD, x - s * 2.0, 9.06, z, 0.6, 0.02, 0.2, {id: MAT.LAMP, c: hex(0xffd9a8), p0: 16});
      w.light({p: [x - s * 2.0, 8.6, z], n: [0, -1, 0], col: roomLinear(hex(0xffd2a0)), power: 5.5, radius: 13});
      w.collide([x - 0.1, 0, z - 0.1], [x + 0.1, 8.7, z + 0.1], 'lamp-post');
    }
  }
  const rail: Mat = {id: MAT.METAL, c: hex(0x8d9298), seed: 2};
  for (const s of [-1, 1]) {
    const x = s > 0 ? -2.74 : -16.26;
    for (let z = -96; z < 36; z += 2.4) {
      if (s > 0 && (Math.abs(z + 1.2) < 5.4 || (z < -29 && z > -58))) continue;
      if (hash(z, s) < 0.12) continue;
      w.chunk(`s:${s > 0 ? 'e' : 'w'}${Math.floor(z / 18)}`);
      w.g.cyl([x, 0.13, z], [x, 1.18, z], 0.03, 6, rail);
      for (const y of [1.15, 0.72, 0.36]) w.g.cyl([x, y, z], [x, y, z + 2.4], 0.022, 5, rail);
      w.collide([x - 0.04, 0, z], [x + 0.04, 1.2, z + 2.4], 'rail');
    }
  }
  for (let i = 0; i < 78; i++) {
    const s = rng.sign();
    const z = rng.range(-94, 30);
    const x = s > 0 ? rng.range(-2.3, -0.9) : rng.range(-18.1, -16.7);
    if (s > 0 && (Math.abs(z) < 5 || (z < -28 && z > -58))) continue;
    if (w.clearance([x - 0.6, 0, z - 0.6], [x + 0.6, 2.2, z + 0.6]) < 1.2) continue;
    w.chunk(`s:${s > 0 ? 'e' : 'w'}${Math.floor(z / 18)}`);
    pedestrian(w, rng, x, z);
  }
  // 横跨大街的电线与吊灯
  for (let i = 0; i < 16; i++) {
    const z = -95 + i * 7.5 + rng.range(-2, 2);
    w.chunk(`s:w${Math.floor(z / 18)}`);
    const y = rng.range(15.5, 19);
    w.g.tube(catenary([-19, y, z], [0, y + rng.range(-1, 1), z + rng.range(-3, 3)], rng.range(0.4, 1.1), 16), 0.02, 4, {id: MAT.WIRE, c: [0.04, 0.04, 0.045]}, true);
  }
  buildScaffold(w, rng);
};
type NeonStyle = 'open' | 'panel';

const overlaps = (w: World, a: V3, b: V3): boolean =>
  w.colliders.some((c) => c.tag === 'sign' && a[0] < c.max[0] && b[0] > c.min[0] && a[1] < c.max[1] && b[1] > c.min[1] && a[2] < c.max[2] && b[2] > c.min[2]);

/**
 * 搭在人行道上的竹棚（6.39s 底鼓钻入，6.73s 拍掌钻出）。
 * 竹杆之间 1.3m 一格，绿色尼龙网用随机透明度做成真正的半透明纱。
 */
const buildScaffold = (w: World, rng: Rng): void => {
  const z0 = -38.5;
  const z1 = -49.2;
  const xi = -0.42;
  const xo = -3.02;
  const H = 17;
  const bam = (): Mat => ({id: MAT.BAMBOO, c: rng.pick([hex(0xa98f54), hex(0x9a7f46), hex(0xb79d62), hex(0x8f7a4c)]), seed: rng.f() * 90});
  const n = Math.round((z0 - z1) / 1.3);
  for (let i = 0; i <= n; i++) {
    const z = z0 + ((z1 - z0) * i) / n;
    w.chunk(`s:e${Math.floor(z / 18)}`);
    for (const x of [xi, xo]) {
      const lean = rng.range(-0.05, 0.05);
      w.g.cyl([x, 0.1, z], [x + lean, H + rng.range(-0.8, 0.8), z + rng.range(-0.06, 0.06)], 0.042, 7, bam());
    }
    if (i > 0) {
      const zp = z0 + ((z1 - z0) * (i - 1)) / n;
      for (let y = 2.95; y < H; y += 1.75) {
        for (const x of [xi, xo]) w.g.cyl([x + 0.05, y + rng.range(-0.05, 0.05), zp + 0.15], [x + 0.05, y + rng.range(-0.05, 0.05), z - 0.15], 0.034, 6, bam());
      }
    }
    for (let y = 2.88; y < H; y += 1.75) w.g.cyl([xi + 0.2, y, z + 0.05], [xo - 0.22, y, z + 0.05], 0.034, 6, bam());
    if (i < n && i % 2 === 0) {
      // 剪刀撑
      const zn = z0 + ((z1 - z0) * Math.min(n, i + 3)) / n;
      w.g.cyl([xo - 0.04, 3.2, z], [xo - 0.04, 8.4, zn], 0.03, 6, bam());
    }
  }
  for (let i = 0; i <= n; i++) {
    const z = z0 + ((z1 - z0) * i) / n;
    w.collide([xi - 0.08, 0, z - 0.08], [xi + 0.08, H, z + 0.08], 'bamboo');
    w.collide([xo - 0.08, 0, z - 0.08], [xo + 0.08, H, z + 0.08], 'bamboo');
  }
  // 木踏板顶棚
  for (let z = z0; z > z1; z -= 0.34) {
    w.chunk(`s:e${Math.floor(z / 18)}`);
    w.g.box(WORLD, (xi + xo) / 2, 3.06, z - 0.15, xi - xo + 0.2, 0.04, 0.25, {id: MAT.BAMBOO, c: rng.pick([hex(0x7c6643), hex(0x6a5638), hex(0x8b7650)]), seed: rng.f() * 90, p0: 1});
  }
  w.collide([xo - 0.1, 2.84, z1], [xi + 0.1, 3.1, z0], 'scaffold-deck');
  // 绿网：外侧立面（留出底部通道）
  for (let i = 0; i < n; i++) {
    const za = z0 + ((z1 - z0) * i) / n;
    const zb = z0 + ((z1 - z0) * (i + 1)) / n;
    w.chunk(`s:e${Math.floor(za / 18)}`);
    const m: Mat = {id: MAT.NET, c: hex(0x2f9a6a), seed: i * 1.7, p0: 0.62};
    for (const flip of [false, true]) {
      const a: V3 = [xo - 0.07, 3.15, za];
      const b: V3 = [xo - 0.07, 3.15, zb];
      const c: V3 = [xo - 0.07, H - 0.6, zb];
      const d: V3 = [xo - 0.07, H - 0.6, za];
      if (flip) w.g.quad(b, a, d, c, m, [za, 0, zb, 14], [1, 0, 0]);
      else w.g.quad(a, b, c, d, m, [za, 0, zb, 14], [-1, 0, 0]);
    }
  }
  // 棚内一串工地灯泡
  for (let i = 0; i < 5; i++) {
    const z = z0 - 0.9 - i * 2.2;
    w.chunk(`s:e${Math.floor(z / 18)}`);
    const p: V3 = [xi - 0.28, 2.62, z];
    w.g.tube([p, add(p, [0, 0.3, 0])], 0.01, 4, {id: MAT.WIRE, c: [0.03, 0.03, 0.03]}, true);
    w.g.cyl(p, add(p, [0, -0.11, 0]), 0.04, 8, {id: MAT.LAMP, c: hex(0xffc98a), p0: 18}, true, 0.05);
    w.light({p, col: [1, 0.56, 0.24], power: 1.6, radius: 6});
  }
};

/** 街区背后的填充楼群：只在拉升越过天台时远远看到 */
const buildBackBlocks = (w: World): void => {
  const rng = new Rng(777);
  const m = (seed: number): Mat => ({id: MAT.WALL, c: rng.pick([hex(0x8d9a92), hex(0xa89c8b), hex(0x7f8f98), hex(0x9c8f92)]), seed, p0: 3, p1: 1});
  for (let i = 0; i < 90; i++) {
    const x = rng.range(-120, 130);
    const z = rng.range(-128, -8);
    if (x > -31 && x < 12) continue;
    if (x > 0 && x < 100 && Math.abs(z) < 14) continue;
    const sx = rng.range(9, 16);
    const sz = rng.range(9, 15);
    const h = rng.range(15, 30);
    w.chunk(`b:${Math.floor(x / 60)}`);
    w.g.box(WORLD, x, h / 2, z, sx, h, sz, m(500 + i), SKIP.V0);
    w.collide([x - sx / 2, 0, z - sz / 2], [x + sx / 2, h, z + sz / 2], 'building');
    for (let k = 0; k < 2; k++) {
      const tw = rng.range(1.5, 4);
      const th = rng.range(1.2, 3);
      w.g.box(WORLD, x + rng.range(-0.3, 0.3) * sx, h + th / 2, z + rng.range(-0.3, 0.3) * sz, tw, th, rng.range(1.5, 3), {id: MAT.CONCRETE, c: hex(0x7d8580), seed: i + k}, SKIP.V0);
    }
  }
};

export const buildCity = (w: World): void => {
  buildAlley(w);
  buildStreet(w);
  buildBackBlocks(w);
};

// 避免未使用告警：这些工具函数供后续微调场景时直接调用
export const _tools = {horizontalItems, pipeRun, mad, facadeFrame: (o: V3, n: V3): Frame => facadeFrame(o, n)};
