"""第四、五幕的城市：真实位置、真实轮廓的中环与维港两岸，配夜间立面。

楼群来自城市图和政府图幅的几何；窗、层灯、塔冠灯由材质按每栋楼的随机数生成，不用白天的照片贴图。
近景的汇丰、渣打、中银、国金、长江集团中心用视差室内，远处的楼用便宜的窗格。
"""
import numpy as np
from camera import track
from kit import *
from neon import beams, mesh, rust
from rooms import interior
from signs import *
from world import *
from mathutils.bvhtree import BVHTree  # 要等 kit 先载入 bpy

COOL, WARM = (0.80, 0.92, 1.0, 1), (1.0, 0.70, 0.38, 1)


def lit_only(m):
    """自发光不参与漫反射和雾的照明（交给面光），画面干净。"""
    lp = m.n('ShaderNodeLightPath'); return m.math('SUBTRACT', 1.0, m.math('MAXIMUM', lp.outputs['Is Diffuse Ray'], lp.outputs['Is Volume Scatter Ray']))


def rand(m, *v):
    """若干个 0–1 随机数，由传进来的坐标决定。"""
    return m.split(m.n('ShaderNodeTexWhiteNoise', Vector=m.n('ShaderNodeCombineXYZ', **{k: q for k, q in zip('XYZ', v)}).outputs[0]).outputs['Color'])


def skyline(name, k=2.9):
    """远处楼群：每栋的层高、开间、亮灯比例、色温、塔冠灯都不同。属性 base/top/rnd/kind 按栋写在面上。"""
    m = Mat(name); M = m.math; at = lambda n: m.n('ShaderNodeAttribute', {'attribute_name': n}).outputs['Fac']; base, top, rnd, kind = at('base'), at('top'), at('rnd'), at('kind')
    g = m.n('ShaderNodeNewGeometry'); p, n = g.outputs['Position'], g.outputs['True Normal']; t = m.vec('NORMALIZE', m.vec('CROSS_PRODUCT', (0, 0, 1), n)); nz = M('ABSOLUTE', m.split(n)[2]); wall = M('LESS_THAN', nz, 0.6)
    a, b = rand(m, M('MULTIPLY', rnd, 913.0), 1.5, 0.5), rand(m, M('MULTIPLY', rnd, 517.0), 7.5, 0.5)
    h, w = m.mix(kind, 2.95, M('ADD', 3.6, M('MULTIPLY', a[0], 0.7)), 'FLOAT'), m.mix(kind, M('ADD', 1.7, a[1]), M('ADD', 1.4, M('MULTIPLY', a[1], 1.8)), 'FLOAT')
    u, v = M('ADD', m.vec('DOT_PRODUCT', p, t), M('MULTIPLY', rnd, 60.0)), M('SUBTRACT', m.split(p)[2], base); cu, cv = M('FLOOR', M('DIVIDE', u, w)), M('FLOOR', M('DIVIDE', v, h)); fu, fv = M('FRACT', M('DIVIDE', u, w)), M('FRACT', M('DIVIDE', v, h))
    band = m.mix(M('GREATER_THAN', a[2], 0.6), 0.09, 0.02, 'FLOAT')  # 有的楼是横向长条窗
    glass = M('MULTIPLY', M('MULTIPLY', M('GREATER_THAN', fu, band), M('LESS_THAN', fu, M('SUBTRACT', 1.0, band))), M('MULTIPLY', M('GREATER_THAN', fv, 0.24), M('LESS_THAN', fv, 0.84)))
    side = M('FLOOR', M('ADD', M('MULTIPLY', m.split(n)[0], 2.6), 0.5)); room = M('FLOOR', M('DIVIDE', cu, m.mix(kind, 2.0, 4.0, 'FLOAT'))); r = rand(m, room, cv, M('ADD', M('MULTIPLY', rnd, 331.0), side)); fl = rand(m, cv, M('MULTIPLY', rnd, 77.0), 3.0)[0]
    share = m.mix(kind, M('ADD', 0.16, M('MULTIPLY', b[0], 0.26)), M('ADD', 0.10, M('MULTIPLY', b[0], 0.52)), 'FLOAT'); share = M('MULTIPLY', share, m.mix(kind, 1.0, m.ramp(fl, 0.25, 0.85, 0.15, 1.9), 'FLOAT')); on = M('LESS_THAN', r[0], share)
    level = M('MULTIPLY', M('ADD', 0.10, M('MULTIPLY', M('POWER', r[1], 3.2), 2.1)), m.mix(kind, 0.8, m.ramp(fv, 0.2, 0.9, 0.45, 1.25), 'FLOAT'))
    tone = m.mix(m.mix(kind, M('GREATER_THAN', r[2], 0.55), m.ramp(M('ADD', M('MULTIPLY', b[1], 0.8), M('MULTIPLY', r[2], 0.2)), 0.2, 0.8), 'FLOAT'), WARM, COOL)
    win = m.vec('SCALE', tone, Scale=M('MULTIPLY', M('MULTIPLY', on, level), M('MULTIPLY', glass, k)))
    # 塔冠灯：高楼里三分之一有，颜色按栋随机；裙楼铺面更亮；街灯把低处墙面染暖
    H = M('SUBTRACT', top, base); hue = m.n('ShaderNodeHueSaturation', Hue=b[2], Saturation=1.0, Value=1.0, Color=(1.0, 0.08, 0.05, 1)).outputs[0]; hue = m.mix(M('LESS_THAN', b[1], 0.55), hue, COOL)
    crown = M('MULTIPLY', M('MULTIPLY', M('COMPARE', v, H, M('ADD', 2.0, M('MULTIPLY', a[0], 5.0))), M('GREATER_THAN', H, 70.0)), M('MULTIPLY', M('GREATER_THAN', a[1], 0.62), wall)); win = m.vec('ADD', win, m.vec('SCALE', hue, Scale=M('MULTIPLY', M('MULTIPLY', crown, M('ADD', 0.3, M('GREATER_THAN', M('FRACT', M('DIVIDE', u, 1.5)), 0.38))), 1.0)))
    # 灯饰外墙：海旁一部分写字楼整面竖向灯带，颜色沿高度渐变、随时间缓慢流动
    t0 = m.n('ShaderNodeValue', {'label': '时间', 'name': '时间'}).outputs[0]; CLOCKS.append(m.m); led = M('MULTIPLY', M('MULTIPLY', M('GREATER_THAN', at('led'), 0.5), wall), M('LESS_THAN', M('FRACT', M('DIVIDE', u, M('ADD', 3.6, M('MULTIPLY', a[1], 4.0)))), 0.13)); up = M('DIVIDE', v, M('MAXIMUM', H, 1.0)); pick = M('FLOOR', M('MULTIPLY', b[2], 5.0)); is_ = lambda i: M('COMPARE', pick, float(i), 0.1)
    two = lambda lo, hi: m.mix(up, (*lo, 1), (*hi, 1)); c = two((0.02, 0.16, 1.0), (0.10, 0.85, 1.0))  # 同色系渐变：蓝→青、玫红→紫、琥珀→金、暖白、青→蓝
    for i, q in enumerate((((1.0, 0.05, 0.22), (0.62, 0.10, 1.0)), ((1.0, 0.20, 0.03), (1.0, 0.62, 0.16)), ((1.0, 0.78, 0.50), (1.0, 0.92, 0.78)), ((0.04, 0.80, 0.72), (0.06, 0.22, 1.0))), 1):
        c = m.mix(is_(i), c, two(*q))
    pulse = M('ADD', 0.62, M('MULTIPLY', M('SINE', M('ADD', M('ADD', M('DIVIDE', v, 22.0), M('MULTIPLY', t0, -1.6)), M('MULTIPLY', b[0], 6.0))), 0.38)); win = m.vec('ADD', win, m.vec('SCALE', c, Scale=M('MULTIPLY', led, M('MULTIPLY', pulse, 3.0))))
    # 泛光照明：三分之一的楼从裙楼往上打一层柔光，其余只有城市漫光，楼体不再是一片死黑
    wash = M('MULTIPLY', M('MULTIPLY', M('GREATER_THAN', a[0], 0.62), wall), M('MULTIPLY', M('EXPONENT', M('MULTIPLY', v, -0.018)), M('ADD', 0.05, M('MULTIPLY', b[1], 0.11)))); win = m.vec('ADD', win, m.vec('SCALE', m.mix(M('GREATER_THAN', b[2], 0.45), (1.0, 0.70, 0.40, 1), (0.62, 0.82, 1.0, 1)), Scale=wash))
    street = M('MULTIPLY', M('EXPONENT', M('MULTIPLY', M('MAXIMUM', v, 0.0), -0.05)), M('ADD', 0.012, M('MULTIPLY', M('MULTIPLY', r[1], M('LESS_THAN', v, 9.0)), 0.30))); win = m.vec('ADD', win, m.vec('SCALE', (1.0, 0.62, 0.30, 1), Scale=street))
    haze = m.vec('SCALE', (0.34, 0.43, 0.60, 1), Scale=M('MULTIPLY', M('ADD', 0.003, M('MULTIPLY', a[1], 0.007)), M('ADD', 0.45, M('EXPONENT', M('MULTIPLY', M('MAXIMUM', v, 0.0), -0.012)))))  # 城市漫光：没开灯的墙面也能看出轮廓，下亮上暗
    e = m.vec('ADD', m.vec('SCALE', win, Scale=wall), haze); tint = m.mix(a[2], (0.035, 0.037, 0.042, 1), (0.075, 0.068, 0.058, 1))
    m.set(m.out, 'Surface', m.n('ShaderNodeBsdfPrincipled', Base_Color=m.mix(M('MULTIPLY', glass, wall), tint, (0.010, 0.013, 0.018, 1)), Roughness=m.mix(M('MULTIPLY', glass, wall), 0.55, 0.10, 'FLOAT'), Emission_Color=e, Emission_Strength=lit_only(m)).outputs[0])
    m.m.cycles.emission_sampling = 'NONE'
    return m.m


