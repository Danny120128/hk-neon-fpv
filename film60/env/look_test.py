#!/usr/bin/env python3
"""阶段一的画面试渲：用真实资产搭一小段湿巷，检验整条渲染链，不是正片场景。

  python film60/env/look_test.py --out DIR                    断电、通电各一张：DIR/off.png、DIR/on.png
  python film60/env/look_test.py --out DIR --state on --crop 0.6,1,0.4,1   只渲局部，看原尺寸细节
覆盖：glTF 导入、PBR 湿路面、体积雾、HDR 自发光、灯光链接、景深、动态模糊、AgX、合成器 Fog Glow、720p 32 采样 + OpenImageDenoise。
先跑 assets/fetch.py 下载素材。
"""
import argparse, contextlib, io, json, math, random, resource, sys, time
from pathlib import Path
import bpy
from mathutils import Matrix, Vector

CACHE = Path(__file__).resolve().parents[1] / 'assets' / 'cache'
a = argparse.ArgumentParser(); a.add_argument('--state', choices=('on', 'off', 'both'), default='both'); a.add_argument('--out', required=True); a.add_argument('--crop'); a.add_argument('--no-rain', action='store_true')
a.add_argument('--samples', type=int, default=32); a.add_argument('--res', default='1280x720'); a.add_argument('--threads', type=int, default=0); a.add_argument('--save')
o = a.parse_args(sys.argv[sys.argv.index('--') + 1:] if '--' in sys.argv else sys.argv[1:])
SWITCH, LAMPS = [], []  # 通电开关：灯管材质里的数值节点、霓虹面光（记住满功率）
rnd = random.Random(60); T0 = time.time()

bpy.ops.wm.read_factory_settings(use_empty=True)
S = bpy.context.scene


def link(ob):
    S.collection.objects.link(ob)
    return ob


# ── 导入：每个模型只读一次，之后按部件复制引用 ─────────────────────────
LIB = {}


def lib(mid):
    if mid not in LIB:
        p = next(iter(sorted((CACHE / 'models' / mid).glob('**/*.gl*'))))
        old = set(bpy.data.objects)
        with contextlib.redirect_stdout(io.StringIO()):
            bpy.ops.import_scene.gltf(filepath=str(p))
        bpy.context.view_layer.update()
        new = [x for x in bpy.data.objects if x not in old]
        LIB[mid] = {x.name.split('.')[0] if x.name.split('.')[-1].isdigit() else x.name: (x.data, x.matrix_world.copy()) for x in new if x.type == 'MESH'}
        LIB[mid]['*'] = [(x.data, x.matrix_world.copy()) for x in new if x.type == 'MESH']
        for x in new:
            bpy.data.objects.remove(x)
    return LIB[mid]


def put(parts, M):
    return [link(_ob(d, M @ m)) for d, m in parts]


def _ob(d, m):
    x = bpy.data.objects.new(d.name, d)
    x.matrix_world = m
    return x


def place(mid, loc, rz=0.0, scale=1.0, only=None, off=(0, 0, 0)):
    L = lib(mid)
    parts = L['*'] if only is None else [L[k] for k in only]
    return put(parts, Matrix.Translation(loc) @ Matrix.Rotation(math.radians(rz), 4, 'Z') @ Matrix.Scale(scale, 4) @ Matrix.Translation(off))


