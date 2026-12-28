"""画面气质随时间的变化：曝光、辉光、雾、动态模糊、淡出。

通电一刻：曝光在 193–196 帧顶起约 1.3 档再回落，辉光同步放大；其余时间曝光不动，靠灯本身拉开明暗。
最后 3 秒用曝光收光，最亮的灯和烟花最后才灭。
"""
import numpy as np
from kit import *
from timeline import END, FADE, ON

BASE = 0.30
SURGE = [(ON - 1, 0.0), (ON, 0.80), (ON + 1, 1.25), (ON + 2, 1.00), (ON + 3, 0.50), (ON + 4, 0.38), (ON + 7, 0.20), (ON + 14, 0.0), (ON + 21, 0.0)]
GLARE = [(1, 0.16), (ON - 1, 0.16), (ON, 0.32), (ON + 1, 0.44), (ON + 3, 0.42), (ON + 7, 0.28), (ON + 16, 0.20), (ON + 32, 0.16), (1150, 0.16), (1235, 0.24), (END, 0.24)]
FOG = [(1, 0.0050), (192, 0.0050), (200, 0.0036), (288, 0.0032), (400, 0.0012), (700, 0.0012), (840, 0.0008), (1000, 0.0005), (1150, 0.00025), (END, 0.0002)]
LEVEL = [(1, 0.0), (700, 0.0), (840, 0.15), (1150, 0.15), (END, 0.15)]  # 高空远景比街上暗，略提一点


def exposure(f):
    f = np.asarray(f, float); t = np.clip((f - FADE) / (END - FADE), 0, 1); k = (1 - t * t * (3 - 2 * t)) ** 2
    curve = lambda K: np.interp(f, *zip(*K))
    return BASE + curve(SURGE) * ((f >= ON - 1) & (f <= ON + 21)) + curve(LEVEL) + np.log2(np.maximum(k, 1e-5))


def apply(samples=32, res='1280x720', blur=True):
    render_setup(samples, res); f = np.arange(1, END + 1); keys(S, 'view_settings.exposure', f, exposure(f))
    g = S.compositing_node_group; i = list(g.nodes['辉光'].inputs).index(g.nodes['辉光'].inputs['Strength']); keys(g, f'nodes["辉光"].inputs[{i}].default_value', *zip(*GLARE))
    x = fog((-6500, -6500, -20), (6500, 3200, 900), FOG[0][1]); t = x.data.materials[0].node_tree; n = next(n for n in t.nodes if n.type == 'VOLUME_SCATTER'); keys(t, f'nodes["{n.name}"].inputs[{list(n.inputs).index(n.inputs["Density"])}].default_value', *zip(*FOG))
    night((0.0008, 0.0012, 0.0024, 1)); S.cycles.use_animated_seed = True
    S.render.use_motion_blur = blur; S.render.motion_blur_shutter = 0.16; S.render.motion_blur_position = 'START'  # 约 58 度快门，运动只带一点拖影
    S.frame_start, S.frame_end = 1, END; S.render.fps = 24
