"""各场景共用的零件：导入素材、湿地面、湿墙、灯管、面光、体积雾、关键帧、渲染与合成设置。import 时会清空当前场景。"""
import contextlib, io, json, math
from pathlib import Path
import bpy
from bpy_extras import anim_utils
from mathutils import Matrix, Vector

ASSETS = Path(__file__).resolve().parents[1] / 'assets'
CACHE = ASSETS / 'cache'
SCALE = {m['id']: m.get('scale') or 1.0 for m in json.loads((ASSETS / 'manifest.json').read_text(encoding='utf-8'))['models']}  # 原模型单位不一，乘上才是米
SWITCH, LAMPS = [], []  # 通电开关：灯管材质里的数值节点、霓虹面光（记住满功率）
CLOCKS = []  # 带“时间”节点的材质，clock() 统一写关键帧
MAINS = []  # 街上的常明灯：通电前全黑，由 mains_on() 统一写关键帧

bpy.ops.wm.read_factory_settings(use_empty=True)
S = bpy.context.scene


def link(ob):
    HOME[-1].objects.link(ob)
    return ob


HOME = [S.collection]  # 新物体放进哪个集合
SET = [None]  # 片场原点（空物体）；None 表示直接用世界坐标


@contextlib.contextmanager
def into(name):
    """这段时间里新建的物体都进 name 集合，方便按幕开关。"""
    c = bpy.data.collections.get(name)
    if not c:
        c = bpy.data.collections.new(name); S.collection.children.link(c)
    HOME.append(c)
    try:
        yield c
    finally:
        HOME.pop()


def keys(idb, path, frames, values, index=0, interp='LINEAR'):
    """一次写入整条动画曲线。idb 是物体、灯光、节点树这类带动画数据的块。"""
    ad = idb.animation_data or idb.animation_data_create(); act = ad.action or bpy.data.actions.new(idb.name); ad.action = act
    if not ad.action_slot:
        ad.action_slot = act.slots.new(id_type=idb.id_type, name=idb.name)
    bag = anim_utils.action_ensure_channelbag_for_slot(act, ad.action_slot); fc = bag.fcurves.find(path, index=index)
    if fc:
        bag.fcurves.remove(fc)
    fc = bag.fcurves.new(path, index=index); n = len(frames); fc.keyframe_points.add(n); co = [0.0] * (2 * n); co[0::2] = [float(f) for f in frames]; co[1::2] = [float(v) for v in values]
    fc.keyframe_points.foreach_set('co', co); fc.keyframe_points.foreach_set('interpolation', [{'CONSTANT': 0, 'LINEAR': 1, 'BEZIER': 2}[interp]] * n); fc.update()
    return fc


def hang(coll, root):
    """把集合里还没有上级的物体都挂到 root 下，整个片场一起摆进世界。"""
    for x in coll.objects:
        if x.parent is None and x is not root:
            x.parent = root


def clone(root, M):
    """复制一整辆车（共用网格），放到 M。"""
    new = {root: link(root.copy())}
    for x in root.children_recursive:
        new[x] = link(x.copy())
    for a, b in new.items():
        b.animation_data_clear()  # 副本默认共用原车的动作，改一辆会带跑全部
        if a is not root:
            b.parent = new[a.parent]
    new[root].matrix_world = M
    return new[root]


def shown(coll, first, last):
    """集合只在 first–last 帧参与渲染。没有别的动画的物体共用一个动作。"""
    k = ((first - 1, first, last, last + 1), (1, 0, 0, 1)) if first > 1 else ((1, last, last + 1), (0, 0, 1)); share = None
    for x in coll.objects:
        if x.animation_data and x.animation_data.action:
            keys(x, 'hide_render', *k, 0, 'CONSTANT')
        elif share is None:
            keys(x, 'hide_render', *k, 0, 'CONSTANT'); share = x.animation_data; share.action.name = '出场·' + coll.name
        else:
            a = x.animation_data_create(); a.action = share.action; a.action_slot = share.action_slot


