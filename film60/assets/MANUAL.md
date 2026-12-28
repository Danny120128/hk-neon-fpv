# 需要你提供的模型

由 `fetch.py --docs` 从 `manifest.json` 生成。64 个模型、13 套材质、1 张 HDRI 不用登录，`fetch.py` 会自动下好。

## 一、香港政府三维建筑（两张图幅已入库，另两张可补）

来源是地政总署的[三维可视化地图 — 单体建筑模型](https://3d.map.gov.hk/mapviewer/app/download-api?l=en-US)（[数据集说明](https://data.gov.hk/en-data/dataset/hk-landsd-openmap-3d-visualisation-map-individualised-models)）。可免费下载、分发、商用，条件是注明来源，另有一条弥偿条款；使用条款只能由本人勾选。

夜景只要建筑几何，不要白天的照片贴图，所以用 `gov.py` 把几何取出来压成小文件直接入库，原压缩包不用再传。

| 图幅 | 用到的建筑 | 入库文件 |
| --- | --- | --- |
| `11-SW-8B` | 国金一期、二期和商场，连同中环西面 166 栋楼 | `assets/gov/central_west.npz` |
| `11-NW-24C` | 环球贸易广场和西九龙 23 栋高楼 | `assets/gov/west_kowloon.npz` |

还有三栋楼不够准，都可以从图幅里取：

| 图幅 | 建筑 | 片里现在用的 |
| --- | --- | --- |
| `11-SW-9C` | 长江集团中心 | 没找到授权合适的免费模型，是脚本按实际高度搭的方塔；第四幕近处看得见 |
| `11-SW-9D` | 会展中心、中环广场 | 城市图 `harbour_map` 的几何：平面轮廓是真的，但会展是平屋顶、没有弧形屋面，中环广场只到 252 米、没有塔尖；第五幕在画面最左边的远处 |

早先的清单把会展写成 `11-SW-9B`，写错了：那张图幅里只有海滨的地形、树和街道设施。

以后要加图幅：同意条款后选 glTF 下载，再运行 `python film60/assets/gov.py --sheet 图幅.zip --out film60/assets/gov/名字.npz`。

## 二、Sketchfab 的 11 个原选模型（可选）

Sketchfab 现在只能用 Epic Games 账号注册，而且[要求年满 18 岁](https://help.sketchfab.com/en/articles/16152131-creating-an-account)。未满 18 岁就不要注册，用下表的替代即可，片子照样能做完。

| 原选 | 用途 | 免登录替代 | 差别 |
| --- | --- | --- | --- |
| [Hong Kong KMB Bus Game Ready](https://sketchfab.com/3d-models/1e0d21d8fb1d426c80f65e11c11abdd7)，33 MB | 九巴香槟金双层巴士，第三幕主角 | `bus_kmb_red` | 车型对，面数低；`cars.py` 已补圆轮、倒角、车厢、车灯和路线牌，正面和中景过关，贴着车身的特写还要再加细节 |
| [junk](https://sketchfab.com/3d-models/7350d87350ab41f2be0d0640d2030518)，7 MB | 三桅红帆船 | `junk_3mast` | 几乎没有差别，帆要染红 |
| [Two+ International+ Finance+ Centre](https://sketchfab.com/3d-models/f50f43346aea4c71805d0010c47e753e)，1 MB | 国金二期 | 政府图幅 `11-SW-8B` | 几何已从图幅取出，在 `assets/gov/central_west.npz` |
| [HKCEC CSDI Obj File](https://sketchfab.com/3d-models/1d5d29d4af604c9e990030e3c073e294)，99 MB | 会展中心新翼 | 政府图幅 `11-SW-9D` | 城市图里的会展只有真实平面轮廓和平屋顶，没有弧形屋面；第五幕在画面最左边看得见，要补准就下这张图幅 |
| [Hong Kong buildings Alley-2k+ followers:)](https://sketchfab.com/3d-models/8192b1cd4a8144c88163c43a3a6abb3f)，6 MB | 密集唐楼立面，窄巷两侧高层 | `tower_block` | 照片贴图，近看够清楚 |
| [Hong Kong night street scene free-game ready](https://sketchfab.com/3d-models/b594e987104840418c1f3c126ed0d9eb)，52 MB | 弥敦道式街景套件：铺面、栏杆、招牌架 | `tong_lau`；`crates_asian` | 没有整条街的套件，用唐楼、住宅楼和街道道具自己拼 |
| [International+ Commerce+ Centre](https://sketchfab.com/3d-models/9a9f557749f2450598aee40c0dddb994)，2 MB | 环球贸易广场 | 政府图幅 `11-NW-24C` | 几何已从图幅取出，在 `assets/gov/west_kowloon.npz` |
| [Procedural Hong Kong building](https://sketchfab.com/3d-models/528a732e84c44fd49c4726f341014a23)，34 MB | 转角唐楼连地铺 | `tong_lau` | 要做旧，放中景 |
| [Isuzu Elf series](https://sketchfab.com/3d-models/070bc8b65a224ca89a03bb6d67e22edc)，17 MB | 轻型货车 | `lorry_box`；`lorry_flat` | 面数低，同样由 `cars.py` 处理，放中景 |
| [HK Observation Wheel I346921623802063A0](https://sketchfab.com/3d-models/0ef98511f888410ab4d46f4ed4c32a91)，12 MB | 中环摩天轮 | `ferris_wheel` | 通用摩天轮，不是香港那一座 |
| [Toyota Crown Comfort (Hong Kong taxi)](https://sketchfab.com/3d-models/a8f3ad22901643809ca72450ac3cc5f6)，4 MB | 第二款红的士，车流不重复 | `taxi_crown` | 日本款皇冠，`cars.py` 改成红身银顶、香港车牌 |

已满 18 岁、想换回原选的，二选一：

- **自动**：登录后在 [Password & API](https://sketchfab.com/settings/password) 复制 API Token。自己的机器设环境变量 `SKETCHFAB_TOKEN`；Claude 云端会话在环境设置的 Network secrets 里加一条：网站 `api.sketchfab.com`，请求头 `Authorization`，前缀 `Token`（不是默认的 `Bearer`），值填 API Token。Token 等于账号钥匙，不要贴进聊天或仓库。
- **手动**：打开链接 → Download 3D Model → 选 **GLB**，在仓库网页[新建一个 Release](https://github.com/Danny120128/hk-neon-fpv/releases/new)，标签填 `film60-assets`，把文件拖进去，文件名不用改；说明里加一句 `3D 模型来自 Sketchfab，CC BY 4.0，作者名单见 film60/assets/CREDITS.md`。

也可以放进 `film60/assets/manual/` 再 `git push`（每个最多 100 MB），这样要改名成 `kmb_bus.glb`、`red_junk.glb`、`ifc2.glb`、`hkcec.glb`、`hk_alley.glb`、`hk_night_street.glb`、`icc.glb`、`hk_building.glb`、`isuzu_elf.glb`、`hk_wheel.glb`、`taxi_red_b.glb`。
