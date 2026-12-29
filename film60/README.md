# 香港雨夜 60 秒（Blender）

60 秒，24 fps，1440 帧。Blender 5.3.1 + Cycles，画面从近黑到突然通电，再到街道、中环、维港烟花。
与仓库里原来的 15 秒 WebGL 片无关，代码和素材都在 `film60/` 里。

## 五张关键帧（已全部批准）

1280×720，Cycles CPU 32 采样 + 降噪，同一个场景、同一条镜头路径。

| 幕 | 帧 | 画面 |
| --- | --- | --- |
| 一 极暗铺垫 | 120 | ![第 120 帧](previews/still_01_dark.png) |
| 二 轰然通电 | 196 | ![第 196 帧](previews/still_02_poweron.png) |
| 三 贴街穿梭 | 480 | ![第 480 帧](previews/still_03_street.png) |
| 四 中环攀升 | 900 | ![第 900 帧](previews/still_04_climb.png) |
| 五 维港烟花 | 1280 | ![第 1280 帧](previews/still_05_harbour.png) |

阶段一的试渲和 64 个模型的导入验收图也在 `previews/`，文件名以 `stage1_` 开头。

## 进度

| 阶段 | 内容 | 状态 |
| --- | --- | --- |
| 一 | 装环境、试渲、定资产方案 | 已完成 |
| 二 | 5 幕场景、通电动画、变速机位，出 5 张关键帧 | 已完成 |
| 三 | 按反馈逐张改到定版 | 已完成，5 张关键帧全部批准 |
| 四 | 打包贴图、AutoDL 一键渲染脚本、音效踩点表 | 已完成；4K 全片在 AutoDL 上渲 |
| 成片 | 60 秒、1080p、带音效，用普通 CPU 渲（内部 720p，再放大） | 已完成，做法见“没有显卡：用普通 CPU 出一条成片” |

## 分工

- **构建机（4 核 CPU，无显卡）**：写脚本、搭场景、出 720p 32 采样预览、导出打包好贴图的 `.blend`。关键帧每张 2 到 10 分钟（两张并行、各用 2 线程），每个进程约占 5 GB 内存。
- **AutoDL（RTX PRO 6000）**：用同一版本的 Blender，切到 Cycles GPU（OptiX）出 4K 全片。

## 在 AutoDL 上出 4K 全片

开机前先看机器的驱动版本，要 575 或更新（Blender 5.3 的 OptiX 要求；容器里升级不了）：

```bash
nvidia-smi --query-gpu=name,driver_version,memory.total --format=csv
```

拉仓库（开头的 `source` 是 AutoDL 的学术加速，只在拉 GitHub 时用，拉完就关掉；合并进 `main` 之后去掉 `-b` 那一段）：

```bash
source /etc/network_turbo; cd /root/autodl-tmp && git clone --depth 1 -b claude/wizardly-bohr-z583js https://github.com/Danny120128/hk-neon-fpv.git; unset http_proxy https_proxy
```

先出一条 720p 动态小样，看运镜和节奏：

```bash
bash /root/autodl-tmp/hk-neon-fpv/film60/render/render_autodl.sh draft
```

满意后跑一条龙，出 4K 全片：

```bash
bash /root/autodl-tmp/hk-neon-fpv/film60/render/render_autodl.sh
```

看进度和剩余时间：

```bash
bash /root/autodl-tmp/hk-neon-fpv/film60/render/render_autodl.sh status
```

混好音之后，把声音合进去（不用重渲）：

```bash
AUDIO=/root/autodl-tmp/混音.wav bash /root/autodl-tmp/hk-neon-fpv/film60/render/render_autodl.sh encode
```

还没有混音的话，先用脚本按踩点表合成一条，再用上面那条命令合进去（约半分钟，需要 numpy）：

```bash
python3 /root/autodl-tmp/hk-neon-fpv/film60/render/sound.py /root/autodl-tmp/混音.wav
```

一条龙依次做：装 Blender 5.3.1（国内镜像，校验 sha256）→ 显卡自检（和 CPU 结果比对）→ 备好 `film60.blend` → 用成片设置试渲 5 张关键帧，报出耗时和磁盘估算 → 转到后台渲 1440 帧 → 合成 MP4。
每一步都能重跑：断线、关机、崩溃之后再执行同一条命令，已经渲好的帧不会重来，没写完整的帧会重渲。换了采样或分辨率又指向同一个目录时，脚本会拒绝，免得两种画质混在一起。

