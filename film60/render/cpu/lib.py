"""后期公用：读原始帧、跨帧累积、OIDN 降噪、两层合成、景深、拖影、雨丝。工作目录由环境变量 FILM60_CPU 给出，run.sh 会设好。"""
import ctypes as C
import os
from pathlib import Path

import cv2
import numpy as np
import zstandard

from pack import unpack

WORK = Path(os.environ['FILM60_CPU']); HOME = Path(os.environ.get('FILM60_HOME', '/opt/film60'))
A, B, T = (C.CDLL(str(WORK / f'{n}.so')) for n in ('accumulate', 'layers', 'tubes')); O = C.CDLL(str(next(HOME.glob('venv/lib/python3*/site-packages/bpy/lib/libOpenImageDenoise.so.2'))))  # 降噪用 Blender 自带的那一份
for n in ('oidnNewDevice', 'oidnNewFilter'):
    getattr(O, n).restype = C.c_void_p
f32 = np.float32; fp = lambda a: a.ctypes.data_as(C.POINTER(C.c_float)); u8 = lambda a: a.ctypes.data_as(C.POINTER(C.c_uint8)); table = lambda n: dict(np.load(WORK / n))
M, FOC = table('meta.npz'), table('focus.npz'); NOBJ = M['roots'].shape[1] + 1


class Denoiser:
    def __init__(s, W, H, threads=4, quality=5):
        s.d = C.c_void_p(O.oidnNewDevice(1)); O.oidnSetDeviceInt(s.d, b'numThreads', threads); O.oidnSetDeviceBool(s.d, b'setAffinity', False); O.oidnCommitDevice(s.d); s.W, s.H, s.q = W, H, quality; s.F = {}

    def run(s, col, alb=None, nor=None, name='color', clean=False):
        """name='color' 降噪画面；'albedo'、'normal' 预先清理辅助图。"""
        key = (name, alb is not None, clean)
        if key not in s.F:
            f = C.c_void_p(O.oidnNewFilter(s.d, b'RT')); b = {k: np.zeros((s.H, s.W, 3), f32) for k in ([name] + (['albedo', 'normal'] if alb is not None else []) + ['output'])}
            for k, v in b.items(): O.oidnSetSharedFilterImage(f, k.encode(), v.ctypes.data_as(C.c_void_p), 3, C.c_size_t(s.W), C.c_size_t(s.H), C.c_size_t(0), C.c_size_t(0), C.c_size_t(0))
            if name == 'color': O.oidnSetFilterBool(f, b'hdr', True); O.oidnSetFilterBool(f, b'cleanAux', clean)
            O.oidnSetFilterInt(f, b'quality', s.q); O.oidnCommitFilter(f); s.F[key] = (f, b)
        f, b = s.F[key]; b[name][:] = col
        if alb is not None: b['albedo'][:] = alb; b['normal'][:] = nor
        O.oidnExecuteFilter(f); e = C.c_char_p()
        if O.oidnGetDeviceError(s.d, C.byref(e)): raise RuntimeError(e.value)
        return b['output'].copy()


def flat(alb, n, z, rough, f):
    """湿漆面（斑马线、路边线、路面字）上有些点记下的是倒影里那样东西的颜色和朝向，跨帧累积会把它们当成别的东西，噪点平均不掉。漆面是平的，直接摆正；颜色只换孤零零的和亮得离谱的点。积水不动，倒影的细节要靠它们。"""
    H, W = z.shape; c = M['cam'][f].astype(f32); k = 36 / (W * M['lens'][f]); h = z * (((np.arange(W, dtype=f32) + .5 - W / 2) * k * c[2, 0])[None] - ((np.arange(H, dtype=f32) + .5 - H / 2) * k * c[2, 1])[:, None] - c[2, 2]) + c[2, 3]
    p = (z < 60) & ((np.abs(h) < .012) | (np.abs(h - .15) < .012)) & (rough > .6); n[p] = (0, 0, 1)
    for _ in range(2):
        a1 = cv2.medianBlur(alb, 3); b = np.abs(alb - a1).max(-1) > .12; b = p & b & ((cv2.boxFilter((~b).astype(f32), -1, (3, 3), normalize=False, borderType=cv2.BORDER_REPLICATE) > 6.5) | (alb.max(-1) > .68)); alb[b] = a1[b]


