"""一镜到底的变速运镜。路径、速度、朝向都写成按帧的关键点，逐帧算好再打进相机。

速度：先把控制点连成光滑曲线，再按“第几帧走到哪个点、当时多快”反推沿曲线走了多远，所以加速、骤停、悬停都能直接指定。
朝向：az 是水平方位（0 朝南，向右为正），pitch 是仰角，单位度。
"""
import math
import numpy as np
from timeline import END, FPS, ON
from world import street

ALLEY_U = 30.0  # 小巷在街道上的位置
ALLEY_AZ, STREET_AZ = 37.0, -53.0


def A(x, y, z):
    """小巷自身坐标 → 世界坐标。"""
    return street(ALLEY_U - x, 66.0 - y, z)


T = lambda u, v, z: street(u, v, z)
W = lambda x, y, z: np.array([x, y, z], float)

# (帧, 位置, 速度 m/s)。帧为 None 的点只管路线形状
PATH = [
    (1, A(0.12, 0.0, 0.36), 0.22), (120, A(0.06, 1.35, 0.36), 0.30), (192, A(0.03, 2.35, 0.38), 0.36), (240, A(0.0, 3.5, 0.46), 0.85), (283, A(0.0, 5.7, 0.78), 1.7),
    (331, A(-0.22, 14.3, 1.35), 7.0), (None, A(0.25, 27, 1.75), None), (379, A(0.15, 41, 2.2), 19.5), (None, A(0.85, 50, 2.6), None), (None, A(0.95, 56, 3.0), None),
    (411, T(31.6, 4.1, 3.6), 14.5), (None, T(37.5, 1.3, 4.6), None), (434, T(48, 0.55, 4.5), 19), (None, T(57, 0.5, 2.3), None), (454, T(66, 0.55, 1.15), 25),
    (475, T(77.6, 0.75, 1.45), 3.4), (510, T(81.6, 0.95, 1.75), 3.2), (560, T(106, -0.7, 6.6), 22), (None, T(124, 1.3, 6.3), None), (600, T(143, 0.4, 7.4), 24), (None, T(163, -1.5, 7.2), None),
    (640, T(182, -0.5, 7.9), 23), (664, T(196, 0.5, 7.3), 5.5), (680, T(199.6, 0.6, 7.6), 6.5), (721, T(235, 0.0, 14), 33),
    (None, W(70, -67, 17.5), None), (765, W(36, -61, 21.5), 31), (815, W(-20, -43, 30), 30), (862, W(-73, -10, 38.5), 27), (900, W(-112, 18, 47), 19), (950, W(-139, 6, 100), 42), (1000, W(-160, -112, 192), 78),
    (1062, W(-108, -372, 288), 86), (1115, W(-52, -545, 338), 66), (None, W(-78, -690, 322), None), (1190, W(-215, -860, 215), 148), (1280, W(-428, -1228, 54), 40), (1368, W(-470, -1302, 46), 7), (1440, W(-478, -1316, 45), 0.0),
]
AIM = [  # 帧, 水平方位, 仰角
    (1, 37, 3), (120, 37, 5.5), (192, 37, 6), (205, 37, 7.5), (288, 37, 8), (331, 37.5, 5), (379, 37, 3), (396, 27, 2), (411, -8, 0), (425, -42, -5), (438, -53, -8), (454, -54, 0), (468, -51, 9), (480, -49.5, 11),
    (497, -41, 11), (515, -45, 10), (535, -53, 7), (560, -54, 1), (600, -52, 0), (640, -53, 2), (664, -50, 9), (682, -54, 9), (721, -52, 13), (770, -34, 24), (820, -33, 34), (862, -20, 42), (900, -5, 46), (945, -12, 31), (985, 20, 6),
    (1020, 86, -9), (1050, 134, -4), (1072, 138, 1.5), (1115, 88, 9), (1150, 58, 3), (1190, 24, -5), (1230, -2, 1), (1280, -7.9, 7.8), (1440, -8.4, 8.8),  # 收尾取维港全景：左到会展，右到国金
]
LENS = [(1, 18), (192, 18), (288, 18), (379, 17), (454, 18), (480, 20), (515, 20), (560, 17), (660, 20), (721, 17), (820, 14), (900, 13), (970, 15.5), (1062, 17), (1190, 17), (1280, 18), (1440, 19.2)]
FOCUS = [(1, 3.2), (192, 4.5), (196, 8), (288, 9), (379, 25), (454, 14), (478, 6.5), (510, 5), (560, 25), (721, 60), (820, 120), (900, 230), (1050, 400), (1115, 130), (1190, 700), (1440, 900)]
STOP = [(1, 1.6), (288, 1.8), (454, 1.4), (510, 1.2), (560, 2.0), (721, 0.4), (900, 0.12), (1115, 0.12), (1190, 0.3), (1440, 0.5)]


