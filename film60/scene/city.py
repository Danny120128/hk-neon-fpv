"""第四、五幕的城市：真实位置、真实轮廓的中环与维港两岸，配夜间立面。

楼群来自城市图和政府图幅的几何；窗、层灯、塔冠灯由材质按每栋楼的随机数生成，不用白天的照片贴图。
近景的汇丰、渣打、中银、国金、长江集团中心用视差室内，远处的楼用便宜的窗格。
"""
import numpy as np
from kit import *
from neon import beams, mesh, rust
from rooms import interior
from signs import *
from world import *

COOL, WARM = (0.80, 0.92, 1.0, 1), (1.0, 0.70, 0.38, 1)


def lit_only(m):
    """自发光不参与漫反射和雾的照明（交给面光），画面干净。"""
    lp = m.n('ShaderNodeLightPath'); return m.math('SUBTRACT', 1.0, m.math('MAXIMUM', lp.outputs['Is Diffuse Ray'], lp.outputs['Is Volume Scatter Ray']))


def rand(m, *v):
    """若干个 0–1 随机数，由传进来的坐标决定。"""
    return m.split(m.n('ShaderNodeTexWhiteNoise', Vector=m.n('ShaderNodeCombineXYZ', **{k: q for k, q in zip('XYZ', v)}).outputs[0]).outputs['Color'])


def skyline(name, k=2.9):
    """远处楼群：每栋的层高、开间、亮灯比例、色温、塔冠灯都不同。属性 base/top/rnd/kind 按栋写在面上。"""
    m = Mat(name); M = m.math; at = lambda n: m.n('ShaderNodeAttribute', {'attribute_name': n}).outputs['Fac']; base, top, rnd, kind = at('base'), at('top'), at('rnd'), at('kind')
    g = m.n('ShaderNodeNewGeometry'); p, n = g.outputs['Position'], g.outputs['True Normal']; t = m.vec('NORMALIZE', m.vec('CROSS_PRODUCT', (0, 0, 1), n)); nz = M('ABSOLUTE', m.split(n)[2]); wall = M('LESS_THAN', nz, 0.6)
    a, b = rand(m, M('MULTIPLY', rnd, 913.0), 1.5, 0.5), rand(m, M('MULTIPLY', rnd, 517.0), 7.5, 0.5)
    h, w = m.mix(kind, 2.95, M('ADD', 3.6, M('MULTIPLY', a[0], 0.7)), 'FLOAT'), m.mix(kind, M('ADD', 1.7, a[1]), M('ADD', 1.4, M('MULTIPLY', a[1], 1.8)), 'FLOAT')
    u, v = M('ADD', m.vec('DOT_PRODUCT', p, t), M('MULTIPLY', rnd, 60.0)), M('SUBTRACT', m.split(p)[2], base); cu, cv = M('FLOOR', M('DIVIDE', u, w)), M('FLOOR', M('DIVIDE', v, h)); fu, fv = M('FRACT', M('DIVIDE', u, w)), M('FRACT', M('DIVIDE', v, h))
    band = m.mix(M('GREATER_THAN', a[2], 0.6), 0.09, 0.02, 'FLOAT')  # 有的楼是横向长条窗
    glass = M('MULTIPLY', M('MULTIPLY', M('GREATER_THAN', fu, band), M('LESS_THAN', fu, M('SUBTRACT', 1.0, band))), M('MULTIPLY', M('GREATER_THAN', fv, 0.24), M('LESS_THAN', fv, 0.84)))
    side = M('FLOOR', M('ADD', M('MULTIPLY', m.split(n)[0], 2.6), 0.5)); room = M('FLOOR', M('DIVIDE', cu, m.mix(kind, 2.0, 4.0, 'FLOAT'))); r = rand(m, room, cv, M('ADD', M('MULTIPLY', rnd, 331.0), side)); fl = rand(m, cv, M('MULTIPLY', rnd, 77.0), 3.0)[0]
    share = m.mix(kind, M('ADD', 0.16, M('MULTIPLY', b[0], 0.26)), M('ADD', 0.10, M('MULTIPLY', b[0], 0.52)), 'FLOAT'); share = M('MULTIPLY', share, m.mix(kind, 1.0, m.ramp(fl, 0.25, 0.85, 0.15, 1.9), 'FLOAT')); on = M('LESS_THAN', r[0], share)
    level = M('MULTIPLY', M('ADD', 0.22, M('MULTIPLY', M('MULTIPLY', r[1], r[1]), 1.7)), m.mix(kind, 0.8, m.ramp(fv, 0.2, 0.9, 0.45, 1.25), 'FLOAT'))
    tone = m.mix(m.mix(kind, M('GREATER_THAN', r[2], 0.55), m.ramp(M('ADD', M('MULTIPLY', b[1], 0.8), M('MULTIPLY', r[2], 0.2)), 0.2, 0.8), 'FLOAT'), WARM, COOL)
    win = m.vec('SCALE', tone, Scale=M('MULTIPLY', M('MULTIPLY', on, level), M('MULTIPLY', glass, k)))
    # 塔冠灯：高楼里三分之一有，颜色按栋随机；裙楼铺面更亮；街灯把低处墙面染暖
    H = M('SUBTRACT', top, base); hue = m.n('ShaderNodeHueSaturation', Hue=b[2], Saturation=1.0, Value=1.0, Color=(1.0, 0.08, 0.05, 1)).outputs[0]; hue = m.mix(M('LESS_THAN', b[1], 0.55), hue, COOL)
    crown = M('MULTIPLY', M('MULTIPLY', M('GREATER_THAN', v, M('SUBTRACT', H, M('ADD', 2.0, M('MULTIPLY', a[0], 5.0)))), M('GREATER_THAN', H, 70.0)), M('MULTIPLY', M('GREATER_THAN', a[1], 0.62), wall)); win = m.vec('ADD', win, m.vec('SCALE', hue, Scale=M('MULTIPLY', crown, 1.1)))
    # 灯饰外墙：海旁一部分写字楼整面竖向灯带，颜色沿高度渐变、随时间缓慢流动
    t0 = m.n('ShaderNodeValue', {'label': '时间', 'name': '时间'}).outputs[0]; CLOCKS.append(m.m); led = M('MULTIPLY', M('MULTIPLY', M('GREATER_THAN', at('led'), 0.5), wall), M('LESS_THAN', M('FRACT', M('DIVIDE', u, M('ADD', 3.2, M('MULTIPLY', a[1], 3.0)))), 0.16)); flow = M('ADD', M('ADD', b[2], M('DIVIDE', v, 420.0)), M('MULTIPLY', t0, 0.03))
    pulse = M('ADD', 0.55, M('MULTIPLY', M('SINE', M('ADD', M('DIVIDE', v, 14.0), M('MULTIPLY', t0, -2.2))), 0.45)); win = m.vec('ADD', win, m.vec('SCALE', m.n('ShaderNodeHueSaturation', Hue=M('FRACT', flow), Saturation=1.0, Value=1.0, Color=(1.0, 0.06, 0.10, 1)).outputs[0], Scale=M('MULTIPLY', led, M('MULTIPLY', pulse, 3.4))))
    street = M('MULTIPLY', M('EXPONENT', M('MULTIPLY', M('MAXIMUM', v, 0.0), -0.05)), M('ADD', 0.012, M('MULTIPLY', M('MULTIPLY', r[1], M('LESS_THAN', v, 9.0)), 0.30))); win = m.vec('ADD', win, m.vec('SCALE', (1.0, 0.62, 0.30, 1), Scale=street))
    haze = m.vec('SCALE', (0.30, 0.42, 0.62, 1), Scale=0.0028)  # 城市漫光：没开灯的墙面也能看出轮廓
    e = m.vec('ADD', m.vec('SCALE', win, Scale=wall), haze); tint = m.mix(a[2], (0.035, 0.037, 0.042, 1), (0.075, 0.068, 0.058, 1))
    m.set(m.out, 'Surface', m.n('ShaderNodeBsdfPrincipled', Base_Color=m.mix(M('MULTIPLY', glass, wall), tint, (0.010, 0.013, 0.018, 1)), Roughness=m.mix(M('MULTIPLY', glass, wall), 0.55, 0.10, 'FLOAT'), Emission_Color=e, Emission_Strength=lit_only(m)).outputs[0])
    m.m.cycles.emission_sampling = 'NONE'
    return m.m


