#!/usr/bin/env node
/**
 * 出片入口。
 *   node scripts/render.mjs preview   5 张 1080p 定格 → previews/
 *   node scripts/render.mjs draft     480×270 @15fps 动态草稿 → out/draft.mp4
 *   node scripts/render.mjs final     20–40 次子采样成片 → out/hk-neon-fpv-<分辨率>.mp4，附自检
 *   node scripts/render.mjs probe     只报告 WebGL 跑在什么硬件上
 *
 * 环境变量：RES=4k  SAMPLES=20,40  FRAMES=68,200-230  CONCURRENCY=2  GL=vulkan  ALLOW_CPU=1  CRF=10
 */
import {spawnSync} from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {renderFrames, renderMedia} from '@remotion/renderer';
import {ROOT, ffmpeg, human, rel, resolution, samples} from './lib/env.mjs';
import {composition, makeBundle, pickBackend} from './lib/remotion.mjs';
import {verify} from './verify.mjs';

const mode = process.argv[2] ?? 'preview';
const FPS = 30;
const TOTAL = 450;

const frameList = (def) => {
  const v = process.env.FRAMES;
  if (!v) return def;
  return v.split(',').flatMap((s) => {
    const [a, b = a] = s.split('-').map(Number);
    if (!(a >= 0 && b < TOTAL && b >= a)) throw new Error(`FRAMES=${v} 不合法（0–${TOTAL - 1}）`);
    return Array.from({length: b - a + 1}, (_, i) => a + i);
  });
};
const writeAtomic = (file, buf) => {
  fs.writeFileSync(`${file}.part`, buf);
  fs.renameSync(`${file}.part`, file);
};
/** 帧 → 子采样数，来自页面里 Film.render() 的真实返回值 */
const sampleLog = () => {
  const map = new Map();
  return {map, onBrowserLog: (l) => {
    const m = /\[film\] (\d+) samples=(\d+)/.exec(l.text);
    if (m) map.set(Number(m[1]), Number(m[2]));
  }};
};
const run = (cmd, args) => {
  const r = spawnSync(cmd, args, {stdio: ['ignore', 'inherit', 'inherit']});
  if (r.error) throw r.error;
  if (r.status) throw new Error(`${cmd} 退出码 ${r.status}`);
};

const preview = async () => {
  const {width, height} = resolution('1080p');
  const {base, max} = samples(20, 40);
  const shots = JSON.parse(fs.readFileSync(path.join(ROOT, 'src', 'data', 'previews.json'), 'utf8'));
  const picked = process.env.FRAMES ? frameList([]).map((frame) => shots.find((s) => s.frame === frame) ?? {frame, file: `frame-${String(frame).padStart(3, '0')}.png`, title: ''}) : shots;
  const dir = path.join(ROOT, 'previews');
  fs.mkdirSync(dir, {recursive: true});
  const serveUrl = await makeBundle();
  const be = await pickBackend(serveUrl);
  const inputProps = {width, height, fps: FPS, base, max, requireGpu: false};
  const comp = await composition(serveUrl, be.options, inputProps);
  const log = sampleLog();
  const t0 = Date.now();
  let last = t0;
  await renderFrames({
    serveUrl, composition: comp, inputProps, ...be.options, outputDir: null, imageFormat: 'png', muted: true, concurrency: 1,
    frames: picked.map((s) => s.frame).sort((a, b) => a - b),
    onStart: () => undefined, onFrameUpdate: () => undefined, onBrowserLog: log.onBrowserLog,
    onFrameBuffer: (buf, frame) => {
      const s = picked.find((x) => x.frame === frame);
      writeAtomic(path.join(dir, s.file), buf);
      const now = Date.now();
      console.log(`  ✔ previews/${s.file}  第 ${frame} 帧 ${s.title}  ${width}×${height}  子采样 ${log.map.get(frame) ?? '?'}  ${((now - last) / 1000).toFixed(1)}s`);
      last = now;
    },
  });
  console.log(`✔ ${picked.length} 张定格，用时 ${human((Date.now() - t0) / 1000)}`);
};

