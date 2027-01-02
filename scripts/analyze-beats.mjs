#!/usr/bin/env node
/**
 * 真实的节拍 / 重音检测（零第三方依赖，直接分析解码后的 PCM）
 *
 *   1. ffmpeg 解码 public/bgm.mp3 → 48 kHz 单声道 float PCM
 *   2. STFT（2048 点 Hann，5 ms hop）→ 对数幅度谱
 *   3. SuperFlux 式频谱通量：对上一帧做频率方向最大值滤波，抑制人声颤音造成的假重音
 *   4. 分频段（low=底鼓/sub，mid，high=拍掌/镲片）自适应阈值挑峰
 *   5. 每个峰回到时域，用 1 ms 分辨率的能量包络重新定位起音点（精度远高于 1 帧）
 *   6. 自相关估速 → 周期/相位联合搜索 → 动态规划追拍 → 最小二乘精修 BPM
 *   7. 按低频重音定小节线，输出精确到帧的节拍表 + 逐帧能量包络
 *
 * 输出：src/data/beats.json（被动画直接 import，画面所有爆点只认这份数据）
 */
import {execFileSync} from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const INPUT = path.join(ROOT, 'public', 'bgm.mp3');
const OUTPUT = path.join(ROOT, 'src', 'data', 'beats.json');

const FPS = 30;
const DURATION = 15;
const TOTAL_FRAMES = FPS * DURATION;
const SR = 48000;
const N = 2048;
const HOP = 240; // 5 ms
const ODF_RATE = SR / HOP;

// ───────────────────────── 基础 DSP ─────────────────────────
const decode = () => {
  const raw = execFileSync(
    'ffmpeg',
    ['-hide_banner', '-loglevel', 'error', '-i', INPUT, '-t', String(DURATION), '-ac', '1', '-ar', String(SR), '-f', 'f32le', '-'],
    {maxBuffer: 1 << 28},
  );
  const pcm = new Float32Array(raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.byteLength));
  const out = new Float32Array(SR * DURATION);
  out.set(pcm.subarray(0, out.length));
  return out;
};

const makeFFT = (n) => {
  const bits = Math.log2(n);
  const rev = new Uint32Array(n);
  for (let i = 0; i < n; i++) {
    let r = 0;
    for (let b = 0; b < bits; b++) r |= ((i >> b) & 1) << (bits - 1 - b);
    rev[i] = r >>> 0;
  }
  const cos = new Float64Array(n / 2);
  const sin = new Float64Array(n / 2);
  for (let i = 0; i < n / 2; i++) {
    cos[i] = Math.cos((-2 * Math.PI * i) / n);
    sin[i] = Math.sin((-2 * Math.PI * i) / n);
  }
  return (re, im) => {
    for (let i = 0; i < n; i++) {
      const j = rev[i];
      if (j > i) {
        [re[i], re[j]] = [re[j], re[i]];
        [im[i], im[j]] = [im[j], im[i]];
      }
    }
    for (let size = 2; size <= n; size <<= 1) {
      const half = size >> 1;
      const step = n / size;
      for (let i = 0; i < n; i += size) {
        for (let k = 0; k < half; k++) {
          const tr = re[i + k + half] * cos[k * step] - im[i + k + half] * sin[k * step];
          const ti = re[i + k + half] * sin[k * step] + im[i + k + half] * cos[k * step];
          re[i + k + half] = re[i + k] - tr;
          im[i + k + half] = im[i + k] - ti;
          re[i + k] += tr;
          im[i + k] += ti;
        }
      }
    }
  };
};

/** 以 t = i*HOP/SR 为窗中心的对数幅度谱（首尾补零） */
const stft = (x) => {
  const fft = makeFFT(N);
  const win = Float64Array.from({length: N}, (_, i) => 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / N));
  const frames = Math.floor(x.length / HOP) + 1;
  const bins = N / 2;
  const spec = [];
  for (let f = 0; f < frames; f++) {
    const re = new Float64Array(N);
    const im = new Float64Array(N);
    const start = f * HOP - N / 2;
    for (let i = 0; i < N; i++) {
      const s = start + i;
      re[i] = s >= 0 && s < x.length ? x[s] * win[i] : 0;
    }
    fft(re, im);
    const mag = new Float32Array(bins);
    for (let b = 0; b < bins; b++) mag[b] = Math.log10(1 + 20 * Math.hypot(re[b], im[b]));
    spec.push(mag);
  }
  return spec;
};

