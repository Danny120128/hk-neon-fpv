"""音效踩点表：帧号都从场景数据算出来（运镜速度、通电曲线、招牌和车的位置、烟花弹单），改了画面重跑一次就对得上。

用法：python render/sfx.py                      写出 render/sfx.csv
      blender -b --factory-startup --python render/sfx.py
第 1 帧的画面从 00:00:00:00 开始，所以第 f 帧的时刻是 (f - 1) / 24 秒。
"""
import csv
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parent / 'scene'))
import bpy  # noqa: F401  先载入 Blender，场景脚本才能导入
import numpy as np

import alley
import camera as rig
import fireworks
import look
import street
from neon import layout
from timeline import CLIMB, DARK, END, FADE, FPS, HARBOUR, ON, POWER, STREET, lit

K = rig.track(); P, V, AZ = K['pos'], K['speed'], K['az']; ACC = np.gradient(V) * FPS; SOUND = 340.0
ROWS = []


def tc(f):
    n = int(round(f)) - 1; return f'{n // (60 * FPS):02d}:{n // FPS % 60:02d}:{n % FPS:02d}'


def where(f, p):
    """第 f 帧时，p 点离镜头多远、在画面左右哪边（-100 最左，100 最右）。"""
    i = int(np.clip(round(f), 1, END)) - 1; d = np.asarray(p, float) - P[i]; b = np.radians(np.degrees(np.arctan2(d[0], d[1])) - AZ[i]); return float(np.linalg.norm(d)), int(round(100 * np.sin(b)))


def cue(kind, name, a, hit, b, db, seen, how, p=None, pan=None, far=False, main=True):
    """a、hit、b 是开始、命中、结束帧。far 的声源按距离另算一个“声音传到”的帧。main 是必须踩准的主点，其余是细节。"""
    d = ''
    if p is not None:
        d, pan = where(hit, p); d = round(d, 1) if d < 100 else round(d)
    heard = int(round(hit + d / SOUND * FPS)) if far else ''
    ROWS.append((int(round(a)), int(round(hit)), min(END, int(round(b))), '主' if main else '次', kind, name, tc(a), tc(hit), tc(min(END, b)), f'{(round(hit) - 1) / FPS:.3f}', db, '' if pan is None else pan, d, heard, tc(heard) if far and heard <= END else '', seen, how))


def top(a, b, x=V):
    return a + int(np.argmax(x[a - 1:b]))


def low(a, b, x=V):
    return a + int(np.argmin(x[a - 1:b]))


def dark():
    cue('环境', '细雨打在巷内水洼上', 1, 1, 780, -26, '全程有雨，前景积水有涟漪', '近处细雨 + 檐口滴水，立体声铺底；通电后压低 4 dB 给霓虹让位，721 帧升空后渐弱到 780 帧停', pan=0, main=False)
    cue('环境', '巷子的低频空气声', DARK[0], 1, 186, -34, '近黑，只有一盏冷壁灯', '40–120 Hz 房间底噪，几乎察觉不到', pan=0, main=False)
    lamp = rig.A(alley.HALF - 0.45, 14.3, 3.3)
    cue('电闸合闸', '冷壁灯的镇流器嗡声', 1, 1, 186, -32, '巷子中段的冷壁灯', '100 Hz 嗡声，很远', lamp, main=False)
    for f, db, how in ((169, -24, '嗡声一抖，继电器轻响一下'), (181, -20, '更明显的一抖，像电压不稳'), (187, -14, '灯彻底灭：断路器“咔”一声，嗡声和底噪一起切断')):
        cue('电闸合闸', '跳闸' if f == 187 else '壁灯闪', f, f, f + 3, db, '冷壁灯亮度突变' if f < 187 else '所有光源同时断电', how, lamp, main=f == 187)
    cue('低音下潜', '通电前的蓄力', 145, 186, 187, -18, '灯开始不稳，镜头仍在爬行', '由 30 Hz 缓慢抬到 60 Hz 的低频，在 187 帧随断电硬切', pan=0)
    cue('电闸合闸', '静默', 187, 187, 192, '−∞', '6 帧全黑', '除了雨滴什么都不留。这 0.25 秒的空，决定下一下有多重', pan=0)


