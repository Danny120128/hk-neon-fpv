import * as THREE from 'three';
import {T, kick} from '../film/timeline';
import {CLASS_COUNT, CLASS_OF, SOLID_FRAGS, SOLID_VERT} from '../glsl/solid';
import {EDGE_LINE_FRAG, EDGE_LINE_VERT} from '../glsl/edge';
import {GROUND_FRAG, GROUND_VERT} from '../glsl/ground';
import {SIGN_FRAG, SIGN_VERT} from '../glsl/sign';
import {CAFE_GLYPHS} from '../glsl/cafe';
import {PRINT_GLYPHS} from '../glsl/print';
import {ATLAS_H, ATLAS_W, Cell, FontKey} from '../world/glyphs';
import {BAR} from '../world/mesh';
import {WATER_FRAG} from '../glsl/water';
import {BOATS, SHORE, boatAt, buildBoats, buildCentral} from '../world/central';
import {ALLEY, STREET, buildCity} from '../world/street';
import {TRAFFIC, buildVehicles, moverZ} from '../world/vehicles';
import {Chunk, World} from '../world/world';
import {Culler, Uniforms, dataTex} from './gl';

interface Item {
  min: number[];
  max: number[];
  meshes: THREE.Mesh[];
  mover?: number;
  boat?: number;
  /** 出现的时间窗（秒），窗外整组不提交 */
  from: number;
  to: number;
}
const STREET_END = T.clap9 + 0.35;
const METRO_FROM = T.kick6 + 0.15;
const spanOf = (key: string): [number, number] => {
  if (/^[abs]:/.test(key) || key.startsWith('v:')) return [-1, STREET_END];
  if (key.startsWith('k:')) return [T.central, T.clap13 + 0.75];
  return [METRO_FROM, 99];
};

const f32 = (a: number[], n: number): THREE.BufferAttribute => new THREE.BufferAttribute(new Float32Array(a), n);

/** 街巷场景的 GPU 侧：网格上传、按材质分组、视锥剔除、车辆位移 */
export class CityScene {
  readonly world = new World();
  readonly solid = new THREE.Scene();
  readonly ground = new THREE.Scene();
  /** 楼体轮廓灯：合成之后按扫过的面积叠上去，见 glsl/edge.ts */
  readonly glow = new THREE.Scene();
  readonly atlas: THREE.DataTexture;
  private items: Item[] = [];
  private groundItems: Item[] = [];
  readonly materials: THREE.RawShaderMaterial[];
  readonly signMat: THREE.RawShaderMaterial;
  readonly groundMat: THREE.RawShaderMaterial;
  readonly waterMat: THREE.RawShaderMaterial;
  readonly glowMat: THREE.RawShaderMaterial;
  readonly cafeCells: Cell[];

  constructor(shared: Uniforms) {
    const w = this.world;
    buildCity(w);
    buildVehicles(w);
    buildCentral(w);
    buildBoats(w);
    const mk = (v: string, f: string): THREE.RawShaderMaterial =>
      new THREE.RawShaderMaterial({glslVersion: THREE.GLSL3, vertexShader: v, fragmentShader: f, uniforms: shared, side: THREE.FrontSide, blending: THREE.NoBlending});
    this.materials = SOLID_FRAGS.map((f) => mk(SOLID_VERT, f));
    this.signMat = mk(SIGN_VERT, SIGN_FRAG);
    this.groundMat = mk(GROUND_VERT, GROUND_FRAG);
    this.waterMat = mk(GROUND_VERT, WATER_FRAG);
    this.glowMat = new THREE.RawShaderMaterial({
      glslVersion: THREE.GLSL3, vertexShader: EDGE_LINE_VERT, fragmentShader: EDGE_LINE_FRAG, uniforms: shared, depthTest: false, depthWrite: false, side: THREE.DoubleSide,
      blending: THREE.CustomBlending, blendEquation: THREE.AddEquation, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor, blendSrcAlpha: THREE.OneFactor, blendDstAlpha: THREE.OneMinusSrcAlphaFactor,
    });

    for (const c of w.chunks.values()) {
      if (c.key.startsWith('v:') || c.key.startsWith('w:')) continue;
      this.items.push(this.upload(c));
    }
    TRAFFIC.forEach((m, i) => {
      const c = w.chunks.get(m.key);
      if (!c) throw new Error(`车辆模型不存在: ${m.key}`);
      const it = this.upload(c);
      it.mover = i;
      this.items.push(it);
    });
    BOATS.forEach((b, i) => {
      const c = w.chunks.get(b.key);
      if (!c) throw new Error(`船只模型不存在: ${b.key}`);
      const it = this.upload(c);
      it.boat = i;
      if (b.until !== undefined) it.to = b.until;
      this.items.push(it);
    });
    this.buildGround();
    this.buildSea();
    this.cafeCells = CAFE_GLYPHS.map(([kind, font, text, res]) => (kind === 'char' ? w.atlas.char(font as FontKey, text, res) : w.atlas.word(font as FontKey, text)));
    shared.uPr.value = PRINT_GLYPHS.map(([font, ch]) => {
      const c = w.atlas.char(font, ch);
      return new THREE.Vector4(c.u0, c.v0, c.u1, c.v1);
    });
    // 图集在所有招牌登记完字形之后才一次性生成
    this.atlas = dataTex(w.atlas.build(), ATLAS_W, ATLAS_H, THREE.RedFormat, THREE.UnsignedByteType, true);
  }

