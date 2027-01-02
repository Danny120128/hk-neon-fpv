import * as THREE from 'three';

export type Uniforms = Record<string, THREE.IUniform>;

/** 全屏三角形通道 */
export class Pass {
  readonly mat: THREE.RawShaderMaterial;
  private scene = new THREE.Scene();
  private static cam = new THREE.Camera();
  constructor(vert: string, frag: string, uniforms: Uniforms, blending: THREE.Blending = THREE.NoBlending) {
    this.mat = new THREE.RawShaderMaterial({
      glslVersion: THREE.GLSL3,
      vertexShader: vert,
      fragmentShader: frag,
      uniforms,
      depthTest: false,
      depthWrite: false,
      blending,
      ...(blending === THREE.CustomBlending
        ? {blendEquation: THREE.AddEquation, blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor, blendSrcAlpha: THREE.OneFactor, blendDstAlpha: THREE.OneFactor}
        : {}),
    });
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array([-1, -1, 0, 3, -1, 0, -1, 3, 0]), 3));
    const m = new THREE.Mesh(g, this.mat);
    m.frustumCulled = false;
    this.scene.add(m);
  }
  render(r: THREE.WebGLRenderer, target: THREE.WebGLRenderTarget | null): void {
    r.setRenderTarget(target);
    r.render(this.scene, Pass.cam);
  }
}

export const target = (
  w: number, h: number,
  o: {type?: THREE.TextureDataType; count?: number; depth?: boolean; linear?: boolean; format?: THREE.PixelFormat} = {},
): THREE.WebGLRenderTarget => {
  const f = o.linear === false ? THREE.NearestFilter : THREE.LinearFilter;
  const rt = new THREE.WebGLRenderTarget(Math.max(1, Math.round(w)), Math.max(1, Math.round(h)), {
    count: o.count ?? 1,
    type: o.type ?? THREE.HalfFloatType,
    format: o.format ?? THREE.RGBAFormat,
    minFilter: f,
    magFilter: f,
    wrapS: THREE.ClampToEdgeWrapping,
    wrapT: THREE.ClampToEdgeWrapping,
    depthBuffer: o.depth ?? false,
    stencilBuffer: false,
    generateMipmaps: false,
  });
  return rt;
};

export const dataTex = (
  data: Float32Array | Uint8Array, w: number, h: number,
  format: THREE.PixelFormat, type: THREE.TextureDataType, linear: boolean,
): THREE.DataTexture => {
  const t = new THREE.DataTexture(data as Float32Array<ArrayBuffer>, w, h, format, type);
  t.minFilter = t.magFilter = linear ? THREE.LinearFilter : THREE.NearestFilter;
  t.wrapS = t.wrapT = THREE.ClampToEdgeWrapping;
  t.unpackAlignment = 1;
  t.generateMipmaps = false;
  t.needsUpdate = true;
  return t;
};

/** 列主序 4×4：由相机基向量直接拼观察投影矩阵 */
export const viewProj = (
  out: THREE.Matrix4,
  c: {pos: number[]; right: number[]; up: number[]; fwd: number[]; fov: number},
  aspect: number, near: number, far: number, jx: number, jy: number,
): THREE.Matrix4 => {
  const f = 1 / Math.tan(c.fov / 2);
  const {right: r, up: u, fwd: d, pos: p} = c;
  const tx = -(r[0] * p[0] + r[1] * p[1] + r[2] * p[2]);
  const ty = -(u[0] * p[0] + u[1] * p[1] + u[2] * p[2]);
  const tz = -(d[0] * p[0] + d[1] * p[1] + d[2] * p[2]);
  const A = (far + near) / (far - near);
  const B = (-2 * far * near) / (far - near);
  // clip = P * V；clip.w = 视线方向距离
  const X = [(f / aspect) * r[0] + jx * d[0], (f / aspect) * r[1] + jx * d[1], (f / aspect) * r[2] + jx * d[2], (f / aspect) * tx + jx * tz];
  const Y = [f * u[0] + jy * d[0], f * u[1] + jy * d[1], f * u[2] + jy * d[2], f * ty + jy * tz];
  const Z = [A * d[0], A * d[1], A * d[2], A * tz + B];
  const W = [d[0], d[1], d[2], tz];
  return out.set(X[0], X[1], X[2], X[3], Y[0], Y[1], Y[2], Y[3], Z[0], Z[1], Z[2], Z[3], W[0], W[1], W[2], W[3]);
};

/** Halton 低差异序列，用于子像素抖动（累积后等效超采样抗锯齿） */
export const halton = (i: number, b: number): number => {
  let f = 1;
  let r = 0;
  let k = i;
  while (k > 0) {
    f /= b;
    r += f * (k % b);
    k = Math.floor(k / b);
  }
  return r;
};

/** 从观察投影矩阵抽取视锥平面，做包围盒剔除 */
export class Culler {
  private p: number[][] = [];
  set(m: THREE.Matrix4): void {
    const e = m.elements;
    const row = (i: number): number[] => [e[i], e[i + 4], e[i + 8], e[i + 12]];
    const [x, y, z, w] = [row(0), row(1), row(2), row(3)];
    const s = (a: number[], b: number[], k: number): number[] => a.map((v, i) => v + k * b[i]);
    this.p = [s(w, x, 1), s(w, x, -1), s(w, y, 1), s(w, y, -1), s(w, z, 1), s(w, z, -1)];
  }
  visible(min: ArrayLike<number>, max: ArrayLike<number>): boolean {
    for (const q of this.p) {
      const d = q[0] * (q[0] > 0 ? max[0] : min[0]) + q[1] * (q[1] > 0 ? max[1] : min[1]) + q[2] * (q[2] > 0 ? max[2] : min[2]) + q[3];
      if (d < 0) return false;
    }
    return true;
  }
}

/** 一个渲染目标占多少显存：各颜色附件 + 24/32 位深度 + 多级渐远（多三分之一） */
export const targetBytes = (rt: THREE.WebGLRenderTarget): number => {
  const per = (t: THREE.Texture): number => (t.type === THREE.FloatType ? 16 : t.type === THREE.HalfFloatType ? 8 : 4) * (t.generateMipmaps ? 4 / 3 : 1);
  return rt.width * rt.height * (rt.textures.reduce((s, t) => s + per(t), 0) + (rt.depthBuffer ? 4 : 0));
};
export const geometryBytes = (sc: THREE.Object3D): number => {
  const seen = new Set<THREE.BufferGeometry>();
  let sum = 0;
  sc.traverse((o) => {
    const g = (o as THREE.Mesh).geometry;
    if (!g || seen.has(g)) return;
    seen.add(g);
    for (const a of [g.index, ...Object.values(g.attributes)]) if (a) sum += (a as THREE.BufferAttribute).array.byteLength;
  });
  return sum;
};
