import * as THREE from 'three';
import {STREET_SHIFT, WINDOW_VIEW, cafeCamera} from '../film/cafe';
import {CameraState, FROZEN_AT, cameraAt, cityTime} from '../film/path';
import {SignBoard, ambientGain} from '../film/signs';
import {BPM, FPS, KICK_TIMES, SHUTTER, T, clap, downbeat, kick, samplesForFrame} from '../film/timeline';
import {BEAMS, FIRE_FROM, SHELLS, WAVES, buildStars, fireGlow, waveGain, waveIndex} from '../film/show';
import {ARRIVAL, TRAIL, WAVE_ORIGIN, buildEmbers, buildSpray, cometAt, cometState, waveUniform} from '../film/wave';
import {BEAM_FRAG, BEAM_VERT, FIREWORK_FRAG, FIREWORK_VERT} from '../glsl/air';
import {BOKEH_FRAG, CAFE_FRAG} from '../glsl/cafe';
import {COMPOSITE_FRAG, FULLSCREEN_VERT, MIRROR_SKY_FRAG} from '../glsl/composite';
import {EMBER_FRAG, EMBER_VERT} from '../glsl/front';
import {PAINT_FRAG, PAINT_VERT} from '../glsl/paint';
import {ACCUM_FRAG, DOWN_FRAG, FINAL_FRAG, FIT_FRAG, STREAK_FRAG, UP_FRAG} from '../glsl/post';
import {RAIN_FRAG, RAIN_VERT, SPLASH_FRAG, SPLASH_VERT} from '../glsl/rain';
import {BOATS, boatAt} from '../world/central';
import {LightVolume, VOL, volumeUniforms} from '../world/lightVolume';
import {V3, cross, keyed, norm, smooth, sub} from '../world/math';
import {Rng} from '../world/rng';
import {CityScene} from './city';
import {Culler, Pass, Uniforms, dataTex, geometryBytes, halton, target, targetBytes, viewProj} from './gl';
import {makeBlue, makeNoise} from './noise';

export interface FilmOptions {
  width: number;
  height: number;
  /** 常规速度的子帧数 */
  base: number;
  /** 高速/爆点的子帧数 */
  max: number;
  /** 镜面反射缓冲相对输出高度的比例 */
  mirrorScale?: number;
}
export interface FrameStats {
  frame: number;
  samples: number;
  mean: number;
  max: number;
}

/** 渲染时的临时改动；正式出片一项都不用 */
export interface Override {
  samples?: number;
  /** 固定机位、固定时钟：没有运动模糊的定格 */
  view?: CameraState;
  at?: number;
  /** 指定像素内的采样位置（以像素为单位，中心为 0），代替默认的低差异序列 */
  aa?: [number, number];
  /** 子帧编号从几开始，决定这一次用哪一组噪声 */
  first?: number;
}

const DROP_BAND = {rain: 17000, splash: 900};

/** 城市通道用到的一组中间缓冲；主画面与茶餐厅窗外各有一套 */
interface Rig {
  w: number;
  h: number;
  mir: THREE.WebGLRenderTarget;
  g: THREE.WebGLRenderTarget;
  comp: THREE.WebGLRenderTarget;
}
const makeRig = (w: number, h: number, mirrorScale: number): Rig => {
  const mh = h * mirrorScale;
  const g = target(w, h, {depth: true, count: 2, linear: false});
  g.textures[1].type = THREE.FloatType;
  return {w, h, mir: target(mh * (w / h), mh, {depth: true}), g, comp: target(w, h, {count: 2, linear: false})};
};

export class Film {
  readonly r: THREE.WebGLRenderer;
  private w: number;
  private h: number;
  private opt: Required<FilmOptions>;
  private u: Uniforms;
  private city: CityScene;
  private volume: LightVolume;
  private board: SignBoard;
  private volTex: THREE.Data3DTexture[];
  private signTex: THREE.DataTexture;
  private signData: Float32Array;
  private culler = new Culler();
  private cam = new THREE.Camera();
  private rig: Rig;
  /** 茶餐厅一场：窗外街景、明信片画芯、两级散景 */
  private street: Rig | null = null;
  private rtCard: THREE.WebGLRenderTarget | null = null;
  private rtBok: THREE.WebGLRenderTarget[] = [];
  private pCafe: Pass | null = null;
  private pBokeh: Pass | null = null;
  private cardKey = '';
  private over: Override = {};
  private rtAcc: THREE.WebGLRenderTarget;
  private rtOut: THREE.WebGLRenderTarget;
  /** 高于 1080p 时，光晕链条的起点：画面还原到 1080p 的像素格 */
  private fit: THREE.WebGLRenderTarget | null = null;
  private down: THREE.WebGLRenderTarget[] = [];
  private up: THREE.WebGLRenderTarget[] = [];
  private streak: THREE.WebGLRenderTarget[] = [];
  private pSky: Pass;
  private pComp: Pass;
  private pAcc: Pass;
  private pFit: Pass;
  private pDown: Pass;
  private pUp: Pass;
  private pStreak: Pass;
  private pFinal: Pass;
  private rain: THREE.Scene;
  private splash: THREE.Scene;
  private spray: THREE.Scene;
  private embers: THREE.Scene;
  private beams: THREE.Scene;
  private fire: THREE.Scene;
  private vp = new THREE.Matrix4();
  private vpSub = [new THREE.Matrix4(), new THREE.Matrix4()];

