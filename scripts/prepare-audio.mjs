#!/usr/bin/env node
/**
 * 解压仓库根目录的音频压缩包 → 截取前 15.0 秒 → public/bgm.mp3
 *
 * - 兼容 bgm.zip / bgm.m4a.zip / 任何 bgm*.zip（用户上传时文件名可能带双后缀）
 * - ZIP 解析用 Node 自带 zlib 完成，不依赖系统 unzip
 * - 只读取压缩包里的音频条目，跳过 __MACOSX 资源叉
 */
import {execFileSync, spawnSync} from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import zlib from 'node:zlib';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DURATION = 15.0;
const AUDIO_EXT = /\.(m4a|mp3|wav|aac|flac|ogg|aif|aiff)$/i;

const findZip = () => {
  const zips = fs.readdirSync(ROOT).filter((f) => /^bgm.*\.zip$/i.test(f));
  zips.sort((a, b) => a.length - b.length);
  return zips[0] ? path.join(ROOT, zips[0]) : null;
};

/** 最小 ZIP 读取器：走中央目录，支持 store / deflate。 */
const readZipEntries = (file) => {
  const buf = fs.readFileSync(file);
  let eocd = buf.length - 22;
  while (eocd >= 0 && buf.readUInt32LE(eocd) !== 0x06054b50) eocd--;
  if (eocd < 0) throw new Error(`${file} 不是有效的 ZIP`);
  const count = buf.readUInt16LE(eocd + 10);
  let p = buf.readUInt32LE(eocd + 16);
  const entries = [];
  for (let i = 0; i < count; i++) {
    if (buf.readUInt32LE(p) !== 0x02014b50) throw new Error('ZIP 中央目录损坏');
    const method = buf.readUInt16LE(p + 10);
    const cSize = buf.readUInt32LE(p + 20);
    const nameLen = buf.readUInt16LE(p + 28);
    const extraLen = buf.readUInt16LE(p + 30);
    const commentLen = buf.readUInt16LE(p + 32);
    const local = buf.readUInt32LE(p + 42);
    const name = buf.toString('utf8', p + 46, p + 46 + nameLen);
    entries.push({
      name,
      read: () => {
        const start = local + 30 + buf.readUInt16LE(local + 26) + buf.readUInt16LE(local + 28);
        const raw = buf.subarray(start, start + cSize);
        if (method === 0) return Buffer.from(raw);
        if (method === 8) return zlib.inflateRawSync(raw);
        throw new Error(`不支持的 ZIP 压缩方式 ${method}`);
      },
    });
    p += 46 + nameLen + extraLen + commentLen;
  }
  return entries;
};

const main = () => {
  if (spawnSync('ffmpeg', ['-version']).status !== 0) {
    throw new Error('找不到 ffmpeg，请先安装（Ubuntu: apt-get install -y ffmpeg）');
  }
  const zip = findZip();
  if (!zip) throw new Error('仓库根目录没有找到 bgm*.zip');
  const entry = readZipEntries(zip).find(
    (e) => AUDIO_EXT.test(e.name) && !e.name.startsWith('__MACOSX') && !path.basename(e.name).startsWith('._'),
  );
  if (!entry) throw new Error(`${path.basename(zip)} 里没有音频文件`);

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'hk-neon-bgm-'));
  // 只取扩展名，避免压缩包里的路径写到别处
  const src = path.join(tmpDir, `source${path.extname(entry.name).toLowerCase()}`);
  fs.writeFileSync(src, entry.read());

  const out = path.join(ROOT, 'public', 'bgm.mp3');
  fs.mkdirSync(path.dirname(out), {recursive: true});
  // -t 放在输出侧：按解码后的采样精确截到 15.000 s
  execFileSync('ffmpeg', [
    '-hide_banner', '-loglevel', 'error', '-y',
    '-i', src,
    '-map', '0:a:0', '-vn', '-map_metadata', '-1',
    '-t', DURATION.toFixed(3),
    '-ar', '48000', '-ac', '2',
    '-c:a', 'libmp3lame', '-b:a', '320k',
    out,
  ], {stdio: 'inherit'});
  fs.rmSync(tmpDir, {recursive: true, force: true});

  const dur = execFileSync('ffprobe', [
    '-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', out,
  ]).toString().trim();
  console.log(`✔ ${path.basename(zip)} → ${entry.name} → public/bgm.mp3 (${dur}s, 48 kHz / 320 kbps)`);
};

main();