def power():
    peak = max(look.SURGE, key=lambda q: q[1])[0]
    cue('电闸合闸', '总闸合上', ON, ON, ON + 14, 0, '第一块招牌起弧，画面由黑转亮，镜头同时一震', '大型闸刀“哐”+ 变压器起振，瞬态正好落在第 193 帧，不要提前。全片最响的一下，其余电平都以它为 0 dB', pan=0)
    cue('电闸合闸', '曝光最亮', peak, peak, ON + 7, -4, '曝光峰值，全画面过曝约 1.5 档', '电弧爆裂的高频亮光感，比合闸晚 1 帧，200 毫秒内收掉', pan=0)
    cue('低音下潜', '合闸后的下潜', ON, ON, 230, -3, '相机冲击微震，约 0.2 秒衰减一半以上', '80 → 28 Hz 下滑，1.5 秒；和合闸同一帧起', pan=0)
    cue('电闸合闸', '巷口外整条街跟着亮', ON + 5, ON + 5, ON + 11, -14, '路灯、铺头、楼上的窗一起闪两下后稳住', '远处一声更闷的“轰”，像第二级变电站合闸', pan=0, main=False)
    far = max(alley.SIGNBOARD, key=lambda s: s[2])
    cue('电闸合闸', '招牌由近到远逐块通电', lit(alley.SIGNBOARD[0][2] - alley.CAM_Y), ON + 1, lit(far[2] - alley.CAM_Y) + 1, -8, f'{len(alley.SIGNBOARD)} 块招牌按每帧 14 米向巷口亮过去', '一串继电器“嗒嗒嗒”，由近到远、由干到湿，混响逐渐变长', pan=0)
    for p, f, n, side in (((alley.HALF - 0.26, 6.45, 1.55), ON, 9, '右墙电箱'), ((-alley.HALF + 0.75, 8.9, 4.25), ON, 12, '左边海鲜招牌接线处'), ((alley.HALF - 0.7, 11.5, 6.0), ON + 2, 10, '右上招牌'), ((-alley.HALF + 0.75, 8.9, 4.25), 205, 7, '左边海鲜招牌接线处'), ((alley.HALF - 0.26, 6.45, 1.55), 211, 6, '右墙电箱')):
        cue('电闸合闸', f'电火花·{side}', f, f, f + n, -12 if f < 200 else -16, f'{side}喷火花', '短促的噼啪声，高频，按声像摆开', rig.A(*p), main=False)
    for key, s, y, z, gain, k, wait in alley.SIGNBOARD:
        if wait:
            cue('电闸合闸', '招牌补闪', wait, wait, wait + 5, -20, f'{"右" if s > 0 else "左"}侧一块招牌又闪了两下', '启辉器“嗞、嗞”', rig.A(s * (alley.HALF - 1), y, z), main=False)
    cue('环境', '霓虹嗡鸣', ON + 4, ON + 4, 452, -24, '整条巷子的灯管', '100 Hz 及其谐波，左右各一层，随镜头经过略有起伏', pan=0, main=False)


def ride():
    """第三幕：两次俯冲、两次骤停。帧号取速度曲线的极值。"""
    v = lambda f: f'{V[f - 1]:.0f} 米/秒'
    a = top(360, 395); b = top(440, 460); c = top(445, 475, -ACC); d = low(475, 515); e = top(590, 615); g = top(636, 656, -ACC); h = low(660, 685); i = top(676, 700, ACC); j = top(720, 750)
    cue('风切呼啸', '起速，冲出巷口', 289, a, 396, -14, f'从 {v(289)} 加到 {v(a)}', '风声由闷到亮，音高跟着速度走', pan=0)
    cue('风切呼啸', '左急弯进街', 396, 411, 432, -12, f'机身左倾 {abs(K["roll"][390:432].min()):.0f} 度，窄巷突然变宽', '街道的声音先从左边打开，再铺满；巷内的短混响换成街道的开阔混响', pan=-40)
    cue('低音下潜', '第一次俯冲', 434, b, c, -8, f'高度 {P[433, 2]:.1f} → {P[453, 2]:.1f} 米，最快 {v(b)}', '60 → 30 Hz，落点在最低最快的一帧', pan=0)
    cue('风切呼啸', '俯冲到贴地', 434, b, c, -8, '贴着路面冲向巴士', '风声拉满，到急刹那一帧硬收', pan=0)
    cue('低音下潜', '急刹悬停', c, c, 480, -10, f'一秒内从 {v(b)} 降到 {v(478)}', '反向吸气声 + 一记软低频，之后世界慢下来', pan=0)
    cue('环境', '悬停感：雨声放大', c + 8, 480, 512, -18, f'最慢 {v(d)}，雨丝、招牌、巴士车身看得最清', '风声全撤，雨点打铁皮和车顶的细节推到最前', pan=0)
    cue('风切呼啸', '再次加速', 512, 548, e, -12, f'{v(512)} → {v(e)}', '风声重新爬升，招牌一块块擦过', pan=0)
    cue('低音下潜', '第二次急刹', g - 8, g, h, -12, f'{v(g - 12)} → {v(h)}', '比第一次轻，给后面的拉升让路', pan=0)
    cue('风切呼啸', '拉升离地', h, i, j, -8, f'{v(h)} → {v(j)}，开始爬高', '风声上扬，低频抽掉，接第四幕', pan=0)


