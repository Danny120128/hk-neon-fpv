import fs from 'node:fs';
import path from 'node:path';
import {bundle} from '@remotion/bundler';
import {renderStill, selectComposition} from '@remotion/renderer';
import {ROOT, localBrowser, nvidia} from './env.mjs';

const TIMEOUT = 30 * 60 * 1000; // 单帧上限：CPU 上 4K 40 次子采样也够用

const alive = (pid) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return e.code === 'EPERM';
  }
};

/** 每个进程用自己的打包目录，审图和草稿可以同时跑；顺手清掉中途被杀的进程留下的 */
export const makeBundle = async () => {
  const cache = path.join(ROOT, '.cache');
  fs.mkdirSync(cache, {recursive: true});
  for (const d of fs.readdirSync(cache)) {
    const pid = Number(/^bundle-(\d+)$/.exec(d)?.[1]);
    if (pid && (pid === process.pid || !alive(pid))) fs.rmSync(path.join(cache, d), {recursive: true, force: true});
  }
  const outDir = path.join(cache, `bundle-${process.pid}`);
  process.on('exit', () => fs.rmSync(outDir, {recursive: true, force: true}));
  const t = Date.now();
  const serveUrl = await bundle({entryPoint: path.join(ROOT, 'src', 'index.ts'), outDir, publicDir: path.join(ROOT, 'public'), onProgress: () => undefined});
  console.log(`• 打包完成 ${((Date.now() - t) / 1000).toFixed(1)}s`);
  return serveUrl;
};

const backend = (gl) => {
  // 软件渲染用无头外壳；硬件渲染必须用完整的 Chrome for Testing，无头外壳不带 GPU 进程所需的显示后端
  const soft = gl === 'swangle' || gl === 'swiftshader';
  return {
    // 一帧要连画 40 个子帧，GPU 看门狗会把这种长任务当成卡死，把 GPU 进程杀掉
    chromiumOptions: {gl, flags: soft ? {'enable-unsafe-swiftshader': true} : {'disable-gpu-watchdog': true}},
    chromeMode: soft ? 'headless-shell' : 'chrome-for-testing',
    browserExecutable: soft ? localBrowser() : (process.env.BROWSER_EXECUTABLE ?? null),
    timeoutInMilliseconds: TIMEOUT,
    logLevel: process.env.VERBOSE ? 'verbose' : 'error',
  };
};

export const probe = async (serveUrl, gl) => {
  const opts = backend(gl);
  let info = null;
  const composition = await selectComposition({serveUrl, id: 'Probe', ...opts});
  await renderStill({
    serveUrl, composition, output: null, ...opts,
    onBrowserLog: (l) => {
      const m = /\[probe\] (\{.*\})/.exec(l.text);
      if (m) info = JSON.parse(m[1]);
    },
  });
  return info ?? {renderer: 'unknown', missing: []};
};
const isSoft = (name) => /swiftshader|llvmpipe|softpipe|software|none|unknown/i.test(name);

/**
 * 选出可用的 WebGL 后端。GL=... 可强制指定；有 NVIDIA 时依次实测 angle-egl → vulkan → angle，
 * 以浏览器自己报告的 UNMASKED_RENDERER 为准；没有显卡就用 SwiftShader 软件渲染。
 */
export const pickBackend = async (serveUrl, {requireGpu = false} = {}) => {
  const card = nvidia();
  const forced = process.env.GL;
  const order = forced ? [forced] : card ? ['angle-egl', 'vulkan', 'angle'] : process.platform === 'darwin' ? ['angle'] : ['swangle'];
  const tried = [];
  for (const gl of order) {
    try {
      const p = await probe(serveUrl, gl);
      tried.push(`${gl}: ${p.renderer}`);
      if (p.missing.length) continue;
      if (isSoft(p.renderer) && (requireGpu || order.length > 1)) continue;
      console.log(`• WebGL 后端 ${gl} → ${p.renderer}${card ? `（${card}）` : ''}`);
      return {gl, renderer: p.renderer, gpu: !isSoft(p.renderer), options: backend(gl)};
    } catch (e) {
      tried.push(`${gl}: ${String(e.message ?? e).split('\n')[0].slice(0, 160)}`);
    }
  }
  if (requireGpu) throw new Error(`没有拿到硬件 WebGL。\n  ${tried.join('\n  ')}\n确认容器带有 NVIDIA 图形库（见 render_runpod.sh），或设 ALLOW_CPU=1 明确允许软件渲染。`);
  if (order.length > 1) {
    console.warn(`! 硬件后端都不可用，退回软件渲染\n  ${tried.join('\n  ')}`);
    return {gl: 'swangle', renderer: 'SwiftShader', gpu: false, options: backend('swangle')};
  }
  throw new Error(`WebGL 不可用：\n  ${tried.join('\n  ')}`);
};

export const composition = async (serveUrl, options, inputProps, id = 'HkNeonFpv') => selectComposition({serveUrl, id, inputProps, ...options});