# ── 导入：每个模型只读一次，之后按部件复制引用 ─────────────────────────
LIB, SPAN = {}, {}
BENCH = bpy.data.scenes.new('台')  # 空场景：读模型、并网格、量字宽都在这里做，不牵动已有的几千个物体


@contextlib.contextmanager
def bench():
    with bpy.context.temp_override(scene=BENCH, view_layer=BENCH.view_layers[0], collection=BENCH.collection):
        yield BENCH.view_layers[0]


def lib(mid):
    if mid not in LIB:
        p = min((CACHE / 'models' / mid).glob('**/*.gl*'), key=lambda f: (f.name != 'ready.glb', f))  # prep.py 处理过的优先
        old = set(bpy.data.objects)
        with contextlib.redirect_stdout(io.StringIO()), bench() as v:
            bpy.ops.import_scene.gltf(filepath=str(p)); v.update()
        new = [x for x in bpy.data.objects if x not in old]
        LIB[mid] = {x.name.split('.')[0] if x.name.split('.')[-1].isdigit() else x.name: (x.data, x.matrix_world.copy()) for x in new if x.type == 'MESH'}
        LIB[mid]['*'] = [(x.data, x.matrix_world.copy()) for x in new if x.type == 'MESH']
        for x in new:
            bpy.data.objects.remove(x)
    return LIB[mid]


def fuse(name, parts):
    """把若干 (网格, 矩阵) 并成一个网格，返回 (网格, 矩阵)。"""
    obs = [_ob(d.copy(), m) for d, m in parts]
    for x in obs:
        BENCH.collection.objects.link(x)
    with bench() as v:
        v.update()
        with bpy.context.temp_override(active_object=obs[0], object=obs[0], selected_objects=obs, selected_editable_objects=obs):
            bpy.ops.object.join()
    d, m = obs[0].data, obs[0].matrix_world.copy(); d.name = name; bpy.data.objects.remove(obs[0])
    return d, m


def merge(*mids):
    """栏杆、交通灯这类由几十个小件组成的模型并成一个网格，反复摆放时物体数少很多。"""
    for mid in mids:
        LIB[mid]['*'] = [fuse(mid, lib(mid)['*'])]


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


def stand(mid, loc, rz=0.0, k=1.0):
    """按清单里的比例放一个模型（k 再乘一个倍数），底面中心落在 loc。"""
    if mid not in SPAN:
        p = [m @ Vector(c) for d, m in lib(mid)['*'] for c in _corners(d)]; SPAN[mid] = [[f(q[k] for q in p) for k in range(3)] for f in (min, max)]
    lo, hi = SPAN[mid]
    return place(mid, loc, rz, SCALE[mid] * k, off=(-(lo[0] + hi[0]) / 2, -(lo[1] + hi[1]) / 2, -lo[2]))


def _corners(d):
    xs, ys, zs = zip(*[v.co for v in d.vertices])
    return [(x, y, z) for x in (min(xs), max(xs)) for y in (min(ys), max(ys)) for z in (min(zs), max(zs))]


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

    def vec(s, op, *v, **k):
        x = s.n('ShaderNodeVectorMath', {'operation': op})
        for i, q in enumerate(v):
            s.set(x, str(i), q[:3] if isinstance(q, tuple) else q)
        for a, q in k.items():
            s.set(x, a, q)
        return x.outputs[1] if op in ('DOT_PRODUCT', 'LENGTH', 'DISTANCE') else x.outputs[0]

    def pos(s):
        """片场坐标：小巷和街道整体转过一个角度摆进世界，材质里的水洼、通电前沿按片场自己的坐标写。"""
        return s.n('ShaderNodeTexCoord', {'object': SET[0]}).outputs['Object'] if SET[0] else s.n('ShaderNodeNewGeometry').outputs['Position']

    def plane(s):
        """贴图坐标：竖直面取 (沿墙水平距离, 高度)，水平面取 (x, y)。墙朝哪个方向都不会拉伸。"""
        g = s.n('ShaderNodeNewGeometry'); p, n = g.outputs['Position'], g.outputs['True Normal']; t = s.vec('NORMALIZE', s.vec('CROSS_PRODUCT', (0, 0, 1), n)); z = s.n('ShaderNodeSeparateXYZ', Vector=p).outputs[2]
        up = s.math('GREATER_THAN', s.math('ABSOLUTE', s.n('ShaderNodeSeparateXYZ', Vector=n).outputs[2]), 0.75)
        return s.mix(up, s.n('ShaderNodeCombineXYZ', X=s.vec('DOT_PRODUCT', p, t), Y=z).outputs[0], p, 'VECTOR')

    def split(s, v):
        return s.n('ShaderNodeSeparateXYZ', Vector=v).outputs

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


