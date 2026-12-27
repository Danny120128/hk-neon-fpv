#!/usr/bin/env node
/**
 * 出片入口。
 *   node scripts/render.mjs preview   7 张 1080p 定格 → previews/
 *   node scripts/render.mjs draft     480×270 @15fps 动态草稿 → out/draft.mp4
 *   node scripts/render.mjs final     20–40 次子采样成片 → out/hk-neon-fpv-<分辨率>.mp4，附自检
 *   node scripts/render.mjs probe     只报告 WebGL 跑在什么硬件上
 *
 * 环境变量：RES=4k  SAMPLES=20,40  FRAMES=68,200-230  CONCURRENCY=2  GL=vulkan  ALLOW_CPU=1  CRF=10
 */
import {spawnSync} from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {renderFrames} from '@remotion/renderer';
import {ROOT, ffmpeg, human, memoryFree, rel, resolution, samples, vramFree} from './lib/env.mjs';
import {composition, makeBundle, pickBackend} from './lib/remotion.mjs';
import {verify} from './verify.mjs';

const mode = process.argv[2] ?? 'preview';
const FPS = 30;
const SECONDS = 15;
const TOTAL = FPS * SECONDS;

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
const run = (cmd, args) => {
  const r = spawnSync(cmd, args, {stdio: ['ignore', 'inherit', 'inherit']});
  if (r.error) throw r.error;
  if (r.status) throw new Error(`${cmd} 退出码 ${r.status}`);
};

/**
 * 一个浏览器要占多少（MB）。图形缓冲按像素涨：npm run check:scale 实测 1080p 370、4K 1000，
 * 显存再留一倍给驱动和页面合成；内存是像素读回、PNG 编码和传输的几份拷贝。
 */
const need = (width, height) => {
  const mp = (width * height) / 1e6;
  return {vram: 2 * (160 + 102 * mp), ram: 700 + 130 * mp};
};
/** 并行的浏览器数：显卡默认 2，显存或内存不够就减到 1；软件渲染按核数。CONCURRENCY 可以强行指定 */
const workerCount = (gpu, {width, height}) => {
  const want = Number(process.env.CONCURRENCY || 0);
  if (want >= 1) return Math.floor(want);
  const {vram, ram} = need(width, height);
  // 软件渲染没有显存，图形缓冲也放在内存里
  const each = gpu ? ram : ram + vram / 2;
  const [mem, card] = [memoryFree(), gpu ? vramFree() : null];
  const gb = (mb) => `${(mb / 1024).toFixed(1)} GB`;
  console.log(`• ${width}×${height} 每个浏览器约需 ${gpu ? `显存 ${gb(vram)}、` : ''}内存 ${gb(each)}；现在空闲 ${card ? `显存 ${gb(card)}、` : ''}内存 ${gb(mem)}`);
  if (mem < each || (card && card < vram)) console.warn('! 余量不足一个浏览器的估算用量，可能会中途崩掉；先关掉占用显存、内存的其他程序更稳妥');
  const most = gpu ? Math.min(2, Math.floor((card ?? Infinity) / vram)) : os.availableParallelism() - 1;
  return Math.max(1, Math.min(most, Math.floor(mem / each)));
};

/**
 * 把帧分段交给几个独立的浏览器同时渲染。一个浏览器的 WebGL 命令只走一条线程，
 * 在里面多开页面不会更快；每段换一个新浏览器，也免得长时间渲染时 ANGLE 慢慢吃内存。
 * 画面只由帧号决定，所以怎么分段、谁先谁后都不影响结果。
 *
 * 中途崩掉多半是显存或内存不够，原样重试只会再崩一次：先撤掉一路，没渲完的帧退回队列，由剩下的几路接着干；
 * 只剩一路时才原地重试，连续三次都不成再报错。已经交出来的帧都算数。
 */
