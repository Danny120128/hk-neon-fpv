"""第一、二幕：窄巷。巷子自身坐标：镜头沿 +Y 前进，x 向右，巷口在 y=58。

墙是 Poly Haven 的门窗开间拼的，换上香港旧楼的墙面材质；空调、水管、垃圾桶、煤气罐等都是真实模型。
"""
import random
from kit import *
from neon import ART, GROUND, STRIKE, arc, area, beams, ground_links, mesh, rust, sign, strike, tube_mat, wires
from rooms import pane
from signs import *
from timeline import ON, lit

HALF, START, MOUTH, STOREYS = 2.2, -9.0, 58.0, 8
SHUT = ['wall_door_garage_centered_01', 'wall_door_recessed_large_01', 'wall_door_centered_small_01', 'wall_door_garage_door_01']
UPPER = ['wall_window_centered_large_01', 'wall_window_centered_medium_01', 'wall_window_centered_double_01', 'wall_window_offset_small_01', 'wall_window_centered_large_03']
CAM_Y = 2.2  # 通电时镜头所在位置，招牌按到这里的距离依次亮


def bays(kit):
    """把套件切成 3 m 开间：墙板加上落在它范围里的门窗，换算到开间左下角为原点。"""
    out = {}
    for name in SHUT + UPPER + ['wall_standard_standard_01']:
        d, m = kit[name]; q = [m @ v.co for v in d.vertices]; x0, x1, z0, z1, y0 = min(p.x for p in q), max(p.x for p in q), min(p.z for p in q), max(p.z for p in q), min(p.y for p in q); parts = []
        for d2, m2 in kit['*']:
            c = m2 @ (sum((Vector(k) for k in _corners(d2)), Vector()) / 8)
            if x0 < c.x < x1 and z0 < c.z < z1 and abs(c.y - y0) < 0.6:
                parts.append((d2, Matrix.Translation((-x0, -y0, -z0)) @ m2))
        out[name] = (parts, x1 - x0)
    return out


def _corners(d):
    xs, ys, zs = zip(*[v.co for v in d.vertices])
    return [(x, y, z) for x in (min(xs), max(xs)) for y in (min(ys), max(ys)) for z in (min(zs), max(zs))]


def walls(rnd):
    """两侧旧楼：每栋三四个开间，墙面、进退、门窗各不相同；一部分窗户通电后亮灯。"""
    K = bays(lib('modular_factory_facade')); done = {}; lamp = pane('亮窗·巷')
    W = [wall_mat('旧混凝土', 'dirty_concrete', 3.0, 0.035), wall_mat('长条瓷砖', 'long_white_tiles', 1.27, 0.008, (0.80, 0.92, 0.84, 1)), wall_mat('清水墙', 'concrete_wall_008', 2.71, 0.025, (0.95, 1.0, 1.0, 1)), wall_mat('批荡', 'painted_plaster_wall', 2.4, 0.02, (0.86, 0.95, 0.90, 1))]

    def paint(d, k, on):
        if (d.name, k, on) not in done:
            c = d.copy()
            for i, m in enumerate(c.materials):
                if m and ('wall' in m.name or 'brick' in m.name or 'trim' in m.name) and 'glass' not in m.name:
                    c.materials[i] = W[k]
                elif m and 'glass' in m.name:
                    c.materials[i] = lamp if on else dark
            done[d.name, k, on] = c
        return done[d.name, k, on]
    dark = pane('黑窗·巷', 0.0)
    for s in (-1, 1):
        y, seq, last, prev = START, 0, None, None
        while y < MOUTH - 0.1:
            k = rnd.choice([i for i in range(4) if i != last]); last = k; back = rnd.choice((0.0, 0.12, 0.28)); n = min(rnd.choice((3, 4)), round((MOUTH - y) / 3)); y0 = y
            for b in range(max(1, n)):
                if y > MOUTH - 0.1:
                    break
                g = SHUT[(seq * 3 + (s > 0) * 2) % 4]; parts, w = K[g]; seq += 1
                for lv in range(STOREYS):
                    for ps, dx in [(parts, 0.0)] if lv == 0 else [(K[rnd.choice(UPPER) if rnd.random() < 0.86 else 'wall_standard_standard_01'][0], 3.0 * j) for j in range(round(w / 3))]:
                        x = s * (HALF + back); M = Matrix.Translation((x, y + dx, 3.0 * lv)) @ Matrix.Rotation(math.pi / 2, 4, 'Z') if s < 0 else Matrix.Translation((x, y + w - dx, 3.0 * lv)) @ Matrix.Rotation(-math.pi / 2, 4, 'Z'); on = lv > 0 and rnd.random() < 0.42
                        for o in put([(paint(d, k, on), m) for d, m in ps], M):
                            if on and any(m == lamp for m in o.data.materials):
                                f = lit(y - CAM_Y) + rnd.uniform(0, 7); o.color = (1, 1, 1, 0); keys(o, 'color', (f - 1, f, f + 1, f + 2), (0, rnd.uniform(0.6, 1.1), 0.3, rnd.uniform(0.5, 1.2)), 3)
                y += w
            for q in ((prev, back),) if prev is not None and prev != back else ():  # 相邻两栋前后错开，露出的侧墙
                a, b = sorted(q); link(bpy.data.objects.new('侧墙', mesh('侧墙', [(s * (HALF + a), y0, 0), (s * (HALF + b), y0, 0), (s * (HALF + b), y0, 24), (s * (HALF + a), y0, 24)], [(0, 1, 2, 3)], [W[k]], False)))
            prev = back
    # 天台女儿墙
    for s in (-1, 1):
        link(bpy.data.objects.new('女儿墙', mesh('女儿墙', *beams([((s * (HALF + 0.35), START, 24.4), (s * (HALF + 0.35), MOUTH, 24.4), 0.42)]), [W[0]], False)))


