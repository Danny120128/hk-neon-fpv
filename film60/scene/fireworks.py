"""第五幕：烟花。每颗星按带空气阻力和重力的弹道解析式算位置，几何节点只读当前帧，任何一帧都能单独渲染。

一枚弹 = 升空尾迹 + 炸开的星（每颗星一条带拖尾的细管）+ 被火光照亮的烟 + 一盏随爆闪衰减的点光。
"""
import numpy as np
from kit import *
from neon import mesh
from timeline import FPS
from world import BARGES

G = 4.6  # 燃烧中的星很轻，等效重力比 9.8 小
GOLD, SILVER, RED, GREEN, BLUE, VIOLET, AMBER, PINK, AQUA = (1.0, 0.50, 0.12), (0.92, 0.95, 1.0), (1.0, 0.07, 0.05), (0.10, 1.0, 0.22), (0.10, 0.26, 1.0), (0.60, 0.14, 1.0), (1.0, 0.32, 0.04), (1.0, 0.14, 0.42), (0.10, 0.85, 1.0)
KIND = {  # 星数, 初速, 阻力, 寿命(秒), 拖尾(秒), 管径(米), 亮度, 碎闪(拖尾有多像火星)
    'peony': (190, 150, 1.75, 2.3, 0.26, 0.42, 17, 0.0), 'mum': (230, 185, 1.75, 2.9, 0.62, 0.36, 15, 0.6), 'willow': (170, 112, 1.05, 5.4, 1.55, 0.34, 13, 0.75), 'palm': (34, 150, 1.45, 3.0, 1.05, 0.80, 17, 0.7), 'ring': (72, 128, 1.5, 2.1, 0.11, 0.50, 18, 0.0), 'small': (90, 88, 1.9, 1.6, 0.22, 0.34, 17, 0.0), 'fan': (13, 138, 1.05, 2.5, 1.15, 0.42, 11, 0.85)}
SAMPLES, SIDES = 10, 3


def plan():
    """弹单：(炸开的帧, 种类, x, y, z, 颜色, 变色, 大小)。先疏后密，1330 帧起收在大片金柳。第 1280 帧是定格，前几帧不开新弹，免得有一枚还是小白团。"""
    r = np.random.default_rng(12); S_ = []
    add = lambda f, k, x, y, z, a, b=None, s=1.0: S_.append((f, k, x + r.uniform(-8, 8), y + r.uniform(-30, 30), z + r.uniform(-8, 8), a, b or a, s))
    # 倒飞途中：东侧先起，远近错开
    for q in ((1163, 'peony', -700, -560, 250, RED, GOLD, 1.1), (1174, 'mum', -430, -520, 290, GOLD, SILVER, 1.1), (1184, 'peony', -860, -620, 215, AQUA, SILVER), (1194, 'ring', -580, -560, 240, VIOLET), (1202, 'mum', -300, -600, 315, SILVER, AQUA, 1.15), (1211, 'peony', -760, -620, 262, GREEN, GOLD), (1219, 'palm', -500, -600, 225, GOLD)):
        add(*q)
    # 高潮：三层高度，左中右轮流
    tone = [(RED, GOLD), (GOLD, SILVER), (AQUA, SILVER), (VIOLET, PINK), (GREEN, SILVER), (PINK, GOLD), (BLUE, AQUA), (AMBER, RED), (SILVER, GOLD)]
    f, i = 1226.0, 0
    while f < 1328:
        still = 1271 <= f < 1280; k = 'peony' if still else ('mum', 'peony', 'peony', 'ring', 'mum', 'palm', 'peony')[i % 7]; x = (-870, -425, -665, -200, -770, -545, -310)[i % 7]; z = (300, 212, 262, 186, 232, 322, 276)[(i * 3) % 7]; a, b = tone[(i * 4) % 9]; add(1270.0 if still else f, k, x, -640 + 60 * math.sin(i * 1.7), z + 12, a, b, r.uniform(1.2, 1.6)); f += np.interp(f, [1226, 1262, 1300], [6.2, 4.6, 3.6]); i += 1
    for i, f in enumerate(range(1230, 1334, 9)):  # 低空小弹，三艘船轮流打，相邻两枚不叠在一起
        add(f, 'small', BARGES[i * 2 % 3][0] + 150 * (i * 0.618 % 1 - 0.5), -730, r.uniform(95, 150), *tone[r.integers(9)], r.uniform(0.9, 1.2))
    for n, f in enumerate(range(1230, 1336, 15)):  # 三艘趸船齐发扇形彗星，逐发扫开
        for i, (x, y) in enumerate(BARGES):
            S_.append((f + 2 * i, 'fan', x, y, 2.0, *((GOLD, AMBER), (SILVER, AQUA), (GOLD, RED), (AQUA, BLUE))[n % 4], 1.0 if n % 2 else -1.0))
    for q in ((1332, -715, 290, 1.45), (1337, -370, 300, 1.5), (1343, -545, 350, 1.75), (1349, -900, 255, 1.4), (1353, -205, 265, 1.4), (1358, -625, 265, 1.45), (1362, -430, 322, 1.6)):  # 收尾：金柳铺满
        add(q[0], 'willow', q[1], -640, q[2], GOLD, AMBER, q[3])
    return S_