def curtain(name, w, h, share, k, frame=(0.20, 0.21, 0.23), glass=(0.006, 0.009, 0.014), fin=0.07, sill=0.22, span=2, tone=None, crown=None, dots=None):
    """近景玻璃幕墙：视差办公室 + 竖梃 + 层间板。span 是一间房占几格窗；crown=(起始标高, 强度) 塔冠泛光；dots=(横距, 竖距, 强度) 点阵灯。"""
    m = Mat(name); M = m.math; room, r, _ = interior(m, w * span, h, 6.0, office=True); g = m.n('ShaderNodeNewGeometry'); p, n = g.outputs['Position'], g.outputs['True Normal']; t = m.vec('NORMALIZE', m.vec('CROSS_PRODUCT', (0, 0, 1), n))
    base = m.n('ShaderNodeAttribute', {'attribute_name': 'base'}).outputs['Fac']; z = m.split(p)[2]; u, v = m.vec('DOT_PRODUCT', p, t), M('SUBTRACT', z, base); fu, fv = M('FRACT', M('DIVIDE', u, w)), M('FRACT', M('DIVIDE', v, h)); wall = M('LESS_THAN', M('ABSOLUTE', m.split(n)[2]), 0.75)
    pane = M('MULTIPLY', M('MULTIPLY', M('GREATER_THAN', fu, fin), M('LESS_THAN', fu, 1 - fin)), M('MULTIPLY', M('GREATER_THAN', fv, sill), wall)); on = M('LESS_THAN', r[0], M('MULTIPLY', share, m.ramp(r[3], 0.2, 0.85, 0.2, 1.8))); level = M('ADD', 0.35, M('MULTIPLY', M('MULTIPLY', r[1], r[1]), 1.3))
    room = m.vec('MULTIPLY', room, (*tone, 1)) if tone else room; e = m.vec('SCALE', room, Scale=M('MULTIPLY', M('MULTIPLY', pane, on), M('MULTIPLY', level, k)))
    if crown:
        up = m.ramp(z, crown[0], crown[0] + crown[2]); e = m.vec('ADD', e, m.vec('SCALE', (0.86, 0.94, 1.0, 1), Scale=M('MULTIPLY', up, M('MULTIPLY', crown[1], M('ADD', 0.25, M('MULTIPLY', M('SUBTRACT', 1.0, pane), 0.9))))))
    if dots:
        q = lambda x, s: M('ABSOLUTE', M('MULTIPLY', M('SUBTRACT', M('FRACT', M('DIVIDE', x, s)), 0.5), s)); d = M('SQRT', M('ADD', M('POWER', q(u, dots[0]), 2.0), M('POWER', q(v, dots[1]), 2.0))); e = m.vec('ADD', e, m.vec('SCALE', (0.90, 0.96, 1.0, 1), Scale=M('MULTIPLY', M('MULTIPLY', m.ramp(d, 0.42, 0.16), wall), dots[2])))
    e = m.vec('ADD', e, m.vec('SCALE', (0.30, 0.42, 0.62, 1), Scale=0.0022)); wave = m.n('ShaderNodeBump', Strength=0.05, Distance=0.3, Height=m.n('ShaderNodeTexNoise', Vector=p, Scale=0.35, Detail=1.0).outputs[0]).outputs[0]
    m.set(m.out, 'Surface', m.n('ShaderNodeBsdfPrincipled', Base_Color=m.mix(pane, (*frame, 1), (*glass, 1)), Metallic=m.mix(pane, 0.7, 0.0, 'FLOAT'), Roughness=m.mix(pane, 0.34, 0.035, 'FLOAT'), IOR=1.65, Normal=wave, Emission_Color=e, Emission_Strength=lit_only(m)).outputs[0])
    m.m.cycles.emission_sampling = 'NONE'
    return m.m


