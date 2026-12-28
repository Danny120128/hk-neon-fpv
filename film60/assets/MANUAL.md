# 需要你提供的模型

由 `fetch.py --docs` 从 `manifest.json` 生成。能直接下载的 42 个模型、13 套材质、1 张 HDRI 不用管，`fetch.py` 会自动拉。

## 一、Sketchfab（要登录）

**自动**：在 Sketchfab 账户设置里取 API Token，按运行的地方二选一，`fetch.py` 会自己下完：

- 自己的机器：跑之前设环境变量 `SKETCHFAB_TOKEN`。
- Claude 云端会话：在环境设置的 Network secrets 里加一条，网站 `api.sketchfab.com`，请求头 `Authorization`，前缀 `Token`（不是默认的 `Bearer`），值填 API Token；不用设环境变量。

**手动**：登录 → 打开链接 → Download 3D Model → 选 **GLB**。下好后在仓库网页[新建一个 Release](https://github.com/Danny120128/hk-neon-fpv/releases/new)，标签填 `film60-assets`，把文件一次拖进去发布，`fetch.py` 会自动认领。文件名不用改，每个文件最多 2 GB。
仓库是公开的，Release 说明里要写明来源：`3D 模型来自 Sketchfab，CC BY 4.0，作者名单见 film60/assets/CREDITS.md`。

也可以按“存成”改名，放进 `film60/assets/manual/` 用 `git push` 推上来（每个文件最多 100 MB）。

| 级别 | 存成 | 大小 | 用途 | 链接 | 作者 |
| --- | --- | --- | --- | --- | --- |
| 必需 | `kmb_bus.glb` | 33 MB | 九巴香槟金双层巴士，第三幕主角 | [Hong Kong KMB Bus Game Ready](https://sketchfab.com/3d-models/1e0d21d8fb1d426c80f65e11c11abdd7) | softmind |
| 必需 | `red_junk.glb` | 7 MB | 三桅红帆船 | [junk](https://sketchfab.com/3d-models/7350d87350ab41f2be0d0640d2030518) | NorbertNagy |
| 必需 | `ifc2.glb` | 1 MB | 国金二期 | [Two+ International+ Finance+ Centre](https://sketchfab.com/3d-models/f50f43346aea4c71805d0010c47e753e) | Void.com |
| 必需 | `hkcec.glb` | 99 MB | 会展中心新翼 | [HKCEC CSDI Obj File](https://sketchfab.com/3d-models/1d5d29d4af604c9e990030e3c073e294) | patrick.young |
| 必需 | `hk_alley.glb` | 6 MB | 密集唐楼立面，窄巷两侧高层 | [Hong Kong buildings Alley-2k+ followers:)](https://sketchfab.com/3d-models/8192b1cd4a8144c88163c43a3a6abb3f) | Pasha. |
| 必需 | `hk_night_street.glb` | 52 MB | 弥敦道式街景套件：铺面、栏杆、招牌架 | [Hong Kong night street scene free-game ready](https://sketchfab.com/3d-models/b594e987104840418c1f3c126ed0d9eb) | Pasha. |
| 建议 | `icc.glb` | 2 MB | 环球贸易广场 | [International+ Commerce+ Centre](https://sketchfab.com/3d-models/9a9f557749f2450598aee40c0dddb994) | Void.com |
| 建议 | `hk_building.glb` | 34 MB | 转角唐楼连地铺 | [Procedural Hong Kong building](https://sketchfab.com/3d-models/528a732e84c44fd49c4726f341014a23) | udayjeet |
| 建议 | `isuzu_elf.glb` | 17 MB | 轻型货车 | [Isuzu Elf series](https://sketchfab.com/3d-models/070bc8b65a224ca89a03bb6d67e22edc) | Romanov13 |
| 建议 | `hk_wheel.glb` | 12 MB | 中环摩天轮 | [HK Observation Wheel I346921623802063A0](https://sketchfab.com/3d-models/0ef98511f888410ab4d46f4ed4c32a91) | patrick.young |
| 建议 | `taxi_red_b.glb` | 4 MB | 第二款红的士，车流不重复 | [Toyota Crown Comfort (Hong Kong taxi)](https://sketchfab.com/3d-models/a8f3ad22901643809ca72450ac3cc5f6) | hpgod_3dhub14 |

## 二、香港政府 3D 建筑（强烈建议，第四、五幕的真实中环楼群）

[三维可视化地图 — 单体建筑模型](https://3d.map.gov.hk/mapviewer/app/download-api?l=en-US)（[数据集说明](https://data.gov.hk/en-data/dataset/hk-landsd-openmap-3d-visualisation-map-individualised-models)）：地政总署的带贴图单体建筑，覆盖全港，可免费下载、分发、商用，条件是注明来源，另有一条弥偿条款。
下载页要本人勾选“已阅读并同意使用条款”，所以没有代下。格式选 glTF，按 1:1000 图幅下载，压缩包原样拖进上面那个 Release，说明里写明来源：`建筑模型来自香港特别行政区政府地政总署，知识产权归政府所有`。要下的图幅：

| 图幅 | 要用的建筑 |
| --- | --- |
| `11-SW-8B` | 国金一、二期 |
| `11-SW-9C` | 中银大厦、长江集团中心 |
| `11-SW-8D` | 汇丰总行、怡和大厦 |
| `11-SW-9A` | 中环海滨、摩天轮、天星码头 |
| `11-SW-9B` | 会展中心 |
| `11-SW-9D` | 中环广场 |
| `11-NW-24C` | 环球贸易广场（对岸，可后补） |

没有这批模型也能做：地标用上面的 Sketchfab 模型，周围楼群用带窗格贴图的程序化排布，但近看的真实感会差一截。
