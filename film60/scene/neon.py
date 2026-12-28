"""霓虹招牌：灯管、铁皮底板、管边光晕、支架、面光，以及逐块通电。

灯管共用一种材质，颜色取物体颜色，通电量取物体颜色的 alpha（0 熄，1 正常，>1 启动瞬间过冲），逐帧打关键帧。
招牌自身坐标：x 向右、z 向上，正面朝 -Y，原点在底板中心。
"""
import numpy as np
from kit import *
from signs import BOXES, SIGNS

GLYPH = json.loads((ASSETS / 'glyphs.json').read_text(encoding='utf-8'))
MATS, ART, GROUND = {}, {}, {}
STRIKE = ((0, 1.30), (1, 0.95), (2, 1.22), (4, 1.10), (7, 1.0))  # 启动：先冲高，跌一下，再稳住


# ── 材质 ─────────────────────────────────────────────────────────
def seen(m):
    lp = m.n('ShaderNodeLightPath')
    return m.math('SUBTRACT', 1.0, m.math('MAXIMUM', lp.outputs['Is Diffuse Ray'], lp.outputs['Is Volume Scatter Ray']))  # 照明交给同色面光，避免重复计光和噪点


def tube_mat():
    if 'tube' not in MATS:
        m = Mat('霓虹灯管'); oi = m.n('ShaderNodeObjectInfo'); c, p = oi.outputs['Color'], oi.outputs['Alpha']
        end = m.n('ShaderNodeAttribute', {'attribute_name': 'end'}).outputs['Fac']; k = m.ramp(m.n('ShaderNodeLayerWeight', Blend=0.5).outputs['Facing'], 0.02, 0.34)
        e = m.n('ShaderNodeEmission', Color=m.mix(k, m.mix(0.55, c, (1, 1, 1, 1)), c), Strength=m.math('MULTIPLY', m.math('MULTIPLY', m.mix(k, 24.0, 5.0, 'FLOAT'), p), m.math('MULTIPLY', seen(m), m.math('SUBTRACT', 1.0, end))))
        g = m.n('ShaderNodeBsdfPrincipled', Base_Color=m.mix(end, m.mix(0.12, (0.40, 0.41, 0.42, 1), c), (0.01, 0.01, 0.01, 1)), Roughness=0.10, Coat_Weight=1.0, Coat_Roughness=0.03)
        m.set(m.out, 'Surface', m.n('ShaderNodeMixShader', **{'0': m.math('MULTIPLY', m.ramp(p, 0.0, 0.2), m.math('SUBTRACT', 1.0, end)), '1': g.outputs[0], '2': e.outputs[0]}).outputs[0]); m.m.cycles.emission_sampling = 'NONE'; MATS['tube'] = m.m
    return MATS['tube']


def rust(name='锈铁架', tint=(0.55, 0.55, 0.55, 1)):
    if name not in MATS:
        m, T = Mat(name), tex('rusty_metal_02'); uv = m.n('ShaderNodeVectorMath', {'operation': 'SCALE'}, **{'0': m.n('ShaderNodeNewGeometry').outputs['Position'], 'Scale': 0.7}).outputs[0]
        c = m.n('ShaderNodeMix', {'data_type': 'RGBA', 'blend_type': 'MULTIPLY'}); m.set(c, '0', 1.0); m.set(c, '6', m.img(T['Diffuse'], uv, True, True)); m.set(c, '7', tint)
        m.set(m.out, 'Surface', m.n('ShaderNodeBsdfPrincipled', Base_Color=c.outputs[2], Metallic=0.35, Roughness=m.math('MULTIPLY', m.img(T['Rough'], uv, box=True), 0.8), Coat_Weight=0.5, Coat_Roughness=0.12).outputs[0]); MATS[name] = m.m
    return MATS[name]