def curtain(name, w, h, share, k, frame=(0.20, 0.21, 0.23), glass=(0.006, 0.009, 0.014), fin=0.07, sill=0.22, span=2, tone=None, crown=None, dots=None, port=None, metal=0.7, wash=0.0, hue=(0.86, 0.94, 1.0)):
    """近景玻璃幕墙：视差办公室 + 竖梃 + 层间板。span 是一间房占几格窗；crown=(起始标高, 强度, 过渡高度) 塔冠泛光，颜色是 hue；dots=(横距, 竖距, 强度, 半径, 楼的中轴) 点阵灯；port 是圆窗半径；wash 是墙面自下而上的泛光。"""
    m = Mat(name); M = m.math; room, r, _ = interior(m, w * span, h, 6.0, office=True); g = m.n('ShaderNodeNewGeometry'); p, n = g.outputs['Position'], g.outputs['True Normal']; t = m.vec('NORMALIZE', m.vec('CROSS_PRODUCT', (0, 0, 1), n))
    base = m.n('ShaderNodeAttribute', {'attribute_name': 'base'}).outputs['Fac']; z = m.split(p)[2]; u, v = m.vec('DOT_PRODUCT', p, t), M('SUBTRACT', z, base); fu, fv = M('FRACT', M('DIVIDE', u, w)), M('FRACT', M('DIVIDE', v, h)); wall = M('LESS_THAN', M('ABSOLUTE', m.split(n)[2]), 0.75)
    pane = M('MULTIPLY', M('LESS_THAN', M('SQRT', M('ADD', M('POWER', M('MULTIPLY', M('SUBTRACT', fu, 0.5), w), 2.0), M('POWER', M('MULTIPLY', M('SUBTRACT', fv, 0.5), h), 2.0))), port), wall) if port else M('MULTIPLY', M('MULTIPLY', M('GREATER_THAN', fu, fin), M('LESS_THAN', fu, 1 - fin)), M('MULTIPLY', M('GREATER_THAN', fv, sill), wall)); on = M('LESS_THAN', r[0], M('MULTIPLY', share, m.ramp(r[3], 0.2, 0.85, 0.2, 1.8))); level = M('ADD', 0.35, M('MULTIPLY', M('MULTIPLY', r[1], r[1]), 1.3))
    room = m.vec('MULTIPLY', room, (*tone, 1)) if tone else room; e = m.vec('SCALE', room, Scale=M('MULTIPLY', M('MULTIPLY', pane, on), M('MULTIPLY', level, k)))
    if wash:
        e = m.vec('ADD', e, m.vec('SCALE', (1.0, 0.84, 0.66, 1), Scale=M('MULTIPLY', M('MULTIPLY', M('SUBTRACT', 1.0, pane), wall), M('MULTIPLY', M('ADD', 0.10, M('EXPONENT', M('MULTIPLY', v, -0.022))), wash))))
    if crown:
        up = m.ramp(z, crown[0], crown[0] + crown[2]); e = m.vec('ADD', e, m.vec('SCALE', (*hue, 1), Scale=M('MULTIPLY', up, M('MULTIPLY', crown[1], M('ADD', 0.25, M('MULTIPLY', M('SUBTRACT', 1.0, pane), 0.9))))))
    if dots:
        q = lambda x, s: M('ABSOLUTE', M('MULTIPLY', M('SUBTRACT', M('FRACT', M('DIVIDE', x, s)), 0.5), s)); d = M('SQRT', M('ADD', M('POWER', q(M('SUBTRACT', u, m.vec('DOT_PRODUCT', (*dots[4], 0), t)), dots[0]), 2.0), M('POWER', q(v, dots[1]), 2.0))); e = m.vec('ADD', e, m.vec('SCALE', (0.90, 0.96, 1.0, 1), Scale=M('MULTIPLY', M('MULTIPLY', m.ramp(d, dots[3], dots[3] * 0.4), wall), M('MULTIPLY', M('MULTIPLY', m.ramp(M('ABSOLUTE', m.vec('DOT_PRODUCT', g.outputs['Incoming'], n)), 0.06, 0.55), m.ramp(m.n('ShaderNodeCameraData').outputs['View Distance'], 220.0, 800.0, 1.0, 0.1)), dots[2]))))  # 光纤头朝外出光，斜看就暗；离远了光点比像素还小，留着只会把整面墙糊成灰
    e = m.vec('ADD', e, m.vec('SCALE', (0.30, 0.42, 0.62, 1), Scale=0.0022)); wave = m.n('ShaderNodeBump', Strength=0.05, Distance=0.3, Height=m.n('ShaderNodeTexNoise', Vector=p, Scale=0.35, Detail=1.0).outputs[0]).outputs[0]
    m.set(m.out, 'Surface', m.n('ShaderNodeBsdfPrincipled', Base_Color=m.mix(pane, (*frame, 1), (*glass, 1)), Metallic=m.mix(pane, metal, 0.0, 'FLOAT'), Roughness=m.mix(pane, 0.34 if metal > 0.3 else 0.6, 0.035, 'FLOAT'), IOR=1.65, Normal=wave, Emission_Color=e, Emission_Strength=lit_only(m)).outputs[0])
    m.m.cycles.emission_sampling = 'NONE'
    return m.m


def lantern(name):
    """会展：北端拱形大厅是整面玻璃，三层回廊的暖光透出来，像一盏灯笼；裙楼是一层层横窗；展翼屋面只在檐口被往上打的光勾出来，檐底映着暖光。"""
    m = Mat(name); M = m.math; g = m.n('ShaderNodeNewGeometry'); p, n = g.outputs['Position'], g.outputs['True Normal']; x, y, z = m.split(p)[:3]; ny, nz = m.split(n)[1:3]; u = m.vec('DOT_PRODUCT', p, m.vec('NORMALIZE', m.vec('CROSS_PRODUCT', (0, 0, 1), n))); wall = M('LESS_THAN', M('ABSOLUTE', nz), 0.5)
    lat = M('DIVIDE', M('ADD', x, 1346.0), 50.0); arch = M('ADD', 20.0, M('MULTIPLY', M('SQRT', M('MAXIMUM', M('SUBTRACT', 1.0, M('MULTIPLY', lat, lat)), 0.0)), 46.0)); hall = M('MULTIPLY', M('MULTIPLY', M('LESS_THAN', z, arch), M('GREATER_THAN', z, 5.0)), M('MULTIPLY', M('LESS_THAN', y, -352.0), M('LESS_THAN', ny, -0.25))); hall = M('MULTIPLY', hall, M('LESS_THAN', M('ABSOLUTE', lat), 1.0))
    r = rand(m, M('FLOOR', M('DIVIDE', u, 7.2)), M('FLOOR', M('DIVIDE', z, 9.4)), 2.5); deck = 0.16
    for a in (14.0, 24.0, 33.5, 43.0):
        d = M('DIVIDE', M('SUBTRACT', z, a), 2.6); deck = M('ADD', deck, M('MULTIPLY', M('EXPONENT', M('MULTIPLY', M('MULTIPLY', d, d), -1.0)), M('ADD', 0.35, M('MULTIPLY', r[0], 0.75))))
    grid = M('MULTIPLY', M('GREATER_THAN', M('FRACT', M('DIVIDE', u, 2.4)), 0.10), M('GREATER_THAN', M('FRACT', M('DIVIDE', z, 3.1)), 0.07)); e = m.vec('SCALE', m.mix(r[1], (1.0, 0.60, 0.27, 1), (1.0, 0.76, 0.48, 1)), Scale=M('MULTIPLY', M('MULTIPLY', M('MULTIPLY', hall, wall), grid), M('MULTIPLY', deck, 1.7)))
    q = rand(m, M('FLOOR', M('DIVIDE', u, 5.4)), M('FLOOR', M('DIVIDE', z, 4.7)), 6.5); ribbon = M('MULTIPLY', M('MULTIPLY', M('GREATER_THAN', M('FRACT', M('DIVIDE', z, 4.7)), 0.62), M('GREATER_THAN', M('FRACT', M('DIVIDE', u, 1.8)), 0.12)), M('MULTIPLY', M('LESS_THAN', q[0], 0.58), M('ADD', 0.12, M('MULTIPLY', q[1], 0.75))))
    e = m.vec('ADD', e, m.vec('SCALE', m.mix(q[2], WARM, COOL), Scale=M('MULTIPLY', M('MULTIPLY', M('SUBTRACT', 1.0, hall), wall), ribbon))); e = m.vec('ADD', e, m.vec('SCALE', (1.0, 0.80, 0.56, 1), Scale=M('MULTIPLY', M('MULTIPLY', M('SUBTRACT', 1.0, hall), wall), M('MULTIPLY', 0.10, M('EXPONENT', M('MULTIPLY', z, -0.05))))))
    e = m.vec('ADD', e, m.vec('SCALE', (0.74, 0.88, 1.0, 1), Scale=M('MULTIPLY', M('GREATER_THAN', nz, 0.5), m.ramp(nz, 0.99, 0.70, 0.022, 0.26)))); e = m.vec('ADD', e, m.vec('SCALE', (1.0, 0.72, 0.42, 1), Scale=M('MULTIPLY', M('LESS_THAN', nz, -0.5), 0.26)))
    m.set(m.out, 'Surface', m.n('ShaderNodeBsdfPrincipled', Base_Color=m.mix(M('MULTIPLY', hall, grid), (0.30, 0.31, 0.33, 1), (0.010, 0.013, 0.018, 1)), Metallic=0.4, Roughness=m.mix(M('MULTIPLY', hall, grid), 0.38, 0.08, 'FLOAT'), Emission_Color=e, Emission_Strength=lit_only(m)).outputs[0]); m.m.cycles.emission_sampling = 'NONE'
    return m.m