const draft = async () => {
  const {width, height} = resolution('480x270');
  const {base, max} = samples(2, 3);
  const fps = Number(process.env.DRAFT_FPS || 15);
  const out = path.join(ROOT, 'out', 'draft.mp4');
  fs.mkdirSync(path.dirname(out), {recursive: true});
  const serveUrl = await makeBundle();
  const be = await pickBackend(serveUrl);
  const inputProps = {width, height, fps, base, max, requireGpu: false};
  const comp = await composition(serveUrl, be.options, inputProps);
  const t0 = Date.now();
  let shown = -1;
  await renderMedia({
    serveUrl, composition: comp, inputProps, ...be.options, codec: 'h264', crf: 20, imageFormat: 'jpeg', jpegQuality: 92,
    concurrency: Number(process.env.CONCURRENCY || 1), outputLocation: out, overwrite: true, audioCodec: 'aac',
    onProgress: ({renderedFrames}) => {
      const p = Math.floor((renderedFrames / comp.durationInFrames) * 10);
      if (p > shown) { shown = p; console.log(`  ${renderedFrames}/${comp.durationInFrames} 帧  ${human((Date.now() - t0) / 1000)}`); }
    },
  });
  console.log(`✔ ${rel(out)}  ${width}×${height} @${fps}fps  用时 ${human((Date.now() - t0) / 1000)}`);
};

/** 源码指纹：代码、依赖版本或参数一变，旧帧就作废；软件与硬件渲染的帧也不混用 */
const fingerprint = (o) => {
  const h = crypto.createHash('sha1').update(JSON.stringify(o));
  const walk = (d) => {
    for (const e of fs.readdirSync(d, {withFileTypes: true}).sort((a, b) => (a.name < b.name ? -1 : 1))) {
      const p = path.join(d, e.name);
      if (e.isDirectory()) walk(p);
      else h.update(e.name).update(fs.readFileSync(p));
    }
  };
  walk(path.join(ROOT, 'src'));
  h.update(fs.readFileSync(path.join(ROOT, 'package-lock.json')));
  return h.digest('hex');
};

