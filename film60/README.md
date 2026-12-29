# 香港雨夜 60 秒（Blender）

60 秒，24 fps，1440 帧。Blender 5.3.1 + Cycles，画面从近黑到突然通电，再到街道、中环、维港烟花。
与仓库里原来的 15 秒 WebGL 片无关，代码和素材都在 `film60/` 里。

## 五张关键帧（阶段三第一轮，等审核）

1280×720，Cycles CPU 32 采样 + 降噪，同一个场景、同一条镜头路径。第 480、900、1280 帧换了三栋地标后重出；第 120、196 帧看不到城市，不受影响，沿用阶段二的图。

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
| 三 | 按反馈逐张改到定版 | 第一轮：长江集团中心、会展中心、中环广场换成政府图幅的几何，等审核 |
| 四 | 打包贴图、AutoDL 一键渲染脚本、音效踩点表 | 未开始 |

5 张关键帧全部批准之前，不渲染 1440 帧。

## 分工

- **构建机（4 核 CPU，无显卡）**：写脚本、搭场景、出 720p 32 采样预览、导出打包好贴图的 `.blend`。关键帧每张 2 到 10 分钟（两张并行、各用 2 线程），每个进程约占 5 GB 内存。
- **AutoDL（RTX PRO 6000）**：用同一版本的 Blender，切到 Cycles GPU（OptiX）出 4K 全片。

## 用法

```bash
bash film60/env/install.sh          # 官方压缩包，装完自检；AutoDL 用这个
bash film60/env/install.sh bpy      # 构建机：pip 版 bpy，同一次构建
python3 film60/assets/fetch.py      # 下载素材（约 1.1 GB），校验 sha256
/opt/film60/venv/bin/python film60/assets/prep.py   # 中环几栋楼扳直、城市图拆成楼和路，约 25 秒
```

国金一、二期、环球贸易广场、长江集团中心、会展中心、中环广场和周边街区的几何取自政府三维地图（5 张图幅，524 栋楼），已经入库（`assets/gov/`），不用再下载；来源和加图幅的做法见 [assets/MANUAL.md](assets/MANUAL.md)。

搭场景、出图、检查（构建机）：

```bash
/opt/film60/venv/bin/python film60/scene/build.py --pack       # 约一分钟，生成 film60/out/film60.blend，贴图和字体都打包在里面
/opt/film60/venv/bin/python film60/render/stills.py            # 五张关键帧，写进 film60/previews/
/opt/film60/venv/bin/python film60/scene/clearance.py          # 穿模检查：逐帧量镜头到最近物体的距离
```

`stills.py` 也能抽查别的帧，例如 `--frames 1:1440:60 --res 480x270 --samples 6`；一次最多 120 帧，不会误渲整片。
没有 pip 版 bpy 的机器（例如 AutoDL）用官方 Blender 跑同样的脚本，两种都试过，搭出来的场景一致：

```bash
B=/root/autodl-tmp/film60/blender-5.3.1-linux-x64/blender   # AutoDL 的安装位置；其他机器是 /opt/film60/…
$B -b --factory-startup --python film60/assets/prep.py
$B -b --factory-startup --python film60/scene/build.py -- --pack
```

AutoDL 上先跑一次显卡自检，确认 OptiX 能用，再传大文件：

```bash
bash film60/env/install.sh blender --gpu
```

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
  render/     stills.py 出 5 张关键帧 ·（阶段四）render_autodl.sh 出 4K 全片 · sfx.csv 音效踩点表
```

`.blend` 由 `scene/build.py` 从脚本和素材生成，不手工改。打包后 446 MB，超过 GitHub 每个文件 100 MB 的上限，所以不入库：交付时放 Releases，或者在 AutoDL 上用脚本重新生成。

## 版本锁

`env/VERSION` 写死 5.3.1 和构建号 `6dba84d904e6`。pip 版与官方压缩包是同一次构建：同一个打包好的工程分别用两者打开渲染，像素最多差 1 级。

## 已知不足和风险

- **图幅以外的楼是简单方块**：来自城市图 `harbour_map`，只有平面轮廓和高度，放在远处和夜里。图幅范围里也有两栋高楼（约 122 米和 201 米）没有收录，同样是方块。
- **夜间立面是配的**：图幅只给几何。窗、灯饰和泛光按真楼夜景的样子写成材质，不是照片。
- **显卡驱动**：Blender 5.3 的 OptiX 要求 NVIDIA 驱动 575 或更新。AutoDL 是容器，驱动由宿主机决定，自己升级不了，所以租机器前要先看驱动版本。
- **没有在显卡上跑过**：构建机没有显卡，`--gpu` 那部分只写好了，没有实测。

## 素材与授权

只用 CC0 和 CC BY 4.0，因为仓库是公开的。CC BY 的必须署名，名单在 `assets/CREDITS.md`，片尾也要带上。
