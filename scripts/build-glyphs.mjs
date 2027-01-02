#!/usr/bin/env node
/**
 * 霓虹招牌 / 路面标字 / 明信片用字 → 矢量轮廓数据 src/data/glyphs.json
 *
 * 产物已提交进仓库，渲染时不依赖任何系统字体；只有想新增招牌文字时才需要重跑本脚本。
 * 字体全部来自 npm 上的开源字体包（SIL OFL 1.1），只取用到的字，拍平成折线轮廓。
 * 运行时由 src/world/glyphs.ts 用代码把轮廓算成 SDF（有向距离场），没有任何图片贴图。
 */
import {execFileSync} from 'node:child_process';
import fs from 'node:fs';
import {createRequire} from 'node:module';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const CACHE = path.join(ROOT, 'node_modules', '.cache', 'hk-glyphs');
const OUT = path.join(ROOT, 'src', 'data', 'glyphs.json');

/** key: [npm 包, css 文件, 用到的字] */
const FONTS = {
  // 近似老香港"北魏真書"招牌的厚重书法体
  wei: ['reggae-one', 'index.css', '金龍大酒樓海鮮家鳳茶雲來店鴻運福藥房當押影院新光香港九夜冰室興記發財利和酒旺角上環中'],
  // 粗宋：金行、钟表、药材铺
  song: ['noto-serif-tc', '900.css', '鐘錶珠寶金行照相館書局參茸海味蛇王跌打裁縫藥旅麗都宮華香港維多利亞冰室'],
  // 港式粗黑：麻雀馆、面档、路面标字、车身、卷闸上的街招
  hei: ['chiron-hei-hk', '900.css', '麻雀耍樂雲吞麵電器眼鏡押士多車仔燒臘飯桌球望右左慢的巴站小停場尖沙咀碼頭中環旺角讓生果魚檔藥粥上香港維多利亞海霓虹夜雨滙豐交易廣置地TAXILOKRGHFSWBUPNE0123456789$.-舖招租即用免棚通渠廿四時'],
  // 圆体：单线灯管
  round: ['huninn', 'index.css', '茶餐廳冰室奶糖水甜品餅家酒吧髮型唱片魚蛋卡拉霓虹通宵營業歡迎光臨外賣雀夜OPENKTV24HRBACF'],
  // 复古海报体：大排档、戏院
  retro: ['wdxl-lubrifont-tc', 'index.css', '冰室粥麵專家大排檔涼茶煲仔飯戲院士多花店美食市場餐廳香港'],
  // 楷体：茶餐厅手写餐牌
  kai: ['lxgw-wenkai-tc', '700.css', '奶茶菠蘿油常餐蛋撻鴛鴦西多士凍檸熱今日特價咖啡通粉火腿元歡迎光臨請先付款0123456789$叉燒飯鵝雲吞麵牛腩白切雞乾炒河滷'],
  // 拉丁：手写体霓虹 / 明信片标题
  script: ['pacifico', 'index.css', 'HongKNihtBarCfeLuckySm'],
  // 拉丁：灯管体
  tube: ['tilt-neon', 'index.css', 'HOTELBARPN24SEAFDUMJGKVICYWX '],
};

const ensureCache = () => {
  const pkgs = Object.values(FONTS).map(([p]) => `@fontsource/${p}`);
  const wanted = ['fontkit', ...pkgs];
  if (wanted.every((p) => fs.existsSync(path.join(CACHE, 'node_modules', p)))) return;
  fs.mkdirSync(CACHE, {recursive: true});
  if (!fs.existsSync(path.join(CACHE, 'package.json'))) fs.writeFileSync(path.join(CACHE, 'package.json'), '{"private":true}');
  console.log('下载字体包（仅构建期使用）…');
  execFileSync('npm', ['install', '--no-audit', '--no-fund', '--silent', '--prefix', CACHE, ...wanted], {stdio: 'inherit'});
};

const parseRanges = (s) =>
  s.split(',').map((r) => {
    const m = r.trim().replace(/^U\+/i, '');
    if (m.includes('?')) return [parseInt(m.replace(/\?/g, '0'), 16), parseInt(m.replace(/\?/g, 'F'), 16)];
    const [a, b] = m.split('-');
    return [parseInt(a, 16), parseInt(b ?? a, 16)];
  });

const cssFaces = (pkgDir, cssFile) => {
  const css = fs.readFileSync(path.join(pkgDir, cssFile), 'utf8');
  return [...css.matchAll(/@font-face\s*{([^}]*)}/g)].map(([, body]) => ({
    file: path.join(pkgDir, body.match(/url\((\.\/files\/[^)]+?\.woff2)\)/)[1]),
    ranges: parseRanges(body.match(/unicode-range:\s*([^;]+);?/)?.[1] ?? 'U+0-10FFFF'),
  }));
};

