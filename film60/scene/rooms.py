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
    if goods:  # 铺面：后墙和侧墙是一格格货架，颜色杂
        along = M('ADD', hu, hn); row = M('FLOOR', M('DIVIDE', hv, 0.36)); wide = m.n('ShaderNodeTexWhiteNoise', Vector=m.vec('ADD', m.n('ShaderNodeCombineXYZ', X=M('FLOOR', M('DIVIDE', along, 0.75)), Y=row).outputs[0], m.vec('SCALE', cell, Scale=2.3))).outputs['Value']; step = M('ADD', 0.07, M('MULTIPLY', wide, 0.17))
        q = m.split(m.n('ShaderNodeTexWhiteNoise', Vector=m.vec('ADD', m.n('ShaderNodeCombineXYZ', X=M('FLOOR', M('DIVIDE', along, step)), Y=row, Z=M('MULTIPLY', wide, 9.0)).outputs[0], m.vec('SCALE', cell, Scale=3.7))).outputs['Color']); hue = m.n('ShaderNodeHueSaturation', Hue=q[1], Saturation=0.85, Value=0.75, Color=(0.85, 0.10, 0.07, 1)).outputs[0]
        item = m.mix(M('GREATER_THAN', q[0], 0.80), m.mix(q[2], (0.17, 0.11, 0.065, 1), (0.62, 0.56, 0.45, 1)), hue); item = m.vec('SCALE', item, Scale=M('ADD', 0.25, M('MULTIPLY', q[1], 0.75))); board = M('GREATER_THAN', M('FRACT', M('DIVIDE', hv, 0.36)), 0.14); gap = M('GREATER_THAN', M('FRACT', M('DIVIDE', along, step)), 0.10); full = M('LESS_THAN', M('FRACT', M('DIVIDE', hv, 0.36)), M('ADD', 0.55, M('MULTIPLY', q[2], 0.40)))
        rack = M('MULTIPLY', M('SUBTRACT', 1.0, flat), M('LESS_THAN', hv, 2.35)); shelf = m.mix(rack, (1, 1, 1, 1), m.vec('SCALE', item, Scale=M('ADD', 0.12, M('MULTIPLY', M('MULTIPLY', board, gap), M('MULTIPLY', full, 1.0))))); glow_ = m.vec('MULTIPLY', glow_, shelf)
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
