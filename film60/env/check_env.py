#!/usr/bin/env python3
"""环境自检：版本对不对、渲染链每一环通不通。两种版本都能跑。

  python film60/env/check_env.py --out DIR
  blender -b --factory-startup --python film60/env/check_env.py -- --out DIR
  加 --gpu [OPTIX|CUDA]：要求显卡能用（默认 OPTIX），并与 CPU 结果比对（AutoDL 上先跑这个，再传大文件）

小场景只为自检：雾里一根灯管照着湿地面，断电、通电各渲一张。
"""
import argparse, json, math, re, shutil, subprocess, sys, time, warnings
from pathlib import Path
import bpy
import numpy as np

warnings.filterwarnings('ignore', category=DeprecationWarning)  # 5.3 里照用没问题，提示会把结果淹没
HERE = Path(__file__).resolve().parent
LOCK = dict(l.split('=', 1) for l in (HERE / 'VERSION').read_text('utf-8').splitlines() if '=' in l and l[0] != '#')
a = argparse.ArgumentParser(); a.add_argument('--out', required=True); a.add_argument('--gpu', nargs='?', const='OPTIX', choices=('OPTIX', 'CUDA'))
o = a.parse_args(sys.argv[sys.argv.index('--') + 1:] if '--' in sys.argv else sys.argv[1:])
out = Path(o.out).resolve(); out.mkdir(parents=True, exist_ok=True)
res = []


def check(name, ok, note=''):
    res.append(bool(ok)); print(f'  {"✔" if ok else "✘"} {name}' + (f'  {note}' if note else ''), flush=True)


print(f'Blender {bpy.app.version_string}  构建 {bpy.app.build_hash.decode()}  Python {sys.version.split()[0]}')
check('版本与锁定一致', bpy.app.version_string == LOCK['BLENDER'] and bpy.app.build_hash.decode() == LOCK['BUILD'], f'{LOCK["BLENDER"]} / {LOCK["BUILD"]}')

bpy.ops.wm.read_factory_settings(use_empty=True)
S = bpy.context.scene; S.render.engine = 'CYCLES'; C = S.cycles
P = bpy.context.preferences.addons['cycles'].preferences


def devices(kind):
    """这种计算方式下可用的显卡名；没编进来或没有硬件都返回空。"""
    try:
        P.compute_device_type = kind
    except TypeError:
        return []
    P.refresh_devices()
    for d in P.devices:
        d.use = d.type == kind
    return [d.name for d in P.devices if d.type == kind]


def mat(name, build):
    m = bpy.data.materials.new(name); m.use_nodes = True; t = m.node_tree; t.nodes.clear()
    build(t, t.nodes.new('ShaderNodeOutputMaterial')); return m


def mesh(name, v, f, m):
    d = bpy.data.meshes.new(name); d.from_pydata(v, [], f); d.materials.append(m); x = bpy.data.objects.new(name, d); S.collection.objects.link(x); return x


def simple(kind, sock, **kw):
    def b(t, o_):
        n = t.nodes.new(kind)
        for k, v in kw.items():
            n.inputs[k.replace('_', ' ')].default_value = v
        t.links.new(n.outputs[0], o_.inputs[sock])
    return b


box = lambda x0, x1, y0, y1, z0, z1: ([(x, y, z) for x in (x0, x1) for y in (y0, y1) for z in (z0, z1)], [(0, 1, 3, 2), (4, 6, 7, 5), (0, 4, 5, 1), (2, 3, 7, 6), (0, 2, 6, 4), (1, 5, 7, 3)])
mesh('地', [(-6, -4, 0), (6, -4, 0), (6, 12, 0), (-6, 12, 0)], [(0, 1, 2, 3)], mat('湿地', simple('ShaderNodeBsdfPrincipled', 'Surface', Base_Color=(0.02, 0.02, 0.022, 1), Roughness=0.08)))
tube = mat('灯管', simple('ShaderNodeEmission', 'Surface', Color=(1, 0.04, 0.12, 1), Strength=30.0)); mesh('灯管', *box(-1.2, 1.2, 5.0, 5.06, 1.5, 1.56), tube)
mesh('雾', *box(-5.5, 5.5, -3.5, 11.5, -0.1, 7), mat('雾', simple('ShaderNodeVolumeScatter', 'Volume', Density=0.03, Anisotropy=0.6)))
w = bpy.data.worlds.new('夜'); S.world = w; w.use_nodes = True; w.node_tree.nodes['Background'].inputs[0].default_value = (0.0004, 0.0006, 0.001, 1)
cam = bpy.data.objects.new('机', bpy.data.cameras.new('机')); S.collection.objects.link(cam); S.camera = cam; cam.location = (0, -2, 1.0); cam.rotation_euler = (math.radians(88), 0, 0)
cam.data.dof.use_dof = True; cam.data.dof.focus_distance = 7; cam.data.dof.aperture_fstop = 2.8
S.render.resolution_x, S.render.resolution_y, C.samples, C.volume_bounces, C.seed = 640, 360, 32, 1, 1
C.use_denoising = True; C.denoiser = 'OPENIMAGEDENOISE'
for k, v in (('view_transform', 'AgX'), ('look', 'AgX - Medium High Contrast')):
    setattr(S.view_settings, k, v)
