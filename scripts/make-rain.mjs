#!/usr/bin/env node
/**
 * 茶餐厅窗边的雨声：隔着玻璃听一场绵密的雨。全部由程序合成（固定种子，逐样本可复现）。
 *
 *   雨幕   粉红噪声 + 布朗噪声，低通在 3.1 kHz（−3 dB），左右声道大半独立
 *   轻叩   泊松分布的宽频短脉冲：几毫秒的噪声包络，低通在 0.45–0.95 kHz，闷闷一声就散
 *   房间   只作用在轻叩上的 90 毫秒漫反射尾巴
 *
 * 这里没有任何振荡器、正弦或带通：所有滤波器都是实极点一阶节的级联，幅频响应单调，数学上不可能出现共振峰，
 * 也就不会有"叮咚"或"冒泡"的音高感。
 *
 * 输出 public/rain-on-glass.wav（48 kHz / 16 bit / 立体声），起止与淡出时刻见 src/data/mix.json。
 */
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const {rain} = JSON.parse(fs.readFileSync(path.join(ROOT, 'src', 'data', 'mix.json'), 'utf8'));
const SR = 48000;
const N = Math.round((rain.to - rain.from) * SR);
/** 滤波器的预热长度，截掉之后才是成品 */
const PRE = SR;

const BED_LP = 3100;
const BED_HP = 110;
const TAP_LP = [450, 950];
const TAPS_PER_SECOND = 11;
/** 上一版是 −33 dBFS，这一版低 5.5 dB */
const LEVEL = -38.5;

let seed = 0x51ab;
const rnd = () => {
  seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};
const range = (a, b) => a + (b - a) * rnd();
const gauss = () => Math.sqrt(-2 * Math.log(1 - rnd())) * Math.cos(2 * Math.PI * rnd());
const db = (x) => 10 ** (x / 20);
const smooth = (a, b, x) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};
const rms = (x, a = 0, b = x.length) => {
  let s = 0;
  for (let i = a; i < b; i++) s += x[i] * x[i];
  return Math.sqrt(s / (b - a));
};

/** 级联的一阶低通（双线性变换）。每一级的截止频率按级数补偿，整体 −3 dB 恰好落在 hz */
const lowpass = (x, hz, poles) => {
  const k = Math.tan((Math.PI * hz) / Math.sqrt(2 ** (1 / poles) - 1) / SR);
  const b = k / (1 + k);
  const a = (k - 1) / (k + 1);
  let y = Float64Array.from(x);
  for (let p = 0; p < poles; p++) {
    let x1 = 0;
    let y1 = 0;
    y = y.map((v) => {
      y1 = b * (v + x1) - a * y1;
      x1 = v;
      return y1;
    });
  }
  return y;
};
const highpass = (x, hz) => {
  const l = lowpass(x, hz, 1);
  return x.map((v, i) => v - l[i]);
};
const white = (n) => Float64Array.from({length: n}, gauss);
/** 粉红噪声：一组一阶极点叠出 −3 dB/倍频程 */
const pink = (n) => {
  const s = [0, 0, 0, 0, 0];
  const k = [[0.99886, 0.0555179], [0.99332, 0.0750759], [0.969, 0.153852], [0.8665, 0.3104856], [0.55, 0.5329522]];
  return white(n).map((w) => {
    let v = 0.5362 * w;
    for (let i = 0; i < 5; i++) v += s[i] = k[i][0] * s[i] + k[i][1] * w;
    return v;
  });
};
/** 布朗噪声：带一点泄漏的积分器，−6 dB/倍频程 */
const brown = (n) => {
  let y = 0;
  return white(n).map((w) => (y = 0.997 * y + w));
};
const unit = (x) => {
  const g = 1 / rms(x);
  return x.map((v) => v * g);
};

// ── 雨幕 ──
const layer = () => {
  const p = unit(pink(PRE + N));
  const b = unit(highpass(brown(PRE + N), BED_HP));
  return unit(highpass(lowpass(p.map((v, i) => 0.84 * v + 0.40 * b[i]), BED_LP, 4), BED_HP));
};
const [mid, ...side] = [layer(), layer(), layer()];
// 风把雨幕吹得时疏时密（缓慢，±1 dB 上下）；再叠一层几十赫兹的颗粒起伏，让它是"雨"而不是"嘶"
const gust = unit(lowpass(white(PRE + N), 1.1, 2));
const bed = side.map((s) => {
  const grain = unit(lowpass(white(PRE + N), 38, 2));
  return s.map((v, i) => (0.80 * v + 0.60 * mid[i]) * (1 + 0.11 * Math.max(-2, Math.min(2, gust[i])) + 0.17 * Math.max(-2.2, Math.min(2.2, grain[i]))));
});

