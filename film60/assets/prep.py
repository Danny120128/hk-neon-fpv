#!/usr/bin/env python3
"""把要加工的模型处理成能直接用的 cache/models/<id>/ready.glb（或 ready.npz）；fetch.py 之后跑一次，已经处理过的会跳过。

  python film60/assets/prep.py [--force]

central_towers：原作把汇丰、渣打、遮打大厦、圣佐治大厦各自弯成一段圆弧。弯折时柱线变成同心圆，
所以能反算：到圆心的距离还原成水平位置，转过的角度还原成高度。圆心由顶点到圆心距离的集中程度拟合得出；
渣打、遮打、圣佐治的总角度正好是 120、90、90 度，说明就是原作用的弯折参数。

harbour_map：整张城市图拆成楼、路网、地形三份，换到全片共用的世界坐标（见 scene/world.py）。
墨卡托比例和平移由政府图幅里 169 栋楼的平面位置投票得出，国金二期对上后偏差约 6 m。
它的地形取自带楼高误差的卫星高程，海边平地被抬高了几十米，用一条平滑曲线压回去，山顶保持不变。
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


def pieces(f, n):
    """按共用顶点求连通块，返回每个三角形的块号。"""
    lab = np.arange(n); e = np.concatenate([f[:, [0, 1]], f[:, [1, 2]], f[:, [2, 0]]])
    while True:
        m = np.minimum(lab[e[:, 0]], lab[e[:, 1]]); new = lab.copy()
        np.minimum.at(new, e[:, 0], m); np.minimum.at(new, e[:, 1], m); new = new[new]
        if (new == lab).all():
            return np.unique(lab[f[:, 0]], return_inverse=True)[1].ravel()
        lab = new


def harbour_map(src, dst):
    sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'scene'))
    from world import MAP_AT, MAP_K, xyz
    bpy.ops.wm.read_factory_settings(use_empty=True); quiet(bpy.ops.import_scene.gltf, filepath=str(src)); bpy.context.view_layer.update()
    G = {'house': [], 'road': [], 'land': []}
    for ob in bpy.context.scene.objects:
        if ob.type == 'MESH' and len(ob.data.polygons):
            v = world(ob); T = xyz(v[:, 0] * MAP_K + MAP_AT[0], v[:, 1] * MAP_K + MAP_AT[1], v[:, 2])[triangles(ob.data)]; h = np.ptp(T[:, :, 2], axis=1)
            # 地形是一整张规则网格；道路是沿中线竖起来的 3 米高薄片；其余都是楼
            G['land' if np.ptp(v[:, 0]) > 14000 and len(T) < 20000 and len(np.unique(np.round(v[:, 0]))) < 400 else 'road' if 3 < np.median(h) < 4.5 else 'house'].append(T)
    T, R, L = (np.concatenate(G[k]) for k in ('house', 'road', 'land'))
    flat = lambda z: z * (1 - np.exp(-(np.maximum(z, 0) / 110) ** 2))
    P, w = np.unique(np.round(T.reshape(-1, 3) * 40).astype(np.int64), axis=0, return_inverse=True); ids = pieces(w.reshape(-1, 3), len(P)); m = ids.max() + 1
    base, roof = np.full(m, 1e9), np.full(m, -1e9); np.minimum.at(base, ids, T[:, :, 2].min(1)); np.maximum.at(roof, ids, T[:, :, 2].max(1))
    T[:, :, 2] += (flat(base) - base)[ids][:, None]
    # 路：每个三角形的三个顶点只有两个平面位置，取低处的两点就是中线上的一段
    d = np.linalg.norm(R[:, [1, 2, 0], :2] - R[:, :, :2], axis=2); i = d.argmin(1); r = np.arange(len(R)); p, q, o = R[r, i], R[r, (i + 1) % 3], R[r, (i + 2) % 3]
    p[:, 2] = np.minimum(p[:, 2], q[:, 2]); o[:, 2] = np.where(o[:, 2] - p[:, 2] > 2, o[:, 2] - 3.1, o[:, 2]); s = np.stack([p, o], 1); s[:, :, 2] = flat(s[:, :, 2])
    s = np.where((s[:, :1, 0] > s[:, 1:, 0])[..., None], s[:, ::-1], s); s = s[np.unique(np.round(s[:, :, :2].reshape(-1, 4) * 2), axis=0, return_index=True)[1]]; s = s[np.linalg.norm(s[:, 0] - s[:, 1], axis=1) > 0.5]
    up = np.cross(L[:, 1] - L[:, 0], L[:, 2] - L[:, 0])[:, 2] != 0; L = L[up & (L[:, :, 2].min(1) > -120)]; L[:, :, 2] = flat(L[:, :, 2])
    np.savez_compressed(dst, house=T.astype('f4'), house_id=ids.astype('i4'), base=flat(base).astype('f4'), roof=(roof - base + flat(base)).astype('f4'), road=s.astype('f4'), land=L.astype('f4'))
    print(f'  楼 {m} 栋 {len(T)} 面，道路中线 {len(s)} 段 {np.linalg.norm(s[:, 0] - s[:, 1], axis=1).sum() / 1000:.0f} km，地形 {len(L)} 面')


JOBS = {'central_towers': (central_towers, 'ready.glb'), 'harbour_map': (harbour_map, 'ready.npz')}


def main():
    bad = 0
    for mid, (job, name) in JOBS.items():
        src, dst = MODELS / mid / f'{mid}.glb', MODELS / mid / name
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