def board_mat(key, image, paint):
    """铁皮底板：掉漆生锈、淋湿；管边的光晕画在贴图里，随通电量变亮。"""
    m, T = Mat('底板·' + key), tex('rusty_metal_02'); uv = m.n('ShaderNodeTexCoord').outputs['UV']; pos = m.n('ShaderNodeNewGeometry').outputs['Position']; at = m.n('ShaderNodeVectorMath', {'operation': 'SCALE'}, **{'0': pos, 'Scale': 0.55}).outputs[0]
    wear = m.ramp(m.n('ShaderNodeTexNoise', Vector=pos, Scale=2.6, Detail=8.0, Roughness=0.68).outputs[0], 0.56, 0.70)
    base = m.mix(wear, (*paint, 1), m.n('ShaderNodeVectorMath', {'operation': 'SCALE'}, **{'0': m.img(T['Diffuse'], at, True, True), 'Scale': 0.35}).outputs[0])
    t = m.n('ShaderNodeTexImage', {'image': image, 'extension': 'CLIP'}, Vector=uv).outputs[0]; dirt = m.ramp(m.n('ShaderNodeTexNoise', Vector=pos, Scale=1.3, Detail=6.0).outputs[0], 0.25, 0.75, 0.55, 1.1)
    m.set(m.out, 'Surface', m.n('ShaderNodeBsdfPrincipled', Base_Color=base, Metallic=m.math('MULTIPLY', wear, 0.4), Roughness=m.mix(wear, 0.30, 0.6, 'FLOAT'), Coat_Weight=0.8, Coat_Roughness=0.06,
                              Emission_Color=t, Emission_Strength=m.math('MULTIPLY', m.math('MULTIPLY', m.n('ShaderNodeObjectInfo').outputs['Alpha'], dirt), m.math('MULTIPLY', seen(m), 2.4))).outputs[0])
    m.m.cycles.emission_sampling = 'NONE'
    return m.m


# ── 几何 ─────────────────────────────────────────────────────────
def mesh(name, v, f, mats, smooth=True, uv=None, mi=None, attr=None):
    """numpy 顶点 + 等边数的面 → 网格。"""
    d = bpy.data.meshes.new(name); v, f = np.asarray(v, np.float32), np.asarray(f, np.int32); k = f.shape[1]
    d.vertices.add(len(v)); d.vertices.foreach_set('co', v.ravel()); d.loops.add(f.size); d.loops.foreach_set('vertex_index', f.ravel()); d.polygons.add(len(f)); d.polygons.foreach_set('loop_start', np.arange(0, f.size, k, dtype=np.int32))
    for m in mats:
        d.materials.append(m)
    if mi is not None:
        d.polygons.foreach_set('material_index', np.asarray(mi, np.int32))
    if uv is not None:
        d.uv_layers.new(name='UVMap').uv.foreach_set('vector', np.asarray(uv, np.float32).ravel())
    for n, (dom, a) in (attr or {}).items():
        d.attributes.new(n, 'FLOAT', dom).data.foreach_set('value', np.asarray(a, np.float32))
    d.update(calc_edges=True); d.validate(); d.polygons.foreach_set('use_smooth', np.full(len(f), smooth))
    return d


def thin(p, tol):
    """去掉共线的多余点。"""
    keep = np.zeros(len(p), bool); keep[[0, -1]] = True; stack = [(0, len(p) - 1)]
    while stack:
        a, b = stack.pop()
        if b - a < 2:
            continue
        d = p[b] - p[a]; n = np.hypot(*d); q = p[a + 1:b] - p[a]; e = np.abs(d[0] * q[:, 1] - d[1] * q[:, 0]) / n if n > 1e-9 else np.hypot(*q.T); i = e.argmax()
        if e[i] > tol:
            keep[a + 1 + i] = True; stack += [(a, a + 1 + i), (a + 1 + i, b)]
    return p[keep]


