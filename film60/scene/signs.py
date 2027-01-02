"""招牌目录：文字、字体、灯管画法、颜色。店名全部虚构。assets/glyphs.py 按这里用到的字提取灯管走线。

dir  v 直牌（字从上往下）/ h 横牌
font 字体代号，见 assets/glyphs.py
tube o 沿笔画边缘双线 / s 沿笔画中线单线 / os 两者都有
c    o 线颜色；c2 s 线颜色；b 边框灯管颜色，由外到内；p 底板漆色；h 单字高（米）
top  牌顶或牌侧的图形
"""
RED, GREEN, PINK, CYAN, AMBER = (1.0, 0.035, 0.03), (0.05, 1.0, 0.16), (1.0, 0.05, 0.36), (0.03, 0.62, 1.0), (1.0, 0.36, 0.05)
BLUE, WHITE, VIOLET, GOLD = (0.05, 0.16, 1.0), (1.0, 0.90, 0.78), (0.52, 0.10, 1.0), (1.0, 0.56, 0.10)
_red, _green, _blue, _black, _gold, _teal = (0.17, 0.008, 0.008), (0.006, 0.07, 0.03), (0.008, 0.022, 0.11), (0.012, 0.012, 0.014), (0.20, 0.10, 0.012), (0.006, 0.075, 0.085)

