#!/usr/bin/env python3
"""从开源字体提取霓虹灯管走线，写进 assets/glyphs.json（已入库，平时不用重跑）。

  python -m venv E && E/bin/pip install shapely scikit-image fonttools numpy && E/bin/python film60/assets/glyphs.py
o：笔画轮廓向内缩一圈，得到沿边缘的双线灯管；s：笔画骨架，得到单线灯管。坐标以字框边长 1000 为单位，左下角为原点。
字体经 Google Fonts 接口按需取字，全部是 SIL OFL 许可：Noto Sans TC、Noto Serif TC、LXGW WenKai TC、Yuji Boku、Huninn。
"""
import io, json, math, re, sys, urllib.parse, urllib.request
from pathlib import Path
import numpy as np
from fontTools.pens.recordingPen import DecomposingRecordingPen
from fontTools.ttLib import TTFont
from shapely.geometry import LineString, Point, Polygon
from shapely.ops import unary_union
from skimage.draw import polygon2mask
from skimage.morphology import skeletonize

HERE = Path(__file__).resolve().parent; sys.path.insert(0, str(HERE.parent / 'scene'))
from signs import SIGNS
# 代号: (Google Fonts 名称, 字重, 边线内缩, 加粗)；某个字体缺字时用思源黑体补
FONTS = {'hei': ('Noto Sans TC', 900, 0.030, 0), 'song': ('Noto Serif TC', 900, 0.022, 0.006), 'kai': ('LXGW WenKai TC', 700, 0.024, 0.008), 'boku': ('Yuji Boku', 400, 0.024, 0.010), 'yuan': ('Huninn', 400, 0.024, 0.006)}


def font(name, weight, chars):
    get = lambda u: urllib.request.urlopen(urllib.request.Request(u, headers={'User-Agent': 'film60-asset-fetch'}), timeout=60).read()
    css = get('https://fonts.googleapis.com/css?' + urllib.parse.urlencode({'family': f'{name}:{weight}', 'text': chars})).decode()
    return TTFont(io.BytesIO(get(re.search(r'url\((https://fonts\.gstatic\.com/[^)]+)\)', css)[1])))


def shape(f, ch):
    """字形 → 多边形（字框边长 1）。"""
    gs, up = f.getGlyphSet(), f['head'].unitsPerEm; pen = DecomposingRecordingPen(gs); gs[f.getBestCmap()[ord(ch)]].draw(pen); rings, cur = [], []
    for op, a in pen.value:
        if op == 'moveTo':
            cur = [a[0]]
        elif op == 'lineTo':
            cur.append(a[0])
        elif op in ('qCurveTo', 'curveTo'):
            p = [cur[-1], *a]
            if op == 'qCurveTo':  # TrueType 二次曲线：相邻控制点之间有隐含的端点
                q = [p[0]]
                for i in range(1, len(p) - 1):
                    q += [p[i], p[i + 1] if i == len(p) - 2 else ((p[i][0] + p[i + 1][0]) / 2, (p[i][1] + p[i + 1][1]) / 2)]
                for i in range(0, len(q) - 2, 2):
                    cur += [tuple((1 - t) ** 2 * q[i][k] + 2 * t * (1 - t) * q[i + 1][k] + t * t * q[i + 2][k] for k in (0, 1)) for t in np.linspace(0, 1, 9)[1:]]
            else:
                cur += [tuple((1 - t) ** 3 * p[0][k] + 3 * t * (1 - t) ** 2 * p[1][k] + 3 * t * t * (1 - t) * p[2][k] + t ** 3 * p[3][k] for k in (0, 1)) for t in np.linspace(0, 1, 13)[1:]]
        elif op in ('closePath', 'endPath') and len(cur) > 2:
            rings.append(np.array(cur) / up)
    # 非零环绕：外轮廓与内孔方向相反
    area = lambda r: 0.5 * np.sum(r[:, 0] * np.roll(r[:, 1], -1) - np.roll(r[:, 0], -1) * r[:, 1])
    big = max(rings, key=lambda r: abs(area(r))); s = np.sign(area(big))
    solid = unary_union([Polygon(r).buffer(0) for r in rings if np.sign(area(r)) == s]); hole = [Polygon(r).buffer(0) for r in rings if np.sign(area(r)) != s]
    return solid.difference(unary_union(hole)) if hole else solid, gs[f.getBestCmap()[ord(ch)]].width / up


def parts(g):
    return [p for p in getattr(g, 'geoms', [g]) if p.geom_type == 'Polygon' and not p.is_empty]