def tubes(name, groups):
    """每组是同一处炸开的一批星 (起点, 初速, 起始秒, 阻力, 寿命, 拖尾, 管径, 亮度, 碎闪, 颜色, 变色)。摊成一张网格：每颗星 SAMPLES 圈、每圈 SIDES 个点，弹道参数写成点属性。"""
    r = np.random.default_rng(77); A = {k: [] for k in ('c', 'd', 't0', 'drag', 'life', 'lag', 'ang', 'rad')}; col, F, n = {k: [] for k in ('ca', 'cb', 'gain', 'glit', 'seed', 'tail')}, [], 0; u = np.linspace(0, 1, SAMPLES); a = np.arange(SIDES) * 2 * np.pi / SIDES
    for c, d, t0, drag, life, tail, rad, gain, glit, ca, cb in groups:
        m = len(d); o = np.ones((m, SAMPLES, SIDES)); w = lambda q: (o * np.asarray(q).reshape(np.shape(q) + (1,) * (3 - np.ndim(q)))).ravel() if np.ndim(q) else np.full(o.size, float(q)); v3 = lambda q: (o[..., None] * np.asarray(q).reshape(-1, 1, 1, 3)).reshape(-1, 3)
        A['c'].append(v3(np.broadcast_to(c, (m, 3)))); A['d'].append(v3(d)); A['t0'].append(w(t0)); A['drag'].append(w(drag)); A['life'].append(w(life)); A['lag'].append((o * u[None, :, None] * np.broadcast_to(tail, m)[:, None, None]).ravel()); A['ang'].append((o * a).ravel()); A['rad'].append((o * (1 - 0.75 * u)[None, :, None] * rad).ravel())
        col['ca'].append(v3(np.broadcast_to(ca, (m, 3)))); col['cb'].append(v3(np.broadcast_to(cb, (m, 3)))); col['gain'].append(w(gain)); col['glit'].append(w(glit)); col['seed'].append(w(r.random(m))); col['tail'].append((o * u[None, :, None]).ravel())
        i = np.arange(m)[:, None, None] * SAMPLES * SIDES + np.arange(SAMPLES - 1)[None, :, None] * SIDES; j = np.arange(SIDES); k = (j + 1) % SIDES; F.append(np.stack([i + j, i + k, i + SIDES + k, i + SIDES + j], -1).reshape(-1, 4) + n); n += o.size
    d = mesh(name, *(np.concatenate(q) for q in (A['c'], F)), [star_mat()], False)
    for k, q in {**A, **col}.items():
        q = np.concatenate(q).astype(np.float32); v = q.ndim == 2; d.attributes.new(k, 'FLOAT_VECTOR' if v else 'FLOAT', 'POINT').data.foreach_set('vector' if v else 'value', q.ravel())
    return d


