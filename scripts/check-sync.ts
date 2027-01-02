/**
 * 卡点自检：npm run check:sync [成片.mp4]
 *
 *  1. 运镜与灯光：镜头真正穿过横梁、巴士夹缝、竹棚、双塔，以及甩头转得最快的那一帧，离音频检测出的重拍差几帧；
 *     维港段 8 个八分音的天际线光波必须在命中帧当帧起步（0 帧误差）
 *  2. 画面：解码成片，量每一帧亮度、饱和度与高光的跃升，重拍处的最大跃升必须落在 ±1 帧内
 *
 * 障碍物的位置直接从场景的碰撞盒与车流方程取，不看航线关键帧表——表里写对了、场景没对上，这里会报出来。
 * 不给成片时只查第 1 项。
 */
import {spawnSync} from 'node:child_process';
import fs from 'node:fs';
import {cameraAt, positionAt} from '../src/film/path';
import {WAVES, waveIndex} from '../src/film/show';
import {FPS, FRAMES, SHUTTER, beatFrame} from '../src/film/timeline';
import {buildCentral} from '../src/world/central';
import {V3, clamp} from '../src/world/math';
import {buildCity} from '../src/world/street';
import {TRAFFIC, moverZ} from '../src/world/vehicles';
import {World} from '../src/world/world';

const w = new World();
buildCity(w);
buildCentral(w);

