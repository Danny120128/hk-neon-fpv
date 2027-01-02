import {execFileSync} from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
export const rel = (p) => path.relative(ROOT, p) || '.';

/** RES=1080p（默认）| 4k | 1440p | 720p | 宽x高 */
export const resolution = (def = '1080p') => {
  const v = String(process.env.RES || process.env.REMOTION_RES || def).trim().toLowerCase();
  const table = {'4k': [3840, 2160], uhd: [3840, 2160], '2160p': [3840, 2160], '1440p': [2560, 1440], '1080p': [1920, 1080], '720p': [1280, 720], '540p': [960, 540]};
  const m = /^(\d+)x(\d+)$/.exec(v);
  const [width, height] = table[v] ?? (m ? [Number(m[1]), Number(m[2])] : []);
  if (!width || width % 2 || height % 2) throw new Error(`无法识别 RES=${v}（可用 1080p / 4k / 1440p / 720p / 宽x高，且必须是偶数）`);
  if (Math.abs(width / height - 16 / 9) > 0.01) throw new Error(`本片是 16:9，RES=${v} 比例不对`);
  return {width, height, label: table[v] ? (height === 2160 ? '4k' : `${height}p`) : `${width}x${height}`};
};

/** SAMPLES=20,40 → 常规 / 高速爆点子帧数 */
export const samples = (base, max) => {
  const v = process.env.SAMPLES;
  if (!v) return {base, max};
  const [a, b = a] = v.split(',').map(Number);
  if (!(a >= 1) || !(b >= a)) throw new Error(`SAMPLES=${v} 不合法，写法如 SAMPLES=20,40`);
  return {base: Math.round(a), max: Math.round(b)};
};

const smi = (fields, unit = '') => {
  try {
    return execFileSync('nvidia-smi', [`--query-gpu=${fields}`, `--format=csv,noheader${unit}`], {encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore']}).trim().split('\n')[0] || null;
  } catch {
    return null;
  }
};
export const nvidia = () => smi('name,driver_version,memory.total');
/** 第一张卡的空闲显存（MB）；读不到返回 null */
export const vramFree = () => Number(smi('memory.free', ',nounits')) || null;

/** 还能用多少内存（MB）。容器里 os.freemem() 报的是宿主机的，真正的上限在 cgroup 里 */
export const memoryFree = () => {
  const read = (f) => {
    try {
      return fs.readFileSync(f, 'utf8').trim();
    } catch {
      return '';
    }
  };
  const host = Number(/MemAvailable:\s+(\d+)/.exec(read('/proc/meminfo'))?.[1]) / 1024 || os.freemem() / 2 ** 20;
  for (const [max, now, stat] of [
    ['/sys/fs/cgroup/memory.max', '/sys/fs/cgroup/memory.current', '/sys/fs/cgroup/memory.stat'],
    ['/sys/fs/cgroup/memory/memory.limit_in_bytes', '/sys/fs/cgroup/memory/memory.usage_in_bytes', '/sys/fs/cgroup/memory/memory.stat'],
  ]) {
    const limit = Number(read(max)); // 没设上限时写的是 "max"，或一个大得离谱的数
    if (!(limit > 0) || limit > 2 ** 50) continue;
    // 文件缓存随时可以让出来，不算占用
    const cache = Number(/^(?:total_)?inactive_file (\d+)/m.exec(read(stat))?.[1] ?? 0);
    return Math.min(host, (limit - Number(read(now)) + cache) / 2 ** 20);
  }
  return host;
};

/** BROWSER 指定优先；其次用沙箱预装的 Chromium；都没有就让 Remotion 自己下载 */
export const localBrowser = () => {
  for (const p of [process.env.BROWSER_EXECUTABLE, '/opt/pw-browsers/chromium_headless_shell']) if (p && fs.existsSync(p)) return p;
  return null;
};

export const ffmpeg = () => process.env.FFMPEG || 'ffmpeg';
export const ffprobe = () => process.env.FFPROBE || 'ffprobe';
export const human = (s) => (s < 90 ? `${s.toFixed(1)} 秒` : `${Math.floor(s / 60)} 分 ${Math.round(s % 60)} 秒`);
