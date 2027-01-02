#!/usr/bin/env python3
"""免登录替代模型的夜景验收，只看素材撑不撑得住，不是正片场景。

  python film60/env/stand_in_test.py --scene street --out DIR     九龙街头：双层巴士、的士、小巴、货车、旧住宅楼
  python film60/env/stand_in_test.py --scene central --out DIR    中环仰望：汇丰、渣打、中银
先跑 assets/fetch.py 和 assets/prep.py。每张 720p、32 采样，构建机上约 2 分钟。
"""
import argparse, resource, sys, time
from pathlib import Path
sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'scene'))  # 公用零件和车辆在 scene/ 里
from kit import *
from cars import bus, lorry, minibus, taxi, van

a = argparse.ArgumentParser(); a.add_argument('--scene', choices=('street', 'central'), required=True); a.add_argument('--out', required=True)
a.add_argument('--samples', type=int, default=32); a.add_argument('--res', default='1280x720'); a.add_argument('--threads', type=int, default=0); a.add_argument('--crop')
o = a.parse_args(sys.argv[sys.argv.index('--') + 1:] if '--' in sys.argv else sys.argv[1:]); T0 = time.time()
RED, GREEN, PINK, CYAN, AMBER = (1.0, 0.035, 0.03), (0.05, 1.0, 0.16), (1.0, 0.05, 0.36), (0.03, 0.62, 1.0), (1.0, 0.36, 0.05)
at = lambda x, y, rz=0: Matrix.Translation((x, y, 0)) @ Matrix.Rotation(math.radians(rz), 4, 'Z')


def floor(w, y0, y1, m):
    d = bpy.data.meshes.new('地面'); d.from_pydata([(-w, y0, 0), (w, y0, 0), (w, y1, 0), (-w, y1, 0)], [], [(0, 1, 2, 3)]); d.materials.append(m)
    return link(bpy.data.objects.new('地面', d))


def reskin(obs, table):
    """按材质名开头换材质；值是 None 的整件删掉。"""
    for x in list(obs):
        x.data = x.data.copy()
        for i, m in enumerate(x.data.materials):
            for k, v in table.items():
                if m and m.name.startswith(k):
                    x.data.materials[i] = v
        if not x.data.materials[0]:
            bpy.data.objects.remove(x)


def street():
    """巴士迎面，的士同向，小巴和货车跟在后面；两侧是照片贴图的旧住宅楼。"""
    floor(30, -20, 120, wet_ground('湿路', 'asphalt_02', 2.4, 0.52, pools=((-0.4, -0.6, 1.5, 2.2), (-2.6, 4, 1.4, 3), (0.3, 9, 1.2, 4))))
    bus(at(2.75, 8.6)); taxi(at(-2.3, 8.2, 180)); minibus(at(2.7, 21)); lorry(at(-2.4, 18.5, 180)); van(at(-2.4, 27, 180))
    for x, y, rz in ((-13.5, 6, 90), (-13.5, 21, 90), (-13.5, 36, -90), (13.8, 3, -90), (13.8, 18, -90), (13.8, 33, 90), (0, 66, 0)):
        place('tower_block', (x, y, 0), rz)
    board = solid('招牌底板', (0.02, 0.022, 0.025), 0.35, 0.6)
    reskin(place('neon_pawn', (4.4, 15, 6.6), 0, 2.6), {'Neon.Green': glow('绿管', GREEN, 26, 9), 'Neon.Yellow': glow('红管', RED, 30, 11), 'Black': board, 'Glass': None})
    reskin(place('neon_meido', (-4.6, 17, 9.5), 0, 1.5), {'Neon.Bulb': glow('字红', RED, 26, 10), 'Neon.Outline': glow('字粉', PINK, 7, 5), 'Neon.Box.Bulb': glow('框青', CYAN, 24, 9), 'Neon.Box.Outline': glow('框外', CYAN, 4, 3), 'Text.Material': board, 'Lamp': board, 'Neon.Board': board})
    for name, loc, look, size, c, w in (('绿', (4.4, 14.4, 8), (1, 0, 1), (3, 3.4), GREEN, 420), ('红', (-4.6, 16.4, 9.5), (-0.5, 0, 0.5), (2, 7), RED, 900), ('青', (-6, 3, 7), (2.5, 6, 1.5), (3, 5), CYAN, 900),
                                        ('粉', (7, -3, 6), (1, 6, 1.6), (3, 4), PINK, 620), ('街灯', (0, 44, 11), (0, 14, 0), (8, 5), AMBER, 2600), ('机后暖', (-2.5, -8, 5), (1.5, 5, 1.8), (4, 3), AMBER, 420)):
        area(name, loc, look, size, c, w)
    power(1.0); fog((-30, -14, -0.5), (30, 110, 60), 0.0045); night()
    camera((-0.75, -3.6, 0.95), (0.55, 9, 2.35), 22, 400)


