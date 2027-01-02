import data from '../data/glyphs.json';

/**
 * 程序化 SDF 图集：把矢量轮廓 / 折线图标在运行时算成有向距离场。
 * 纯 CPU 精确计算（点到线段距离 + 扫描线环绕数），不经过 canvas 栅格化，跨机器逐字节一致。
 *
 * 编码：value = 0.5 + d / (2*RANGE)，d>0 在笔画内部，单位 em。
 */
export type FontKey = 'wei' | 'song' | 'hei' | 'round' | 'retro' | 'kai' | 'script' | 'tube';

export const ATLAS_W = 2048;
export const ATLAS_H = 3072;
const CELL = 128;
/** 单元格覆盖 1.25em：四周各留 0.125em 给辉光 */
export const PAD = 0.125;
const PX = CELL / (1 + 2 * PAD); // 每 em 像素数
export const RANGE = 0.14;
/** CJK 字面框底边（em） */
const BASE = -0.12;

export interface Cell {
  /** 图集 uv（v 向上） */
  u0: number; v0: number; u1: number; v1: number;
  /** 该单元格覆盖的宽/高（em，含 padding） */
  w: number; h: number;
}

type Glyph = {w: number; c: number[][]};
const glyphs = (data as unknown as {glyphs: Record<string, Glyph>}).glyphs;

interface Shape {
  /** 闭合轮廓（填充，非零环绕） */
  fills: number[][];
  /** 开放折线（描边）与半线宽 */
  strokes: number[][];
  half: number;
}

const decode = (g: Glyph, ox: number, oy: number, s: number): number[][] =>
  g.c.map((c) => {
    const out: number[] = [];
    let x = 0;
    let y = 0;
    for (let i = 0; i < c.length; i += 2) {
      x = i ? x + c[i] : c[0];
      y = i ? y + c[i + 1] : c[1];
      out.push(ox + (x / 1000) * s, oy + (y / 1000) * s);
    }
    return out;
  });