def sweep(lines, y, r, sides=6):
    """平面走线 → 圆管。lines 是 (n,2) 的 x,z 折线，管心在 y 平面上。"""
    V, F, E, n = [], [], [], 0; a = np.arange(sides) * 2 * np.pi / sides
    for p in lines:
        p = np.asarray(p, float); loop = np.allclose(p[0], p[-1]) and len(p) > 3; p = p[:-1] if loop else p; m = len(p)
        t = (np.roll(p, -1, 0) - np.roll(p, 1, 0)) if loop else np.gradient(p, axis=0); t /= np.maximum(np.linalg.norm(t, axis=1, keepdims=True), 1e-9)
        s = np.stack([-t[:, 1], t[:, 0]], 1); ring = np.zeros((m, sides, 3)); ring[..., 0] = p[:, None, 0] + r * np.cos(a) * s[:, None, 0]; ring[..., 2] = p[:, None, 1] + r * np.cos(a) * s[:, None, 1]; ring[..., 1] = y + r * np.sin(a)
        end = np.zeros(m)
        if not loop:  # 两端收口，电极处涂黑
            tip = np.stack([p[0] - t[0] * r * 0.8, p[-1] + t[-1] * r * 0.8]); cap = np.zeros((2, sides, 3)); cap[..., 0], cap[..., 2] = tip[:, None, 0], tip[:, None, 1]; cap[..., 1] = y; ring = np.concatenate([cap[:1], ring, cap[1:]]); end = np.concatenate([[1], end, [1]]); m += 2
        i = np.arange(m if loop else m - 1)[:, None] * sides; j = np.arange(sides); k = (j + 1) % sides; nx = (i + sides) % (m * sides)
        F.append(np.stack([i + j, i + k, nx + k, nx + j], -1).reshape(-1, 4) + n); V.append(ring.reshape(-1, 3)); E.append(np.repeat(end, sides)); n += m * sides
    return np.concatenate(V), np.concatenate(F), np.concatenate(E)


def beams(segs):
    """方钢：每根 (起点, 终点, 半宽)。"""
    V, F, n = [], [], 0
    for p, q, h in segs:
        p, q = Vector(p), Vector(q); d = (q - p).normalized(); s = d.cross(Vector((0, 0, 1)) if abs(d.z) < 0.9 else Vector((1, 0, 0))).normalized(); u = s.cross(d)
        V += [tuple(e + s * h * a + u * h * b) for e in (p, q) for a, b in ((-1, -1), (1, -1), (1, 1), (-1, 1))]; F += [(n, n + 3, n + 2, n + 1), (n + 4, n + 5, n + 6, n + 7)] + [(n + i, n + (i + 1) % 4, n + 4 + (i + 1) % 4, n + 4 + i) for i in range(4)]; n += 8
    return np.array(V), np.array(F)


def wires(runs, r=0.006, name='电线'):
    """垂下来的电线：每根 (起点, 终点, 垂度)。"""
    if '电线' not in MATS:
        MATS['电线'] = solid('电线', (0.008, 0.008, 0.009), 0.35)
    V, F, n = [], [], 0; a = np.arange(5) * 2 * np.pi / 5
    for p, q, sag in runs:
        p, q = np.array(p, float), np.array(q, float); t = np.linspace(0, 1, 13)[:, None]; c = p + (q - p) * t; c[:, 2] -= 4 * sag * (t * (1 - t))[:, 0]; d = np.gradient(c, axis=0); d /= np.linalg.norm(d, axis=1, keepdims=True)
        s = np.cross(d, [0, 0, 1.0]); s[np.linalg.norm(s, axis=1) < 1e-3] = [1, 0, 0]; s /= np.linalg.norm(s, axis=1, keepdims=True); u = np.cross(s, d); V.append((c[:, None] + r * (np.cos(a)[None, :, None] * s[:, None] + np.sin(a)[None, :, None] * u[:, None])).reshape(-1, 3))
        i = np.arange(12)[:, None] * 5; j = np.arange(5); k = (j + 1) % 5; F.append(np.stack([i + j, i + k, i + 5 + k, i + 5 + j], -1).reshape(-1, 4) + n); n += 65
    return link(bpy.data.objects.new(name, mesh(name, np.concatenate(V), np.concatenate(F), [MATS['电线']])))


# ── 招牌设计：走线与底板 ────────────────────────────────────────────
def frame(w, h, r):
    """圆角矩形。"""
    a = np.linspace(0, np.pi / 2, 7); c = np.stack([np.cos(a), np.sin(a)], 1) * r; x, z = w / 2 - r, h / 2 - r
    q = [np.stack([sx * c[::d, 0] + sx * x, sz * c[::d, 1] + sz * z], 1) for sx, sz, d in ((1, 1, 1), (-1, 1, -1), (-1, -1, 1), (1, -1, -1))]; q = np.concatenate(q)
    return np.vstack([q, q[:1]])