def stone(name, c):
    """花岗石外墙：只靠泛光灯照亮，自己不发光。"""
    m = Mat(name); p = m.pos(); a = m.n('ShaderNodeTexNoise', Vector=p, Scale=0.9, Detail=6.0).outputs[0]; b = m.n('ShaderNodeTexNoise', Vector=m.vec('MULTIPLY', p, (3.0, 3.0, 0.35)), Scale=0.6, Detail=4.0).outputs[0]; k = m.math('MULTIPLY', m.ramp(a, 0.3, 0.7, 0.78, 1.08), m.ramp(b, 0.35, 0.7, 0.72, 1.05))
    m.set(m.out, 'Surface', m.n('ShaderNodeBsdfPrincipled', Base_Color=m.vec('SCALE', (*c, 1), Scale=k), Roughness=0.72, Normal=m.n('ShaderNodeBump', Strength=0.25, Distance=0.05, Height=m.n('ShaderNodeTexNoise', Vector=p, Scale=6.0, Detail=5.0).outputs[0]).outputs[0]).outputs[0]); return m.m


# ── 楼群 ─────────────────────────────────────────────────────────
def group(name, v, f, bid, mat, base=None, top=None, seed=1, pick=None, plain=()):
    """一批楼并成一个网格；bid 是每个三角形的栋号。mat 可以是一组材质，pick 给出每栋用第几个；plain 里的楼不挂灯饰外墙。"""
    n = bid.max() + 1; z = v[f][:, :, 2]; b, t = np.full(n, 1e9), np.full(n, -1e9); np.minimum.at(b, bid, z.min(1)); np.maximum.at(t, bid, z.max(1)); b = b if base is None else base; t = t if top is None else top
    lo, hi = np.full((n, 2), 1e9), np.full((n, 2), -1e9)
    for k in range(2):
        np.minimum.at(lo[:, k], bid, v[f][:, :, k].min(1)); np.maximum.at(hi[:, k], bid, v[f][:, :, k].max(1))
    c = (lo + hi) / 2; H = t - b; rnd = np.random.default_rng(seed).random(n)
    kind = ((c[:, 1] < 330) & (c[:, 0] > -3300) & (c[:, 1] > -900) & (H > 45) & (rnd > 0.12)) | (rnd > 0.90)  # 港岛海旁多是写字楼，山边和九龙多是住宅
    led = kind & (H > 70) & (c[:, 1] < 200) & (c[:, 1] > -1000) & (np.random.default_rng(seed + 1).random(n) < 0.60); led[list(plain)] = False
    return link(bpy.data.objects.new(name, mesh(name, v, f, mat if pick is not None else [mat], False, mi=None if pick is None else pick[bid], attr={k: ('FACE', a[bid]) for k, a in (('base', b), ('top', t), ('rnd', rnd), ('kind', kind.astype(float)), ('led', led.astype(float)))})))


def compact(v, f):
    u, i = np.unique(f.ravel(), return_inverse=True)
    return v[u], i.reshape(f.shape)


def gov(name):
    g = np.load(ASSETS / 'gov' / f'{name}.npz'); v = g['v'] / 100 + g['origin']; return xyz(v[:, 0], v[:, 1], v[:, 2]), g['f'].astype(np.int64), g['b'].astype(np.int64), [str(n) for n in g['name']]


REAL = ('central_east', 'wan_chai', 'admiralty')  # 中环东、湾仔北、金钟：三张相邻的政府图幅
STAR = {'B345831563001063C0': 'ckc', 'B359321570101063C0': 'plaza', 'B358761603301063C0': 'hkcec', 'B345831577701063C0': 'court', 'B346831557701063C0': 'boc'}  # 图幅里单独处理的楼；中银已有近景模型
PLAIN = ('B350821573201063C0', 'B351661581701063C2', 'B358691563901063C0')  # 政府总部、立法会、湾仔政府大楼：没有灯饰外墙


def sheets(*names):
    """几张图幅并成一批。"""
    V, F, B, N, n = [], [], [], [], 0
    for s in names:
        v, f, b, a = gov(s); V.append(v); F.append(f + n); B.append(b + len(N)); N += a; n += len(v)
    return np.concatenate(V), np.concatenate(F), np.concatenate(B), N


def facing(T):
    """三角形的面积和法线。"""
    c = np.cross(T[:, 1] - T[:, 0], T[:, 2] - T[:, 0]); a = np.linalg.norm(c, axis=1); return a / 2, c / np.maximum(a, 1e-9)[:, None]


def tree(v, f):
    return BVHTree.FromPolygons(v.tolist(), f.tolist())


def covered(T, ids, v, f, k=4):
    """每个旧方块的屋顶有多大比例压在真实楼的占地上（0–1）：均匀取点，往下打射线。"""
    a, n = facing(T); m = T.mean(1)[:, :2]; s = np.flatnonzero((np.abs(n[:, 2]) > 0.9) & (m > v[:, :2].min(0) - 60).all(1) & (m < v[:, :2].max(0) + 60).all(1)); w = np.array([(i / k, j / k, 1 - (i + j) / k) for i in range(k + 1) for j in range(k + 1 - i)])
    t = tree(v, f); hit = np.array([[t.ray_cast((x, y, 900.0), (0, 0, -1))[0] is not None for x, y in q] for q in np.einsum('kj,njd->nkd', w, T[s][:, :, :2]).tolist()]).mean(1); m = ids.max() + 1
    return np.bincount(ids[s], a[s] * hit, m) / np.maximum(np.bincount(ids[s], a[s], m), 1e-9)


def main_roof(v, f, b):
    """每栋的底标高和主屋面标高；天线、桅杆、机房不算屋面。"""
    T = v[f]; a, n = facing(T); z = T[:, :, 2]; m = b.max() + 1; lo, hi = np.full(m, 1e9), np.full(m, -1e9); np.minimum.at(lo, b, z.min(1)); np.maximum.at(hi, b, z.max(1)); z = z.mean(1)
    s = np.flatnonzero((n[:, 2] > 0.9) & (z > (lo + (hi - lo) * 0.6)[b])); s = s[np.lexsort((-z[s], b[s]))]; cut = np.flatnonzero(np.diff(b[s])) + 1; top = hi.copy()
    for q in np.split(s, cut):
        c = np.cumsum(a[q]); top[b[q[0]]] = z[q[np.searchsorted(c, c[-1] * 0.4)]]
    return lo, top


def near(c, key, r):
    return np.hypot(c[:, 0] - SITES[key][0], c[:, 1] - SITES[key][1]) < r


def flatten(Z):
    """城市图里有些天桥、隧道上盖被标成几十米高：占地细长又高的一律压到 9 米。返回 (三角形, 楼顶标高)。"""
    T, ids, base, roof = Z['house'].copy(), Z['house_id'], Z['base'], Z['roof'].copy(); n = ids.max() + 1; H = roof - base; c = np.cross(T[:, 1] - T[:, 0], T[:, 2] - T[:, 0]); a = np.linalg.norm(c, axis=1); up = np.abs(c[:, 2]) > 0.9 * np.maximum(a, 1e-9); top = up & (T[:, :, 2].mean(1) > base[ids] + 1)
    area_, edge = np.bincount(ids[top], a[top] / 2, n), np.bincount(ids[~up], a[~up] / 2, n) / np.maximum(H, 1); bad = (H > 45) & (4 * np.pi * area_ / np.maximum(edge, 1) ** 2 < 0.16); k = np.where(bad, 9 / np.maximum(H, 1), 1.0)[ids][:, None]
    T[:, :, 2] = base[ids][:, None] + (T[:, :, 2] - base[ids][:, None]) * k; roof[bad] = base[bad] + 9
    return T, roof


