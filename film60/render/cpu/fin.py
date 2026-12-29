"""收尾：抹平灯管毛刺 → 画雨丝 → 辉光、AgX、逐帧曝光（工程里原来的合成器）→ 16 位 PNG。
用法：FILM60_CPU=工作目录 FILM60_LIBS=后期虚拟环境的 site-packages  /opt/film60/venv/bin/python fin.py 帧段
"""
import argparse
import os
import sys
import time
from pathlib import Path

import bpy

sys.path.insert(0, str(Path(__file__).resolve().parent)); sys.path.append(os.environ['FILM60_LIBS'])
a = argparse.ArgumentParser(); a.add_argument('frames', nargs='?', default='1:1440'); a.add_argument('--threads', type=int, default=os.cpu_count()); a.add_argument('--rain', type=float, default=.7); o = a.parse_args()
os.environ['OMP_NUM_THREADS'] = str(o.threads); os.environ['OMP_WAIT_POLICY'] = 'PASSIVE'
from lib import *  # noqa: E402,F403

LIN, OUT = WORK / 'lin', WORK / 'png'; OUT.mkdir(exist_ok=True); F = []; W, H = 1280, 720; rain = Rain(o.rain)
for p in o.frames.split(','):
    q = [int(v) for v in p.split(':')]; F += range(q[0], q[1] + 1) if len(q) > 1 else q
bpy.ops.wm.open_mainfile(filepath=str(WORK / 'comp.blend')); S = bpy.context.scene; R = S.render; I = bpy.data.images.new('入', W, H, float_buffer=True, alpha=False); S.compositing_node_group.nodes['帧入'].image = I; R.threads_mode, R.threads = 'FIXED', o.threads; buf = np.ones((H, W, 4), f32)
left = [f for f in F if not (OUT / f'{f:04d}.png').exists()]
n0 = len(left)
while left:
    if n0 - len(left) >= 60:  # 合成器每帧会漏几 MB 内存，做满 60 帧就把自己重启一次
        os.execv(sys.executable, [sys.executable] + sys.argv)
    f = next((k for k in left if (LIN / f'{k:04d}.lz').exists()), None)
    if f is None:
        time.sleep(6); continue
    left.remove(f); t = time.time(); x = straighten(get(LIN / f'{f:04d}.lz'), tubes(WORK / 'raw', WORK / 'clean', f)); n = rain.draw(x, depth(WORK / 'raw', WORK / 'clean', f), f)
    buf[..., :3] = x[::-1]; I.pixels.foreach_set(buf.ravel()); I.update(); S.frame_set(f); R.filepath = str(OUT / f'.{f:04d}.png'); bpy.ops.render.render(write_still=True); os.replace(R.filepath, OUT / f'{f:04d}.png'); print(f'帧 {f}  {time.time() - t:.1f} 秒  雨丝 {n} 条', flush=True)