def lit_glass(name, w, h, share, k, base=(0.006, 0.008, 0.012)):
    """幕墙：平时反射夜色，按房间随机亮灯；w、h 是一间房的宽和层高（米）。亮的房间靠近天花更亮。"""
    m = Mat(name); g = m.n('ShaderNodeNewGeometry'); p = m.n('ShaderNodeSeparateXYZ', Vector=g.outputs['Position']).outputs; n = m.n('ShaderNodeSeparateXYZ', Vector=g.outputs['Normal']).outputs
    side = m.math('GREATER_THAN', m.math('ABSOLUTE', n[0]), 0.7); u = m.mix(side, p[0], p[1], 'FLOAT')
    room, storey = m.math('FLOOR', m.math('DIVIDE', u, w)), m.math('DIVIDE', p[2], h)
    cell = m.n('ShaderNodeCombineXYZ', X=room, Y=m.math('FLOOR', storey), Z=m.math('MULTIPLY', side, 7.0)).outputs[0]
    a, b = (m.n('ShaderNodeTexWhiteNoise', Vector=m.n('ShaderNodeVectorMath', {'operation': 'ADD'}, **{'0': cell, '1': (q, q, q)}).outputs[0]).outputs['Value'] for q in (0.5, 31.5))
    whole = m.n('ShaderNodeTexWhiteNoise', {'noise_dimensions': '1D'}, W=m.math('ADD', m.math('FLOOR', storey), 0.5)).outputs['Value']  # 有些楼层整层加班
    on = m.math('MAXIMUM', m.math('LESS_THAN', a, share), m.math('MULTIPLY', m.math('LESS_THAN', whole, share * 0.7), m.math('LESS_THAN', b, 0.85)))
    shade = m.math('MULTIPLY', m.ramp(m.math('FRACT', storey), 0.15, 0.95, 0.30, 1.0), m.ramp(b, 0.0, 1.0, 0.35, 1.0))
    tone = m.mix(m.ramp(a, 0.0, share), (1.0, 0.72, 0.42, 1), (0.80, 0.92, 1.0, 1))
    m.set(m.out, 'Surface', m.n('ShaderNodeBsdfPrincipled', Base_Color=(*base, 1), Roughness=0.07, IOR=1.6, Emission_Color=tone, Emission_Strength=m.math('MULTIPLY', m.math('MULTIPLY', on, shade), k)).outputs[0])
    m.m.cycles.emission_sampling = 'NONE'
    return m.m


