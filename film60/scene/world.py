"""全片共用的世界坐标。1 单位 = 1 米，x 朝西，y 朝南，z 朝上；从维港看港岛时画面不左右颠倒。

原点在汇丰总行北立面的东端，z=0 是中环路面（主水平基准以上 4 米），海面在 -2.7。
政府图幅用香港 1980 方格网 (E, N)，xyz() 负责换算。
"""
import numpy as np

E0, N0, Z0 = 834507.4, 815735.5, 4.0
SEA = -2.7
MAP_K, MAP_AT = 0.9253, (835920.1, 816896.9)  # 城市图是墨卡托米，乘比例再平移就是方格网


def xyz(e, n, z=4.0):
    return np.stack(np.broadcast_arrays(E0 - np.asarray(e, float), N0 - np.asarray(n, float), np.asarray(z, float) - Z0), -1)


# 有近景模型的地标：平面中心（世界坐标）与楼高。位置取自方格网，城市图里同位置的方块要让出来
SITES = {
    'ifc2': (51.8, -538.2), 'ifc1': (292.4, -512.5), 'icc': (-43.0, -2530.0),
    'hsbc': (39.4, 32.5), 'boc': (-187.6, 143.5), 'stanchart': (104.3, 34.0), 'ckc': (-77.05, 105.2), 'chater': (183.0, -112.0), 'georges': (152.0, -200.0),
    'hkcec': (-1392.6, -365.5), 'central_plaza': (-1434.6, 54.5), 'jardine': (101.4, -266.5),
}
BARGES = ((-785, -790), (-545, -790), (-305, -790))  # 三艘烟花趸船；岸线在 x=-210 处是 y=-740
# 旧街：camera 沿 +u 前进，v 在左手边；街尾正对中银。小巷在 v>0 一侧，巷口在 u=0
STREET_END, STREET_DIR, STREET_LEN = np.array([95.0, -70.0]), np.array([-0.799, 0.602]) / np.hypot(0.799, 0.602), 235.0


def street(u, v, z=0.0):
    """街道坐标 (u, v, z) → 世界坐标。"""
    d, o = STREET_DIR, STREET_END - STREET_DIR * STREET_LEN; u, v = np.asarray(u, float), np.asarray(v, float)
    return np.stack(np.broadcast_arrays(o[0] + d[0] * u - d[1] * v, o[1] + d[1] * u + d[0] * v, np.asarray(z, float)), -1)