def risers(rnd):
    P = lib('modular_pipes')

    def riser(s, y, kind, gap=0.0, n=11):
        tube, clip = P[f'pipe_200cm_{kind}'], P[f'pipe_support_{kind}']
        for i in range(n):
            M = Matrix.Translation((s * (HALF - 0.10 - gap), y, 2.0 * i + 0.02)) @ Matrix.Rotation(math.pi / 2 * -s, 4, 'Z')
            put([(tube[0], Matrix.Translation((1.40 if kind == 'pvc' else -0.70, 0, 0)) @ tube[1]), (clip[0], Matrix.Translation((2.0 if kind == 'pvc' else -0.10, 0, 0)) @ clip[1])], M)
    for s, y, kind in ((-1, 5.6, 'pvc'), (-1, 5.8, 'metal'), (1, 3.1, 'metal'), (1, 8.7, 'pvc'), (1, 8.9, 'metal'), (-1, 11.4, 'pvc'), (-1, 14.6, 'metal'), (1, 14.1, 'pvc'), (1, 19.2, 'metal'), (-1, 20.6, 'pvc'), (-1, 26.0, 'metal'), (1, 25.2, 'pvc'), (1, 32.6, 'metal'), (-1, 34.4, 'pvc'), (-1, 43.0, 'metal'), (1, 41.3, 'pvc'), (1, 49.6, 'metal'), (-1, 52.2, 'pvc')):
        riser(s, y, kind)