const renderPool = async ({serveUrl, comp, inputProps, be, frames, chunk, save}) => {
  const queue = [];
  for (let i = 0; i < frames.length; i += chunk) queue.push({part: frames.slice(i, i + chunk), tries: 1});
  const used = new Map();
  let gpuMb = 0;
  let alive = Math.min(workerCount(be.gpu, inputProps), queue.length);
  if (alive) console.log(`• ${alive} 个浏览器并行，每段 ${chunk} 帧`);
  const lane = async () => {
    for (let job = queue.shift(); job; job = queue.shift()) {
      const saved = new Set();
      try {
        await renderFrames({
          serveUrl, composition: comp, inputProps, ...be.options, outputDir: null, imageFormat: 'png', muted: true, concurrency: 1, frames: job.part,
          onStart: () => undefined, onFrameUpdate: () => undefined,
          // 子采样数、显存占用都取页面里的真实值
          onBrowserLog: (l) => {
            const m = /\[film\] (\d+) samples=(\d+).* gpu=(\d+)/.exec(l.text);
            if (!m) return;
            used.set(Number(m[1]), Number(m[2]));
            gpuMb = Math.max(gpuMb, Number(m[3]));
          },
          onFrameBuffer: (buf, i) => {
            save(buf, i, used);
            saved.add(i);
          },
        });
      } catch (e) {
        const left = job.part.filter((i) => !saved.has(i));
        if (!left.length) continue;
        const drop = alive > 1;
        if (!drop && job.tries >= 3) throw e;
        queue.unshift({part: left, tries: drop ? job.tries : job.tries + 1});
        console.warn(`! 第 ${left[0]}–${left[left.length - 1]} 帧这一段中断（${String(e.message ?? e).split('\n')[0]}），${drop ? `减到 ${alive - 1} 个浏览器继续` : `换新浏览器重试 ${job.tries}/2`}`);
        if (drop) break;
      }
    }
    alive--;
  };
  await Promise.all(Array.from({length: alive}, lane));
  if (gpuMb) console.log(`• 图形缓冲：每个浏览器 ${gpuMb} MB`);
  return used;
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

/** 渲染 PNG 序列。断点续渲：指纹一致时，已经落盘的帧直接沿用 */
const sequence = async ({serveUrl, be, width, height, fps, base, max, label, frames, requireGpu}) => {
  const dir = path.join(ROOT, 'out', `frames-${label}`);
  const file = (i) => path.join(dir, `f${String(i).padStart(4, '0')}.png`);
  const print = fingerprint({width, height, fps, base, max, gpu: be.gpu});
  const mf = path.join(dir, 'manifest.json');
  const old = fs.existsSync(mf) ? JSON.parse(fs.readFileSync(mf, 'utf8')) : null;
  if (old?.print !== print) {
    fs.rmSync(dir, {recursive: true, force: true});
    fs.mkdirSync(dir, {recursive: true});
    fs.writeFileSync(mf, JSON.stringify({print, width, height, fps, base, max}, null, 2));
  }
  const todo = frames.filter((i) => !fs.existsSync(file(i)));
  if (todo.length < frames.length) console.log(`• 续渲：已有 ${frames.length - todo.length} 帧，剩 ${todo.length} 帧`);

  const inputProps = {width, height, fps, base, max, requireGpu};
  const comp = await composition(serveUrl, be.options, inputProps);
  const t0 = Date.now();
  let done = 0;
  const step = Math.max(1, Math.round(todo.length / 20));
  const used = await renderPool({
    serveUrl, comp, inputProps, be, frames: todo, chunk: Number(process.env.CHUNK || 45),
    save: (buf, i) => {
      writeAtomic(file(i), buf);
      done++;
      if (done % step === 0 || done === todo.length) {
        const s = (Date.now() - t0) / 1000;
        console.log(`  ${done}/${todo.length} 帧  平均 ${(s / done).toFixed(2)}s/帧  预计还需 ${human((s / done) * (todo.length - done))}`);
      }
    },
  });
  if (used.size) console.log(`• 子采样范围 ${Math.min(...used.values())}–${Math.max(...used.values())}，渲染用时 ${human((Date.now() - t0) / 1000)}`);
  return dir;
};

/**
 * PNG 序列 + 声音 → MP4。
 * 音乐随低频抽空一起退场（下一句人声从 14.2 秒起头，13.95 秒前必须全部归零），雨打玻璃从茶餐厅那一刻浮出来。
 * 时刻都在 src/data/mix.json，Remotion Studio 里听到的是同一套混音。
 */
const mix = JSON.parse(fs.readFileSync(path.join(ROOT, 'src', 'data', 'mix.json'), 'utf8'));
const encode = ({dir, fps, out, video}) => run(ffmpeg(), [
  '-y', '-hide_banner', '-loglevel', 'warning',
  // 预读队列按包计数，一包就是一整张 PNG：4K 一张 16–22 MB，队列开到几百会把整部片子堆进内存
  '-thread_queue_size', '8', '-framerate', String(fps), '-start_number', '0', '-i', path.join(dir, 'f%04d.png'),
  '-i', path.join(ROOT, 'public', mix.music.file), '-i', path.join(ROOT, 'public', mix.rain.file),
  '-filter_complex', [
    `[1:a]afade=t=out:st=${mix.music.fadeFrom}:d=${(mix.music.fadeTo - mix.music.fadeFrom).toFixed(3)}:curve=hsin[music]`,
    `[2:a]adelay=${Math.round(mix.rain.from * 1000)}:all=1[rain]`,
    '[music][rain]amix=inputs=2:duration=first:normalize=0[a]',
  ].join(';'),
  '-map', '0:v:0', '-map', '[a]',
  '-vf', 'scale=in_range=full:out_range=tv:out_color_matrix=bt709:flags=lanczos+accurate_rnd+full_chroma_int,format=yuv420p',
  '-c:v', 'libx264', '-profile:v', 'high', ...video,
  '-color_primaries', 'bt709', '-color_trc', 'bt709', '-colorspace', 'bt709', '-color_range', 'tv',
  '-c:a', 'aac', '-b:a', '320k',
  '-t', String(SECONDS), '-movflags', '+faststart', out,
]);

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
  const t0 = Date.now();
  await renderPool({
    serveUrl, comp, inputProps, be, frames: picked.map((s) => s.frame), chunk: 1,
    save: (buf, frame, used) => {
      const s = picked.find((x) => x.frame === frame);
      writeAtomic(path.join(dir, s.file), buf);
      console.log(`  ✔ previews/${s.file}  第 ${frame} 帧 ${s.title}  ${width}×${height}  子采样 ${used.get(frame) ?? '?'}  累计 ${human((Date.now() - t0) / 1000)}`);
    },
  });
  console.log(`✔ ${picked.length} 张定格，用时 ${human((Date.now() - t0) / 1000)}`);
};