def buildings():
    """城市图里除近景地标以外的全部楼，外加五张政府图幅；图幅里有的楼一律用图幅的。"""
    Z = np.load(CACHE / 'models/harbour_map/ready.npz'); (T, roof), ids = flatten(Z), Z['house_id']; n = ids.max() + 1; c = np.zeros((n, 2)); w = np.bincount(ids)
    for k in range(2):
        c[:, k] = np.bincount(ids, T[:, :, k].mean(1)) / w
    e, nn = E0 - c[:, 0], N0 - c[:, 1]; drop = (e > 833745) & (e < 834495) & (nn > 816195) & (nn < 816900); H = roof - Z['base']
    for key, r in (('ifc2', 40), ('ifc1', 40), ('icc', 60), ('hsbc', 30), ('boc', 35), ('stanchart', 20), ('chater', 30), ('georges', 22)):
        drop |= near(c, key, r)
    v3, f3, b3, names3 = sheets(*REAL); v1, f1, *_ = sheets('central_west', 'west_kowloon'); drop |= (covered(T, ids, v3, f3) > 0.2) | ((covered(T, ids, v1, f1) > 0.2) & (roof > 12))  # 城市图还把中环的行人天桥连成一整块、拔高到 94 米，压在国金商场上，也在这里让掉
    v2, f2, b2, names2 = gov('west_kowloon')
    for i in range(b2.max() + 1):
        q = v2[f2[b2 == i]].reshape(-1, 3); drop |= (c[:, 0] > q[:, 0].min() - 5) & (c[:, 0] < q[:, 0].max() + 5) & (c[:, 1] > q[:, 1].min() - 5) & (c[:, 1] < q[:, 1].max() + 5)
    drop |= (np.abs(c[:, 0]) > 5200) | (c[:, 1] > 2600) | (c[:, 1] < -5200)  # 镜头看不到的远处
    # 旧街和小巷占的地方：离开街道以后才让原来的楼出现
    o, d = STREET_END - STREET_DIR * STREET_LEN, STREET_DIR; m = 12; w = np.array([(i / m, j / m, 1 - (i + j) / m) for i in range(m + 1) for j in range(m + 1 - i)])
    I = np.flatnonzero(np.hypot(*(T[:, :, :2].mean(1) - (o + d * 115)).T) < 420); q = np.einsum('kj,njd->nkd', w, T[I][:, :, :2]) - o; u, vv = q @ d, q @ np.array([-d[1], d[0]])  # 三角形上均匀取点：横跨街道的大楼顶点可能全在街外
    hit = (((u > -25) & (u < 262) & (np.abs(vv) < 22)) | ((u > 12) & (u < 48) & (vv > 0) & (vv < 92))).any(1); block = np.zeros(n, bool); block[ids[I[hit]]] = True
    path = track()['pos'][729:1130:6, :2]; beside = lambda c: np.min(np.hypot(c[:, None, 0] - path[None, :, 0], c[:, None, 1] - path[None, :, 1]), 1) < 270; close = beside(c) & (H > 24)
    m = skyline('远楼'); out = {}; fine = [curtain('近楼玻璃', 1.5, 3.9, 0.44, 1.9, (0.13, 0.14, 0.16), fin=0.08, sill=0.24, span=3), curtain('近楼石墙', 2.6, 3.6, 0.40, 1.9, (0.19, 0.17, 0.15), fin=0.20, sill=0.36, span=2, metal=0.0, wash=0.05), curtain('近楼横窗', 1.3, 3.8, 0.50, 1.8, (0.30, 0.29, 0.27), fin=0.03, sill=0.46, span=5, metal=0.0, wash=0.07), curtain('近楼铝框', 1.9, 4.0, 0.36, 2.0, (0.26, 0.27, 0.29), fin=0.13, sill=0.18, span=2), curtain('圆窗', 3.1, 3.7, 0.50, 1.9, (0.34, 0.33, 0.31), span=2, port=1.02, metal=0.0, wash=0.06)]
    which = np.random.default_rng(23).integers(0, 4, n); which[int(np.argmin(np.hypot(c[:, 0] - SITES['jardine'][0], c[:, 1] - SITES['jardine'][1])))] = 4
    for name, keep, mt in (('城市', ~drop & ~block & ~close, None), ('近楼', ~drop & ~block & close, fine), ('街区', ~drop & block, fine)):
        s = keep[ids]; t = T[s]; new = np.full(n, -1); new[keep] = np.arange(keep.sum()); P, i = np.unique(np.round(t.reshape(-1, 3) * 50).astype(np.int64), axis=0, return_inverse=True)
        out[name] = group(name, P / 50, i.reshape(-1, 3), new[ids[s]], mt or m, Z['base'][keep], roof[keep], pick=which[keep] if mt else None)
    v, f, b, names = gov('central_west'); hero = {names.index('B344541627001063A0'): 'ifc2'}; cc = np.array([v[f[b == i]].reshape(-1, 3)[:, :2].mean(0) for i in range(b.max() + 1)]); one = int(np.argmin(np.hypot(*(cc - SITES['ifc1']).T))); hero[one] = 'ifc1'
    s = ~np.isin(b, list(hero)); vv, ff = compact(v, f[s]); out['中环西'] = group('中环西', vv, ff, b[s], m, seed=5)
    glass = {'ifc2': curtain('国金二期', 1.5, 4.2, 0.40, 1.35, (0.21, 0.23, 0.26), fin=0.13, sill=0.20, span=3, tone=(0.92, 0.97, 1.0), crown=(352, 2.0, 60)), 'ifc1': curtain('国金一期', 1.5, 4.0, 0.42, 1.35, (0.21, 0.23, 0.26), fin=0.12, span=4, crown=(196, 1.4, 14))}
    for i, k in hero.items():
        vv, ff = compact(v, f[b == i]); out[k] = group(k, vv, ff, np.zeros(len(ff), int), glass[k])
    # 中环东、湾仔北、金钟：主角单独配立面，镜头近旁的用视差幕墙，其余当远楼
    lo, top = main_roof(v3, f3, b3); q = v3[f3].mean(1); k = np.maximum(np.bincount(b3), 1); c = np.stack([np.bincount(b3, q[:, i]) / k for i in (0, 1)], 1); star = {names3.index(n): k for n, k in STAR.items()}; s = ~np.isin(b3, list(star)); vv, ff = compact(v3, f3[s])
    which = np.where(beside(c) & (top - lo > 24), np.random.default_rng(31).integers(0, 4, len(names3)), len(fine)); out['真楼'] = group('真楼', vv, ff, b3[s], [*fine, m], lo, top, seed=12, pick=which, plain=[names3.index(q) for q in PLAIN])
    glass = {'ckc': curtain('长江中心', 1.2, 4.05, 0.33, 1.2, (0.34, 0.35, 0.37), fin=0.14, sill=0.26, span=4, dots=(2.4, 2.025, 5.0, 0.20, SITES['ckc'])), 'plaza': curtain('中环广场', 1.6, 3.6, 0.44, 1.5, (0.32, 0.26, 0.17), (0.016, 0.012, 0.007), fin=0.10, sill=0.32, span=3, tone=(1.0, 0.93, 0.80), crown=(259, 1.0, 8), hue=(1.0, 0.78, 0.44)), 'hkcec': lantern('会展'), 'court': stone('终审法院石墙', (0.46, 0.42, 0.35))}
    for i, k in star.items():
        if k in glass:
            vv, ff = compact(v3, f3[b3 == i]); out[k] = group(k, vv, ff, np.zeros(len(ff), int), glass[k])
    icc = names2.index('B345521825901063A0'); s = b2 != icc; vv, ff = compact(v2, f2[s]); out['西九龙'] = group('西九龙', vv, ff, b2[s], m, seed=9); vv, ff = compact(v2, f2[b2 == icc])
    out['icc'] = group('icc', vv, ff, np.zeros(len(ff), int), curtain('环球贸易广场', 3.0, 4.2, 0.62, 2.2, (0.30, 0.32, 0.36), span=3, crown=(440, 2.6, 30)))
    return out


CLOUD = [0.032, 0.050]  # 低云最浓处的消光系数（每米）、云底亮度


def lit_line(name, color, k):
    m = Mat(name); m.set(m.out, 'Surface', m.n('ShaderNodeEmission', Color=(*color, 1), Strength=m.math('MULTIPLY', lit_only(m), k)).outputs[0]); m.m.cycles.emission_sampling = 'NONE'
    return m.m


def midlines(x, lo=0.6, hi=3.2, gap=4.8):
    """窄条面片的中线（世界坐标，米）：同一平面里两条平行、相距 lo–hi 的边界取中间，首尾相接的并成长线。返回 [(起点, 终点)]，略浮在表面外。"""
    R = np.array(x.matrix_world.to_3x3()); P = np.array([v.co for v in x.data.vertices]) @ R.T + np.array(x.matrix_world.translation); key = {}; same = [key.setdefault(tuple(np.round(p, 2)), i) for i, p in enumerate(P)]; plane, nor, out = {}, {}, []
    for p in x.data.polygons:
        q = P[list(p.vertices)]; n = np.cross(q[1] - q[0], q[2] - q[0]); size = np.linalg.norm(n)
        if size > 1e-6:
            n = n / size; k = (*np.round(n * 25).astype(int), int(round(float(n @ q[0]) * 2.4))); nor[k] = n; f = [same[v] for v in p.vertices]; c = plane.setdefault(k, {})
            for e in zip(f, f[1:] + f[:1]):
                e = tuple(sorted(e)); c[e] = c.get(e, 0) + 1
    for k, c in plane.items():
        n, E, S_ = nor[k], [], []; edge = [(P[i], P[j]) for (i, j), q in c.items() if q == 1]
        for i, j in edge:
            e = j - i; L = np.linalg.norm(e)
            if L > 1:
                e = e / L; e = -e if e[2] < -1e-3 or (abs(e[2]) < 1e-3 and e[0] + e[1] * 1.7 < 0) else e; E.append((e, np.cross(n, e) @ i, *sorted((e @ i, e @ j))))
        for i, (e, c0, a0, b0) in enumerate(E):
            S_ += [[e, (c0 + c1) / 2, max(a0, a1), min(b0, b1)] for g, c1, a1, b1 in E[:i] if e @ g > 0.9995 and lo < abs(c0 - c1) < hi and min(b0, b1) - max(a0, a1) > 1.6]
        done = []
        for s in sorted(S_, key=lambda s: (round(s[0][2], 2), round(s[0][0], 2), round(s[1]), s[2])):
            q = next((q for q in done if q[0] @ s[0] > 0.9995 and abs(q[1] - s[1]) < 0.45 and s[2] < q[3] + gap and s[3] > q[2] - gap), None)
            if q:
                q[2], q[3] = min(q[2], s[2]), max(q[3], s[3])
            else:
                done.append(s)
        for e, w, i, j in done:
            o = n * (n @ edge[0][0] + 0.25) + np.cross(n, e) * w; out.append((o + e * (i - 1.6), o + e * (j + 1.6)))
    return out


