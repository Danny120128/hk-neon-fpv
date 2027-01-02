"""穿模检查：沿整条镜头路径量到最近物体的距离，并确认镜头从不钻进楼里。

用法：python scene/clearance.py [out/film60.blend]。有问题时退出码为 1。
"""
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import bpy
import numpy as np
from mathutils import Vector

from camera import track

SKIP = ('雾域', '低云', '电火花', '雨', '雨丝', '硝烟', '烟花', '海', '船灯', '路灯', '岸灯')
NEED = lambda f: 0.16 if f < 400 else 0.45 if f < 735 else 6.0  # 各段要留的最小净空（米）


def windows(x):
    """物体在哪些帧参与渲染：返回长度 1441 的布尔表。"""
    ad = x.animation_data; fc = None
    if ad and ad.action and ad.action_slot:
        for l in ad.action.layers:
            for s in l.strips:
                bag = s.channelbag(ad.action_slot); fc = (bag and bag.fcurves.find('hide_render')) or fc
    return np.array([not (fc.evaluate(f) > 0.5 if fc else x.hide_render) for f in range(1441)])


def moving(x):
    while x:
        ad = x.animation_data
        if ad and ad.action and any(fc.data_path == 'location' for l in ad.action.layers for s in l.strips for b in s.channelbags for fc in b.fcurves):
            return True
        x = x.parent
    return False


def main():
    a = sys.argv[sys.argv.index('--') + 1:] if '--' in sys.argv else sys.argv[1:]; p = a[0] if a else str(Path(__file__).resolve().parents[1] / 'out/film60.blend'); bpy.ops.wm.open_mainfile(filepath=str(Path(p).resolve())); S = bpy.context.scene; P = np.concatenate([np.zeros((1, 3)), track()['pos']]); ad = S.camera.animation_data
    fcs = [ad.action.layers[0].strips[0].channelbag(ad.action_slot).fcurves.find('location', index=j) for j in range(3)]; off = max(abs(fcs[j].evaluate(f) - P[f, j]) for f in range(1, 1441, 7) for j in range(3))
    if off > 0.01:
        print(f'注意：工程里的镜头和 camera.py 差 {off:.2f} 米，下面按 camera.py 量；改过路径要重新 build')
    best, who = np.full(1441, 1e9), [''] * 1441; still, moved, cache = [], [], {}
    for x in S.objects:
        if x.type == 'MESH' and len(x.data.polygons) and x.name.split('.')[0] not in SKIP:
            (moved if moving(x) else still).append(x)

    def measure(x, frames):
        m = x.matrix_world; b = np.array([m @ Vector(c) for c in x.bound_box]); lo, hi = b.min(0), b.max(0); r = np.array([max(1.5, 1.4 * NEED(f)) for f in frames])[:, None]; near = ((P[frames] > lo - r) & (P[frames] < hi + r)).all(1)
        if near.any():
            inv = m.inverted_safe()
            for f in np.asarray(frames)[near]:
                ok, q, _, _ = x.closest_point_on_mesh(inv @ Vector(P[f])); d = (m @ q - Vector(P[f])).length if ok else 1e9
                if d < best[f]:
                    best[f], who[f] = d, x.name
    for x in still:
        k = x.animation_data.action.name if x.animation_data and x.animation_data.action else x.hide_render; on = cache.get(k)
        if on is None:
            on = cache[k] = windows(x)
        fr = np.flatnonzero(on); fr = fr[fr > 0]
        if len(fr):
            measure(x, fr)
    for f in range(380, 740, 3):  # 车在动，逐帧摆好再量
        S.frame_set(f)
        for x in moved:
            if not x.hide_render:
                measure(x, np.array([f]))
    bad = [f for f in range(1, 1441) if best[f] < NEED(f)]; inside = []
    for x in still:  # 头顶上还有同一栋楼，就是钻进去了
        if x.name.split('.')[0] in ('城市', '近楼', '街区', '中环西', '西九龙', '真楼', 'court', 'plaza', 'hkcec', 'ifc1', 'ifc2', 'icc', 'hsbc', 'ckc', 'chater', 'georges', 'stanchart') or '中银' in str([m.name for m in x.data.materials if m]):
            on = windows(x); inv = x.matrix_world.inverted_safe()
            for f in range(396, 1441, 2):
                if on[f] and x.ray_cast(inv @ Vector(P[f]), (inv.to_3x3() @ Vector((0, 0, 1))).normalized())[0]:
                    inside.append((f, x.name))
    for a, b in ((1, 288), (289, 410), (411, 720), (721, 1152), (1153, 1440)):
        i = a + int(np.argmin(best[a:b + 1])); print(f'帧 {a}–{b}：最近 {best[i]:.2f} 米（帧 {i}，{who[i]}）')
    runs = []
    for f in bad:
        if runs and f - runs[-1][1] <= 3 and who[f] == runs[-1][2]:
            runs[-1][1] = f; runs[-1][3] = min(runs[-1][3], best[f])
        else:
            runs.append([f, f, who[f], best[f]])
    for a, b, n, d in runs:
        print(f'✘ 帧 {a}–{b} 离 {n} 只有 {d:.2f} 米')
    names = sorted({n for _, n in inside})
    for n in names:
        fs = [f for f, m in inside if m == n]; print(f'✘ 帧 {min(fs)}–{max(fs)} 在 {n} 里面（{len(fs)} 次）')
    print('✔ 全程无穿模' if not runs and not names else f'✘ 共 {len(runs)} 段过近、{len(names)} 处穿楼'); sys.exit(bool(runs or names))


if __name__ == '__main__':
    main()