SIGNS = {
    # 直牌
    'jinfeng': dict(text='金鳳大酒樓', dir='v', font='song', tube='os', c=RED, c2=GOLD, b=(GREEN, RED), p=_red, h=1.15, top='sun'),
    'haixian': dict(text='生猛海鮮', dir='v', font='boku', tube='os', c=CYAN, c2=WHITE, b=(RED,), p=_blue, h=1.05, top='fish'),
    'majiang': dict(text='鴻運麻雀', dir='v', font='hei', tube='o', c=GREEN, c2=RED, b=(RED, GOLD), p=_green, h=0.95),
    'yezonghui': dict(text='銀都夜總會', dir='v', font='boku', tube='os', c=PINK, c2=WHITE, b=(CYAN, PINK), p=_black, h=1.10, top='star'),
    'chacanting': dict(text='海濱茶餐廳', dir='v', font='yuan', tube='s', c=GREEN, c2=WHITE, b=(GREEN,), p=_teal, h=0.80),
    'zhoumian': dict(text='粥麵', dir='v', font='boku', tube='os', c=RED, c2=GOLD, b=(GOLD,), p=_red, h=1.25, top='bowl'),
    'shaola': dict(text='燒臘飯店', dir='v', font='song', tube='o', c=AMBER, c2=RED, b=(RED,), p=_gold, h=0.85),
    'dieda': dict(text='跌打醫館', dir='v', font='kai', tube='s', c=WHITE, c2=WHITE, b=(GREEN, GREEN), p=_green, h=0.78),
    'lifa': dict(text='上海理髮', dir='v', font='hei', tube='o', c=CYAN, c2=PINK, b=(PINK,), p=_blue, h=0.80),
    'lvguan': dict(text='雲來旅館', dir='v', font='hei', tube='o', c=BLUE, c2=CYAN, b=(CYAN, CYAN), p=_blue, h=0.95),
    'kala': dict(text='卡拉OK', dir='v', font='yuan', tube='s', c=PINK, c2=PINK, b=(VIOLET, CYAN), p=_black, h=0.90, top='star'),
    'yaofang': dict(text='中西藥房', dir='v', font='hei', tube='o', c=GREEN, c2=WHITE, b=(WHITE,), p=_teal, h=0.80, top='cross'),
    'zhongbiao': dict(text='鐘錶珠寶', dir='v', font='song', tube='o', c=GOLD, c2=WHITE, b=(AMBER, GOLD), p=_gold, h=0.90),
    'liangcha': dict(text='涼茶', dir='v', font='kai', tube='s', c=AMBER, c2=AMBER, b=(GREEN,), p=_green, h=0.95),
    'bingshi': dict(text='冰室', dir='v', font='boku', tube='os', c=CYAN, c2=WHITE, b=(CYAN,), p=_blue, h=1.05),
    'haiwei': dict(text='參茸海味', dir='v', font='song', tube='o', c=RED, c2=GOLD, b=(GOLD, RED), p=_red, h=0.85),
    'dapaidang': dict(text='大牌檔', dir='v', font='boku', tube='os', c=AMBER, c2=RED, b=(RED,), p=_black, h=1.0),
    'xifu': dict(text='洋服', dir='v', font='song', tube='o', c=VIOLET, c2=WHITE, b=(WHITE,), p=_black, h=1.0),
    'tangshui': dict(text='糖水', dir='v', font='yuan', tube='s', c=PINK, c2=PINK, b=(PINK,), p=_red, h=0.95),
    'hotel': dict(text='HOTEL', dir='v', font='hei', tube='o', c=RED, c2=WHITE, b=(WHITE, RED), p=_black, h=0.85),
    'bar': dict(text='BAR', dir='h', font='boku', tube='s', c=PINK, c2=PINK, b=(CYAN,), p=_black, h=0.90, top='glass'),
    'cards': dict(text='雀局', dir='v', font='hei', tube='o', c=GREEN, c2=RED, b=(RED,), p=_green, h=0.95),
    # 横牌
    'h_jinfeng': dict(text='金鳳大酒樓', dir='h', font='song', tube='os', c=RED, c2=GOLD, b=(GOLD, RED, GREEN), p=_red, h=1.45),
    'h_yindu': dict(text='銀都夜總會', dir='h', font='boku', tube='os', c=PINK, c2=WHITE, b=(CYAN, PINK), p=_black, h=1.45),
    'h_majiang': dict(text='鴻運麻雀耍樂', dir='h', font='hei', tube='o', c=GREEN, c2=RED, b=(RED, GOLD), p=_green, h=1.20),
    'h_jinhang': dict(text='福滿金行', dir='h', font='song', tube='os', c=GOLD, c2=WHITE, b=(AMBER, RED), p=_gold, h=1.35),
    'h_dianqi': dict(text='明珠電器', dir='h', font='hei', tube='o', c=CYAN, c2=WHITE, b=(BLUE, CYAN), p=_blue, h=1.25),
    'h_haixian': dict(text='海龍海鮮火鍋', dir='h', font='boku', tube='os', c=CYAN, c2=RED, b=(RED,), p=_blue, h=1.25),
    'h_sangna': dict(text='桑拿浴室', dir='h', font='yuan', tube='s', c=VIOLET, c2=PINK, b=(PINK, CYAN), p=_black, h=1.10),
    'h_dangpu': dict(text='永安大押', dir='h', font='song', tube='o', c=RED, c2=GOLD, b=(GREEN, GREEN), p=_green, h=1.20),
}

# 灯箱与铺面门楣：发光胶片上印字。底色、字色、文字
BOXES = [
    ((0.92, 0.90, 0.84), (0.72, 0.02, 0.02), '永記粥麵專家'), ((0.90, 0.74, 0.06), (0.62, 0.01, 0.01), '金冠餅家'), ((0.02, 0.22, 0.10), (0.96, 0.94, 0.86), '濟生中藥行'),
    ((0.70, 0.02, 0.02), (0.98, 0.86, 0.30), '合興燒味飯店'), ((0.94, 0.93, 0.90), (0.02, 0.16, 0.55), '海濱冰室'), ((0.03, 0.10, 0.42), (0.97, 0.97, 0.94), '現代電訊維修'),
    ((0.95, 0.92, 0.80), (0.10, 0.36, 0.12), '順意涼茶舖'), ((0.96, 0.62, 0.08), (0.12, 0.05, 0.02), '新鮮果汁'), ((0.93, 0.93, 0.93), (0.75, 0.02, 0.10), '生活百貨'), ((0.12, 0.02, 0.02), (0.98, 0.80, 0.42), '利源印務'),
]