  private upload(c: Chunk): Item {
    const [from, to] = spanOf(c.key);
    const it: Item = {min: [1e9, 1e9, 1e9], max: [-1e9, -1e9, -1e9], meshes: [], from, to};
    const grow = (a: number[], b: number[]): void => {
      for (let k = 0; k < 3; k++) {
        it.min[k] = Math.min(it.min[k], a[k] - 0.4);
        it.max[k] = Math.max(it.max[k], b[k] + 0.4);
      }
    };
    const add = (to: THREE.Scene, g: THREE.BufferGeometry, m: THREE.Material, mirrorOnly = false): void => {
      const mesh = new THREE.Mesh(g, m);
      mesh.frustumCulled = false;
      mesh.matrixAutoUpdate = false;
      mesh.userData.mirrorOnly = mirrorOnly;
      to.add(mesh);
      it.meshes.push(mesh);
    };
    const s = c.solid;
    if (s.pos.length) {
      grow(s.min, s.max);
      const attrs = {position: f32(s.pos, 3), normal: f32(s.nor, 3), uv: f32(s.uv, 2), aDat: f32(s.dat, 4), aCol: f32(s.col, 4)};
      const by = (list: number[], mirrorOnly: boolean): void => {
        const cls: number[][] = Array.from({length: CLASS_COUNT}, () => []);
        for (let i = 0; i < list.length; i += 3) cls[CLASS_OF[Math.round(s.dat[list[i] * 4])]].push(list[i], list[i + 1], list[i + 2]);
        cls.forEach((idx, k) => {
          if (!idx.length) return;
          const g = new THREE.BufferGeometry();
          for (const [n, a] of Object.entries(attrs)) g.setAttribute(n, a);
          g.setIndex(new THREE.BufferAttribute(new Uint32Array(idx), 1));
          add(this.solid, g, this.materials[k], mirrorOnly);
        });
      };
      by(s.idx, false);
      by(s.idxM, true);
    }
    if (s.bars.length) {
      const g = new THREE.InstancedBufferGeometry();
      g.setAttribute('position', f32([0, -1, 0, 1, -1, 0, 1, 1, 0, 0, 1, 0], 3));
      g.setIndex([0, 1, 2, 0, 2, 3]);
      const d = new THREE.InstancedInterleavedBuffer(new Float32Array(s.bars), BAR);
      [['aA', 4, 0], ['aB', 4, 4], ['aC', 4, 8], ['aM', 2, 12]].forEach(([k, n, at]) => g.setAttribute(k as string, new THREE.InterleavedBufferAttribute(d, n as number, at as number)));
      g.instanceCount = s.bars.length / BAR;
      add(this.glow, g, this.glowMat);
    }
    const q = c.sign;
    if (q.idx.length) {
      grow(q.min, q.max);
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', f32(q.pos, 3));
      g.setAttribute('normal', f32(q.nor, 3));
      g.setAttribute('uv', f32(q.uv, 2));
      g.setAttribute('aA', f32(q.a, 4));
      g.setAttribute('aCol', f32(q.col, 3));
      g.setAttribute('aCol2', f32(q.col2, 3));
      g.setAttribute('aLoc', f32(q.loc, 4));
      g.setIndex(new THREE.BufferAttribute(new Uint32Array(q.idx), 1));
      add(this.solid, g, this.signMat);
    }
    return it;
  }

