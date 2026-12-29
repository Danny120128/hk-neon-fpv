"""成片的进度：哪些帧渲完了、还要多久、磁盘够不够、设置有没有混。由 render_autodl.sh 调用，不依赖 Blender。

用法：python render/progress.py missing|estimate|status|check 目录 --res 3840x2160 --bits 16 --frames 1:1440
frames.log 每行：完成时刻 第几个进程 帧号 秒 MB。
"""
import argparse
import hashlib
import json
import shutil
import signal
import struct
import subprocess
import sys
import time
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'scene'))
from timeline import CLIMB, DARK, END, HARBOUR, POWER, STILLS, STREET

VIDEO = 4000  # 给 MP4 留的空间（MB）
SLOW = ((1, 300), (470, 515), (1290, 1440))  # 这几段镜头慢，噪点一闪就看得见，采样加倍
NAMES = dict(res='分辨率', samples='采样', noise='噪声门槛', bits='位深', blend='工程文件')


def spans(s):
    """'1:1440'、'1:1440:8'、'120,196' 都行。"""
    out = []
    for p in s.split(','):
        q = [int(v) for v in p.split(':')]; out += range(q[0], q[1] + 1, *q[2:]) if len(q) > 1 else q
    if any(not 1 <= f <= END for f in out):
        sys.exit(f'帧号要在 1–{END} 之间')
    return out


def boost(f):
    return 2 if any(a <= f <= b for a, b in SLOW) else 1


def whole(p, w, h, bits):
    """这张 PNG 渲完整了没有：尺寸、位深对得上，结尾标记也在。"""
    try:
        with open(p, 'rb') as f:
            a = f.read(26); f.seek(-12, 2); b = f.read()
    except OSError:
        return False
    return a[:8] == b'\x89PNG\r\n\x1a\n' and struct.unpack('>IIB', a[16:25]) == (w, h, bits) and b[4:8] == b'IEND'


def recipe(o):
    """决定画面的几项设置，跟着帧记在输出目录里。工程文件取大小加头尾各 1 MB 的校验值，不用读完几百 MB。"""
    p = Path(o.blend); n = p.stat().st_size
    with open(p, 'rb') as f:
        h = hashlib.sha256(f.read(1 << 20)); f.seek(max(0, n - (1 << 20))); h.update(f.read())
    return dict(res=o.res, samples=o.samples, noise=o.noise, bits=o.bits, blend=f'{n}-{h.hexdigest()[:12]}')


def clash(d, want):
    """目录里已有的帧是用别的设置渲的，就说清楚哪里不同；一致时返回空。"""
    p = Path(d) / 'settings.json'; have = json.loads(p.read_text('utf-8')) if p.exists() else want
    bad = [NAMES[k] + ('换过了' if k == 'blend' else f'原来 {have.get(k)}、现在 {v}') for k, v in want.items() if have.get(k) != v]
    return '' if not bad else f'{d} 里已有用别的设置渲的帧：' + '；'.join(bad) + '。混在一起画面会跳。\n按原来的设置接着渲，或者用 OUT=另一个目录 重新开始。'


def log(d):
    """最近一次渲染记录：{帧号: (完成时刻, 秒, MB, 第几个进程)}，按完成先后排。"""
    p = Path(d) / 'frames.log'; out = {}
    for q in (l.split() for l in (p.read_text('utf-8').splitlines() if p.exists() else [])):
        if len(q) == 5:
            out.pop(int(q[2]), None); out[int(q[2])] = (float(q[0]), float(q[3]), float(q[4]), q[1])
    return out


def span(s):
    return f'{s / 3600:.1f} 小时' if s >= 5400 else f'{s / 60:.0f} 分钟' if s >= 90 else f'{s:.0f} 秒'


def disk(d, mb, left):
    free = shutil.disk_usage(d).free / 1e6; need = mb * left * 1.1 + VIDEO; print(f'磁盘：剩 {free / 1e3:.1f} GB，还要约 {need / 1e3:.1f} GB（每帧约 {mb:.1f} MB，另给 MP4 留 {VIDEO / 1e3:.0f} GB）')
    return free > need


def main():
    signal.signal(signal.SIGPIPE, signal.SIG_DFL)
    a = argparse.ArgumentParser(); a.add_argument('what', choices=('missing', 'estimate', 'status', 'check')); a.add_argument('dir'); a.add_argument('--res', default='3840x2160'); a.add_argument('--bits', type=int, default=16); a.add_argument('--frames', default=f'1:{END}')
    a.add_argument('--samples', type=int); a.add_argument('--noise', type=float); a.add_argument('--blend'); a.add_argument('--live', type=int, default=0, help='后台在不在渲')
    o = a.parse_args(); d = Path(o.dir); W, H = map(int, o.res.split('x')); want = spans(o.frames)
    if o.what == 'check':
        bad = clash(d, recipe(o)); print(bad, end='\n' if bad else ''); return 4 if bad else 0
    lost = [f for f in want if not whole(d / f'{f:04d}.png', W, H, o.bits)]; L = log(d)
    if o.what == 'missing':
        if lost:
            print(f'还缺 {len(lost)} 帧：' + '、'.join(map(str, lost[:12])) + ('……' if len(lost) > 12 else ''))
        return 1 if lost else 0
    if o.what == 'estimate':  # 每幕用一张关键帧代表，按各幕长度加权；这张加倍了采样而整幕没有的，折算回来
        acts = [(f, b - c + 1, sum(map(boost, range(c, b + 1))) / (b - c + 1) / boost(f)) for f, (c, b) in zip(STILLS.values(), (DARK, POWER, STREET, CLIMB, HARBOUR)) if f in L]
        if not acts:
            print('还没有试渲记录'); return 1
        n = sum(k for _, k, _ in acts); sec, mb = sum(L[f][1] * k * m for f, k, m in acts) / n, sum(L[f][2] * k for f, k, _ in acts) / n
        for f, *_ in acts:
            print(f'  第 {f} 帧  {L[f][1]:.0f} 秒  {L[f][2]:.1f} MB')
        print(f'平均每帧约 {sec:.0f} 秒；剩 {len(lost)} 帧，一个进程约要 {span(sec * len(lost))}。试渲的帧隔得远，每帧都要重新传场景，连着渲会快一些。')
        return 0 if disk(d, mb, len(lost)) else 6
    done = len(want) - len(lost); print(f'渲好 {done} / {len(want)} 帧（{100 * done / max(1, len(want)):.0f}%）')
    r = list(L.values())[-40:]
    if r and lost:
        pace = sum(q[1] for q in r) / len(r) / len({q[3] for q in r}); left = pace * len(lost)  # 几个进程一起渲，就除以几
        print(f'最近 {len(r)} 帧：平均每 {pace:.1f} 秒出一帧；剩 {len(lost)} 帧约要 {span(left)}' + (f'，预计 {time.strftime("%m-%d %H:%M", time.localtime(time.time() + left))} 渲完' if o.live else ''))
        disk(d, sum(q[2] for q in r) / len(r), len(lost))
    if shutil.which('nvidia-smi'):
        print('显卡：' + subprocess.run(['nvidia-smi', '--query-gpu=name,utilization.gpu,memory.used,memory.total,temperature.gpu', '--format=csv,noheader'], capture_output=True, text=True).stdout.strip())
    return 0


if __name__ == '__main__':
    sys.exit(main())
