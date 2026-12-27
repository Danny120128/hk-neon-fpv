/**
 * 防穿模校验：npm run check:path
 *
 *  1. 真实网格：航线附近每一个三角形（建筑、招牌、水管、电缆、灯……）到镜头的距离
 *  2. 登记过的碰撞盒（用于布景时给招牌、摊档让路）
 *  3. 车流与船只：按各自的运动方程和镜头同时推进
 *  4. 地面 / 海面高度
 *  5. 运镜平滑度：速度、加速度、角速度有没有突跳
 *
 * 镜头近裁剪面的四角约在 0.11 m 外，因此任何东西都不允许进入 SAFE 半径。
 */
import {cameraAt, cityTime, positionAt} from '../src/film/path';
import {FPS, FRAMES, SHUTTER, T} from '../src/film/timeline';
import {BOATS, SHORE, boatAt, buildBoats, buildCentral} from '../src/world/central';
import {V3} from '../src/world/math';
import {STREET, buildCity} from '../src/world/street';
import {TRAFFIC, buildVehicles, moverZ} from '../src/world/vehicles';
import {Chunk, World} from '../src/world/world';

const SAFE = 0.25;
const RATE = 1200; // 每秒检查点数：最快 90 m/s 时间距 7.5 cm
const REACH = 3; // 只关心 3 m 以内的东西

const w = new World();
buildCity(w);
buildVehicles(w);
buildCentral(w);
buildBoats(w);

const t1 = cityTime((FRAMES + 1) / FPS);
const path: {t: number; p: V3}[] = [];
for (let t = -SHUTTER / FPS; t <= t1 + 1e-9; t += 1 / RATE) path.push({t, p: positionAt(t)});

// ───────── 1. 三角形级净空 ─────────
const CELL = 2;
const key = (x: number, y: number, z: number): string => `${x},${y},${z}`;
const near = new Map<string, number[]>();
for (const {p} of path) {
  const [cx, cy, cz] = p.map((v) => Math.floor(v / CELL));
  const n = Math.ceil(REACH / CELL);
  for (let i = -n; i <= n; i++) for (let j = -n; j <= n; j++) for (let k = -n; k <= n; k++) {
    const q = key(cx + i, cy + j, cz + k);
    if (!near.has(q)) near.set(q, []);
  }
}
const tris: {v: number[]; from: string}[] = [];
const addMesh = (pos: number[], idx: number[], from: string): void => {
  for (let i = 0; i < idx.length; i += 3) {
    const v: number[] = [];
    const lo = [1e9, 1e9, 1e9];
    const hi = [-1e9, -1e9, -1e9];
    for (let c = 0; c < 3; c++) for (let k = 0; k < 3; k++) {
      const x = pos[idx[i + c] * 3 + k];
      v.push(x);
      lo[k] = Math.min(lo[k], x);
      hi[k] = Math.max(hi[k], x);
    }
    const a = lo.map((x) => Math.floor(x / CELL));
    const b = hi.map((x) => Math.floor(x / CELL));
    let id = -1;
    const cells = (b[0] - a[0] + 1) * (b[1] - a[1] + 1) * (b[2] - a[2] + 1);
    const put = (q: string): void => {
      const list = near.get(q);
      if (!list) return;
      if (id < 0) id = tris.push({v, from}) - 1;
      list.push(id);
    };
    if (cells > near.size) {
      for (const q of near.keys()) {
        const [x, y, z] = q.split(',').map(Number);
        if (x >= a[0] && x <= b[0] && y >= a[1] && y <= b[1] && z >= a[2] && z <= b[2]) put(q);
      }
    } else {
      for (let x = a[0]; x <= b[0]; x++) for (let y = a[1]; y <= b[1]; y++) for (let z = a[2]; z <= b[2]; z++) put(key(x, y, z));
    }
  }
};
const moving = (c: Chunk): boolean => c.key.startsWith('v:') || c.key.startsWith('w:');
for (const c of w.chunks.values()) {
  if (moving(c)) continue;
  addMesh(c.solid.pos, c.solid.idx, `网格 ${c.key}`);
  addMesh(c.sign.pos, c.sign.idx, `招牌 ${c.key}`);
}

/** 点到三角形的距离（Ericson, Real-Time Collision Detection 5.1.5） */
const triDist = (p: V3, v: number[]): number => {
  const s = (i: number, j: number): V3 => [v[i] - v[j], v[i + 1] - v[j + 1], v[i + 2] - v[j + 2]];
  const d = (a: number[], b: number[]): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  const ab = s(3, 0);
  const ac = s(6, 0);
  const ap = [p[0] - v[0], p[1] - v[1], p[2] - v[2]];
  const d1 = d(ab, ap);
  const d2 = d(ac, ap);
  const at = (u: number, q: number): number =>
    Math.hypot(ap[0] - ab[0] * u - ac[0] * q, ap[1] - ab[1] * u - ac[1] * q, ap[2] - ab[2] * u - ac[2] * q);
  if (d1 <= 0 && d2 <= 0) return at(0, 0);
  const bp = [p[0] - v[3], p[1] - v[4], p[2] - v[5]];
  const d3 = d(ab, bp);
  const d4 = d(ac, bp);
  if (d3 >= 0 && d4 <= d3) return at(1, 0);
  const vc = d1 * d4 - d3 * d2;
  if (vc <= 0 && d1 >= 0 && d3 <= 0) return at(d1 / (d1 - d3), 0);
  const cp = [p[0] - v[6], p[1] - v[7], p[2] - v[8]];
  const d5 = d(ab, cp);
  const d6 = d(ac, cp);
  if (d6 >= 0 && d5 <= d6) return at(0, 1);
  const vb = d5 * d2 - d1 * d6;
  if (vb <= 0 && d2 >= 0 && d6 <= 0) return at(0, d2 / (d2 - d6));
  const va = d3 * d6 - d5 * d4;
  if (va <= 0 && d4 - d3 >= 0 && d5 - d6 >= 0) {
    const q = (d4 - d3) / (d4 - d3 + (d5 - d6));
    return at(1 - q, q);
  }
  const den = va + vb + vc;
  return den === 0 ? at(0, 0) : at(vb / den, vc / den);
};