check('AgX 色彩管理', S.view_settings.view_transform == 'AgX')
g = bpy.data.node_groups.new('合成', 'CompositorNodeTree'); S.compositing_node_group = g; g.interface.new_socket('Image', in_out='OUTPUT', socket_type='NodeSocketColor')
rl, gl, go = (g.nodes.new(k) for k in ('CompositorNodeRLayers', 'CompositorNodeGlare', 'NodeGroupOutput'))
gl.inputs['Type'].default_value = 'Fog Glow'; gl.inputs['Threshold'].default_value = 1.0; gl.inputs['Strength'].default_value = 0.4; gl.inputs['Size'].default_value = 0.6
g.links.new(rl.outputs['Image'], gl.inputs['Image']); g.links.new(gl.outputs['Image'], go.inputs[0])
S.render.image_settings.file_format = 'PNG'


def shot(name, power=30.0, glow=True, denoise=True):
    tube.node_tree.nodes['Emission'].inputs['Strength'].default_value = power; S.render.use_compositing = glow; C.use_denoising = denoise
    f = out / f'{name}.png'; S.render.filepath = str(f); t = time.time(); bpy.ops.render.render(write_still=True); t = time.time() - t
    im = bpy.data.images.load(str(f), check_existing=False); im.colorspace_settings.name = 'Non-Color'; w_, h_ = im.size
    p = np.empty(w_ * h_ * 4, np.float32); im.pixels.foreach_get(p); bpy.data.images.remove(im)
    return p.reshape(h_, w_, 4)[:, :, :3] * 255, t


lum = lambda p: p @ np.array([.2126, .7152, .0722], np.float32)
rough = lambda p: float(np.abs(np.diff(lum(p), axis=1)).mean())  # 相邻像素起伏，越大越噪
C.device = 'CPU'
off, _ = shot('off', 0.0); on, sec = shot('on'); raw, _ = shot('raw', glow=False, denoise=False); clean, _ = shot('clean', glow=False)
check('Cycles CPU 出图', on.shape == (360, 640, 3), f'640×360、32 采样 {sec:.1f} 秒')
check('OpenImageDenoise 降噪', rough(clean) < rough(raw) * 0.6, f'噪声 {rough(raw):.2f} → {rough(clean):.2f}')
check('Fog Glow 辉光', lum(on)[190:300].mean() > lum(clean)[190:300].mean() * 1.05, f'灯管周围亮度 {lum(clean)[190:300].mean():.1f} → {lum(on)[190:300].mean():.1f}')
check('断电近黑、通电变亮', lum(off).mean() < 4 and lum(on).mean() > lum(off).mean() * 5, f'平均亮度 {lum(off).mean():.1f} → {lum(on).mean():.1f}（0–255）')
check('glTF 导入器、FFmpeg', hasattr(bpy.ops.import_scene, 'gltf') and bpy.app.ffmpeg.supported)

for k in ('OPTIX', 'CUDA'):
    n = devices(k); print(f'  · {k} 显卡：{"、".join(n) if n else "无"}')
if o.gpu:
    smi = shutil.which('nvidia-smi') and subprocess.run(['nvidia-smi', '--query-gpu=name,driver_version,memory.total', '--format=csv,noheader'], capture_output=True, text=True).stdout.strip()
    v = re.search(r',\s*(\d+)\.', smi or ''); print(f'  · nvidia-smi：{smi or "没有"}')
    if o.gpu == 'OPTIX':
        check('显卡驱动 ≥ 575（Blender 5.3 的 OptiX 要求）', v and int(v[1]) >= 575)
    ok = bool(devices(o.gpu)); check(f'{o.gpu} 可用', ok, '' if ok else '多半是驱动太旧，或容器没挂载 libnvoptix.so.1')
    if ok:
        C.device, C.denoising_use_gpu = 'GPU', True; shot('gpu'); gpu, sec = shot('gpu')  # 第一次含编译内核，第二次才是真实速度
        d = float(np.abs(gpu - on).mean()); check('GPU 与 CPU 画面一致', d < 3, f'平均差 {d:.2f}／255，{sec:.1f} 秒')
print(f'{sum(res)} / {len(res)} 项通过；图片在 {out}')
(out / 'check.json').write_text(json.dumps({'blender': bpy.app.version_string, 'build': bpy.app.build_hash.decode(), 'pass': sum(res), 'total': len(res)}))
if not all(res):
    sys.exit(1)
