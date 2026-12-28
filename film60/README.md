# 香港雨夜 60 秒（Blender）

60 秒，24 fps，1440 帧。Blender 5.3.1 + Cycles，画面从近黑到突然通电，再到街道、中环、维港烟花。
与仓库里原来的 15 秒 WebGL 片无关，代码和素材都在 `film60/` 里。

阶段一试渲，同一机位断电与通电（只验证画面方向，不是正片场景）：

![断电](previews/stage1_off.png)
![通电](previews/stage1_on.png)

免登录下载的模型放进夜景，看撑不撑得住（同样不是正片场景）：

![九龙街头：双层巴士、的士、货车、旧住宅楼](previews/stage1_street.png)
![中环仰望：中银、汇丰、渣打](previews/stage1_central.png)

全部 64 个模型的导入验收图：[stage1_assets.jpg](previews/stage1_assets.jpg)。

## 进度

| 阶段 | 内容 | 状态 |
| --- | --- | --- |
| 一 | 装环境、试渲、定资产方案 | 已完成，等确认 |
| 二 | 5 幕场景、通电动画、变速机位，出 5 张关键帧 | 未开始 |
| 三 | 按反馈逐张改到定版 | 未开始 |
| 四 | 打包贴图、AutoDL 一键渲染脚本、音效踩点表 | 未开始 |

5 张关键帧全部批准之前，不渲染 1440 帧。

## 分工

- **构建机（4 核 CPU，无显卡）**：写脚本、搭场景、出 720p 32 采样预览、导出打包好贴图的 `.blend`。上面这种场景（229 万三角面）实测每帧约 2 分钟，内存峰值 4 GB。
- **AutoDL（RTX PRO 6000）**：用同一版本的 Blender，切到 Cycles GPU（OptiX）出 4K 全片。

## 用法

```bash
bash film60/env/install.sh          # 官方压缩包，装完自检；AutoDL 用这个
bash film60/env/install.sh bpy      # 构建机：pip 版 bpy，同一次构建
python3 film60/assets/fetch.py      # 下载素材（约 1.1 GB），校验 sha256
/opt/film60/venv/bin/python film60/assets/prep.py   # 把原作弯成弧形的中环几栋楼扳直，约 10 秒
```

国金一、二期和环球贸易广场的几何取自政府三维地图，已经入库（`assets/gov/`），不用再下载；来源和补图幅的做法见 [assets/MANUAL.md](assets/MANUAL.md)。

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
  scene/      （阶段二）timeline 分幕与帧号 · camera 变速机位 · materials 湿地面与墙面 · neon 招牌与通电
              alley 窄巷 · street 街道与巴士 · central 中环 · harbour 维港 · fireworks 烟花 · weather 雨与雾
              look 灯光、AgX、辉光、曝光峰值 · build 组装并导出 .blend
  render/     （阶段二）stills.py 出 5 张关键帧 ·（阶段四）render_autodl.sh 出 4K 全片 · sfx.csv 音效踩点表
```

`.blend` 由 `scene/build.py` 从脚本和素材生成，不手工改。它会超过 GitHub 每个文件 100 MB 的上限，交付时放 Releases，或者在 AutoDL 上用脚本重新生成。

## 版本锁

`env/VERSION` 写死 5.3.1 和构建号 `6dba84d904e6`。pip 版与官方压缩包是同一次构建：同一个打包好的工程分别用两者打开渲染，像素最多差 1 级。

## 已知风险

- **显卡驱动**：Blender 5.3 的 OptiX 要求 NVIDIA 驱动 575 或更新。AutoDL 是容器，驱动由宿主机决定，自己升级不了，所以租机器前要先看驱动版本。
- **没有在显卡上跑过**：构建机没有显卡，`--gpu` 那部分只写好了，没有实测。

## 素材与授权

只用 CC0 和 CC BY 4.0，因为仓库是公开的。CC BY 的必须署名，名单在 `assets/CREDITS.md`，片尾也要带上。