const final = async () => {
  const {width, height, label} = resolution('1080p');
  const {base, max} = samples(20, 40);
  const frames = frameList(Array.from({length: TOTAL}, (_, i) => i));
  const whole = frames.length === TOTAL;
  const dir = path.join(ROOT, 'out', `frames-${label}`);
  const file = (i) => path.join(dir, `f${String(i).padStart(4, '0')}.png`);
  const serveUrl = await makeBundle();
  const allowCpu = process.env.ALLOW_CPU === '1';
  const be = await pickBackend(serveUrl, {requireGpu: !allowCpu});
  const inputProps = {width, height, fps: FPS, base, max, requireGpu: !allowCpu};
  const comp = await composition(serveUrl, be.options, inputProps);

  // 断点续渲：参数与源码指纹一致时，已经落盘的帧直接沿用
  const print = fingerprint({width, height, base, max, gpu: be.gpu});
  const mf = path.join(dir, 'manifest.json');
  const old = fs.existsSync(mf) ? JSON.parse(fs.readFileSync(mf, 'utf8')) : null;
  if (old?.print !== print) {
    fs.rmSync(dir, {recursive: true, force: true});
    fs.mkdirSync(dir, {recursive: true});
    fs.writeFileSync(mf, JSON.stringify({print, width, height, base, max}, null, 2));
  }
  const todo = frames.filter((i) => !fs.existsSync(file(i)));
  if (todo.length < frames.length) console.log(`• 续渲：已有 ${frames.length - todo.length} 帧，剩 ${todo.length} 帧`);

  const concurrency = Number(process.env.CONCURRENCY || (be.gpu ? 2 : 1));
  // 分段换新浏览器：长时间渲染时 ANGLE 会慢慢吃内存
  const CHUNK = Number(process.env.CHUNK || 75);
  const log = sampleLog();
  const t0 = Date.now();
  let done = 0;
  for (let c = 0; c < todo.length; c += CHUNK) {
    const part = todo.slice(c, c + CHUNK);
    for (let attempt = 1; ; attempt++) {
      const left = part.filter((i) => !fs.existsSync(file(i)));
      if (!left.length) break;
      try {
        await renderFrames({
          serveUrl, composition: comp, inputProps, ...be.options, outputDir: null, imageFormat: 'png', muted: true, concurrency, frames: left,
          onStart: () => undefined, onFrameUpdate: () => undefined, onBrowserLog: log.onBrowserLog,
          onFrameBuffer: (buf, i) => {
            writeAtomic(file(i), buf);
            done++;
            if (done % 10 === 0 || done === todo.length) {
              const s = (Date.now() - t0) / 1000;
              console.log(`  ${done}/${todo.length} 帧  平均 ${(s / done).toFixed(2)}s/帧  预计还需 ${human((s / done) * (todo.length - done))}`);
            }
          },
        });
      } catch (e) {
        if (attempt >= 3) throw e;
        console.warn(`! 第 ${left[0]}–${left[left.length - 1]} 帧这一段中断（${String(e.message ?? e).split('\n')[0]}），换新浏览器重试 ${attempt}/2`);
      }
    }
  }
  const used = [...log.map.values()];
  if (used.length) console.log(`• 子采样范围 ${Math.min(...used)}–${Math.max(...used)}`);
  if (!whole) {
    console.log(`✔ 只渲了指定的 ${frames.length} 帧：${rel(dir)}（要合成成片请去掉 FRAMES 再跑一次）`);
    return;
  }

  const out = path.join(ROOT, 'out', `hk-neon-fpv-${label}.mp4`);
  const uhd = height >= 2160;
  run(ffmpeg(), [
    '-y', '-hide_banner', '-loglevel', 'warning', '-stats',
    '-framerate', String(FPS), '-start_number', '0', '-i', path.join(dir, 'f%04d.png'),
    '-i', path.join(ROOT, 'public', 'bgm.mp3'),
    '-map', '0:v:0', '-map', '1:a:0',
    '-vf', 'scale=in_range=full:out_range=tv:out_color_matrix=bt709:flags=lanczos+accurate_rnd+full_chroma_int,format=yuv420p',
    '-c:v', 'libx264', '-preset', 'slow', '-profile:v', 'high', '-crf', String(process.env.CRF || 11),
    '-maxrate', uhd ? '320M' : '130M', '-bufsize', uhd ? '400M' : '200M', '-g', '30', '-bf', '2', '-x264-params', 'aq-mode=3:deblock=-1,-1',
    '-color_primaries', 'bt709', '-color_trc', 'bt709', '-colorspace', 'bt709', '-color_range', 'tv',
    '-af', 'afade=t=out:st=14.55:d=0.45', '-c:a', 'aac', '-b:a', '320k',
    '-t', '15', '-movflags', '+faststart', out,
  ]);
  console.log(`✔ ${rel(out)}  ${(fs.statSync(out).size / 1e6).toFixed(1)} MB  渲染用时 ${human((Date.now() - t0) / 1000)}`);
  const ok = await verify(out, {width, height, fps: FPS, frames: TOTAL});
  if (!ok) process.exitCode = 2;
};

const jobs = {preview, draft, final, probe: async () => { await pickBackend(await makeBundle(), {requireGpu: process.env.REQUIRE_GPU === '1'}); }};
if (!jobs[mode]) {
  console.error(`未知模式 ${mode}：可用 ${Object.keys(jobs).join(' / ')}`);
  process.exit(1);
}
jobs[mode]().then(() => process.exit(process.exitCode ?? 0), (e) => {
  console.error(`✘ ${e.stack ?? e}`);
  process.exit(1);
});