  constructor(canvas: HTMLCanvasElement | OffscreenCanvas, opt: FilmOptions) {
    this.opt = {mirrorScale: 0.62, ...opt};
    this.w = opt.width;
    this.h = opt.height;
    const r = new THREE.WebGLRenderer({canvas, antialias: false, alpha: false, depth: false, stencil: false, preserveDrawingBuffer: true, powerPreference: 'high-performance'});
    this.r = r;
    r.setPixelRatio(1);
    r.setSize(this.w, this.h, false);
    r.autoClear = false;
    r.debug.onShaderError = (gl, prog, vs, fs) => {
      const src = (s: WebGLShader): string => {
        const log = gl.getShaderInfoLog(s) ?? '';
        const lines = (gl.getShaderSource(s) ?? '').split('\n');
        const m = /ERROR: \d+:(\d+)/.exec(log);
        const n = m ? Number(m[1]) : 0;
        return m ? `${log}\n${lines.slice(Math.max(0, n - 4), n + 3).map((l, i) => `${Math.max(0, n - 4) + i + 1}: ${l}`).join('\n')}` : '';
      };
      throw new Error(`着色器编译失败\n${gl.getProgramInfoLog(prog) ?? ''}\n${src(vs)}\n${src(fs)}`);
    };
    const gl = r.getContext() as WebGL2RenderingContext;
    for (const e of ['EXT_color_buffer_float', 'EXT_float_blend', 'OES_texture_float_linear']) {
      if (!gl.getExtension(e)) throw new Error(`当前 WebGL 环境缺少 ${e}`);
    }

    const vu = volumeUniforms();
    const v3 = (a: number[]): THREE.Vector3 => new THREE.Vector3(a[0], a[1], a[2]);
    this.u = {
      uNoise: {value: makeNoise()}, uBlue: {value: makeBlue()},
      uTime: {value: 0}, uSub: {value: 0}, uEye: {value: new THREE.Vector3()},
      uVP: {value: new THREE.Matrix4()}, uInvVP: {value: new THREE.Matrix4()}, uVPmir: {value: new THREE.Matrix4()},
      uPix: {value: 0.001}, uRes: {value: new THREE.Vector2(this.w, this.h)}, uPxScale: {value: this.h / 1080},
      uMir: {value: null}, uEyeV: {value: new THREE.Vector3()}, uMirror: {value: 0},
      uVr: {value: null}, uVg: {value: null}, uVb: {value: null}, uVf: {value: null},
      uAMin: {value: v3(vu.aMin)}, uASize: {value: v3(vu.aSize)}, uAN: {value: v3(vu.aN)},
      uSMin: {value: v3(vu.sMin)}, uSSize: {value: v3(vu.sSize)}, uSN: {value: v3(vu.sN)}, uSOx: {value: vu.sOx},
      uVolDim: {value: new THREE.Vector3(VOL.w, VOL.h, VOL.d)},
      uAmb: {value: new THREE.Vector3()}, uLightGain: {value: 1}, uKick: {value: 0}, uBeat: {value: 0},
      uWave: {value: new THREE.Vector4(...WAVE_ORIGIN, -1)}, uArr: {value: ARRIVAL}, uWaveV: {value: 0}, uImpact: {value: -1}, uHit: {value: 0},
      uAtlas: {value: null}, uSignTex: {value: null}, uPr: {value: []},
      uSky: {value: new THREE.Vector4(1, 1, 0, 0)},
      tC: {value: null}, tG: {value: null},
      uDraw: {value: 1}, uBoil: {value: 0}, uInk: {value: -1}, uInkO: {value: v3(cometAt(T.subBoom))},
      uTrail: {value: Array.from({length: TRAIL.n}, () => new THREE.Vector4())}, uComet: {value: new THREE.Vector4()}, uCometV: {value: new THREE.Vector3(-1, 0, 0)},
      uFogA: {value: new THREE.Vector4(0.02, 0.0005, 0.006, 1)}, uFogCol: {value: new THREE.Vector3()}, uFogB: {value: new THREE.Vector4()}, uFogK: {value: 0}, uShell: {value: 0}, uPaper: {value: 1},
      uVP0: {value: this.vpSub[0]}, uVP1: {value: this.vpSub[1]}, uAA: {value: new THREE.Vector2()}, uSubs: {value: 1}, uT: {value: new THREE.Vector3()}, uT0: {value: T.drop},
      uVPa: {value: new THREE.Matrix4()}, uVPb: {value: new THREE.Matrix4()}, uTf: {value: new THREE.Vector3()},
      uPulse: {value: new THREE.Vector4()}, uIgn: {value: new THREE.Vector4(-7, 20, -60, 0)}, uSince: {value: 9}, uKow: {value: new THREE.Vector4()}, uSkyline: {value: new THREE.Vector4(-99, -99, 0, 0)}, uSurge: {value: new THREE.Vector4(14, 50, -200, -1)},
      uWet: {value: 1}, uBoat: {value: [0, 1, 2].map(() => new THREE.Vector4())}, uBoatK: {value: BOATS.slice(0, 3).map((b) => b.scale ?? 1)}, uBeams: {value: 0},
      uShellP: {value: SHELLS.map((x) => new THREE.Vector4(...x.p, x.t))}, uShellC: {value: SHELLS.map((x) => new THREE.Vector4(...x.col, x.r))}, uShellK: {value: SHELLS.map((x) => new THREE.Vector4(...x.core, x.kind + x.rise * 0.5))}, uFire: {value: 0}, uShut: {value: 1},
      uBoxC: {value: new THREE.Vector3()}, uBox: {value: new THREE.Vector3(34, 20, 34)}, uWind: {value: new THREE.Vector3(0.9, -9.2, 0.7)}, uRainGain: {value: 1},
    };

    this.city = new CityScene(this.u);
    this.u.uAtlas.value = this.city.atlas;
    this.volume = new LightVolume(this.city.world);
    this.board = new SignBoard(this.city.world.signs);
    const {r: vr, g: vg, b: vb, f: vf} = this.volume;
    this.volTex = [vr, vg, vb, vf].map((d) => {
      const t = new THREE.Data3DTexture(d as Float32Array<ArrayBuffer>, VOL.w, VOL.h, VOL.d);
      t.format = THREE.RGBAFormat;
      t.type = THREE.FloatType;
      t.minFilter = t.magFilter = THREE.LinearFilter;
      t.wrapS = t.wrapT = t.wrapR = THREE.ClampToEdgeWrapping;
      t.unpackAlignment = 1;
      t.needsUpdate = true;
      return t;
    });
    [this.u.uVr.value, this.u.uVg.value, this.u.uVb.value, this.u.uVf.value] = this.volTex;
    this.signData = new Float32Array(this.city.world.signs.length);
    this.signTex = dataTex(this.signData, this.signData.length, 1, THREE.RedFormat, THREE.FloatType, false);
    this.u.uSignTex.value = this.signTex;

    // 渲染目标
    this.rig = makeRig(this.w, this.h, this.opt.mirrorScale);
    this.rtAcc = target(this.w, this.h, {count: 2, type: THREE.FloatType});
    this.rtOut = target(this.w, this.h, {type: THREE.UnsignedByteType, linear: false});
    // 光晕、拉丝在不高于 1080p 的画幅上算：4K 与 1080p 走同一套层数和半径，光晕的画面占比与强度才完全一致；草稿尺寸则减层
    const k = this.cap;
    let bw = Math.round(this.w * k);
    let bh = Math.round(this.h * k);
    if (k < 1) this.fit = target(bw, bh);
    const levels = Math.max(4, Math.round(Math.log2(bh / 1080)) + 7);
    for (let i = 0; i < levels; i++) {
      bw /= 2;
      bh /= 2;
      this.down.push(target(bw, bh));
      this.up.push(target(bw, bh));
    }
    for (let i = 0; i < 3; i++) this.streak.push(target((this.w * k) / 4, (this.h * k) / 4));

    this.pSky = new Pass(FULLSCREEN_VERT, MIRROR_SKY_FRAG, this.u);
    this.pComp = new Pass(FULLSCREEN_VERT, COMPOSITE_FRAG, this.u);
    this.pAcc = new Pass(FULLSCREEN_VERT, ACCUM_FRAG, {tA: {value: null}, tB: {value: null}, uWeight: {value: 1}}, THREE.CustomBlending);
    this.pFit = new Pass(FULLSCREEN_VERT, FIT_FRAG, {tA: {value: null}, uTexel: {value: new THREE.Vector2()}});
    this.pDown = new Pass(FULLSCREEN_VERT, DOWN_FRAG, {tA: {value: null}, uTexel: {value: new THREE.Vector2()}, uFirst: {value: 0}, uThresh: {value: 1}});
    this.pUp = new Pass(FULLSCREEN_VERT, UP_FRAG, {tA: {value: null}, tB: {value: null}, uTexel: {value: new THREE.Vector2()}, uMix: {value: 1}, uTint: {value: new THREE.Vector3(1, 1, 1)}});
    this.pStreak = new Pass(FULLSCREEN_VERT, STREAK_FRAG, {tA: {value: null}, uTexel: {value: new THREE.Vector2()}, uFirst: {value: 0}});
    this.pFinal = new Pass(FULLSCREEN_VERT, FINAL_FRAG, {
      tHdr: {value: null}, tSk: {value: null}, tBloom: {value: null}, tStreak: {value: null}, uNoise: this.u.uNoise, uBlue: this.u.uBlue,
      uRes: this.u.uRes, uPxScale: this.u.uPxScale, uExposure: {value: 1}, uBloom: {value: 0.1}, uFrame: {value: 0},
      uGrain: {value: 0.03}, uVig: {value: 0.5}, uCa: {value: 0.0035}, uLinearOut: {value: 0}, uFlash: {value: 0}, uContrast: {value: 1}, uStreak: {value: 1}, uHalo: {value: new THREE.Vector4(0, 0, 0, 0.45)},
    });
    this.rain = this.particles(RAIN_VERT, RAIN_FRAG, DROP_BAND.rain, 0xa11ce);
    this.splash = this.particles(SPLASH_VERT, SPLASH_FRAG, DROP_BAND.splash, 0xb0b0);
    const sp = buildSpray();
    this.spray = this.instanced(PAINT_VERT, PAINT_FRAG, sp.count, {aA: [sp.a, 4], aB: [sp.b, 4]});
    const em = buildEmbers();
    this.embers = this.instanced(EMBER_VERT, EMBER_FRAG, em.count, {aA: [em.a, 4], aB: [em.b, 4]});

    const st = buildStars();
    this.fire = this.instanced(FIREWORK_VERT, FIREWORK_FRAG, st.count, {aSeed: [st.seed, 4], aIdx: [st.idx, 2]});
    const bo = new Float32Array(BEAMS.length * 4);
    const bd = new Float32Array(BEAMS.length * 4);
    const bc = new Float32Array(BEAMS.length * 4);
    const ba = new Float32Array(BEAMS.length * 4);
    BEAMS.forEach((b, i) => {
      bo.set([...b.o, b.len], i * 4);
      bd.set([b.yaw, b.pitch, b.sweep, (i * 0.618) % 1], i * 4);
      bc.set([...b.col, b.group], i * 4);
      ba.set([b.core, b.spread, b.gain, b.foot], i * 4);
    });
    // 光束沿长度细分，透视与衰减都逐段计算
    const strip: number[] = [];
    const idx: number[] = [];
    const S = 18;
    for (let i = 0; i <= S; i++) strip.push(i / S, -1, 0, i / S, 1, 0);
    for (let i = 0; i < S; i++) idx.push(i * 2, i * 2 + 2, i * 2 + 1, i * 2 + 1, i * 2 + 2, i * 2 + 3);
    this.beams = this.instanced(BEAM_VERT, BEAM_FRAG, BEAMS.length, {aO: [bo, 4], aD: [bd, 4], aC: [bc, 4], aW: [ba, 4]}, strip, idx);
  }