const dot = (a: V3, b: V3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
/** 某件事第一次成立的时刻，换算成画面里能看到它的那一帧 */
const first = (from: number, to: number, ok: (t: number) => boolean): number => {
  for (let t = from / FPS; t <= to / FPS; t += 1 / 1200) if (ok(t)) return Math.round(t * FPS + SHUTTER / 2);
  return NaN;
};
const boxes = (tag: string): {min: V3; max: V3}[] => w.colliders.filter((c) => c.tag === tag) as {min: V3; max: V3}[];

type Row = [name: string, beat: number, frame: number];
const moves: Row[] = [];

const pipe = boxes('pipe-bridge')[0];
moves.push(['钻过水管横梁', beatFrame(2.5), first(90, 130, (t) => positionAt(t)[0] < (pipe.min[0] + pipe.max[0]) / 2)]);
const buses = TRAFFIC.filter((m) => m.key === 'v:busA' || m.key === 'v:busB').slice(0, 2);
moves.push(['插进两辆巴士之间', beatFrame(5), first(145, 180, (t) => buses.every((m) => positionAt(t)[2] < moverZ(m, t) + m.half[2]))]);
const mouth = Math.max(...boxes('bamboo').map((b) => b.max[2]));
moves.push(['钻进竹棚', beatFrame(6.5), first(175, 205, (t) => positionAt(t)[2] < mouth)]);
const p270 = positionAt(beatFrame(10.5) / FPS);
const pair = boxes('tower').filter((b) => b.max[1] > 100 && b.min[2] < p270[2] + 12 && b.max[2] > p270[2] - 12 && Math.abs((b.min[0] + b.max[0]) / 2 - p270[0]) < 24);
moves.push(['侧身穿过双塔', beatFrame(10.5), first(250, 290, (t) => positionAt(t)[2] < pair.reduce((s, b) => s + (b.min[2] + b.max[2]) / 2 / pair.length, 0))]);

let fastest = {f: 0, v: 0};
for (let f = beatFrame(12); f < beatFrame(14.5); f++) {
  const v = Math.acos(clamp(dot(cameraAt((f - 0.5) / FPS).fwd, cameraAt((f + 0.5) / FPS).fwd), -1, 1));
  if (v > fastest.v) fastest = {f, v};
}
moves.push(['甩头转到最快', beatFrame(13), fastest.f]);

// 天际线光波：8 个八分音各起一道，命中帧的快门一打开就必须已经起步
const waves: Row[] = WAVES.map((_, i) => {
  const beat = beatFrame(13 + i / 2);
  return [`第 ${i + 1} 道光波起步（第 ${13 + i / 2} 拍）`, beat, first(beat - 9, beat + 9, (t) => waveIndex(t) >= i)];
});

let bad = 0;
const report = (title: string, rows: Row[], tol: number): void => {
  console.log(title);
  for (const [name, beat, frame] of rows) {
    const ok = Math.abs(frame - beat) <= tol;
    if (!ok) bad++;
    console.log(`  ${ok ? '✔' : '✘'} 重拍 f${beat}  ${name} f${frame}（${frame - beat >= 0 ? '+' : ''}${frame - beat}）`);
  }
};
report('运镜', moves, 2);
report('光波', waves, 0);

const file = process.argv[2];
if (file) {
  if (!fs.existsSync(file)) throw new Error(`找不到 ${file}`);
  const W = 96;
  const H = 54;
  const r = spawnSync(process.env.FFMPEG || 'ffmpeg', ['-v', 'error', '-i', file, '-map', '0:v:0', '-vf', `scale=${W}:${H}:flags=area,format=rgb24`, '-f', 'rawvideo', '-'], {maxBuffer: 1 << 28});
  if (r.status) throw new Error(String(r.stderr));
  const n = Math.floor(r.stdout.length / (W * H * 3));
  if (n !== FRAMES) throw new Error(`成片有 ${n} 帧，应为 ${FRAMES} 帧`);
  // 冲击量 = 平均亮度 + 平均饱和度 + 最亮 5% 的亮度，三者各有权重
  const energy = Array.from({length: n}, (_, i) => {
    const lum: number[] = [];
    let sat = 0;
    for (let k = i * W * H * 3; k < (i + 1) * W * H * 3; k += 3) {
      const [a, b, c] = [r.stdout[k], r.stdout[k + 1], r.stdout[k + 2]];
      lum.push(0.2126 * a + 0.7152 * b + 0.0722 * c);
      sat += Math.max(a, b, c) - Math.min(a, b, c);
    }
    const mean = lum.reduce((s, x) => s + x, 0) / lum.length;
    const top = lum.sort((x, y) => y - x).slice(0, lum.length / 20);
    return (0.5 * mean + (0.8 * sat) / lum.length + (0.4 * top.reduce((s, x) => s + x, 0)) / top.length) / 2.55;
  });
  const jump = energy.map((e, i) => (i ? e - energy[i - 1] : 0));
  const hits: [string, number][] = [
    ['色彩炸开', beatFrame(0)], ['二次涌出', beatFrame(1)], ['底鼓', beatFrame(2.5)], ['冲出巷口', beatFrame(4)], ['竹棚', beatFrame(6.5)],
    ['中环通电', beatFrame(8)], ['双塔', beatFrame(10.5)], ['九龙通电', beatFrame(12)], ['回望途中的底鼓', beatFrame(14.5)], ['终击·焰火', beatFrame(16)],
  ];
  const rest = jump.filter((_, i) => i > beatFrame(0) && i < beatFrame(16) + 14 && hits.every(([, b]) => Math.abs(i - b) > 2));
  const mean = rest.reduce((s, x) => s + x, 0) / rest.length;
  const sd = Math.sqrt(rest.reduce((s, x) => s + (x - mean) ** 2, 0) / rest.length);
  console.log(`画面 ${file}（重拍以外的帧：平均跃升 ${mean.toFixed(2)}，标准差 ${sd.toFixed(2)}）`);
  for (const [name, b] of hits) {
    let k = b - 3;
    for (let i = b - 3; i <= b + 3; i++) if (jump[i] > jump[k]) k = i;
    const ok = Math.abs(k - b) <= 1 && jump[k] > mean + 1.5 * sd;
    if (!ok) bad++;
    console.log(`  ${ok ? '✔' : '✘'} 重拍 f${b}  ${name}：最大跃升在 f${k}（${k - b >= 0 ? '+' : ''}${k - b}），${jump[k].toFixed(1)}，是平时波动的 ${((jump[k] - mean) / sd).toFixed(1)} 倍`);
  }
}
console.log(bad ? `✘ ${bad} 处没有卡准` : '✔ 全部卡在重拍上');
process.exit(bad ? 1 : 0);
