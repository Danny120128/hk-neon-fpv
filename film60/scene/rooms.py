"""亮着灯的窗：视差室内。每个窗格后面是一间看得进去的盒子房间，天花灯、墙、地随视角移动，不是贴图。"""
from kit import *


def interior(m, w, h, depth, office=False, seed=None, goods=False):
    """返回 (房间颜色×亮度, 每间房的三个随机数, 窗格内坐标 0–1)。w、h、depth 是一间房的宽、层高、进深（米）。"""
    g = m.n('ShaderNodeNewGeometry'); p, n = g.outputs['Position'], g.outputs['True Normal']; d = m.vec('SCALE', g.outputs['Incoming'], Scale=-1.0); t = m.vec('NORMALIZE', m.vec('CROSS_PRODUCT', (0, 0, 1), n)); M = m.math
    base = m.n('ShaderNodeAttribute', {'attribute_name': 'base'}).outputs['Fac']  # 楼的底标高，层线从这里起算；没有这个属性时为 0
    u, v = m.vec('DOT_PRODUCT', p, t), M('SUBTRACT', m.split(p)[2], base); du, dv, dn = m.vec('DOT_PRODUCT', d, t), m.split(d)[2], M('MAXIMUM', M('MULTIPLY', m.vec('DOT_PRODUCT', d, n), -1.0), 0.02)
    cu, cv = M('FLOOR', M('DIVIDE', u, w)), M('FLOOR', M('DIVIDE', v, h)); fu, fv = M('SUBTRACT', u, M('MULTIPLY', cu, w)), M('SUBTRACT', v, M('MULTIPLY', cv, h))
    wall = lambda f, q, s: M('DIVIDE', m.mix(M('GREATER_THAN', q, 0.0), f, M('SUBTRACT', s, f), 'FLOAT'), M('MAXIMUM', M('ABSOLUTE', q), 0.001))
    tu, tv, tn = wall(fu, du, w), wall(fv, dv, h), M('DIVIDE', depth, dn); s = M('MINIMUM', M('MINIMUM', tu, tv), tn)
    hu, hv, hn = M('ADD', fu, M('MULTIPLY', du, s)), M('ADD', fv, M('MULTIPLY', dv, s)), M('MULTIPLY', dn, s)
    flat = M('LESS_THAN', tv, M('MINIMUM', tu, tn)); ceil = M('MULTIPLY', flat, M('GREATER_THAN', dv, 0.0)); floor = M('MULTIPLY', flat, M('LESS_THAN', dv, 0.0)); back = M('MULTIPLY', M('SUBTRACT', 1.0, flat), M('LESS_THAN', tn, tu))
    cell = m.n('ShaderNodeCombineXYZ', X=cu, Y=cv, Z=M('FLOOR', M('ADD', M('MULTIPLY', m.split(n)[0], 3.0), 0.5))).outputs[0]; cell = m.vec('ADD', cell, m.n('ShaderNodeCombineXYZ', X=seed, Y=seed, Z=seed).outputs[0]) if seed is not None else cell
    r = m.split(m.n('ShaderNodeTexWhiteNoise', Vector=cell).outputs['Color']); storey = m.n('ShaderNodeTexWhiteNoise', {'noise_dimensions': '2D'}, Vector=m.n('ShaderNodeCombineXYZ', X=cv, Y=seed if seed is not None else 0.0).outputs[0]).outputs['Value']
    # 灯：办公室是一排排格栅灯盘，住家是一支光管
    if office:
        gx, gy = M('ABSOLUTE', M('SUBTRACT', M('FRACT', M('DIVIDE', hu, 1.5)), 0.5)), M('ABSOLUTE', M('SUBTRACT', M('FRACT', M('DIVIDE', hn, 2.4)), 0.5)); lamp = M('MULTIPLY', M('LESS_THAN', gx, 0.36), M('LESS_THAN', gy, 0.13))
        fall = M('DIVIDE', 1.0, M('ADD', 1.0, M('MULTIPLY', M('SUBTRACT', h, hv), 0.32)))
    else:
        lamp = M('MULTIPLY', M('LESS_THAN', M('ABSOLUTE', M('SUBTRACT', hu, w * 0.5)), 0.6), M('LESS_THAN', M('ABSOLUTE', M('SUBTRACT', hn, depth * 0.45)), 0.05))
        e = m.n('ShaderNodeCombineXYZ', X=M('SUBTRACT', hu, w * 0.5), Y=M('SUBTRACT', hv, h - 0.2), Z=M('SUBTRACT', hn, depth * 0.45)).outputs[0]; fall = M('DIVIDE', 1.6, M('ADD', 1.0, M('MULTIPLY', m.vec('DOT_PRODUCT', e, e), 0.42)))
    # 后墙的柜子、门、海报；侧墙浅，地面暗
    stuff = m.n('ShaderNodeTexWhiteNoise', Vector=m.vec('ADD', m.n('ShaderNodeCombineXYZ', X=M('FLOOR', M('DIVIDE', hu, 0.62)), Y=M('FLOOR', M('DIVIDE', hv, 0.85))).outputs[0], m.vec('SCALE', cell, Scale=7.31))).outputs['Value']
    shade = M('ADD', M('ADD', M('MULTIPLY', back, m.ramp(stuff, 0.1, 0.9, 0.28, 0.85)), M('MULTIPLY', ceil, 0.85)), M('ADD', M('MULTIPLY', floor, 0.20), M('MULTIPLY', M('SUBTRACT', 1.0, M('ADD', flat, back)), 0.6)))
    warm = m.mix(r[1], (1.0, 0.62, 0.30, 1), (0.78, 0.93, 1.0, 1)); warm = m.mix(m.ramp(r[1], 0.42, 0.58), (1.0, 0.70, 0.40, 1), (0.84, 0.95, 1.0, 1)) if office else warm
    glow_ = m.vec('SCALE', warm, Scale=M('ADD', M('MULTIPLY', shade, fall), M('MULTIPLY', M('MULTIPLY', lamp, ceil), 5.0)))
    if goods:  # 铺面：三分之二是货架，每间的层高、货品宽窄、主色都不同；其余是瓷砖墙的食肆
        s0, s1, s2 = m.split(m.n('ShaderNodeTexWhiteNoise', Vector=m.vec('ADD', m.vec('SCALE', cell, Scale=5.17), (3.1, 7.7, 1.3))).outputs['Color']); along = M('ADD', hu, hn); hr = M('ADD', 0.27, M('MULTIPLY', s0, 0.20)); lv = M('DIVIDE', hv, hr); row, fr = M('FLOOR', lv), M('FRACT', lv)
        noise = lambda x, y, z, k: m.n('ShaderNodeTexWhiteNoise', Vector=m.vec('ADD', m.n('ShaderNodeCombineXYZ', X=x, Y=y, Z=z).outputs[0], m.vec('SCALE', cell, Scale=k))); wide = noise(M('FLOOR', M('DIVIDE', along, 0.9)), row, 0.0, 2.3).outputs['Value']; step = M('ADD', M('ADD', 0.08, M('MULTIPLY', s1, 0.16)), M('MULTIPLY', wide, 0.12)); at_ = M('DIVIDE', along, step)
        q = m.split(noise(M('FLOOR', at_), row, M('MULTIPLY', wide, 9.0), 3.7).outputs['Color']); hue = m.n('ShaderNodeHueSaturation', Hue=M('ADD', s2, M('MULTIPLY', M('SUBTRACT', q[1], 0.5), 0.30)), Saturation=0.80, Value=0.70, Color=(0.85, 0.12, 0.08, 1)).outputs[0]
        item = m.mix(M('LESS_THAN', q[0], M('ADD', 0.12, M('MULTIPLY', s1, 0.38))), m.mix(q[2], (0.22, 0.14, 0.085, 1), (0.66, 0.60, 0.49, 1)), hue); item = m.vec('SCALE', item, Scale=M('ADD', 0.35, M('MULTIPLY', q[1], 0.65))); tall = M('ADD', 0.62, M('MULTIPLY', q[2], 0.30))
        seen = M('MULTIPLY', M('MULTIPLY', M('GREATER_THAN', fr, 0.09), M('LESS_THAN', fr, tall)), M('GREATER_THAN', M('FRACT', at_), 0.06)); rack = m.vec('ADD', m.vec('SCALE', item, Scale=seen), m.vec('SCALE', (0.10, 0.095, 0.085, 1), Scale=M('SUBTRACT', 1.0, seen)))
        head = m.n('ShaderNodeHueSaturation', Hue=s2, Saturation=0.85, Value=0.62, Color=(0.85, 0.10, 0.07, 1)).outputs[0]; rack = m.mix(M('GREATER_THAN', hv, 2.22), rack, m.mix(M('GREATER_THAN', hv, 2.58), head, (0.55, 0.54, 0.50, 1)))
        grout = M('MULTIPLY', M('GREATER_THAN', M('FRACT', M('DIVIDE', along, 0.15)), 0.07), M('GREATER_THAN', M('FRACT', M('DIVIDE', hv, 0.15)), 0.07)); tile = m.mix(grout, (0.25, 0.27, 0.25, 1), m.mix(M('LESS_THAN', hv, 1.2), (0.74, 0.76, 0.70, 1), (0.16, 0.38, 0.30, 1)))
        frame = M('MULTIPLY', M('MULTIPLY', M('GREATER_THAN', hv, 1.42), M('LESS_THAN', hv, 2.12)), M('LESS_THAN', M('FRACT', M('DIVIDE', along, 1.15)), 0.44)); pic = m.n('ShaderNodeHueSaturation', Hue=noise(M('FLOOR', M('DIVIDE', along, 1.15)), 0.0, 4.0, 1.9).outputs['Value'], Saturation=0.7, Value=0.5, Color=(0.85, 0.16, 0.08, 1)).outputs[0]
        wall_ = m.mix(M('LESS_THAN', s0, 0.68), m.mix(frame, tile, pic), rack); glow_ = m.vec('MULTIPLY', glow_, m.mix(M('SUBTRACT', 1.0, flat), (1, 1, 1, 1), wall_))
    # 部分拉了窗帘：整片柔光，带竖褶
    fold = M('ADD', 0.75, M('MULTIPLY', M('SINE', M('MULTIPLY', u, 46.0)), 0.18)); drape = m.vec('SCALE', warm, Scale=M('MULTIPLY', fold, 0.42)); shut = M('MULTIPLY', M('LESS_THAN', r[2], 0.10 if office else 0.38), M('GREATER_THAN', fv, 0.0))
    return glow_ if goods else m.mix(shut, glow_, drape), (r[0], r[1], r[2], storey), (M('DIVIDE', fu, w), M('DIVIDE', fv, h))