def pane(alb, n, z, idx, rough):
    """车窗：多数光线穿过玻璃，记下车厢里的东西；少数在玻璃上反射，记下的是玻璃。孤零零的换成周围那一层，不然跨帧对齐时扶手和座椅的边会碎。"""
    H, W = z.shape; v = cv2.medianBlur(idx, 3); v = (v > .5) & (v < 99)
    if not v.any(): return
    for _ in range(3):
        m = cv2.medianBlur(z, 3); b = v & (np.abs(z - m) > .04 * m); b &= cv2.boxFilter((~b).astype(f32), -1, (3, 3), normalize=False, borderType=cv2.BORDER_REPLICATE) > 6.5; y, x = np.where(b)
        if not len(y): break
        for dy, dx in ((0, -1), (0, 1), (-1, 0), (1, 0), (-1, -1), (1, 1), (-1, 1), (1, -1)):
            y1, x1 = np.clip(y + dy, 0, H - 1), np.clip(x + dx, 0, W - 1); g = np.abs(z[y1, x1] - m[y, x]) < .02 * m[y, x]
            for k in (alb, n, z, idx, rough): k[y[g], x[g]] = k[y1[g], x1[g]]
            y, x = y[~g], x[~g]
            if not len(y): break


def load(d, f):
    """一帧原始数据：补上被雾挡掉的点，法线转到世界坐标，天空深度记为 1e5。"""
    u = unpack(f'{d}/{f:04d}.fz'); alb = (u['alb'].astype(f32) / 255) ** 2; n = u['nor'].astype(f32) / 127; far = u['dep'] == 65535; z = np.exp2(u['dep'].astype(f32) / 65534 * 23 - 6); z[far] = 1e5; idx, rough = u['idx'].astype(f32), u['rough'].astype(f32) / 255; col = np.nan_to_num(u['col'].astype(f32), posinf=6e4)
    # 光线先在雨雾里拐了弯的点：没有深度，反照率和法线是雾的。颜色照用，几何从旁边没被挡的点借
    H, W = z.shape; near = cv2.boxFilter((~far).astype(f32), -1, (3, 3), normalize=False, borderType=cv2.BORDER_REPLICATE); hole = far & (near >= 4); todo, ok = hole.copy(), ~far
    for dy, dx in ((0, -1), (0, 1), (-1, 0), (1, 0), (-1, -1), (1, 1), (-1, 1), (1, -1)) * 2:
        ys, xs = np.where(todo); y1, x1 = np.clip(ys + dy, 0, H - 1), np.clip(xs + dx, 0, W - 1); g = ok[y1, x1]; ys, xs, y1, x1 = ys[g], xs[g], y1[g], x1[g]
        for m in (alb, n, z, idx, rough): m[ys, xs] = m[y1, x1]
        ok[ys, xs] = True; todo[ys, xs] = False
        if not todo.any(): break
    pane(alb, n, z, idx, rough)
    sky = z >= 1e5; alb[sky] = 0; n[sky] = 0; rough[sky] = 1; n[..., 2] *= -1; n = np.ascontiguousarray(n @ M['cam'][f][:3, :3].T.astype(f32), f32)
    flat(alb, n, z, rough, f)
    return dict(f=f, col=col, alb=np.ascontiguousarray(alb), nor=n, dep=z.astype(f32), idx=idx, rough=rough, hole=hole)


def depth(raw, layer, f):
    """画雨丝用的深度。被雾挡掉的点没有深度，不补的话墙后面的雨会从这些点漏出来，变成一片小白点。高楼那段直接用干净层的。"""
    if os.path.exists(f'{layer}/{f:04d}.fz'):
        d = unpack(f'{layer}/{f:04d}.fz')['dep']; z = np.exp2(d.astype(f32) / 65534 * 23 - 6); z[d == 65535] = 1e5; return z
    d = unpack(f'{raw}/{f:04d}.fz')['dep']; far = d == 65535; z = np.exp2(d.astype(f32) / 65534 * 23 - 6); near = cv2.boxFilter((~far).astype(f32), -1, (3, 3), normalize=False, borderType=cv2.BORDER_REPLICATE); z[far] = 0
    for _ in range(2): z = np.where((z == 0) & (near >= 4), cv2.dilate(z, np.ones((3, 3), np.uint8)), z)
    z[z == 0] = 1e5; return cv2.medianBlur(z.astype(f32), 3)