def ripples(m, pos, rate=1.7, cell=0.30):
    """雨点落在积水上的同心波，随时间扩散；返回高度（米）。时间由 clock() 逐帧推进。"""
    t = m.n('ShaderNodeValue', {'label': '时间', 'name': '时间'}).outputs[0]; CLOCKS.append(m.m); out = None
    for k in range(2):
        v = m.n('ShaderNodeTexVoronoi', {'voronoi_dimensions': '2D'}, Vector=m.vec('ADD', pos, (0.37 * k + 0.11, 0.53 * k, 0)), Scale=1 / (cell * (1 + 0.45 * k)))
        ph = m.math('FRACT', m.math('ADD', m.math('MULTIPLY', t, rate * (1 - 0.23 * k)), m.split(v.outputs['Color'])[0])); d = m.math('MULTIPLY', v.outputs['Distance'], cell * (1 + 0.45 * k))
        x = m.math('DIVIDE', m.math('SUBTRACT', d, m.math('MULTIPLY', ph, cell * 0.52)), 0.022)
        env = m.math('POWER', m.math('MAXIMUM', m.math('SUBTRACT', 1.0, m.math('MULTIPLY', m.math('MULTIPLY', x, x), 0.16)), 0.0), 2.0)
        h = m.math('MULTIPLY', m.math('MULTIPLY', m.math('SINE', m.math('MULTIPLY', x, 2.6)), env), m.math('MULTIPLY', m.math('POWER', m.math('SUBTRACT', 1.0, ph), 1.5), 0.0011)); out = h if out is None else m.math('ADD', out, h)
    return out


def wet_ground(name, mid, size, puddle=0.53, pools=(), rain=False):
    """真实沥青 + 一层水：低洼处积水成镜面，其余潮湿发暗，骨料尖上有碎高光。
    pools 是指定位置的水洼 (x, y, 半宽, 半长)，用来保证镜头前有倒影；rain 打开雨点涟漪。"""
    m, T = Mat(name), tex(mid)
    pos = m.pos()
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
    if rain:
        film = m.n('ShaderNodeBump', Strength=1.0, Distance=1.0, Height=ripples(m, pos), Normal=film).outputs[0]
    base = m.mix(m.math('MULTIPLY', damp, 0.66 if not rain else 0.86), col, (0.003, 0.0033, 0.004, 1))
    b = m.n('ShaderNodeBsdfPrincipled', Base_Color=base, Roughness=m.mix(damp, rough, m.math('MULTIPLY', rough, 0.62), 'FLOAT'), Normal=bumpy,
            Coat_Weight=m.mix(pud, m.math('MULTIPLY', damp, 0.60), 1.0, 'FLOAT'), Coat_Roughness=m.mix(pud, 0.11, 0.012, 'FLOAT'), Coat_IOR=1.33,
            Coat_Normal=m.mix(pud, bumpy, film, 'VECTOR'))
    m.set(m.out, 'Surface', b.outputs[0])
    return m.m


