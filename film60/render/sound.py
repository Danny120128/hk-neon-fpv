"""按音效踩点表合成整条声音：全部用算法生成，没有用任何录音素材，所以没有版权问题。

用法：python render/sound.py [输出.wav]      默认写到 out/sound.wav，48 kHz、24 位、立体声，正好 60 秒
每个声音的位置都读 sfx.csv，改了画面先重跑 sfx.py 再跑这个。合进成片：AUDIO=film60/out/sound.wav bash film60/render/render_autodl.sh encode
"""
import csv
import sys
import wave
from pathlib import Path

import numpy as np

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parent / 'scene'))
import camera  # noqa: E402  只用来读运镜速度，不需要打开 Blender

SR, FPS, END = 48000, 24, 1440
N = SR * END // FPS
RNG = np.random.default_rng(60)
ROWS = [{**r, 'a': float(r['开始帧']), 'hit': float(r['命中帧']), 'b': float(r['结束帧']), 'pan': float(r['声像'] or 0) / 100, 'db': None if '∞' in r['参考电平 dB'] or not r['参考电平 dB'] else float(r['参考电平 dB'])} for r in csv.DictReader(open(HERE / 'sfx.csv', encoding='utf-8-sig'))]
SPEED = camera.track()['speed']

at = lambda f: int(round((f - 1) / FPS * SR))  # 第 f 帧画面出现的那个采样点
lin = lambda d: 10.0 ** (np.asarray(d, float) / 20)
secs = lambda s: np.arange(int(s * SR)) / SR


def rows(kind='', name=''):
    return [r for r in ROWS if kind in r['类别'] and name in r['名称']]


