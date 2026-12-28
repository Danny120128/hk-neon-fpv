"""组装整部片：小巷 → 旧街 → 中环 → 维港，一个世界、一条镜头。

用法：python scene/build.py --out out/film60.blend [--only alley,street,city,fireworks] [--pack]
官方版 Blender：blender -b --factory-startup --python scene/build.py -- --pack
"""
import argparse
import sys
import time
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import numpy as np

import camera as rig
import look
from kit import *
from timeline import ON
from world import street as at


def stage(name, module, M, first, last):
    """一个片场：用自己的坐标搭好，再整体摆进世界；只在 first–last 帧出现。"""
    t = time.time(); root = link(bpy.data.objects.new(name + '·原点', None)); SET[0] = root
    with into(name) as c:
        module.build(); hang(c, root)
    root.matrix_world = M; SET[0] = None; shown(c, first, last); print(f'{name} {time.time() - t:.1f} 秒，{len(c.objects)} 个物体', flush=True)


def frames():
    """街道、小巷各自坐标系摆进世界的矩阵。街道：x 向右、y 沿街；小巷：y 朝巷口。"""
    p, q = at(0, 0, 0), at(rig.ALLEY_U, 66, 0); d, n = at(1, 0, 0) - p, at(0, 1, 0) - p
    return Matrix(((-n[0], d[0], 0, p[0]), (-n[1], d[1], 0, p[1]), (0, 0, 1, 0), (0, 0, 0, 1))), Matrix(((-d[0], -n[0], 0, q[0]), (-d[1], -n[1], 0, q[1]), (0, 0, 1, 0), (0, 0, 0, 1)))


def main():
    a = argparse.ArgumentParser(); a.add_argument('--out', default=str(ASSETS.parent / 'out/film60.blend')); a.add_argument('--only', default='street,alley,city,fireworks'); a.add_argument('--pack', action='store_true'); a.add_argument('--samples', type=int, default=32); a.add_argument('--res', default='1280x720')
    o = a.parse_args(sys.argv[sys.argv.index('--') + 1:] if '--' in sys.argv else sys.argv[1:]); t0 = time.time(); want = o.only.split(','); st, al = frames()
    if 'street' in want:
        import street; stage('街', street, st, 1, 799)
    if 'alley' in want:
        import alley; stage('巷', alley, al, 1, 452)
    if 'city' in want:
        import city; city.build()
    if 'fireworks' in want:
        import fireworks
        with into('烟花') as c:
            fireworks.build()
        shown(c, 1150, 1440)
    cam, k = rig.apply()
    if 'street' in want or 'alley' in want:
        import weather; P = {i + 1: p for i, p in enumerate(k['pos'])}
        with into('雨'):
            weather.rain(P, 1, 780, 9)
    clock(); mains_on(ON + 5); look.apply(o.samples, o.res); Path(o.out).parent.mkdir(parents=True, exist_ok=True)
    bpy.data.orphans_purge(do_recursive=True)
    if o.pack:
        bpy.ops.file.pack_all()
    bpy.context.preferences.filepaths.save_version = 0  # 不留 .blend1 备份，一个就 400 多 MB
    bpy.ops.wm.save_as_mainfile(filepath=str(Path(o.out).resolve()), compress=o.pack)
    tri = sum(sum(len(p.vertices) - 2 for p in x.data.polygons[:1]) * len(x.data.polygons) for x in S.objects if x.type == 'MESH' and len(x.data.polygons)); print(f'完成 {time.time() - t0:.0f} 秒：{len(S.objects)} 个物体、{sum(x.type == "LIGHT" for x in S.objects)} 盏灯、约 {tri / 1e6:.1f} 百万三角形，{Path(o.out).stat().st_size / 1e6:.0f} MB')


if __name__ == '__main__':
    main()
