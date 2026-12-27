#!/usr/bin/env node
/**
 * 成片自检：规格、黑帧、静止/重复帧、闪帧、音轨。
 *   node scripts/verify.mjs out/hk-neon-fpv-1080p.mp4
 */
import {execFileSync, spawn} from 'node:child_process';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {ROOT, ffmpeg, ffprobe, rel} from './lib/env.mjs';

const W = 192;
const H = 108;

/** 解码成 192×108 灰度序列：胶片颗粒被平均掉，剩下的差异都是真实的画面变化 */
const decode = (file) => new Promise((resolve, reject) => {
  const p = spawn(ffmpeg(), ['-v', 'error', '-i', file, '-map', '0:v:0', '-vf', `scale=${W}:${H}:flags=area,format=gray`, '-f', 'rawvideo', '-'], {stdio: ['ignore', 'pipe', 'inherit']});
  const size = W * H;
  let rest = Buffer.alloc(0);
  let prev = null;
  const rows = [];
  p.stdout.on('data', (d) => {
    rest = rest.length ? Buffer.concat([rest, d]) : d;
    while (rest.length >= size) {
      const cur = Buffer.from(rest.subarray(0, size));
      rest = rest.subarray(size);
      let sum = 0;
      let bright = 0;
      let diff = 0;
      let moved = 0;
      for (let i = 0; i < size; i++) {
        sum += cur[i];
        if (cur[i] > 40) bright++;
        if (prev) {
          const q = Math.abs(cur[i] - prev[i]);
          diff += q;
          if (q >= 2) moved++;
        }
      }
      rows.push({mean: sum / size, bright: bright / size, diff: prev ? diff / size : null, moved: prev ? moved / size : null});
      prev = cur;
    }
  });
  p.on('error', reject);
  p.on('close', (c) => (c ? reject(new Error(`ffmpeg 解码失败（${c}）`)) : resolve(rows)));
});

export const verify = async (file, want = {}) => {
  const info = JSON.parse(execFileSync(ffprobe(), ['-v', 'error', '-show_streams', '-show_format', '-of', 'json', file], {encoding: 'utf8'}));
  const v = info.streams.find((s) => s.codec_type === 'video');
  const a = info.streams.find((s) => s.codec_type === 'audio');
  const rows = await decode(file);
  // 逐帧全分辨率哈希
  const md5 = execFileSync(ffmpeg(), ['-v', 'error', '-i', file, '-map', '0:v:0', '-f', 'framemd5', '-'], {encoding: 'utf8', maxBuffer: 1 << 26})
    .split('\n').filter((l) => l && !l.startsWith('#')).map((l) => l.split(',').pop().trim());

  const [n, d] = v.r_frame_rate.split('/').map(Number);
  const fps = n / d;
  const black = [];
  const still = [];
  const flash = [];
  rows.forEach((r, i) => {
    if (r.mean < 6 || r.bright < 0.01) black.push(i);
    if (i && r.moved < 0.004 && r.diff < 0.12) still.push(i);
    if (i && i < rows.length - 1) {
      const q = rows[i + 1];
      const jump = Math.abs(r.mean - rows[i - 1].mean);
      const back = Math.abs(r.mean - q.mean);
      // 单帧突亮/突暗后立刻复原，而前后两帧彼此接近
      if (jump > 14 && back > 14 && Math.abs(rows[i - 1].mean - q.mean) < 0.35 * Math.min(jump, back)) flash.push(i);
    }
  });
  // 有损编码后的重复帧不再逐字节相同，但它与前一帧的差异会比前后几帧小一个数量级
  const dup = [];
  for (let i = 1; i < rows.length; i++) {
    const near = [];
    for (let k = Math.max(1, i - 8); k <= Math.min(rows.length - 1, i + 8); k++) if (k !== i) near.push(rows[k].diff);
    near.sort((x, y) => x - y);
    if (md5[i] === md5[i - 1] || rows[i].diff < 0.25 * near[near.length >> 1]) dup.push(i);
  }

  const dur = Number(info.format.duration);
  const checks = [
    ['分辨率', `${v.width}×${v.height}`, !want.width || (v.width === want.width && v.height === want.height)],
    ['帧率', `${fps} fps`, !want.fps || Math.abs(fps - want.fps) < 1e-6],
    ['帧数', `${rows.length}`, !want.frames || rows.length === want.frames],
    ['时长', `${dur.toFixed(3)} s`, Math.abs(dur - 15) < 0.08],
    ['音轨', a ? `${a.codec_name} ${a.sample_rate}Hz ${a.channels}ch ${(Number(a.duration) || 0).toFixed(2)}s` : '缺失', Boolean(a) && Math.abs(Number(a.duration) - 15) < 0.12],
    ['黑帧', black.length ? black.join(',') : '0', !black.length],
    ['静止帧', still.length ? still.join(',') : '0', !still.length],
    ['重复帧', dup.length ? dup.join(',') : '0', !dup.length],
    ['闪帧', flash.length ? flash.join(',') : '0', !flash.length],
  ];
  const moving = rows.slice(1).map((r) => r.diff).sort((x, y) => x - y);
  console.log(`\n自检 ${rel(path.resolve(file))}  码率 ${(Number(info.format.bit_rate) / 1e6).toFixed(1)} Mbps  帧间差 最小 ${moving[0].toFixed(3)} / 中位 ${moving[moving.length >> 1].toFixed(2)}`);
  for (const [k, x, ok] of checks) console.log(`  ${ok ? '✔' : '✘'} ${k}\t${x}`);
  const ok = checks.every((c) => c[2]);
  console.log(ok ? '✔ 全部通过' : '✘ 有项目未通过');
  return ok;
};

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const file = process.argv[2] ?? path.join(ROOT, 'out', 'hk-neon-fpv-1080p.mp4');
  verify(file, process.argv.includes('--draft') ? {} : {fps: 30, frames: 450}).then((ok) => process.exit(ok ? 0 : 2), (e) => { console.error(`✘ ${e.message}`); process.exit(1); });
}
