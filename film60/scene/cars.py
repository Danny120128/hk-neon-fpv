"""车辆：把免登录下载的低面数模型改到夜景里撑得住。

巴士、小巴、货车、客货车共用一张 16×16 色卡贴图，每个面只取一种颜色，所以能按颜色认出车漆、玻璃、灯和胶件。
认出来以后：焊点、倒角、把八到十边形的轮子改圆，换成夜景用的材质，再补车厢、座椅、路线牌和大灯。
每个函数返回一个空物体，整辆车挂在它下面；车头朝 -Y，轮底在 z=0。
"""
import math, sys
from pathlib import Path
import bmesh, bpy
from mathutils import Matrix, Vector
from kit import BENCH, SCALE, Mat, area, lamp_glass, lib, link, solid

FONT = '/usr/share/fonts/truetype/wqy/wqy-zenhei.ttc'
if not Path(FONT).exists():
    sys.exit('缺中文字体，先运行：apt-get install -y fonts-wqy-zenhei')
UP = Matrix.Rotation(math.pi / 2, 4, 'X')  # 文字立起来，朝 -Y


# ── 材质 ─────────────────────────────────────────────────────────
def drops(m, scale, lo, hi, strength, depth):
    """车身和玻璃上的水珠，返回法线。"""
    v = m.n('ShaderNodeTexVoronoi', {'feature': 'SMOOTH_F1'}, Vector=m.n('ShaderNodeTexCoord').outputs['Object'], Scale=scale)
    return m.n('ShaderNodeBump', Strength=strength, Distance=depth, Height=m.ramp(v.outputs['Distance'], lo, hi)).outputs[0]


def paint(name, c, metal=0.0):
    """车漆：底色 + 清漆 + 水珠，带一层不均匀的灰。"""
    m = Mat(name)
    dirt = m.n('ShaderNodeTexNoise', Vector=m.n('ShaderNodeTexCoord').outputs['Object'], Scale=1.7, Detail=6.0).outputs[0]
    b = m.n('ShaderNodeBsdfPrincipled', Base_Color=m.mix(m.ramp(dirt, 0.35, 0.75, 0, 0.35), (*c, 1), (*[v * 0.45 + 0.01 for v in c], 1)), Roughness=m.ramp(dirt, 0.3, 0.8, 0.28, 0.5), Metallic=metal,
            Coat_Weight=1.0, Coat_Roughness=0.04, Coat_Normal=drops(m, 55.0, 0.34, 0.10, 0.35, 0.0015))
    m.set(m.out, 'Surface', b.outputs[0])
    return m.m


def window(name, tint=0.55):
    """看得进车厢的薄玻璃：不折射，只按角度反射。"""
    m = Mat(name); nor = drops(m, 70.0, 0.33, 0.12, 0.5, 0.002)
    m.set(m.out, 'Surface', m.n('ShaderNodeMixShader', **{'0': m.n('ShaderNodeFresnel', IOR=1.5, Normal=nor).outputs[0],
          '1': m.n('ShaderNodeBsdfTransparent', Color=(tint, tint * 1.03, tint * 1.05, 1)).outputs[0], '2': m.n('ShaderNodeBsdfGlossy', Color=(1, 1, 1, 1), Roughness=0.03, Normal=nor).outputs[0]}).outputs[0])
    return m.m


def led(name, c, k, pitch=0.018):
    """点阵屏：只有落在圆点里的部分发光。"""
    m = Mat(name)
    v = m.n('ShaderNodeVectorMath', {'operation': 'FRACTION'}, **{'0': m.n('ShaderNodeVectorMath', {'operation': 'SCALE'}, **{'0': m.n('ShaderNodeTexCoord').outputs['Object'], 'Scale': 1 / pitch}).outputs[0]}).outputs[0]
    v = m.n('ShaderNodeVectorMath', {'operation': 'MULTIPLY'}, **{'0': m.n('ShaderNodeVectorMath', {'operation': 'SUBTRACT'}, **{'0': v, '1': (0.5, 0.5, 0)}).outputs[0], '1': (1, 1, 0)}).outputs[0]
    m.set(m.out, 'Surface', m.n('ShaderNodeEmission', Color=(*c, 1), Strength=m.ramp(m.n('ShaderNodeVectorMath', {'operation': 'LENGTH'}, **{'0': v}).outputs[1], 0.46, 0.34, 0.4, k)).outputs[0])
    m.m.cycles.emission_sampling = 'NONE'
    return m.m