# ── 材质 ─────────────────────────────────────────────────────────
class Mat:
    def __init__(s, name):
        s.m = bpy.data.materials.new(name); s.m.use_nodes = True
        s.t = s.m.node_tree; s.t.nodes.clear()
        s.out = s.n('ShaderNodeOutputMaterial')

    def n(s, kind, props=None, **ins):
        x = s.t.nodes.new(kind)
        for k, v in (props or {}).items():
            setattr(x, k, v)
        for k, v in ins.items():
            s.set(x, k.replace('_', ' '), v)
        return x

    def set(s, x, k, v):
        i = x.inputs[int(k)] if k.isdigit() else x.inputs[k]
        if isinstance(v, bpy.types.NodeSocket):
            s.t.links.new(v, i)
        else:
            i.default_value = v

    def math(s, op, *v, clamp=False):
        x = s.n('ShaderNodeMath', {'operation': op, 'use_clamp': clamp})
        for i, q in enumerate(v):
            s.set(x, str(i), q)
        return x.outputs[0]

    def ramp(s, v, lo, hi, a=0.0, b=1.0):
        x = s.n('ShaderNodeMapRange', {'interpolation_type': 'SMOOTHSTEP'}, Value=v, From_Min=lo, From_Max=hi, To_Min=a, To_Max=b)
        return x.outputs[0]

    def img(s, path, vec, color=False, box=False):
        im = bpy.data.images.load(str(path), check_existing=True)
        im.colorspace_settings.name = 'sRGB' if color else 'Non-Color'
        x = s.n('ShaderNodeTexImage', {'image': im, **({'projection': 'BOX', 'projection_blend': 0.2} if box else {})}, Vector=vec)
        return x.outputs[0]

    def mix(s, f, x, y, kind='RGBA'):
        q = s.n('ShaderNodeMix', {'data_type': kind})
        ia = {'RGBA': (6, 7, 2), 'FLOAT': (2, 3, 0), 'VECTOR': (4, 5, 1)}[kind]
        s.set(q, '0', f); s.set(q, str(ia[0]), x); s.set(q, str(ia[1]), y)
        return q.outputs[ia[2]]


def tex(mid):
    """Poly Haven 与 ambientCG 文件名不同，统一成同一组键。"""
    fs = [f for f in (CACHE / 'materials' / mid / '2k').iterdir() if f.suffix in ('.jpg', '.png', '.exr')]
    pick = lambda *ks: next((f for k in ks for f in fs if f.stem.endswith(k)), None)
    return {'Diffuse': pick('Diffuse', '_Color'), 'Rough': pick('Rough', '_Roughness'), 'nor_gl': pick('nor_gl', '_NormalGL'), 'Displacement': pick('Displacement', '_Displacement')}


def wet_ground(name, mid, size, puddle=0.53, pools=()):
    """真实沥青 + 一层水：低洼处积水成镜面，其余潮湿发暗，骨料尖上有碎高光。
    pools 是指定位置的水洼 (x, y, 半宽, 半长)，用来保证镜头前有倒影。"""
    m, T = Mat(name), tex(mid)
    pos = m.n('ShaderNodeNewGeometry').outputs['Position']
    uv = m.n('ShaderNodeVectorMath', {'operation': 'SCALE'}, **{'0': pos, 'Scale': 1 / size}).outputs[0]
    col, rough, nor, hei = m.img(T['Diffuse'], uv, True), m.img(T['Rough'], uv), m.img(T['nor_gl'], uv), m.img(T['Displacement'], uv)
    big = m.n('ShaderNodeTexNoise', Vector=pos, Scale=0.62, Detail=4.0, Roughness=0.5).outputs[0]
    lvl = m.math('SUBTRACT', big, m.math('MULTIPLY', m.math('SUBTRACT', hei, 0.5), 0.30))
    for px, py, rx, ry in pools:
        q = m.n('ShaderNodeVectorMath', {'operation': 'MULTIPLY'}, **{'0': m.n('ShaderNodeVectorMath', {'operation': 'SUBTRACT'}, **{'0': pos, '1': (px, py, 0)}).outputs[0], '1': (1 / rx, 1 / ry, 0)}).outputs[0]
        lvl = m.math('ADD', lvl, m.ramp(m.n('ShaderNodeVectorMath', {'operation': 'LENGTH'}, **{'0': q}).outputs[1], 1.0, 0.25, 0.0, 0.20))
    pud = m.ramp(lvl, puddle - 0.012, puddle + 0.022)
    damp = m.ramp(lvl, puddle - 0.20, puddle, 0.55, 1.0)
    bumpy = m.n('ShaderNodeNormalMap', Strength=m.mix(pud, 1.0, 0.0, 'FLOAT'), Color=nor).outputs[0]
    rip = m.math('ADD', m.n('ShaderNodeTexNoise', Vector=pos, Scale=22.0, Detail=1.0).outputs[0], m.math('MULTIPLY', m.n('ShaderNodeTexNoise', Vector=pos, Scale=64.0, Detail=0.0).outputs[0], 0.4))
    film = m.n('ShaderNodeBump', Strength=0.09, Distance=0.004, Height=rip).outputs[0]  # 雨点打出的细波
    base = m.mix(m.math('MULTIPLY', damp, 0.66), col, (0.003, 0.0033, 0.004, 1))
    b = m.n('ShaderNodeBsdfPrincipled', Base_Color=base, Roughness=m.mix(damp, rough, m.math('MULTIPLY', rough, 0.62), 'FLOAT'), Normal=bumpy,
            Coat_Weight=m.mix(pud, m.math('MULTIPLY', damp, 0.60), 1.0, 'FLOAT'), Coat_Roughness=m.mix(pud, 0.11, 0.012, 'FLOAT'), Coat_IOR=1.33,
            Coat_Normal=m.mix(pud, bumpy, film, 'VECTOR'))
    m.set(m.out, 'Surface', b.outputs[0])
    return m.m