# ── 楼群 ─────────────────────────────────────────────────────────
def group(name, v, f, bid, mat, base=None, top=None, seed=1):
    """一批楼并成一个网格；bid 是每个三角形的栋号。"""
    n = bid.max() + 1; z = v[f][:, :, 2]; b, t = np.full(n, 1e9), np.full(n, -1e9); np.minimum.at(b, bid, z.min(1)); np.maximum.at(t, bid, z.max(1)); b = b if base is None else base; t = t if top is None else top
    lo, hi = np.full((n, 2), 1e9), np.full((n, 2), -1e9)
    for k in range(2):
        np.minimum.at(lo[:, k], bid, v[f][:, :, k].min(1)); np.maximum.at(hi[:, k], bid, v[f][:, :, k].max(1))
    c = (lo + hi) / 2; H = t - b; rnd = np.random.default_rng(seed).random(n)
    kind = ((c[:, 1] < 330) & (c[:, 0] > -3300) & (c[:, 1] > -900) & (H > 45) & (rnd > 0.12)) | (rnd > 0.90)  # 港岛海旁多是写字楼，山边和九龙多是住宅
    led = kind & (H > 80) & (c[:, 1] < 160) & (c[:, 1] > -1000) & (np.random.default_rng(seed + 1).random(n) < 0.30)
    return link(bpy.data.objects.new(name, mesh(name, v, f, [mat], False, attr={k: ('FACE', a[bid]) for k, a in (('base', b), ('top', t), ('rnd', rnd), ('kind', kind.astype(float)), ('led', led.astype(float)))})))


def compact(v, f):
    u, i = np.unique(f.ravel(), return_inverse=True)
    return v[u], i.reshape(f.shape)


def gov(name):
    g = np.load(ASSETS / 'gov' / f'{name}.npz'); v = g['v'] / 100 + g['origin']; return xyz(v[:, 0], v[:, 1], v[:, 2]), g['f'].astype(np.int64), g['b'].astype(np.int64), [str(n) for n in g['name']]


def near(c, key, r):
    return np.hypot(c[:, 0] - SITES[key][0], c[:, 1] - SITES[key][1]) < r