// ── 轻叩：到达服从泊松过程，力度近似对数正态（多数几乎听不见，偶尔一下清楚）──
const taps = [new Float64Array(PRE + N), new Float64Array(PRE + N)];
let count = 0;
for (let t = 0.5; t < (PRE + N) / SR; t -= Math.log(1 - rnd()) / TAPS_PER_SECOND) {
  const attack = range(0.0012, 0.0022) * SR;
  const decay = range(0.0035, 0.0085) * SR;
  const hz = range(...TAP_LP);
  const n = Math.round(0.07 * SR);
  // 包络乘在噪声上再低通：频谱是一团连续的低频，没有哪个频率会单独响起来
  const burst = lowpass(Float64Array.from({length: n}, (_, i) => gauss() * (1 - Math.exp(-i / attack)) ** 2 * Math.exp(-i / decay)), hz, 4);
  const top = burst.reduce((m, v) => Math.max(m, Math.abs(v)), 0);
  const amp = Math.min(3.4, 1.25 * Math.exp(0.55 * gauss())) / top;
  const pan = ((range(-0.6, 0.6) + 1) * Math.PI) / 4;
  const at = Math.round(t * SR);
  for (let i = 0; i < n && at + i < PRE + N; i++) {
    taps[0][at + i] += burst[i] * amp * Math.cos(pan);
    taps[1][at + i] += burst[i] * amp * Math.sin(pan);
  }
  if (at >= PRE) count++;
}
// 房间：指数衰减的噪声当脉冲响应——漫反射，不是梳状滤波，不会染上音高
const tail = Math.round(0.09 * SR);
const wet = taps.map((dry) => {
  const ir = lowpass(Float64Array.from({length: tail}, (_, i) => gauss() * Math.exp(-i / (0.020 * SR))), 900, 2);
  const e = Math.sqrt(ir.reduce((s, v) => s + v * v, 0));
  const y = new Float64Array(PRE + N);
  for (let i = PRE - 2 * tail; i < PRE + N; i++) {
    let s = 0;
    for (let k = 0; k < tail && k <= i; k += 1) s += ir[k] * dry[i - k];
    y[i] = s / e;
  }
  return y;
});

const out = bed.map((b, c) => {
  const x = b.map((v, i) => v + 0.92 * taps[c][i] + 0.26 * wet[c][i]);
  return x.subarray(PRE);
});

// ── 整体电平：远低于音乐，只在音乐退场后浮出来；片尾指数淡出到真正的零 ──
const hold = [Math.round((13.95 - rain.from) * SR), Math.round((rain.fadeFrom - rain.from) * SR)];
const g = db(LEVEL) / Math.sqrt((rms(out[0], ...hold) ** 2 + rms(out[1], ...hold) ** 2) / 2);
const CEIL = db(LEVEL + 15);
const K = 4;
const fadeOut = (t) => {
  const x = Math.min(1, Math.max(0, (t - rain.fadeFrom) / (rain.to - rain.fadeFrom)));
  // 分贝上近似直线，起步处圆一下；减去尾值，终点严格为 0
  const e = (1.12 * x * x) / (x + 0.12);
  return (Math.exp(-K * e) - Math.exp(-K)) / (1 - Math.exp(-K));
};
const pcm = Buffer.alloc(N * 4);
let peak = 0;
for (let i = 0; i < N; i++) {
  const t = rain.from + i / SR;
  const env = smooth(0, 0.62, i / SR) * (i === N - 1 ? 0 : fadeOut(t));
  for (let c = 0; c < 2; c++) {
    // 柔和限幅：再清楚的一下也不会跳出来
    const v = CEIL * Math.tanh((out[c][i] * g) / CEIL) * env;
    peak = Math.max(peak, Math.abs(v));
    pcm.writeInt16LE(Math.round(v * 32767), i * 4 + c * 2);
  }
}
const head = Buffer.alloc(44);
head.write('RIFF', 0); head.writeUInt32LE(36 + pcm.length, 4); head.write('WAVEfmt ', 8);
head.writeUInt32LE(16, 16); head.writeUInt16LE(1, 20); head.writeUInt16LE(2, 22); head.writeUInt32LE(SR, 24);
head.writeUInt32LE(SR * 4, 28); head.writeUInt16LE(4, 32); head.writeUInt16LE(16, 34); head.write('data', 36); head.writeUInt32LE(pcm.length, 40);
fs.writeFileSync(path.join(ROOT, 'public', rain.file), Buffer.concat([head, pcm]));
console.log(`✔ public/${rain.file}  ${(N / SR).toFixed(2)}s  ${count} 下轻叩  平均 ${LEVEL} dBFS  峰值 ${(20 * Math.log10(peak)).toFixed(1)} dBFS  ${rain.fadeFrom}s 起淡出到零`);
