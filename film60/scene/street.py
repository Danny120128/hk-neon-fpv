"""第三幕：旧街。片场坐标：镜头沿 +Y 前进（就是街道坐标的 u），x 向右；左侧 y=30 处是小巷口。

左行：迎面的车在画面右边（x>0，车头朝 -Y），同向的车在左边。双层巴士在第 480 帧正好开到镜头右前方。
"""
import random
from kit import *
from camera import ALLEY_U
from cars import bus, lorry, minibus, slab, taxi, text, van, UP
from facade import FACTORY, bays, walls
from neon import beams, ground_links, layout, mesh, rust, sign, wires
from rooms import pane
from signs import *

HALF, KERB, Y0, Y1 = 8.0, 5.3, ALLEY_U - 2.2 - 39, 238.0
GAP = (-1, ALLEY_U - 2.2, ALLEY_U + 2.2)
ON = 199  # 波前到街上的时间，镜头来时早已全亮
BUS_Y, BUS_V = 89.4, 5.0  # 第 480 帧巴士中心的位置、车速（米/秒）
at = lambda x, y, rz=0, z=0.0: Matrix.Translation((x, y, z)) @ Matrix.Rotation(math.radians(rz), 4, 'Z')


def ground():
    road = wet_ground('湿路', 'asphalt_02', 2.4, 0.50, ((0.6, 66, 2.0, 3.0), (-1.2, 72, 1.6, 3.5), (0.9, 80, 1.7, 2.6), (-0.9, 85.5, 1.8, 3.2), (1.3, 92, 2.2, 3.4), (-1.6, 98, 1.7, 4), (0.5, 112, 2.4, 6), (-0.6, 40, 2, 5), (0.4, 54, 1.8, 4), (0, 140, 2.4, 8), (0.6, 200, 2.4, 9)), rain=True)
    pave = wet_ground('湿行人路', 'dirty_concrete', 2.2, 0.60, rain=True); kerb = solid('路缘石', (0.16, 0.16, 0.155), 0.35)
    q = lambda x0, x1, z: [(x0, Y0 - 6, z), (x1, Y0 - 6, z), (x1, Y1 + 30, z), (x0, Y1 + 30, z)]
    g = [link(bpy.data.objects.new('路面', mesh('路面', q(-KERB, KERB, 0), [(0, 1, 2, 3)], [road], False)))] + [link(bpy.data.objects.new('行人路', mesh('行人路', q(*sorted((s * KERB, s * (HALF + 0.5))), 0.14), [(0, 1, 2, 3)], [pave], False))) for s in (-1, 1)]
    for s in (-1, 1):
        link(bpy.data.objects.new('路缘', mesh('路缘', *beams([((s * (KERB + 0.06), Y0 - 6, 0.075), (s * (KERB + 0.06), Y1 + 30, 0.075), 0.075)]), [kerb], False)))
    # 标线：磨损的热熔漆，湿了会反光
    m = Mat('标线'); wear = m.ramp(m.n('ShaderNodeTexNoise', Vector=m.pos(), Scale=9.0, Detail=9.0, Roughness=0.72).outputs[0], 0.40, 0.56); c = m.n('ShaderNodeObjectInfo').outputs['Color']
    m.set(m.out, 'Surface', m.n('ShaderNodeMixShader', **{'0': wear, '1': m.n('ShaderNodeBsdfTransparent').outputs[0], '2': m.n('ShaderNodeBsdfPrincipled', Base_Color=c, Roughness=0.42, Coat_Weight=0.85, Coat_Roughness=0.07).outputs[0]}).outputs[0])
    rect = lambda rs: ([p for x0, x1, a, b in rs for p in ((x0, a, 0.004), (x1, a, 0.004), (x1, b, 0.004), (x0, b, 0.004))], [tuple(range(4 * i, 4 * i + 4)) for i in range(len(rs))])
    white = [(x - 0.05, x + 0.05, Y0, 58) for x in (-0.11, 0.11)] + [(x - 0.05, x + 0.05, 64.5, Y1 + 20) for x in (-0.11, 0.11)] + [(-KERB + 0.55 + i * 1.0, -KERB + 1.05 + i * 1.0, 59.2, 62.8) for i in range(10)]
    yellow = [(s * x - 0.04, s * x + 0.04, a, b) for s in (-1, 1) for x in (KERB - 0.22, KERB - 0.40) for a, b in ((Y0, 57), (65, Y1 + 20))]
    for rs, col in ((white, (0.62, 0.62, 0.58, 1)), (yellow, (0.60, 0.40, 0.03, 1))):
        x = link(bpy.data.objects.new('标线', mesh('标线', *rect(rs), [m.m], False))); x.color = col; g.append(x)
    for s, x, y, rz in (('望右', -3.0, 64.4, 0), ('LOOK RIGHT', -3.0, 63.55, 0), ('慢', 2.6, 100, 180), ('SLOW', 2.6, 102.4, 180), ('慢', -2.6, 74, 0), ('SLOW', -2.6, 71.8, 0)):
        t = text(s, '白牌', Matrix.Translation((x, y, 0.006)) @ Matrix.Rotation(math.radians(rz), 4, 'Z') @ Matrix.Diagonal((1, 1.9 if s in ('慢', 'SLOW') else 1, 1, 1)), 1.0 if s in ('慢', '望右') else 0.62); t.data.materials[0] = m.m; t.color = (0.62, 0.62, 0.58, 1)
    ground_links(g)


