#!/usr/bin/env node
/**
 * 茶餐厅窗边的雨声：雨滴轻敲玻璃，全部由程序合成（固定种子，逐样本可复现）。
 *
 *   雨幕   隔着玻璃的宽频沙沙声，左右声道各自独立
 *   轻敲   泊松分布的雨点；每一滴激起玻璃的三个阻尼模态，外加窗框闷闷的一声低频
 *   房间   几次早期反射 + 很短的混响，让声音落在室内
 *
 * 输出 public/rain-on-glass.wav（48 kHz / 16 bit / 立体声），起止时刻见 src/data/mix.json。
 */
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const {rain} = JSON.parse(fs.readFileSync(path.join(ROOT, 'src', 'data', 'mix.json'), 'utf8'));
const SR = 48000;
const N = Math.round((rain.to - rain.from) * SR);
const TAU = 2 * Math.PI;

let seed = 0x7ea5;
const rnd = () => {
  seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};
const range = (a, b) => a + (b - a) * rnd();
const gauss = () => (rnd() + rnd() + rnd() + rnd() - 2) * 1.732;
const db = (x) => 10 ** (x / 20);
const smooth = (a, b, x) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};
const lowpass = (x, hz) => {
  const k = 1 - Math.exp((-TAU * hz) / SR);
  let y = 0;
  return x.map((v) => (y += k * (v - y)));
};
const highpass = (x, hz) => {
  const l = lowpass(x, hz);
  return x.map((v, i) => v - l[i]);
};
const rms = (x) => Math.sqrt(x.reduce((s, v) => s + v * v, 0) / x.length);
const scaled = (x, level) => {
  const g = level / rms(x);
  return x.map((v) => v * g);
};

const out = [new Float64Array(N), new Float64Array(N)];

// ── 雨幕：近处的沙沙声 + 窗外更闷的一层 ──
const breath = Array.from({length: 24}, () => range(0.78, 1.22));
for (let c = 0; c < 2; c++) {
  const white = Float64Array.from({length: N}, () => gauss());
  const hiss = scaled(lowpass(lowpass(highpass(highpass(white, 900), 900), 5200), 5200), db(-46));
  const murk = scaled(lowpass(lowpass(highpass(white, 140), 620), 620), db(-49));
  for (let i = 0; i < N; i++) {
    // 风把雨幕吹得时疏时密
    const x = (i / SR) * 6 + c * 5;
    const k = Math.floor(x);
    const f = x - k;
    const w = breath[k] + (breath[k + 1] - breath[k]) * f * f * (3 - 2 * f);
    out[c][i] += (hiss[i] + murk[i]) * w;
  }
}

// ── 轻敲：雨点到达服从泊松过程，力度近似对数正态（多数极轻，偶尔一滴清楚）──
let taps = 0;
for (let t = -0.02; t < N / SR; t -= Math.log(1 - rnd()) / 27) {
  const amp = Math.min(0.030, 0.0125 * Math.exp(gauss() * 0.6));
  const f1 = range(1150, 2500);
  const modes = [[f1, 1, 0.0085], [f1 * range(2.2, 2.45), 0.5, 0.0045], [f1 * range(3.7, 4.3), 0.26, 0.0024], [range(210, 420), 0.42, 0.017]]
    .map(([f, a, d]) => ({w: (TAU * f) / SR, a: a * range(0.7, 1.3), d: d * range(0.75, 1.35) * SR, p: range(0, TAU)}));
  const pan = range(-0.75, 0.75);
  const gain = [Math.cos(((pan + 1) * Math.PI) / 4), Math.sin(((pan + 1) * Math.PI) / 4)];
  // 水滴撞上玻璃有不到一毫秒的铺展时间，起音是圆的
  const attack = range(0.0004, 0.0011) * SR;
  const n0 = Math.round(t * SR);
  for (let i = 0; i < 0.09 * SR; i++) {
    const at = n0 + i;
    if (at < 0 || at >= N) continue;
    let v = 0;
    for (const m of modes) v += m.a * Math.exp(-i / m.d) * Math.sin(m.w * i + m.p);
    v *= amp * (1 - Math.exp(-i / attack));
    out[0][at] += v * gain[0];
    out[1][at] += v * gain[1];
  }
  taps++;
}

// ── 房间：早期反射左右交叉，再加一点短混响 ──
const dry = out.map((x) => Float64Array.from(x));
[[0.0071, 0.24], [0.0127, 0.17], [0.0211, 0.12], [0.0343, 0.08]].forEach(([d, g], k) => {
  const n = Math.round(d * SR);
  for (let c = 0; c < 2; c++) for (let i = n; i < N; i++) out[c][i] += g * dry[(c + k) % 2][i - n];
});
for (let c = 0; c < 2; c++) {
  const wet = new Float64Array(N);
  for (const [d, g] of [[0.0297, 0.62], [0.0371, 0.58], [0.0411, 0.55], [0.0437, 0.52]]) {
    const n = Math.round((d + c * 0.0006) * SR);
    const y = new Float64Array(N);
    for (let i = 0; i < N; i++) y[i] = dry[c][i] + (i >= n ? g * y[i - n] : 0);
    for (let i = 0; i < N; i++) wet[i] += y[i] * 0.25;
  }
  const soft = lowpass(wet, 3200);
  for (let i = 0; i < N; i++) out[c][i] += 0.16 * soft[i];
}

// ── 整体电平：远低于音乐，只在音乐退场后浮出来 ──
const LEVEL = db(-33);
const CEIL = db(-17);
const mid = out.map((x) => x.slice(Math.round(0.6 * SR), Math.round(1.5 * SR)));
const g = LEVEL / Math.sqrt((rms(mid[0]) ** 2 + rms(mid[1]) ** 2) / 2);
const pcm = Buffer.alloc(N * 4);
let peak = 0;
for (let i = 0; i < N; i++) {
  const t = i / SR;
  const env = smooth(0, 0.62, t) * (1 - smooth(N / SR - 0.16, N / SR - 0.004, t));
  for (let c = 0; c < 2; c++) {
    // 柔和限幅：再清楚的一滴也不会跳出来
    const v = CEIL * Math.tanh((out[c][i] * g) / CEIL) * env;
    peak = Math.max(peak, Math.abs(v));
    pcm.writeInt16LE(Math.round(Math.max(-1, Math.min(1, v)) * 32767), i * 4 + c * 2);
  }
}
const head = Buffer.alloc(44);
head.write('RIFF', 0); head.writeUInt32LE(36 + pcm.length, 4); head.write('WAVEfmt ', 8);
head.writeUInt32LE(16, 16); head.writeUInt16LE(1, 20); head.writeUInt16LE(2, 22); head.writeUInt32LE(SR, 24);
head.writeUInt32LE(SR * 4, 28); head.writeUInt16LE(4, 32); head.writeUInt16LE(16, 34); head.write('data', 36); head.writeUInt32LE(pcm.length, 40);
fs.writeFileSync(path.join(ROOT, 'public', rain.file), Buffer.concat([head, pcm]));
console.log(`✔ public/${rain.file}  ${(N / SR).toFixed(2)}s  ${taps} 滴  峰值 ${(20 * Math.log10(peak)).toFixed(1)} dBFS  平均 ${(20 * Math.log10(LEVEL)).toFixed(1)} dBFS`);