def buildings():
    """城市图里除近景地标以外的全部楼，外加政府图幅两批。"""
    Z = np.load(CACHE / 'models/harbour_map/ready.npz'); T, ids = Z['house'], Z['house_id']; n = ids.max() + 1; c = np.zeros((n, 2)); w = np.bincount(ids)
    for k in range(2):
        c[:, k] = np.bincount(ids, T[:, :, k].mean(1)) / w
    e, nn = E0 - c[:, 0], N0 - c[:, 1]; drop = (e > 833745) & (e < 834495) & (nn > 816195) & (nn < 816900); H = Z['roof'] - Z['base']
    for key, r in (('ifc2', 40), ('ifc1', 40), ('icc', 60), ('hsbc', 30), ('boc', 35), ('stanchart', 20), ('chater', 30), ('georges', 22), ('ckc', 28)):
        drop |= near(c, key, r)
    v2, f2, b2, names2 = gov('west_kowloon')
    for i in range(b2.max() + 1):
        q = v2[f2[b2 == i]].reshape(-1, 3); drop |= (c[:, 0] > q[:, 0].min() - 5) & (c[:, 0] < q[:, 0].max() + 5) & (c[:, 1] > q[:, 1].min() - 5) & (c[:, 1] < q[:, 1].max() + 5)
    drop |= (np.abs(c[:, 0]) > 5200) | (c[:, 1] > 2600) | (c[:, 1] < -5200)  # 镜头看不到的远处
    # 旧街和小巷占的地方：离开街道以后才让原来的楼出现
    o, d = STREET_END - STREET_DIR * STREET_LEN, STREET_DIR; q = T[:, :, :2].reshape(-1, 2) - o; u, vv = q @ d, q @ np.array([-d[1], d[0]]); hit = (((u > -25) & (u < 250) & (np.abs(vv) < 24)) | ((u > 12) & (u < 48) & (vv > 0) & (vv < 92))).reshape(-1, 3).any(1); block = np.zeros(n, bool); block[ids[hit]] = True
    # 横过街道的大楼三角形顶点可能都在街外，用外框再查一遍
    m = skyline('远楼'); out = {}
    for name, keep in (('城市', ~drop & ~block), ('街区', ~drop & block)):
        s = keep[ids]; t = T[s]; new = np.full(n, -1); new[keep] = np.arange(keep.sum()); P, i = np.unique(np.round(t.reshape(-1, 3) * 50).astype(np.int64), axis=0, return_inverse=True)
        out[name] = group(name, P / 50, i.reshape(-1, 3), new[ids[s]], m, Z['base'][keep], Z['roof'][keep])
    v, f, b, names = gov('central_west'); hero = {names.index('B344541627001063A0'): 'ifc2'}; cc = np.array([v[f[b == i]].reshape(-1, 3)[:, :2].mean(0) for i in range(b.max() + 1)]); one = int(np.argmin(np.hypot(*(cc - SITES['ifc1']).T))); hero[one] = 'ifc1'
    s = ~np.isin(b, list(hero)); vv, ff = compact(v, f[s]); out['中环西'] = group('中环西', vv, ff, b[s], m, seed=5)
    glass = {'ifc2': curtain('国金二期', 1.5, 4.2, 0.60, 1.5, (0.42, 0.45, 0.50), fin=0.13, sill=0.20, span=4, tone=(0.92, 0.97, 1.0), crown=(352, 2.0, 60)), 'ifc1': curtain('国金一期', 1.5, 4.0, 0.52, 1.4, (0.40, 0.43, 0.47), fin=0.12, span=4, crown=(196, 1.4, 14))}
    for i, k in hero.items():
        vv, ff = compact(v, f[b == i]); out[k] = group(k, vv, ff, np.zeros(len(ff), int), glass[k])
    icc = names2.index('B345521825901063A0'); s = b2 != icc; vv, ff = compact(v2, f2[s]); out['西九龙'] = group('西九龙', vv, ff, b2[s], m, seed=9); vv, ff = compact(v2, f2[b2 == icc])
    out['icc'] = group('icc', vv, ff, np.zeros(len(ff), int), curtain('环球贸易广场', 3.0, 4.2, 0.62, 2.2, (0.30, 0.32, 0.36), span=3, crown=(440, 2.6, 30)))
    return out


def landmarks():
    """汇丰、渣打、圣佐治、遮打、中银、长江集团中心：近景模型，换夜间幕墙。"""
    metal, dark = solid('铝板', (0.26, 0.27, 0.29), 0.32, 0.65), solid('暗金属', (0.05, 0.055, 0.06), 0.4, 0.6); L, out = lib('central_towers'), {}
    for k, g in (('hsbc', curtain('汇丰玻璃', 2.4, 3.9, 0.46, 1.7, (0.16, 0.17, 0.18), span=2)), ('stanchart', curtain('渣打玻璃', 1.5, 3.7, 0.50, 1.5, (0.20, 0.17, 0.15), fin=0.16, sill=0.36, span=3)), ('georges', curtain('圣佐治玻璃', 1.7, 3.8, 0.42, 1.4, span=3)), ('chater', curtain('遮打玻璃', 1.6, 4.2, 0.55, 1.5, span=4))):
        d, m = next(v for n, v in L.items() if n.startswith(k)); d = d.copy()
        for i, q in enumerate(d.materials):
            d.materials[i] = g if q.name.startswith('玻璃') else metal
        x = link(bpy.data.objects.new(k, d)); x.location = (*SITES[k], 0); x.rotation_euler.z = math.radians(90 if k in ('chater', 'georges') else 0); out[k] = [x]
    white = lamp_glass('中银灯带', (0.90, 0.95, 1.0), 7.0); glass = curtain('中银玻璃', 1.6, 3.9, 0.30, 1.5, (0.05, 0.07, 0.10), (0.005, 0.010, 0.018), fin=0.05, sill=0.12, span=3)
    out['boc'] = stand('boc_tower_b', (*SITES['boc'], 0))
    for x in out['boc']:
        x.data = x.data.copy()
        for i, q in enumerate(x.data.materials):
            x.data.materials[i] = {'blinn1SG': glass, 'mia_material': dark, 'blinn2SG': white}.get(q.name.split('.')[0], metal)
    # 长江集团中心：不锈钢方塔，立面上一格一格的光点
    x, y = SITES['ckc']; w, H = 23.5, 283.0; v = [(x + a * w, y + b * w, z) for z in (0, H) for a, b in ((-1, -1), (1, -1), (1, 1), (-1, 1))]
    ckc = curtain('长江中心', 1.2, 4.05, 0.42, 1.3, (0.34, 0.35, 0.37), fin=0.14, sill=0.26, span=4, dots=(7.2, 8.1, 9.0)); out['ckc'] = [link(bpy.data.objects.new('ckc', mesh('ckc', v, [(1, 0, 4, 5), (2, 1, 5, 6), (3, 2, 6, 7), (0, 3, 7, 4), (4, 5, 6, 7)], [ckc], False)))]
    return out