- **工程文件**：打包好的 `film60.blend` 有 378 MB，超过 GitHub 每个文件 100 MB 的上限，不能进仓库。脚本按这个顺序找：`film60/out/film60.blend` → 仓库的 Release（标签 `film60-v1`）→ 用仓库里的脚本和素材重新搭（要下载约 1.1 GB）。重新搭的约 446 MB，只是压缩率低一些；和打包好的逐个物体对过：位置、数量、灯光都相同，只有四栋楼和一组路面的网格顶点数差不到万分之二，画面看不出区别。
- **输出**：在 `/root/autodl-tmp/film60-out/`。`final/看图/` 是 5 张试渲图；成片有两条，`film60_2160p_HEVC10.mp4`（10 位，收藏和上传用）和 `film60_2160p_H264.mp4`（8 位，兼容性最好）。
- **磁盘**：4K 帧每张 17 到 26 MB（第 480 帧 26 MB，第 900、1280 帧 18 MB），全片约 31 GB；加上 MP4、Blender 和素材，总共约 38 GB，AutoDL 默认的 50 GB 数据盘装得下。试渲之后脚本会按实际大小再算一次，不够就停下来提醒。帧是 16 位 PNG，有效 10 位，和 HEVC 成片一样；想再小一大半用 `BITS=8`。
- **采样**：默认 `SAMPLES=128 NOISE=0.01`，镜头慢的三段（第 1–300、470–515、1290–1440 帧）自动加倍到 256，因为画面越稳，噪点闪动越显眼。同一处画面用两个随机种子各渲一次、按 8×8 像素取平均再比，相差（满分 255）：第 120 帧湿地 64 采样 2.3、128 采样 2.1、256 采样 1.8；第 1345 帧烟花 1.4、0.9、0.7。想更干净就用 `SAMPLES=256 NOISE=0.005`。
- **省钱**：命令前面加 `SHUTDOWN=1`，后台渲完或中途出错都会自动关机：`SHUTDOWN=1 bash /root/autodl-tmp/hk-neon-fpv/film60/render/render_autodl.sh`。用 `stop` 停下的不会关机。
- 全部开关写在 `render/render_autodl.sh` 开头。

## 没有显卡：用普通 CPU 出一条成片

```bash
bash film60/env/install.sh bpy          # 只需一次
bash film60/render/cpu/run.sh           # 要先有 film60/out/film60.blend
```

4 核 16 GB 的机器约 5 到 6 小时，断了重跑同一条命令会接着做，成片在 `film60/out/cpu/film60.mp4`，已经带声音。

- 画面按 1280×720 渲，每个像素只打 1 到 3 条光线（4K 版是 128 到 256 条），噪点靠前后几帧对齐累积、OIDN 降噪和再一次跨帧平均压下去；合成时放大到 1080p。
- 高楼那一段（第 748–1080 帧）雾很厚，直接降噪会把灯窗糊掉，所以分两层渲：没有噪点的自发光和几何一层，雾、反射、照明一层，最后合在一起。
- 景深、快门拖影和雨丝在后期补，辉光、AgX 和逐帧曝光用工程里原来的合成器。
- 几处采样少才有的毛病在后期单独修：湿斑马线上的杂点、巴士车窗里的碎块、中银大厦灯管边上的毛刺。
- 和 4K 版比：细节少，远处小字和湿地倒影偏软，快速经过的物体边缘偶尔有一点残影。用来看节奏、运镜和配声音够了，正式发布建议用 4K 版。

## 音效踩点表

[render/sfx.csv](render/sfx.csv)，143 条，可以直接用 Excel 或 Numbers 打开。每条有开始、命中、结束三个帧号和对应的时间码（分:秒:帧，24 fps，第 1 帧是 00:00:00），另有电平、左右声像、画面依据和声音建议。

- 分四大类：电闸合闸、低音下潜、风切呼啸、烟花闷响；另有车辆和环境两类打底。“主次”一栏标“主”的先做，“次”的是细节。
- 电平以第 193 帧总闸合上那一下为 0 dB，其余是相对值，当起点用。
- 烟花给了两个帧号：“命中帧”是画面炸开，“按声速传到的帧”是真实世界里声音走到镜头的时刻，晚 1 到 2.4 秒。想要爽就对画面，想要真就用后者；建议近的对画面，远的往后挪。
- [render/sound.py](render/sound.py) 照这张表合成了一条完整的声音：60 秒、48 kHz 立体声，约 -15 LUFS，峰值 -1 dB，合闸声精确落在第 193 帧的第一个采样点。全部用算法生成，没有用录音素材；只有音效，没有配乐。
- 帧号都是从场景数据算的（运镜速度、通电曲线、车和招牌的位置、烟花弹单）。改了场景就重跑一次 `sfx.py`。

## 重新搭场景（构建机）