def passing():
    """镜头擦过的招牌：取离镜头最近的那一帧。巷里只列 5 米以内的，街上列 7.5 米以内的；前后不到 4 帧的并成一条。"""
    F = np.arange(283, 736); last = 0; got = []
    S = [(rig.A(s * (alley.HALF - 0.28 - layout(k)[0] * q / 2), y, z), s, 5.0) for k, s, y, z, _, q, _ in alley.SIGNBOARD] + [(rig.T(y, -s * (street.HALF - 0.45 - layout(k)[0] * q / 2), z), s, 7.5) for k, s, y, z, q in street.BOARDS]
    for p, s, reach in S:
        d = np.linalg.norm(P[F - 1] - p, axis=1); n = int(d.argmin())
        if d[n] < reach and 0 < n < len(F) - 1 and V[F[n] - 1] > 4:
            got.append((int(F[n]), float(d[n]), s))
    for f, d, s in sorted(got):
        if f - last < 4:
            continue
        last = f; w = max(2, round(40 / V[f - 1])); cue('风切呼啸', '擦过招牌', f - w, f, f + w, round(-14 - 1.6 * d), f'{"右" if s > 0 else "左"}侧招牌从 {d:.1f} 米外掠过', '一声短“唰”，峰值对准这一帧，声像从中间甩到这一侧', pan=70 * s, main=False)


def cars():
    """行驶的车与镜头交会：车头、车身中点、车尾经过镜头的帧。"""
    F = np.arange(400, 735); o = rig.T(0, 0, 0); U = (P[F - 1] - o) @ (rig.T(1, 0, 0) - o)
    for kind, x, y, v in street.MOVING:
        half, high = {'巴士': (5.2, 2.2), '的士': (2.3, 0.7), '小巴': (3.0, 1.3), '货车': (3.0, 1.4)}[kind]; g = y + v * (F - 480) / FPS - U; n = lambda k: next((int(F[i]) for i in range(1, len(F)) if g[i - 1] + k > 0 >= g[i] + k), None); a, m, b = n(-half), n(0), n(half)
        if not m or m > 725:
            continue
        big = kind == '巴士' and V[m - 1] < 6
        cue('车辆', f'{kind}{"迎面驶过" if v < 0 else "被超过"}', (a or m) - (24 if big else 8), m, (b or m) + (24 if big else 8), -10 if big else -18, f'{"车头" if v < 0 else "车尾"} {a or m}、车身中点 {m}、{"车尾" if v < 0 else "车头"} {b or m} 帧经过镜头', '柴油机低吼 + 气刹 + 轮胎碾过积水，贴身慢慢滑过，声像由中间走到右后方' if big else '轮胎压水的“唰”，音高在中点那一帧往下掉（多普勒）', rig.T(y + v * (m - 480) / FPS, -x, high), main=big)


def climb():
    v = lambda f: f'{V[f - 1]:.0f} 米/秒'; a = top(720, 750); b = low(885, 915); c = top(940, 965, ACC); d = top(1020, 1045); e = top(1095, 1135, P[:, 2]); g = low(1100, 1130); h = top(1190, 1215); i = top(1262, 1290, -ACC)
    cue('环境', '城市高空底噪', CLIMB[0], 760, 1200, -28, '离开街道，进入楼群', '远处车流的低频嘶声，随高度变薄', pan=0, main=False)
    cue('风切呼啸', '冲出街口', 700, a, 790, -12, f'最快 {v(a)}，高度 {P[a - 1, 2]:.0f} 米', '风声铺开，混响变成开阔的天空', pan=0)
    cue('低音下潜', '巨楼压顶', 830, b, 950, -14, f'贴着中银大厦和长江集团中心仰望，{b} 帧最慢（{v(b)}），仰角 {K["pitch"][b - 1]:.0f} 度', '25–45 Hz 持续长音，像大楼在共振；{0} 帧最满，不要旋律'.format(b), pan=0)
    cue('风切呼啸', '垂直跃升', b + 20, c, 990, -9, f'高度 {P[b - 1, 2]:.0f} → {P[989, 2]:.0f} 米，{c} 帧加速度最大', '风声猛地拔高，{0} 帧起爆'.format(c), pan=0)
    cue('风切呼啸', '绕塔盘旋', 1000, d, 1062, -11, f'{v(d)}，画面向右转过 {AZ[1061] - AZ[999]:.0f} 度', '风声从右向左持续旋转一圈', pan=30)
    cue('环境', '最高点', 1080, e, 1135, -22, f'{e} 帧到顶，{P[e - 1, 2]:.0f} 米；{g} 帧最慢', '风声退到只剩一丝，留一口气', pan=0)
    cue('低音下潜', '翻身俯冲向维港', e, h, 1235, -8, f'高度 {P[e - 1, 2]:.0f} → {P[1234, 2]:.0f} 米，最快 {v(h)}', '全片最长的下潜，70 → 25 Hz，跟着高度往下滑', pan=0)
    cue('风切呼啸', '俯冲掠海', e + 6, h, i, -8, f'{h} 帧最快，{i} 帧急刹', '风声拉满后在急刹处收住，把空间交给烟花', pan=0)
    cue('环境', '维港海面', 1235, 1290, END, -28, '贴近海面，水里有倒影', '浪拍船身，偶有一声很远的渡轮汽笛（建议放在 1300 帧之后）', pan=0, main=False)