def limit(col, k=100.0, base=2.0, n=7, win=31, many=2):
    """每个点最多该有多亮：自己那一帧周围一圈的平均乘 k，超过又孤零零的才有可能是噪点。成片出现的是真的（比如车头灯在湿地上的倒影），不压。"""
    L = col @ np.array([.2126, .7152, .0722], f32); s = np.minimum(L, base); m = (base + k * np.maximum(cv2.boxFilter(s, -1, (n, n), normalize=False) - s, 0) / (n * n - 1)).astype(f32); m[cv2.boxFilter((L > m).astype(f32), -1, (win, win), normalize=False) > many + .5] = 1e9; return m


def tone(c, s):
    """大尺度的亮度（对数），用来认出灯光变化。"""
    l = np.minimum(c @ np.array([.2126, .7152, .0722], f32), 6.0); return np.log(cv2.GaussianBlur(l, (0, 0), s) + 2e-3).astype(f32)


def mats(t, fs, W, H):
    """本帧相机空间 → 各相邻帧像素（齐次），每个会动的物体一套。"""
    out = np.zeros((len(fs), NOBJ, 3, 4), f32); c0 = M['cam'][t]
    for i, k in enumerate(fs):
        fx = W * M['lens'][k] / 36; w2c = np.linalg.inv(M['cam'][k]); P = np.array([[fx, 0, -W / 2, 0], [0, -fx, -H / 2, 0], [0, 0, -1, 0]])
        for o in range(NOBJ):
            Q = np.eye(4) if o == 0 else M['roots'][k, o - 1] @ np.linalg.inv(M['roots'][t, o - 1]); out[i, o] = P @ w2c @ Q @ c0
    return out


JITTER = 2.2  # 往前冲时，借用前几帧的光照要随机错开几个点，否则近处墙面会留下彩色细条纹


def accumulate(L, c0, kw, st=.35, sp=4.0, colors=None, nearest=1):
    """L 是相邻帧列表，c0 是本帧的位置，kw 是各帧权重。"""
    H, W = L[0]['dep'].shape; st_ = lambda k: np.ascontiguousarray(np.stack([x[k] for x in L]), f32); t = L[c0]['f']; m = mats(t, [x['f'] for x in L], W, H)
    o = [np.empty((H, W, 3), f32) for _ in range(3)] + [np.empty((H, W), f32)]; col = st_('col') if colors is None else np.ascontiguousarray(np.stack(colors), f32); kw = np.array(kw, f32); c2w = M['cam'][t][:3, :3].astype(f32).copy()
    A.accumulate(W, H, len(L), c0, C.c_float(W * M['lens'][t] / 36), fp(col), fp(st_('alb')), fp(st_('nor')), fp(st_('dep')), fp(st_('idx')), fp(st_('tone')), fp(st_('rough')), fp(st_('lim')), fp(m), NOBJ, fp(c2w), fp(kw), C.c_float(st), C.c_float(sp), nearest, *(fp(x) for x in o), C.c_float(JITTER))
    return o


def steady(D, L, c0, kw, sc=.45, sp=5.0):
    """把相邻几帧降噪后的画面对齐平均，顺带给出每个点到下一帧的位移。D 是画面列表，L 是对应的原始帧。"""
    H, W = L[0]['dep'].shape; st = lambda k: np.ascontiguousarray(np.stack([x[k] for x in L]), f32); t = L[c0]['f']; m = mats(t, [x['f'] for x in L], W, H); o, v = np.empty((H, W, 3), f32), np.empty((H, W, 2), f32)
    A.steady(W, H, len(L), c0, C.c_float(W * M['lens'][t] / 36), fp(np.ascontiguousarray(np.stack(D), f32)), fp(st('nor')), fp(st('dep')), fp(st('idx')), fp(st('rough')), fp(m), NOBJ, fp(np.array(kw, f32)), C.c_float(sc), C.c_float(sp), fp(o), fp(v)); return o, v


