"""去噪：补洞 → 跨帧累积 → OIDN → 压闪动 → 浅景深 → 快门拖影，存成线性画面。
高楼那一段（748–1080 帧）用两层合成：干净的自发光和几何一层，雾、反射、照明一层，灯窗和塔尖才不会糊。
用法：FILM60_CPU=工作目录 python den.py 帧段        原始帧还没渲好的会等，哪一段渲好先做哪一段
"""
import argparse
import os
import resource
import sys
import time
from pathlib import Path

a = argparse.ArgumentParser(); a.add_argument('frames', nargs='?', default='1:1440'); a.add_argument('--threads', type=int, default=os.cpu_count()); o = a.parse_args()
os.environ['OMP_NUM_THREADS'] = str(o.threads); os.environ['OMP_WAIT_POLICY'] = 'PASSIVE'
from lib import *  # noqa: E402,F403

cv2.setNumThreads(o.threads); SRC, LAYER, OUT = WORK / 'raw', WORK / 'clean', WORK / 'lin'; OUT.mkdir(exist_ok=True); F = []
for p in o.frames.split(','):
    q = [int(v) for v in p.split(':')]; F += range(q[0], q[1] + 1) if len(q) > 1 else q
oidn = Denoiser(1280, 720, o.threads); RAW, LAY, DEN = {}, {}, {}
two = lambda f: float(np.clip(min((f - 747) / 12, (1081 - f) / 12), 0, 1))  # 两层合成占多少，两头各用 12 帧过渡
have = lambda f: 1 <= f <= 1440 and (SRC / f'{f:04d}.fz').exists(); clear = lambda f: two(f) > 0 and (LAYER / f'{f:04d}.fz').exists()
skip = lambda f: 765 <= f <= 1063 and f % 3 != 0  # 这一段雾和反射变化慢，隔两帧渲一帧，缺的从前后帧借
ready = lambda f: (have(f) or skip(f)) and (two(f) == 0 or clear(f)); near = lambda f: all(ready(k) for k in range(max(1, f - 6), min(1440, f + 6) + 1)); done = lambda f: (OUT / f'{f:04d}.lz').exists()
reach = lambda f: 4 if f < 186 or two(f) == 1 else 1 if 190 <= f <= 214 else 2 if f >= 1153 else 3  # 累积前后几帧：通电那一刻灯光变得快，只敢用紧挨着的


def raw(f):
    if f not in RAW:
        x = RAW[f] = load(SRC, f); x['tone'] = tone(x['col'], 10); x['lim'] = limit(x['col']) if f < 1153 else np.full(x['dep'].shape, 1e9, f32)  # 维港的灯本来就是一个个小点，不去噪点
    return RAW[f]


def lay(f):
    if f not in LAY:
        LAY[f] = split(SRC, clean(LAYER, f))
    return LAY[f]


def den(f):
    if f in DEN:
        return DEN[f]
    r, w, x, y = reach(f), two(f) if clear(f) else 0, 0, 0; kw = lambda fs: [(1.0 if k == f else .95 ** abs(k - f)) if have(k) else 0. for k in fs]
    if w < 1:
        fs = [k for k in range(f - r, f + r + 1) if have(k)]; c, a, n, _ = accumulate([raw(k) for k in fs], fs.index(f), kw(fs)); c = ripple(np.ascontiguousarray(c, f32), RAW[f]['idx']); x = oidn.run(c, np.clip(oidn.run(a, name='albedo'), 0, 1), oidn.run(n, name='normal'), clean=True)
    if w > 0:
        fs = [k for k in range(f - r, f + r + 1) if k == f or have(k) and clear(k)]; e = lay(f); c, h, g = gather([lay(k) for k in fs], fs.index(f), kw(fs), st=.5 if have(f) else 1e9); t = trans(h, np.maximum(g, .2), e['dep']); c = fill(np.maximum(c, 0), g * 8, e['dep'], e['nor'])  # 只补几乎没有光照的点；有样本的点留着原始噪点，降噪器才认得出
        y = e['emi'] * t[..., None] + np.maximum(oidn.run(c, np.clip(e['alb'], 0, 1), e['nor'], clean=True), 0)
    DEN[f] = np.ascontiguousarray(x * (1 - w) + y * w, f32); return DEN[f]


def order():
    """哪一帧前后都渲好了就先做哪一帧，尽量连着做，读过的帧才用得上。"""
    left = [f for f in F if not done(f)]; last = -9
    while left:
        f = last + 1 if last + 1 in left and near(last + 1) else next((k for k in left if near(k)), None)
        if f is None:
            time.sleep(6); continue
        left.remove(f); last = f; yield f


for f in order():
    t = time.time(); fs = [k for k in range(f - 2, f + 3) if have(k) or skip(k) and clear(k)]; D = [den(k) for k in fs]; geo = lay if all(clear(k) for k in fs) and two(f) >= .5 else raw
    x, v = steady(D, [geo(k) for k in fs], fs.index(f), [{0: 1, 1: .9, 2: .6}[abs(k - f)] for k in fs]); put(OUT / f'{f:04d}.lz', smear(lens(x, geo(f)['dep'], f), v))
    for Q, keep in ((RAW, 2), (LAY, 2), (DEN, 1)):
        for k in [k for k in Q if k < f - keep or k > f + 12]:
            del Q[k]
    print(f'帧 {f}  {time.time() - t:.1f} 秒  内存 {resource.getrusage(resource.RUSAGE_SELF).ru_maxrss / 1e6:.1f} GB', flush=True)