# ── 地面、海、山、路灯 ─────────────────────────────────────────────
def coast(cell=12.0):
    """由楼和路的位置推出陆地范围：栅格化、外扩、填洞，剩下的就是海。返回 (陆地掩膜, x0, y0)。"""
    Z = np.load(CACHE / 'models/harbour_map/ready.npz'); q = np.concatenate([Z['house'].reshape(-1, 3), Z['road'].reshape(-1, 3), Z['road'].mean(1)])[:, :2]; g = gov('central_west')[0][:, :2]; q = np.concatenate([q, g]); x0, y0, n = -5400.0, -5400.0, int(10800 / cell); i = ((q - (x0, y0)) / cell).astype(int); ok = ((i >= 0) & (i < n)).all(1); a = np.zeros((n, n), bool); a[i[ok, 1], i[ok, 0]] = True

    def grow(a, r):
        for _ in range(r):
            b = a.copy(); b[1:] |= a[:-1]; b[:-1] |= a[1:]; b[:, 1:] |= a[:, :-1]; b[:, :-1] |= a[:, 1:]; a = b
        return a
    a = ~grow(~grow(a, 4), 3); L = Z['land']; hill = L[L[:, :, 2].max(1) > 25].mean(1)[:, :2]; i = ((hill - (x0, y0)) / cell).astype(int); ok = ((i >= 0) & (i < n)).all(1); b = np.zeros((n, n), bool); b[i[ok, 1], i[ok, 0]] = True; a |= grow(b, 9)
    # 从维港中央灌水，灌不到的都算陆地
    sea = np.zeros((n, n), bool); sea[int((-1300 - y0) / cell), int((-600 - x0) / cell)] = True
    while True:
        b = sea.copy(); b[1:] |= sea[:-1]; b[:-1] |= sea[1:]; b[:, 1:] |= sea[:, :-1]; b[:, :-1] |= sea[:, 1:]; b &= ~a
        for ax in (0, 1):  # 沿行列一次扫到底，收敛快
            for rev in (1, -1):
                c = b[::rev] if ax == 0 else b[:, ::rev]; w = (~a)[::rev] if ax == 0 else (~a)[:, ::rev]; c = c if ax == 0 else c.T; w = w if ax == 0 else w.T; k = np.arange(len(c))[:, None]; stop = np.maximum.accumulate(np.where(~w, k, -1), 0); last = np.maximum.accumulate(np.where(c, k, -1), 0); c |= (last > stop) & w
        if (b == sea).all():
            return ~sea, x0, y0
        sea = b


def contour(a, x0, y0, cell=12.0):
    """掩膜 → 平滑岸线。返回 (陆地顶点, 三角形, 岸线小段)。"""
    k = np.exp(-0.5 * (np.arange(-4, 5) / 1.5) ** 2); k /= k.sum(); s = np.pad(a.astype(float), 4, 'edge')
    for ax in (0, 1):
        s = np.apply_along_axis(lambda c: np.convolve(c, k, 'valid'), ax, s)
    X = lambda i, j: (x0 + (j + 0.5) * cell, y0 + (i + 0.5) * cell); full = (s[:-1, :-1] > 0.5) & (s[1:, :-1] > 0.5) & (s[:-1, 1:] > 0.5) & (s[1:, 1:] > 0.5); some = (s[:-1, :-1] > 0.5) | (s[1:, :-1] > 0.5) | (s[:-1, 1:] > 0.5) | (s[1:, 1:] > 0.5); V, F, E = [], [], []
    for i in range(len(full)):  # 内陆：同一行连续的格并成长条
        r = np.flatnonzero(np.diff(np.concatenate([[0], full[i], [0]])))
        for p, q in zip(r[::2], r[1::2]):
            n = len(V); V += [X(i, p), X(i, q), X(i + 1, q), X(i + 1, p)]; F += [(n, n + 1, n + 2), (n, n + 2, n + 3)]
    for i, j in zip(*np.nonzero(some & ~full)):  # 岸边：按 0.5 等值线裁开
        c = [(i, j), (i, j + 1), (i + 1, j + 1), (i + 1, j)]; h = [s[q] - 0.5 for q in c]; poly, cut = [], []
        for a0, b0, p, q in zip(h, h[1:] + h[:1], c, c[1:] + c[:1]):
            if a0 > 0:
                poly.append(X(*p))
            if (a0 > 0) != (b0 > 0):
                t = a0 / (a0 - b0); w = X(p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t); poly.append(w); cut.append(w)
        n = len(V); V += poly; F += [(n, n + m, n + m + 1) for m in range(1, len(poly) - 1)]
        if len(cut) == 2:
            E.append(cut)
    return np.array(V), np.array(F), np.array(E)