/** SuperFlux：与 lag 帧之前、经频率方向 max-filter 的谱做半波整流差分 */
const bandFlux = (spec, lo, hi, lag = 3, maxW = 1) => {
  const b0 = Math.max(1, Math.round((lo * N) / SR));
  const b1 = Math.min(N / 2 - 2, Math.round((hi * N) / SR));
  const odf = new Float32Array(spec.length);
  for (let f = lag; f < spec.length; f++) {
    const cur = spec[f];
    const prev = spec[f - lag];
    let sum = 0;
    for (let b = b0; b <= b1; b++) {
      let m = prev[b];
      for (let w = 1; w <= maxW; w++) m = Math.max(m, prev[Math.max(0, b - w)], prev[b + w]);
      sum += Math.max(0, cur[b] - m);
    }
    odf[f] = sum / (b1 - b0 + 1);
  }
  return odf;
};

const biquad = (x, type, f0, q = Math.SQRT1_2) => {
  const w = (2 * Math.PI * f0) / SR;
  const alpha = Math.sin(w) / (2 * q);
  const c = Math.cos(w);
  const [b0, b1, b2] = type === 'low' ? [(1 - c) / 2, 1 - c, (1 - c) / 2] : [(1 + c) / 2, -(1 + c), (1 + c) / 2];
  const a0 = 1 + alpha;
  const a1 = -2 * c;
  const a2 = 1 - alpha;
  const y = new Float32Array(x.length);
  let x1 = 0, x2 = 0, y1 = 0, y2 = 0;
  for (let i = 0; i < x.length; i++) {
    const v = (b0 * x[i] + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2) / a0;
    x2 = x1; x1 = x[i]; y2 = y1; y1 = v;
    y[i] = v;
  }
  return y;
};

const normalize = (a) => {
  const sorted = Float32Array.from(a).sort();
  const p = sorted[Math.floor(sorted.length * 0.995)] || 1;
  return a.map((v) => v / p);
};

// ───────────────────────── 起音检测 ─────────────────────────
const pickPeaks = (odf, {delta, pre = 0.16, post = 0.1, local = 0.035, minGap = 0.09}) => {
  const P = Math.round(pre * ODF_RATE);
  const Q = Math.round(post * ODF_RATE);
  const L = Math.round(local * ODF_RATE);
  const out = [];
  for (let i = 1; i < odf.length - 1; i++) {
    let isMax = true;
    for (let k = -L; k <= L && isMax; k++) if ((odf[i + k] ?? -1) > odf[i]) isMax = false;
    if (!isMax) continue;
    let mean = 0, cnt = 0;
    for (let k = -P; k <= Q; k++) if (i + k >= 0 && i + k < odf.length) { mean += odf[i + k]; cnt++; }
    if (odf[i] < mean / cnt + delta) continue;
    if (out.length && (i - out[out.length - 1]) / ODF_RATE < minGap) {
      if (odf[i] > odf[out[out.length - 1]]) out[out.length - 1] = i;
      continue;
    }
    out.push(i);
  }
  return out;
};

/** 1 ms 能量包络里，峰值附近能量上升最陡的位置 = 真实起音 */
const refineOnset = (sig, tGuess, search = 0.045, win = 0.004) => {
  const W = Math.round(win * SR);
  const step = Math.round(0.001 * SR);
  const rms = (c) => {
    let s = 0;
    for (let i = c; i < c + W; i++) s += (sig[i] ?? 0) ** 2;
    return Math.sqrt(s / W);
  };
  let best = -Infinity, bestT = tGuess;
  for (let c = Math.round((tGuess - search) * SR); c <= (tGuess + search) * SR; c += step) {
    if (c - W < 0) continue;
    const rise = Math.log(rms(c) + 1e-3) - Math.log(rms(c - W) + 1e-3);
    const score = rise * Math.sqrt(rms(c) + 1e-6);
    if (score > best) { best = score; bestT = c / SR; }
  }
  return bestT;
};