def props(rnd):
    """墙上设备与地面杂物。镜头走中间，x 在 ±0.9 米内不放东西。"""
    for i in range(46):
        s, y, z = rnd.choice((-1, 1)), 3.0 + i * 1.2 + rnd.uniform(-0.3, 0.3), 3.0 * rnd.randint(1, 6) + rnd.choice((0.15, 0.3, 0.2)); r = rnd.random() < 0.55
        place('exterior_aircon_unit', (s * (HALF - 0.22), y, z), 90 if s < 0 else -90, 1, [['exterior_aircon_unit', 'exterior_aircon_unit_rusted'][r]], (-0.5 if r else 0.5, 0, 0))
    at = lambda mid, s, y, rz, off=0.42, z=0.0, k=1.0: place(mid, (s * (HALF - off), y, z), rz, k)
    at('metal_trash_can', -1, 4.4, 100, 0.48); at('trashbag', -1, 5.35, 30); at('trashbag', -1, 5.9, 160, 0.36, 0, 0.9); at('small_lpg_tank', 1, 3.9, 20, 0.36); at('small_lpg_tank', 1, 4.4, 200, 0.38)
    at('plastic_crate_03', 1, 5.8, 84, 0.36); at('plastic_crate_01', 1, 5.83, 12, 0.36, 0.27); at('cardboard_box_01', -1, 8.2, 12, 0.40); at('cardboard_box_01', -1, 8.22, 40, 0.40, 0.33, 0.9); at('utility_box_01', 1, 7.4, -90, 0.28)
    at('plastic_monobloc_chair_01', -1, 10.6, 70, 0.55); at('hand_truck', 1, 10.0, -110, 0.40); at('metal_trash_can', 1, 12.4, -80, 0.45); at('trashbag', 1, 13.3, 80, 0.4); at('plastic_crate_03', -1, 12.6, 95, 0.36); at('plastic_crate_03', -1, 12.6, 82, 0.36, 0.27)
    for y in (17.0, 28.5, 39.5):
        s = rnd.choice((-1, 1)); at('small_lpg_tank', s, y, 0, 0.36); at('cardboard_box_01', s, y + 0.7, 25, 0.42); at('plastic_crate_01', s, y + 1.4, 75, 0.36); at('trashbag', -s, y + 0.4, 10); at('trashbag', -s, y + 1.0, 200, 0.4); at('metal_trash_can', -s, y + 2.4, 60 * s, 0.45); at('plastic_monobloc_chair_01', s, y + 3.4, 80 * s, 0.6)
    at('utility_box_02', -1, 22.0, 90, 0.3); at('utility_box_01', 1, 35.0, -90, 0.28); at('power_box_01', 1, 6.55, -90, 0.12, 1.25); at('security_camera_01', 1, 6.6, -90, 0.15, 3.0); at('security_camera_01', -1, 24.0, 90, 0.15, 3.1)
    for x, y in ((0.95, 6.9), (-0.3, 19.5), (0.3, 36.0)):
        place('water_manhole_cover', (x, y, -0.028), rnd.uniform(0, 90))
    # 铁皮檐篷
    m, T = Mat('铁皮檐'), tex('corrugated_iron_02'); uv = m.vec('SCALE', m.n('ShaderNodeTexCoord').outputs['UV'], Scale=1.0)
    m.set(m.out, 'Surface', m.n('ShaderNodeBsdfPrincipled', Base_Color=m.vec('SCALE', m.img(T['Diffuse'], uv, True), Scale=0.6), Roughness=m.img(T['Rough'], uv), Metallic=0.4, Coat_Weight=0.7, Coat_Roughness=0.08, Normal=m.n('ShaderNodeNormalMap', Strength=1.0, Color=m.img(T['nor_gl'], uv)).outputs[0]).outputs[0])
    for s, y, w in ((-1, 7.6, 2.6), (1, 11.0, 2.2), (-1, 16.4, 3.0), (1, 21.4, 2.6), (-1, 30.0, 2.8), (1, 37.0, 2.6), (-1, 47.0, 3.0)):
        a, b = s * HALF, s * (HALF - 0.95); link(bpy.data.objects.new('檐篷', mesh('檐篷', [(a, y, 3.02), (a, y + w, 3.02), (b, y + w, 2.72), (b, y, 2.72)], [(0, 1, 2, 3)], [m.m], False, [(0, 0), (w / 1.5, 0), (w / 1.5, 0.66), (0, 0.66)])))
    runs = [((-HALF, y, rnd.uniform(5, 16)), (HALF, y + rnd.uniform(-3, 3), rnd.uniform(5, 16)), rnd.uniform(0.2, 0.9)) for y in [4 + 1.7 * i for i in range(31)]] + [((s * (HALF - 0.05), y, z), (s * (HALF - 0.05), y + 9, z + rnd.uniform(-0.3, 0.3)), rnd.uniform(0.15, 0.5)) for s in (-1, 1) for y in range(0, 50, 8) for z in (3.1, 3.3, 6.2)]
    wires(runs, 0.007)


