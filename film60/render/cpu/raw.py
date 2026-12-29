"""省时渲染：每帧每个像素只打 1 到 3 条光线，不降噪，连同反照率、法线、深度、物体编号一起存下来，交给 den.py 跨帧累积。
景深、动态模糊、雨丝都不在这里算，后面补。
  完整层：python raw.py 帧段 工作目录
  干净层：python raw.py 帧段 工作目录 --clean     没有雾和灯光，只有自发光和几何，高楼那一段（748–1080 帧）合成用
帧段写法：1:192,300 或 765:1063:3（隔帧）或 720:73:-1（倒着渲）。已经有的帧会跳过，断了重跑同一条命令就行。
"""
import argparse
import os
import sys
import time
from pathlib import Path

import bpy

BLEND = Path(__file__).resolve().parents[2] / 'out/film60.blend'


def spans(text):
    out = []
    for p in text.split(','):
        q = [int(v) for v in p.split(':')]; out += range(q[0], q[1] + (1 if len(q) < 3 or q[2] > 0 else -1), *q[2:]) if len(q) > 1 else q
    return out


def movers(S):
    """会动的物体各有一个编号（车 1 起、渡轮接着排），跨帧对齐时各按各的位移走；海面 100，烟花 200，其余 0。"""
    r = {x.name: x for x in S.objects if x.type == 'EMPTY' and x.name.split('.')[0] in ('巴士', '的士', '小巴', '货车', '小轮') or x.name == '货车' and x.type == 'MESH'}; roots = [r[k] for k in sorted(r)]
    for i, o in enumerate(roots, 1):
        for x in [o, *o.children_recursive]:
            x.pass_index = i
    for x in S.objects:
        if x.name.split('.')[0] in ('烟花', '电火花', '硝烟'):
            x.pass_index = 200
        if x.name in ('海', '海面'):
            x.pass_index = 100
    return roots


def foggy(x):
    return x.type == 'MESH' and any(m and m.node_tree and any(n.type.startswith('VOLUME') or n.type == 'PRINCIPLED_VOLUME' for n in m.node_tree.nodes) for m in x.data.materials)


def main():
    a = argparse.ArgumentParser(); a.add_argument('frames'); a.add_argument('work'); a.add_argument('--clean', action='store_true'); a.add_argument('--threads', type=int, default=os.cpu_count()); o = a.parse_args()
    tmp, done = Path(o.work) / ('exr_clean' if o.clean else 'exr'), Path(o.work) / ('clean' if o.clean else 'raw'); tmp.mkdir(parents=True, exist_ok=True)
    bpy.ops.wm.open_mainfile(filepath=str(BLEND)); S = bpy.context.scene; C, R, V = S.cycles, S.render, S.view_layers[0]
    R.resolution_x, R.resolution_y, R.resolution_percentage = 1280, 720, 100; R.use_persistent_data = True; C.device = 'CPU'; R.threads_mode, R.threads = 'FIXED', o.threads; C.use_auto_tile = False; C.use_denoising = False; C.use_adaptive_sampling = False; R.use_compositing = False
    C.volume_biased = True; C.volume_step_rate = 1; C.sampling_pattern = 'BLUE_NOISE'; C.use_animated_seed = True; S.camera.data.dof.use_dof = False; R.use_motion_blur = False; V.use_pass_z = V.use_pass_object_index = True; V.cycles.denoising_store_passes = True
    for x in S.objects:
        if x.name.startswith('雨') and x.type == 'MESH' or o.clean and (x.type == 'LIGHT' or foggy(x)):
            x.animation_data_clear(); x.hide_render = True
    if o.clean:
        C.max_bounces = 0; V.use_pass_emit = True
    movers(S); im = R.image_settings; im.media_type = 'MULTI_LAYER_IMAGE'; im.file_format = 'OPEN_EXR_MULTILAYER'; im.color_depth = '16'; im.exr_codec = 'ZIP'
    rays = lambda f: 4 if o.clean else 3 if 192 <= f <= 212 or f >= 1153 else 1  # 通电那一刻和烟花每帧都变，没法靠前后帧，多打几条
    for f in spans(o.frames):
        p, q, z = tmp / f'.{f:04d}_{os.getpid()}.exr', tmp / f'{f:04d}.exr', done / f'{f:04d}.fz'
        if q.exists() or z.exists():
            continue
        t = time.time(); C.samples = rays(f); S.update_tag(); S.frame_set(f); R.filepath = str(p); bpy.ops.render.render(write_still=True)
        p.unlink() if q.exists() or z.exists() else os.replace(p, q)  # 两个进程碰头时可能同时渲同一帧：各写各的临时文件，先渲好的算数
        print(f'帧 {f}  {time.time() - t:.1f} 秒', flush=True)


if __name__ == '__main__':
    main()