  /** 地面：巷道 / 车道 / 人行道，外加几处路面白字 */
  private buildGround(): void {
    const quads: {p: number[][]; uv: number[][]; d: number[]}[] = [];
    const flat = (x0: number, x1: number, z0: number, z1: number, y: number, kind: number): void => {
      quads.push({p: [[x0, y, z1], [x1, y, z1], [x1, y, z0], [x0, y, z0]], uv: [[0, 0], [1, 0], [1, 1], [0, 1]], d: [kind, 0, 0, 0]});
    };
    const {walk: W, curb: C, x0, x1, z0, z1} = STREET;
    for (let x = 0; x < ALLEY.x1; x += 14) flat(x, Math.min(ALLEY.x1, x + 14), -3.2, 3.2, 0, 0);
    for (let z = z0; z < z1; z += 17) {
      const b = Math.min(z1, z + 17);
      flat(x0 + W, x1 - W, z, b, 0, 1);
      flat(x0, x0 + W, z, b, C, 2);
    }
    flat(x1 - W, x1, z0, -2.9, C, 2);
    flat(x1 - W, x1, 2.9, z1, C, 2);
    flat(x1 - W, x1, -2.9, 2.9, 0, 0);
    // 路面字：每个字沿行车方向拉长 1.7 倍，与真实道路标记一致
    const text = (s: string, cx: number, cz: number, em: number, dir: number, stretch = 1.7, pitch = 1.12): void => {
      const chars = [...s];
      chars.forEach((ch, i) => {
        const cell = this.world.atlas.char('hei', ch);
        const hw = (cell.w * em) / 2;
        const hh = (cell.h * em * stretch) / 2;
        const z = cz + dir * (i - (chars.length - 1) / 2) * em * stretch * pitch;
        const y = 0.006;
        // dir=+1：对向车流（向 +Z 行驶）阅读；-1：同向
        const r = -dir;
        quads.push({
          p: [[cx - hw * r, y, z - hh * dir], [cx + hw * r, y, z - hh * dir], [cx + hw * r, y, z + hh * dir], [cx - hw * r, y, z + hh * dir]],
          uv: [[cell.u0, cell.v0], [cell.u1, cell.v0], [cell.u1, cell.v1], [cell.u0, cell.v1]],
          d: [3, em, 0, 0],
        });
      });
    };
    text('慢', -11.6, -26, 2.1, -1);
    text('巴士站', -14.6, -33, 1.7, -1);
    text('慢', -7.2, -33, 2.1, 1);
    text('望左', -4.6, -11.4, 1.2, 1, 1.2);
    text('望右', -13.6, -11.4, 1.2, 1, 1.2);

    for (const q of quads) {
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', f32(q.p.flat(), 3));
      g.setAttribute('uv', f32(q.uv.flat(), 2));
      g.setAttribute('aDat', f32([...q.d, ...q.d, ...q.d, ...q.d], 4));
      // 保证朝上的绕序
      const [a, b, c] = q.p;
      const ny = (b[2] - a[2]) * (c[0] - a[0]) - (b[0] - a[0]) * (c[2] - a[2]);
      g.setIndex(ny > 0 ? [0, 1, 2, 0, 2, 3] : [0, 2, 1, 0, 3, 2]);
      const mesh = new THREE.Mesh(g, this.groundMat);
      mesh.frustumCulled = false;
      mesh.matrixAutoUpdate = false;
      mesh.renderOrder = q.d[0] === 3 ? 1 : 0;
      this.ground.add(mesh);
      const xs = q.p.map((p) => p[0]);
      const zs = q.p.map((p) => p[2]);
      this.groundItems.push({min: [Math.min(...xs), -0.1, Math.min(...zs)], max: [Math.max(...xs), 0.2, Math.max(...zs)], meshes: [mesh], from: -1, to: STREET_END});
    }
  }