```bash
bash film60/env/install.sh bpy      # pip 版 bpy，与官方 Blender 是同一次构建
python3 film60/assets/fetch.py      # 下载素材（约 1.1 GB），校验 sha256
/opt/film60/venv/bin/python film60/assets/prep.py              # 中环几栋楼扳直、城市图拆成楼和路，约 25 秒
/opt/film60/venv/bin/python film60/scene/build.py --pack       # 约一分钟，生成 film60/out/film60.blend，贴图和字体都打包在里面
/opt/film60/venv/bin/python film60/render/stills.py            # 五张关键帧，写进 film60/previews/
/opt/film60/venv/bin/python film60/scene/clearance.py          # 穿模检查：逐帧量镜头到最近物体的距离
/opt/film60/venv/bin/python film60/render/sfx.py               # 音效踩点表
```

国金一、二期、环球贸易广场、长江集团中心、会展中心、中环广场和周边街区的几何取自政府三维地图（5 张图幅，524 栋楼），已经入库（`assets/gov/`），不用再下载；来源和加图幅的做法见 [assets/MANUAL.md](assets/MANUAL.md)。

`stills.py` 也能抽查别的帧，例如 `--frames 1:1440:60 --res 480x270 --samples 6`；一次最多 120 帧，不会误渲整片。
没有 pip 版 bpy 的机器用官方 Blender 跑同样的脚本：`blender -b --factory-startup --python film60/scene/build.py -- --pack`。两种都试过，搭出来的场景一致。

重出阶段一的试渲图：

```bash
/opt/film60/venv/bin/python film60/env/look_test.py --out /tmp/look
/opt/film60/venv/bin/python film60/env/stand_in_test.py --scene street --out /tmp/look
/opt/film60/venv/bin/python film60/env/stand_in_test.py --scene central --out /tmp/look
```

## 目录

```
film60/
  env/        VERSION 版本锁 · install.sh 安装 · check_env.py 自检
              look_test.py 窄巷试渲 · stand_in_test.py 替代模型夜景验收
  assets/     manifest.json 素材总清单 · fetch.py 下载 · prep.py 预处理 · sheet.py 导入验收 · MANUAL.md 补素材说明 · CREDITS.md 署名
              gov.py 从政府图幅取建筑几何 · gov/ 取好的几何 · glyphs.py 从字体提取灯管走线 · glyphs.json 取好的走线
              manual/ 手动下载的文件放这里 · cache/ 自动下载的（不入库）
  previews/   给人看的图
  scene/      build 组装并导出 .blend · timeline 分幕与帧号 · camera 变速机位 · look 曝光峰值、辉光、雾、淡出 · clearance 穿模检查
              alley 窄巷与通电 · street 旧街与车流 · cars 车辆 · facade 旧楼立面 · rooms 亮灯的窗 · neon、signs 招牌
              city 中环、维港、低云 · fireworks 烟花与电火花 · weather 雨 · world 世界坐标与地标位置 · kit 共用零件
  render/     render_autodl.sh AutoDL 一键出 4K 全片 · frames.py 逐帧渲染、可续 · progress.py 进度与估时 · film60.sha256 工程校验值
              stills.py 出 5 张关键帧 · sfx.py 从场景数据算踩点 · sfx.csv 音效踩点表 · sound.py 照踩点表合成声音
              cpu/ 没有显卡时出成片：run.sh 一键 · raw.py 低采样渲染 · den.py 累积与降噪 · fin.py 雨丝与调色 · encode.sh 合成 MP4
```

`.blend` 由 `scene/build.py` 从脚本和素材生成，不手工改。

## 版本锁

`env/VERSION` 写死 5.3.1 和构建号 `6dba84d904e6`。pip 版与官方压缩包是同一次构建：同一个打包好的工程分别用两者打开渲染，像素最多差 1 级。

## 已知不足和风险

- **图幅以外的楼是简单方块**：来自城市图 `harbour_map`，只有平面轮廓和高度，放在远处和夜里。图幅范围里也有两栋高楼（约 122 米和 201 米）没有收录，同样是方块。
- **夜间立面是配的**：图幅只给几何。窗、灯饰和泛光按真楼夜景的样子写成材质，不是照片。
- **没有在显卡上跑过**：构建机没有显卡，OptiX 渲染、显卡降噪和 AutoDL 的镜像都没有实测；其余步骤（安装、下素材、重新搭、试渲、后台渲、停下再续、合成、自动关机）用 CPU 在干净的 Ubuntu 22.04 里跑通过。
- **容器可能没挂 OptiX 的库**：有的容器只挂 CUDA 的库。脚本发现缺了，会从 NVIDIA 官网下载同一版驱动包，只取出那几个库放在自己的目录里，不安装驱动。
- **噪点会不会闪**：只按单张画面和两个随机种子的差值估过，没有连续渲过 4K。先看 720p 小样和 5 张 4K 试渲图，不满意就加大 `SAMPLES`。

## 素材与授权

模型和材质只用 CC0 和 CC BY 4.0，因为仓库是公开的。CC BY 的必须署名，名单在 `assets/CREDITS.md`，成片的片尾或发布说明里要带上。字体的授权也写在那里。