def boxes(rnd):
    """首层铺面：卷闸、亮着的铺头、门楣灯箱、雨篷。"""
    glass = pane('铺面', 3.0, 3.0, 3.2, 4.6, goods=True); W = wall_mat('铺面柱', 'long_white_tiles', 1.27, 0.008, (0.62, 0.70, 0.66, 1)); awn = {}

    def dress(d):
        if d.name not in awn:
            c = d.copy(); awn[d.name] = c
            for i, m in enumerate(c.materials):
                c.materials[i] = W if m and any(q in m.name for q in ('wall', 'brick', 'trim')) and 'glass' not in m.name else m
        return awn[d.name]

    def light_box(i, s, y, w, z):
        bg, fg, name = BOXES[i % len(BOXES)]; key = f'灯箱{i % len(BOXES)}'
        if key not in awn:
            m = Mat(key); u = m.split(m.n('ShaderNodeTexCoord').outputs['Object']); tubes = m.math('ADD', 0.72, m.math('MULTIPLY', m.math('POWER', m.math('ABSOLUTE', m.math('SINE', m.math('MULTIPLY', u[2], 9.0))), 3.0), 0.5))
            lp = m.n('ShaderNodeLightPath'); seen = m.math('SUBTRACT', 1.0, m.math('MAXIMUM', lp.outputs['Is Diffuse Ray'], lp.outputs['Is Volume Scatter Ray']))
            m.set(m.out, 'Surface', m.n('ShaderNodeBsdfPrincipled', Base_Color=(*bg, 1), Roughness=0.2, Emission_Color=(*bg, 1), Emission_Strength=m.math('MULTIPLY', m.math('MULTIPLY', tubes, seen), 1.9)).outputs[0]); m.m.cycles.emission_sampling = 'NONE'; awn[key] = m.m
            awn[key + '字'] = lamp_glass(key + '字', tuple(v * 0.8 + 0.002 for v in fg), 0.9)
        b = slab('灯箱', '黑胶件', (s * (HALF - 0.18), y + w / 2, z), (0.34, w - 0.16, 0.86), 0.02); b.data.materials[0] = awn[key]
        t = text(name, '白牌', Matrix.Translation((s * (HALF - 0.36), y + w / 2, z)) @ Matrix.Rotation(-math.pi / 2 * s, 4, 'Z') @ UP, 0.66, w * 0.86); t.data.materials[0] = awn[key + '字']
        l = area('灯箱光', (s * (HALF - 0.42), y + w / 2, z), (s * (HALF - 3.4), y + w / 2, 0.2), (w * 0.8, 0.7), tuple(0.15 + 0.85 * v for v in bg), 46, 170, neon=False); l.visible_glossy = False

    SH = {k: ([(d2, m) for d2, m in ((dress(d), m) for d, m in v[0])], v[1]) for k, v in bays(lib(FACTORY[0]), ['wall_door_garage_centered_01', 'wall_door_garage_door_01']).items()}; print('卷闸开间宽', {k: round(v[1], 2) for k, v in SH.items()})
    n = 0
    for s in (-1, 1):
        y = Y0
        while y < Y1 - 1:
            if s == GAP[0] and GAP[1] - 0.1 < y < GAP[2]:
                y = GAP[2]
            w = 3.0 if s != GAP[0] or y + 3.05 <= GAP[1] or y >= GAP[2] else GAP[1] - y; kind = rnd.random(); x = s * HALF
            link(bpy.data.objects.new('铺面柱', mesh('铺面柱', *beams([((x + s * 0.1, y, 0), (x + s * 0.1, y, 4.2), 0.17)]), [W], False)))
            rz = 90 if s < 0 else -90
            if kind < 0.42:  # 卷闸
                parts, wide = SH[rnd.choice(list(SH))]; k = w / wide; put(parts, at(x, y if s < 0 else y + w, rz, 0.12) @ Matrix.Diagonal((k, 1, 2.95 / 3.0, 1)))
                link(bpy.data.objects.new('门楣', mesh('门楣', *beams([((x + s * 0.18, y, 3.4), (x + s * 0.18, y + w, 3.4), 0.86)]), [W], False)))
            else:
                a, b = (y, y + w) if s < 0 else (y + w, y); g = link(bpy.data.objects.new('铺面玻璃', mesh('铺面玻璃', [(x + s * 0.12, b, 0.14), (x + s * 0.12, a, 0.14), (x + s * 0.12, a, 3.1), (x + s * 0.12, b, 3.1)], [(3, 2, 1, 0)], [glass], False))); g.color = (1, 1, 1, rnd.uniform(0.55, 1.15))
                link(bpy.data.objects.new('窗框', mesh('窗框', *beams([((x + s * 0.08, y + q * w, 0.14), (x + s * 0.08, y + q * w, 3.1), 0.03) for q in (0.33, 0.66)] + [((x + s * 0.08, y, h), (x + s * 0.08, y + w, h), 0.035) for h in (0.20, 2.35, 3.08)]), [solid('铝框', (0.30, 0.31, 0.32), 0.3, 0.9)], False)))
                l = area('铺头光', (x - s * 0.1, y + w / 2, 1.9), (x - s * 3.4, y + w / 2, 0.1), (2.6, 2.2), (1.0, 0.80, 0.56) if rnd.random() < 0.6 else (0.74, 0.90, 1.0), 78, 160, neon=False); l.visible_glossy = False
            if n % 2 == 0 or kind > 0.45:
                light_box(n, s, y, w, 3.62)
            y += w; n += 1