def tubes(d, ec, f):
    """中银大厦的灯管在画面的哪里：反照率纯白、够亮、位置在大厦的地盘以内。"""
    p = f'{ec}/{f:04d}.fz'; lay = os.path.exists(p); u = unpack(p if lay else f'{d}/{f:04d}.fz'); z = np.exp2(u['dep'].astype(f32) / 65534 * 23 - 6); H, W = z.shape; c = M['cam'][f].astype(f32); k = 36 / (W * M['lens'][f])
    x = (np.arange(W, dtype=f32) + .5 - W / 2) * k * z; y = -(np.arange(H, dtype=f32)[:, None] + .5 - H / 2) * k * z; px, py = (c[i, 0] * x + c[i, 1] * y - c[i, 2] * z + c[i, 3] for i in (0, 1))
    return (u['alb'].min(-1) > 248) & (u['dep'] != 65535) & (np.nan_to_num(u['col'].astype(f32), posinf=6e4).max(-1) > (4 if lay else 1.5)) & (np.abs(px + 187.6) < 45) & (np.abs(py - 143.5) < 60)


def straighten(img, tube):
    """采样少，又细又亮的灯管边缘全是随机毛刺，动起来会闪。顺着灯管的走向抹平，别处不动。"""
    if tube.sum() < 60: return img
    H, W = tube.shape; m = np.ascontiguousarray(cv2.GaussianBlur(cv2.dilate(tube.astype(f32), np.ones((7, 7), np.uint8)), (0, 0), 1.2), f32); o = np.ascontiguousarray(img, f32).copy(); T.edge(W, H, fp(o), fp(m)); return o


def smear(img, mv, shutter=.16):
    H, W = img.shape[:2]; o = np.empty_like(img); A.smear(W, H, fp(img), fp(mv), C.c_float(shutter), fp(o)); return o


class Rain:
    def __init__(s, gain=1.0, amax=.34, shutter=.16):
        r = np.load(WORK / 'rain.npz'); v = r['co'].reshape(-1, 6, 3); b, t = v[:, :3].mean(1), v[:, 3:].mean(1); rad = np.linalg.norm(v[:, 0] - b, axis=1); s.seg = np.c_[b, t, rad].astype(f32).copy(); s.kids = r['kids']; l = np.load(WORK / 'lights.npz'); s.E, s.P, s.N, s.on = (l[k] for k in ('E', 'P', 'N', 'rain')); nm = l['names']; s.kind = np.where(l['area'] > 0, 1.0, np.where([str(n).startswith('大灯') for n in nm], -np.cos(np.radians(31)), 0.0)); s.gain, s.amax, s.sh = gain, amax, shutter; A.rain.restype = C.c_int

    def draw(s, img, dep, t):
        if t >= len(s.on) or not s.on[t]: return 0
        H, W = dep.shape; off = (s.kids + M['rain'][t]).astype(f32).copy(); fx = W * M['lens'][t] / 36; K = np.array([[fx, 0, -W / 2, 0], [0, -fx, -H / 2, 0], [0, 0, -1, 0]]); inv = np.linalg.inv; a, b = inv(M['cam'][t]), inv(M['cam'][min(1440, t + 1)]); c0, c1 = (K @ a).astype(f32).copy(), (K @ (a * (1 - s.sh) + b * s.sh)).astype(f32).copy(); eye = M['cam'][t][:3, 3].astype(f32).copy()
        e, p = s.E[t], s.P[t]; g = (e.max(1) > 0) & (np.linalg.norm(p - eye, axis=1) < 60); lamp = np.c_[p[g], s.N[g], e[g], s.kind[g]].astype(f32).copy()
        return A.rain(W, H, fp(img), fp(dep), fp(s.seg), len(s.seg), fp(off), len(off), fp(c0), fp(c1), fp(eye), fp(lamp), len(lamp), C.c_float(fx), C.c_float(s.gain), C.c_float(s.amax))


def put(p, a):
    b = a.astype(np.float16); z = zstandard.ZstdCompressor(level=3).compress(b.view(np.uint8).reshape(-1, 2).T.tobytes()); t = str(p) + '.tmp'; open(t, 'wb').write(z); os.replace(t, p)


def get(p, H=720, W=1280): return np.ascontiguousarray(np.frombuffer(zstandard.ZstdDecompressor().decompress(open(p, 'rb').read()), np.uint8).reshape(2, -1).T).view(np.float16).reshape(H, W, 3).astype(f32)