def arc(cx, cz, rx, rz, a0, a1, n=24):
    a = np.radians(np.linspace(a0, a1, n)); return np.stack([cx + rx * np.cos(a), cz + rz * np.sin(a)], 1)


def icon(kind):
    """牌顶图形，单位框 1×1，中心在原点。返回 (走线, 用第几种颜色)。"""
    L = []
    if kind == 'sun':
        L = [(arc(0, -0.12, r, r, 0, 180), i % 2) for i, r in enumerate((0.16, 0.24))] + [(np.array([[math.cos(t) * a, math.sin(t) * a - 0.12] for a in (0.31, 0.46 if k % 2 else 0.56)]), k % 2) for k, t in enumerate(np.radians(np.linspace(0, 180, 13)))]
    if kind == 'star':
        p = np.array([[math.sin(k * math.pi / 5) * (0.46 if k % 2 == 0 else 0.19), math.cos(k * math.pi / 5) * (0.46 if k % 2 == 0 else 0.19)] for k in range(11)]); L = [(p, 0), (p * 0.62, 1)]
    if kind == 'cross':
        q = np.array([[-1, 3], [1, 3], [1, 1], [3, 1], [3, -1], [1, -1], [1, -3], [-1, -3], [-1, -1], [-3, -1], [-3, 1], [-1, 1], [-1, 3]]) * 0.15; L = [(q, 0), (q * 0.66, 1)]
    if kind == 'fish':
        t = np.linspace(0, 1, 26); body = np.stack([0.46 - 0.74 * t, 0.21 * np.sin(np.pi * t ** 0.8)], 1); L = [(np.vstack([body, body[::-1] * [1, -1]]), 0), (np.array([[-0.24, 0.05], [-0.48, 0.24], [-0.40, 0], [-0.48, -0.24], [-0.24, -0.05]]), 0), (arc(0.28, 0.05, 0.035, 0.035, 0, 360, 12), 1)] + [(arc(0.16 - 0.13 * k, 0, 0.07, 0.12, -70, 70, 9), 1) for k in range(3)]
    if kind == 'bowl':
        L = [(np.vstack([arc(0, 0.02, 0.42, 0.40, 180, 360), [[-0.42, 0.02]]]), 0), (np.array([[-0.18, -0.40], [0.18, -0.40]]), 0), (np.array([[-0.05, 0.10], [0.46, 0.44]]), 1), (np.array([[0.04, 0.08], [0.50, 0.36]]), 1)] + [(np.stack([x + 0.035 * np.sin(np.linspace(0, 7, 15)), np.linspace(0.10, 0.42, 15)], 1), 1) for x in (-0.30, -0.18, -0.06)]
    if kind == 'glass':
        L = [(np.array([[-0.36, 0.40], [0.36, 0.40], [0, 0.0], [-0.36, 0.40]]), 1), (np.array([[0, 0.0], [0, -0.38]]), 1), (np.array([[-0.20, -0.40], [0.20, -0.40]]), 1), (arc(0.13, 0.30, 0.07, 0.07, 0, 360, 14), 0)]
    return L


