"""把渲好的 EXR 压成小文件（每帧约 8 MB）再删原件：颜色半精度，反照率、法线、粗糙度 8 位，深度 16 位对数。
用法：python pack.py EXR目录 输出目录 要多少帧        凑够帧数就退出，没凑够一直等
"""
import os
import sys
import time
from pathlib import Path

import numpy as np
import zstandard

KEYS = ('col', 'alb', 'nor', 'dep', 'idx', 'rough')


def squeeze(p, q):
    import OpenEXR
    P = {}
    for a in OpenEXR.File(str(p)).parts:
        for k, v in a.channels.items(): P[k.split('.', 1)[1]] = v.pixels
    z = P['Depth.Z'].astype(np.float32); far = z >= 1e5; d = np.clip((np.log2(np.clip(z, 2 ** -6, 1e5)) + 6) / 23 * 65534, 0, 65534).astype(np.uint16); d[far] = 65535
    n = np.stack([P['Denoising Normal.' + c] for c in 'XYZ'], -1)
    e = next((P[k] for k in ('Emission', 'Emit') if k in P), None)  # 干净层只要自发光
    o = dict(col=np.ascontiguousarray((P['Combined'] if e is None else e)[..., :3]).astype(np.float16), alb=np.round(np.sqrt(np.clip(P['Denoising Albedo'].astype(np.float32), 0, 1)) * 255).astype(np.uint8), nor=np.round(np.clip(n, -1, 1) * 127).astype(np.int8), dep=d, idx=P['Object Index.X'].astype(np.uint8), rough=np.round(np.clip(P['Denoising Roughness.X'], 0, 1) * 255).astype(np.uint8))
    H, W = z.shape; C = zstandard.ZstdCompressor(level=3); B = []
    for k in KEYS:
        a = np.ascontiguousarray(o[k]); b = a.view(np.uint8).reshape(-1, a.itemsize).T.tobytes() if a.itemsize > 1 else a.tobytes(); B.append(C.compress(b))
    t = q.with_suffix('.tmp')
    with open(t, 'wb') as f:
        np.array([H, W] + [len(b) for b in B], np.int64).tofile(f)
        for b in B: f.write(b)
    os.replace(t, q)


def unpack(q):
    with open(q, 'rb') as f:
        h = np.fromfile(f, np.int64, 2 + len(KEYS)); H, W = int(h[0]), int(h[1]); D = zstandard.ZstdDecompressor(); o = {}
        for k, n in zip(KEYS, h[2:]):
            b = D.decompress(f.read(int(n))); t, c = dict(col=(np.float16, 3), alb=(np.uint8, 3), nor=(np.int8, 3), dep=(np.uint16, 1), idx=(np.uint8, 1), rough=(np.uint8, 1))[k]; s = np.dtype(t).itemsize
            a = np.frombuffer(b, np.uint8); a = np.ascontiguousarray(a.reshape(s, -1).T).view(t) if s > 1 else a.view(t); o[k] = a.reshape((H, W, c) if c > 1 else (H, W))
    return o


if __name__ == '__main__':
    src, dst, end = Path(sys.argv[1]), Path(sys.argv[2]), int(sys.argv[3]); dst.mkdir(parents=True, exist_ok=True)
    while len(list(dst.glob('[0-9]*.fz'))) < end:
        L = sorted(p for p in src.glob('[0-9]*.exr'))
        for p in L:
            q = dst / (p.stem + '.fz'); squeeze(p, q); u = unpack(q); assert u['col'].shape[:2] == u['dep'].shape and np.isfinite(u['col']).mean() > .999; p.unlink()
        time.sleep(3 if L else 6)
