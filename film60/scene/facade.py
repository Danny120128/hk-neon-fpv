"""沿街楼面：用 Poly Haven 的门窗开间一格一格拼，换上香港旧楼的墙面材质；一部分窗户通电后亮灯。

片场坐标：镜头沿 +Y 前进，两侧墙在 x=±half。
"""
from kit import *
from neon import beams, mesh
from rooms import pane

FACTORY = ('modular_factory_facade', ['wall_door_garage_centered_01', 'wall_door_recessed_large_01', 'wall_door_centered_small_01', 'wall_door_garage_door_01'],
           ['wall_window_centered_large_01', 'wall_window_centered_medium_01', 'wall_window_centered_double_01', 'wall_window_offset_small_01', 'wall_window_centered_large_03'], 'wall_standard_standard_01')


def bays(kit, names):
    """把套件切成 3 m 开间：墙板加上落在它范围里的门窗，换算到开间左下角为原点。"""
    out = {}
    for name in names:
        d, m = kit[name]; q = [m @ v.co for v in d.vertices]; x0, x1, z0, z1, y0 = min(p.x for p in q), max(p.x for p in q), min(p.z for p in q), max(p.z for p in q), min(p.y for p in q); parts = []
        for d2, m2 in kit['*']:
            c = m2 @ (sum((Vector(k) for k in _corners(d2)), Vector()) / 8)
            if x0 < c.x < x1 and z0 < c.z < z1 and abs(c.y - y0) < 0.6:
                parts.append((d2, Matrix.Translation((-x0, -y0, -z0)) @ m2))
        out[name] = (parts, x1 - x0)
    return out


def _corners(d):
    xs, ys, zs = zip(*[v.co for v in d.vertices])
    return [(x, y, z) for x in (min(xs), max(xs)) for y in (min(ys), max(ys)) for z in (min(zs), max(zs))]


def walls(rnd, tag, half, y0, y1, storeys, on, gaps=(), share=0.42, width=(3, 4), sides=(-1, 1), shops=False):
    """两侧旧楼：每栋几个开间，墙面、进退、门窗、层数各不相同。
    storeys(i) 给第 i 栋的层数；on(y) 给这一段几号帧通电；gaps 是不砌墙的缺口 (侧, 起, 止)；shops 为真时首层留空给铺面。返回每栋 (侧, 起, 止, 层数, 进退)。"""
    mid, shut, upper, plain = FACTORY; K = bays(lib(mid), shut + upper + [plain]); done, out = {}, []; bright, dark = pane('亮窗·' + tag), pane('黑窗·' + tag, 0.0)
    W = [wall_mat(n + '·' + tag, m, s, d, t) for n, m, s, d, t in (('旧混凝土', 'dirty_concrete', 3.0, 0.035, (1, 1, 1, 1)), ('长条瓷砖', 'long_white_tiles', 1.27, 0.008, (0.80, 0.92, 0.84, 1)), ('清水墙', 'concrete_wall_008', 2.71, 0.025, (0.95, 1.0, 1.0, 1)), ('批荡', 'painted_plaster_wall', 2.4, 0.02, (0.86, 0.95, 0.90, 1)))]

    def paint(d, k, lamp):
        if (d.name, k, lamp) not in done:
            c = d.copy()
            for i, m in enumerate(c.materials):
                if m and 'glass' in m.name:
                    c.materials[i] = bright if lamp else dark
                elif m and any(w in m.name for w in ('wall', 'brick', 'trim')):
                    c.materials[i] = W[k]
            done[d.name, k, lamp] = c
        return done[d.name, k, lamp]
    for s in sides:
        y, seq, last, prev, i = y0, 0, None, None, 0
        while y < y1 - 0.1:
            hole = next((g for g in gaps if g[0] == s and y < g[2] and y + 3 * width[0] > g[1]), None)
            k = rnd.choice([q for q in range(4) if q != last]); last = k; back = rnd.choice((0.0, 0.12, 0.28)); n = min(rnd.randint(*width), max(1, round((y1 - y) / 3))); a, H = y, storeys(i); i += 1
            if hole:  # 刚好砌到缺口边
                n = max(0, int((hole[1] - y) / 3 + 0.01))
            for b in range(n):
                if y > y1 - 0.1 or (hole and y > hole[1] - 0.1):
                    break
                parts, w = K[shut[(seq * 3 + (s > 0) * 2) % 4]]; w = 3.0 if shops else w; seq += 1
                for lv in range(1 if shops else 0, H):
                    for ps, dx in [(parts, 0.0)] if lv == 0 else [(K[rnd.choice(upper) if rnd.random() < 0.86 else plain][0], 3.0 * j) for j in range(round(w / 3))]:
                        x = s * (half + back); lamp = lv > 0 and rnd.random() < share; z = 3.0 * lv + (1.2 if shops else 0)
                        M = Matrix.Translation((x, y + dx, z)) @ Matrix.Rotation(math.pi / 2, 4, 'Z') if s < 0 else Matrix.Translation((x, y + w - dx, z)) @ Matrix.Rotation(-math.pi / 2, 4, 'Z')
                        for o in put([(paint(d, k, lamp), m) for d, m in ps], M):
                            if lamp and any(m == bright for m in o.data.materials):
                                f = on(y) + rnd.uniform(0, 7); o.color = (1, 1, 1, 0); keys(o, 'color', (f - 1, f, f + 1, f + 2), (0, rnd.uniform(0.6, 1.1), 0.3, rnd.uniform(0.5, 1.2)), 3)
                y += w
            top = 3.0 * H + (1.2 if shops else 0)
            if y > a:
                # 女儿墙、天台面、两端侧墙：相邻的楼高低进退不同，侧面会露出来
                x0, x1 = s * (half + back - 0.05), s * (half + 9); link(bpy.data.objects.new('女儿墙', mesh('女儿墙', *beams([((s * (half + back + 0.12), a, top + 0.45), (s * (half + back + 0.12), y, top + 0.45), 0.46)]), [W[k]], False)))
                v = [(x0, a, 0), (x1, a, 0), (x1, a, top), (x0, a, top), (x0, y, 0), (x1, y, 0), (x1, y, top), (x0, y, top)]; link(bpy.data.objects.new('侧墙', mesh('侧墙', v, [(0, 1, 2, 3), (4, 5, 6, 7), (3, 2, 6, 7)], [W[k]], False))); out.append((s, a, y, H, back))
            if hole:
                y = hole[2]
    return out
