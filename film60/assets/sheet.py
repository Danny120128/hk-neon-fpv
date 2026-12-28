#!/usr/bin/env python3
"""把 cache/ 里的模型逐个导入 Blender，记录换算成米的尺寸、面数、缺失贴图，各渲一张小图拼成总览。

  python film60/assets/sheet.py --out 总览.jpg            全部模型
  python film60/assets/sheet.py --out 总览.jpg --only a,b  指定模型
先跑 fetch.py 和 prep.py，再用这个脚本验收。
"""
import argparse, contextlib, io, json, math, os, subprocess, sys, tempfile, time
from pathlib import Path

HERE = Path(__file__).resolve().parent
W, H = 400, 300


def find(mid):
    d = HERE / 'cache' / 'models' / mid
    for pat in ('ready.glb', '**/*.glb', '**/*.gltf', '**/*.fbx'):  # prep.py 处理过的优先
        for p in sorted(d.glob(pat)):
            return p


def worker(ids, tmp, threads):
    import bpy
    from mathutils import Vector
    scale = {m['id']: m.get('scale', 1) for m in json.loads((HERE / 'manifest.json').read_text('utf-8'))['models']}
    scale = {k: v if isinstance(v, list) else [v] * 3 for k, v in scale.items()}
    for mid in ids:
        p = find(mid)
        if not p:
            continue
        bpy.ops.wm.read_factory_settings(use_empty=True)
        s = bpy.context.scene
        t = time.time()
        with contextlib.redirect_stdout(io.StringIO()):
            (bpy.ops.wm.fbx_import if p.suffix == '.fbx' else bpy.ops.import_scene.gltf)(filepath=str(p))
        bpy.context.view_layer.update()
        ms = [o for o in s.objects if o.type == 'MESH']
        pts = [o.matrix_world @ Vector(c) for o in ms for c in o.bound_box]
        lo, hi = (Vector(f(q[i] for q in pts) for i in range(3)) for f in (min, max))
        dim, mid_ = hi - lo, (hi + lo) / 2
        r = max(dim.length / 2, 1e-4)
        info = {'id': mid, 'dim': [round(v * k, 3) for v, k in zip(dim, scale[mid])], 'tris': sum(len(o.data.loop_triangles) or sum(len(f.vertices) - 2 for f in o.data.polygons) for o in ms),
                'objs': len(ms), 'mats': len({m.name for o in ms for m in o.data.materials if m}), 'tex': len([i for i in bpy.data.images if i.source == 'FILE']),
                'miss': [i.name for i in bpy.data.images if i.source == 'FILE' and not i.packed_file and not os.path.exists(bpy.path.abspath(i.filepath))]}
        cam = bpy.data.objects.new('cam', bpy.data.cameras.new('cam')); s.collection.objects.link(cam); s.camera = cam
        d = Vector((0.75, -1.0, 0.42)).normalized()
        cam.data.angle = math.radians(35); cam.data.clip_start, cam.data.clip_end = r / 100, r * 20
        cam.rotation_euler = d.to_track_quat('Z', 'Y').to_euler(); back = cam.rotation_euler.to_matrix().transposed()
        tx = math.tan(cam.data.angle / 2); ty = tx * H / W  # 距离取到八个角点都在画内，高瘦的塔楼、路灯也不裁切
        cam.location = mid_ + d * 1.05 * max(max(abs(q.x) / tx, abs(q.y) / ty) + q.z for q in (back @ (p_ - mid_) for p_ in pts))
        for v, e, z in (((1, -1, 1.2), 5.0, 1.2), ((-1.2, -0.4, 0.5), 2.0, 2.0), ((-0.2, 1, 1), 5.0, 1.0)):
            l = bpy.data.objects.new('l', bpy.data.lights.new('l', 'AREA')); s.collection.objects.link(l)
            l.location = mid_ + Vector(v).normalized() * r * 3; l.data.size = r * z; l.data.energy = e * 40 * r * r
            l.rotation_euler = (mid_ - l.location).to_track_quat('-Z', 'Y').to_euler()
        w = bpy.data.worlds.new('w'); s.world = w; w.color = (0.03, 0.035, 0.045)
        s.render.engine = 'CYCLES'; s.cycles.samples = 24; s.cycles.use_denoising = True; s.cycles.denoiser = 'OPENIMAGEDENOISE'
        s.render.threads_mode = 'FIXED'; s.render.threads = threads
        s.render.resolution_x, s.render.resolution_y = W, H; s.view_settings.view_transform = 'AgX'; s.view_settings.look = 'AgX - Medium High Contrast'
        s.render.filepath = f'{tmp}/{mid}.png'; bpy.ops.render.render(write_still=True)
        info['sec'] = round(time.time() - t, 1)
        Path(f'{tmp}/{mid}.json').write_text(json.dumps(info))


def main():
    a = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    a.add_argument('--out', required=True); a.add_argument('--only'); a.add_argument('--worker'); a.add_argument('--tmp'); a.add_argument('--jobs', type=int, default=2)
    o = a.parse_args()
    cores = os.cpu_count() or 4
    if o.worker is not None:
        return worker(o.worker.split(','), o.tmp, max(1, cores // o.jobs))
    want = [m['id'] for m in json.loads((HERE / 'manifest.json').read_text('utf-8'))['models'] if not o.only or m['id'] in o.only.split(',')]
    ids = [i for i in want if find(i)]
    if not ids:
        print('没有可导入的模型：先跑 fetch.py，或检查 --only 的名字'); return 1
    o.jobs = min(o.jobs, len(ids))
    with tempfile.TemporaryDirectory() as tmp:
        ps = [subprocess.Popen([sys.executable, __file__, '--out', o.out, '--worker', ','.join(ids[k::o.jobs]), '--tmp', tmp, '--jobs', str(o.jobs)], stdout=subprocess.DEVNULL, stderr=subprocess.PIPE, text=True) for k in range(o.jobs)]
        errs = [p.communicate()[1] for p in ps]
        from PIL import Image, ImageDraw, ImageFont
        rows = [json.loads(Path(f'{tmp}/{i}.json').read_text()) for i in ids if Path(f'{tmp}/{i}.json').exists()]
        c = 6; n = math.ceil(len(rows) / c); sheet = Image.new('RGB', (W * c, (H + 40) * n), (14, 14, 16)); g = ImageDraw.Draw(sheet); f = ImageFont.load_default(17)
        for k, i in enumerate(rows):
            x, y = k % c * W, k // c * (H + 40)
            sheet.paste(Image.open(f'{tmp}/{i["id"]}.png').convert('RGB'), (x, y))
            g.text((x + 8, y + H + 1), i['id'], fill=(255, 255, 255), font=f)
            g.text((x + 8, y + H + 19), f'{i["dim"][0]:.2f} x {i["dim"][1]:.2f} x {i["dim"][2]:.2f} m   {i["tris"]:,} tris', fill=(150, 160, 175), font=f)
            print(f'{i["id"]:34} 尺寸 {i["dim"]}  三角面 {i["tris"]:,}  物体 {i["objs"]}  材质 {i["mats"]}  贴图 {i["tex"]}  缺贴图 {len(i["miss"])}  {i["sec"]} 秒')
        sheet.save(o.out, quality=88)
        lost = [i for i in ids if i not in {r['id'] for r in rows}]
        print(f'导入 {len(rows)} / {len(ids)}' + (f'，失败 {lost}\n' + '\n'.join(e[-600:] for e in errs) if lost else ''))
        return 1 if lost or any(r['miss'] for r in rows) else 0


if __name__ == '__main__':
    sys.exit(main())
