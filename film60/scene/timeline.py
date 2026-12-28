"""分幕与关键帧。24 fps，共 1440 帧。"""
FPS, END = 24, 1440
DARK, POWER, STREET, CLIMB, HARBOUR = (1, 192), (193, 288), (289, 720), (721, 1152), (1153, 1440)
ON = 193            # 通电
FADE = 1369         # 最后 3 秒开始淡出
WAVE = 14.0         # 通电波前沿巷子推进的速度，米/帧
STILLS = {'still_01_dark': 120, 'still_02_poweron': 196, 'still_03_street': 480, 'still_04_climb': 900, 'still_05_harbour': 1280}


def lit(distance):
    """离镜头 distance 米的招牌在第几帧亮。"""
    return ON + max(0.0, distance) / WAVE