def band(x, lo, hi, tilt=0.0):
    """频域带通，两头各留半个倍频程的缓坡；tilt 是每倍频程衰减多少 dB。"""
    n = len(x); m = 1 << (n + SR // 10 - 1).bit_length(); f = np.maximum(np.fft.rfftfreq(m, 1 / SR), 1.0); lf = np.log2(f)
    g = np.clip((lf - np.log2(lo)) * 2 + 1, 0, 1) * np.clip((np.log2(hi) - lf) * 2 + 1, 0, 1); g = 0.5 - 0.5 * np.cos(np.pi * g)
    return np.fft.irfft(np.fft.rfft(x, m) * g * lin(-tilt * (lf - np.log2(np.sqrt(lo * hi)))), m)[:n]


def rms(x):
    """按最响的那 50 毫秒定标到 1，方便用分贝控制大小。"""
    w = SR // 20; p = x[:len(x) // w * w].reshape(-1, w) if len(x) >= w else x[None]; return x / (np.sqrt((p ** 2).mean(1)).max() + 1e-12)


def hiss(n, lo, hi, tilt=0.0):
    return rms(band(RNG.standard_normal(n), lo, hi, tilt))


def swept(gain, fc, width, tail=0.0):
    """会变色的噪声（风声、轮胎压水声）：gain、fc（中心频率）、width（倍频程）都是每 512 个采样点一个值。"""
    hop, size = 512, 2048; k = len(gain); x = RNG.standard_normal(k * hop + size); w = np.hanning(size + 1)[:-1]; f = np.log2(np.maximum(np.fft.rfftfreq(size, 1 / SR), 20)); out = np.zeros(k * hop + size)
    seg = np.lib.stride_tricks.sliding_window_view(x, size)[::hop][:k] * w; d = (f[None] - np.log2(fc)[:, None]) / width[:, None]
    g = np.exp(-0.5 * d * d) + tail * np.exp(-0.5 * np.minimum(d + 1.5, 0) ** 2) * (d < 0); g *= gain[:, None] / np.sqrt((g ** 2).mean(1, keepdims=True) + 1e-12)
    y = np.fft.irfft(np.fft.rfft(seg, axis=1) * g, size, axis=1) * w
    for i in range(k):
        out[i * hop:i * hop + size] += y[i]
    return out[size // 2:size // 2 + k * hop] / 1.5


def tone(freq, phase=0.0):
    return np.sin(2 * np.pi * np.cumsum(freq) / SR + phase)


def room(length, lo, hi, early=(), seed=1):
    """一间“房间”的脉冲响应：几次早反射 + 高频先消失的混响尾巴，左右不相关。"""
    r = np.random.default_rng(seed); t = secs(length); ir = []
    for ch in range(2):
        y = sum(band(r.standard_normal(len(t)), a, b) * np.exp(-6.9 * t / (length * k)) for a, b, k in ((lo, min(600, hi), 1.0), (min(500, hi * 0.6), min(2500, hi), 0.7), (min(2000, hi * 0.8), hi, 0.42)))
        y *= np.minimum(1, t / 0.012)
        for s, g in early:
            i = int((s + 0.0011 * r.uniform(-1, 1) * (ch * 2 - 1)) * SR); y[i:i + 48] += g * 9 * np.hanning(49)[:48] * r.choice([-1, 1])
        h = np.abs(np.fft.rfft(y)); q = np.fft.rfftfreq(len(y), 1 / SR); ir.append(y / np.sqrt((h[(q > lo) & (q < hi)] ** 2).mean()))  # 通带里平均不放大也不缩小
    return np.stack(ir)


class Bus:
    """一条立体声轨，最后整条过一次混响。"""

    def __init__(s, ir=None, wet=0.0):
        s.x, s.ir, s.wet = np.zeros((2, N + SR * 4)), ir, wet

    def put(s, y, start, db=0.0, pan=0.0, width=0.0):
        """pan 从 -1（左）到 1（右），可以是一条曲线；除了大小，远耳还晚到不超过 0.35 毫秒。"""
        y = np.asarray(y, float); m = y.ndim == 1; i = int(start); y = y[..., max(0, -i):]; i = max(0, i); n = min(y.shape[-1], s.x.shape[1] - i)
        if n <= 0:
            return
        y = y[..., :n]; p = (np.broadcast_to(np.asarray(pan, float), (n,)) + 1) * np.pi / 4; gl, gr = np.cos(p) * np.sqrt(2), np.sin(p) * np.sqrt(2); late = int(abs(float(np.mean(pan))) * 0.00035 * SR); side = float(np.mean(pan)) > 0
        for ch, g in ((0, gl), (1, gr)):
            z = (y if m else y[ch]) * g * lin(db); d = late if (ch == 0) == side else 0; s.x[ch, i + d:i + d + n - d if d else i + n] += z[:n - d] if d else z

    def out(s):
        if s.ir is None or not s.wet:
            return s.x[:, :N]
        m = 1 << (s.x.shape[1] + s.ir.shape[1] - 1).bit_length(); w = np.fft.irfft(np.fft.rfft(s.x, m) * np.fft.rfft(s.ir, m), m); return s.x[:, :N] + s.wet * w[:, :N]


ALLEY = Bus(room(0.7, 120, 7000, ((0.011, 0.5), (0.019, 0.45), (0.031, 0.35), (0.047, 0.28)), 2), 0.45)
ROAD = Bus(room(1.3, 100, 5500, ((0.028, 0.3), (0.053, 0.25), (0.084, 0.2)), 3), 0.30)
SKY = Bus(room(2.8, 70, 1800, ((0.31, 0.20), (0.52, 0.16), (0.83, 0.10)), 4), 0.26)  # 维港：对岸和山传回来的回声
DRY = Bus()


def curve(points, n, start=1.0, hop=1):
    """帧号–数值折线，按采样点（或每 hop 个采样点）插值。"""
    f, v = zip(*points); return np.interp(start + np.arange(n) * hop / SR * FPS, f, v)


def rain():
    n = at(781); g = lin(curve([(1, -36), (150, -36), (186, -37), (189, -46), (192.9, -46), (193, -36), (215, -34), (289, -31), (400, -29), (456, -30), (468, -22), (512, -22), (540, -29), (690, -31), (721, -33), (780, -64)], n))
    for ch in range(2):
        body = hiss(n, 900, 9000, 3) + 0.35 * hiss(n, 250, 900, 2); sh = np.interp(np.arange(n), np.arange(0, n + SR, SR // 5), 1 + 0.12 * RNG.standard_normal(len(np.arange(0, n + SR, SR // 5)))); y = np.zeros((2, n)); y[ch] = body * sh * g * 0.9; DRY.put(y, 0)
    # 近处一滴一滴的：打水洼是向上滑的“咚”，打铁皮和车顶是短促的“嗒”
    tin = curve([(1, 0.25), (193, 0.25), (456, 0.35), (468, 1.0), (512, 1.0), (545, 0.3), (780, 0.2)], n); rate = curve([(1, 26), (289, 30), (468, 95), (512, 95), (545, 35), (700, 24), (780, 4)], n)
    for i in np.where(RNG.random(n) < rate / SR)[0]:
        t = secs(0.09); near = RNG.random() ** 2.2
        if RNG.random() < 0.55 * tin[i] + 0.1:
            y = sum(a * np.sin(2 * np.pi * RNG.uniform(700, 4200) * t) * np.exp(-t / RNG.uniform(0.004, 0.02)) for a in (1, 0.7, 0.5)) + 0.6 * RNG.standard_normal(len(t)) * np.exp(-t / 0.0012); lv = -9
        else:
            f0 = RNG.uniform(900, 2600); y = np.sin(2 * np.pi * (f0 * t + f0 * 5 * t * t)) * np.exp(-t / RNG.uniform(0.006, 0.022)) * np.minimum(1, t / 0.0008); lv = -13
        y[-200:] *= np.linspace(1, 0, 200); (ALLEY if i < at(405) else ROAD).put(y * g[i], i, lv + 17 + 14 * np.log10(near + 0.03), RNG.uniform(-0.95, 0.95))


def hum(n, f0=100.0, top=24, slope=0.9, seed=0):
    """变压器、镇流器的嗡声：100 Hz 和它的整数倍，每个分量各自轻轻起伏。"""
    r = np.random.default_rng(seed); t = np.arange(n) / SR; y = np.zeros(n); k = np.arange(0, n + SR, SR // 8)
    for h in range(1, top + 1):
        y += h ** -slope * (1.4 if h % 2 else 0.8) * np.sin(2 * np.pi * f0 * h * t + r.uniform(0, 6.28)) * np.interp(np.arange(n), k, 1 + 0.18 * r.standard_normal(len(k)))
    return rms(y)


def click(bright=1.0, seed=0, size=1.0):
    """继电器、断路器的“咔”：一下脆响加几个很快消失的金属共振。"""
    r = np.random.default_rng(seed); t = secs(0.12 * size); y = 0.9 * r.standard_normal(len(t)) * np.exp(-t / 0.0011)
    for f in r.uniform(500, 2200 + 3600 * bright, 7):
        y += 0.55 * np.sin(2 * np.pi * f * t + r.uniform(0, 6.28)) * np.exp(-t / r.uniform(0.004, 0.022 * size))
    return y / np.abs(y).max()


def sparks(seconds, seed, density=260):
    n = int(seconds * SR); r = np.random.default_rng(seed); t = np.arange(n) / SR; y = np.zeros(n + 400)
    for i in np.where(r.random(n) < density / SR * np.exp(-t / (seconds * 0.45)))[0]:
        k = r.integers(20, 160); y[i:i + k] += r.standard_normal(k) * np.exp(-np.arange(k) / (k * 0.25)) * r.random() ** 2
    y += 0.10 * r.standard_normal(len(y)) * np.exp(-np.arange(len(y)) / (0.3 * n)) * (np.sin(2 * np.pi * 100 * np.arange(len(y)) / SR) > 0.2); return band(y, 1800, 15000) / (np.abs(y).max() + 1e-9)


def dive(f0, f1, seconds, hold=0.35, drive=1.6):
    """低音下潜：频率往下滑，轻微过载，让小喇叭也听得见。"""
    t = secs(seconds); y = np.tanh(drive * tone(f1 + (f0 - f1) * np.exp(-t / (seconds * hold)))) / np.tanh(drive); return y * np.minimum(1, t / 0.004) * np.minimum(1, (seconds - t) / (0.35 * seconds))


def power():
    """第 1–2 幕的电：嗡声、蓄力、跳闸、静默、合闸、逐块通电。"""
    n = at(187); y = hum(n, 100, 14, 1.3, 1); g = np.ones(n)
    for a, b, d in ((169, 172, 0.35), (181, 184, 0.75)):
        i, j = at(a), at(b); w = np.random.default_rng(int(a)).random(12); g[i:j] = 1 + d * (np.interp(np.linspace(0, 11, j - i), np.arange(12), w) * 2 - 1.3)
    DRY.put(y * g, 0, -44, 0.11); DRY.put(np.stack([hiss(n, 40, 120), hiss(n, 40, 120)]), 0, -41)
    for f, d in ((169, -32), (170.5, -35), (181, -27), (182.4, -31), (183.6, -29)):
        ALLEY.put(click(0.4, int(f * 10)), at(f), d, 0.14)
    a, b = at(145), at(187); m = b - a; u = np.arange(m) / m; y = tone(30 + 30 * u ** 1.6) + 0.35 * tone(60 + 60 * u ** 1.6) + 0.10 * hiss(m, 120, 700) * u ** 2; DRY.put(np.tanh(1.3 * y) * lin(-34 + 34 * u ** 0.8) * np.minimum(1, (m - np.arange(m)) / 60), a, -19)
    ALLEY.put(click(0.55, 5, 2.2), at(187), -10, 0.14); ALLEY.put(dive(150, 70, 0.12), at(187), -14, 0.14)
    # 第 193 帧：总闸合上。所有东西都从同一个采样点起
    z = at(193); t = secs(2.6); r = np.random.default_rng(193); metal = np.zeros(len(t))
    for f, d, v in ((187, 0.55, 0.8), (274, 0.50, 0.9), (411, 0.42, 1.0), (563, 0.36, 0.9), (742, 0.30, 0.8), (1013, 0.26, 0.8), (1370, 0.20, 0.7), (1822, 0.16, 0.6), (2467, 0.12, 0.5), (3313, 0.09, 0.4), (4421, 0.06, 0.35)):
        metal += v * np.sin(2 * np.pi * f * (1 + r.uniform(-0.004, 0.004)) * t + r.uniform(0.6, 2.2)) * np.exp(-t / d)
    slam = 1.6 * np.tanh(2.2 * tone(44 + 95 * np.exp(-t / 0.035)) * np.exp(-t / 0.22)) + 0.30 * metal + 1.3 * r.standard_normal(len(t)) * np.exp(-t / 0.0035) + 0.55 * hiss(len(t), 90, 900) * np.exp(-t / 0.07)
    slam += 0.35 * np.roll(np.pad(slam, (int(0.052 * SR), 0))[:len(t)], 0); ALLEY.put(slam / np.abs(slam).max(), z, 1.5, 0)
    m = int(1.5 * SR); u = np.arange(m) / SR; DRY.put(rms(np.tanh(2.5 * hum(m, 100, 30, 0.55, 7))) * np.minimum(1, u / 0.02) * np.exp(-u / 0.38), z, -13)
    DRY.put(dive(80, 28, 1.55), z, -8)
    q = secs(0.5); ALLEY.put(hiss(len(q), 2500, 14000) * np.exp(-q / 0.07) * (0.6 + 0.4 * np.sign(np.sin(2 * np.pi * 100 * q))), at(194), -13)
    for r_ in rows('', '电火花'):
        ALLEY.put(sparks((r_['b'] - r_['a']) / FPS, int(r_['a']) + int(r_['pan'] * 100)), at(r_['a']), r_['db'] + 3, r_['pan'])
    for i in range(15):  # 招牌由近到远一块块亮：越远越闷、越靠混响
        far = i / 14; c = band(click(1 - 0.75 * far, 40 + i), 200, 9000 - 7300 * far); s = z + int((0.030 + 0.245 * far ** 1.25) * SR); ALLEY.put(c, s, -9 - 13 * far, (0.55 - 0.5 * far) * (-1) ** i); SKY.put(c, s, -30 + 5 * far)
    q = secs(1.6); ROAD.put(rms(band(np.random.default_rng(8).standard_normal(len(q)), 40, 260)) * np.exp(-q / 0.30) + dive(70, 36, 1.6), at(198), -16)
    for r_ in rows('', '招牌补闪'):
        m = int((r_['b'] - r_['a']) / FPS * SR); t = np.arange(m) / SR; gate = (np.sin(2 * np.pi * 9.5 * t) > -0.1) * 1.0; ALLEY.put(hiss(m, 1500, 9000) * (np.sin(2 * np.pi * 100 * t) > 0.3) * gate * np.minimum(1, (m - np.arange(m)) / 400), at(r_['a']), r_['db'] - 4, r_['pan'])
    a, b = at(197), at(456); m = b - a; g = lin(curve([(197, -40), (201, -19), (225, -22), (289, -24), (400, -26), (440, -30), (456, -60)], m, 197))
    for ch in range(2):
        k = np.arange(0, m + SR, SR // 3); y = np.zeros((2, m)); y[ch] = hum(m, 100, 28, 0.75, 20 + ch) * g * np.interp(np.arange(m), k, 1 + 0.25 * np.random.default_rng(30 + ch).standard_normal(len(k))); DRY.put(y, a, -5)


def wind():
    """一条贯穿的风声：大小照踩点表，亮度跟着真实的飞行速度走。"""
    a, b = 285, 1300; k = (at(b) - at(a)) // 512; f = a + np.arange(k) * 512 / SR * FPS; v = np.interp(f, np.arange(1, END + 1), SPEED)
    d = curve([(285, -80), (289, -44), (330, -25), (360, -18), (379, -13.5), (396, -15), (411, -12), (432, -15), (440, -12), (452, -8), (458.6, -8.5), (459.6, -70), (512, -70), (522, -30), (548, -12), (580, -13), (602, -14), (632, -16), (646, -25), (662, -26), (675, -15), (685, -8.5), (700, -10), (736, -12), (790, -22), (850, -27), (918, -27), (932, -18), (954, -9), (975, -12), (990, -19), (1000, -17), (1032, -11), (1062, -18), (1080, -26), (1110, -33), (1127, -37), (1142, -23), (1180, -12), (1206, -8), (1222, -10), (1240, -20), (1275, -46), (1290, -80)], k, a, 512)
    gust = np.convolve(RNG.standard_normal(k + 40), np.hanning(22), 'valid')[:k]; g = lin(d + 1.6 * gust / gust.std()); fc = np.clip(170 + 34 * v, 200, 2300) * 2 ** (0.10 * gust / gust.std()); w = np.full(k, 1.15)
    pan = curve([(285, 0), (396, 0), (411, -0.4), (432, 0), (1000, 0.6), (1016, 0.75), (1032, 0.1), (1048, -0.7), (1062, -0.2), (1080, 0), (1300, 0)], k * 512, a); mid = swept(g, fc, w, 0.35)
    ROAD.put(mid, at(a), -8.5, pan * 0.8)
    for ch in range(2):
        y = np.zeros((2, k * 512)); y[ch] = swept(g, fc * 1.25, w, 0.2); DRY.put(y, at(a), -11)
    for r in rows('风切', '擦过'):  # 一块块招牌贴身掠过
        half = max(0.07, (r['b'] - r['a']) / 2 / FPS); m = int(2 * half * 2.4 * SR) // 512 + 1; x = (np.arange(m) * 512 / SR - half * 1.5) / half; e = np.where(x < 0, np.exp(-(x / 0.42) ** 2), np.exp(-(x / 0.62) ** 2)); y = swept(e, 1500 * 2 ** (-0.55 * np.tanh(x * 2.2)) + 200, np.full(m, 0.9))
        ROAD.put(y / (np.abs(y).max() + 1e-9), at(r['hit']) - int(half * 1.5 * SR), r['db'] + 6, r['pan'] * np.clip(np.interp(np.arange(len(y)) / SR, [0, half * 1.5, half * 2.2], [0.15, 0.75, 1.0]), 0, 1))


def low():
    """低音下潜和长音。"""
    a = at(434); m = at(459) - a; t = np.arange(m) / SR; DRY.put(np.tanh(1.7 * tone(60 - 30 * (t / t[-1]) ** 0.8)) * np.minimum(1, t / 0.5) * np.minimum(1, (m - np.arange(m)) / 300), a, -13)
    m = int(0.42 * SR); u = np.arange(m) / m; ROAD.put(hiss(m, 400, 5000) * u ** 3, at(459) - m, -12); DRY.put(dive(64, 33, 1.0), at(459), -12); DRY.put(dive(58, 32, 1.0), at(646), -16)
    a, b = at(830), at(960); m = b - a; t = np.arange(m) / SR; e = lin(curve([(830, -40), (860, -14), (902, 0), (935, -8), (960, -50)], m, 830)); DRY.put((tone(np.full(m, 27.5)) + 0.8 * tone(np.full(m, 36.7), 1) + 0.6 * tone(np.full(m, 41.3), 2) + 0.35 * tone(np.full(m, 55.2)) + 0.22 * tone(np.full(m, 82.9)) + 0.10 * hiss(m, 60, 300)) * e * (1 + 0.12 * np.sin(2 * np.pi * 0.7 * t)), a, -18)
    a, b = at(1127), at(1240); m = b - a; f = curve([(1127, 70), (1206, 32), (1235, 25), (1240, 25)], m, 1127); e = lin(curve([(1127, -36), (1165, -12), (1206, 0), (1222, -5), (1240, -44)], m, 1127)); DRY.put(np.tanh(1.6 * (tone(f) + 0.35 * tone(2 * f))) * e, a, -13)
    a, b = at(1332), at(1440); m = b - a; e = lin(curve([(1332, -44), (1350, -8), (1375, 0), (1440, -10)], m, 1332)); SKY.put(sum(v * tone(np.full(m, h) * (1 + 0.0008 * np.sin(np.arange(m) / SR * w)), w) for h, v, w in ((36.7, 1, 1.1), (55.0, 0.6, 1.7), (73.4, 0.45, 2.3), (110.0, 0.22, 0.9), (146.8, 0.10, 1.4))) * e, a, -21)
    a, b = at(721), at(1201); m = b - a; e = lin(curve([(721, -50), (760, -28), (950, -32), (1127, -34), (1200, -60)], m, 721)); SKY.put(np.stack([hiss(m, 60, 420, 3), hiss(m, 60, 420, 3)]) * e, a, 0)
    a = at(1240); m = N - a; e = lin(curve([(1240, -60), (1290, -28), (1440, -28)], m, 1240)); w = np.interp(np.arange(m), np.arange(0, m + SR, SR // 2), 1 + 0.35 * RNG.standard_normal(len(np.arange(0, m + SR, SR // 2)))); DRY.put(np.stack([hiss(m, 200, 1300, 2) * w, hiss(m, 200, 1300, 2) * np.roll(w, SR // 3)]) * e, a, 0)


def cars():
    for r in rows('车辆'):
        h = (r['b'] - r['a']) / 2 / FPS; big = '巴士' in r['名称']; m = int(2.6 * h * SR) // 512; x = (np.arange(m) * 512 / SR - 1.3 * h) / h; e = 1 / (1 + (x / 0.33) ** 2) - 1 / (1 + (1.3 / 0.33) ** 2); y = rms(swept(np.maximum(e, 0), (1100 if big else 1700) * 2 ** (-0.35 * np.tanh(x * 3)), np.full(m, 1.3), 0.3)); n = len(y)
        i = at(r['hit']) - int(1.3 * h * SR); pan = r['pan'] * np.interp(np.linspace(-1.3, 1.3, n), [-1.3, -0.2, 0.25, 1.3], [0.12, 0.5, 1, 1]); ROAD.put(y, i, r['db'] - (6 if r['主次'] == '主' else 0), pan)
        t = np.linspace(-1.3, 1.3, n); f0 = (31 if big else 47) * 2 ** (-0.09 * np.tanh(t * 3)); eng = sum(k ** -0.8 * tone(f0 * k, k * 1.7) for k in range(1, 14)) * np.interp(t, np.linspace(-1.3, 1.3, m), np.maximum(e, 0)) ** 0.8; ROAD.put(rms(eng), i, r['db'] - (5 if r['主次'] == '主' else 10), pan)
        if r['主次'] == '主':
            q = secs(0.55); ROAD.put(hiss(len(q), 1800, 11000) * np.minimum(1, q / 0.01) * np.exp(-q / 0.13), at(r['hit'] - 14), r['db'] - 8, 0.55)


def boom(dist, seed, small=False):
    r = np.random.default_rng(seed); t = secs(0.9 if small else 2.6); s = 0.55 if small else 1.0; far = np.clip((dist - 300) / 500, 0, 1); a = np.minimum(1, t / 0.0025)
    y = 0.55 * tone(48 + r.uniform(40, 70) * np.exp(-t / 0.05)) * np.exp(-t / (0.15 * s)) + 1.1 * rms(band(r.standard_normal(len(t)), 75, 380 - 90 * far)) * np.exp(-t / (0.085 * s)) + (1.45 - 0.5 * far) * rms(band(r.standard_normal(len(t)), 300, 2300 - 700 * far)) * np.exp(-t / 0.032)
    if not small:
        y += 0.07 * rms(band(r.standard_normal(len(t)), 55, 260)) * np.minimum(1, t / 0.12) * np.exp(-t / 0.75)
    y = np.tanh(1.5 * y * a) * np.minimum(1, (len(t) - np.arange(len(t))) / 2000); return y / np.abs(y).max()


def fireworks():
    for r in rows('烟花'):
        s = int(r['序号'])
        if '趸船' in r['名称']:
            for j, p in enumerate((-0.6, -0.35, 0.3)):
                SKY.put(boom(420, 900 + s * 3 + j, True), at(r['hit']) + int((0.02 + 0.085 * j) * SR), r['db'] - 1, p); q = secs(0.75); SKY.put(hiss(len(q), 1200, 5200) * np.minimum(1, q / 0.06) * np.exp(-q / 0.22), at(r['hit']) + int((0.05 + 0.085 * j) * SR), r['db'] - 17, p)
            continue
        d = float(r['距离（米）'] or 500); small = '小弹' in r['名称']; SKY.put(boom(d, s, small), at(r['hit']), r['db'] + (1 if small else 8 if r['主次'] == '主' else 4), r['pan'] * 0.75); SKY.put(boom(700, s + 500, True), at(r['a']), r['db'] - 15, r['pan'] * 0.6)
        if s % 4 == 1 and not small:  # 有几发带升空哨音
            q = secs(1.3); SKY.put(tone(900 + 900 * q / 1.3 + 25 * np.sin(2 * np.pi * 17 * q)) * np.sin(np.pi * q / 1.3) ** 1.5, at(r['a'] + 4), r['db'] - 25, r['pan'] * 0.6)
        if any(k in r['名称'] for k in ('菊花', '椰树', '金柳')):  # 火星下坠时细碎的沙沙声
            g = np.random.default_rng(3000 + s); m = int((2.8 if '金柳' in r['名称'] else 1.7) * SR); u = np.arange(m) / m; y = np.zeros(m + 200)
            for i in np.where(g.random(m) < 170 / SR * np.sin(np.pi * u) ** 1.2)[0]:
                k = g.integers(30, 130); y[i:i + k] += g.standard_normal(k) * np.exp(-np.arange(k) / (k * 0.3)) * g.random() ** 2
            y = band(y, 1500, 6500); SKY.put(y / (np.abs(y).max() + 1e-9), at(r['hit'] + 9), r['db'] - 13, r['pan'] * 0.7)


def crowd():
    """两岸很远的一声声惊呼：几十个随机音高的嗓音叠在一起，低通以后只剩“哦——”。"""
    a = 1226; m = at(1372) - at(a); t = np.arange(m) / SR; y = np.zeros((2, m)); r = np.random.default_rng(77)
    for f, n in ((1232, 26), (1259, 18), (1290, 22), (1332, 40), (1345, 34)):
        for _ in range(n):
            s = (f - a) / FPS + r.uniform(0.15, 0.7); L = r.uniform(0.8, 1.7); u = np.clip((t - s) / L, 0, 1); f0 = r.choice([1, 1.9]) * r.uniform(120, 200) * (1 + 0.22 * np.sin(np.pi * u ** 0.7)); i = u > 0; ph = np.cumsum(f0) / SR * 2 * np.pi; v = sum(k ** -1.0 * np.sin(k * ph) for k in range(1, 7)) * np.sin(np.pi * u) ** 1.3 * i; y[r.integers(2)] += v * r.uniform(0.4, 1)
    y = np.stack([band(c, 300, 1100) for c in y]); SKY.put(y / np.sqrt((y ** 2).mean()), at(a), -37)


def master():
    x = ALLEY.out() + ROAD.out() + SKY.out() + DRY.out(); cut = at(187); quiet = np.ones(N); quiet[cut:at(193)] = np.interp(np.arange(at(193) - cut), [0, int(0.05 * SR), at(193) - cut - 40, at(193) - cut], [1, 0.55, 0.55, 1]); x = x * quiet  # 合闸前的 0.25 秒几乎什么都不留
    m = 1 << (N - 1).bit_length(); f = np.fft.rfftfreq(m, 1 / SR); x = np.fft.irfft(np.fft.rfft(x, m) * (f ** 4 / (f ** 4 + 22 ** 4)), m)[:, :N]
    x *= 0.92; pk = np.abs(x).max(0); w = int(0.004 * SR); hold = np.max(np.lib.stride_tricks.sliding_window_view(np.pad(pk, (w, w)), 2 * w + 1)[:, ::8], 1); need = np.minimum(1, 0.86 / np.maximum(hold, 1e-9))  # 限幅：提前 4 毫秒压下去，60 毫秒放回来
    g = np.empty(N); q, rel = 1.0, 1 - np.exp(-1 / (0.06 * SR))
    for i, v in enumerate(need.tolist()):
        q = v if v < q else q + (v - q) * rel; g[i] = q
    k = np.hanning(2 * w // 2 + 1); g = np.convolve(np.pad(g, (len(k) // 2, len(k) // 2), 'edge'), k / k.sum(), 'valid')[:N]; x = np.clip(x * g, -0.89, 0.89)
    i = at(1369); u = np.arange(N - i) / (N - i); x[:, i:] *= np.cos(np.pi / 2 * u) ** 1.6; return x


if __name__ == '__main__':
    out = Path(sys.argv[1]) if len(sys.argv) > 1 else HERE.parent / 'out/sound.wav'; out.parent.mkdir(parents=True, exist_ok=True)
    for part in (rain, power, wind, low, cars, fireworks, crowd):
        part()
    y = master(); b = np.round(y.T * (2 ** 23 - 1)).astype('<i4').reshape(-1, 1).view(np.uint8).reshape(-1, 4)[:, :3]
    with wave.open(str(out), 'wb') as w:
        w.setnchannels(2); w.setsampwidth(3); w.setframerate(SR); w.writeframes(b.tobytes())
    print(f'{out}  {y.shape[1] / SR:.3f} 秒  峰值 {20 * np.log10(np.abs(y).max()):.1f} dBFS')