def clean(d, f):
    """干净层：自发光、反照率、法线、深度、编号，没有雾也没有噪点。"""
    u = unpack(f'{d}/{f:04d}.fz'); z = np.exp2(u['dep'].astype(f32) / 65534 * 23 - 6); far = u['dep'] == 65535; z[far] = 1e5; n = u['nor'].astype(f32) / 127; n[far] = 0; n[..., 2] *= -1; a = (u['alb'].astype(f32) / 255) ** 2
    return dict(f=f, emi=np.nan_to_num(u['col'].astype(f32), posinf=6e4), alb=a, nor=np.ascontiguousarray(n @ M['cam'][f][:3, :3].T.astype(f32), f32), dep=z, idx=u['idx'].astype(f32), rough=np.where(far, 1, u['rough'].astype(f32) / 255).astype(f32))


def split(d, e):
    """把一帧原始画面拆成：余下的光、有没有打到东西、哪些点能用。"""
    if not os.path.exists(f'{d}/{e["f"]:04d}.fz'): H, W = e['dep'].shape; z = np.zeros((H, W), np.uint8); e.update(rem=np.zeros((H, W, 3), f32), hit=z, ok=z, tone=np.zeros((H, W), f32), miss=True); return e  # 隔帧渲的那一段：这一帧只有干净层，余下的光从前后帧借
    u = unpack(f'{d}/{e["f"]:04d}.fz'); c = np.nan_to_num(u['col'].astype(f32), posinf=6e4); hit = (u['dep'] != 65535); H, W = hit.shape; ok = np.empty((H, W), np.uint8); B.flat(W, H, fp(e['emi']), u8(ok), C.c_float(.05), C.c_float(.01)); e['rem'] = c - e['emi'] * hit[..., None]; e['hit'] = hit.astype(np.uint8); e['ok'] = ok; e['tone'] = tone(np.maximum(e['rem'], 0) * ok[..., None], 10); return e


def gather(L, c0, kw, st=.5, sp=4.0, cap=1e9):
    H, W = L[0]['dep'].shape; g = lambda k, t=f32: np.ascontiguousarray(np.stack([x[k] for x in L]), t); f = L[c0]['f']; m = mats(f, [x['f'] for x in L], W, H); c, h, w = np.empty((H, W, 3), f32), np.empty((H, W), f32), np.empty((H, W), f32)
    B.gather(W, H, len(L), c0, C.c_float(W * M['lens'][f] / 36), fp(g('rem')), u8(g('hit', np.uint8)), u8(g('ok', np.uint8)), fp(g('alb')), fp(g('nor')), fp(g('dep')), fp(g('idx')), fp(g('tone')), fp(g('rough')), fp(m), NOBJ, fp(np.array(kw, f32)), C.c_float(st), C.c_float(sp), C.c_float(cap), fp(c), fp(h), fp(w)); return c, h, w


def trans(h, w, dep, rad=10, sz=.12):
    H, W = dep.shape; o = np.empty((H, W), f32); B.trans(W, H, fp(h), fp(w), fp(dep), rad, C.c_float(sz), fp(o)); return o


def fill(c, w, dep, nor, rad=4):
    H, W = dep.shape; B.fill(W, H, fp(c), fp(w), fp(dep), fp(nor), rad); return c


def lens(x, dep, f, k=1.0):
    """按那一帧的焦距、光圈、对焦距离算弥散圆，做浅景深。"""
    H, W = dep.shape; F, N, S = M['lens'][f] / 1000, FOC['stop'][f], FOC['focus'][f]; coc = (F * F / (N * max(S - F, 1e-3)) * np.abs(dep - S) / np.maximum(dep, .05) / .036 * W * k).astype(f32); o = np.empty_like(x); B.lens(W, H, fp(x), fp(np.minimum(coc, 40)), fp(dep), fp(o)); return o


def ripple(c, idx, sigma=1.8, cap=8.0):
    if (idx == 100).any(): H, W = idx.shape; A.ripple(W, H, fp(c), fp(np.ascontiguousarray(idx, f32)), C.c_float(sigma), C.c_float(cap))
    return c