SIGNBOARD = (  # 招牌, 侧, y, 底板中心高, 亮度, 比例, 再闪一次的帧。左侧偏青绿、右侧偏红粉，墙面颜色才不会混成灰白
    ('jinfeng', 1, 7.4, 6.6, 1.0, 0.92, 0), ('haixian', -1, 9.0, 5.7, 1.0, 1.0, 206), ('zhoumian', 1, 11.6, 4.6, 1.0, 0.95, 0), ('bingshi', -1, 12.8, 4.4, 1.0, 0.95, 211), ('yezonghui', 1, 15.0, 8.2, 0.9, 1.05, 0), ('majiang', -1, 17.2, 8.8, 0.9, 1.1, 0),
    ('kala', 1, 22.6, 8.9, 0.9, 1.1, 0), ('lifa', -1, 24.2, 4.8, 1.0, 1.0, 0), ('lvguan', -1, 26.8, 9.6, 1.1, 1.15, 0), ('liangcha', 1, 27.6, 4.4, 1.0, 1.0, 219), ('zhongbiao', 1, 30.6, 9.2, 1.0, 1.15, 0), ('chacanting', -1, 31.8, 5.6, 1.0, 1.0, 0),
    ('shaola', 1, 34.6, 4.9, 1.0, 1.0, 0), ('dieda', -1, 36.0, 9.4, 1.0, 1.2, 0), ('haiwei', 1, 38.6, 9.2, 1.0, 1.15, 0), ('yaofang', -1, 40.0, 5.3, 1.0, 1.0, 0), ('hotel', 1, 42.4, 5.6, 1.0, 1.05, 0), ('cards', -1, 44.4, 8.8, 1.0, 1.2, 0),
    ('dapaidang', 1, 46.8, 9.4, 1.0, 1.2, 0), ('tangshui', -1, 48.6, 4.8, 1.0, 1.05, 0), ('xifu', 1, 51.2, 4.9, 1.0, 1.05, 0))


def signs():
    from neon import layout
    for key, s, y, z, gain, k, wait in SIGNBOARD:
        w = layout(key)[0] * k; x = s * (HALF - 0.28 - w / 2); sign(key, Matrix.Translation((x, y, z)), lit(y - CAM_Y), gain, arm=(s, 0.28 + 0.1), wait=wait, scale=k)
    sign('bar', Matrix.Translation((0, 15.4, 12.6)), lit(13.4), 0.9, scale=0.95); sign('h_dianqi', Matrix.Translation((0, 26.0, 14.8)), lit(24), 0.9, scale=0.72); sign('h_jinhang', Matrix.Translation((0, 38.8, 15.2)), lit(36.8), 0.9, scale=0.68)
    # 下载的两块招牌：押店、美都餐室
    old = {'tube': tube_mat(), 'board': solid('旧牌底', (0.02, 0.022, 0.025), 0.35, 0.6)}

    def fetched(mid, table, loc, k, on, lights):
        for x in place(mid, loc, 0, k):
            n = x.data.materials[0].name.split('.0')[0]; c = next((v for a, v in table.items() if n.startswith(a)), None); x.data = x.data.copy()
            if c == 0:
                bpy.data.objects.remove(x); continue
            x.data.materials[0] = old['tube'] if c else old['board']
            if c:
                x.color = (*c, 0); f, v = strike(on); keys(x, 'color', f, v, 3)
        for dx, dy, dz, w, h, c, watt, back in lights:
            for tag, grp in (('·地', 'only'), ('·物', 'rest')):
                p = Vector(loc) + Vector((dx, dy, dz)); l = area(mid + tag, p, p + Vector((0, 1 if back else -1, 0)), (w, h), c, 1, neon=False); l.data.energy = 0; f, v = strike(on); keys(l.data, 'energy', f, [watt * a for a in v]); l.light_linking.receiver_collection = GROUND[grp]; l.visible_glossy = grp == 'rest'
    fetched('neon_pawn', {'Neon.Green': GREEN, 'Neon.Yellow': RED, 'Black': None, 'Glass': 0}, (1.05, 18.8, 3.7), 1.45, lit(16.6), ((0, -0.2, 1.2, 1.7, 2.6, (0.35, 1.0, 0.2), 230, False), (0, 0.2, 1.2, 1.7, 2.6, (0.35, 1.0, 0.2), 150, True)))
    fetched('neon_meido', {'Neon.Bulb': RED, 'Neon.Outline': PINK, 'Neon.Box.Bulb': CYAN, 'Neon.Box.Outline': CYAN, 'Text': None, 'Lamp': None, 'Neon.Board': None}, (-1.12, 20.8, 5.2), 0.78, lit(18.6), ((0, -0.2, 0.4, 1.4, 4.6, (1.0, 0.12, 0.16), 420, False), (0, 0.3, 0.4, 1.4, 4.6, PINK, 260, True)))


