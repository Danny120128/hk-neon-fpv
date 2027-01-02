"""雨：一小块循环的雨丝，跟着镜头按格平移，所以雨在世界里是固定下落的，镜头飞过去才有穿行感。"""
import random
import numpy as np
from kit import *
from neon import mesh

BOX, FALL, SLANT = (6.0, 6.0, 9.0), 7.5, 0.055  # 循环块尺寸（米）、落速（米/秒）、被风吹斜的程度


def drop_mat():
    m = Mat('雨水'); lit = m.n('ShaderNodeMixShader', **{'0': 0.3, '1': m.n('ShaderNodeBsdfTranslucent', Color=(0.95, 0.97, 1, 1)).outputs[0], '2': m.n('ShaderNodeBsdfGlossy', Roughness=0.18).outputs[0]})
    near = m.ramp(m.n('ShaderNodeLightPath').outputs['Ray Length'], 0.45, 1.5, 0.0, 0.34)  # 贴着镜头的雨滴会变成粗棍子，淡掉
    t = m.n('ShaderNodeAttribute', {'attribute_name': '沿长'}).outputs['Fac']; near = m.math('MULTIPLY', near, m.math('MULTIPLY', m.ramp(t, 0.0, 0.22), m.ramp(t, 1.0, 0.72)))  # 两头渐隐，4K 下才不像剪断的线
    m.set(m.out, 'Surface', m.n('ShaderNodeMixShader', **{'0': near, '1': m.n('ShaderNodeBsdfTransparent').outputs[0], '2': lit.outputs[0]}).outputs[0])
    return m.m


def streaks(count, rnd):
    """循环块里的雨丝：细长三棱柱，长度就是快门时间内走过的距离。"""
    V, F = [], []
    for _ in range(count):
        x, y, z, L, r = rnd.uniform(0, BOX[0]), rnd.uniform(0, BOX[1]), rnd.uniform(0, BOX[2]), rnd.uniform(0.16, 0.38) * 1.15, rnd.uniform(0.0005, 0.0010); k = len(V)
        for h in (0, 1):
            V += [(x + r * math.cos(2.094 * j) + SLANT * h * L, y + r * math.sin(2.094 * j), z + L * h) for j in range(3)]
        F += [(k, k + 1, k + 4, k + 3), (k + 1, k + 2, k + 5, k + 4), (k + 2, k, k + 3, k + 5)]
    d = mesh('雨丝', V, F, [drop_mat()]); d.attributes.new('沿长', 'FLOAT', 'POINT').data.foreach_set('value', [0.0, 0, 0, 1, 1, 1] * count)
    return d


def rain(path, first, last, density=9.0, reach=1):
    """path 是每帧镜头位置 {帧: (x, y, z)}；first–last 之间下雨。"""
    rnd = random.Random(7); d = streaks(round(density * BOX[0] * BOX[1] * BOX[2]), rnd); root = link(bpy.data.objects.new('雨·跟随', None)); fs = list(range(first, last + 1)); P = np.array([path[f] for f in fs], float)
    for k in range(2):
        v = BOX[k] * np.floor(P[:, k] / BOX[k]); keys(root, 'location', fs, v, k, 'CONSTANT')
    drop = np.array(fs) * FALL / 24.0; keys(root, 'location', fs, BOX[2] * np.floor(P[:, 2] / BOX[2]) - np.mod(drop, BOX[2]), 2, 'CONSTANT')
    # 往下落的同时被风带偏，横向也循环
    for i in range(-reach, reach + 1):
        for j in range(-reach, reach + 1):
            for k in range(-1, 3):
                x = link(bpy.data.objects.new('雨', d)); x.parent = root; x.location = (i * BOX[0], j * BOX[1], k * BOX[2]); x.visible_shadow = x.visible_diffuse = x.visible_volume_scatter = x.visible_glossy = False
    for x in root.children:
        keys(x, 'hide_render', (first - 1, first, last, last + 1), (1, 0, 0, 1), 0, 'CONSTANT')
    return root