def clad(name, c, k, tone=(0.80, 0.90, 1.0), rough=0.32, metal=0.65):
    """打了泛光的外墙金属：朝下和朝侧面的面更亮，楼越高越暗。"""
    m = Mat(name); g = m.n('ShaderNodeNewGeometry'); z = m.split(g.outputs['Position'])[2]; up = m.split(g.outputs['Normal'])[2]; e = m.math('MULTIPLY', m.math('MULTIPLY', lit_only(m), k), m.math('MULTIPLY', m.ramp(up, 0.9, -0.9, 0.35, 1.5), m.ramp(z, 0.0, 190.0, 1.3, 0.55)))
    m.set(m.out, 'Surface', m.n('ShaderNodeBsdfPrincipled', Base_Color=(*c, 1), Roughness=rough, Metallic=metal, Emission_Color=(*tone, 1), Emission_Strength=e).outputs[0]); m.m.cycles.emission_sampling = 'NONE'
    return m.m


def dressing(out):
    """中环广场塔冠的灯边和报时灯，终审法院的泛光灯。尺寸从图幅的几何里量出来。"""
    # 塔冠：三根角柱收到灯笼，再收到桅杆。灯笼里四段灯管每 15 分钟换一段颜色，晚上八点整四段都是紫色
    c, d = np.array((-1427.7, 58.4)), out['plaza'].data; d.materials.append(lit_line('报时灯', (0.60, 0.07, 1.0), 26.0)); T = np.array([[d.vertices[i].co for i in q.vertices] for q in d.polygons]); m = T.mean(1); hit = (np.abs(T[:, :, :2] - c).max((1, 2)) < 1.3) & (m[:, 2] > 309.4) & (m[:, 2] < 325.6)
    d.polygons.foreach_set('material_index', hit.astype(np.int32)); at = lambda a, r, z: (*(c + r * np.array((math.cos(math.radians(a)), math.sin(math.radians(a))))), z); seg = []
    for a in (-85.3, 34.7, 154.7):
        q = [at(a, r, z) for r, z in ((28.8, 266.5), (28.8, 286.5), (5.0, 309.0), (5.0, 330.0), (0.9, 336.5))]; seg += [(i, j, 0.38) for i, j in zip(q, q[1:])]
    seg += [((-1454.8, 78.4, 266.4), (-1404.1, 82.5, 266.4), 0.38), ((-1418.7, 25.9, 266.4), (-1396.7, 71.9, 266.4), 0.38), ((-1431.5, 25.0, 266.4), (-1460.3, 66.8, 266.4), 0.38)]
    link(bpy.data.objects.new('中环广场灯边', mesh('中环广场灯边', *beams(seg), [lit_line('金灯边', (1.0, 0.72, 0.34), 9.0)], False))); link(bpy.data.objects.new('中环广场桅杆灯', mesh('中环广场桅杆灯', *beams([(at(0, 0, 336), at(0, 0, 372), 0.75)]), [lit_line('桅杆灯', (1.0, 0.90, 0.74), 2.2)], False)))
    # 终审法院：墙脚一圈泛光灯，屋面四盏照圆顶，柱廊里是暖光。只照这一栋
    g = bpy.data.collections.new('终审法院受光'); g.objects.link(out['court']); c, a = np.array((-58.35, -46.58)), math.radians(74); u = np.array((math.cos(a), math.sin(a))); v = np.array((-u[1], u[0])); P = lambda i, j, z: (*(c + u * i + v * j), z); lamps = []
    for k in (-1, 1):
        lamps += [(P(i, k * 24.5, 0.8), P(i, k * 18.0, 9.5), (5.0, 0.7), 1000) for i in np.linspace(-30, 30, 7)] + [(P(k * 40.0, j, 0.8), P(k * 34.0, j, 9.5), (5.0, 0.7), 1000) for j in np.linspace(-14, 14, 4)] + [(P(i, k * 13.0, 21.5), P(0, 0, 32.0), (1.6, 0.8), 1100) for i in (-12.0, 12.0)]
    for i, (p, q, size, w) in enumerate(lamps):
        l = area('法院泛光灯', p, q, size, (1.0, 0.74, 0.44), w, 130, neon=False); l.light_linking.receiver_collection = g; l.visible_glossy = False


def landmarks():
    """汇丰、渣打、圣佐治、遮打、中银：近景模型，换夜间幕墙。"""
    metal, dark, bank = clad('铝板', (0.26, 0.27, 0.29), 0.012), solid('暗金属', (0.05, 0.055, 0.06), 0.4, 0.6), clad('汇丰钢架', (0.30, 0.31, 0.33), 0.014); L, out = lib('central_towers'), {}
    for k, g in (('hsbc', curtain('汇丰玻璃', 2.4, 3.9, 0.66, 2.0, (0.16, 0.17, 0.18), span=2, tone=(0.95, 0.97, 1.0))), ('stanchart', curtain('渣打玻璃', 1.5, 3.7, 0.50, 1.5, (0.20, 0.17, 0.15), fin=0.16, sill=0.36, span=3)), ('georges', curtain('圣佐治玻璃', 1.7, 3.8, 0.42, 1.4, span=3)), ('chater', curtain('遮打玻璃', 1.6, 4.2, 0.55, 1.5, span=4))):
        d, m = next(v for n, v in L.items() if n.startswith(k)); d = d.copy()
        for i, q in enumerate(d.materials):
            d.materials[i] = g if q.name.startswith('玻璃') else bank if k == 'hsbc' else metal
        x = link(bpy.data.objects.new(k, d)); x.location = (*SITES[k], 0); x.rotation_euler.z = math.radians(90 if k in ('chater', 'georges') else 0); out[k] = [x]
    white, tube = clad('中银铝条', (0.42, 0.44, 0.47), 0.42, (0.62, 0.82, 1.0)), lit_line('中银灯管', (0.72, 0.88, 1.0), 11.0); glass = curtain('中银玻璃', 1.6, 3.9, 0.30, 1.5, (0.05, 0.07, 0.10), (0.005, 0.010, 0.018), fin=0.05, sill=0.12, span=3)
    out['boc'] = stand('boc_tower_b', (*SITES['boc'], 0))
    for x in out['boc']:
        x.data = x.data.copy()
        for i, q in enumerate(x.data.materials):
            x.data.materials[i] = {'blinn1SG': glass, 'mia_material': dark, 'blinn2SG': white}.get(q.name.split('.')[0], metal)
    bpy.context.view_layer.update(); seg = [(p, q, 0.27) for x in out['boc'] if white in list(x.data.materials) for p, q in midlines(x)]; out['boc'].append(link(bpy.data.objects.new('中银灯管', mesh('中银灯管', *beams(seg), [tube], False)))); print('中银灯管', len(seg), '根')
    return out


# ── 地面、海、山、路灯 ─────────────────────────────────────────────
def roads(Z, cell=40.0, reach=4):
    """路段；过海隧道离两岸的楼都很远，借这一点去掉。"""
    b = Z['house'].mean(1)[:, :2]; o, n = -9600.0, int(19200 / cell); i = np.clip(((b - o) / cell).astype(int), 0, n - 1); a = np.zeros((n, n), bool); a[i[:, 1], i[:, 0]] = True
    for _ in range(reach):
        q = a.copy(); q[1:] |= a[:-1]; q[:-1] |= a[1:]; q[:, 1:] |= a[:, :-1]; q[:, :-1] |= a[:, 1:]; a = q
    m = Z['road'].mean(1); j = np.clip(((m[:, :2] - o) / cell).astype(int), 0, n - 1)
    return Z['road'][a[j[:, 1], j[:, 0]] | (m[:, 2] > 15) | (m[:, 1] > -300)]