def headlamp(name):
    """大灯：亮芯、带圈纹的灯碗、镀铬外圈。离灯心多远由 lens() 写在网格上；圆灯外圈以外是黑灯座。"""
    m = Mat(name); M = m.math; x, y, disc = m.split(m.n('ShaderNodeAttribute', {'attribute_name': '灯面'}).outputs['Vector']); r = M('SQRT', M('ADD', M('MULTIPLY', x, x), M('MULTIPLY', y, y))); core = M('POWER', m.ramp(r, 0.66, 0.0), 2.0)
    e = m.n('ShaderNodeEmission', Color=m.mix(core, (1, .78, .50, 1), (1, .95, .88, 1)), Strength=M('ADD', M('MULTIPLY', M('ADD', 1.0, M('MULTIPLY', M('COSINE', M('MULTIPLY', r, 40.0)), 0.35)), 1.3), M('MULTIPLY', core, 30.0)))
    ring = M('MULTIPLY', m.ramp(r, 0.79, 0.80), m.ramp(r, 0.87, 0.86)); hold = m.n('ShaderNodeBsdfPrincipled', Base_Color=m.mix(ring, (.012, .012, .013, 1), (.7, .7, .7, 1)), Roughness=0.2, Metallic=ring)
    m.set(m.out, 'Surface', m.n('ShaderNodeMixShader', **{'0': M('MULTIPLY', disc, m.ramp(r, 0.785, 0.80)), '1': e.outputs[0], '2': hold.outputs[0]}).outputs[0]); m.m.cycles.emission_sampling = 'NONE'
    return m.m


MAKE = {
    '黑胶件': lambda n: solid(n, (.012, .012, .013), .28), '轮胎': lambda n: solid(n, (.012, .012, .012), .75), '铝': lambda n: solid(n, (.55, .56, .58), .3, 1.0), '镜面': lambda n: solid(n, (.7, .7, .7), .03, 1.0),
    '玻璃': window, '线路屏': lambda n: solid(n, (.004, .004, .005), .35), '暗玻璃': lambda n: solid(n, (.004, .005, .006), .03), '木板': lambda n: solid(n, (.16, .11, .06), .6), '内饰': lambda n: solid(n, (.52, .50, .44), .55), '座椅': lambda n: solid(n, (.05, .035, .16), .6), '扶手': lambda n: solid(n, (.8, .55, .03), .3),
    '白牌': lambda n: solid(n, (.62, .62, .60), .4), '黄牌': lambda n: solid(n, (.70, .46, .02), .4), '黑字': lambda n: solid(n, (.01, .01, .01), .4), '红字': lambda n: solid(n, (.42, .01, .01), .4),
    '九巴红': lambda n: paint(n, (.40, .006, .008)), '深红': lambda n: paint(n, (.12, .003, .004)), '红漆': lambda n: paint(n, (.34, .010, .008)), '绿漆': lambda n: paint(n, (.006, .20, .045)), '米漆': lambda n: paint(n, (.62, .50, .36)), '白漆': lambda n: paint(n, (.58, .58, .56)), '银漆': lambda n: paint(n, (.42, .43, .45), .6),
    '白灯': headlamp, '尾灯': lambda n: lamp_glass(n, (1, .02, .01), 5), '转向灯': lambda n: lamp_glass(n, (1, .35, .02), 2), '灯管': lambda n: lamp_glass(n, (1, .97, .90), 7), '顶牌': lambda n: lamp_glass(n, (1, .96, .86), 6), '路线字': lambda n: led(n, (1, .42, .03), 26),
}
made = {}


def mat(name):
    if name not in made:
        made[name] = MAKE[name](name)
    return made[name]