def dots(name, P, tone, r, k):
    """一批小光点：路灯、岸灯。每个是一个小八面体，颜色按 tone（0 暖 1 冷）。"""
    P = np.asarray(P, float); n = len(P); u = np.array([(1, 0, 0), (0, 1, 0), (-1, 0, 0), (0, -1, 0), (0, 0, 1), (0, 0, -1)]) * r; f = np.array([(0, 1, 4), (1, 2, 4), (2, 3, 4), (3, 0, 4), (1, 0, 5), (2, 1, 5), (3, 2, 5), (0, 3, 5)])
    m = Mat(name); a = m.n('ShaderNodeAttribute', {'attribute_name': 'tone'}).outputs['Fac']; m.set(m.out, 'Surface', m.n('ShaderNodeEmission', Color=m.mix(a, (1.0, 0.56, 0.22, 1), (0.84, 0.94, 1.0, 1)), Strength=m.math('MULTIPLY', lit_only(m), k)).outputs[0]); m.m.cycles.emission_sampling = 'NONE'
    x = link(bpy.data.objects.new(name, mesh(name, (P[:, None] + u).reshape(-1, 3), (np.arange(n)[:, None, None] * 6 + f).reshape(-1, 3), [m.m], False, attr={'tone': ('FACE', np.repeat(tone, 8))}))); x.visible_shadow = x.visible_diffuse = False
    return x


def water():
    """海面：三层波纹随时间走，远处自动变糙，把灯光拉成竖向的碎光。"""
    m = Mat('海水'); p = m.pos(); t = m.n('ShaderNodeValue', {'label': '时间', 'name': '时间'}).outputs[0]; CLOCKS.append(m.m); h = None
    for scale, amp, vx, vy, stretch in ((0.020, 0.55, 1.1, 0.5, 0.6), (0.085, 0.17, -0.7, 0.8, 0.7), (0.42, 0.040, 0.4, -0.5, 1.0)):
        q = m.vec('MULTIPLY', m.vec('ADD', p, m.n('ShaderNodeCombineXYZ', X=m.math('MULTIPLY', t, vx), Y=m.math('MULTIPLY', t, vy)).outputs[0]), (scale * stretch, scale, scale)); n = m.n('ShaderNodeTexNoise', {'noise_dimensions': '4D'}, Vector=q, W=m.math('MULTIPLY', t, 0.22), Scale=1.0, Detail=2.0, Roughness=0.5).outputs[0]; n = m.math('MULTIPLY', n, amp * 2); h = n if h is None else m.math('ADD', h, n)
    m.set(m.out, 'Surface', m.n('ShaderNodeBsdfPrincipled', Base_Color=(0.0012, 0.0030, 0.0042, 1), Roughness=0.09, IOR=1.62, Normal=m.n('ShaderNodeBump', Strength=1.0, Distance=1.0, Height=h).outputs[0]).outputs[0]); return m.m


