#!/usr/bin/env python3
"""把要加工的模型处理成能直接用的 cache/models/<id>/ready.glb；fetch.py 之后跑一次，已经处理过的会跳过。

  python film60/assets/prep.py [--force]

central_towers：原作把汇丰、渣打、遮打大厦、圣佐治大厦各自弯成一段圆弧。弯折时柱线变成同心圆，
所以能反算：到圆心的距离还原成水平位置，转过的角度还原成高度。圆心由顶点到圆心距离的集中程度拟合得出；
渣打、遮打、圣佐治的总角度正好是 120、90、90 度，说明就是原作用的弯折参数。
"""
import contextlib, io, math, sys, time
from pathlib import Path
import bpy
import numpy as np

MODELS = Path(__file__).resolve().parent / 'cache' / 'models'
GROUND = 922.01  # 原作地面高度，也是弯折的起点
# 名字: (墙身物体名前缀, 玻璃物体名前缀, 弯折所在的轴, 圆心, 高度 m；高度是约数，只用来定比例)
TOWERS = {
    'hsbc': ('Shape7612', 'Mesh92', 1, 164.72, 178.8),
    'stanchart': ('Layer:3', 'Shape122', 1, 256.39, 185.0),
    'chater': ('Object07', 'Mesh13', 0, -1105.59, 134.5),
    'georges': ('Shape01', 'Mesh05', 0, -1230.18, 92.0),
}


def quiet(f, **k):
    with contextlib.redirect_stdout(io.StringIO()):
        f(**k)


def world(ob):
    a = np.empty(len(ob.data.vertices) * 3, 'f')
    ob.data.vertices.foreach_get('co', a)
    m = np.array(ob.matrix_world)
    return (a.reshape(-1, 3) @ m[:3, :3].T + m[:3, 3]).astype('f8')


def triangles(me):
    me.calc_loop_triangles()
    q = np.empty(len(me.loop_triangles) * 3, 'i')
    me.loop_triangles.foreach_get('vertices', q)
    return q.reshape(-1, 3)


def central_towers(src, dst):
    bpy.ops.wm.read_factory_settings(use_empty=True)
    quiet(bpy.ops.import_scene.gltf, filepath=str(src))
    bpy.context.view_layer.update()
    old = [o for o in bpy.context.scene.objects if o.type == 'MESH']
    mats = [bpy.data.materials.new(n) for n in ('墙身', '玻璃')]
    made = []
    for n, (wall, glass, ax, uc, real) in TOWERS.items():
        vs, fs, mi, off = [], [], [], 0
        for ob in old:
            if ob.name.startswith((wall, glass)):
                v, f = world(ob), triangles(ob.data)
                vs.append(v); fs.append(f + off); mi.append(np.full(len(f), int(ob.name.startswith(glass)))); off += len(v)
        p, f, mi = np.concatenate(vs), np.concatenate(fs), np.concatenate(mi)
        side = np.sign(np.median(p[p[:, 2] < GROUND + 4][:, ax]) - uc)
        du, dz = side * (p[:, ax] - uc), p[:, 2] - GROUND
        r, th = np.hypot(du, dz), np.arctan2(dz, du)
        q = p.copy()
        q[:, ax] = uc + side * r
        q[:, 2] = th * (r.min() + r.max()) / 2  # 中线上弧长等于原高
        q[:, :2] -= (q[:, :2].min(0) + q[:, :2].max(0)) / 2
        q *= real / q[:, 2].max()
        me = bpy.data.meshes.new(n)
        me.from_pydata(q.tolist(), [], f.tolist())
        for m in mats:
            me.materials.append(m)
        me.polygons.foreach_set('material_index', mi)
        ob = bpy.data.objects.new(n, me)
        bpy.context.scene.collection.objects.link(ob)
        w = ob.modifiers.new('焊接', 'WELD'); w.merge_threshold = 0.004
        made.append((ob, math.degrees(th.max())))
    for ob in old:
        bpy.data.objects.remove(ob)
    dg = bpy.context.evaluated_depsgraph_get()
    x = 0.0
    for ob, deg in made:
        me = bpy.data.meshes.new_from_object(ob.evaluated_get(dg))
        ob.modifiers.clear(); ob.data = me
        me.shade_smooth(); me.set_sharp_from_angle(angle=math.radians(30))
        d = ob.dimensions.copy()
        ob.location.x = x + d.x / 2; x += d.x + 12  # 并排放，用的时候按名字单独取
        print(f'  {ob.name:10} 原弯角 {deg:.1f}°  扳直后 {d.x:.1f} × {d.y:.1f} × {d.z:.1f} m  三角面 {len(me.polygons):,}')
    quiet(bpy.ops.export_scene.gltf, filepath=str(dst), export_format='GLB')


JOBS = {'central_towers': central_towers}


def main():
    bad = 0
    for mid, job in JOBS.items():
        src, dst = MODELS / mid / f'{mid}.glb', MODELS / mid / 'ready.glb'
        if not src.exists():
            print(f'✘ {mid} 还没下载，先跑 fetch.py'); bad += 1
        elif dst.exists() and '--force' not in sys.argv:
            print(f'✔ {mid} 已处理')
        else:
            t = time.time()
            print(f'… {mid}'); job(src, dst)
            print(f'✔ {mid}  {dst.stat().st_size / 1e6:.0f} MB  {time.time() - t:.0f} 秒')
    return bad


if __name__ == '__main__':
    sys.exit(main())