/**
 * 重音强度：起音前后短窗的绝对能量跃升。
 * 对数谱通量对持续低音的细小起伏很敏感（会冒出大量假 boom），
 * 而"真的被敲了一下"必然带来线性能量的陡升，用它来定级和过滤。
 */
const energyRise = (sig, t, after = 0.06, before = 0.05) => {
  const rms = (a, b) => {
    let s = 0, n = 0;
    for (let i = Math.max(0, Math.round(a * SR)); i < Math.min(sig.length, Math.round(b * SR)); i++) { s += sig[i] ** 2; n++; }
    return n ? Math.sqrt(s / n) : 0;
  };
  return Math.max(0, rms(t, t + after) - rms(t - before, t - 0.004));
};

// ───────────────────────── 估速与追拍 ─────────────────────────
const estimateTempo = (odf) => {
  const mean = odf.reduce((a, b) => a + b, 0) / odf.length;
  const z = odf.map((v) => v - mean);
  let best = {score: -Infinity, lag: 0};
  const scores = [];
  for (let lag = Math.round(0.4 * ODF_RATE); lag <= Math.round(1.0 * ODF_RATE); lag++) {
    let ac = 0;
    // 同时看 1x / 2x / 4x 周期，让整小节的重复性也参与投票
    for (const m of [1, 2, 4]) {
      let s = 0;
      const L = lag * m;
      for (let i = 0; i + L < z.length; i++) s += z[i] * z[i + L];
      ac += s / (z.length - L) / m ** 0.5;
    }
    const bpm = (60 * ODF_RATE) / lag;
    const prior = Math.exp(-0.5 * (Math.log2(bpm / 100) / 0.6) ** 2);
    scores.push({bpm, score: ac * prior});
    if (ac * prior > best.score) best = {score: ac * prior, lag};
  }
  return {period: best.lag / ODF_RATE, scores};
};

const sample = (odf, t) => {
  // ±25 ms 容差内取最大值，并对偏离做高斯惩罚
  let m = 0;
  for (let k = -5; k <= 5; k++) {
    const v = odf[Math.round(t * ODF_RATE) + k] ?? 0;
    m = Math.max(m, v * Math.exp(-0.5 * (k / 3) ** 2));
  }
  return m;
};

const refineGrid = (odf, period0) => {
  let best = {score: -Infinity};
  for (let p = period0 * 0.97; p <= period0 * 1.03; p += 0.0005) {
    for (let ph = 0; ph < p; ph += 0.0025) {
      let s = 0, n = 0;
      for (let t = ph; t < DURATION; t += p) { s += sample(odf, t); n++; }
      if (s / n > best.score) best = {score: s / n, period: p, phase: ph};
    }
  }
  return best;
};

/** Ellis (2007) 动态规划追拍 */
const trackBeats = (odf, period, tightness = 400) => {
  const P = period * ODF_RATE;
  const cum = new Float64Array(odf.length);
  const back = new Int32Array(odf.length).fill(-1);
  for (let i = 0; i < odf.length; i++) {
    let best = 0, arg = -1;
    for (let j = Math.max(0, Math.round(i - 2 * P)); j <= i - P / 2; j++) {
      const v = cum[j] - tightness * Math.log((i - j) / P) ** 2 * 0.01;
      if (v > best) { best = v; arg = j; }
    }
    cum[i] = odf[i] + best;
    back[i] = arg;
  }
  let i = cum.length - 1;
  for (let k = Math.max(0, cum.length - Math.round(P)); k < cum.length; k++) if (cum[k] > cum[i]) i = k;
  const beats = [];
  while (i >= 0) { beats.push(i / ODF_RATE); i = back[i]; }
  return beats.reverse();
};

