"""画面气质随时间的变化：曝光、辉光、雾、动态模糊、淡出。

通电一刻：曝光在 193–196 帧顶起约 1.5 档再回落，辉光同步放大；其余时间曝光不动，靠灯本身拉开明暗。
维港一幕辉光开得最大、铺得最宽，烟花才有真实的光晕。
最后 3 秒用曝光收光，最亮的灯和烟花最后才灭。
"""
import numpy as np
from kit import *
from timeline import END, FADE, ON

LOOK = 'AgX - High Contrast'
LEVEL = [(1, 0.30), (ON - 1, 0.30), (ON, -0.35), (288, -0.35), (400, -0.30), (700, -0.25), (840, 0.0), (1150, 0.0), (1235, 0.10), (END, 0.10)]  # 各幕的底子：街上灯多，压低才黑得下去
SURGE = [(ON - 1, 0.0), (ON, 1.0), (ON + 1, 1.55), (ON + 2, 0.95), (ON + 3, 0.30), (ON + 4, 0.14), (ON + 7, 0.0), (ON + 21, 0.0)]
GLARE = [(1, 0.16), (ON - 1, 0.16), (ON, 0.34), (ON + 1, 0.44), (ON + 2, 0.40), (ON + 3, 0.30), (ON + 7, 0.24), (ON + 16, 0.19), (ON + 32, 0.16), (721, 0.16), (840, 1.2), (1150, 1.2), (1235, 3.0), (END, 3.0)]
SPREAD = [(1, 0.55), (721, 0.55), (840, 0.80), (END, 0.80)]  # 辉光半径，铺宽了要配更大的强度
FOG = [(1, 0.0050), (192, 0.0050), (197, 0.0030), (210, 0.0022), (288, 0.0020), (400, 0.0011), (700, 0.0012), (840, 0.0008), (1000, 0.0005), (1150, 0.00025), (END, 0.0002)]


def exposure(f):
    f = np.asarray(f, float); t = np.clip((f - FADE) / (END - FADE), 0, 1); k = (1 - t * t * (3 - 2 * t)) ** 2
    curve = lambda K: np.interp(f, *zip(*K))
    return curve(SURGE) * ((f >= ON - 1) & (f <= ON + 21)) + curve(LEVEL) + np.log2(np.maximum(k, 1e-5))


def apply(samples=32, res='1280x720', blur=True):
    render_setup(samples, res); S.view_settings.look = LOOK; f = np.arange(1, END + 1); keys(S, 'view_settings.exposure', f, exposure(f))
    g = S.compositing_node_group; names = [i.name for i in g.nodes['辉光'].inputs]
    for name, K in (('Strength', GLARE), ('Size', SPREAD)):
        keys(g, f'nodes["辉光"].inputs[{names.index(name)}].default_value', *zip(*K))
    x = fog((-6500, -6500, -20), (6500, 3200, 900), FOG[0][1]); t = x.data.materials[0].node_tree; n = next(n for n in t.nodes if n.type == 'VOLUME_SCATTER'); keys(t, f'nodes["{n.name}"].inputs[{list(n.inputs).index(n.inputs["Density"])}].default_value', *zip(*FOG))
    night((0.0008, 0.0012, 0.0024, 1)); S.cycles.use_animated_seed = True
    S.render.use_motion_blur = blur; S.render.motion_blur_shutter = 0.16; S.render.motion_blur_position = 'START'  # 约 58 度快门，运动只带一点拖影
    S.frame_start, S.frame_end = 1, END; S.render.fps = 24