def wall_mat(name, mid, size, depth, tint=(1, 1, 1, 1), dry=0.55):
    """真实墙面 + 真实渗漏贴图：水痕处发暗、变滑；depth 是凹凸的实际深度（米）。"""
    m, T, L = Mat(name), tex(mid), tex('Leaking012A')
    pos = m.n('ShaderNodeNewGeometry').outputs['Position']
    at = lambda k, off=(0, 0, 0): m.n('ShaderNodeVectorMath', {'operation': 'ADD'}, **{'0': m.n('ShaderNodeVectorMath', {'operation': 'SCALE'}, **{'0': pos, 'Scale': k}).outputs[0], '1': off}).outputs[0]
    uv = at(1 / size)
    col, rough, hei = m.img(T['Diffuse'], uv, True, True), m.img(T['Rough'], uv, box=True), m.img(T['Displacement'], uv, box=True)
    drip = m.ramp(m.math('SUBTRACT', 1.0, m.img(L['Diffuse'], at(1 / 1.7, (0.3, 0.1, 0.4)), False, True)), 0.015, 0.20)
    z = m.n('ShaderNodeSeparateXYZ', Vector=pos).outputs[2]
    foot = m.math('MULTIPLY', m.ramp(z, 1.3, 0.0), m.n('ShaderNodeTexNoise', Vector=pos, Scale=3.0, Detail=5.0).outputs[0])  # 墙脚溅湿
    grime = m.n('ShaderNodeTexNoise', Vector=pos, Scale=0.7, Detail=8.0, Roughness=0.62).outputs[0]
    wet = m.math('MAXIMUM', drip, m.ramp(foot, 0.22, 0.42))
    c = m.n('ShaderNodeMix', {'data_type': 'RGBA', 'blend_type': 'MULTIPLY'}); m.set(c, '0', 1.0); m.set(c, '6', col); m.set(c, '7', tint)
    dim = m.math('MULTIPLY', m.ramp(grime, 0.30, 0.72, 0.35, 1.0), m.mix(wet, dry, 0.20, 'FLOAT'))
    base = m.n('ShaderNodeVectorMath', {'operation': 'SCALE'}, **{'0': c.outputs[2], 'Scale': dim}).outputs[0]
    b = m.n('ShaderNodeBsdfPrincipled', Base_Color=base, Roughness=m.mix(wet, m.math('MULTIPLY', rough, 0.85), 0.20, 'FLOAT'),
            Normal=m.n('ShaderNodeBump', Strength=1.0, Distance=depth, Height=hei).outputs[0])
    m.set(m.out, 'Surface', b.outputs[0])
    return m.m


def glow(name, color, core, edge):
    """灯管：正对镜头的管芯惨白，擦边处是饱和色；断电时是灰白玻璃。由一个 0–1 开关量控制。"""
    m = Mat(name)
    k = m.ramp(m.n('ShaderNodeLayerWeight', Blend=0.5).outputs['Facing'], 0.12, 0.62)
    lp = m.n('ShaderNodeLightPath')
    seen = m.math('SUBTRACT', 1.0, m.math('MAXIMUM', lp.outputs['Is Diffuse Ray'], lp.outputs['Is Volume Scatter Ray']))  # 照明交给同色面光，避免重复计光和噪点
    e = m.n('ShaderNodeEmission', Color=m.mix(k, (*[0.5 + 0.5 * v for v in color], 1), (*color, 1)), Strength=m.math('MULTIPLY', m.mix(k, core, edge, 'FLOAT'), seen))
    g = m.n('ShaderNodeBsdfPrincipled', Base_Color=(0.32, 0.33, 0.33, 1), Roughness=0.12, Transmission_Weight=0.4)
    sw = m.n('ShaderNodeValue', {'label': '通电'}).outputs[0]; SWITCH.append(sw)
    m.set(m.out, 'Surface', m.n('ShaderNodeMixShader', **{'0': sw, '1': g.outputs[0], '2': e.outputs[0]}).outputs[0])
    m.m.cycles.emission_sampling = 'NONE'
    return m.m


