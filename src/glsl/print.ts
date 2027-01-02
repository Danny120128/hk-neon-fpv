import type {FontKey} from '../world/glyphs';

/**
 * 近景印刷字：店里的手写餐牌、玻璃告示、卷闸和后巷墙上的街招、巴士车身广告。
 * 全部是字库里的真字（有向距离场），每张纸都写得出一句完整的话。
 */
const MENU = ['菠蘿油', '凍檸茶', '叉燒飯', '西多士', '熱奶茶', '雲吞麵', '火腿通粉', '鴛鴦', '燒鵝飯', '蛋撻', '牛腩麵', '常餐', '白切雞', '咖啡', '乾炒牛河', '特餐'];
/** 大字四个排两行，底下一行小字 */
const BILLS: readonly (readonly [FontKey, string, FontKey, string])[] = [
  ['hei', '旺舖招租', 'hei', '即租即用'],
  ['hei', '免棚通渠', 'hei', '廿四小時'],
  ['kai', '今日特價', 'kai', '$38'],
  ['song', '參茸海味', 'round', '歡迎光臨'],
  ['round', '通宵營業', 'hei', '廿四小時'],
];
/** 车身两侧各一条、车尾一块 */
const COACH: readonly (readonly [FontKey, string])[] = [['song', '鐘錶珠寶金行'], ['song', '參茸海味藥行'], ['song', '麗都旅館']];

const index = new Map<string, number>();
const at = (font: FontKey, ch: string): number => {
  const k = `${font}:${ch}`;
  if (!index.has(k)) index.set(k, index.size);
  return index.get(k) as number;
};
const table = (rows: readonly (readonly [FontKey, string])[], n: number): string => {
  const out = rows.flatMap(([font, text]) => {
    const cs = [...text];
    if (cs.length > n) throw new Error(`印刷字超长：${text}`);
    return Array.from({length: n}, (_, i) => (i < cs.length ? at(font, cs[i]) : -1));
  });
  return `int[${out.length}](${out.join(', ')})`;
};
const lens = (rows: readonly (readonly [FontKey, string])[]): string => `int[${rows.length}](${rows.map(([, t]) => [...t].length).join(', ')})`;

const menu = MENU.map((t) => ['kai', t] as const);
const head = BILLS.map(([f, t]) => [f, t] as const);
const foot = BILLS.map(([, , f, t]) => [f, t] as const);
const T_MENU = table(menu, 4), T_HEAD = table(head, 4), T_FOOT = table(foot, 4), T_COACH = table(COACH, 6);

/** 登记顺序就是着色器里的字号（engine/city.ts 按它分配图集单元，填进 uPr） */
export const PRINT_GLYPHS: readonly (readonly [FontKey, string])[] = [...index.keys()].map((k) => k.split(/:(.*)/s).slice(0, 2) as [FontKey, string]);

export const PRINT = /* glsl */ `
uniform sampler2D uAtlas;
uniform float uPix;
uniform vec4 uPr[${PRINT_GLYPHS.length}];
const int MENUS = ${MENU.length}, BILLS = ${BILLS.length};
const int MENU[${MENU.length * 4}] = ${T_MENU};
const int MENU_N[${MENU.length}] = ${lens(menu)};
const int BILL[${BILLS.length * 4}] = ${T_HEAD};
const int FOOT[${BILLS.length * 4}] = ${T_FOOT};
const int FOOT_N[${BILLS.length}] = ${lens(foot)};
const int COACH[${COACH.length * 6}] = ${T_COACH};
const int COACH_N[${COACH.length}] = ${lens(COACH)};
/**
 * 第 k 个字在字面框 q（0..1，y 向上）处的墨量。
 * aa 是一个像素占多少个字宽：远到笔画分不清时，收成均匀的一片灰，不闪也不成格。
 */
float inkOf(int k, vec2 q, float aa) {
  vec2 b = abs(q - 0.5);
  if (k < 0 || max(b.x, b.y) > 0.60) return 0.0;
  vec4 r = uPr[k];
  float d = (textureLod(uAtlas, mix(r.xy, r.zw, clamp((q + 0.125) / 1.25, 0.0, 1.0)), 0.0).r - 0.5) * 0.28;
  return mix(smoothstep(-aa, aa, d), 0.36 * smoothstep(0.52 + aa, 0.46 - aa, max(b.x, b.y)), smoothstep(0.09, 0.22, aa));
}
/** 一道宽 w 的线，窄于一个像素时按比例变淡 */
float rule(float d, float w, float px) { return sat((w * 0.5 + px * 0.5 - abs(d)) / px) * min(1.0, w / px); }
/** 竖写一列。q 以列首顶端正中为原点（米），em 字高，step 字距 */
float inkColumn(int base, int n, vec2 q, float em, float gap, float aa) {
  int i = int(floor(-q.y / gap));
  if (i < 0 || i >= n || abs(q.x) > em * 0.6) return 0.0;
  return inkOf(MENU[base + i], vec2(q.x, q.y + (float(i) + 0.5) * gap) / em + 0.5, aa / em);
}
/** 街招一张：四个大字排两行，底下一行小字。p 是纸面坐标（米，左下角为原点），sz 纸的尺寸 */
float billInk(int b, vec2 p, vec2 sz, float aa) {
  float em = sz.x * 0.43, gap = sz.x * 0.445;
  vec2 q = vec2(p.x - sz.x * 0.5, sz.y - sz.x * 0.065 - p.y) / gap + vec2(1.0, 0.0);
  ivec2 c = ivec2(floor(q));
  float k = 0.0;
  if (c.x >= 0 && c.x < 2 && c.y >= 0 && c.y < 2) k = inkOf(BILL[b * 4 + c.y * 2 + c.x], vec2(fract(q.x) - 0.5, 0.5 - fract(q.y)) * gap / em + 0.5, aa / em);
  int n = FOOT_N[b];
  float fe = b == 2 ? sz.x * 0.34 : sz.x * 0.19, fg = fe * (b == 2 ? 0.66 : 1.04), top = sz.y - sz.x * 0.065 - gap * 2.0;
  vec2 f = vec2((p.x - sz.x * 0.5) / fg + float(n) * 0.5, p.y - top * 0.5);
  int j = int(floor(f.x));
  if (j >= 0 && j < n) k = max(k, inkOf(FOOT[b * 4 + j], vec2((fract(f.x) - 0.5) * fg, f.y) / fe + 0.5, aa / fe));
  return k;
}
`;