// ───────── 折线图标（单位 em，原点左下，范围约 0..1） ─────────
const arc = (cx: number, cy: number, rx: number, ry: number, a0: number, a1: number, n = 28): number[] => {
  const out: number[] = [];
  for (let i = 0; i <= n; i++) {
    const a = ((a0 + ((a1 - a0) * i) / n) * Math.PI) / 180;
    out.push(cx + rx * Math.cos(a), cy + ry * Math.sin(a));
  }
  return out;
};
const wave = (x: number, y0: number, y1: number, amp: number): number[] => {
  const out: number[] = [];
  for (let i = 0; i <= 20; i++) {
    const k = i / 20;
    out.push(x + Math.sin(k * Math.PI * 2) * amp, y0 + (y1 - y0) * k);
  }
  return out;
};
const ICONS: Record<string, number[][]> = {
  // 云吞面：碗 + 筷子 + 热气
  bowl: [
    arc(0.5, 0.48, 0.42, 0.4, 180, 360),
    [0.05, 0.48, 0.95, 0.48],
    [0.34, 0.08, 0.3, 0.0, 0.7, 0.0, 0.66, 0.08],
    [0.55, 0.5, 0.92, 0.94],
    [0.64, 0.5, 0.99, 0.86],
    wave(0.24, 0.58, 0.92, 0.045),
    wave(0.42, 0.58, 0.98, 0.045),
  ],
  // 奶茶杯
  cup: [
    [0.12, 0.62, 0.2, 0.2, 0.3, 0.12, 0.6, 0.12, 0.7, 0.2, 0.78, 0.62, 0.12, 0.62],
    arc(0.78, 0.42, 0.16, 0.13, 100, -95),
    [0.02, 0.03, 0.88, 0.03],
    wave(0.32, 0.7, 1.0, 0.04),
    wave(0.52, 0.7, 1.0, 0.04),
  ],
  // 鱼
  fish: [
    [...arc(0.42, 0.42, 0.4, 0.44, 150, 28), ...arc(0.42, 0.58, 0.4, 0.44, -28, -150)],
    [0.76, 0.6, 0.99, 0.82, 0.93, 0.5, 0.99, 0.18, 0.76, 0.4],
    arc(0.2, 0.54, 0.035, 0.035, 0, 360, 12),
    arc(0.24, 0.5, 0.14, 0.24, -55, 55, 12),
    arc(0.4, 0.5, 0.1, 0.16, -60, 60, 10),
    arc(0.54, 0.5, 0.08, 0.13, -60, 60, 10),
  ],
  // 当铺"蝠鼠吊金钱"外形
  pawn: [
    [
      ...arc(0.14, 0.86, 0.12, 0.1, 200, 20, 10),
      ...arc(0.5, 1.02, 0.26, 0.14, 205, 335, 14),
      ...arc(0.86, 0.86, 0.12, 0.1, 160, -20, 10),
      ...arc(0.78, 0.8, 0.2, 0.16, -5, -120, 12),
      ...arc(0.5, 0.33, 0.31, 0.32, 62, -242, 40),
      ...arc(0.22, 0.8, 0.2, 0.16, -60, -175, 12),
    ],
    arc(0.5, 0.33, 0.235, 0.245, 0, 360, 40),
  ],
  // 追光箭头
  arrow: [
    [0.02, 0.36, 0.55, 0.36, 0.55, 0.12, 0.98, 0.5, 0.55, 0.88, 0.55, 0.64, 0.02, 0.64, 0.02, 0.36],
    [0.12, 0.5, 0.78, 0.5],
  ],
  // 麻雀牌
  tile: [
    [0.2, 0.04, 0.8, 0.04, 0.88, 0.12, 0.88, 0.88, 0.8, 0.96, 0.2, 0.96, 0.12, 0.88, 0.12, 0.12, 0.2, 0.04],
    arc(0.5, 0.5, 0.24, 0.24, 0, 360, 30),
    arc(0.5, 0.5, 0.1, 0.1, 0, 360, 16),
    [0.5, 0.74, 0.5, 0.86],
    [0.5, 0.26, 0.5, 0.14],
  ],
  // 鸡尾酒杯
  glass: [
    [0.08, 0.92, 0.92, 0.92, 0.5, 0.42, 0.08, 0.92],
    [0.5, 0.42, 0.5, 0.06],
    [0.24, 0.05, 0.76, 0.05],
    [0.2, 0.78, 0.8, 0.78],
    arc(0.72, 0.98, 0.09, 0.09, 0, 360, 16),
  ],
  star: [
    Array.from({length: 11}, (_, i) => {
      const a = (90 + i * 36) * (Math.PI / 180);
      const r = i % 2 ? 0.2 : 0.48;
      return [0.5 + r * Math.cos(a), 0.48 + r * Math.sin(a)];
    }).flat(),
  ],
};

// ───────── 图集打包 ─────────
interface Pending { shape: Shape; px: number; py: number; pw: number; ph: number; bx: number; by: number; ppe: number }

export class GlyphAtlas {
  private cells = new Map<string, Cell>();
  private pending: Pending[] = [];
  private sx = 0;
  private sy = 0;
  /** 当前行的行高（像素） */
  private row = CELL;

  /** res：分辨率倍数。贴脸特写的字用高倍单元，笔画转角才不会被 SDF 磨圆 */
  private alloc(key: string, shape: Shape, wEm: number, res = 1): Cell {
    const ppe = PX * res;
    const ph = CELL * res;
    const pw = Math.min(ATLAS_W, Math.ceil((wEm + 2 * PAD) * ppe));
    if (this.sx + pw > ATLAS_W || (ph !== this.row && this.sx > 0)) {
      this.sx = 0;
      this.sy += this.row;
    }
    this.row = ph;
    if (this.sy + ph > ATLAS_H) throw new Error('字形图集已满');
    const cell: Cell = {
      u0: this.sx / ATLAS_W,
      u1: (this.sx + pw) / ATLAS_W,
      v0: this.sy / ATLAS_H,
      v1: (this.sy + ph) / ATLAS_H,
      w: pw / ppe,
      h: ph / ppe,
    };
    this.pending.push({shape, px: this.sx, py: this.sy, pw, ph, bx: (wEm - pw / ppe) / 2, by: -PAD, ppe});
    this.sx += pw;
    this.cells.set(key, cell);
    return cell;
  }