def lamp_glass(name, color, strength):
    m = Mat(name)
    m.set(m.out, 'Surface', m.n('ShaderNodeEmission', Color=(*color, 1), Strength=strength).outputs[0])
    m.m.cycles.emission_sampling = 'NONE'
    return m.m


def solid(name, c, rough, metal=0.0):
    m = Mat(name)
    m.set(m.out, 'Surface', m.n('ShaderNodeBsdfPrincipled', Base_Color=(*c, 1), Roughness=rough, Metallic=metal).outputs[0])
    return m.m


# ── 小巷：巷宽 3.4 m，沿 +Y 伸展 ───────────────────────────────────
HALF = 1.7
KIT = lib('modular_factory_facade')
WALLS = [wall_mat('旧混凝土', 'dirty_concrete', 3.0, 0.035), wall_mat('长条瓷砖', 'long_white_tiles', 1.27, 0.008, (0.80, 0.92, 0.84, 1)), wall_mat('清水墙', 'concrete_wall_008', 2.71, 0.025, (0.95, 1.0, 1.0, 1))]


def bay(name):
    """一个 3 m 开间：墙板加上落在它范围里的门窗，全部换算到开间左下角为原点。"""
    d, m = KIT[name]
    q = [m @ v.co for v in d.vertices]
    x0, x1, z0, z1, y0 = min(p.x for p in q), max(p.x for p in q), min(p.z for p in q), max(p.z for p in q), min(p.y for p in q)
    out = []
    for d2, m2 in KIT['*']:
        c = m2 @ (sum((Vector(k) for k in _ob_box(d2)), Vector()) / 8)
        if x0 < c.x < x1 and z0 < c.z < z1 and abs(c.y - y0) < 0.6:
            out.append((d2, Matrix.Translation((-x0, -y0, -z0)) @ m2))
    return out, x1 - x0


def _ob_box(d):
    xs, ys, zs = zip(*[v.co for v in d.vertices])
    return [(x, y, z) for x in (min(xs), max(xs)) for y in (min(ys), max(ys)) for z in (min(zs), max(zs))]


GROUND = ['wall_door_garage_centered_01', 'wall_door_recessed_large_01', 'wall_door_centered_small_01', 'wall_door_garage_door_01']
UPPER = ['wall_window_centered_large_01', 'wall_window_centered_medium_01', 'wall_window_centered_double_01', 'wall_window_offset_small_01', 'wall_window_centered_large_03']
BAYS = {n: bay(n) for n in GROUND + UPPER + ['wall_standard_standard_01']}
painted = {}


def repaint(d, k):
    """同一块网格换墙面材质；门窗铁件保持原材质。"""
    if (d.name, k) not in painted:
        c = d.copy()
        for i, m in enumerate(c.materials):
            if m and ('wall' in m.name or 'brick' in m.name or 'trim' in m.name):
                c.materials[i] = WALLS[k]
        painted[d.name, k] = c
    return painted[d.name, k]


for side in (-1, 1):
    y, seq = -7.0, 0
    while y < 38:
        n = GROUND[(seq * 3 + (side > 0) * 2) % 4]
        parts, w = BAYS[n]
        k = rnd.randrange(3)
        for lv in range(7):
            xs = [(parts, 0.0)] if lv == 0 else [(BAYS[rnd.choice(UPPER) if rnd.random() < 0.8 else 'wall_standard_standard_01'][0], 3.0 * j) for j in range(round(w / 3))]
            for ps, dx in xs:
                # 套件正面朝 -Y：左墙转 90° 朝 +X，右墙转 -90° 朝 -X
                M = Matrix.Translation((-HALF, y + dx, 3.0 * lv)) @ Matrix.Rotation(math.pi / 2, 4, 'Z') if side < 0 else Matrix.Translation((HALF, y + w - dx, 3.0 * lv)) @ Matrix.Rotation(-math.pi / 2, 4, 'Z')
                put([(repaint(d, k), m) for d, m in ps], M)
        y += w; seq += 1

