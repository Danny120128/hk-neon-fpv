#!/usr/bin/env node
/**
 * 4K 缩放自检：npm run check:scale
 *
 *  1. 源码：着色器里凡是拿"一个像素"当下限的尺寸（线宽、粒子半径、灯点半径）都必须乘 uPxScale（输出高度 / 1080）
 *  2. 画面：同几帧各渲一遍 1080p 和真 4K，把 4K 按 2×2 平均缩回来逐项比——
 *     整体亮度、细线与粒子的浓度、高光面积、逐块色差。镜头停住不动，两边的采样点一一对应（见 ScaleCheck.tsx）
 *  3. 占用：4K 下一个浏览器实际申请了多少图形缓冲
 *
 * 环境变量：SAMPLES=4（每个采样点的子帧数，默认 CPU 1、GPU 10） FRAMES=24,386（只查这几帧） KEEP=out/scale（把两种分辨率的图留下来看）
 */
import {spawnSync} from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import {renderFrames} from '@remotion/renderer';
import {ROOT, ffmpeg, samples} from './lib/env.mjs';
import {composition, makeBundle, pickBackend} from './lib/remotion.mjs';

let bad = 0;
const report = (ok, text) => {
  console.log(`  ${ok ? '✔' : '✘'} ${text}`);
  if (!ok) bad++;
};

// ───────── 1. 源码 ─────────
/**
 * 像素量的来历：uPix 是 1 米外一个输出像素的大小，由它推出来的变量都是"一个输出像素"。
 * 出现在 max(尺寸, 像素量) 里就是在给粗细兜底，必须带上 uPxScale；用来做抗锯齿、判断细节层级的不算。
 */
const lint = () => {
  const dir = path.join(ROOT, 'src', 'glsl');
  const miss = [];
  let seen = 0;
  for (const f of fs.readdirSync(dir)) {
    const lines = fs.readFileSync(path.join(dir, f), 'utf8').split('\n');
    lines.forEach((l, i) => {
      const code = l.replace(/\/\/.*$/, '');
      const at = `src/glsl/${f}:${i + 1}`;
      // 像素坐标系里画的线和点：float w = max(r, 常数)
      const pixel = /float w = max\(r(?:ad)?, ([^;]+)\);/.exec(code);
      // 世界坐标里给灯点、灯线兜底：max(半径, 像素量 * 系数)
      const world = /max\((?:[\w.]+|[\w.]+ \* [\d.]+), ([^;]*?\b(?:uPix|px|max\(fp\.x, fp\.y\)) ?\*[^;]*?)\)[;,]/.exec(code);
      const m = pixel ?? world;
      if (!m) return;
      seen++;
      if (!/uPxScale/.test(m[1]) && !/px1|px \* 0\.75/.test(m[1])) miss.push(`${at}  ${m[0]}`);
    });
  }
  report(!miss.length, `源码：${seen} 处最小线宽 / 点径都按 输出高度 ÷ 1080 缩放${miss.length ? `，漏了 ${miss.length} 处\n      ${miss.join('\n      ')}` : ''}`);
};

// ───────── 2. 画面 ─────────
const W = 1920;
const H = 1080;
/** PNG → 1080p 灰度与 RGB 浮点；4K 在解码时按面积平均缩回 1080p */
const decode = (png) => {
  const r = spawnSync(ffmpeg(), ['-v', 'error', '-f', 'png_pipe', '-i', '-', '-vf', `scale=${W}:${H}:flags=area+accurate_rnd,format=rgb24`, '-f', 'rawvideo', '-'], {input: png, maxBuffer: 1 << 28});
  if (r.status) throw new Error(String(r.stderr));
  const luma = new Float32Array(W * H);
  for (let i = 0; i < luma.length; i++) luma[i] = (0.2126 * r.stdout[i * 3] + 0.7152 * r.stdout[i * 3 + 1] + 0.0722 * r.stdout[i * 3 + 2]) / 255;
  return {rgb: r.stdout, luma};
};
/** 可分离均值模糊，半径 R */
const blur = (a, R) => {
  let src = a;
  for (const [n, m, step, line] of [[H, W, 1, W], [W, H, W, 1]]) {
    const out = new Float32Array(src.length);
    for (let j = 0; j < n; j++) {
      const o = j * line;
      const at = (i) => src[o + Math.min(m - 1, Math.max(0, i)) * step];
      let s = 0;
      for (let i = -R; i <= R; i++) s += at(i);
      for (let i = 0; i < m; i++) {
        out[o + i * step] = s / (2 * R + 1);
        s += at(i + R + 1) - at(i - R);
      }
    }
    src = out;
  }
  return src;
};
const dot = (a, b) => {
  let s = 0;
  for (let i = 0; i < a.length; i++) s += a[i] * b[i];
  return s;
};
/** 线条、粒子、窗格这一级的细节：先压掉单像素噪点，再减去周围 7×7 的平均 */
const detail = (l) => {
  const s = blur(l, 1);
  const m = blur(s, 3);
  return s.map((v, i) => v - m[i]);
};
const share = (l, t) => l.reduce((s, v) => s + (v > t), 0) / l.length;
const compare = (a, b) => {
  const da = detail(a.luma);
  const db = detail(b.luma);
  const [aa, bb, ab] = [dot(da, da), dot(db, db), dot(da, db)];
  // 逐块（24×24）色差：大块颜色、光晕半径有没有跑
  const B = 24;
  const bw = W / B;
  const bh = H / B;
  const cells = new Float64Array(bw * bh * 3);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) for (let c = 0; c < 3; c++) cells[(Math.floor(y / B) * bw + Math.floor(x / B)) * 3 + c] += b.rgb[(y * W + x) * 3 + c] - a.rgb[(y * W + x) * 3 + c];
  const block = cells.reduce((s, v) => s + Math.abs(v), 0) / (B * B) / cells.length;
  const mean = (l) => l.reduce((s, v) => s + v, 0) / l.length;
  return {light: mean(b.luma) / mean(a.luma), contrast: Math.sqrt(bb / aa), match: ab / Math.sqrt(aa * bb), hot: (share(b.luma, 0.7) + 1e-4) / (share(a.luma, 0.7) + 1e-4), block};
};