def layout(key):
    """返回 (宽, 高, {颜色: [走线]})，单位米。"""
    s = SIGNS[key]; h, n, rim = s['h'], len(s['text']), 0.10 + 0.085 * len(s['b']); pad = rim + 0.05 * h; step = 1.05 * h if s['dir'] == 'v' else 1.03 * h; top = 0.95 * h if s.get('top') else 0
    W, H = (h + 2 * pad, n * step + top + 2 * pad) if s['dir'] == 'v' else (n * step + top + 2 * pad, h + 2 * pad); T = {}
    add = lambda c, l: T.setdefault(c, []).append(l)
    for i, ch in enumerate(s['text']):
        g = GLYPH[s['font']][ch]; o = np.array([-g['w'] / 2000 * h, H / 2 - pad - top - (i + 1) * step + 0.10 * h + 0.5 * (step - h)]) if s['dir'] == 'v' else np.array([-W / 2 + pad + top + (i + 0.5) * step - g['w'] / 2000 * h, -0.5 * h + 0.10 * h])
        for k, c in (('o', s['c']), ('s', s['c2'])):
            if k in s['tube']:
                for l in g[k]:
                    add(c, thin(np.array(l, float).reshape(-1, 2), 2.0) / 1000 * h + o)
    if top:
        o = np.array([0, H / 2 - pad - top / 2]) if s['dir'] == 'v' else np.array([-W / 2 + pad + top / 2, 0])
        for l, k in icon(s['top']):
            add((s['c'], s['c2'])[k], l * top * 0.96 + o)
    for i, c in enumerate(s['b']):
        q = 0.07 + 0.085 * i; add(c, frame(W - 2 * q, H - 2 * q, 0.10))
    return W, H, T


def blocked(board, s, y0, y1, z0, z1, pad=0.12):
    """这一侧外墙的这一段有没有招牌。檐篷、空调放之前先问一声，免得插进招牌里。board 每项 (招牌, 侧, y, 中心高, 比例)。"""
    return any(b[1] == s and y0 - pad < b[2] + 0.12 and y1 + pad > b[2] - 0.12 and abs((z0 + z1) / 2 - b[3]) < (z1 - z0) / 2 + pad + layout(b[0])[1] * b[4] / 2 for b in board)


def halo(key, W, H, T, ppm=150):
    """底板上的光晕：把灯管画成 5 像素宽的线，再叠三层高斯模糊。只用 numpy，官方版 Blender 自带的 Python 也能跑。"""
    w, h = max(64, round(W * ppm)), max(64, round(H * ppm)); acc = np.zeros((h, w, 3)); pad = 80; shape = (h + 2 * pad, w + 2 * pad)
    fy, fx = np.fft.fftfreq(shape[0])[:, None], np.fft.rfftfreq(shape[1])[None]; spread = sum(k * np.exp(-2 * (np.pi * r) ** 2 * (fx * fx + fy * fy)) for r, k in ((2.5, 0.55), (8, 0.9), (26, 0.9)))
    disc = np.array([(a, b) for a in range(-2, 3) for b in range(-2, 3) if a * a + b * b < 7])
    for c, lines in T.items():
        im = np.zeros(shape)
        for l in lines:
            q = np.asarray(l, float) * [1, -1] * ppm + [W / 2 * ppm + pad, H / 2 * ppm + pad]; n = np.maximum(np.ceil(np.hypot(*(q[1:] - q[:-1]).T) * 2), 1).astype(int)
            u = np.concatenate([np.linspace(0, 1, k + 1) for k in n]); i = np.repeat(np.arange(len(n)), n + 1); p = np.floor(q[i] + (q[i + 1] - q[i]) * u[:, None]).astype(int)
            p = (p[:, None] + disc).reshape(-1, 2); im[np.clip(p[:, 1], 0, shape[0] - 1), np.clip(p[:, 0], 0, shape[1] - 1)] = 1
        g = np.clip(np.fft.irfft2(np.fft.rfft2(im) * spread, s=shape)[pad:pad + h, pad:pad + w], 0, None); acc += g[..., None] * np.array(c)
    acc = 1 - np.exp(-1.15 * acc); im = bpy.data.images.new('光晕·' + key, w, h); px = np.ones((h, w, 4), np.float32); px[..., :3] = (acc ** (1 / 2.2))[::-1]; im.pixels.foreach_set(px.ravel()); im.pack()
    return im