bm = bpy.data.meshes.new('地面'); bm.from_pydata([(-9, -8, 0), (9, -8, 0), (9, 70, 0), (-9, 70, 0)], [], [(0, 1, 2, 3)])
ground = link(bpy.data.objects.new('地面', bm)); bm.materials.append(wet_ground('湿沥青', 'asphalt_02', 3.0, pools=((0.05, 0.75, 1.15, 1.5), (-0.35, 5.2, 0.8, 1.3))))

# 外墙设备与杂物，全部是真实模型
PIPE = lib('modular_pipes')


def riser(side, y, kind, gap=0.0, n=9):
    """贴墙立管：2 m 一节，每节一个管卡。kind = pvc / metal。"""
    tube, clip = PIPE[f'pipe_200cm_{kind}'], PIPE[f'pipe_support_{kind}']
    for i in range(n):
        M = Matrix.Translation((side * (HALF - 0.10 - gap), y, 2.0 * i + 0.02)) @ Matrix.Rotation(math.pi / 2 * -side, 4, 'Z')
        put([(tube[0], Matrix.Translation((1.40 if kind == 'pvc' else -0.70, 0, 0)) @ tube[1]), (clip[0], Matrix.Translation((2.0 if kind == 'pvc' else -0.10, 0, 0)) @ clip[1])], M)


for side, y, kind in ((-1, 4.72, 'pvc'), (-1, 4.90, 'metal'), (1, 2.05, 'metal'), (1, 6.72, 'pvc'), (1, 6.92, 'metal'), (-1, 8.6, 'pvc'), (-1, 11.4, 'metal'), (1, 12.3, 'pvc'), (1, 15.4, 'metal'), (-1, 16.2, 'pvc')):
    riser(side, y, kind)
for y, z, s, r in ((2.2, 3.15, 1, 0), (5.4, 3.3, -1, 1), (7.3, 5.9, 1, 1), (4.1, 6.2, -1, 0), (10.8, 3.2, 1, 0), (12.6, 3.4, -1, 1), (15.0, 6.1, 1, 1), (9.2, 8.9, -1, 0), (17.5, 3.3, -1, 0), (13.0, 8.8, 1, 0)):
    place('exterior_aircon_unit', (s * (HALF - 0.22), y, z), 90 if s < 0 else -90, 1, [['exterior_aircon_unit', 'exterior_aircon_unit_rusted'][r]], (0.5 if r == 0 else -0.5, 0, 0))
place('metal_trash_can', (-1.25, 3.1, 0), 100, 1); place('trashbag', (-1.18, 4.05, 0), 30); place('trashbag', (-1.32, 4.55, 0), 160, 0.9)
place('small_lpg_tank', (1.36, 2.55, 0), 20); place('small_lpg_tank', (1.33, 3.02, 0), 200)
place('plastic_crate_03', (1.33, 4.3, 0), 84); place('plastic_crate_01', (1.33, 4.33, 0.27), 12); place('cardboard_box_01', (-1.32, 7.0, 0), 12); place('cardboard_box_01', (-1.30, 7.02, 0.33), 40, 0.9)
place('utility_box_01', (1.42, 6.2, 0), -90); place('plastic_monobloc_chair_01', (-1.15, 9.4, 0), 70); place('hand_truck', (1.35, 8.2, 0), -110)
place('water_manhole_cover', (0.35, 3.3, -0.028), 10); place('security_camera_01', (1.55, 5.0, 3.0), -90)
taxi = place('taxi_red', (0.35, 27.5, 0), 82)