def stars(shells):
    """弹单 → 每枚弹的星和升空尾迹。"""
    r = np.random.default_rng(78); out = []
    for f, kind, x, y, z, ca, cb, s in shells:
        m, v0, drag, life, tail, rad, gain, glit = KIND[kind]; t0 = f / FPS; way = s; s = abs(s); m = int(m * min(1.3, s)); c = np.array([x, y, z])
        if kind == 'ring':  # 一圈星，中间一小团慢星
            t = np.arange(m) * 2 * np.pi / m; q = r.normal(size=(2, 3)); q[0] /= np.linalg.norm(q[0]); q[1] -= q[0] * (q[0] @ q[1]); q[1] /= np.linalg.norm(q[1]); d = np.cos(t)[:, None] * q[0] + np.sin(t)[:, None] * q[1]; core = r.normal(size=(m // 3, 3)); d = np.concatenate([d, core / np.linalg.norm(core, axis=1, keepdims=True) * r.uniform(0.22, 0.52, (m // 3, 1))]); gain = np.r_[np.full(m, gain), np.full(m // 3, gain * 0.35)]; m = len(d)
        elif kind == 'fan':
            q = np.radians(np.linspace(-40, 40, m)) * np.sign(way); d = np.c_[np.sin(q), 0 * q, np.cos(q)] * (1 - 0.10 * np.abs(np.sin(q)))[:, None]; t0 = t0 + np.arange(m) * 0.045
        else:  # 均匀球面
            i = np.arange(m) + 0.5; ph, th = np.arccos(1 - 2 * i / m), np.pi * (1 + 5 ** 0.5) * i; d = np.stack([np.cos(th) * np.sin(ph), np.sin(th) * np.sin(ph), np.cos(ph)], 1); d += r.normal(0, 0.05, d.shape); d *= r.uniform(0.93, 1.05, (m, 1))
        d = d * v0 * s ** 0.5; out.append((c, d, t0, drag, life * r.uniform(0.82, 1.12, m), tail, rad * s ** 0.4, gain, glit, ca, cb))
        if kind != 'fan':  # 升空尾迹：由起点、终点和飞行时间反解初速
            T, k = 1.7, 0.9; e = (1 - math.exp(-k * T)) / k; b = min(BARGES, key=lambda b: abs(b[0] - x)); o = np.array([b[0] + (x - b[0]) * 0.12, b[1], 2.0]); q = (c - o + np.array([0, 0, G / k * (T - e)])) / e; out.append((o, q[None], t0 - T, k, np.array([T]), 0.42, 0.45, 6.0, 0.8, GOLD, AMBER))
    return tubes('烟花', out)


def sparks(jets, seed=5):
    """电火花：同一套弹道，换成真实重力和毫米级的火星。jets 每项 (起点, 朝向, 起始帧, 喷多少帧, 颗数, 最快初速)。"""
    r = np.random.default_rng(seed); out = []
    for c, way, f, span, m, v in jets:
        d = r.normal(size=(m, 3)); d = d / np.linalg.norm(d, axis=1, keepdims=True) * 0.85 + np.array(way); d *= (v * r.uniform(0.25, 1.0, m) ** 1.4 / np.linalg.norm(d, axis=1))[:, None]
        out.append((np.array(c), d, f / FPS + r.random(m) ** 1.6 * span / FPS, 1.5, r.uniform(0.35, 1.0, m), r.uniform(0.025, 0.055, m), 0.0032, r.uniform(20, 70, m), 0.0, (1.0, 0.62, 0.26), (1.0, 0.22, 0.03)))
    x = link(bpy.data.objects.new('电火花', tubes('电火花', out))); md = x.modifiers.new('弹道', 'NODES'); md.node_group = flight(9.8); x.visible_shadow = x.visible_diffuse = x.visible_volume_scatter = False
    return x


def star_mat():
    m = Mat('烟花星'); M = m.math; at = lambda n, o='Fac': m.n('ShaderNodeAttribute', {'attribute_name': n}).outputs[o]; t = m.n('ShaderNodeValue', {'label': '时间', 'name': '时间'}).outputs[0]; CLOCKS.append(m.m)
    age = M('DIVIDE', M('SUBTRACT', M('SUBTRACT', t, at('t0')), at('lag')), at('life')); head = M('SUBTRACT', 1.0, at('tail')); fade = M('MULTIPLY', M('POWER', M('MAXIMUM', M('SUBTRACT', 1.0, age), 0.0), 1.35), M('GREATER_THAN', age, 0.0))
    flash = M('MULTIPLY', M('EXPONENT', M('MULTIPLY', age, -40.0)), 0.40); spark = m.n('ShaderNodeTexWhiteNoise', {'noise_dimensions': '2D'}, Vector=m.n('ShaderNodeCombineXYZ', X=M('MULTIPLY', at('seed'), 997.0), Y=M('FLOOR', M('MULTIPLY', t, 24.0))).outputs[0]).outputs['Value']; twinkle = m.mix(m.ramp(age, 0.55, 0.85), 1.0, M('MULTIPLY', M('GREATER_THAN', spark, 0.45), 1.8), 'FLOAT')
    c = m.mix(m.ramp(age, 0.30, 0.62), at('ca', 'Color'), at('cb', 'Color')); c = m.mix(M('MULTIPLY', M('POWER', head, 3.0), m.ramp(age, 0.10, 0.0)), c, (1, 0.96, 0.90, 1)); fade = M('MULTIPLY', fade, m.ramp(age, 0.0, 0.13, 0.07, 1.0))
    # 拖尾是一串正在熄灭的火星：按空间格子随机明灭，每帧换一次
    cell = m.vec('ADD', m.n('ShaderNodeVectorMath', {'operation': 'FLOOR'}, **{'0': m.vec('SCALE', m.n('ShaderNodeNewGeometry').outputs['Position'], Scale=1 / 1.7)}).outputs[0], m.n('ShaderNodeCombineXYZ', X=M('MULTIPLY', M('FLOOR', M('MULTIPLY', t, 24.0)), 17.0)).outputs[0]); grain = M('MULTIPLY', M('GREATER_THAN', m.n('ShaderNodeTexWhiteNoise', Vector=cell).outputs['Value'], 0.52), 2.1); twinkle = M('MULTIPLY', twinkle, m.mix(M('MULTIPLY', at('glit'), m.ramp(at('tail'), 0.05, 0.35)), 1.0, grain, 'FLOAT'))
    m.set(m.out, 'Surface', m.n('ShaderNodeEmission', Color=c, Strength=M('MULTIPLY', M('MULTIPLY', M('MULTIPLY', at('gain'), M('ADD', fade, flash)), twinkle), M('POWER', head, 2.7))).outputs[0]); m.m.cycles.emission_sampling = 'NONE'
    return m.m


def flight(G=G):
    """几何节点：p(τ) = c + d·(1−e^{−kτ})/k − ẑ·(G/k)·(τ − (1−e^{−kτ})/k)，再按速度方向把截面摆正。刚炸开的一瞬星体挤在一起，所以管子先细后粗、拖尾不拉回圆心，免得糊成一个白盘。没炸开和烧完的删掉。"""
    g = bpy.data.node_groups.new('烟花弹道', 'GeometryNodeTree'); g.interface.new_socket('几何', in_out='INPUT', socket_type='NodeSocketGeometry'); g.interface.new_socket('几何', in_out='OUTPUT', socket_type='NodeSocketGeometry'); L = g.links

    def n(kind, props=None, **ins):
        x = g.nodes.new(kind)
        for k, v in (props or {}).items():
            setattr(x, k, v)
        for k, v in ins.items():
            i = x.inputs[int(k[1:])] if k[1:].isdigit() else x.inputs[k.replace('_', ' ')]
            L.new(v, i) if isinstance(v, bpy.types.NodeSocket) else setattr(i, 'default_value', v)
        return x
    M = lambda op, a, b=0.0: n('ShaderNodeMath', {'operation': op}, _0=a, _1=b).outputs[0]
    V = lambda op, a, b=(0, 0, 0), **k: n('ShaderNodeVectorMath', {'operation': op}, _0=a, _1=b, **k).outputs[0]
    sc = lambda a, f: n('ShaderNodeVectorMath', {'operation': 'SCALE'}, _0=a, Scale=f).outputs[0]
    at = lambda name, kind='FLOAT': next(o for o in n('GeometryNodeInputNamedAttribute', {'data_type': kind}, Name=name).outputs if o.name == 'Attribute' and o.enabled)
    T = n('GeometryNodeInputSceneTime').outputs['Seconds']; t0, life, k = at('t0'), at('life'), at('drag'); age = M('SUBTRACT', T, t0); tau = M('MAXIMUM', M('SUBTRACT', age, at('lag')), M('MULTIPLY', M('MAXIMUM', age, 0.0), M('MULTIPLY', M('SUBTRACT', 1.0, at('glit')), 0.55))); tau = M('MINIMUM', tau, life)
    ex = M('EXPONENT', M('MULTIPLY', M('MULTIPLY', k, tau), -1.0)); e = M('DIVIDE', M('SUBTRACT', 1.0, ex), k); gk = M('DIVIDE', G, k); d = at('d', 'FLOAT_VECTOR'); z = lambda f: n('ShaderNodeCombineXYZ', Z=f).outputs[0]
    p = V('ADD', V('ADD', at('c', 'FLOAT_VECTOR'), sc(d, e)), z(M('MULTIPLY', M('MULTIPLY', gk, M('SUBTRACT', tau, e)), -1.0))); vel = V('NORMALIZE', V('ADD', sc(d, ex), z(M('MULTIPLY', M('MULTIPLY', gk, M('SUBTRACT', 1.0, ex)), -1.0))))
    s = V('NORMALIZE', V('CROSS_PRODUCT', vel, (0.31, 0.93, 0.17))); w = V('CROSS_PRODUCT', vel, s); a, r = at('ang'), M('MULTIPLY', at('rad'), M('MINIMUM', M('ADD', 0.10, M('DIVIDE', age, M('MULTIPLY', life, 0.24))), 1.0)); p = V('ADD', p, V('ADD', sc(s, M('MULTIPLY', M('COSINE', a), r)), sc(w, M('MULTIPLY', M('SINE', a), r))))
    dead = M('ADD', M('LESS_THAN', age, 0.0), M('GREATER_THAN', age, M('ADD', life, 1.6))); i, o = n('NodeGroupInput'), n('NodeGroupOutput'); q = n('GeometryNodeDeleteGeometry', {'domain': 'POINT'}, Geometry=i.outputs[0], Selection=dead); h = n('GeometryNodeSetPosition', None, Geometry=q.outputs[0], Position=p); L.new(h.outputs[0], o.inputs[0])
    return g


def flashes(shells, voices=14):
    """爆闪照亮海面、楼面和烟：十几盏点光轮流接弹。返回逐帧亮度，给烟用。"""
    f = np.arange(1140, 1441); curve = []
    for i in range(voices):
        l = bpy.data.lights.new('爆闪', 'POINT'); l.shadow_soft_size = 16; x = link(bpy.data.objects.new('爆闪', l)); x.visible_glossy = x.visible_camera = x.visible_volume_scatter = False; mine = shells[i::voices]; F, P, C, E = [1100], [mine[0][2:5]], [mine[0][5]], [(1100, 0.0)]
        for b, kind, px, py, pz, ca, cb, s in mine:
            k = {'willow': 1.5, 'small': 0.35, 'fan': 0.30}.get(kind, 1.0) * abs(s); pz += 45 * (kind == 'fan'); F.append(b); P.append((px, py, pz)); C.append(ca); E += [(b - 0.5, 0.0), (b, 1.9e6 * k), (b + 3, 1.3e6 * k), (b + 14, 0.6e6 * k), (b + 34, 0.17e6 * k), (b + 48, 0.0)]
        E = sorted(E); last = -1; E = [(last := max(a, last + 0.01), b) for a, b in E]
        for j in range(3):
            keys(x, 'location', F, [p[j] for p in P], j, 'CONSTANT'); keys(l, 'color', F, [0.25 + 0.75 * c[j] for c in C], j, 'CONSTANT')
        keys(l, 'energy', [e[0] for e in E], [e[1] for e in E])
    return f


def smoke(shells):
    """硝烟：炸点附近的软边烟团，顺风漂、慢慢散开，颜色跟着附近的爆闪走。"""
    m = Mat('硝烟'); M = m.math; o = m.n('ShaderNodeObjectInfo'); c = m.n('ShaderNodeTexCoord').outputs['Object']; q = m.vec('ADD', c, m.n('ShaderNodeCombineXYZ', X=M('MULTIPLY', o.outputs['Random'], 31.0), Y=M('MULTIPLY', o.outputs['Random'], 17.0)).outputs[0]); n = m.n('ShaderNodeTexNoise', Vector=q, Scale=1.6, Detail=6.0, Roughness=0.58, Distortion=0.5).outputs[0]
    a = M('MULTIPLY', M('MULTIPLY', m.ramp(m.vec('LENGTH', c), 1.0, 0.15), m.ramp(n, 0.40, 0.74)), o.outputs['Alpha']); m.set(m.out, 'Surface', m.n('ShaderNodeMixShader', **{'0': a, '1': m.n('ShaderNodeBsdfTransparent').outputs[0], '2': m.n('ShaderNodeEmission', Color=o.outputs['Color'], Strength=1.0).outputs[0]}).outputs[0]); m.m.cycles.emission_sampling = 'NONE'
    d = mesh('烟团', [(-1, 0, -1), (1, 0, -1), (1, 0, 1), (-1, 0, 1)], [(0, 1, 2, 3)], [m.m], False); big = [s for s in shells if s[1] not in ('fan', 'small')]; f = np.arange(1150, 1441, 2.0)
    for i, (b, kind, x, y, z, ca, cb, s) in enumerate(big):
        if i % 2 and kind != 'willow':
            continue
        t = np.clip((f - b) / FPS, 0, None); R = 46 * s * (1 - np.exp(-1.6 * t)) + 9 * t + 6; ob = link(bpy.data.objects.new('硝烟', d)); ob.visible_shadow = ob.visible_diffuse = False; g = np.zeros((len(f), 3))
        for b2, k2, x2, y2, z2, c2, _, s2 in shells:
            w = np.exp(-((x2 - x) ** 2 + (z2 - z) ** 2) / (2 * 120.0 ** 2)) * {'fan': 0.2, 'small': 0.3}.get(k2, 1.0); e = np.where(f >= b2, np.exp(-(f - b2) / 17.0), 0) * w; g += e[:, None] * (np.array(c2) * 0.8 + 0.2)
        for j, p in enumerate((x + 5.5 * t, np.full(len(f), y + 26), z - 1.2 * t)):
            keys(ob, 'location', f, p, j)
        for j in range(3):
            keys(ob, 'scale', f, R if j != 1 else np.ones(len(f)), j); keys(ob, 'color', f, 0.55 * g[:, j] + 0.002, j)
        keys(ob, 'color', f, np.where(f >= b, np.clip(t / 0.5, 0, 1) * np.exp(-t / 4.2) * 0.85, 0), 3)


def build():
    sh = sorted(plan()); x = link(bpy.data.objects.new('烟花', stars(sh))); md = x.modifiers.new('弹道', 'NODES'); md.node_group = flight(); x.visible_shadow = x.visible_diffuse = x.visible_volume_scatter = False; flashes(sh); smoke(sh)
    return sh