# ── 按色卡拆材质 ──────────────────────────────────────────────────
grey = lambda v: (v, v, v)
DARK = {grey(v): '黑胶件' if v else '轮胎' for v in (0, .03, .06, .1, .15, .2, .25, .28)}
CARD = {  # 色卡颜色（sRGB）→ 材质，按最接近的颜色认
    'bus_kmb_red': {**DARK, (.87, 0, 0): '九巴红', (.62, 0, 0): '深红', grey(.22): '线路屏', grey(.31): '玻璃', grey(.4): '玻璃', grey(.53): '镜面', grey(.56): '铝', grey(.69): '线路屏', grey(.82): '银漆', grey(.93): '白灯', grey(1): '白牌', (1, .46, 0): '转向灯', (1, 0, 0): '尾灯'},
    'minibus_green': {**DARK, (1, .81, .7): '米漆', (0, .62, 0): '绿漆', (0, .18, 0): '线路屏', grey(.47): '玻璃', grey(.87): '镜面', (1, 1, .81): '白灯', (.69, 0, 0): '尾灯', (1, .8, .59): '转向灯', (1, .59, .21): '转向灯', (1, .91, .96): '白牌', (1, 1, .31): '黄牌'},
    'lorry_box': {**DARK, grey(.92): '白漆', (0, 0, .3): '白漆', (.5, .15, 0): '白漆', grey(.55): '暗玻璃', grey(.75): '铝', grey(.62): '铝', (.85, .35, 0): '转向灯', (.9, .85, .05): '黄牌', (.6, .5, .35): '铝', (1, 1, .8): '白灯', (1, 0, 0): '尾灯'},  # 深蓝和橙是车身上的快递商标，改成白漆
    'lorry_flat': {**DARK, (.8, 0, 0): '红漆', (.6, .5, .35): '木板', grey(.55): '暗玻璃', grey(.8): '铝', grey(1): '白牌', (1, .45, 0): '转向灯', (1, .85, .75): '白灯', (1, 0, 0): '尾灯', (1, 1, 0): '黄牌'},
    'van_hiace': {**DARK, grey(.7): '白漆', grey(.57): '白漆', grey(.35): '暗玻璃', grey(.97): '白灯', (1, 1, .8): '白灯', (.5, 0, 0): '尾灯', (1, 0, 0): '尾灯', (1, .85, .75): '白灯', (.75, .3, 0): '转向灯', (1, 1, 0): '黄牌'},
}


def picker(mid):
    """uv → 材质名。"""
    im = next(n.image for d, _ in lib(mid)['*'] for m in d.materials for n in m.node_tree.nodes if n.type == 'TEX_IMAGE')
    W, H = im.size; px = im.pixels[:]; seen = {}

    def pick(u, v):
        i = (int(v % 1 * H) * W + int(u % 1 * W)) * 4
        if i not in seen:
            seen[i] = CARD[mid][min(CARD[mid], key=lambda k: sum((a - b) ** 2 for a, b in zip(k, px[i:i + 3])))]
        return seen[i]
    return pick


def islands(bm):
    left = set(bm.verts)
    while left:
        st = [left.pop()]; got = []
        while st:
            v = st.pop(); got.append(v)
            for w in (e.other_vert(v) for e in v.link_edges):
                if w in left:
                    left.remove(w); st.append(w)
        yield got


def round_wheels(bm):
    """多边形轮子改圆：细分后把新点推回所在那一圈的半径上。一个网格里可以有几只轮子。"""
    ext = lambda g, k: (min(v.co[k] for v in g), max(v.co[k] for v in g))
    zlo, zhi = ext(bm.verts, 2)
    hubs = [(sum(ext(g, 0)) / 2, sum(ext(g, 1)) / 2, sum(ext(g, 2)) / 2) for g in islands(bm) if ext(g, 1)[1] - ext(g, 1)[0] > 0.8 * (zhi - zlo)]
    near = lambda p: min(hubs, key=lambda h: abs(h[0] - p.x) * 0.5 + abs(h[1] - p.y))
    r = bm.verts.layers.float.new('半径')
    for v in bm.verts:
        h = near(v.co); v[r] = math.hypot(v.co.y - h[1], v.co.z - h[2])
    bmesh.ops.subdivide_edges(bm, edges=bm.edges[:], cuts=3, use_grid_fill=True)
    for v in bm.verts:
        h = near(v.co); y, z = v.co.y - h[1], v.co.z - h[2]; k = v[r] / max(math.hypot(y, z), 1e-6); v.co.y, v.co.z = h[1] + y * k, h[2] + z * k
    bm.verts.layers.float.remove(r)