# ── 灯光：断电时只剩一盏冷壁灯和巷口的微光 ─────────────────────────
def area(name, loc, look, size, color, watt, spread=180, neon=True):
    l = bpy.data.lights.new(name, 'AREA'); l.shape = 'RECTANGLE'; l.size, l.size_y = size; l.color = color; l.energy = watt; l.spread = math.radians(spread)
    # 中心亮、边缘渐隐：湿墙和积水会把面光照出来，硬边矩形一眼就假
    l.use_nodes = True; t = l.node_tree; em = next(n for n in t.nodes if n.type == 'EMISSION')
    geo, sub, ln, mp = (t.nodes.new(k) for k in ('ShaderNodeNewGeometry', 'ShaderNodeVectorMath', 'ShaderNodeVectorMath', 'ShaderNodeMapRange'))
    sub.operation, ln.operation, mp.interpolation_type = 'SUBTRACT', 'LENGTH', 'SMOOTHERSTEP'; sub.inputs[1].default_value = (0.5, 0.5, 0)
    for k, v in (('From Min', 0.5), ('From Max', 0.0), ('To Min', 0.0), ('To Max', 3.6)):
        mp.inputs[k].default_value = v
    t.links.new(geo.outputs['Parametric'], sub.inputs[0]); t.links.new(sub.outputs[0], ln.inputs[0]); t.links.new(ln.outputs['Value'], mp.inputs['Value']); t.links.new(mp.outputs[0], em.inputs['Strength'])
    x = link(bpy.data.objects.new(name, l)); x.location = loc; x.rotation_euler = (Vector(look) - Vector(loc)).to_track_quat('-Z', 'Y').to_euler(); x.visible_camera = False
    if neon:
        LAMPS.append((x, watt))
    return x


COLD = (0.60, 0.79, 1.0)
for x in place('security_light', (HALF - 0.02, 11.6, 3.9), -90):
    if 'glass' in x.name:
        x.data = x.data.copy(); x.data.materials[0] = lamp_glass('冷灯罩', COLD, 14)
area('冷壁灯', (HALF - 0.42, 11.5, 3.50), (HALF - 2.25, 10.6, 0), (0.22, 0.22), COLD, 34, 140, neon=False)
area('巷口天光', (0.5, 48, 13), (0, 14, 0), (13, 10), (0.42, 0.58, 0.9), 180, 100, neon=False)

RED, GREEN, PINK, CYAN, AMBER = (1.0, 0.035, 0.03), (0.05, 1.0, 0.16), (1.0, 0.05, 0.36), (0.03, 0.62, 1.0), (1.0, 0.36, 0.05)
board = solid('招牌底板', (0.02, 0.022, 0.025), 0.35, 0.6)
sg = {'Neon.Green': glow('绿管', GREEN, 26, 9), 'Neon.Yellow': glow('红管', RED, 30, 11)}


def reskin(obs, table):  # 按材质名前缀换材质
    for x in obs:
        x.data = x.data.copy()
        for i, m in enumerate(x.data.materials):
            for k, v in table.items():
                if m and m.name.split('.0')[0].startswith(k):
                    x.data.materials[i] = v


reskin(taxi, {'glass': solid('车窗', (0.012, 0.014, 0.016), 0.03)})
p = place('neon_pawn', (0.86, 7.6, 3.85), 0, 1.3)
for x in [x for x in p if x.data.materials[0].name.startswith('Glass')]:  # 套在灯管外的玻璃壳会挡光，去掉
    p.remove(x); bpy.data.objects.remove(x)
reskin(p, {**sg, 'Black': board})
q = place('neon_meido', (-0.86, 12.5, 5.75), 0, 0.78)
reskin(q, {'Neon.Bulb': glow('招牌红字', RED, 26, 10), 'Neon.Outline': glow('字边粉', PINK, 7, 5), 'Neon.Box.Bulb': glow('框青', CYAN, 24, 9), 'Neon.Box.Outline': glow('框外', CYAN, 4, 3), 'Text.Material': board, 'Lamp': board, 'Neon.Board': board})


# 灯光链接：同一块招牌拆成两盏。照地面的那盏不进镜面反射，积水映出的是灯管字形；其余物体照常吃高光
only, rest = bpy.data.collections.new('只照地面'), bpy.data.collections.new('除地面外')
only.objects.link(ground); rest.objects.link(ground); rest.collection_objects[0].light_linking.link_state = 'EXCLUDE'


def sign(n, x, y, z, w, h, c, watt, back=False):
    for tag, group in (('·地', only), ('·物', rest)):
        l = area(n + tag, (x, y, z), (x, y + (1 if back else -1), z), (w, h), c, watt)
        l.light_linking.receiver_collection = group; l.visible_glossy = group is rest