// ───────────────────────── 主流程 ─────────────────────────
const main = () => {
  const pcm = decode();
  const spec = stft(pcm);

  const odfLow = normalize(bandFlux(spec, 25, 130, 4, 0));
  const odfMid = normalize(bandFlux(spec, 180, 1500, 3, 1));
  const odfHigh = normalize(bandFlux(spec, 2500, 15000, 3, 1));
  // 鼓组 ODF：低频与高频为主，中频（人声）降权
  const drum = odfLow.map((v, i) => 0.5 * v + 0.12 * odfMid[i] + 0.5 * odfHigh[i]);

  const lowSig = biquad(biquad(pcm, 'low', 140), 'low', 140);
  const highSig = biquad(biquad(pcm, 'high', 2500), 'high', 2500);

  // —— 重音 ——
  const cand = pickPeaks(drum, {delta: 0.12});
  const near = (odf, i) => {
    let m = 0;
    for (let k = -7; k <= 7; k++) m = Math.max(m, odf[i + k] ?? 0);
    return m;
  };
  const raw = cand.map((i) => {
    const flux = {low: near(odfLow, i), mid: near(odfMid, i), high: near(odfHigh, i)};
    const t = refineOnset(flux.high >= flux.low * 0.6 ? highSig : lowSig, i / ODF_RATE);
    return {t, flux, dLow: energyRise(lowSig, t), dHigh: energyRise(highSig, t, 0.03), dFull: energyRise(pcm, t)};
  });
  // 三个频段各自按全曲最大跃升归一，低于门限的视为持续音的起伏而非重音
  const top = (k) => Math.max(...raw.map((o) => o[k]));
  const [mLow, mHigh, mFull] = [top('dLow'), top('dHigh'), top('dFull')];
  const onsets = raw
    .map((o) => ({
      t: o.t,
      low: o.dLow / mLow,
      high: o.dHigh / mHigh,
      full: o.dFull / mFull,
      mid: Math.min(1, o.flux.mid),
    }))
    .filter((o) => o.low > 0.3 || o.high > 0.22 || o.full > 0.3);

  // —— 速度 / 相位 ——
  const tempo = estimateTempo(drum);
  const grid = refineGrid(drum, tempo.period);
  const tracked = trackBeats(drum, grid.period);

  // 用落在网格附近的重音做最小二乘，得到更精确的周期与相位
  let {period, phase} = grid;
  for (let it = 0; it < 4; it++) {
    let sw = 0, sx = 0, sy = 0, sxx = 0, sxy = 0;
    for (const o of onsets) {
      const n = Math.round(((o.t - phase) / period) * 2) / 2;
      const err = o.t - (phase + n * period);
      if (Math.abs(err) > 0.045) continue;
      const w = o.low + o.high;
      sw += w; sx += w * n; sy += w * o.t; sxx += w * n * n; sxy += w * n * o.t;
    }
    period = (sw * sxy - sx * sy) / (sw * sxx - sx * sx);
    phase = (sy - period * sx) / sw;
  }

  // —— 小节线：主 drop（全频段最强的瞬间）为第 1 小节第 1 拍 ——
  const full = onsets.map((o) => ({...o, all: 0.45 * o.low + 0.3 * o.high + 0.6 * o.full}));
  const firstStrong = full.filter((o) => o.low > 0.4 && o.high > 0.3 && o.full > 0.5)[0] ?? full.reduce((a, b) => (b.all > a.all ? b : a));
  const dropBeat = Math.round((firstStrong.t - phase) / period);
  const drop = phase + dropBeat * period;

  const maxAll = Math.max(...full.map((o) => o.all));
  const hits = full.map((o) => {
    const pos = (o.t - drop) / period;
    const q = Math.round(pos * 4) / 4;
    const kind = o.low > 0.35 && o.high > 0.3 ? 'boomclap' : o.low >= o.high ? 'boom' : 'clap';
    return {
      t: +o.t.toFixed(4),
      frame: Math.round(o.t * FPS),
      frameExact: +(o.t * FPS).toFixed(2),
      kind,
      strength: +(o.all / maxAll).toFixed(3),
      low: +o.low.toFixed(3),
      high: +o.high.toFixed(3),
      full: +o.full.toFixed(3),
      beat: +q.toFixed(2),
      gridErrorMs: Math.round((pos - q) * period * 1000),
    };
  });

  const beats = [];
  for (let n = Math.ceil(-drop / period); drop + n * period < DURATION; n++) {
    const t = drop + n * period;
    beats.push({
      n,
      bar: Math.floor(n / 4) + 1,
      beatInBar: (((n % 4) + 4) % 4) + 1,
      t: +t.toFixed(4),
      frame: Math.round(t * FPS),
      strength: +sample(drum, t).toFixed(3),
    });
  }

  // —— 逐帧能量包络（快起慢落），供雨雾/霓虹呼吸使用 ——
  const envelope = (sig, attack, release) => {
    const vals = [];
    for (let f = 0; f < TOTAL_FRAMES; f++) {
      const c = Math.round((f / FPS) * SR);
      const h = Math.round(SR / FPS / 2);
      let s = 0, n = 0;
      for (let i = c - h; i < c + h; i++) if (i >= 0 && i < sig.length) { s += sig[i] ** 2; n++; }
      vals.push(Math.sqrt(s / Math.max(1, n)));
    }
    const peak = [...vals].sort((a, b) => a - b)[Math.floor(vals.length * 0.985)];
    let e = 0;
    return vals.map((v) => {
      const x = Math.min(1, v / peak);
      e += (x - e) * (x > e ? attack : release);
      return +e.toFixed(3);
    });
  };

  // —— 低频抽离点：最后一记底鼓之后，低频能量跌破其 15% 且再没回来的时刻（音乐"走进室内"） ——
  const lowRms = (t) => {
    let e = 0, c = 0;
    for (let i = Math.round(t * SR); i < Math.min(lowSig.length, Math.round((t + 0.04) * SR)); i++) { e += lowSig[i] ** 2; c++; }
    return Math.sqrt(e / Math.max(1, c));
  };
  let peakLow = 0;
  for (let t = 0; t < DURATION - 0.05; t += 0.01) peakLow = Math.max(peakLow, lowRms(t));
  let lowEndRelease = DURATION;
  for (let t = DURATION - 0.05; t > 0 && lowRms(t) < peakLow * 0.15; t -= 0.01) lowEndRelease = t;

  const data = {
    source: 'public/bgm.mp3',
    generator: 'scripts/analyze-beats.mjs',
    fps: FPS,
    durationInFrames: TOTAL_FRAMES,
    bpm: +(60 / period).toFixed(3),
    beatPeriod: +period.toFixed(5),
    barPeriod: +(period * 4).toFixed(5),
    dropTime: +drop.toFixed(4),
    dropFrame: Math.round(drop * FPS),
    lowEndRelease: +lowEndRelease.toFixed(3),
    lowEndReleaseFrame: Math.round(lowEndRelease * FPS),
    hits,
    beats,
    env: {
      low: envelope(lowSig, 0.9, 0.25),
      high: envelope(highSig, 0.9, 0.3),
      full: envelope(pcm, 0.8, 0.25),
    },
  };
  fs.mkdirSync(path.dirname(OUTPUT), {recursive: true});
  const json = JSON.stringify(data, null, 1).replace(/\[\s+([\d.,\s-]+?)\s+\]/g, (_, s) => `[${s.replace(/\s+/g, '')}]`);
  fs.writeFileSync(OUTPUT, json + '\n');

  // —— 报告 ——
  console.log(`BPM ${data.bpm}  |  拍长 ${(period * 1000).toFixed(1)} ms  |  小节 ${(period * 4).toFixed(3)} s  |  drop @ ${drop.toFixed(3)} s = 第 ${data.dropFrame} 帧`);
  console.log(`低频抽离 @ ${data.lowEndRelease.toFixed(3)} s = 第 ${data.lowEndReleaseFrame} 帧`);
  console.log(`DP 追拍（独立校验）: ${tracked.map((t) => t.toFixed(2)).join(' ')}`);
  console.log('\n 时间(s)   帧   (精确)   类型       强度   low  high  full   拍位   网格误差');
  for (const h of hits) {
    console.log(
      `${h.t.toFixed(3).padStart(7)} ${String(h.frame).padStart(5)}  ${h.frameExact.toFixed(2).padStart(7)}   ${h.kind.padEnd(9)} ${h.strength.toFixed(2)}  ${h.low.toFixed(2)}  ${h.high.toFixed(2)}  ${h.full.toFixed(2)}  ${h.beat.toFixed(2).padStart(6)}  ${String(h.gridErrorMs).padStart(5)} ms`,
    );
  }
  console.log(`\n✔ ${path.relative(ROOT, OUTPUT)}`);
};

main();