def lens(me, slot):
    """给每一片大灯写上灯面坐标：灯心为 0、边缘为 1。五到八边形的灯其实是圆灯，第三个分量记 1。"""
    a = me.attributes.new('灯面', 'FLOAT_VECTOR', 'CORNER').data; F, left, at = me.polygons, {f.index for f in me.polygons if f.material_index == slot}, {}
    for i in left:
        for v in F[i].vertices:
            at.setdefault(v, []).append(i)
    while left:
        st, g = [left.pop()], []
        while st:
            i = st.pop(); g.append(i)
            for j in {j for v in F[i].vertices for j in at[v]} & left:
                if F[i].normal.dot(F[j].normal) > 0.8:
                    left.remove(j); st.append(j)
        n = sum((F[i].normal * F[i].area for i in g), Vector()).normalized(); L = [l for i in g for l in F[i].loop_indices]
        if abs(n.z) > 0.9:
            for l in L:
                a[l].vector = (1, 1, 0)
            continue
        u = Vector((0, 0, 1)).cross(n).normalized(); w = n.cross(u); P = [me.vertices[me.loops[l].vertex_index].co for l in L]; mid = lambda k: (min(p.dot(k) for p in P) + max(p.dot(k) for p in P)) / 2; half = lambda k: max((max(p.dot(k) for p in P) - min(p.dot(k) for p in P)) / 2, 1e-4)
        cu, cw, ru, rw = mid(u), mid(w), half(u), half(w); disc = 0.8 < ru / rw < 1.25 and 5 <= len({me.loops[l].vertex_index for l in L}) <= 9
        if disc:
            ru = rw = max(math.hypot(p.dot(u) - cu, p.dot(w) - cw) for p in P)
        for l, p in zip(L, P):
            a[l].vector = ((p.dot(u) - cu) / ru, (p.dot(w) - cw) / rw, disc)


def carve(mid, bevel=0.012):
    """整辆车合成一个网格并分好材质，返回 (物体, {材质名: [(法线, 顶点), …]})。"""
    K, L, pick = SCALE[mid], lib(mid)['*'], picker(mid)
    A = Matrix.Scale(K, 4) @ Matrix.Translation((0, 0, -min((mw @ v.co).z for d, mw in L for v in d.vertices)))
    whole = bmesh.new()
    for d, mw in L:
        q = d.copy(); q.transform(A @ mw); bm = bmesh.new(); bm.from_mesh(q)
        bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=0.0008)
        y, z = (max(v.co[k] for v in bm.verts) - min(v.co[k] for v in bm.verts) for k in (1, 2))
        if z < 1.25 and y > 0.9 * z and min(v.co.z for v in bm.verts) < 0.03:
            round_wheels(bm)
        bm.to_mesh(q); bm.free(); whole.from_mesh(q)
    uv, names, box = whole.loops.layers.uv.active, [], {}
    whole.normal_update()
    for f in whole.faces:
        u = sum((l[uv].uv for l in f.loops), Vector((0, 0))) / len(f.loops); n = pick(u.x, u.y)
        if n not in names:
            names.append(n)
        f.material_index = names.index(n); box.setdefault(n, []).append((f.normal.copy(), [v.co.copy() for v in f.verts]))
    bmesh.ops.dissolve_limit(whole, angle_limit=math.radians(1), verts=whole.verts, edges=whole.edges, delimit={'MATERIAL'})  # 同一平面的碎三角并回一整块，倒角和高光才干净
    me = bpy.data.meshes.new(mid); whole.to_mesh(me); whole.free()
    for n in names:
        me.materials.append(mat(n))
    if '白灯' in names:
        lens(me, names.index('白灯'))
    me.shade_smooth(); me.set_sharp_from_angle(angle=math.radians(32)); ob = link(bpy.data.objects.new(mid, me))
    b = ob.modifiers.new('倒角', 'BEVEL'); b.width, b.segments, b.limit_method, b.angle_limit, b.harden_normals = bevel, 2, 'ANGLE', math.radians(32), True
    return ob, box


# ── 补件 ─────────────────────────────────────────────────────────
def slab(name, m, loc, size, bevel=0.0):
    bm = bmesh.new(); bmesh.ops.create_cube(bm, size=1); bmesh.ops.scale(bm, vec=size, verts=bm.verts)
    if bevel:
        bmesh.ops.bevel(bm, geom=bm.edges[:], offset=bevel, segments=3, profile=0.5, affect='EDGES')
    me = bpy.data.meshes.new(name); bm.to_mesh(me); bm.free(); me.materials.append(mat(m)); me.shade_smooth(); me.set_sharp_from_angle(angle=0.7)
    x = link(bpy.data.objects.new(name, me)); x.location = loc
    return x


def text(s, m, M, h, w=None):
    c = bpy.data.curves.new(s, 'FONT'); c.body, c.size, c.align_x, c.align_y = s, h, 'CENTER', 'CENTER'; c.font = bpy.data.fonts.load(FONT, check_existing=True); c.materials.append(mat(m))
    x = bpy.data.objects.new(s, c); x.matrix_world = M
    if w:  # 太长就压窄；字宽在空场景里量
        BENCH.collection.objects.link(x); BENCH.view_layers[0].update(); k = x.dimensions.x; BENCH.collection.objects.unlink(x)
        if k > w:
            x.scale.x *= w / k
    return link(x)