def wall_mat(name, mid, size, depth, tint=(1, 1, 1, 1), dry=0.55):
    """真实墙面 + 真实渗漏贴图：水痕处发暗、变滑；depth 是凹凸的实际深度（米）。"""
    m, T, L = Mat(name), tex(mid), tex('Leaking012A')
    pos, face = m.pos(), m.plane(); uv = m.vec('SCALE', face, Scale=1 / size)
    col, rough, hei = m.img(T['Diffuse'], uv, True), m.img(T['Rough'], uv), m.img(T['Displacement'], uv)
    drip = m.ramp(m.math('SUBTRACT', 1.0, m.img(L['Diffuse'], m.vec('ADD', m.vec('SCALE', face, Scale=1 / 1.7), (0.3, 0.1, 0)))), 0.015, 0.20)
    z = m.split(pos)[2]
    foot = m.math('MULTIPLY', m.ramp(z, 1.3, 0.0), m.n('ShaderNodeTexNoise', Vector=pos, Scale=3.0, Detail=5.0).outputs[0])  # 墙脚溅湿
    grime = m.n('ShaderNodeTexNoise', Vector=pos, Scale=0.7, Detail=8.0, Roughness=0.62).outputs[0]
    wet = m.math('MAXIMUM', drip, m.ramp(foot, 0.22, 0.42))
    c = m.n('ShaderNodeMix', {'data_type': 'RGBA', 'blend_type': 'MULTIPLY'}); m.set(c, '0', 1.0); m.set(c, '6', col); m.set(c, '7', tint)
    dim = m.math('MULTIPLY', m.ramp(grime, 0.30, 0.72, 0.35, 1.0), m.mix(wet, dry, 0.20, 'FLOAT'))
    b = m.n('ShaderNodeBsdfPrincipled', Base_Color=m.vec('SCALE', c.outputs[2], Scale=dim), Roughness=m.mix(wet, m.math('MULTIPLY', rough, 0.85), 0.20, 'FLOAT'),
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


def lamp_glass(name, color, strength, street=False):
    m = Mat(name)
    m.set(m.out, 'Surface', m.n('ShaderNodeEmission', Color=(*color, 1), Strength=mains(m, strength) if street else strength).outputs[0])
    m.m.cycles.emission_sampling = 'NONE'
    return m.m


def solid(name, c, rough, metal=0.0):
    m = Mat(name)
    m.set(m.out, 'Surface', m.n('ShaderNodeBsdfPrincipled', Base_Color=(*c, 1), Roughness=rough, Metallic=metal).outputs[0])
    return m.m


# ── 灯光、雾、夜空 ─────────────────────────────────────────────────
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


def power(v):
    for q in SWITCH:
        q.default_value = v
    for x, w0 in LAMPS:
        x.data.energy = w0 * v; x.hide_render = v == 0


def mains(m, k=1.0):
    """接在自发光强度上的总闸：通电前为 0。"""
    n = m.n('ShaderNodeValue', {'label': '街电', 'name': '街电'}); MAINS.append(m.m)
    return m.math('MULTIPLY', n.outputs[0], k)


def mains_on(frame):
    F, V = [0, frame, frame + 1, frame + 2, frame + 4], [0.0, 0.7, 0.15, 0.6, 1.0]
    for m in {id(m): m for m in MAINS if isinstance(m, bpy.types.Material)}.values():
        for n in m.node_tree.nodes:
            if n.label == '街电':
                keys(m.node_tree, f'nodes["{n.name}"].outputs[0].default_value', F, V, 0, 'CONSTANT')
    for l in (l for l in MAINS if isinstance(l, bpy.types.Light)):
        keys(l, 'energy', F, [l.energy * v for v in V], 0, 'CONSTANT')


def clock(end=1440, fps=24):
    """所有涟漪、水波、烟花用同一个时钟（秒）。"""
    for m in {id(m): m for m in CLOCKS}.values():
        for n in m.node_tree.nodes:
            if n.label == '时间':
                keys(m.node_tree, f'nodes["{n.name}"].outputs[0].default_value', (0, end), (0, end / fps))


def fog(lo, hi, density):
    m = Mat('雨雾'); v = [(x, y, z) for x in (lo[0], hi[0]) for y in (lo[1], hi[1]) for z in (lo[2], hi[2])]
    d = bpy.data.meshes.new('雾域'); d.from_pydata(v, [], [(0, 1, 3, 2), (4, 6, 7, 5), (0, 4, 5, 1), (2, 3, 7, 6), (0, 2, 6, 4), (1, 5, 7, 3)])
    m.set(m.out, 'Volume', m.n('ShaderNodeVolumeScatter', Color=(0.86, 0.92, 1.0, 1), Density=density, Anisotropy=0.70).outputs[0]); d.materials.append(m.m)
    return link(bpy.data.objects.new('雾域', d))


def night(color=(0.0012, 0.0017, 0.0032, 1)):
    w = bpy.data.worlds.new('夜'); S.world = w; w.use_nodes = True
    bg = w.node_tree.nodes['Background']; bg.inputs[0].default_value = color; bg.inputs[1].default_value = 1.0


def camera(loc, look, lens, clip=300):
    c = link(bpy.data.objects.new('机', bpy.data.cameras.new('机'))); S.camera = c
    c.data.lens, c.data.sensor_width = lens, 36; c.location = loc; c.rotation_euler = (Vector(look) - c.location).to_track_quat('-Z', 'Y').to_euler()
    c.data.clip_start, c.data.clip_end = 0.02, clip
    return c


# ── 渲染、AgX、合成器辉光 ───────────────────────────────────────────
def render_setup(samples, res, threads=0, crop=None):
    c = S.cycles; S.render.engine = 'CYCLES'; c.device = 'CPU'; c.samples = samples; c.use_adaptive_sampling = True; c.adaptive_threshold = 0.02
    c.use_denoising = True; c.denoiser = 'OPENIMAGEDENOISE'; c.denoising_input_passes = 'RGB_ALBEDO_NORMAL'; c.denoising_prefilter = 'ACCURATE'
    c.max_bounces, c.diffuse_bounces, c.glossy_bounces, c.transmission_bounces, c.volume_bounces, c.transparent_max_bounces = 8, 3, 4, 6, 0, 16
    c.sample_clamp_indirect = 4.0; c.caustics_reflective = c.caustics_refractive = False; c.seed = 60
    if threads:
        S.render.threads_mode = 'FIXED'; S.render.threads = threads
    S.render.resolution_x, S.render.resolution_y = map(int, res.split('x')); S.render.resolution_percentage = 100
    S.view_settings.view_transform = 'AgX'; S.view_settings.look = 'AgX - Punchy'; S.view_settings.exposure = 0.3
    g = bpy.data.node_groups.new('合成', 'CompositorNodeTree'); S.compositing_node_group = g; g.interface.new_socket('Image', in_out='OUTPUT', socket_type='NodeSocketColor')
    rl, gl, out = g.nodes.new('CompositorNodeRLayers'), g.nodes.new('CompositorNodeGlare'), g.nodes.new('NodeGroupOutput')
    gl.name = '辉光'; gl.inputs['Saturation'].default_value = 1.35
    gl.inputs['Type'].default_value = 'Fog Glow'; gl.inputs['Quality'].default_value = 'High'; gl.inputs['Threshold'].default_value = 2.0; gl.inputs['Strength'].default_value = 0.16; gl.inputs['Size'].default_value = 0.55
    g.links.new(rl.outputs['Image'], gl.inputs['Image']); g.links.new(gl.outputs['Image'], out.inputs[0])
    S.render.compositor_device = 'CPU'; S.render.image_settings.file_format = 'PNG'
    if crop:
        x0, x1, y0, y1 = map(float, crop.split(',')); S.render.use_border = S.render.use_crop_to_border = True
        S.render.border_min_x, S.render.border_max_x, S.render.border_min_y, S.render.border_max_y = x0, x1, y0, y1