  /** 单字（CJK 全角框居中） */
  char(font: FontKey, ch: string, res = 1): Cell {
    const key = res === 1 ? `${font}:${ch}` : `${font}:${ch}@${res}`;
    const hit = this.cells.get(key);
    if (hit) return hit;
    const g = glyphs[`${font}:${ch}`];
    if (!g) throw new Error(`字形缺失 ${font}:${ch}：请把它加进 scripts/build-glyphs.mjs 后重跑`);
    const shape = {fills: decode(g, (1 - g.w / 1000) / 2, -BASE, 1), strokes: [], half: 0};
    return this.alloc(key, shape, 1, res);
  }

  /** 整词（拉丁文/数字，按字宽排好后作为一个单元） */
  word(font: FontKey, text: string, tracking = 0): Cell {
    const key = `w:${font}:${text}:${tracking}`;
    const hit = this.cells.get(key);
    if (hit) return hit;
    let x = 0;
    const fills: number[][] = [];
    // 拉丁大写以 cap-height≈0.7em 为主，放大到占满字面框
    const latin = /^[\x20-\x7e]+$/.test(text);
    // 手写体有下伸部，单独留出下边距
    const s = font === 'script' ? 0.92 : latin ? 1.16 : 1;
    const oy = font === 'script' ? 0.27 : latin ? 0.11 : -BASE;
    for (const ch of text) {
      if (ch === ' ') { x += 0.3 * s; continue; }
      const g = glyphs[`${font}:${ch}`];
      if (!g) throw new Error(`字形缺失 ${font}:${ch}`);
      fills.push(...decode(g, x, oy, s));
      x += (g.w / 1000) * s + tracking;
    }
    return this.alloc(key, {fills, strokes: [], half: 0}, x - tracking);
  }

  icon(name: string, half = 0.018): Cell {
    const key = `i:${name}`;
    const hit = this.cells.get(key);
    if (hit) return hit;
    const st = ICONS[name];
    if (!st) throw new Error(`未知图标 ${name}`);
    return this.alloc(key, {fills: [], strokes: st, half}, 1);
  }

  /** 已用高度，供容量检查 */
  get used(): number {
    return this.sy + this.row;
  }

  /** 计算全部已分配单元的 SDF */
  build(): Uint8Array {
    const out = new Uint8Array(ATLAS_W * ATLAS_H);
    for (const p of this.pending) rasterize(p, out);
    return out;
  }
}