def write_on(faces, s, m, high=1.0, wide=0.86):
    """把字写在一块牌面上，大小和朝向按牌面来。faces 是 [(法线, 顶点), …]。"""
    n = sum((f[0] for f in faces), Vector()).normalized(); right = Vector((0, 0, 1)).cross(n).normalized(); up = n.cross(right)
    u, v, d = ([p.dot(k) for _, ps in faces for p in ps] for k in (right, up, n))
    M = Matrix((right, up, n)).transposed().to_4x4(); M.translation = right * (min(u) + max(u)) / 2 + up * (min(v) + max(v)) / 2 + n * (max(d) + 0.006)
    return text(s, m, M, (max(v) - min(v)) * high, (max(u) - min(u)) * wide)


def facing(faces, y):
    """只要朝前（y=-1）或朝后（y=1）的面。"""
    return [f for f in faces if f[0].y * y > 0.5]


def cabin(y0, y1, width, decks, seat_x, watt):
    """车厢：地板、灯带、座椅、扶手。decks 是每层 (地板高, 天花高, 不放座椅的排号)。"""
    out, mid, pitch = [], (y0 + y1) / 2, 0.82
    cushion, back = slab('座垫', '座椅', (0, 0, 0), (0.92 if seat_x > 0.6 else 0.80, 0.42, 0.14), 0.04), slab('靠背', '座椅', (0, 0, 0), (0.92 if seat_x > 0.6 else 0.80, 0.10, 0.66), 0.04)
    for floor, top, skip in decks:
        out.append(slab('地板', '内饰', (0, mid, floor), (width, y1 - y0, 0.05)))
        out += [slab('灯条', '灯管', (sx, mid, top), (0.09, y1 - y0 - 0.6, 0.02)) for sx in (-width * 0.23, width * 0.23)]
        out.append(area('车厢光', (0, mid, top - 0.05), (0, mid, 0), (width * 0.8, y1 - y0 - 0.4), (1, 0.95, 0.86), watt, 170, neon=False))
        for i in range(int((y1 - y0 - 1.2) / pitch)):
            y = y0 + 1.2 + i * pitch
            if i in skip:
                continue
            for sx in (-seat_x, seat_x):
                for part, dy, dz in ((cushion, 0, 0.44), (back, 0.24, 0.78)):
                    x = link(bpy.data.objects.new('座', part.data)); x.location = (sx, y + dy, floor + dz); out.append(x)
            if i % 2 == 0:
                out.append(slab('扶手', '扶手', (0.24, y, (floor + top) / 2), (0.035, 0.035, top - floor), 0.012))
    for x in (cushion, back):
        bpy.data.objects.remove(x)
    return out


def headlights(x, y, z, watt=900):
    out = []
    for sx in (-x, x):
        l = bpy.data.lights.new('大灯', 'SPOT'); l.energy, l.spot_size, l.spot_blend, l.color, l.shadow_soft_size = watt, math.radians(62), 0.8, (1, 0.93, 0.80), 0.06
        o = link(bpy.data.objects.new('大灯', l)); o.location = (sx, y, z); o.rotation_euler = Vector((0, -1, -0.16)).to_track_quat('-Z', 'Y').to_euler(); o.visible_volume_scatter = False; out.append(o)  # 雾里的光团会糊在车头上
    return out


def rig(name, parts, M):
    root = link(bpy.data.objects.new(name, None)); bpy.context.view_layer.update()
    for x in parts:
        x.parent = root
    root.matrix_world = M
    return root


# ── 整车 ─────────────────────────────────────────────────────────
def bus(M, route='104 堅尼地城', advert='海濱冰室  絲襪奶茶  自 1968'):
    ob, box = carve('bus_kmb_red'); nose = min(v.co.y for v in ob.data.vertices)
    out = [ob, *cabin(-4.75, 5.35, 2.36, ((0.62, 2.40, (0, 1, 4, 5)), (2.46, 4.36, ())), 0.68, 75), *headlights(0.95, nose - 0.05, 0.86)]
    out += [write_on(facing(box['线路屏'], -1), route, '路线字', 1.25), write_on(facing(box['线路屏'], 1), route.split()[0], '路线字', 1.1), write_on(facing(box['白牌'], -1), 'FILM 60', '黑字', 1.1)]
    for sx, y, w in ((-1, 2.0, 4.6), (1, 0.35, 5.2)):  # 上下层窗之间的车身广告；右侧（路中一侧）前半段是斜纹，只贴后半段
        out.append(slab('广告', '黄牌', (0.015 + sx * 1.270, y, 2.62), (0.012, w, 0.62)))
        out.append(text(advert, '红字', Matrix.Translation((0.015 + sx * 1.279, y, 2.62)) @ Matrix.Rotation(math.pi / 2 * sx, 4, 'Z') @ UP, 0.46, w * 0.93))
    return rig('巴士', out, M)