def spline(t, P):
    """自然三次样条，返回可求值函数。"""
    t, P = np.asarray(t, float), np.asarray(P, float); n = len(t); h = np.diff(t); M = np.zeros((n, n)); r = np.zeros_like(P); M[0, 0] = M[-1, -1] = 1
    for i in range(1, n - 1):
        M[i, i - 1:i + 2] = h[i - 1], 2 * (h[i - 1] + h[i]), h[i]; r[i] = 6 * ((P[i + 1] - P[i]) / h[i] - (P[i] - P[i - 1]) / h[i - 1])
    m = np.linalg.solve(M, r)

    def at(x):
        x = np.clip(np.asarray(x, float), t[0], t[-1]); i = np.clip(np.searchsorted(t, x) - 1, 0, n - 2); a, b, k = (t[i + 1] - x)[..., None], (x - t[i])[..., None], h[i][..., None]
        return (m[i] * a ** 3 + m[i + 1] * b ** 3) / (6 * k) + (P[i] / k - m[i] * k / 6) * a + (P[i + 1] / k - m[i + 1] * k / 6) * b
    return at


def pchip(x, y, q, slope=None):
    """不过冲的三次插值；slope 里不是 nan 的地方用指定斜率。"""
    x, y = np.asarray(x, float), np.asarray(y, float); h, d = np.diff(x), np.diff(y) / np.diff(x); s = np.zeros(len(x)); w1, w2 = 2 * h[1:] + h[:-1], h[1:] + 2 * h[:-1]; ok = d[1:] * d[:-1] > 0
    s[1:-1][ok] = ((w1 + w2)[ok]) / (w1[ok] / d[:-1][ok] + w2[ok] / d[1:][ok]); s[0], s[-1] = d[0], d[-1]
    if slope is not None:
        s = np.where(np.isnan(slope), s, slope)
    i = np.clip(np.searchsorted(x, q, 'right') - 1, 0, len(x) - 2); u = (q - x[i]) / h[i]
    return (2 * u ** 3 - 3 * u ** 2 + 1) * y[i] + (u ** 3 - 2 * u ** 2 + u) * h[i] * s[i] + (3 * u ** 2 - 2 * u ** 3) * y[i + 1] + (u ** 3 - u ** 2) * h[i] * s[i + 1]


def smooth(a, sigma):
    r = int(4 * sigma) + 1; k = np.exp(-0.5 * (np.arange(-r, r + 1) / sigma) ** 2); k /= k.sum(); a = np.asarray(a, float); p = np.concatenate([2 * a[:1] - a[r:0:-1], a, 2 * a[-1:] - a[-2:-r - 2:-1]])
    return np.apply_along_axis(lambda c: np.convolve(c, k, 'valid'), 0, p)


def shake(f):
    """通电一刻的冲击：先猛一顶，再以约 10 Hz 衰减；另加随速度变大的轻微机身抖动由 track() 负责。返回 (右, 上, 滚转, 俯仰, 水平)。"""
    t = np.maximum(f - ON, 0) / FPS; on = f >= ON; e = np.where(on, np.exp(-t / 0.20), 0.0); w = 2 * np.pi * t
    return np.stack([0.016 * np.sin(9.0 * w + 0.4), 0.030 * np.sin(7.5 * w + 1.3), 0.95 * np.sin(8.3 * w + 0.9), 1.15 * np.sin(10.0 * w + 1.5), 0.60 * np.sin(8.9 * w + 2.4)], -1) * e[:, None]