sign('押·绿', 0.86, 7.40, 4.75, 1.5, 1.7, GREEN, 95); sign('押·红', 0.86, 7.39, 3.85, 0.9, 0.9, RED, 70); sign('押·背', 0.86, 7.75, 4.45, 1.2, 1.9, GREEN, 60, True)
sign('餐室·红', -0.86, 12.33, 6.05, 0.9, 3.8, RED, 260); sign('餐室·青', -0.86, 12.31, 6.05, 1.4, 4.6, CYAN, 120); sign('餐室·背', -0.86, 12.85, 6.05, 1.4, 4.4, PINK, 220, True)
area('巷口街灯', (0.6, 42, 7.5), (0, 22, 0), (6, 4), AMBER, 560); area('巷口霓虹', (-1.6, 43, 5), (0.3, 24, 1), (4, 6), PINK, 420)
area('机后·红', (1.45, -2.2, 3.4), (-1.7, 2.6, 0.9), (0.4, 2.2), RED, 75, 110); area('机后·青', (-1.45, -2.6, 3.4), (1.7, 2.4, 0.9), (0.4, 2.2), CYAN, 60, 110)

# ── 体积雾、夜空 ──────────────────────────────────────────────────
fog = Mat('雨雾'); v = [(x, y, z) for x in (-8, 8) for y in (-7.5, 60) for z in (-0.5, 26)]
fm = bpy.data.meshes.new('雾域'); fm.from_pydata(v, [], [(0, 1, 3, 2), (4, 6, 7, 5), (0, 4, 5, 1), (2, 3, 7, 6), (0, 2, 6, 4), (1, 5, 7, 3)])
fog.set(fog.out, 'Volume', fog.n('ShaderNodeVolumeScatter', Color=(0.86, 0.92, 1.0, 1), Density=0.0055, Anisotropy=0.70).outputs[0]); fm.materials.append(fog.m); link(bpy.data.objects.new('雾域', fm))
w = bpy.data.worlds.new('夜'); S.world = w; w.use_nodes = True
bg = w.node_tree.nodes['Background']; bg.inputs[0].default_value = (0.0012, 0.0017, 0.0032, 1); bg.inputs[1].default_value = 1.0

# ── 雨丝：细长三棱柱，随风略斜 ────────────────────────────────────
vs, fs = [], []
for _ in range(9000):
    x, y, z, L, r = rnd.uniform(-HALF, HALF), rnd.uniform(0.6, 26), rnd.uniform(0, 9), rnd.uniform(0.18, 0.42), rnd.uniform(0.0004, 0.0007)
    k = len(vs)
    for h in (0, 1):
        for j in range(3):
            t = 2.094 * j
            vs.append((x + r * math.cos(t) + 0.05 * h * L, y + r * math.sin(t), z + L * h))
    fs += [(k, k + 1, k + 4, k + 3), (k + 1, k + 2, k + 5, k + 4), (k + 2, k, k + 3, k + 5)]
rm = bpy.data.meshes.new('雨'); rm.from_pydata(vs, [], fs); R = Mat('雨水')
lit = R.n('ShaderNodeMixShader', **{'0': 0.25, '1': R.n('ShaderNodeBsdfTranslucent', Color=(0.95, 0.97, 1, 1)).outputs[0], '2': R.n('ShaderNodeBsdfGlossy', Roughness=0.18).outputs[0]})
R.set(R.out, 'Surface', R.n('ShaderNodeMixShader', **{'0': 0.30, '1': R.n('ShaderNodeBsdfTransparent').outputs[0], '2': lit.outputs[0]}).outputs[0]); rm.materials.append(R.m)
rx = link(bpy.data.objects.new('雨', rm)); rx.visible_shadow = rx.visible_diffuse = rx.visible_volume_scatter = False; rx.hide_render = o.no_rain

# ── 相机、渲染、合成 ───────────────────────────────────────────────
cam = link(bpy.data.objects.new('机', bpy.data.cameras.new('机'))); S.camera = cam
cam.data.lens, cam.data.sensor_width = 18, 36; cam.location = (0.10, -1.0, 0.40); cam.rotation_euler = (Vector((-0.02, 12, 1.30)) - cam.location).to_track_quat('-Z', 'Y').to_euler()  # 贴地、广角，招牌和倒影同框
cam.data.dof.use_dof = True; cam.data.dof.focus_distance = 9.0; cam.data.dof.aperture_fstop = 2.8; cam.data.clip_start = 0.02; cam.data.clip_end = 300
# 机位以每秒 2.4 m 前推，快门只开 0.22 帧：验证动态模糊可用且不糊
for f, dy in ((1, -0.1), (3, 0.1)):
    cam.location.y += dy; cam.keyframe_insert('location', index=1, frame=f); cam.location.y -= dy