def harbour():
    S = sorted(fireworks.plan(), key=lambda s: s[0]); name = {'peony': '牡丹', 'mum': '菊花', 'willow': '金柳', 'palm': '椰树', 'ring': '圆环'}
    cue('环境', '两岸人群的惊呼', 1226, 1240, 1368, -32, '烟花进入高潮', '很远、很闷，有一点就够', pan=0, main=False)
    for f, kind, x, y, z, *_, s in S:
        if kind in name:
            near = where(f, (x, y, z))[0]; big = kind == 'willow'
            cue('烟花闷响', f'{name[kind]}{"（压轴）" if big else ""}', f - 1.7 * FPS, f, f + (80 if big else 45), round(-13 - (near - 330) / 60 + (3 if big else 0) + 4 * (s - 1.2)), '在画面背后炸开，只见火光' if abs((np.degrees(np.arctan2(x - P[int(f) - 1, 0], y - P[int(f) - 1, 1])) - AZ[int(f) - 1] + 180) % 360 - 180) > 62 else '空中炸开', '闷响 + 隆隆尾音，高频削到 2 kHz 以下' + ('；火星下坠时加细碎的沙沙声' if kind in ('willow', 'mum', 'palm') else ''), (x, y, z), far=True, main=big or s > 1.45)
    low_ = [s for s in S if s[1] == 'small']
    for f, _, x, y, z, *_ in low_:
        cue('烟花闷响', '低空小弹', f - 1.7 * FPS, f, f + 20, -24, '贴近海面的小弹', '短而干的“嘭”', (x, y, z), far=True, main=False)
    for f in sorted({round(s[0]) for s in S if s[1] == 'fan'})[::len(fireworks.BARGES)]:
        q = [where(f + 2 * i, (*b, 20)) for i, b in enumerate(fireworks.BARGES)]; r = sum(v[0] for v in q) / 3
        cue('烟花闷响', '趸船齐射', f, f, f + 18, -20, f'三艘船先后喷出扇形彗星，每艘隔 2 帧，约 {r:.0f} 米外', '三连“嗵、嗵、嗵”加上升的嘶声，声像依次 ' + '、'.join(str(v[1]) for v in q), pan=0, main=False)
    last = max(S, key=lambda s: s[0])[0]; d = where(last, max(S, key=lambda s: s[0])[2:5])[0]
    cue('低音下潜', '收尾长音', 1332, 1343, 1400, -12, '七朵金柳铺满夜空', '一层 30 Hz 左右的长低音托住，随画面一起退', pan=0)
    cue('环境', '淡出', FADE, FADE, END, '', '曝光按平滑曲线收黑，最亮的灯和烟花最后才灭', f'总音量跟着画面淡出，第 {END} 帧归零。按真实声速，最后一朵的闷响约在第 {last + d / SOUND * FPS:.0f} 帧才传到：让它落在快黑的画面里，结尾就不会突然断掉', pan=0)


def main():
    dark(); power(); ride(); passing(); cars(); climb(); harbour()
    head = ('序号', '主次', '类别', '名称', '开始帧', '命中帧', '结束帧', '开始', '命中', '结束', '命中（秒）', '参考电平 dB', '声像', '距离（米）', '按声速传到的帧', '传到的时刻', '画面依据', '声音建议')
    out = [(i + 1, pri, k, name, a, h, b, ta, th, tb, sec, db, pan, d, far, tf, seen, how) for i, (a, h, b, pri, k, name, ta, th, tb, sec, db, pan, d, far, tf, seen, how) in enumerate(sorted(ROWS, key=lambda r: (r[1], r[0])))]
    with open(HERE / 'sfx.csv', 'w', encoding='utf-8-sig', newline='') as f:
        w = csv.writer(f); w.writerow(head); w.writerows(out)
    from collections import Counter
    print(len(out), '条：', dict(Counter(r[2] for r in out)), '，其中主点', sum(r[1] == '主' for r in out))


main()