const rasterize = (p: Pending, out: Uint8Array): void => {
  const {pw, ph, bx, by, shape, ppe} = p;
  const R = RANGE + 1.5 / ppe;
  const dist = new Float32Array(pw * ph).fill(1e3);
  const wind = new Int16Array(pw * ph);
  const toPx = (x: number): number => (x - bx) * ppe - 0.5;
  const toPy = (y: number): number => (y - by) * ppe - 0.5;

  const segment = (ax: number, ay: number, bX: number, bY: number): void => {
    const dx = bX - ax;
    const dy = bY - ay;
    const L2 = dx * dx + dy * dy || 1e-12;
    const i0 = Math.max(0, Math.floor(toPx(Math.min(ax, bX) - R)));
    const i1 = Math.min(pw - 1, Math.ceil(toPx(Math.max(ax, bX) + R)));
    const j0 = Math.max(0, Math.floor(toPy(Math.min(ay, bY) - R)));
    const j1 = Math.min(ph - 1, Math.ceil(toPy(Math.max(ay, bY) + R)));
    for (let j = j0; j <= j1; j++) {
      const y = by + (j + 0.5) / ppe;
      for (let i = i0; i <= i1; i++) {
        const x = bx + (i + 0.5) / ppe;
        let t = ((x - ax) * dx + (y - ay) * dy) / L2;
        t = t < 0 ? 0 : t > 1 ? 1 : t;
        const ex = x - ax - t * dx;
        const ey = y - ay - t * dy;
        const d = ex * ex + ey * ey;
        const k = j * pw + i;
        if (d < dist[k]) dist[k] = d;
      }
    }
  };

  // 可变字体的笔画轮廓会互相重叠：只有"一侧在并集外"的线段才是真正的外轮廓，
  // 埋在笔画内部的线段必须剔除，否则描边灯管会在字芯里多出杂线。
  const windingAt = (x: number, y: number): number => {
    let w = 0;
    for (const c of shape.fills) {
      const n = c.length;
      for (let i = 0; i < n; i += 2) {
        const j = (i + 2) % n;
        const y0 = c[i + 1];
        const y1 = c[j + 1];
        if (y0 <= y === y1 <= y) continue;
        if (c[i] + ((y - y0) / (y1 - y0)) * (c[j] - c[i]) < x) w += y1 > y0 ? 1 : -1;
      }
    }
    return w;
  };
  const boundary = (ax: number, ay: number, bX: number, bY: number): void => {
    const L = Math.hypot(bX - ax, bY - ay);
    if (L < 1e-9) return;
    const n = Math.max(1, Math.ceil(L / 0.02));
    const nx = (-(bY - ay) / L) * 0.0016;
    const ny = ((bX - ax) / L) * 0.0016;
    let run = -1;
    for (let k = 0; k <= n; k++) {
      let outer = false;
      if (k < n) {
        const mx = ax + ((bX - ax) * (k + 0.5)) / n;
        const my = ay + ((bY - ay) * (k + 0.5)) / n;
        outer = windingAt(mx + nx, my + ny) === 0 || windingAt(mx - nx, my - ny) === 0;
      }
      if (outer && run < 0) run = k;
      if (!outer && run >= 0) {
        segment(ax + ((bX - ax) * run) / n, ay + ((bY - ay) * run) / n, ax + ((bX - ax) * k) / n, ay + ((bY - ay) * k) / n);
        run = -1;
      }
    }
  };

  for (const c of shape.fills) {
    const n = c.length / 2;
    for (let i = 0; i < n; i++) {
      const j = (i + 1) % n;
      const ax = c[i * 2];
      const ay = c[i * 2 + 1];
      const bX = c[j * 2];
      const bY = c[j * 2 + 1];
      boundary(ax, ay, bX, bY);
      if (ay === bY) continue;
      // 环绕数：对每一行像素中心求交，右侧全部累加方向
      const dir = bY > ay ? 1 : -1;
      const lo = Math.min(ay, bY);
      const hi = Math.max(ay, bY);
      for (let r = Math.max(0, Math.ceil(toPy(lo))); r < ph; r++) {
        const y = by + (r + 0.5) / ppe;
        if (y < lo) continue;
        if (y >= hi) break;
        const x = ax + ((y - ay) / (bY - ay)) * (bX - ax);
        for (let q = Math.max(0, Math.ceil(toPx(x))); q < pw; q++) wind[r * pw + q] += dir;
      }
    }
  }
  for (const s of shape.strokes) {
    for (let i = 0; i + 3 < s.length; i += 2) segment(s[i], s[i + 1], s[i + 2], s[i + 3]);
  }
  const isStroke = shape.strokes.length > 0;
  for (let j = 0; j < ph; j++) {
    for (let i = 0; i < pw; i++) {
      const k = j * pw + i;
      let d = Math.sqrt(dist[k]);
      if (isStroke) d = shape.half - d;
      else if (wind[k] === 0) d = -d;
      const v = 0.5 + d / (2 * RANGE);
      out[(p.py + j) * ATLAS_W + p.px + i] = Math.max(0, Math.min(255, Math.round(v * 255)));
    }
  }
};
