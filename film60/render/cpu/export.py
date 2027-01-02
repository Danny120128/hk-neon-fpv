"""把后期要用的东西从工程里导出来：机位、车船位置、灯光、对焦、雨丝，以及只剩合成器的小工程。
用法：/opt/film60/venv/bin/python film60/render/cpu/export.py 工作目录
"""
import sys
from pathlib import Path

import bpy
import numpy as np

HERE = Path(__file__).resolve().parent
FILM = HERE.parents[1]
sys.path[:0] = [str(HERE), str(FILM / 'scene')]
import camera  # noqa: E402
from raw import movers  # noqa: E402

OUT = Path(sys.argv[1]).resolve(); OUT.mkdir(parents=True, exist_ok=True)
W, H, END = 1280, 720, 1440
bpy.ops.wm.open_mainfile(filepath=str(FILM / 'out/film60.blend')); S = bpy.context.scene
roots = movers(S); follow = bpy.data.objects['雨·跟随']; drops = next(o for o in S.objects if o.name.startswith('雨') and o.type == 'MESH'); lamps = [o for o in S.objects if o.type == 'LIGHT']
cam, lens, move, rain = np.zeros((END + 1, 4, 4)), np.zeros(END + 1), np.zeros((END + 1, len(roots), 4, 4)), np.zeros((END + 1, 3))
E, P, on = np.zeros((END + 1, len(lamps), 3), np.float32), np.zeros((END + 1, len(lamps), 3), np.float32), np.zeros(END + 1, bool)
for f in range(1, END + 1):
    S.frame_set(f); cam[f] = np.array(S.camera.matrix_world); lens[f] = S.camera.data.lens; rain[f] = follow.matrix_world.translation; on[f] = not drops.hide_render
    for i, r in enumerate(roots):
        move[f, i] = np.array(r.matrix_world)
    if on[f]:  # 灯只用来给雨丝打光
        for i, o in enumerate(lamps):
            if not o.hide_render:
                E[f, i] = o.data.color; E[f, i] *= o.data.energy; P[f, i] = o.matrix_world.translation
np.savez(OUT / 'meta.npz', cam=cam, lens=lens, roots=move, names=[r.name for r in roots], rain=rain)
np.savez_compressed(OUT / 'lights.npz', E=E, P=P, N=np.array([-np.array(o.matrix_world)[:3, 2] for o in lamps], np.float32), area=np.array([o.data.type == 'AREA' for o in lamps], np.float32), rain=on, names=[o.name for o in lamps])
v = np.zeros(len(drops.data.vertices) * 3, np.float32); drops.data.vertices.foreach_get('co', v); np.savez(OUT / 'rain.npz', co=v.reshape(-1, 3), kids=np.array([x.location[:] for x in follow.children]))
k = camera.track(); f = k['frame'].astype(int); o = {}
for n in ('focus', 'stop'):
    o[n] = np.zeros(END + 1); o[n][f] = k[n]
np.savez(OUT / 'focus.npz', **o)

# 只留合成器：把“渲染层”换成一张图，辉光、AgX 和逐帧曝光照旧
bpy.data.batch_remove([x for x in S.objects if x != S.camera]); g = S.compositing_node_group; src = next(n for n in g.nodes if n.type == 'R_LAYERS')
im = g.nodes.new('CompositorNodeImage'); im.name = '帧入'; im.image = bpy.data.images.new('帧', W, H, float_buffer=True, alpha=False)
for l in [l for l in g.links if l.from_node == src]:
    g.links.new(im.outputs['Image'], l.to_socket)
g.nodes.remove(src); R = S.render; R.resolution_x, R.resolution_y, R.resolution_percentage = W, H, 100; R.use_compositing = True; R.compositor_device = 'CPU'; R.use_motion_blur = False; S.cycles.samples = 1
m = R.image_settings; m.file_format, m.color_mode, m.color_depth, m.compression = 'PNG', 'RGB', '16', 10
for _ in range(4):
    bpy.data.orphans_purge(do_local_ids=True, do_linked_ids=True, do_recursive=True)
bpy.ops.wm.save_as_mainfile(filepath=str(OUT / 'comp.blend'), compress=True); print('导出完成', OUT)