def terrain():
    a, x0, y0 = coast(); V, F, E = contour(a, x0, y0); Z = np.load(CACHE / 'models/harbour_map/ready.npz'); rs = np.random.default_rng(4)
    m = Mat('城市地面'); n = m.n('ShaderNodeTexNoise', Vector=m.n('ShaderNodeNewGeometry').outputs['Position'], Scale=0.02, Detail=6.0).outputs[0]; m.set(m.out, 'Surface', m.n('ShaderNodeBsdfPrincipled', Base_Color=(0.022, 0.022, 0.024, 1), Roughness=m.ramp(n, 0.35, 0.65, 0.12, 0.6), Emission_Color=(1.0, 0.60, 0.28, 1), Emission_Strength=m.math('MULTIPLY', lit_only(m), 0.0016)).outputs[0]); m.m.cycles.emission_sampling = 'NONE'
    link(bpy.data.objects.new('陆地', mesh('陆地', np.c_[V, np.full(len(V), -0.35)], F, [m.m], False))); w = [((*p, -0.35), (*q, -0.35), (*q, SEA - 1), (*p, SEA - 1)) for p, q in E]; link(bpy.data.objects.new('海堤', mesh('海堤', np.array(w).reshape(-1, 3), np.arange(len(w) * 4).reshape(-1, 4), [solid('海堤', (0.10, 0.10, 0.10), 0.6)], False)))
    L = Z['land']; L = L[(L[:, :, 2].max(1) > 7) & (np.abs(L[:, :, 0]).max(1) < 9000)].reshape(-1, 3); g = Mat('山'); c = g.n('ShaderNodeTexNoise', Vector=g.n('ShaderNodeNewGeometry').outputs['Position'], Scale=0.05, Detail=8.0).outputs[0]
    g.set(g.out, 'Surface', g.n('ShaderNodeBsdfPrincipled', Base_Color=g.mix(c, (0.006, 0.010, 0.006, 1), (0.022, 0.030, 0.018, 1)), Roughness=0.95, Emission_Color=(0.28, 0.40, 0.60, 1), Emission_Strength=g.math('MULTIPLY', lit_only(g), 0.0012)).outputs[0]); g.m.cycles.emission_sampling = 'NONE'; link(bpy.data.objects.new('山', mesh('山', L, np.arange(len(L)).reshape(-1, 3), [g.m], False)))
    R = 9000; link(bpy.data.objects.new('海', mesh('海', [(-R, -R, SEA), (R, -R, SEA), (R, R, SEA), (-R, R, SEA)], [(0, 1, 2, 3)], [water()], False)))
    # 路灯沿道路中线取点，14 米格子里只留一盏；岸边另有一串步道灯
    s = Z['road']; mid = s.mean(1); s = s[(np.abs(mid[:, 0]) < 4200) & (mid[:, 1] > -4200) & (mid[:, 1] < 1700)]; d = np.linalg.norm(s[:, 1] - s[:, 0], axis=1); k = np.maximum(1, (d / 24).astype(int)); i = np.repeat(np.arange(len(s)), k); f = (np.concatenate([np.arange(q) for q in k]) + 0.5) / k[i]; P = s[i, 0] + (s[i, 1] - s[i, 0]) * f[:, None]
    P = P[np.unique(np.round(P[:, :2] / 24).astype(int), axis=0, return_index=True)[1]]; o, dd = STREET_END - STREET_DIR * STREET_LEN, STREET_DIR; q = P[:, :2] - o; u, v = q @ dd, q @ np.array([-dd[1], dd[0]]); P = P[~((u > -30) & (u < 262) & (np.abs(v) < 26) | (u > 10) & (u < 50) & (v > 0) & (v < 95))]; P[:, 2] += 8.5
    dots('路灯', P, np.where(rs.random(len(P)) < 0.62, rs.random(len(P)) * 0.25, 0.8), 0.42, 26)
    e = E[(np.abs(E[:, 0, 0]) < 4300) & (E[:, 0, 1] > -4300) & (E[:, 0, 1] < 400)].mean(1); e = e[np.unique(np.round(e / 17).astype(int), axis=0, return_index=True)[1]]; dots('岸灯', np.c_[e, np.full(len(e), 3.6)], np.where(rs.random(len(e)) < 0.7, 0.1, 0.9), 0.38, 30)
    # 被路灯照亮的路面：贴着地形的一层暖色薄带
    s = s[np.unique(np.round(s.reshape(-1, 6)[:, [0, 1, 3, 4]] / 3).astype(int), axis=0, return_index=True)[1]]; q = s.mean(1)[:, :2] - o; u, v = q @ dd, q @ np.array([-dd[1], dd[0]]); s = s[~((u > -30) & (u < 262) & (np.abs(v) < 26) | (u > 10) & (u < 50) & (v > 0) & (v < 95))]; d = s[:, 1] - s[:, 0]; w = np.stack([-d[:, 1], d[:, 0], 0 * d[:, 0]], 1); w *= 4.2 / np.maximum(np.linalg.norm(w, axis=1, keepdims=True), 1e-6); up = np.array([0, 0, 0.25])
    b = Mat('亮路'); c = b.n('ShaderNodeTexNoise', Vector=b.n('ShaderNodeNewGeometry').outputs['Position'], Scale=0.045, Detail=3.0).outputs[0]; b.set(b.out, 'Surface', b.n('ShaderNodeBsdfPrincipled', Base_Color=(0.02, 0.02, 0.02, 1), Roughness=0.25, Emission_Color=(1.0, 0.58, 0.26, 1), Emission_Strength=b.math('MULTIPLY', lit_only(b), b.ramp(c, 0.36, 0.66, 0.02, 0.22))).outputs[0]); b.m.cycles.emission_sampling = 'NONE'
    link(bpy.data.objects.new('亮路', mesh('亮路', np.stack([s[:, 0] - w + up, s[:, 1] - w + up, s[:, 1] + w + up, s[:, 0] + w + up], 1).reshape(-1, 3), np.arange(len(s) * 4).reshape(-1, 4), [b.m], False)))
    return E


ROOF = ('海濱冰室', '明珠電器', '金鳳酒樓', '銀都', '福滿金行', '新時代地產', '南洋銀行', 'HARBOUR', '雲來旅館', '永安大押', '東方航運', 'PEARL', '龍記珠寶', '大昌貿易', '維港地產', 'NEON BAY')