def behind():
    """镜头背后的招牌：画面里看不到牌子，只看到它们打在近处墙面和地上的光。"""
    for n, p, q, size, c, w in (('机后·红', (1.75, -1.8, 3.6), (-1.6, 4.6, 0.6), (0.5, 2.4), RED, 130), ('机后·青', (-1.75, -2.4, 3.6), (1.6, 4.4, 0.6), (0.5, 2.4), CYAN, 110)):
        f, v = strike(ON); l = area(n, p, q, size, c, 0, 120, neon=False); keys(l.data, 'energy', f, [w * a for a in v])


def ground():
    """路面：片场坐标定水洼，保证低机位前方有整片倒影。"""
    m = wet_ground('湿巷', 'asphalt_02', 3.0, 0.49, ((0.05, 4.2, 1.7, 2.2), (-0.35, 7.6, 1.3, 1.9), (0.5, 11.5, 1.2, 2.4), (-0.2, 17, 1.3, 3.0), (0.3, 25, 1.4, 4), (-0.3, 35, 1.4, 4), (0.2, 46, 1.4, 5)), rain=True)
    g = link(bpy.data.objects.new('巷面', mesh('巷面', [(-HALF - 0.4, START - 3, 0), (HALF + 0.4, START - 3, 0), (HALF + 0.4, MOUTH, 0), (-HALF - 0.4, MOUTH, 0)], [(0, 1, 2, 3)], [m], False))); ground_links([g])
    return g


COLD = (0.55, 0.76, 1.0)


def darkness():
    """第一幕的光：一盏冷壁灯、巷口的冷雾光、天光。通电前 6 帧全部跳闸。"""
    dead = (1, 168, 169, 171, 172, 180, 181, 183, 186, 187); lv = (1, 1, 0.35, 1, 1, 1, 0.2, 0.8, 0.8, 0)
    m = Mat('冷灯罩'); oi = m.n('ShaderNodeObjectInfo'); m.set(m.out, 'Surface', m.n('ShaderNodeEmission', Color=(*COLD, 1), Strength=m.math('MULTIPLY', oi.outputs['Alpha'], 22.0)).outputs[0]); m.m.cycles.emission_sampling = 'NONE'
    for x in place('security_light', (HALF - 0.02, 14.4, 3.7), -90):
        if 'glass' in x.name:
            x.data = x.data.copy(); x.data.materials[0] = m.m; keys(x, 'color', dead, lv, 3)
    for n, p, q, size, w, sp in (('冷壁灯', (HALF - 0.45, 14.3, 3.30), (HALF - 2.6, 13.2, 0), (0.24, 0.24), 120, 145), ('冷壁灯背', (HALF - 0.45, 14.3, 3.30), (HALF - 1.0, 8.0, 1.0), (0.20, 0.20), 60, 150)):
        l = area(n, p, q, size, COLD, w, sp, neon=False); keys(l.data, 'energy', dead, [w * v for v in lv])
    for n, p, q, size, c, w, sp in (('巷口冷光', (0.4, 60, 9), (0, 16, 0), (9, 12), (0.40, 0.57, 0.92), 2400, 100), ('天光', (0, 24, 27), (0, 23.9, 0), (4.0, 60), (0.36, 0.52, 0.9), 150, 120), ('机后冷', (1.2, -5.5, 4.6), (-0.6, 6, 0), (1.6, 3.0), (0.42, 0.60, 0.95), 34, 120)):
        l = area(n, p, q, size, c, w, sp, neon=False); keys(l.data, 'energy', (1, 186, 187, 192, 194), [w * v for v in (1, 1, 0.12, 0.12, 0.5)])


def build():
    rnd = random.Random(60); walls(rnd); risers(rnd); props(rnd); ground(); signs(); behind(); darkness()
