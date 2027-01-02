#!/usr/bin/env python3
"""从地政总署三维图幅里提取建筑几何，压成小文件入库（夜景只用几何，不要白天的贴图）。

  python film60/assets/gov.py --sheet 11-SW-8B.zip --out film60/assets/gov/central_west.npz
  python film60/assets/gov.py --sheet 11-NW-24C.zip --out film60/assets/gov/west_kowloon.npz --min-height 45
  python film60/assets/gov.py --sheet 11-SW-9C.zip --out film60/assets/gov/central_east.npz
  python film60/assets/gov.py --sheet 11-SW-9D.zip --out film60/assets/gov/wan_chai.npz
  python film60/assets/gov.py --sheet 11-SW-14A.zip --out film60/assets/gov/admiralty.npz
--sheet 可以是图幅压缩包，也可以是解压后的文件夹（里面有 BUILDING/）。
输出：name 栋名；box 每栋的 E0,N0,Z0,E1,N1,Z1（香港 1980 方格网，米）；v 顶点（厘米整数，相对 origin）；f 三角形；b 每个三角形属于第几栋。
"""
import argparse, io, json, sys, zipfile
from pathlib import Path
import numpy as np

TYPE = {5120: np.int8, 5121: np.uint8, 5122: np.int16, 5123: np.uint16, 5125: np.uint32, 5126: np.float32}
WIDE = {'SCALAR': 1, 'VEC2': 2, 'VEC3': 3, 'VEC4': 4}


def accessor(g, buf, i):
    a = g['accessors'][i]; v = g['bufferViews'][a['bufferView']]; n, dt = WIDE[a['type']], np.dtype(TYPE[a['componentType']])
    at, step = v.get('byteOffset', 0) + a.get('byteOffset', 0), v.get('byteStride') or dt.itemsize * n
    return np.ndarray((a['count'], n), dt, buf, at, (step, dt.itemsize)).copy()


def building(g, buf):
    """一栋楼：顶点换成 (E, N, Z)，三角形按位置焊接。"""
    up = {c: i for i, n in enumerate(g['nodes']) for c in n.get('children', [])}

    def world(i):
        m = np.array(g['nodes'][i].get('matrix', np.eye(4).ravel()), float).reshape(4, 4).T
        return world(up[i]) @ m if i in up else m
    V, F, n = [], [], 0
    for i, nd in enumerate(g['nodes']):
        for p in g['meshes'][nd['mesh']]['primitives'] if 'mesh' in nd else ():
            m = world(i); v = accessor(g, buf, p['attributes']['POSITION']).astype(float) @ m[:3, :3].T + m[:3, 3]
            V.append(np.stack([v[:, 0], -v[:, 2], v[:, 1]], 1)); F.append(accessor(g, buf, p['indices']).reshape(-1, 3).astype(np.int64) + n); n += len(v)
    v, back = np.unique(np.round(np.concatenate(V) * 100).astype(np.int64), axis=0, return_inverse=True)
    f = back.ravel()[np.concatenate(F)]
    return v, f[(f[:, 0] != f[:, 1]) & (f[:, 1] != f[:, 2]) & (f[:, 2] != f[:, 0])]


def sheet(path):
    if path.is_dir():
        for p in sorted(path.glob('BUILDING/**/*.gltf')):
            yield p.stem, json.loads(p.read_bytes()), p.with_suffix('.bin').read_bytes()
        return
    z = zipfile.ZipFile(path); have = set(z.namelist())
    for n in sorted(x for x in have if x.startswith('BUILDING/') and x.endswith('.gltf')):
        yield Path(n).stem, json.loads(z.read(n)), z.read(n[:-5] + '.bin')


if __name__ == '__main__':
    a = argparse.ArgumentParser(); a.add_argument('--sheet', required=True); a.add_argument('--out', required=True); a.add_argument('--min-height', type=float, default=0)
    o = a.parse_args(); names, boxes, V, F, B, n = [], [], [], [], [], 0
    for name, g, buf in sheet(Path(o.sheet)):
        v, f = building(g, buf); lo, hi = v.min(0), v.max(0)
        if hi[2] - lo[2] < o.min_height * 100:
            continue
        B.append(np.full(len(f), len(names), np.uint16)); names.append(name); boxes.append([*(lo / 100), *(hi / 100)]); V.append(v); F.append(f + n); n += len(v)
    if not names:
        sys.exit('没找到 BUILDING/*.gltf，确认给的是 GLTF 格式的图幅')
    V, F = np.concatenate(V), np.concatenate(F); origin = V.min(0)
    np.savez_compressed(o.out, name=np.array(names), box=np.array(boxes, np.float32), origin=origin / 100, v=(V - origin).astype(np.int32), f=F.astype(np.uint32), b=np.concatenate(B))
    print(f'{len(names)} 栋，{len(F)} 个三角形，{Path(o.out).stat().st_size / 1e6:.1f} MB → {o.out}')