SIGNBOARD = (  # 招牌, 侧, y, 中心高, 比例, 亮度。左侧偏冷、右侧偏暖
    ('jinfeng', 1, 40, 10.6, 1.2, 0.8), ('lvguan', -1, 45, 9.4, 1.4, 0.8), ('shaola', 1, 57, 8.4, 1.4, 0.8), ('kala', -1, 59, 10.4, 1.4, 0.8), ('bingshi', -1, 72, 7.8, 1.4, 0.9), ('zhongbiao', 1, 74, 10.4, 1.5, 0.8),
    ('haixian', -1, 87, 8.4, 1.35, 1.0), ('haiwei', 1, 93, 9.6, 1.5, 1.0), ('majiang', -1, 96, 10.2, 1.45, 1.0), ('hotel', 1, 105, 9.0, 1.45, 1.0), ('chacanting', -1, 107, 8.8, 1.4, 1.0), ('zhoumian', 1, 113, 7.6, 1.45, 1.0),
    ('yezonghui', -1, 121, 11.4, 1.4, 1.0), ('shaola', 1, 125, 9.0, 1.5, 1.0), ('dieda', -1, 133, 8.6, 1.5, 1.0), ('jinfeng', 1, 138, 11.8, 1.4, 1.0), ('lifa', -1, 145, 8.6, 1.5, 0.9), ('kala', 1, 151, 10.4, 1.5, 0.9),
    ('lvguan', -1, 157, 11.0, 1.5, 0.9), ('dapaidang', 1, 162, 9.0, 1.5, 0.9), ('yaofang', -1, 170, 9.0, 1.5, 0.9), ('zhongbiao', 1, 175, 11.0, 1.5, 0.9), ('tangshui', -1, 184, 8.4, 1.5, 0.9), ('shaola', 1, 188, 10.4, 1.4, 0.9),
    ('jinfeng', 1, 204, 9.8, 1.3, 1.0), ('majiang', -1, 206.5, 8.6, 1.4, 1.0), ('hotel', 1, 217, 12.0, 1.6, 0.9), ('haixian', -1, 221, 11.0, 1.5, 0.9))