  /** 高于 1080p 时，只看大形的缓冲（光晕、窗外散景）按这个比例缩回 1080p 的尺寸 */
  private get cap(): number {
    return Math.min(1, 1080 / this.h);
  }

  private instanced(
    vert: string, frag: string, n: number, attrs: Record<string, [Float32Array, number]>,
    pos: number[] = [0, -1, 0, 1, -1, 0, 1, 1, 0, 0, 1, 0], idx: number[] = [0, 1, 2, 0, 2, 3],
  ): THREE.Scene {
    const g = new THREE.InstancedBufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(pos), 3));
    g.setIndex(idx);
    for (const [k, [d, size]] of Object.entries(attrs)) g.setAttribute(k, new THREE.InstancedBufferAttribute(d, size));
    g.instanceCount = n;
    const m = new THREE.Mesh(g, new THREE.RawShaderMaterial({
      glslVersion: THREE.GLSL3, vertexShader: vert, fragmentShader: frag, uniforms: this.u, depthTest: false, depthWrite: false, side: THREE.DoubleSide,
      blending: THREE.CustomBlending, blendEquation: THREE.AddEquation, blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor, blendSrcAlpha: THREE.OneFactor, blendDstAlpha: THREE.OneFactor,
    }));
    m.frustumCulled = false;
    const sc = new THREE.Scene();
    sc.add(m);
    return sc;
  }
  /** 空中光效：镜像通道用硬件深度，主画面在着色器里与几何缓冲比较 */
  private air(t: number, mirrored: boolean): void {
    for (const sc of [this.beams, this.fire]) {
      if (sc === this.fire && t < FIRE_FROM) continue;
      if (sc === this.beams && this.u.uBeams.value < 0.01) continue;
      ((sc.children[0] as THREE.Mesh).material as THREE.Material).depthTest = mirrored;
      this.r.render(sc, this.cam);
    }
  }

  private particles(vert: string, frag: string, n: number, seed: number): THREE.Scene {
    const rng = new Rng(seed);
    const d = new Float32Array(n * 4);
    for (let i = 0; i < d.length; i++) d[i] = rng.f();
    return this.instanced(vert, frag, n, {aSeed: [d, 4]});
  }

  private clear(rt: THREE.WebGLRenderTarget, c: number[][], depth = false): void {
    const gl = this.r.getContext() as WebGL2RenderingContext;
    this.r.setRenderTarget(rt);
    c.forEach((v, i) => gl.clearBufferfv(gl.COLOR, i, v));
    if (depth) {
      this.r.state.buffers.depth.setMask(true);
      gl.clearBufferfv(gl.DEPTH, 0, [1]);
    }
  }

  /** 每帧一次：招牌亮度、光场、曝光等慢变量 */
  private prepare(t: number, frame: number, window = false): void {
    const lv = this.board.update(t, frame);
    this.signData.set(lv);
    this.signTex.needsUpdate = true;
    this.volume.update(lv, ambientGain(t));
    for (const x of this.volTex) x.needsUpdate = true;
    const u = this.u;
    u.uKick.value = kick(t);
    u.uBeat.value = Math.max(0, (t - T.drop) / ((T.finale - T.drop) / 16));
    u.uAmb.value.set(0.020, 0.024, 0.036).multiplyScalar(t < T.drop ? 1.6 : 1);
    // 火边扫过之后把巷子两侧的墙面抬起来一点：铁闸、水渍、墙漆要看得见，暗部仍然是暗部
    u.uLightGain.value = window ? 1 : keyed([[T.clap1 + 0.1, 1], [T.clap1 + 0.45, 1.5], [T.clap3, 1.5], [T.street, 1.15], [T.clap7, 1]], t);
    u.uDraw.value = 0.30 + 0.75 * smooth(0, 1.0, t);
    u.uBoil.value = Math.floor(t * 9);
    u.uInk.value = t >= T.subBoom && t < T.drop + 0.3 ? 46 * (1 - Math.exp(-(t - T.subBoom) / 0.42)) : -1;
    u.uShell.value = t < T.drop ? 0 : keyed([[T.drop, 1.6], [T.drop + 0.35, 1.0], [T.clap1 - 0.02, 0.8], [T.clap1, 2.6], [T.clap1 + 0.5, 1.0]], t);
    // 落地前几帧整条巷子屏息变暗，只剩那滴颜料；重拍一到再炸开
    u.uPaper.value = keyed([[T.subBoom + 0.2, 1], [T.drop - 0.012, 0.66], [T.drop, 1], [T.drop + 0.16, 0.66], [T.clap1, 0.46], [T.clap1 + 0.4, 0.32]], t);
    const street = window ? 1 : 1 - smooth(T.clap7, T.central + 0.2, t);
    u.uFogA.value.set(keyed([[T.drop, 0.007], [T.clap1, 0.011], [T.clap3, 0.015], [T.street, 0.021], [T.clap7, 0.017]], t) * street * (window ? 0.6 : 1), keyed([[T.clap7, 0.0006], [T.clap9, 0.00115], [T.clap11, 0.0010], [T.harbour, 0.0005], [T.clap13, 0.0006], [T.clap13 + 0.4, 0.0009], [T.finale, 0.00075]], t), 0.0065, window ? 0.10 : 0.26);
    // 霾的颜色：街区里带一点霓虹的暖紫，出了海堤就是夜空的靛蓝
    const sea = smooth(T.kick10, T.harbour + 0.2, t);
    u.uFogCol.value.set(0.050 - 0.028 * sea, 0.032 - 0.006 * sea, 0.052 + 0.002 * sea).multiplyScalar(1 + 0.5 * downbeat(t, 0.4));
    const fire = fireGlow(t);
    const lowFog = 1.0 + 0.45 * downbeat(t, 0.45) + 0.25 * kick(t, 0.2) + 0.25 * fire;
    u.uFogB.value.set(0.17 * lowFog, 0.082 * lowFog, 0.105 * lowFog, window || t < T.clap7 ? 0 : 20);
    u.uFogK.value = keyed([[T.clap7, 0.0034], [T.kick10, 0.0030], [T.clap11, 0.0020], [T.harbour, 0.0006], [T.clap13, 0.0011], [T.finale, 0.00065]], t);
    u.uSky.value.set(1 + 0.25 * fire, 1, 0.7 * downbeat(t, 0.4) + 0.25 * kick(t, 0.2) + 0.55 * fire, t);
    // 颜料落地后整条巷子像刚上过一层清漆：倒影先冲到最亮，进大街前回到常态
    u.uWet.value = window ? 1 : keyed([[T.drop, 2.6], [T.clap1, 2.0], [T.clap1 + 0.05, 2.5], [T.kick2, 1.8], [T.street, 1.35], [T.clap7, 1.2]], t);
    const last = KICK_TIMES.filter((x) => x <= t).pop();
    u.uSince.value = last === undefined ? 9 : t - last;
    u.uPulse.value.set(kick(t, 0.22), clap(t, 0.16), downbeat(t, 0.4), Math.max(0, (t - T.drop) * (BPM / 60)));
    // 第 4 小节第一拍：九龙通电 + 探照灯齐射，机头转回港岛后收掉
    const kx = t - T.harbour;
    const kow = kx < 0 ? 0 : 1 - smooth(T.clap13 + 0.4, T.clap13 + 0.75, t);
    u.uKow.value.set(kx < 0 ? 0 : 780 * (1 - Math.exp(-kx / 0.010)) + 2600 * kx, kow * (1 + 0.9 * downbeat(t, 0.25)), kow * smooth(0, 0.020, kx), 0);
    // 天际线光波：最近两个八分音各自的起步时刻，走到哪一栋由着色器按子帧时刻算
    const wi = waveIndex(t);
    u.uSkyline.value.set(wi < 0 ? -99 : WAVES[wi], wi < 1 ? -99 : WAVES[wi - 1], Math.max(wi, 0), waveGain(wi));
    // 双塔一击：从镜头穿过的夹缝向四面推开，一秒内熄尽
    const sg = t - T.kick10;
    u.uSurge.value.w = sg < 0 || sg > 1.1 ? -1 : sg;
    u.uBeams.value = smooth(T.kick10, T.kick10 + 0.05, t) * keyed([[T.kick10, 0.55], [T.clap13, 0.75], [T.finale, 1.0]], t);
  }

  /** 城市的一个子帧：镜像 → 几何缓冲 → 合成 → 雨与空中光效，结果留在 rig.comp */
  private citySub(
    rig: Rig, view: (t: number) => CameraState, ts: number, dt: number, clock: (t: number) => number, i: number, frame: number,
    [ax, ay]: [number, number] = [halton(i + 1, 2) - 0.5, halton(i + 1, 3) - 0.5],
  ): void {
    const {u, r} = this;
    const t = clock(ts);
    const c = view(t);
    const aspect = rig.w / rig.h;
    const jx = (ax * 2) / rig.w;
    const jy = (ay * 2) / rig.h;
    u.uRes.value.set(rig.w, rig.h);
    u.uPxScale.value = rig.h / 1080;
    u.uAA.value.set(ax, ay);
    u.uSubs.value = Math.round(SHUTTER / FPS / dt);
    const near = keyed([[T.clap7, 0.06], [T.central, 0.25], [T.harbour, 0.4]], t);
    const far = 5200;
    const tan = Math.tan(c.fov / 2);

    u.uTime.value = t;
    u.uFire.value = t >= FIRE_FROM ? 1 : 0;
    // 焰火的火丝是自己发光的细线，快门若是一刀切，甩镜头时会拖成一条条硬边纸带；像转盘快门那样渐开渐合，拖影两头自然淡出
    // 取的是这个时间片里的平均值，所以不论拆成几个子帧，总曝光都正好是 1
    const x = ((ts - frame / FPS) * FPS) / SHUTTER;
    const half = (dt * FPS) / SHUTTER / 2;
    u.uShut.value = Math.abs(x) < 0.5 ? 1.5 * (1 - 4 * (x * x + (half * half) / 3)) : 1;
    u.uSub.value = i + (frame % 32) * 47;
    // 波前一帧能冲出半米：让它在一次曝光里只走四分之一的路，火边才咬得住，镜头自身的运动模糊不受影响
    const tf = clock(frame / FPS);
    u.uWave.value.w = waveUniform(tf + (t - tf) * 0.25);
    u.uWaveV.value = t > T.drop && u.uWave.value.w > 0 && u.uWave.value.w < 400 ? waveUniform(tf + (clock(ts + dt / 2) - tf) * 0.25) - waveUniform(Math.max(T.drop + 1e-4, tf + (clock(ts - dt / 2) - tf) * 0.25)) : 0;
    u.uImpact.value = t >= T.drop && t < T.drop + 1.6 ? t - T.drop : -1;
    u.uHit.value = t >= T.drop && t < T.drop + 0.5 ? Math.exp(-(t - T.drop) / 0.075) : 0;
    const comet = cometState(t);
    u.uComet.value.set(comet?.glow ?? 0, comet?.r ?? 0, comet?.punch ?? 0, comet?.near ?? 0);
    if (comet) {
      comet.pts.forEach((p, k) => u.uTrail.value[k].set(...p, comet.run[k]));
      u.uCometV.value.set(...comet.dir);
    }
    this.city.moveTraffic(t);
    BOATS.slice(0, 3).forEach((b, k) => {
      const p = boatAt(b, t);
      const s = Math.hypot(b.vel[0], b.vel[2]) || 1;
      u.uBoat.value[k].set(p[0], p[2], b.vel[0] / s, b.vel[2] / s);
    });
    // 中环通电：重拍瞬间先点亮近处一圈楼，再加速扫向海边
    const ig = t - T.central;
    u.uIgn.value.w = ig < 0 ? 0 : t > T.clap9 + 0.1 ? 2000 : 85 * (1 - Math.exp(-ig / 0.035)) + 330 * ig + 420 * ig * ig;

    // —— 1. 平面镜像 ——
    {
      const M = 1.18; // 镜像视野略放大，磨砂反射取样不会撞到边界
      const mc = {
        pos: [c.pos[0], -c.pos[1], c.pos[2]],
        right: [c.right[0], -c.right[1], c.right[2]],
        up: [c.up[0], -c.up[1], c.up[2]],
        fwd: [c.fwd[0], -c.fwd[1], c.fwd[2]],
        fov: 2 * Math.atan(tan * M),
      };
      // 真实世界坐标 (x,y,z) 由镜像相机观察：等价于把世界沿 y=0 翻转；x 再翻一次以保持三角形绕序
      // 与主画面同步做子像素抖动，倒影里的细灯管才会跟着子帧一起抗锯齿
      viewProj(this.vp, {...mc, right: mc.right.map((v) => -v)}, aspect, near, far, (ax * 2) / rig.mir.width, (ay * 2) / rig.mir.height);
      u.uVPmir.value.copy(this.vp);
      u.uVPmir.value.elements.forEach((_: number, k: number, e: number[]) => { if (k % 4 === 0) e[k] = -e[k]; });
      u.uVP.value.copy(this.vp);
      u.uInvVP.value.copy(this.vp).invert();
      u.uEye.value.set(mc.pos[0], mc.pos[1], mc.pos[2]);
      u.uPix.value = (2 * tan * M) / rig.mir.height;
      u.uMirror.value = 1;
      this.culler.set(this.vp);
      this.city.cull(this.culler, t, false);
      this.clear(rig.mir, [[0, 0, 0, 1e4]], true);
      this.pSky.render(r, rig.mir);
      r.render(this.city.solid, this.cam);
      this.air(t, true);
    }

    // —— 2. 几何缓冲：颜色+素描灰调 / 法线+距离 ——
    viewProj(this.vp, c, aspect, near, far, jx, jy);
    u.uVP.value.copy(this.vp);
    u.uInvVP.value.copy(this.vp).invert();
    u.uEye.value.set(...c.pos);
    u.uPix.value = (2 * tan) / rig.h;
    u.uMirror.value = 0;
    u.uMir.value = rig.mir.texture;
    this.culler.set(this.vp);
    this.city.cull(this.culler, t, true);
    this.clear(rig.g, [[0, 0, 0, 0.9], [0, 0, 1e4, 0]], true);
    const t0 = clock(ts - dt / 2);
    const t1 = clock(ts + dt / 2);
    const [c0, c1] = [view(t0), view(t1)];
    // 倒影随视点走，和地面的移动速度不同：让磨砂样本也铺满这个时间片（见 ground.ts 的 REFLECT）
    u.uEyeV.value.set(c1.pos[0] - c0.pos[0], c1.pos[1] - c0.pos[1], c1.pos[2] - c0.pos[2]);
    r.render(this.city.solid, this.cam);
    r.render(this.city.ground, this.cam);

    // —— 3. 合成 ——
    viewProj(this.vpSub[0], c0, aspect, near, far, jx, jy);
    viewProj(this.vpSub[1], c1, aspect, near, far, jx, jy);
    u.uT.value.set(t0, t1, t);
    u.tC.value = rig.g.textures[0];
    u.tG.value = rig.g.textures[1];
    this.pComp.render(r, rig.comp);
    r.render(this.city.glow, this.cam);

    // —— 4. 雨丝与飞溅 ——
    if (t < T.drop + 1.6) {
      // 素描段的雨丝按整次曝光画一笔（见 rain.ts）
      const f0 = clock((frame - SHUTTER / 2) / FPS);
      const f1 = clock((frame + SHUTTER / 2) / FPS);
      viewProj(u.uVPa.value, view(f0), aspect, near, far, jx, jy);
      viewProj(u.uVPb.value, view(f1), aspect, near, far, jx, jy);
      u.uTf.value.set(f0, f1, clock(frame / FPS));
    }
    u.uBoxC.value.set(c.pos[0] + c.fwd[0] * 11, c.pos[1] + c.fwd[1] * 8, c.pos[2] + c.fwd[2] * 11);
    // 巷子里把雨滴都收进巷宽之内，笔触才够密（单滴亮度按密度折算）；出了巷口换大箱体
    const narrow = t < T.street - 0.25;
    u.uBox.value.set(narrow ? 30 : 34, narrow ? 14 : 20, narrow ? 8 : 34);
    // 时钟放慢直到定格：雨丝越走越短，同样的光挤在越来越少的像素里，最后每滴雨都会剩成一颗悬空的白点。
    // 亮度跟着流速一起收，照片里干干净净。（缩放比对会把时钟按在某一刻，那时照常画）
    const rate = this.over.at === undefined ? (t1 - t0) / dt : 1;
    u.uRainGain.value = (narrow ? 4.2 : 11) * rate * smooth(0.05, 0.6, rate);
    r.setRenderTarget(rig.comp);
    r.render(this.rain, this.cam);
    if (t >= T.drop && t < T.drop + 1.6) r.render(this.splash, this.cam);
    if (t > T.paint - 0.2 && t < T.drop + 0.6) r.render(this.spray, this.cam);
    if (t >= T.drop && t < T.clap1 + 1.6) r.render(this.embers, this.cam);
    this.air(t, false);
  }

  /** 把一个子帧按 1/n 累加进 32 位浮点缓冲 */
  private accumulate(src: THREE.WebGLRenderTarget, n: number): void {
    this.pAcc.mat.uniforms.tA.value = src.textures[0];
    this.pAcc.mat.uniforms.tB.value = src.textures[1];
    this.pAcc.mat.uniforms.uWeight.value = 1 / n;
    this.pAcc.render(this.r, this.rtAcc);
  }

  private post(t: number, frame: number, out: THREE.WebGLRenderTarget, mode: 'film' | 'card' | 'cafe' = 'film'): void {
    const {r} = this;
    // 尺寸类参数和子帧通道共用；茶餐厅刚渲过半尺寸的窗外街景，不复位的话胶片颗粒会从第 397 帧起变细
    this.u.uRes.value.set(this.w, this.h);
    this.u.uPxScale.value = this.h / 1080;
    const d = this.pDown.mat.uniforms;
    let src: THREE.Texture = this.rtAcc.textures[0];
    let sw = this.w;
    let sh = this.h;
    if (this.fit) {
      sw = this.fit.width;
      sh = this.fit.height;
      this.pFit.mat.uniforms.tA.value = src;
      this.pFit.mat.uniforms.uTexel.value.set(0.25 / sw, 0.25 / sh);
      this.pFit.render(r, this.fit);
      src = this.fit.texture;
    }
    this.down.forEach((rt, i) => {
      d.tA.value = src;
      d.uTexel.value.set(1 / sw, 1 / sh);
      d.uFirst.value = i === 0 ? 1 : 0;
      d.uThresh.value = 1.1;
      this.pDown.render(r, rt);
      src = rt.texture;
      sw = rt.width;
      sh = rt.height;
    });
    const q = this.pUp.mat.uniforms;
    let acc = this.down[this.down.length - 1];
    for (let i = this.down.length - 2; i >= 0; i--) {
      q.tA.value = acc.texture;
      q.tB.value = this.down[i].texture;
      q.uTexel.value.set(1 / acc.width, 1 / acc.height);
      q.uMix.value = 1.02;
      this.pUp.render(r, this.up[i]);
      acc = this.up[i];
    }
    const s = this.pStreak.mat.uniforms;
    let ss: THREE.Texture = this.down[1].texture;
    for (let i = 0; i < 3; i++) {
      s.tA.value = ss;
      s.uTexel.value.set((1.4 * 4 ** i) / this.streak[i].width, 0);
      s.uFirst.value = i === 0 ? 1 : 0;
      this.pStreak.render(r, this.streak[i]);
      ss = this.streak[i].texture;
    }
    const f = this.pFinal.mat.uniforms;
    f.tHdr.value = this.rtAcc.textures[0];
    f.tSk.value = this.rtAcc.textures[1];
    f.tBloom.value = acc.texture;
    f.tStreak.value = ss;
    f.uFrame.value = frame;
    f.uExposure.value = keyed([[T.drop, 1.0], [T.clap1, 1.0], [T.street, 1.02], [T.central, 1.1], [T.harbour, 1.15]], t);
    f.uFlash.value = 0.18 * downbeat(t, 0.12) + 0.14 * kick(t, 0.09) + 0.09 * clap(t, 0.07);
    // 第二波涌出那一记拍掌：整条巷子跟着亮一下
    if (t >= T.clap1) f.uFlash.value += 0.30 * Math.exp(-(t - T.clap1) / 0.07);
    // 炸开的头几帧靠圈内外的反差取胜，不靠过曝
    f.uExposure.value *= keyed([[T.drop - 0.01, 1], [T.drop, 0.80], [T.clap1, 0.84], [T.clap3, 0.92], [T.street, 1]], t);
    f.uBloom.value = mode === 'cafe' ? 0.045 : keyed([[T.clap13, 0.052], [T.finale, 0.027]], t);
    f.uLinearOut.value = mode === 'card' ? 1 : 0;
    // 横向拉丝只留给开阔夜景里的强点光；素描段会在纸面上划出一条脏带
    f.uStreak.value = keyed([[T.drop, 0.12], [T.drop + 0.3, 0.6], [T.street, 1], [T.harbour, 0.7], [T.finale - 0.1, 0.35]], t);
    f.uContrast.value = mode === 'cafe' ? 1 : keyed([[T.clap7, 1], [T.central, 1.08], [T.harbour, 1.1], [T.finale, 1.2]], t);
    f.uVig.value = mode === 'cafe' ? 0.42 : 0.5;
    const wi = waveIndex(t);
    const halo = mode === 'cafe' || wi < 0 ? 0 : 0.050 * waveGain(wi) * Math.exp(-(t - WAVES[wi]) / 0.085);
    f.uHalo.value.set(...(wi % 2 ? [0.44 * halo, 0.74 * halo, halo] : [halo, 0.72 * halo, 0.42 * halo]) as [number, number, number], 0.45);
    if (mode === 'cafe') {
      f.uExposure.value = 1;
      f.uFlash.value = 0;
    }
    this.pFinal.render(r, out);
  }

  /** 渲染一帧到 rtOut；返回真正使用的子帧数 */
  render(frame: number, override: Override = {}): number {
    const t = frame / FPS;
    const n = override.samples ?? samplesForFrame(frame, this.opt.base, this.opt.max);
    this.over = override;
    if (t >= T.release - 1e-6 && !override.view) this.renderCafe(frame, n);
    else this.renderCity(frame, n, this.rtOut, 'film');
    return n;
  }

  private renderCity(frame: number, n: number, out: THREE.WebGLRenderTarget, mode: 'film' | 'card'): void {
    const t = frame / FPS;
    const {at, view: fixed, first = 0, aa} = this.over;
    const clock = at !== undefined ? () => at : cityTime;
    const view = fixed ? () => fixed : cameraAt;
    this.prepare(clock(t), frame);
    this.clear(this.rtAcc, [[0, 0, 0, 0], [0, 0, 0, 0]]);
    const span = SHUTTER / FPS;
    for (let i = 0; i < n; i++) {
      this.citySub(this.rig, view, t + span * ((i + 0.5) / n - 0.5), span / n, clock, first + i, frame, aa);
      this.accumulate(this.rig.comp, n);
    }
    this.post(clock(t), frame, out, mode);
  }

  /** 尾声：画芯（城市最后一帧）→ 窗外虚化的霓虹街 → 茶餐厅光线步进 */
  private renderCafe(frame: number, n: number): void {
    const {r, w, h} = this;
    if (!this.pCafe) this.buildCafe();
    const [pCafe, pBokeh, street, rtCard] = [this.pCafe, this.pBokeh, this.street, this.rtCard] as [Pass, Pass, Rig, THREE.WebGLRenderTarget];
    const t = frame / FPS;
    const span = SHUTTER / FPS;

    // 时钟停住之后画芯只算一次。统一用同一个帧号做随机种子，从哪一帧开始渲都得到同一张照片
    const still = Math.ceil(FROZEN_AT * FPS) + 1;
    const src = Math.min(frame, still);
    const key = `${src}/${src < still ? n : ''}/${this.over.first ?? ''}`;
    if (this.cardKey !== key) {
      this.renderCity(src, n, rtCard, 'card');
      this.cardKey = key;
    }

    // 窗外：同一座城市、同一套着色器，二楼机位
    const ts = t - STREET_SHIFT;
    const {pos, look, fov} = WINDOW_VIEW;
    const fwd = norm(sub(look, pos));
    const right = norm(cross(fwd, [0, 1, 0] as V3));
    const view: CameraState = {pos, fwd, right, up: cross(right, fwd), fov, roll: 0, speed: 0};
    this.prepare(ts, frame, true);
    this.citySub(street, () => view, ts, span, (x) => x, 0, frame);
    const d = this.pDown.mat.uniforms;
    d.tA.value = street.comp.textures[0];
    d.uTexel.value.set(1 / street.w, 1 / street.h);
    d.uFirst.value = 0;
    this.pDown.render(r, this.rtBok[0]);
    const bk = pBokeh.mat.uniforms;
    const blur = (from: THREE.WebGLRenderTarget, to: THREE.WebGLRenderTarget, rad: number, boost: number): void => {
      bk.tA.value = from.texture;
      bk.uRad.value.set((rad * h) / w, rad);
      bk.uBoost.value = boost;
      pBokeh.render(r, to);
    };
    blur(this.rtBok[0], this.rtBok[1], 0.026, 2.2);
    blur(this.rtBok[1], this.rtBok[2], 0.085, 0);

    const c = pCafe.mat.uniforms;
    c.uOutTan.value = Math.tan(fov / 2);
    this.clear(this.rtAcc, [[0, 0, 0, 0], [0, 0, 0, 0]]);
    for (let i = 0; i < n; i++) {
      const x = t + span * ((i + 0.5) / n - 0.5);
      const k = cafeCamera(x);
      c.uTime.value = x;
      const j = (this.over.first ?? 0) + i;
      c.uSub.value = j + (frame % 32) * 47;
      c.uCP.value.set(...k.pos);
      c.uCR.value.set(...k.right);
      c.uCU.value.set(...k.up);
      c.uCF.value.set(...k.fwd);
      c.uCL.value.set(k.tan, w / h, k.focus, k.lens);
      const [ax, ay] = this.over.aa ?? [halton(j + 1, 2) - 0.5, halton(j + 1, 3) - 0.5];
      c.uJit.value.set(ax * k.jitter, ay * k.jitter);
      c.uLit.value = k.lit;
      // 城市通道这时已经画完，借它的合成缓冲来放子帧
      pCafe.render(r, this.rig.comp);
      this.accumulate(this.rig.comp, n);
    }
    this.post(t, frame, this.rtOut, 'cafe');
  }

  private buildCafe(): void {
    const {w, h} = this;
    // 窗外的街景只用来虚化：源画面不必超过 1080p 出片时的尺寸，散景圆斑里的取样点才一样密
    const k = this.cap;
    this.street = makeRig((w * k) / 2, (h * k) / 2, 0.62);
    this.rtCard = target(w, h);
    this.rtCard.texture.generateMipmaps = true;
    this.rtCard.texture.minFilter = THREE.LinearMipmapLinearFilter;
    this.rtBok = [target((w * k) / 4, (h * k) / 4), target(w / 4, h / 4), target(w / 8, h / 8)];
    const v3 = (): THREE.IUniform => ({value: new THREE.Vector3()});
    const cells = this.city.cafeCells;
    this.pBokeh = new Pass(FULLSCREEN_VERT, BOKEH_FRAG, {tA: {value: null}, uRad: {value: new THREE.Vector2()}, uBoost: {value: 0}});
    this.pCafe = new Pass(FULLSCREEN_VERT, CAFE_FRAG, {
      uNoise: this.u.uNoise, uBlue: this.u.uBlue, uTime: {value: 0}, uSub: {value: 0}, uEye: v3(),
      uAtlas: this.u.uAtlas, tCard: {value: this.rtCard.texture}, tBokA: {value: this.rtBok[1].texture}, tBokB: {value: this.rtBok[2].texture},
      uCP: v3(), uCR: v3(), uCU: v3(), uCF: v3(), uCL: {value: new THREE.Vector4()}, uJit: {value: new THREE.Vector2()},
      uRes: {value: new THREE.Vector2(w, h)}, uLit: {value: 0}, uOutTan: {value: 1},
      uGl: {value: cells.map((c) => new THREE.Vector4(c.u0, c.v0, c.u1, c.v1))}, uGw: {value: cells.map((c) => new THREE.Vector2(c.w, c.h))},
    });
  }

  private raw = new Uint8Array(0);
  private flipped = new Uint8ClampedArray(0);
  /**
   * 同步读回像素（readPixels 会强制等待全部绘制命令完成），转成自上而下的 RGBA。
   * 两块缓冲反复使用：4K 一帧要 66 MB，每帧新分配的话，几十帧之后内存全看垃圾回收的脸色。返回的数组到下一次 read() 之前有效
   */
  read(): {pixels: Uint8ClampedArray; stats: Omit<FrameStats, 'frame' | 'samples'>} {
    const {w, h} = this;
    if (this.raw.length !== w * h * 4) {
      this.raw = new Uint8Array(w * h * 4);
      this.flipped = new Uint8ClampedArray(w * h * 4);
    }
    const {raw: buf, flipped: out} = this;
    this.r.readRenderTargetPixels(this.rtOut, 0, 0, w, h, buf);
    // 显存不够时 WebGL 不会抛异常，只留一个错误码；读回缓冲里还是上一帧的内容，不查就会悄悄多出一张重复帧
    const gl = this.r.getContext();
    for (let e = gl.getError(); e !== gl.NO_ERROR; e = gl.getError()) {
      if (e === gl.OUT_OF_MEMORY || e === gl.CONTEXT_LOST_WEBGL) throw new Error(`${e === gl.OUT_OF_MEMORY ? '显存不足' : '显卡上下文丢失（多半是显存不足）'}，画面缓冲共需 ${Math.round(this.gpuBytes / 2 ** 20)} MB`);
    }
    const row = w * 4;
    let sum = 0;
    let max = 0;
    for (let y = 0; y < h; y++) out.set(buf.subarray((h - 1 - y) * row, (h - y) * row), y * row);
    for (let i = 0; i < out.length; i += 4 * 37) {
      const l = (out[i] * 0.2126 + out[i + 1] * 0.7152 + out[i + 2] * 0.0722) / 255;
      sum += l;
      if (l > max) max = l;
    }
    return {pixels: out, stats: {mean: sum / Math.ceil(out.length / (4 * 37)), max}};
  }

  /** 当前占用的显存（字节）：全部渲染目标、贴图、几何，加上画布自己的前后两块缓冲；不含浏览器本身的开销 */
  get gpuBytes(): number {
    const rigs = [this.rig, this.street].flatMap((x) => (x ? [x.mir, x.g, x.comp] : []));
    const rts = [...rigs, this.rtAcc, this.rtOut, this.fit, this.rtCard, ...this.rtBok, ...this.down, ...this.up, ...this.streak].filter((x) => x !== null);
    const tex = [this.city.atlas, this.signTex, this.u.uNoise.value, this.u.uBlue.value, ...this.volTex] as THREE.DataTexture[];
    const scenes = [this.city.solid, this.city.ground, this.rain, this.splash, this.spray, this.embers, this.beams, this.fire];
    return rts.reduce((s, x) => s + targetBytes(x), 0)
      + tex.reduce((s, x) => s + ((x.image.data as ArrayBufferView | null)?.byteLength ?? 0), 0)
      + scenes.reduce((s, x) => s + geometryBytes(x), 0) + this.w * this.h * 8;
  }

  get worldInfo(): string {
    const w = this.city.world;
    return `chunks ${w.chunks.size} signs ${w.signs.length} lights ${w.lights.length}`;
  }
}
