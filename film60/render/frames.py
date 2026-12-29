"""在显卡上渲染成片的帧，由 render_autodl.sh 调用；断了重跑会接着渲。

每帧先写到临时名，完整了才改名，所以目录里的 0001.png 一定是渲完的。
多个进程同开时按帧号取模分工：--worker 0/2 渲偶数帧，--worker 1/2 渲奇数帧。

用法：blender -b --factory-startup --python render/frames.py -- --blend 工程 --out 目录 [--frames 1:1440] [--res 3840x2160] [--samples 128]
退出码：0 渲完；3 没有可用的显卡；4 目录里的帧是用别的设置渲的；5 帧没写完整，多半是磁盘满了。
"""
import argparse
import json
import os
import shutil
import subprocess
import sys
import time
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import bpy

sys.path.insert(0, str(Path(__file__).resolve().parent))
from progress import END, boost, clash, recipe, spans, whole

HOME = Path(__file__).resolve().parents[1]


def gpu(kind):
    """打开这种计算方式的全部显卡，返回卡名。"""
    P = bpy.context.preferences.addons['cycles'].preferences
    try:
        P.compute_device_type = kind
    except TypeError:
        return []
    P.refresh_devices()
    for d in P.devices:
        d.use = d.type == kind
    return [d.name for d in P.devices if d.use]


def settle(p, q, size):
    """核对渲好的帧，压小，再改成正式名字；没写完整返回 False。

    16 位里最低的几位只是噪点，占地方又压不动。留 10 位，和成片的位深一样，文件小一半左右，AutoDL 默认的 50 GB 数据盘才装得下。
    """
    if not whole(p, *size):
        return False
    s = p.with_name('小' + p.name)
    if size[2] == 16 and shutil.which('ffmpeg') and subprocess.run(['ffmpeg', '-v', 'error', '-y', '-i', str(p), '-vf', 'format=gbrp10le,format=rgb48be', '-pred', 'sub', '-compression_level', '6', str(s)]).returncode == 0 and whole(s, *size):
        os.replace(s, p)
    os.replace(p, q); return True


def main():
    a = argparse.ArgumentParser(); a.add_argument('--blend', default=str(HOME / 'out/film60.blend')); a.add_argument('--out', required=True); a.add_argument('--frames', default=f'1:{END}'); a.add_argument('--res', default='3840x2160'); a.add_argument('--samples', type=int, default=128); a.add_argument('--noise', type=float, default=0.01, help='自适应采样的噪声门槛，越小越干净越慢')
    a.add_argument('--bits', type=int, default=16, choices=(8, 16)); a.add_argument('--device', default='OPTIX', choices=('OPTIX', 'CUDA', 'CPU')); a.add_argument('--worker', default='0/1'); a.add_argument('--threads', type=int, default=0); a.add_argument('--keep', type=int, default=1, help='相邻帧之间把没变的网格留在显存里'); a.add_argument('--log')
    o = a.parse_args(sys.argv[sys.argv.index('--') + 1:] if '--' in sys.argv else sys.argv[1:]); W, H = map(int, o.res.split('x')); k, n = map(int, o.worker.split('/')); out = Path(o.out).resolve(); out.mkdir(parents=True, exist_ok=True); tmp = out / '.tmp'; tmp.mkdir(exist_ok=True)
    blend = Path(o.blend).resolve(); o.blend = str(blend); want = recipe(o); bad = clash(out, want); rec = out / 'settings.json'
    if bad:
        print(bad, flush=True); sys.exit(4)
    if k == 0 and not rec.exists():
        rec.write_text(json.dumps(want), 'utf-8')
    todo = [f for f in spans(o.frames) if f % n == k and not whole(out / f'{f:04d}.png', W, H, o.bits)]
    if not todo:
        print('这一份没有要渲的帧', flush=True); return
    if o.device != 'CPU':
        cards = gpu(o.device)
        if not cards:
            print(f'找不到可用的 {o.device} 显卡', flush=True); sys.exit(3)
        print(f'{o.device}：{"、".join(cards)}', flush=True)
    t = time.time(); bpy.ops.wm.open_mainfile(filepath=str(blend)); S = bpy.context.scene; C, R = S.cycles, S.render; print(f'读入工程 {time.time() - t:.0f} 秒，要渲 {len(todo)} 帧', flush=True)
    R.resolution_x, R.resolution_y, R.resolution_percentage = W, H, 100; R.use_border = False; R.use_persistent_data = bool(o.keep); R.compositor_device = 'CPU'  # 合成走 CPU：显卡合成要有图形接口，容器里不一定有
    C.device = 'CPU' if o.device == 'CPU' else 'GPU'; C.adaptive_threshold, C.denoising_use_gpu = o.noise, o.device != 'CPU'; C.use_auto_tile = False  # 显存够，整张一次渲
    m = R.image_settings; m.file_format, m.color_mode, m.color_depth, m.compression = 'PNG', 'RGB', str(o.bits), 15 if o.bits == 8 else 0  # 16 位的下面另压
    if o.threads:
        R.threads_mode, R.threads = 'FIXED', o.threads
    jobs, tidy = [], ThreadPoolExecutor(1)  # 压文件放在后台，不耽误渲下一帧
    # 常驻数据时只改采样数不会生效，一直用第一帧的；update_tag 让每一帧都读到自己的采样数
    for i, f in enumerate(todo):
        t = time.time(); p, q = tmp / f'{k}_{f:04d}.png', out / f'{f:04d}.png'; R.filepath = str(p); C.samples = o.samples * boost(f); S.update_tag(); S.frame_set(f); bpy.ops.render.render(write_still=True); t = time.time() - t
        jobs.append((f, i, t, q, tidy.submit(settle, p, q, (W, H, o.bits))))
        while len(jobs) > 2 or jobs and i == len(todo) - 1:
            f_, i_, t_, q_, job = jobs.pop(0)
            if not job.result():
                print(f'帧 {f_} 没写完整，多半是磁盘满了', flush=True); sys.exit(5)
            mb = q_.stat().st_size / 1e6; print(f'帧 {f_}  {t_:.1f} 秒  {mb:.1f} MB  （这一份 {i_ + 1}/{len(todo)}）', flush=True)
            if o.log:
                with open(o.log, 'a', encoding='utf-8') as g:
                    g.write(f'{time.time():.0f} {k} {f_} {t_:.2f} {mb:.2f}\n')


main()