type Hit = {d: number; t: number; p: V3; what: string};
const best = new Map<string, Hit>();
const note = (group: string, d: number, t: number, p: V3, what: string): void => {
  const old = best.get(group);
  if (!old || d < old.d) best.set(group, {d, t, p, what});
};
for (const {t, p} of path) {
  const c = p.map((v) => Math.floor(v / CELL));
  const seen = new Set<number>();
  for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) for (let k = -1; k <= 1; k++) {
    for (const id of near.get(key(c[0] + i, c[1] + j, c[2] + k)) ?? []) {
      if (seen.has(id)) continue;
      seen.add(id);
      note(`${tris[id].from}@${Math.floor(t * 2) / 2}`, triDist(p, tris[id].v), t, p, tris[id].from);
    }
  }
}

// ───────── 2–4. 碰撞盒 / 运动物体 / 地面 ─────────
const boxDist = (p: V3, min: number[], max: number[]): number => Math.hypot(...p.map((v, k) => Math.max(min[k] - v, 0, v - max[k])));
for (const {t, p} of path) {
  for (const c of w.colliders) {
    if (p[0] < c.min[0] - REACH || p[0] > c.max[0] + REACH || p[2] < c.min[2] - REACH || p[2] > c.max[2] + REACH) continue;
    note(`盒 ${c.tag}@${Math.floor(t * 2) / 2}`, boxDist(p, c.min, c.max), t, p, `碰撞盒 ${c.tag}`);
  }
  if (t < T.central + 0.5) {
    TRAFFIC.forEach((m, i) => {
      const z = moverZ(m, t);
      note(`车 ${i}`, boxDist(p, [m.x - m.half[0], 0, z - m.half[2]], [m.x + m.half[0], m.half[1] * 2, z + m.half[2]]), t, p, `车辆 ${m.key}#${i}`);
    });
  }
  BOATS.forEach((b, i) => {
    const o = boatAt(b, t);
    const g = w.chunks.get(b.key);
    if (!g) return;
    const c = Math.cos(b.yaw);
    const s = Math.sin(b.yaw);
    const k = b.scale ?? 1;
    const q: V3 = [((p[0] - o[0]) * c - (p[2] - o[2]) * s) / k, (p[1] - o[1]) / k, ((p[0] - o[0]) * s + (p[2] - o[2]) * c) / k];
    note(`船 ${i}`, boxDist(q, g.solid.min, g.solid.max) * k, t, p, `船 ${b.key}#${i}`);
  });
  const onWalk = p[2] < SHORE ? 0.25 : p[0] < 0 && (p[0] > -STREET.walk || p[0] < STREET.x0 + STREET.walk) ? STREET.curb : 0;
  note(`地面@${Math.floor(t * 2) / 2}`, p[1] - onWalk, t, p, p[2] < SHORE ? '海面' : '地面');
}

const rows = [...best.values()].filter((h) => h.d < 1.5).sort((a, b) => a.d - b.d);
const f = (v: number, n = 2): string => v.toFixed(n);
console.log(`检查 ${path.length} 个镜头位置 × ${tris.length} 个邻近三角形、${w.colliders.length} 个碰撞盒、${TRAFFIC.length} 辆车、${BOATS.length} 艘船`);
console.log('最贴近的 14 处：');
for (const h of rows.slice(0, 14)) console.log(`  ${f(h.d)} m  t=${f(h.t, 3)}s（第 ${Math.round(h.t * FPS)} 帧）  ${h.what}  镜头 (${h.p.map((v) => f(v, 1)).join(', ')})`);
const bad = rows.filter((h) => h.d < SAFE);

// ───────── 5. 平滑度 ─────────
const DEG = 180 / Math.PI;
const angle = (a: V3, b: V3): number => Math.acos(Math.min(1, Math.max(-1, a[0] * b[0] + a[1] * b[1] + a[2] * b[2]))) * DEG;
let turn = {v: 0, i: 0};
let jump = {v: 0, i: 0};
let fast = {v: 0, i: 0};
let prev = 0;
for (let i = 1; i < FRAMES; i++) {
  const a = cameraAt(cityTime((i - 1) / FPS));
  const b = cameraAt(cityTime(i / FPS));
  if (i / FPS > T.release) break;
  const q = Math.max(angle(a.fwd, b.fwd), angle(a.up, b.up));
  if (q > turn.v) turn = {v: q, i};
  if (b.speed > fast.v) fast = {v: b.speed, i};
  if (i > 1 && Math.abs(q - prev) > jump.v) jump = {v: Math.abs(q - prev), i};
  prev = q;
}
console.log(`最高速度 ${f(fast.v, 1)} m/s（第 ${fast.i} 帧）  最大转动 ${f(turn.v, 1)}°/帧（第 ${turn.i} 帧）  相邻帧转动差 ≤ ${f(jump.v, 1)}°（第 ${jump.i} 帧）`);
if (bad.length) {
  console.error(`✘ ${bad.length} 处净空小于 ${SAFE} m`);
  process.exit(1);
}
console.log(`✔ 全程净空 ≥ ${f(rows[0]?.d ?? 99)} m（要求 ${SAFE} m），没有穿模`);