def smooth(p, closed, step=0.022, turns=2):
    """等距重采样再轻微抹圆：灯管是弯出来的，没有尖角。"""
    l = LineString(p); n = max(3, round(l.length / step)); q = np.array([l.interpolate(t, normalized=True).coords[0] for t in np.linspace(0, 1, n + 1)])
    q = q[:-1] if closed else q
    for _ in range(turns):
        m = (np.roll(q, 1, 0) + 2 * q + np.roll(q, -1, 0)) / 4
        if not closed:
            m[0], m[-1] = q[0], q[-1]
        q = m
    return np.vstack([q, q[:1]]) if closed else q


def edges(g, inset):
    out = []
    for p in parts(g.buffer(-inset, join_style=1)):
        for r in (p.exterior, *p.interiors):
            if r.length > 0.16:
                out.append(smooth(np.array(r.coords), True))
    for p in parts(g.difference(g.buffer(-inset).buffer(inset * 1.3))):  # 细横画缩没了，改用单线
        if p.area > 0.0012 and p.length > 0.20:
            out += [l for l in spine(p) if LineString(l).length > 0.09]
    return out


def spine(g, n=420):
    """骨架：栅格化后细化，再从端点和岔口出发把像素连成线。"""
    off = 0.15; m = np.zeros((n, n), bool); k = (n - 1) / (1 + 2 * off)
    for p in parts(g):
        q = polygon2mask((n, n), (np.array(p.exterior.coords) + off) * k)
        for h in p.interiors:
            q &= ~polygon2mask((n, n), (np.array(h.coords) + off) * k)
        m |= q
    pts = set(map(tuple, np.argwhere(skeletonize(m)))); near = lambda a: [(a[0] + i, a[1] + j) for i in (-1, 0, 1) for j in (-1, 0, 1) if (i or j) and (a[0] + i, a[1] + j) in pts]
    deg = {p: len(near(p)) for p in pts}; node = {p for p in pts if deg[p] != 2}; used, lines = set(), []
    for s in sorted(node) + sorted(pts):
        for t in near(s):
            if frozenset((s, t)) in used or (s not in node and s in {q for l in lines for q in l}):
                continue
            path = [s, t]; used.add(frozenset((s, t)))
            while path[-1] not in node:
                nx = [q for q in near(path[-1]) if frozenset((path[-1], q)) not in used and q != path[-2]]
                if not nx:
                    break
                used.add(frozenset((path[-1], nx[0]))); path.append(nx[0])
            lines.append(path)
    # 合并岔口：同一岔口处方向最顺的两段接成一根灯管
    lines = [np.array(l, float) / k - off for l in lines if len(l) > 2]; join = True
    end = lambda l, e: (l[0], l[0] - l[min(12, len(l) - 1)]) if e == 0 else (l[-1], l[-1] - l[-min(13, len(l))])
    while join:
        join, best = False, (0.80, None)
        for i in range(len(lines)):
            for j in range(i):
                for a in (0, 1):
                    for b in (0, 1):
                        (p, u), (q, v) = end(lines[i], a), end(lines[j], b)
                        if np.linalg.norm(p - q) < 0.016:
                            c = -np.dot(u, v) / (np.linalg.norm(u) * np.linalg.norm(v) + 1e-9)
                            if c > best[0]:
                                best = (c, (i, j, a, b))
        if best[1]:
            i, j, a, b = best[1]; A = lines[i][::-1] if a == 0 else lines[i]; B = lines[j] if b == 0 else lines[j][::-1]
            lines = [l for q, l in enumerate(lines) if q not in (i, j)] + [np.vstack([A, B])]; join = True
    out = []
    for l in lines:
        L = LineString(l).length
        if L > 0.055:
            c = np.linalg.norm(l[0] - l[-1]) < 0.012 and L > 0.3; out.append(smooth(l, c, 0.022, 4))
    return out


if __name__ == '__main__':
    need = {}
    for s in SIGNS.values():
        need.setdefault(s['font'], set()).update(s['text'])
    back = font('Noto Sans TC', 900, ''.join(sorted(set().union(*need.values())))); data = {}
    for k, chars in need.items():
        name, w, inset, fat = FONTS[k]; f = font(name, w, ''.join(sorted(chars))); data[k] = {}
        for ch in sorted(chars):
            ok = ord(ch) in f.getBestCmap(); g, adv = shape(f if ok else back, ch); g = g.buffer(fat) if fat else g
            if not ok:
                print('  ', name, '缺', ch, '用思源黑体')
            data[k][ch] = {'w': round(adv * 1000), 'o': [np.round(q * 1000).astype(int).ravel().tolist() for q in edges(g, inset)], 's': [np.round(q * 1000).astype(int).ravel().tolist() for q in spine(g)]}
        print(k, name, len(chars), '字')
    p = HERE / 'glyphs.json'; p.write_text(json.dumps(data, ensure_ascii=False, separators=(',', ':')), encoding='utf-8'); print(p, round(p.stat().st_size / 1e3), 'KB')