ACROSS = (('h_jinfeng', 1, 101, 11.4), ('h_yindu', -1, 116.5, 12.0), ('h_haixian', 1, 129, 12.6), ('h_jinhang', -1, 140.5, 11.8), ('h_majiang', 1, 154, 12.8), ('h_sangna', -1, 166, 11.8), ('h_dianqi', 1, 180, 12.4), ('h_dangpu', -1, 193, 12.6))  # 横跨路面的大牌


def signs():
    for key, s, y, z, k, gain in SIGNBOARD:
        w = layout(key)[0] * k; sign(key, at(s * (HALF - 0.45 - w / 2), y, 0, z), ON, gain, arm=(s, 0.55), glossy=False, scale=k)
    for key, s, y, z in ACROSS:
        w = layout(key)[0]; sign(key, at(s * (HALF - 0.45 - w / 2), y, 0, z), ON, 1.0, arm=(s, 0.55), glossy=False)
        link(bpy.data.objects.new('拉索', mesh('拉索', *beams([((s * HALF, y + d, z + 4.6), (s * (HALF - 0.45 - w * q), y, z + 1.0), 0.012) for d in (-1.6, 1.6) for q in (0.45, 0.95)]), [rust()], False)))


def lamps():
    merge('hk_street_light_2')
    m = lamp_glass('街灯罩', (1.0, 0.78, 0.50), 16)
    for i, y in enumerate(range(4, 236, 29)):
        s = 1 if i % 2 else -1
        for x in stand('hk_street_light_2', (s * (KERB + 0.55), y, 0.14), 0):
            if any(q and 'Glass' in q.name for q in x.data.materials):
                x.data = x.data.copy()
                for j, q in enumerate(x.data.materials):
                    x.data.materials[j] = m if 'Glass' in q.name else q
        for dx in (-2.9, 2.9):
            l = area('街灯', (s * (KERB + 0.55) + dx, y, 10.2), (s * (KERB + 0.55) + dx, y, 0), (0.9, 0.35), (1.0, 0.70, 0.38), 380, 150, neon=False); l.visible_glossy = False