def coast(cell=12.0):
    """由楼和路的位置推出陆地范围：栅格化、外扩、填洞，剩下的就是海。返回 (陆地掩膜, x0, y0)。"""
    Z = np.load(CACHE / 'models/harbour_map/ready.npz'); r = roads(Z); q = np.concatenate([Z['house'].reshape(-1, 3), r.reshape(-1, 3), r.mean(1)])[:, :2]; q = np.concatenate([q, *(gov(k)[0][:, :2] for k in ('central_west', *REAL))]); x0, y0, n = -5400.0, -5400.0, int(10800 / cell); i = ((q - (x0, y0)) / cell).astype(int); ok = ((i >= 0) & (i < n)).all(1); a = np.zeros((n, n), bool); a[i[ok, 1], i[ok, 0]] = True

    def grow(a, r):
        for _ in range(r):
            b = a.copy(); b[1:] |= a[:-1]; b[:-1] |= a[1:]; b[:, 1:] |= a[:, :-1]; b[:, :-1] |= a[:, 1:]; a = b
        return a
    a = ~grow(~grow(a, 4), 3); L = Z['land']; hill = L[L[:, :, 2].max(1) > 25].mean(1)[:, :2]; i = ((hill - (x0, y0)) / cell).astype(int); ok = ((i >= 0) & (i < n)).all(1); b = np.zeros((n, n), bool); b[i[ok, 1], i[ok, 0]] = True; a |= grow(b, 9)
    # 从维港中央灌水，灌不到的都算陆地
    sea = np.zeros((n, n), bool); sea[int((-1300 - y0) / cell), int((-600 - x0) / cell)] = True
    while True:
        b = sea.copy(); b[1:] |= sea[:-1]; b[:-1] |= sea[1:]; b[:, 1:] |= sea[:, :-1]; b[:, :-1] |= sea[:, 1:]; b &= ~a
        for ax in (0, 1):  # 沿行列一次扫到底，收敛快
            for rev in (1, -1):
                c = b[::rev] if ax == 0 else b[:, ::rev]; w = (~a)[::rev] if ax == 0 else (~a)[:, ::rev]; c = c if ax == 0 else c.T; w = w if ax == 0 else w.T; k = np.arange(len(c))[:, None]; stop = np.maximum.accumulate(np.where(~w, k, -1), 0); last = np.maximum.accumulate(np.where(c, k, -1), 0); c |= (last > stop) & w
        if (b == sea).all():
            return ~sea, x0, y0
        sea = b


def contour(a, x0, y0, cell=12.0):
    """掩膜 → 平滑岸线。返回 (陆地顶点, 三角形, 岸线小段)。"""
    k = np.exp(-0.5 * (np.arange(-4, 5) / 1.5) ** 2); k /= k.sum(); s = np.pad(a.astype(float), 4, 'edge')
    for ax in (0, 1):
        s = np.apply_along_axis(lambda c: np.convolve(c, k, 'valid'), ax, s)
    X = lambda i, j: (x0 + (j + 0.5) * cell, y0 + (i + 0.5) * cell); full = (s[:-1, :-1] > 0.5) & (s[1:, :-1] > 0.5) & (s[:-1, 1:] > 0.5) & (s[1:, 1:] > 0.5); some = (s[:-1, :-1] > 0.5) | (s[1:, :-1] > 0.5) | (s[:-1, 1:] > 0.5) | (s[1:, 1:] > 0.5); V, F, E = [], [], []
    for i in range(len(full)):  # 内陆：同一行连续的格并成长条
        r = np.flatnonzero(np.diff(np.concatenate([[0], full[i], [0]])))
        for p, q in zip(r[::2], r[1::2]):
            n = len(V); V += [X(i, p), X(i, q), X(i + 1, q), X(i + 1, p)]; F += [(n, n + 1, n + 2), (n, n + 2, n + 3)]
    for i, j in zip(*np.nonzero(some & ~full)):  # 岸边：按 0.5 等值线裁开
        c = [(i, j), (i, j + 1), (i + 1, j + 1), (i + 1, j)]; h = [s[q] - 0.5 for q in c]; poly, cut = [], []
        for a0, b0, p, q in zip(h, h[1:] + h[:1], c, c[1:] + c[:1]):
            if a0 > 0:
                poly.append(X(*p))
            if (a0 > 0) != (b0 > 0):
                t = a0 / (a0 - b0); w = X(p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t); poly.append(w); cut.append(w)
        n = len(V); V += poly; F += [(n, n + m, n + m + 1) for m in range(1, len(poly) - 1)]
        if len(cut) == 2:
            E.append(cut)
    return np.array(V), np.array(F), np.array(E)


def dots(name, P, tone, r, k):
    """一批小光点：路灯、岸灯。每个是一个小八面体，颜色按 tone（0 暖 1 冷）。"""
    P = np.asarray(P, float); n = len(P); u = np.array([(1, 0, 0), (0, 1, 0), (-1, 0, 0), (0, -1, 0), (0, 0, 1), (0, 0, -1)]) * r; f = np.array([(0, 1, 4), (1, 2, 4), (2, 3, 4), (3, 0, 4), (1, 0, 5), (2, 1, 5), (3, 2, 5), (0, 3, 5)])
    m = Mat(name); a = m.n('ShaderNodeAttribute', {'attribute_name': 'tone'}).outputs['Fac']; m.set(m.out, 'Surface', m.n('ShaderNodeEmission', Color=m.mix(a, (1.0, 0.56, 0.22, 1), (0.84, 0.94, 1.0, 1)), Strength=m.math('MULTIPLY', lit_only(m), k)).outputs[0]); m.m.cycles.emission_sampling = 'NONE'
    x = link(bpy.data.objects.new(name, mesh(name, (P[:, None] + u).reshape(-1, 3), (np.arange(n)[:, None, None] * 6 + f).reshape(-1, 3), [m.m], False, attr={'tone': ('FACE', np.repeat(tone, 8))}))); x.visible_shadow = x.visible_diffuse = False
    return x


def water():
    """海面：三层波纹随时间走，远处自动变糙，把灯光拉成竖向的碎光。"""
    m = Mat('海水'); p = m.pos(); t = m.n('ShaderNodeValue', {'label': '时间', 'name': '时间'}).outputs[0]; CLOCKS.append(m.m); h = None
    for scale, amp, vx, vy, stretch in ((0.020, 0.55, 1.1, 0.5, 0.6), (0.085, 0.17, -0.7, 0.8, 0.7), (0.42, 0.040, 0.4, -0.5, 1.0)):
        q = m.vec('MULTIPLY', m.vec('ADD', p, m.n('ShaderNodeCombineXYZ', X=m.math('MULTIPLY', t, vx), Y=m.math('MULTIPLY', t, vy)).outputs[0]), (scale * stretch, scale, scale)); n = m.n('ShaderNodeTexNoise', {'noise_dimensions': '4D'}, Vector=q, W=m.math('MULTIPLY', t, 0.22), Scale=1.0, Detail=2.0, Roughness=0.5).outputs[0]; n = m.math('MULTIPLY', n, amp * 2); h = n if h is None else m.math('ADD', h, n)
    m.set(m.out, 'Surface', m.n('ShaderNodeBsdfPrincipled', Base_Color=(0.0012, 0.0030, 0.0042, 1), Roughness=0.09, IOR=1.62, Normal=m.n('ShaderNodeBump', Strength=1.0, Distance=1.0, Height=h).outputs[0]).outputs[0]); return m.m