def central():
    """站在皇后像广场仰望：汇丰居中偏右，渣打在右，中银在左后方，相对位置按实际方位。"""
    if not (CACHE / 'models/central_towers/ready.glb').exists():
        sys.exit('先跑 film60/assets/prep.py，把汇丰等几栋扳直')
    floor(420, -200, 420, wet_ground('湿广场', 'asphalt_02', 2.4, 0.50, pools=((-6, -122, 9, 7), (14, -104, 14, 9), (-34, -100, 12, 10))))
    metal, dark = solid('铝板', (0.30, 0.31, 0.33), 0.34, 0.55), solid('暗金属', (0.05, 0.055, 0.06), 0.4, 0.6)
    for k, glass in (('hsbc', lit_glass('汇丰玻璃', 2.4, 3.9, 0.30, 1.1)), ('stanchart', lit_glass('渣打玻璃', 3.0, 3.7, 0.36, 1.2)), ('chater', lit_glass('遮打玻璃', 3.2, 4.2, 0.30, 1.3)), ('georges', lit_glass('圣佐治玻璃', 3.4, 3.8, 0.36, 1.4))):
        L = lib('central_towers'); d, m = next(L[n] for n in L if n.startswith(k))
        reskin(put([(d, m)], Matrix.Identity(4) if k in ('hsbc', 'stanchart') else at(10, 90)), {'墙身': metal, '玻璃': glass})
    reskin(stand('boc_tower_b', (-177, 111, 0)), {'blinn1SG': lit_glass('中银玻璃', 3.2, 3.9, 0.22, 1.3, (0.006, 0.012, 0.020)), 'mia_material': dark, 'blinn2SG': lamp_glass('中银灯带', (0.92, 0.96, 1.0), 4.0), 'phong1SG': metal, 'phongE1SG': metal})
    stand('office_lit_b', (-84, 60, 0)); stand('office_lit_a', (-30, 130, 0), 180)
    for m in bpy.data.materials:  # 室内照片当自发光，原强度在夜景里偏暗
        if m.name.startswith('walls_BLD_OFFICE'):
            next(n for n in m.node_tree.nodes if n.type == 'BSDF_PRINCIPLED').inputs['Emission Strength'].default_value = 3.5
    for x, y, rz in ((3, -106, 90), (22, -96, -90), (62, -50, -90)):
        taxi(at(x, y, rz))
    for x in (-54, -18, 18, 54):
        stand('hk_street_light_2', (x, -90, 0)); area('路灯', (x, -90, 9.6), (x, -90, 0), (5, 0.6), AMBER, 1500, 150, neon=False)
    # 立面灯：两列桅杆由下往上的冷白光，桁架层的红光
    for x in (24, 55):
        area('上射灯', (x, -47, 3), (x, -30, 120), (5, 5), (0.82, 0.92, 1.0), 62000, 70, neon=False)
    for z in (52, 88, 122, 152):
        area('桁架红', (39, -52, z - 9), (39, -30, z + 2), (44, 3), RED, 15000, 110, neon=False)
    area('渣打上射', (104, -62, 4), (104, -34, 110), (6, 6), (0.35, 0.72, 1.0), 42000, 70, neon=False); area('远处城市光', (-60, 330, 60), (-20, 0, 40), (260, 60), AMBER, 40000, neon=False)
    area('机后青', (-46, -152, 14), (-4, -100, 1), (14, 8), CYAN, 9000, neon=False); area('机后暖', (34, -150, 12), (14, -100, 1), (12, 6), AMBER, 8000, neon=False)
    fog((-420, -200, -1), (420, 420, 330), 0.0011); night()
    camera((-14, -135, 1.5), (-3, 0, 66), 15, 1500)


{'street': street, 'central': central}[o.scene]()
render_setup(o.samples, o.res, o.threads, o.crop); built = time.time() - T0
out = Path(o.out).resolve(); out.mkdir(parents=True, exist_ok=True); S.render.filepath = str(out / f'{o.scene}.png'); t = time.time(); bpy.ops.render.render(write_still=True)
print(json.dumps({'场景': o.scene, '分辨率': o.res, '采样': o.samples, '搭建秒': round(built, 1), '渲染秒': round(time.time() - t, 1), '峰值内存MB': round(resource.getrusage(resource.RUSAGE_SELF).ru_maxrss / 1024)}, ensure_ascii=False))