def furniture(rnd):
    merge('hk_barrier_v', 'hk_traffic_light', 'hk_bus_stop', 'hk_bin', 'hk_hydrant', 'hk_post', 'hk_cone', 'hk_road_block', 'crates_asian', 'market_stall')
    for s in (-1, 1):  # 灰色栏杆，留出过路处和车站
        for i in range(int((Y1 - Y0) / 2.0)):
            y = Y0 + 2.0 * i
            if not (56 < y < 66 or (s < 0 and 25 < y < 35) or rnd.random() < 0.22 or (s < 0 and 88 < y < 100)):
                stand('hk_barrier_v', (s * (KERB + 0.28), y, 0.14), 90)
    for x, y, rz in ((-KERB - 0.5, 58.2, 0), (KERB + 0.5, 63.8, 180)):
        stand('hk_traffic_light', (x, y, 0.14), rz)
    stand('hk_bus_stop', (-KERB - 0.6, 90, 0.14), 90); stand('hk_bin', (-KERB - 0.7, 86.4, 0.14)); stand('hk_bin', (KERB + 0.7, 70, 0.14)); stand('hk_hydrant', (KERB + 0.8, 78.5, 0.14), 40); stand('hk_post', (-KERB - 0.7, 77, 0.14), 90)
    for x, y, rz in ((KERB + 1.6, 73.5, -90), (-KERB - 1.7, 83, 90), (KERB + 1.6, 95, -90), (-KERB - 1.7, 110, 90)):
        stand('crates_asian', (x, y, 0.14), rz + 90)
    stand('market_stall', (KERB + 1.5, 84, 0.14), -90)
    for x, y in ((-KERB + 0.8, 81.5), (-KERB + 0.9, 82.9), (-KERB + 0.7, 80.2)):
        stand('hk_cone', (x, y, 0))
    for x, y, rz in ((-KERB + 0.55, 79.0, 90),):
        stand('hk_road_block', (x, y, 0), rz)
    for i in range(80):
        s, y, z = rnd.choice((-1, 1)), rnd.uniform(36, 232), 4.2 + 3.0 * rnd.randint(0, 5) + rnd.choice((0.2, 0.35)); r = rnd.random() < 0.55
        place('exterior_aircon_unit', (s * (HALF - 0.24), y, z), 90 if s < 0 else -90, 1, [['exterior_aircon_unit', 'exterior_aircon_unit_rusted'][r]], (-0.5 if r else 0.5, 0, 0))
    wires([((-HALF, y, rnd.uniform(14, 20)), (HALF, y + rnd.uniform(-5, 5), rnd.uniform(14, 20)), rnd.uniform(0.5, 1.4)) for y in range(66, 236, 7)], 0.010)


def drive(root, x, y480, v, rz, first=379, last=735):
    """匀速开车：第 480 帧在 y480，v 是沿 +Y 的速度。"""
    root.matrix_world = at(x, y480, rz); keys(root, 'location', (first, last), [y480 + v * (f - 480) / 24 for f in (first, last)], 1)


def traffic():
    """迎面：巴士领头，后面小巴、的士、货车；同向：的士、第二辆巴士；路边停着客货车。"""
    b = bus(at(2.55, BUS_Y)); drive(b, 2.55, BUS_Y, -BUS_V, 0)
    t = taxi(at(0, 0)); m = minibus(at(0, 0)); l = lorry(at(0, 0)); w = van(at(0, 0))
    drive(t, 2.55, 118, -5.5, 0); drive(m, 2.6, 104.5, -BUS_V, 0); drive(l, 2.6, 134, -5, 0)
    drive(clone(t, at(0, 0)), -2.35, 97, 3.0, 180); drive(clone(m, at(0, 0)), -2.4, 118, 3.4, 180); drive(clone(b, at(0, 0)), -2.45, 142, 3.8, 180); drive(clone(t, at(0, 0)), 2.5, 158, -6, 0); drive(clone(b, at(0, 0)), 2.6, 182, -5.0, 0); drive(clone(t, at(0, 0)), -2.35, 170, 4.4, 180); drive(clone(t, at(0, 0)), 2.5, 214, -6, 0)
    w.matrix_world = at(-3.95, 71.5, 180); clone(t, at(-4.0, 104, 180)); clone(w, at(4.0, 52, 0)); clone(l, at(-3.9, 47, 180))


def build():
    # 先放车和字：它们要刷新场景取尺寸，物体少的时候做才快
    rnd = random.Random(8); traffic(); boxes(rnd); ground(); signs(); lamps(); furniture(rnd)
    walls(rnd, '街', HALF, Y0, Y1, lambda i: (6, 8, 7, 9, 6, 8, 7)[i % 7], lambda y: ON + rnd.uniform(0, 6), gaps=(GAP,), share=0.46, width=(3, 5), shops=True)
    # 巷口两侧的墙角
    c = wall_mat('墙角', 'dirty_concrete', 3.0, 0.035); link(bpy.data.objects.new('墙角', mesh('墙角', *beams([((-HALF - 0.18, y, 0), (-HALF - 0.18, y, 24), 0.24) for y in (GAP[1] - 0.05, GAP[2] + 0.05)]), [c], False)))