def roof_signs(count=16):
    """海旁楼顶的大招牌：挑离岸近、够高、前面没有更高楼挡住的楼，牌面朝北对着海。店名全部虚构。"""
    from cars import UP, text
    ob = bpy.data.objects['城市'].data; n = len(ob.polygons); co = np.empty(len(ob.vertices) * 3, np.float32); ob.vertices.foreach_get('co', co); co = co.reshape(-1, 3); idx = np.empty(n * 3, np.int32); ob.loops.foreach_get('vertex_index', idx); T = co[idx.reshape(-1, 3)]; at = lambda k: (lambda a: (ob.attributes[k].data.foreach_get('value', a), a)[1])(np.empty(n, np.float32))
    rnd, top = at('rnd'), at('top'); key = np.unique(rnd, return_inverse=True)[1]; m = key.max() + 1; lo, hi = np.full((m, 2), 1e9), np.full((m, 2), -1e9)
    for k in range(2):
        np.minimum.at(lo[:, k], key, T[:, :, k].min(1)); np.maximum.at(hi[:, k], key, T[:, :, k].max(1))
    H = np.zeros(m); H[key] = top; c = (lo + hi) / 2; w = hi - lo; ok = np.flatnonzero((c[:, 0] > -1500) & (c[:, 0] < 900) & (c[:, 1] > -560) & (c[:, 1] < 260) & (H > 55) & (H < 190) & (w[:, 0] > 22) & (w[:, 0] < 90)); out = []
    for i in ok[np.argsort(c[ok, 1])]:
        front = (np.abs(c[:, 0] - c[i, 0]) < (w[:, 0] + w[i, 0]) * 0.4) & (c[:, 1] < c[i, 1] - 5) & (H > H[i] - 12)
        if not front.any() and all(abs(c[i, 0] - c[j, 0]) > 62 for j in out):
            out.append(i)
        if len(out) == count:
            break
    for q, i in enumerate(out):
        col = (RED, CYAN, GOLD, GREEN, PINK, WHITE, BLUE, AMBER)[q % 8]; s = ROOF[q % len(ROOF)]; h = min(13.0, w[i, 0] * 0.9 / max(2.4, len(s) * (1.0 if ord(s[0]) > 999 else 0.62))); y, z = lo[i, 1] + 1.0, H[i] + 1.5; mt = lamp_glass('顶牌' + str(q), col, 5.5)
        t = text(s, '白牌', Matrix.Translation((c[i, 0], y, z + h * 0.62)) @ UP, h, w[i, 0] * 0.95); t.data.materials[0] = mt; t.data.extrude = 0.4
        link(bpy.data.objects.new('顶牌架', mesh('顶牌架', *beams([((c[i, 0] + d * w[i, 0] * 0.42, y + 0.8, z - 2), (c[i, 0] + d * w[i, 0] * 0.42, y + 0.8, z + h * 1.2), 0.25) for d in (-1, -0.33, 0.33, 1)] + [((c[i, 0] - w[i, 0] * 0.45, y + 0.8, z + h * f), (c[i, 0] + w[i, 0] * 0.45, y + 0.8, z + h * f), 0.2) for f in (0.05, 1.18)]), [solid('牌架', (0.05, 0.05, 0.055), 0.5, 0.5)], False)))
    return len(out)


def craft():
    """海面上的船：两艘天星小轮、一艘红帆船，船灯映在水里；烟花趸船。"""
    for x, y, rz in ((-560, -905, 78), (-215, -985, -100)):
        obs = stand('star_ferry', (x, y, SEA - 0.8), rz); root = link(bpy.data.objects.new('小轮', None)); d = Vector((math.sin(math.radians(rz)), -math.cos(math.radians(rz)), 0)) * -1
        for z, w, k in ((3.4, 26, 1700), (6.0, 22, 1300)):
            obs.append(area('舱灯', (x, y, SEA + z), (x, y, SEA), (6, w), (1.0, 0.80, 0.52), k, 175, neon=False)); obs[-1].rotation_euler.z = math.radians(rz)
        obs.append(dots('船灯', [(x + d.x * a, y + d.y * a, SEA + z) for a in np.linspace(-14, 14, 15) for z in (3.3, 6.1)], np.full(30, 0.2), 0.16, 26))
        bpy.context.view_layer.update()
        for o in obs:
            o.parent = root
        for j in range(2):
            keys(root, 'location', (1100, 1440), (-d[j] * 14, d[j] * 28), j)
    sail = Mat('红帆'); n = sail.n('ShaderNodeTexNoise', Vector=sail.n('ShaderNodeTexCoord').outputs['Object'], Scale=3.0, Detail=6.0).outputs[0]; sail.set(sail.out, 'Surface', sail.n('ShaderNodeBsdfPrincipled', Base_Color=sail.mix(n, (0.30, 0.012, 0.010, 1), (0.52, 0.03, 0.018, 1)), Roughness=0.7).outputs[0])
    x, y = -660, -1010; J = stand('junk_3mast', (x, y, SEA - 0.5), 62); print('  帆船材质', sorted({q.name for o in J for q in o.data.materials if q}))
    for o in J:
        for i, q in enumerate(o.data.materials):
            if q and ('sail' in q.name.lower() or 'cloth' in q.name.lower()):
                o.data.materials[i] = sail.m
    for dx, dy, z in ((7, -9, 2.0), (-7, -9, 2.0)):
        area('帆灯', (x + dx, y + dy, SEA + z), (x, y, SEA + 7), (1.2, 1.2), (1.0, 0.62, 0.34), 900, 120, neon=False)
    link(bpy.data.objects.new('趸船', mesh('趸船', *beams([((a - 22, -722, SEA + 0.6), (a + 22, -722, SEA + 0.6), 3.2) for a in (-660, -440, -230)]), [solid('趸船', (0.05, 0.04, 0.035), 0.6)], False)))