def terrain():
    a, x0, y0 = coast(); V, F, E = contour(a, x0, y0); Z = np.load(CACHE / 'models/harbour_map/ready.npz'); rs = np.random.default_rng(4)
    m = Mat('城市地面'); n = m.n('ShaderNodeTexNoise', Vector=m.n('ShaderNodeNewGeometry').outputs['Position'], Scale=0.02, Detail=6.0).outputs[0]; m.set(m.out, 'Surface', m.n('ShaderNodeBsdfPrincipled', Base_Color=(0.022, 0.022, 0.024, 1), Roughness=m.ramp(n, 0.35, 0.65, 0.12, 0.6), Emission_Color=(1.0, 0.60, 0.28, 1), Emission_Strength=m.math('MULTIPLY', lit_only(m), 0.0016)).outputs[0]); m.m.cycles.emission_sampling = 'NONE'
    link(bpy.data.objects.new('陆地', mesh('陆地', np.c_[V, np.full(len(V), -0.35)], F, [m.m], False))); w = [((*p, -0.35), (*q, -0.35), (*q, SEA - 1), (*p, SEA - 1)) for p, q in E]; link(bpy.data.objects.new('海堤', mesh('海堤', np.array(w).reshape(-1, 3), np.arange(len(w) * 4).reshape(-1, 4), [solid('海堤', (0.10, 0.10, 0.10), 0.6)], False)))
    L = Z['land']; low = ((np.abs(L[:, :, 0]) < 2600) & (L[:, :, 1] > -2700) & (L[:, :, 1] < 330)).any(1)  # 地形网格很粗，会横在市区低处，只留山
    L = L[(L[:, :, 2].min(1) > 4) & (L[:, :, 2].max(1) > 20) & (np.abs(L[:, :, 0]).max(1) < 9000) & ~low].reshape(-1, 3); g = Mat('山'); c = g.n('ShaderNodeTexNoise', Vector=g.n('ShaderNodeNewGeometry').outputs['Position'], Scale=0.05, Detail=8.0).outputs[0]
    g.set(g.out, 'Surface', g.n('ShaderNodeBsdfPrincipled', Base_Color=g.mix(c, (0.006, 0.010, 0.006, 1), (0.022, 0.030, 0.018, 1)), Roughness=0.95, Emission_Color=(0.28, 0.40, 0.60, 1), Emission_Strength=g.math('MULTIPLY', lit_only(g), 0.0012)).outputs[0]); g.m.cycles.emission_sampling = 'NONE'; link(bpy.data.objects.new('山', mesh('山', L, np.arange(len(L)).reshape(-1, 3), [g.m], False)))
    R = 9000; link(bpy.data.objects.new('海', mesh('海', [(-R, -R, SEA), (R, -R, SEA), (R, R, SEA), (-R, R, SEA)], [(0, 1, 2, 3)], [water()], False)))
    # 路灯沿道路中线取点，14 米格子里只留一盏；岸边另有一串步道灯
    s = roads(Z); mid = s.mean(1); s = s[(np.abs(mid[:, 0]) < 4200) & (mid[:, 1] > -4200) & (mid[:, 1] < 1700)]; d = np.linalg.norm(s[:, 1] - s[:, 0], axis=1); k = np.maximum(1, (d / 24).astype(int)); i = np.repeat(np.arange(len(s)), k); f = (np.concatenate([np.arange(q) for q in k]) + 0.5) / k[i]; P = s[i, 0] + (s[i, 1] - s[i, 0]) * f[:, None]
    P = P[np.unique(np.round(P[:, :2] / 24).astype(int), axis=0, return_index=True)[1]]; o, dd = STREET_END - STREET_DIR * STREET_LEN, STREET_DIR; q = P[:, :2] - o; u, v = q @ dd, q @ np.array([-dd[1], dd[0]]); P = P[~((u > -30) & (u < 262) & (np.abs(v) < 26) | (u > 10) & (u < 50) & (v > 0) & (v < 95))]; P[:, 2] += 8.5
    dots('路灯', P, np.where(rs.random(len(P)) < 0.62, rs.random(len(P)) * 0.25, 0.8), 0.42, 26)
    e = E[(np.abs(E[:, 0, 0]) < 4300) & (E[:, 0, 1] > -4300) & (E[:, 0, 1] < 400)].mean(1); e = e[np.unique(np.round(e / 17).astype(int), axis=0, return_index=True)[1]]; dots('岸灯', np.c_[e, np.full(len(e), 3.6)], np.where(rs.random(len(e)) < 0.7, 0.1, 0.9), 0.38, 30)
    # 被路灯照亮的路面：贴着地形的一层暖色薄带
    s = s[np.unique(np.round(s.reshape(-1, 6)[:, [0, 1, 3, 4]] / 3).astype(int), axis=0, return_index=True)[1]]; q = s.mean(1)[:, :2] - o; u, v = q @ dd, q @ np.array([-dd[1], dd[0]]); s = s[~((u > -30) & (u < 262) & (np.abs(v) < 26) | (u > 10) & (u < 50) & (v > 0) & (v < 95))]; d = s[:, 1] - s[:, 0]; w = np.stack([-d[:, 1], d[:, 0], 0 * d[:, 0]], 1); w *= 4.2 / np.maximum(np.linalg.norm(w, axis=1, keepdims=True), 1e-6); up = np.array([0, 0, 0.25])
    b = Mat('亮路'); M = b.math; at = lambda k: b.n('ShaderNodeAttribute', {'attribute_name': k}).outputs; g = b.n('ShaderNodeNewGeometry'); c = b.n('ShaderNodeTexNoise', Vector=g.outputs['Position'], Scale=0.045, Detail=3.0).outputs[0]; t0 = b.n('ShaderNodeValue', {'label': '时间', 'name': '时间'}).outputs[0]; CLOCKS.append(b.m)
    # 车流：靠左行驶，两侧方向相反；迎面是白灯，背面是红灯
    uv = b.split(b.n('ShaderNodeUVMap', {'uv_map': 'UVMap'}).outputs[0]); left = M('GREATER_THAN', uv[1], 0.0); go = b.mix(left, 1.0, -1.0, 'FLOAT'); x = M('SUBTRACT', M('MULTIPLY', uv[0], go), M('MULTIPLY', t0, 11.0)); cell = M('FLOOR', M('DIVIDE', x, 26.0)); r = rand(b, cell, left, M('FLOOR', M('MULTIPLY', at('rnd')['Fac'], 5.0)))
    spot = M('MULTIPLY', M('LESS_THAN', M('ABSOLUTE', M('SUBTRACT', M('MULTIPLY', M('FRACT', M('DIVIDE', x, 26.0)), 26.0), M('ADD', 5.0, M('MULTIPLY', r[1], 16.0)))), 1.5), M('MULTIPLY', M('LESS_THAN', M('ABSOLUTE', M('SUBTRACT', M('ABSOLUTE', uv[1]), 0.45)), 0.26), M('LESS_THAN', r[0], 0.62)))
    face = M('MULTIPLY', b.vec('DOT_PRODUCT', g.outputs['Incoming'], at('dir')['Vector']), go); car = b.vec('SCALE', b.mix(M('GREATER_THAN', face, 0.0), (1.0, 0.05, 0.02, 1), (1.0, 0.92, 0.80, 1)), Scale=M('MULTIPLY', spot, b.mix(M('GREATER_THAN', face, 0.0), 5.0, 12.0, 'FLOAT')))
    e = b.vec('ADD', b.vec('SCALE', (1.0, 0.56, 0.25, 1), Scale=b.ramp(c, 0.36, 0.66, 0.012, 0.10)), car); b.set(b.out, 'Surface', b.n('ShaderNodeBsdfPrincipled', Base_Color=(0.02, 0.02, 0.02, 1), Roughness=0.25, Emission_Color=e, Emission_Strength=lit_only(b)).outputs[0]); b.m.cycles.emission_sampling = 'NONE'
    un = d / np.maximum(np.linalg.norm(d, axis=1, keepdims=True), 1e-6); flip = np.where((un[:, :1] + un[:, 1:2] * 0.37) < 0, -1.0, 1.0); un *= flip; w *= flip; p0, p1 = (s[:, 0] * un).sum(1), (s[:, 1] * un).sum(1)
    q = mesh('亮路', np.stack([s[:, 0] - w + up, s[:, 1] - w + up, s[:, 1] + w + up, s[:, 0] + w + up], 1).reshape(-1, 3), np.arange(len(s) * 4).reshape(-1, 4), [b.m], False, attr={'rnd': ('FACE', rs.random(len(s)))}); q.uv_layers.new(name='UVMap').data.foreach_set('uv', np.stack([np.stack([p0, p1, p1, p0], 1), np.broadcast_to((-1.0, -1.0, 1.0, 1.0), (len(s), 4))], -1).astype(np.float32).ravel()); q.attributes.new('dir', 'FLOAT_VECTOR', 'FACE').data.foreach_set('vector', un.astype(np.float32).ravel()); link(bpy.data.objects.new('亮路', q))
    return E


ROOF = ('海濱冰室', '明珠電器', '金鳳酒樓', '銀都', '福滿金行', '新時代地產', '南洋銀行', 'HARBOUR', '雲來旅館', '永安大押', '東方航運', 'PEARL', '龍記珠寶', '大昌貿易', '維港地產', 'NEON BAY')


def roof_signs(count=20):
    """海旁楼顶的大招牌：挑离岸近、够高、前面没有更高楼挡住的楼，牌子立在主屋面的北沿，对着海。店名全部虚构。"""
    from cars import UP, text
    lo, hi, H = [], [], []
    for name in ('城市', '真楼'):
        ob = bpy.data.objects[name].data; n = len(ob.polygons); co = np.empty(len(ob.vertices) * 3, np.float32); ob.vertices.foreach_get('co', co); idx = np.empty(n * 3, np.int32); ob.loops.foreach_get('vertex_index', idx); T = co.reshape(-1, 3)[idx.reshape(-1, 3)]; at = lambda k: (lambda a: (ob.attributes[k].data.foreach_get('value', a), a)[1])(np.empty(n, np.float32))
        top = at('top'); key = np.unique(at('rnd'), return_inverse=True)[1]; m = key.max() + 1; a, b, h = np.full((m, 2), 1e9), np.full((m, 2), -1e9), np.zeros(m); h[key] = top; s = (facing(T)[1][:, 2] > 0.9) & (np.abs(T[:, :, 2].mean(1) - top) < 1.5)  # 只看主屋面，裙楼不算
        for k in range(2):
            np.minimum.at(a[:, k], key[s], T[s][:, :, k].min(1)); np.maximum.at(b[:, k], key[s], T[s][:, :, k].max(1))
        s = np.bincount(key[s], minlength=m) > 0; lo.append(a[s]); hi.append(b[s]); H.append(h[s])
    lo, hi, H = np.concatenate(lo), np.concatenate(hi), np.concatenate(H); c = (lo + hi) / 2; w = hi - lo; ok = np.flatnonzero((c[:, 0] > -1500) & (c[:, 0] < 900) & (c[:, 1] > -560) & (c[:, 1] < 260) & (H > 55) & (H < 190) & (w[:, 0] > 22) & (w[:, 0] < 90)); out = []
    for i in ok[np.argsort(c[ok, 1])]:
        if np.hypot(c[i, 0] + 100, c[i, 1] - 170) < 190:  # 中银和长江集团中心背后不挂，免得抢主角
            continue
        front = (np.abs(c[:, 0] - c[i, 0]) < (w[:, 0] + w[i, 0]) * 0.4) & (c[:, 1] < c[i, 1] - 5) & (H > H[i] + 6)
        if not front.any() and all(abs(c[i, 0] - c[j, 0]) > 48 for j in out):
            out.append(i)
        if len(out) == count:
            break
    for q, i in enumerate(out):
        col = (RED, CYAN, GOLD, GREEN, PINK, WHITE, BLUE, AMBER)[q % 8]; s = ROOF[q % len(ROOF)]; h = min(17.0, w[i, 0] * 0.95 / max(2.4, len(s) * (1.0 if ord(s[0]) > 999 else 0.62))); y, z = lo[i, 1] + 1.0, H[i] + 1.5; mt = lamp_glass('顶牌' + str(q), col, 5.5)
        t = text(s, '白牌', Matrix.Translation((c[i, 0], y, z + h * 0.62)) @ UP, h, w[i, 0] * 0.95); t.data.materials[0] = mt; t.data.extrude = 0.4
        link(bpy.data.objects.new('顶牌架', mesh('顶牌架', *beams([((c[i, 0] + d * w[i, 0] * 0.42, y + 0.8, z - 2), (c[i, 0] + d * w[i, 0] * 0.42, y + 0.8, z + h * 1.2), 0.25) for d in (-1, -0.33, 0.33, 1)] + [((c[i, 0] - w[i, 0] * 0.45, y + 0.8, z + h * f), (c[i, 0] + w[i, 0] * 0.45, y + 0.8, z + h * f), 0.2) for f in (0.05, 1.18)]), [solid('牌架', (0.05, 0.05, 0.055), 0.5, 0.5)], False)))
    return len(out)


