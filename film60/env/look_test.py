#!/usr/bin/env python3
"""阶段一的画面试渲：用真实资产搭一小段湿巷，检验整条渲染链，不是正片场景。

  python film60/env/look_test.py --out DIR                    断电、通电各一张：DIR/off.png、DIR/on.png
  python film60/env/look_test.py --out DIR --state on --crop 0.6,1,0.4,1   只渲局部，看原尺寸细节
覆盖：glTF 导入、PBR 湿路面、体积雾、HDR 自发光、灯光链接、景深、动态模糊、AgX、合成器 Fog Glow、720p 32 采样 + OpenImageDenoise。
先跑 assets/fetch.py 下载素材。
"""
import argparse, json, math, random, resource, sys, time
from pathlib import Path
sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'scene'))  # 公用零件和车辆在 scene/ 里
from kit import *

a = argparse.ArgumentParser(); a.add_argument('--state', choices=('on', 'off', 'both'), default='both'); a.add_argument('--out', required=True); a.add_argument('--crop'); a.add_argument('--no-rain', action='store_true')
a.add_argument('--samples', type=int, default=32); a.add_argument('--res', default='1280x720'); a.add_argument('--threads', type=int, default=0); a.add_argument('--save')
o = a.parse_args(sys.argv[sys.argv.index('--') + 1:] if '--' in sys.argv else sys.argv[1:])
rnd = random.Random(60); T0 = time.time()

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
fog((-8, -7.5, -0.5), (8, 60, 26), 0.0055); night()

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
cam = camera((0.10, -1.0, 0.40), (-0.02, 12, 1.30), 18)  # 贴地、广角，招牌和倒影同框
cam.data.dof.use_dof = True; cam.data.dof.focus_distance = 9.0; cam.data.dof.aperture_fstop = 2.8
# 机位以每秒 2.4 m 前推，快门只开 0.22 帧：验证动态模糊可用且不糊
for f, dy in ((1, -0.1), (3, 0.1)):
    cam.location.y += dy; cam.keyframe_insert('location', index=1, frame=f); cam.location.y -= dy
S.render.fps = 24; S.frame_set(2); S.render.use_motion_blur = True; S.render.motion_blur_shutter = 0.22
render_setup(o.samples, o.res, o.threads, o.crop)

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
