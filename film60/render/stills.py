"""从工程文件里渲染指定的帧（CPU）。默认出 5 张审核定格：1280×720、32 采样、降噪。

用法：python render/stills.py [--blend out/film60.blend] [--out previews] [--frames 120,196] [--res 1280x720] [--samples 32]
"""
import argparse
import sys
import time
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'scene'))
import bpy
from timeline import END, STILLS

HOME = Path(__file__).resolve().parents[1]


def main():
    a = argparse.ArgumentParser(); a.add_argument('--blend', default=str(HOME / 'out/film60.blend')); a.add_argument('--out', default=str(HOME / 'previews')); a.add_argument('--frames', help='逗号分隔，或 起:止:步长；不写就是 5 张定格'); a.add_argument('--res', default='1280x720'); a.add_argument('--samples', type=int, default=32); a.add_argument('--threads', type=int, default=0); a.add_argument('--prefix', default='f')
    o = a.parse_args(sys.argv[sys.argv.index('--') + 1:] if '--' in sys.argv else sys.argv[1:]); names = {f: n for n, f in STILLS.items()}
    if not o.frames:
        frames = list(names)
    else:
        frames = [f for p in o.frames.split(',') for f in (range(*[int(q) + (i == 1) for i, q in enumerate(p.split(':'))]) if ':' in p else [int(p)])]
    if len(frames) > 120 or any(not 1 <= f <= END for f in frames):
        sys.exit('这里只渲抽样帧（最多 120 张，1–1440）。整片在 GPU 服务器上渲。')
    t = time.time(); bpy.ops.wm.open_mainfile(filepath=str(Path(o.blend).resolve())); S = bpy.context.scene; print(f'读入 {time.time() - t:.0f} 秒', flush=True)
    S.render.resolution_x, S.render.resolution_y = map(int, o.res.split('x')); S.render.resolution_percentage = 100; S.cycles.samples = o.samples; S.cycles.device = 'CPU'; S.render.image_settings.file_format = 'PNG'; S.render.use_persistent_data = False
    if o.threads:
        S.render.threads_mode, S.render.threads = 'FIXED', o.threads
    Path(o.out).mkdir(parents=True, exist_ok=True)
    for f in frames:
        t = time.time(); S.frame_set(f); p = Path(o.out).resolve() / f'{names[f] if not o.frames else f"{o.prefix}{f:04d}"}.png'; S.render.filepath = str(p); bpy.ops.render.render(write_still=True); print(f'帧 {f} → {p.name}，{time.time() - t:.0f} 秒', flush=True)


if __name__ == '__main__':
    main()