def art(key):
    """同一款招牌只做一次：底板网格、每种颜色一份灯管网格。正反两面都有字。"""
    if key not in ART:
        W, H, T = layout(key); s = SIGNS[key]; t = 0.09 if s['dir'] == 'v' else 0.13; r = 0.0125 if s['h'] < 1 else 0.015; tubes = []
        for c, lines in T.items():
            a = sweep(lines, -t - 0.05, r); b = a[0] * [-1, -1, 1]; tubes.append((c, mesh('灯管·' + key, np.concatenate([a[0], b]), np.concatenate([a[1], a[1] + len(b)]), [tube_mat()], attr={'end': ('POINT', np.tile(a[2], 2))})))
        x, z = W / 2, H / 2; v = np.array([(sx * x, sy * t, sz * z) for sy in (-1, 1) for sx, sz in ((-1, -1), (1, -1), (1, 1), (-1, 1))]); f = np.array([(0, 1, 2, 3), (5, 4, 7, 6), (1, 5, 6, 2), (4, 0, 3, 7), (3, 2, 6, 7), (4, 5, 1, 0)])
        uv = [(0, 0), (1, 0), (1, 1), (0, 1)] * 2 + [(-1, -1)] * 16; ART[key] = (W, H, t, tubes, mesh('底板·' + key, v, f, [board_mat(key, halo(key, W, H, T), s['p']), rust()], False, uv, (0, 0, 1, 1, 1, 1)))
    return ART[key]


# ── 放置 ─────────────────────────────────────────────────────────
def ground_links(objs):
    """灯光链接：照地面的灯不进镜面反射，积水里只映出灯管字形；照其余物体的灯照常给高光。"""
    only, rest = bpy.data.collections.new('只照地面'), bpy.data.collections.new('除地面外')
    for x in objs:
        only.objects.link(x); rest.objects.link(x)
    for q in rest.collection_objects:
        q.light_linking.link_state = 'EXCLUDE'
    GROUND.update(only=only, rest=rest)


def strike(on, wait=0, pat=STRIKE):
    """通电曲线：on 帧之前全黑。wait 是启动后偶尔再闪一次的帧。"""
    f, v = [on - 1] + [on + a for a, _ in pat], [0.0] + [b for _, b in pat]
    if wait:
        f += [wait, wait + 1, wait + 2, wait + 3, wait + 5]; v += [1.0, 0.25, 0.85, 0.35, 1.0]
    return f, v


def sign(key, M, on, gain=1.0, faces=(-1, 1), arm=None, wait=0, glossy=True, scale=1.0):
    """放一块招牌。M 是底板中心的位置和朝向；arm=(方向 ±1, 到墙距离)；faces 是哪几面放灯。"""
    W, H, t, tubes, back = art(key); M = M @ Matrix.Scale(scale, 4); f, v = strike(on, wait); obs = []
    for name, d, c in [('底板·' + key, back, (1, 1, 1))] + [('灯管·' + key, d, c) for c, d in tubes]:
        x = link(bpy.data.objects.new(name, d)); x.matrix_world = M; x.color = (*c, 0.0); keys(x, 'color', f, v, 3); obs.append(x); x.visible_shadow = d is back
    s = SIGNS[key]; c = np.array(s['c']) * 0.86 + np.array(s['b'][0]) * 0.14; c = tuple(np.clip(c / c.max(), 0.012, 1)); n = M.to_3x3() @ Vector((0, -1, 0)); n.normalize(); watt = 72 * gain * W * H * scale * scale
    for q in faces:
        p = M.translation + n * (-q) * (t + 0.16) * scale
        for tag, grp in ((('·地', 'only'), ('·物', 'rest')) if glossy and GROUND else (('', None),)):
            l = area(key + tag, p, p + n * (-q), (W * 0.92 * scale, H * 0.95 * scale), c, 1.0, neon=False); l.data.energy = 0
            if grp:
                l.light_linking.receiver_collection = GROUND[grp]
            l.visible_glossy = grp == 'rest'; keys(l.data, 'energy', f, [watt * k for k in v])
    if arm:
        d, gap = arm; e = d * W / 2; seg = [((e, 0, z), (e + d * gap / scale, 0, z), 0.035) for z in (H * 0.32, -H * 0.32)] + [((e, 0, H * 0.46), (e + d * gap / scale, 0, H * 0.46 + gap * 0.7 / scale), 0.012), ((e - d * W * 0.7, 0, H * 0.5), (e + d * gap / scale, 0, H * 0.5 + (gap + W * 0.7) * 0.55 / scale), 0.010)]
        b = link(bpy.data.objects.new('支架', mesh('支架', *beams(seg), [rust()], False))); b.matrix_world = M
    return obs