const keep = process.env.KEEP && path.resolve(process.env.KEEP);
if (keep) fs.mkdirSync(keep, {recursive: true});
const render = async (serveUrl, be, frames, width, height, split, n) => {
  const inputProps = {width, height, split, samples: n};
  const comp = await composition(serveUrl, be.options, inputProps, 'ScaleCheck');
  const out = new Map();
  let gpu = 0;
  await renderFrames({
    serveUrl, composition: comp, inputProps, ...be.options, outputDir: null, imageFormat: 'png', muted: true, concurrency: 1, frames,
    onStart: () => undefined, onFrameUpdate: () => undefined,
    onBrowserLog: (l) => { gpu = Math.max(gpu, Number(/\[scale\].* gpu=(\d+)/.exec(l.text)?.[1] ?? 0)); },
    onFrameBuffer: (buf, i) => {
      if (keep) fs.writeFileSync(path.join(keep, `f${String(i).padStart(3, '0')}-${height}p.png`), buf);
      out.set(i, {png: buf.length, ...decode(buf)});
    },
  });
  return {out, gpu};
};

const NAMES = {24: '素描线稿、雨丝', 78: '火边、火星、霓虹管', 250: '车灯、窗格', 386: '焰火、光柱、光晕', 440: '散景、水珠、热气'};
const main = async () => {
  console.log('\n4K 缩放自检');
  lint();
  const frames = (process.env.FRAMES ?? '24,78,250,386,440').split(',').map(Number);
  const serveUrl = await makeBundle();
  const be = await pickBackend(serveUrl);
  const n = samples(be.gpu ? 10 : 1, 0).base;
  const t0 = Date.now();
  const [hd, uhd] = await Promise.all([render(serveUrl, be, frames, W, H, 2, n), render(serveUrl, be, frames, W * 2, H * 2, 1, n)]);
  console.log(`• 1080p（四个采样点 ×${n}）与 4K（×${n}）各 ${frames.length} 帧，用时 ${((Date.now() - t0) / 1000).toFixed(0)} 秒。下面都是 4K 缩回 1080p 之后与 1080p 的比值`);
  let png = 0;
  for (const f of frames) {
    const r = compare(hd.out.get(f), uhd.out.get(f));
    png += uhd.out.get(f).png / frames.length;
    const ok = Math.abs(r.light - 1) < 0.02 && Math.abs(r.contrast - 1) < 0.12 && r.match > 0.87 && Math.abs(r.hot - 1) < 0.15 && r.block < 1.6;
    report(ok, `第 ${f} 帧 ${NAMES[f] ?? ''}：亮度 ${r.light.toFixed(3)}，线条与粒子的浓度 ${r.contrast.toFixed(2)}（吻合度 ${r.match.toFixed(2)}），高光面积 ${r.hot.toFixed(2)}，块色差 ${r.block.toFixed(2)}/255`);
  }
  console.log(`• 图形缓冲：1080p ${hd.gpu} MB，4K ${uhd.gpu} MB（每个浏览器）；4K 单帧 PNG 平均 ${(png / 1e6).toFixed(1)} MB，450 帧约 ${((png * 450) / 1e9).toFixed(1)} GB`);
  console.log(bad ? `✘ ${bad} 项未通过` : '✔ 4K 与 1080p 观感一致');
  process.exit(bad ? 2 : 0);
};
main().catch((e) => {
  console.error(`✘ ${e.stack ?? e}`);
  process.exit(1);
});