const toCommands = (cmds) =>
  cmds.map(({command, args: a}) => {
    if (command === 'moveTo') return {type: 'M', x: a[0], y: a[1]};
    if (command === 'lineTo') return {type: 'L', x: a[0], y: a[1]};
    if (command === 'quadraticCurveTo') return {type: 'Q', x1: a[0], y1: a[1], x: a[2], y: a[3]};
    if (command === 'bezierCurveTo') return {type: 'C', x1: a[0], y1: a[1], x2: a[2], y2: a[3], x: a[4], y: a[5]};
    return {type: 'Z'};
  });

/** 贝塞尔拍平为折线（1000 单位/em，最大偏差约 1.5 单位） */
const flatten = (commands, scale) => {
  const contours = [];
  let cur = null;
  let x = 0, y = 0;
  const push = (px, py) => {
    const q = [Math.round(px * scale), Math.round(py * scale)];
    const last = cur[cur.length - 1];
    if (!last || last[0] !== q[0] || last[1] !== q[1]) cur.push(q);
  };
  for (const c of commands) {
    if (c.type === 'M') { cur = []; contours.push(cur); push(c.x, c.y); }
    else if (c.type === 'L') push(c.x, c.y);
    else if (c.type === 'Q' || c.type === 'C') {
      const P = c.type === 'Q'
        ? (t) => [(1 - t) ** 2 * x + 2 * (1 - t) * t * c.x1 + t * t * c.x, (1 - t) ** 2 * y + 2 * (1 - t) * t * c.y1 + t * t * c.y]
        : (t) => [
            (1 - t) ** 3 * x + 3 * (1 - t) ** 2 * t * c.x1 + 3 * (1 - t) * t * t * c.x2 + t ** 3 * c.x,
            (1 - t) ** 3 * y + 3 * (1 - t) ** 2 * t * c.y1 + 3 * (1 - t) * t * t * c.y2 + t ** 3 * c.y,
          ];
      const len = (Math.hypot(c.x1 - x, c.y1 - y) + Math.hypot(c.x - (c.x2 ?? c.x1), c.y - (c.y2 ?? c.y1))) * scale;
      const n = Math.max(2, Math.min(10, Math.ceil(Math.sqrt(len) / 2.6)));
      for (let i = 1; i <= n; i++) push(...P(i / n));
    }
    if (c.type !== 'Z') { x = c.x; y = c.y; }
  }
  return contours.filter((c) => c.length > 2);
};

const main = () => {
  ensureCache();
  const require = createRequire(path.join(CACHE, 'package.json'));
  const fontkit = require('fontkit');
  const out = {license: 'Glyph outlines derived from SIL OFL 1.1 fonts, see README', fonts: {}, glyphs: {}};
  let points = 0;
  for (const [key, [pkg, css, chars]] of Object.entries(FONTS)) {
    const dir = path.join(CACHE, 'node_modules', '@fontsource', pkg);
    const faces = cssFaces(dir, css);
    const cache = new Map();
    const missing = [];
    out.fonts[key] = `@fontsource/${pkg}`;
    for (const ch of new Set(chars)) {
      const cp = ch.codePointAt(0);
      let found = null;
      for (const f of faces) {
        if (!f.ranges.some(([a, b]) => cp >= a && cp <= b)) continue;
        if (!cache.has(f.file)) cache.set(f.file, fontkit.create(fs.readFileSync(f.file)));
        const font = cache.get(f.file);
        if (!font.hasGlyphForCodePoint(cp)) continue;
        found = [font, font.glyphForCodePoint(cp)];
        break;
      }
      if (!found) { missing.push(ch); continue; }
      const [font, g] = found;
      const scale = 1000 / font.unitsPerEm;
      const contours = flatten(toCommands(g.path.commands), scale);
      points += contours.reduce((a, c) => a + c.length, 0);
      out.glyphs[`${key}:${ch}`] = {
        w: Math.round(g.advanceWidth * scale),
        // 每条轮廓：首点绝对坐标 + 逐点增量，压缩体积
        c: contours.map((c) => c.flatMap(([px, py], i) => (i ? [px - c[i - 1][0], py - c[i - 1][1]] : [px, py]))),
      };
    }
    console.log(`${key.padEnd(7)} ${pkg.padEnd(20)} ${new Set(chars).size - missing.length} 字${missing.length ? `  缺字: ${missing.join('')}` : ''}`);
  }
  fs.mkdirSync(path.dirname(OUT), {recursive: true});
  fs.writeFileSync(OUT, JSON.stringify(out));
  console.log(`✔ ${path.relative(ROOT, OUT)}  ${Object.keys(out.glyphs).length} 个字形 / ${points} 点 / ${(fs.statSync(OUT).size / 1024).toFixed(0)} KB`);
};

main();