def craft():
    """海面上的船：两艘天星小轮、一艘红帆船，船灯映在水里；烟花趸船。"""
    for x, y, rz in ((-372, -1000, 74), (-108, -874, -100)):
        obs = stand('star_ferry', (x, y, SEA - 0.9), rz); root = link(bpy.data.objects.new('小轮', None)); a = math.radians(rz); d = Vector((-math.sin(a), math.cos(a), 0)); side = Vector((d.y, -d.x, 0)); at = lambda u, v, z: Vector((x, y, SEA - 0.9 + z)) + d * u + side * v
        for z, w, k in ((3.6, 25, 1500), (5.55, 24, 1500)):  # 上下两层客舱的顶灯
            obs.append(area('舱灯', at(0, 0, z), at(0, 0, 0), (5.5, w), (1.0, 0.83, 0.58), k, 175, neon=False)); obs[-1].rotation_euler = (0, 0, a)
        for v in (-1, 1):  # 舷边泛光，绿白船身看得清
            obs.append(area('舷灯', at(0, v * 11, 9), at(0, 0, 3), (26, 1.5), (1.0, 0.90, 0.76), 800, 120, neon=False))
        obs.append(dots('船灯', [at(u, v * 2.6, z) for u in np.linspace(-10, 10, 9) for v in (-1, 1) for z in (3.4, 5.5)] + [at(0, 0, 13)], np.full(37, 0.15), 0.12, 30)); bpy.context.view_layer.update()
        for o in obs:
            o.parent = root
        for j in range(2):
            keys(root, 'location', (1100, 1440), (-d[j] * 14, d[j] * 28), j)
    sail = Mat('红帆'); n = sail.n('ShaderNodeTexNoise', Vector=sail.n('ShaderNodeTexCoord').outputs['Object'], Scale=3.0, Detail=6.0).outputs[0]; sail.set(sail.out, 'Surface', sail.n('ShaderNodeBsdfPrincipled', Base_Color=sail.mix(n, (0.30, 0.012, 0.010, 1), (0.52, 0.03, 0.018, 1)), Roughness=0.7).outputs[0])
    x, y = -552, -962; J = stand('junk_3mast', (x, y, SEA - 1.0), 62, 2.0)
    for o in J:
        for i, q in enumerate(o.data.materials):
            if q and q.name.split('.')[0] == 'voile':
                o.data.materials[i] = sail.m
    for dx, dy, z in ((13, -15, 3.0), (-13, -15, 3.0)):
        area('帆灯', (x + dx, y + dy, SEA + z), (x, y, SEA + 13), (2.0, 2.0), (1.0, 0.62, 0.34), 5200, 120, neon=False)
    # 趸船：两头翘起的平底船，甲板上三排发射筒架，舷边一圈小灯
    side = [(-25, 2.3), (25, 2.3), (25, 1.3), (19, -1.2), (-19, -1.2), (-25, 1.3)]; quad = [(0, 1, 2, 5), (5, 2, 3, 4)]; V, F = [], []
    for x, y in BARGES:
        n = len(V); V += [(x + a, y + s * 6.5, SEA + z) for s in (-1, 1) for a, z in side]; F += [tuple(n + i for i in q) for q in quad] + [tuple(n + 6 + i for i in q[::-1]) for q in quad] + [(n + i, n + 6 + i, n + 6 + (i + 1) % 6, n + (i + 1) % 6) for i in range(6)]
    link(bpy.data.objects.new('趸船', mesh('趸船', V, F, [solid('趸船', (0.10, 0.085, 0.075), 0.5)], False)))
    link(bpy.data.objects.new('发射架', mesh('发射架', *beams([((x - 20 + 5.1 * i, y + 3.9 * j, SEA + 3.0), (x - 16.6 + 5.1 * i, y + 3.9 * j, SEA + 3.0), 0.72) for x, y in BARGES for i in range(8) for j in (-1, 0, 1)]), [solid('发射架', (0.17, 0.15, 0.13), 0.55, 0.3)], False)))
    P = [(x + a, y + s * 6.4, SEA + 3.1) for x, y in BARGES for a in range(-24, 25, 8) for s in (-1, 1)]; dots('趸船灯', P, np.full(len(P), 0.2), 0.14, 26)


def clouds(lo=(-900, -260, 150), hi=(700, 760, 480)):
    """雨后的低云：缠着塔楼上半截，被城市灯光从下面映亮，随风慢慢飘。真体积，有遮挡：吸收 + 自发光近似云里的多次散射，所以没有噪点。"""
    m = Mat('低云'); M = m.math; p = m.pos(); t = m.n('ShaderNodeValue', {'label': '时间', 'name': '时间'}).outputs[0]; CLOCKS.append(m.m); x, y, z = m.split(p)
    q = m.vec('ADD', p, m.n('ShaderNodeCombineXYZ', X=M('MULTIPLY', t, 3.0), Y=M('MULTIPLY', t, 1.1), Z=M('MULTIPLY', t, -0.5)).outputs[0]); q = m.vec('MULTIPLY', q, (1 / 130, 1 / 130, 1 / 70)); n = m.n('ShaderNodeTexNoise', Vector=q, Scale=1.0, Detail=4.0, Roughness=0.56).outputs[0]
    side = M('MULTIPLY', M('MULTIPLY', m.ramp(x, lo[0], lo[0] + 160, 0, 1), m.ramp(x, hi[0], hi[0] - 160, 0, 1)), M('MULTIPLY', m.ramp(y, lo[1], lo[1] + 130, 0, 1), m.ramp(y, hi[1], hi[1] - 160, 0, 1))); band = M('MULTIPLY', m.ramp(z, lo[2], lo[2] + 95, 0, 1), m.ramp(z, hi[2], hi[2] - 120, 0, 1))
    d = M('MULTIPLY', M('MULTIPLY', m.ramp(n, 0.49, 0.69, 0, 1), CLOUD[0]), M('MULTIPLY', side, band)); glow_ = m.mix(m.ramp(z, 170, 400, 0, 1), (1.0, 0.74, 0.54, 1), (0.34, 0.50, 0.80, 1)); low = m.ramp(z, 170, 400, CLOUD[1], CLOUD[1] * 0.35)
    m.set(m.out, 'Volume', m.n('ShaderNodeAddShader', **{'0': m.n('ShaderNodeVolumeAbsorption', Color=(0, 0, 0, 1), Density=d).outputs[0], '1': m.n('ShaderNodeEmission', Color=glow_, Strength=M('MULTIPLY', d, low)).outputs[0]}).outputs[0]); m.m.cycles.volume_step_rate = 0.12
    v = [(a, b, c) for a in (lo[0], hi[0]) for b in (lo[1], hi[1]) for c in (lo[2], hi[2])]; o = link(bpy.data.objects.new('低云', mesh('低云', v, [(0, 1, 3, 2), (4, 6, 7, 5), (0, 4, 5, 1), (2, 3, 7, 6), (0, 2, 6, 4), (1, 5, 7, 3)], [m.m], False))); o.visible_diffuse = o.visible_shadow = False
    return o


def build():
    """全部城市。旧街占用的地块要等镜头离开街道（800 帧）才出现原来的楼。"""
    with into('中环街区') as late:
        pass
    with into('城市') as c:
        out = buildings(); dressing(out); marks = landmarks(); terrain(); roof_signs(); craft()
    with into('低云') as sky:
        clouds()
    for x in (out['街区'], *marks['chater']):
        c.objects.unlink(x); late.objects.link(x)
    shown(c, 396, 1440); shown(late, 800, 1440); shown(sky, 396, 1062)  # 转向维港以后低云在身后，不用再算
