#!/usr/bin/env node
/**
 * 成片自检：规格、黑帧、静止/重复帧、闪帧、音轨、维港收成明信片那一帧的衔接、
 * 片尾人声有没有漏出来、雨声里有没有带音高的"叮咚"、最后是不是真的收到静音。
 *   node scripts/verify.mjs out/hk-neon-fpv-1080p.mp4
 */
import {execFileSync, spawn} from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {ROOT, ffmpeg, ffprobe, rel} from './lib/env.mjs';

const W = 192;
const H = 108;
const load = (p) => JSON.parse(fs.readFileSync(path.join(ROOT, p), 'utf8'));
const mix = load('src/data/mix.json');
const SEAM = load('src/data/beats.json').lowEndReleaseFrame;

/** 单声道 48 kHz 浮点波形的一段 */
const pcm = (file, from, to) => {
  const b = execFileSync(ffmpeg(), ['-v', 'error', '-i', file, '-map', '0:a:0', '-af', `aresample=48000,atrim=${from}:${to}`, '-ac', '1', '-f', 'f32le', '-'], {maxBuffer: 1 << 26});
  return new Float32Array(b.buffer, b.byteOffset, b.length >> 2);
};
const dbfs = (x) => 20 * Math.log10(Math.max(1e-7, Math.sqrt(x.reduce((s, v) => s + v * v, 0) / x.length)));
/**
 * 音乐归零之后还漏了多少：把成片尾段投影到原曲同一时刻的波形上，得到残留的音乐（含人声）有多响。
 * 雨声和编码噪声与原曲不相关，不会算进来。编码器的固定延迟用淡出之前的一秒对齐。
 */
const musicLeak = (file) => {
  const PAD = 2400;
  const song = path.join(ROOT, 'public', mix.music.file);
  const project = (from, to, lag, step) => {
    const x = pcm(file, from, to);
    const y = pcm(song, from, to);
    const at = (d) => {
      let xy = 0;
      let yy = 0;
      for (let i = PAD; i < Math.min(x.length, y.length) - PAD; i += step) {
        xy += x[i] * y[i + d];
        yy += y[i + d] ** 2;
      }
      return xy / yy;
    };
    return {at, x, y, gain: lag === null ? 0 : at(lag)};
  };
  const ref = project(12, 13, null, 5);
  let lag = 0;
  for (let d = -PAD; d <= PAD; d++) if (ref.at(d) > ref.at(lag)) lag = d;
  const tail = project(mix.music.fadeTo + 0.05, 14.9, lag, 1);
  return {song: dbfs(tail.y) + 20 * Math.log10(Math.max(1e-6, Math.abs(tail.gain))), raw: dbfs(tail.y)};
};

/** 功率谱（汉宁窗，基 2 FFT） */
const spectrum = (x, at, n) => {
  const re = Float64Array.from({length: n}, (_, i) => x[at + i] * (0.5 - 0.5 * Math.cos((2 * Math.PI * i) / n)));
  const im = new Float64Array(n);
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) [re[i], re[j]] = [re[j], re[i]];
  }
  for (let len = 2; len <= n; len <<= 1) {
    for (let i = 0; i < n; i += len) {
      for (let k = 0; k < len / 2; k++) {
        const c = Math.cos((-2 * Math.PI * k) / len);
        const s = Math.sin((-2 * Math.PI * k) / len);
        const [a, b] = [i + k, i + k + len / 2];
        const [xr, xi] = [re[b] * c - im[b] * s, re[b] * s + im[b] * c];
        [re[b], im[b], re[a], im[a]] = [re[a] - xr, im[a] - xi, re[a] + xr, im[a] + xi];
      }
    }
  }
  return re.subarray(0, n / 2).map((v, i) => v * v + im[i] * im[i]);
};
/**
 * 片尾的雨声。
 *   level   淡出之前的平均电平
 *   tone    短时谱里最突出的一根谱线比邻近半个倍频程的中位数高多少（取 95 分位）。纯噪声约 11 dB，带音高的水滴会冲到 20 dB 上下
 *   end     最后 20 毫秒的电平
 */
const rainCheck = (file) => {
  const N = 2048;
  const x = pcm(file, mix.music.fadeTo + 0.02, mix.rain.fadeFrom);
  const bins = [];
  for (let i = 0; i + N <= x.length; i += 256) bins.push(spectrum(x, i, N));
  const peaks = [];
  for (let i = 1; i + 1 < bins.length; i++) {
    const p = bins[i].map((v, k) => v + bins[i - 1][k] + bins[i + 1][k]);
    let best = 0;
    for (let k = Math.ceil((250 * N) / 48000); k < (6000 * N) / 48000; k++) {
      const near = p.slice(Math.floor(k / 1.42), Math.ceil(k * 1.42)).sort();
      best = Math.max(best, 10 * Math.log10(p[k] / near[near.length >> 1]));
    }
    peaks.push(best);
  }
  peaks.sort((a, b) => a - b);
  return {level: dbfs(x), tone: peaks[Math.floor(peaks.length * 0.95)], end: dbfs(pcm(file, mix.rain.to - 0.02, mix.rain.to))};
};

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

  // 维港最后一帧 → 明信片第一帧：帧间差和亮度都不许比前后几帧突出
  const k = SEAM;
  const seam = rows.length === 450 ? {
    ratio: rows[k].diff / Math.max(rows[k - 2].diff, rows[k - 1].diff, rows[k + 1].diff, rows[k + 2].diff),
    step: rows[k].mean - rows[k - 1].mean,
  } : null;
  const tail = a && rows.length === 450 ? musicLeak(file) : null;
  const rain = tail && rainCheck(file);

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
    ...(seam ? [[`第 ${k} 帧衔接`, `帧间差是前后帧的 ${seam.ratio.toFixed(2)} 倍，亮度变化 ${seam.step.toFixed(1)}/255`, seam.ratio < 1.25 && Math.abs(seam.step) < 5]] : []),
    ...(tail ? [
      ['片尾净音', `${mix.music.fadeTo}s 之后音乐残留 ${tail.song.toFixed(0)} dBFS（原曲此处 ${tail.raw.toFixed(0)}）`, tail.song < -60],
      ['雨声', `${rain.level.toFixed(1)} dBFS，谱线突出度 ${rain.tone.toFixed(1)} dB（纯噪声约 11，有音高会超过 16）`, rain.level > -46 && rain.level < -33 && rain.tone < 14],
      ['收尾', `最后 20 毫秒 ${rain.end.toFixed(0)} dBFS`, rain.end < -72],
    ] : []),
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