S.render.fps = 24; S.frame_set(2); S.render.use_motion_blur = True; S.render.motion_blur_shutter = 0.22
c = S.cycles; S.render.engine = 'CYCLES'; c.device = 'CPU'; c.samples = o.samples; c.use_adaptive_sampling = True; c.adaptive_threshold = 0.02
c.use_denoising = True; c.denoiser = 'OPENIMAGEDENOISE'; c.denoising_input_passes = 'RGB_ALBEDO_NORMAL'; c.denoising_prefilter = 'ACCURATE'
c.max_bounces, c.diffuse_bounces, c.glossy_bounces, c.transmission_bounces, c.volume_bounces, c.transparent_max_bounces = 8, 3, 4, 6, 0, 16
c.sample_clamp_indirect = 4.0; c.caustics_reflective = c.caustics_refractive = False; c.seed = 60
if o.threads:
    S.render.threads_mode = 'FIXED'; S.render.threads = o.threads
S.render.resolution_x, S.render.resolution_y = map(int, o.res.split('x')); S.render.resolution_percentage = 100
S.view_settings.view_transform = 'AgX'; S.view_settings.look = 'AgX - Punchy'; S.view_settings.exposure = 0.3
g = bpy.data.node_groups.new('合成', 'CompositorNodeTree'); S.compositing_node_group = g; g.interface.new_socket('Image', in_out='OUTPUT', socket_type='NodeSocketColor')
rl, gl, out = g.nodes.new('CompositorNodeRLayers'), g.nodes.new('CompositorNodeGlare'), g.nodes.new('NodeGroupOutput')
gl.inputs['Type'].default_value = 'Fog Glow'; gl.inputs['Quality'].default_value = 'High'; gl.inputs['Threshold'].default_value = 2.0; gl.inputs['Strength'].default_value = 0.16; gl.inputs['Size'].default_value = 0.55
g.links.new(rl.outputs['Image'], gl.inputs['Image']); g.links.new(gl.outputs['Image'], out.inputs[0])
S.render.compositor_device = 'CPU'; S.render.image_settings.file_format = 'PNG'
if o.crop:
    x0, x1, y0, y1 = map(float, o.crop.split(',')); S.render.use_border = S.render.use_crop_to_border = True
    S.render.border_min_x, S.render.border_max_x, S.render.border_min_y, S.render.border_max_y = x0, x1, y0, y1


def power(v):
    for q in SWITCH:
        q.default_value = v
    for x, w0 in LAMPS:
        x.data.energy = w0 * v; x.hide_render = v == 0


out_dir = Path(o.out).resolve(); out_dir.mkdir(parents=True, exist_ok=True)
tris = sum(len(x.data.loop_triangles) or (x.data.calc_loop_triangles() or len(x.data.loop_triangles)) for x in S.objects if x.type == 'MESH')
log = {'Blender': bpy.app.version_string, '构建': bpy.app.build_hash.decode(), '分辨率': o.res, '采样': o.samples, '物体': len(S.objects), '三角面': tris, '搭建秒': round(time.time() - T0, 1)}
for st in ('off', 'on') if o.state == 'both' else (o.state,):
    power(float(st == 'on')); S.render.filepath = str(out_dir / f'{st}.png')
    t = time.time(); bpy.ops.render.render(write_still=True); log[f'{st} 渲染秒'] = round(time.time() - t, 1)
log['峰值内存MB'] = round(resource.getrusage(resource.RUSAGE_SELF).ru_maxrss / 1024)
if o.save:
    bpy.ops.file.pack_all(); bpy.ops.wm.save_as_mainfile(filepath=str(Path(o.save).resolve()), compress=True); log['工程MB'] = round(Path(o.save).stat().st_size / 1e6, 1)
print(json.dumps(log, ensure_ascii=False))