def track():
    """每帧的相机状态：位置、方位、仰角、滚转、焦距、对焦距离、光圈、速度。"""
    P = np.array([p for _, p, _ in PATH]); d = np.concatenate([[0], np.cumsum(np.sqrt(np.linalg.norm(np.diff(P, axis=0), axis=1)))]); at = spline(d, P)  # 向心参数化，急转处不打圈
    q = np.concatenate([np.linspace(a, b, 160, endpoint=False) for a, b in zip(d[:-1], d[1:])] + [d[-1:]]); X = at(q); L = np.concatenate([[0], np.cumsum(np.linalg.norm(np.diff(X, axis=0), axis=1))])
    k = [i for i, (f, _, _) in enumerate(PATH) if f]; fr = np.array([PATH[i][0] for i in k], float); f = np.arange(1, END + 1, dtype=float); v = np.array([PATH[i][2] for i in k], float)
    s = smooth(pchip(fr, L[[i * 160 for i in k]], f, v / FPS), 2.2); pos = np.stack([np.interp(s, L, X[:, j]) for j in range(3)], 1); pos = smooth(pos, 1.2); speed = np.gradient(s) * FPS
    key = lambda K, j, g: smooth(pchip([r[0] for r in K], [r[j] for r in K], f), g)
    az, pitch, lens, focus, stop = key(AIM, 1, 4.0), key(AIM, 2, 4.0), key(LENS, 1, 4), key(FOCUS, 1, 3), key(STOP, 1, 3)
    # 侧倾：按横向加速度，像无人机转弯；高空大景别时压到很小
    vel = np.gradient(pos, axis=0) * FPS; acc = np.gradient(smooth(vel, 3), axis=0) * FPS; r = np.radians(az); right = np.stack([np.cos(r), -np.sin(r)], 1); lat = (acc[:, :2] * right).sum(1)
    roll = smooth(np.clip(np.degrees(np.arctan2(lat, 9.81)) * 0.75, -34, 34), 5) * np.interp(f, [1, 283, 700, 790, 1120, 1210, 1440], [0, 1, 1, 0.16, 0.10, 0, 0])
    # 机身抖动：低频漂移 + 随速度的细抖
    rs = np.random.default_rng(3); n = smooth(rs.normal(size=(END, 5)), 2.0); n /= n.std(0); slow = smooth(rs.normal(size=(END, 5)), 14); slow /= slow.std(0); g = np.interp(f, [1, 192, 300, 720, 800, 1300, 1440], [0.35, 0.35, 1, 1, 0.5, 0.3, 0.0]); a = np.clip(speed / 24, 0, 1) * np.interp(f, [1, 720, 800], [1, 1, 0.25])
    j = (n * a[:, None] * 0.35 + slow * g[:, None]) * [0.006, 0.006, 0.20, 0.13, 0.13] + shake(f)
    pos[:, 0] += j[:, 0] * right[:, 0]; pos[:, 1] += j[:, 0] * right[:, 1]; pos[:, 2] += j[:, 1]
    return dict(frame=f, pos=pos, az=az + j[:, 4], pitch=pitch + j[:, 3], roll=roll + j[:, 2], lens=lens, focus=focus, stop=stop, speed=speed)


def matrix(az, pitch, roll):
    """相机旋转矩阵：-Z 是视线，+Y 是画面上方；roll 为正时向右压。"""
    a, p, r = np.radians([az, pitch, roll]); d = np.array([math.sin(a) * math.cos(p), math.cos(a) * math.cos(p), math.sin(p)])
    right = np.cross(d, [0, 0, 1.0]); right /= np.linalg.norm(right); up = np.cross(right, d); x, y = right * math.cos(r) - up * math.sin(r), up * math.cos(r) + right * math.sin(r)
    return np.stack([x, y, -d], 1)


def apply():
    """建相机并逐帧打关键帧。"""
    from kit import S, bpy, keys, link
    from mathutils import Matrix
    c = link(bpy.data.objects.new('机', bpy.data.cameras.new('机'))); S.camera = c; c.data.sensor_width = 36; c.data.clip_start, c.data.clip_end = 0.03, 30000; c.rotation_mode = 'QUATERNION'; k = track(); f = k['frame']; Q = []
    for i in range(len(f)):
        q = Matrix(matrix(k['az'][i], k['pitch'][i], k['roll'][i]).tolist()).to_quaternion(); Q.append(q if not Q or q.dot(Q[-1]) >= 0 else -q)
    for j in range(3):
        keys(c, 'location', f, k['pos'][:, j], j)
    for j in range(4):
        keys(c, 'rotation_quaternion', f, [q[j] for q in Q], j)
    c.data.dof.use_dof = True
    for path, n in (('lens', 'lens'), ('dof.focus_distance', 'focus'), ('dof.aperture_fstop', 'stop')):
        keys(c.data, path, f, k[n])
    return c, k


if __name__ == '__main__':
    k = track(); f = k['frame'].astype(int); print('  帧  速度m/s   位置(x, y, z)            方位   仰角   滚转  焦距  对焦')
    for i in [*range(0, 1440, 24), 1439]:
        print(f'{f[i]:5d} {k["speed"][i]:7.2f}   ' + ' '.join(f'{v:8.2f}' for v in k['pos'][i]) + f'  {k["az"][i]:6.1f} {k["pitch"][i]:6.1f} {k["roll"][i]:6.1f} {k["lens"][i]:5.1f} {k["focus"][i]:6.1f}')
    v = k['speed']; print('最低速', v.min().round(3), '帧', f[v.argmin()], ' 最高速', v.max().round(1), '帧', f[v.argmax()], ' 逐帧最大转速（度/秒）', (np.abs(np.diff(k['az'])).max() * FPS).round(0))