  /** 中环地面（kind 5）与维港海面（kind 4），按块提交便于剔除 */
  private buildSea(): void {
    const tile = (x0: number, x1: number, z0: number, z1: number, kind: number): void => {
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', f32([x0, 0, z1, x1, 0, z1, x1, 0, z0, x0, 0, z0], 3));
      g.setAttribute('uv', f32([0, 0, 1, 0, 1, 1, 0, 1], 2));
      g.setAttribute('aDat', f32([kind, 0, 0, 0, kind, 0, 0, 0, kind, 0, 0, 0, kind, 0, 0, 0], 4));
      g.setIndex([0, 1, 2, 0, 2, 3]);
      const mesh = new THREE.Mesh(g, this.waterMat);
      mesh.frustumCulled = false;
      mesh.matrixAutoUpdate = false;
      this.ground.add(mesh);
      this.groundItems.push({min: [x0, -0.1, z0], max: [x1, 0.1, z1], meshes: [mesh], from: METRO_FROM, to: 99});
    };
    for (let x = -1200; x < 1200; x += 300) {
      for (let z = SHORE; z > -2100; z -= 220) tile(x, x + 300, z - 220, z, 4);
      tile(x, x + 300, SHORE, STREET.z0, 5);
      if (Math.abs(x + 150) < 500) {
        tile(x, x + 300, STREET.z0, 40, 5);
      }
    }
  }

  moveTraffic(t: number): void {
    for (const it of this.items) {
      if (it.boat !== undefined) {
        const b = BOATS[it.boat];
        const p = boatAt(b, t);
        const c = Math.cos(b.yaw);
        const s = Math.sin(b.yaw);
        const r = 0.012 * b.bob * Math.sin(t * 1.25 + it.boat * 2);
        const k = b.scale ?? 1;
        for (const mesh of it.meshes) {
          mesh.matrix.set(k * c, k * r * c, k * s, p[0], -k * r, k, 0, p[1], -k * s, -k * r * s, k * c, p[2], 0, 0, 0, 1);
          mesh.matrixWorld.copy(mesh.matrix);
        }
        continue;
      }
      if (it.mover === undefined) continue;
      const m = TRAFFIC[it.mover];
      const z = moverZ(m, t);
      for (const mesh of it.meshes) {
        const s = m.dir > 0 ? -1 : 1;
        // 引擎怠速与路面颠簸
        const y = 0.006 * Math.sin(t * 23 + it.mover * 1.7) + 0.012 * kick(t, 0.1);
        mesh.matrix.set(s, 0, 0, m.x, 0, 1, 0, y, 0, 0, s, z, 0, 0, 0, 1);
        mesh.matrixWorld.copy(mesh.matrix);
      }
    }
  }

  cull(c: Culler, t: number, ground: boolean): void {
    const lo = [0, 0, 0];
    const hi = [0, 0, 0];
    for (const it of this.items) {
      let v = t >= it.from && t <= it.to;
      if (v) {
        if (it.mover !== undefined) {
          const m = TRAFFIC[it.mover];
          const z = moverZ(m, t);
          lo[0] = m.x - m.half[0] - 0.3; hi[0] = m.x + m.half[0] + 0.3;
          lo[1] = 0; hi[1] = m.half[1] * 2 + 0.6;
          lo[2] = z - m.half[2] - 0.6; hi[2] = z + m.half[2] + 0.6;
          v = c.visible(lo, hi);
        } else if (it.boat !== undefined) {
          const p = boatAt(BOATS[it.boat], t);
          // 任意朝向都罩得住的包围盒：水平半径取模型四角最远处
          const S = BOATS[it.boat].scale ?? 1;
          const R = S * Math.hypot(Math.max(-it.min[0], it.max[0]), Math.max(-it.min[2], it.max[2]));
          for (let k = 0; k < 3; k++) { lo[k] = p[k] - R; hi[k] = p[k] + R; }
          lo[1] = -2;
          hi[1] = S * it.max[1] + 1;
          v = c.visible(lo, hi);
        } else v = c.visible(it.min, it.max);
      }
      for (const m of it.meshes) m.visible = v && !(ground && m.userData.mirrorOnly);
    }
    if (ground) {
      for (const it of this.groundItems) {
        const v = t >= it.from && t <= it.to && c.visible(it.min, it.max);
        for (const m of it.meshes) m.visible = v;
      }
    }
  }
}