def pane(name, k=2.2, w=3.0, h=3.0, depth=3.6, goods=False, street=False):
    """窄巷、街道的单扇窗：一扇窗一个物体，亮不亮由物体颜色的 alpha 决定。"""
    m = Mat(name); o = m.n('ShaderNodeObjectInfo'); c, _, _ = interior(m, w, h, depth, goods=goods, seed=m.math('FLOOR', m.math('MULTIPLY', o.outputs['Random'], 97.0)))
    drop = m.n('ShaderNodeBump', Strength=0.25, Distance=0.002, Height=m.n('ShaderNodeTexNoise', Vector=m.pos(), Scale=60.0, Detail=2.0).outputs[0]).outputs[0]
    lp = m.n('ShaderNodeLightPath'); cam = m.math('SUBTRACT', 1.0, m.math('MAXIMUM', lp.outputs['Is Diffuse Ray'], lp.outputs['Is Volume Scatter Ray']))
    m.set(m.out, 'Surface', m.n('ShaderNodeBsdfPrincipled', Base_Color=(0.008, 0.009, 0.011, 1), Roughness=0.06, IOR=1.5, Normal=drop, Emission_Color=c, Emission_Strength=m.math('MULTIPLY', m.math('MULTIPLY', o.outputs['Alpha'], cam), mains(m, k) if street else k)).outputs[0])
    m.m.cycles.emission_sampling = 'NONE'
    return m.m