def minibus(M, route='8 碧瑤灣'):
    ob, box = carve('minibus_green'); nose = min(v.co.y for v in ob.data.vertices)
    out = [ob, *cabin(-1.9, 2.7, 1.72, ((0.78, 2.42, (0,)),), 0.46, 55), *headlights(0.72, nose - 0.05, 1.0, 600)]
    out += [write_on(facing(box['线路屏'], -1), route, '路线字', 0.95), write_on(facing(box['白牌'], -1), 'FILM 60', '黑字', 1.1)]
    return rig('小巴', out, M)


def lorry(M, kind='lorry_box'):
    ob, _ = carve(kind); nose = min(v.co.y for v in ob.data.vertices)
    return rig('货车', [ob, *headlights(0.75, nose - 0.05, 0.8, 600)], M)


def van(M):
    ob, _ = carve('van_hiace'); nose = min(v.co.y for v in ob.data.vertices)
    return rig('客货车', [ob, *headlights(0.7, nose - 0.05, 0.75, 600)], M)


def taxi(M):
    """日本皇冠改市区的士：腰线以上银色、以下红色，深色玻璃，车顶牌，黑字车牌。"""
    K, L = SCALE['taxi_crown'], lib('taxi_crown')['*']; lo = min((mw @ v.co).z for d, mw in L for v in d.vertices); root = link(bpy.data.objects.new('的士', None))
    m = Mat('的士双色'); z = m.n('ShaderNodeSeparateXYZ', **{'0': m.n('ShaderNodeTexCoord', {'object': root}).outputs['Object']}).outputs[2]
    coat = lambda c, metal: m.n('ShaderNodeBsdfPrincipled', Base_Color=(*c, 1), Roughness=0.3, Metallic=metal, Coat_Weight=1.0, Coat_Roughness=0.04, Coat_Normal=drops(m, 55.0, 0.34, 0.10, 0.35, 0.0015)).outputs[0]
    m.set(m.out, 'Surface', m.n('ShaderNodeMixShader', **{'0': m.ramp(z, 1.045, 1.050), '1': coat((.42, .008, .008), 0.0), '2': coat((.55, .56, .58), 0.7)}).outputs[0])
    swap = {'Paint': m.m, 'Windshield': window('的士窗', 0.35), 'StopBack': mat('尾灯')}
    A = Matrix.Scale(K, 4) @ Matrix.Translation((0, 0, -lo)); parts = headlights(0.62, -2.36, 0.66, 600)
    for d, mw in L:
        d = d.copy(); plate = [(((A @ mw).to_3x3() @ p.normal).normalized(), [A @ mw @ d.vertices[i].co for i in p.vertices]) for p in d.polygons if d.materials[p.material_index].name.startswith('LicensePlate')]
        for i, q in enumerate(d.materials):
            back = plate and plate[0][1][0].y > 0  # 香港车牌：前白后黄
            d.materials[i] = next((v for k, v in swap.items() if q.name.startswith(k)), mat('黄牌' if back else '白牌') if q.name.startswith('LicensePlate') else q)
        if plate:
            parts.append(write_on(facing(plate, 1 if back else -1), 'FILM 60', '黑字', 1.0))
        x = link(bpy.data.objects.new(d.name, d)); x.matrix_world = A @ mw; parts.append(x)
    parts.append(slab('顶牌', '顶牌', (0, 0.1, 1.60), (0.46, 0.13, 0.12), 0.03))
    parts += [text('TAXI', '红字', Matrix.Translation((0, y, 1.60)) @ Matrix.Rotation(a, 4, 'Z') @ UP, 0.10) for y, a in ((0.03, 0), (0.17, math.pi))]
    bpy.context.view_layer.update()
    for x in parts:
        x.parent = root
    root.matrix_world = M
    return root