const draft = async () => {
  const {width, height} = resolution('480x270');
  const {base, max} = samples(2, 3);
  const fps = 15;
  const t0 = Date.now();
  const serveUrl = await makeBundle();
  const be = await pickBackend(serveUrl);
  const dir = await sequence({serveUrl, be, width, height, fps, base, max, label: 'draft', frames: Array.from({length: fps * SECONDS}, (_, i) => i), requireGpu: false});
  const out = path.join(ROOT, 'out', 'draft.mp4');
  encode({dir, fps, out, video: ['-preset', 'veryfast', '-crf', '18', '-g', '15']});
  console.log(`✔ ${rel(out)}  ${width}×${height} @${fps}fps  总用时 ${human((Date.now() - t0) / 1000)}`);
};

const final = async () => {
  const {width, height, label} = resolution('1080p');
  const {base, max} = samples(20, 40);
  const frames = frameList(Array.from({length: TOTAL}, (_, i) => i));
  const requireGpu = process.env.ALLOW_CPU !== '1';
  const t0 = Date.now();
  const serveUrl = await makeBundle();
  const be = await pickBackend(serveUrl, {requireGpu});
  const dir = await sequence({serveUrl, be, width, height, fps: FPS, base, max, label, frames, requireGpu});
  if (frames.length !== TOTAL) {
    console.log(`✔ 只渲了指定的 ${frames.length} 帧：${rel(dir)}（要合成成片请去掉 FRAMES 再跑一次）`);
    return;
  }
  const out = path.join(ROOT, 'out', `hk-neon-fpv-${label}.mp4`);
  // 码率上限卡在 H.264 High 5.1 级以内（300 Mbps），再高的话电视和手机的硬解大多不认
  const uhd = height >= 2160;
  encode({dir, fps: FPS, out, video: [
    '-preset', 'slow', '-crf', String(process.env.CRF || 11), '-maxrate', uhd ? '240M' : '130M', '-bufsize', uhd ? '300M' : '160M',
    '-g', '30', '-bf', '2', '-x264-params', 'aq-mode=3:deblock=-1,-1',
  ]});
  console.log(`✔ ${rel(out)}  ${(fs.statSync(out).size / 1e6).toFixed(1)} MB  总用时 ${human((Date.now() - t0) / 1000)}`);
  if (!(await verify(out, {width, height, fps: FPS, frames: TOTAL}))) process.exitCode = 2;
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
