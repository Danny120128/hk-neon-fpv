#!/usr/bin/env python3
"""按 manifest.json 下载外部资产到 cache/（不入库），只用标准库。

  python3 film60/assets/fetch.py                    全部下载；普通资产 2K 贴图，hero 资产用 --hero 指定的分辨率
  python3 film60/assets/fetch.py --hero 4k          成片用：贴近镜头的资产换 4K 贴图
  python3 film60/assets/fetch.py --only taxi_red    只处理指定的几个（逗号分隔）
  python3 film60/assets/fetch.py --docs             只重写 MANUAL.md（手动下载清单）和 CREDITS.md（署名）

来源：Poly Haven、ambientCG、Objaverse（Hugging Face 公开镜像）直接下载，全程不用登录。
政府三维建筑由人手动下载后放进 manual/ 或仓库 Release（标签 film60-assets），这里按图幅编号认领、解压。
Sketchfab 的 11 个原选模型是可选升级，按顺序找：manual/ → 仓库 Release → 用环境变量 SKETCHFAB_TOKEN 直接下载。
国内机器可以设 HF_ENDPOINT=https://hf-mirror.com。
校验：每个文件的 sha256 记在 lock.json，换机器再下载时必须一致。
"""
import argparse, concurrent.futures as cf, functools, hashlib, json, os, re, shutil, ssl, sys, threading, time, urllib.error, urllib.request, zipfile
from pathlib import Path

HERE = Path(__file__).resolve().parent
CACHE, MANUAL, LOCK = HERE / 'cache', HERE / 'manual', HERE / 'lock.json'
UA = {'User-Agent': 'film60-asset-fetch'}
RELEASE = 'https://api.github.com/repos/Danny120128/hk-neon-fpv/releases/tags/film60-assets'
HF = os.environ.get('HF_ENDPOINT', 'https://huggingface.co').rstrip('/')
MAN = json.loads((HERE / 'manifest.json').read_text('utf-8'))
lock = json.loads(LOCK.read_text('utf-8')) if LOCK.exists() else {}
guard = threading.Lock()


def roots():
    """Blender 自带的 Python 不知道系统的根证书在哪，不指给它就连不上任何 https；系统没有就用它自带的 certifi。"""
    v = ssl.get_default_verify_paths(); p = '/etc/ssl/certs/ca-certificates.crt'
    if v.cafile or v.capath:
        return None
    if os.path.exists(p):
        return p
    import certifi
    return certifi.where()


TLS = ssl.create_default_context(cafile=roots())


def request(url, headers=None):
    for k in range(4):
        try:
            return urllib.request.urlopen(urllib.request.Request(url, headers={**UA, **(headers or {})}), timeout=60, context=TLS)
        except urllib.error.HTTPError as e:
            if e.code < 500 and e.code != 429 or k == 3:
                raise
        except (urllib.error.URLError, TimeoutError, ConnectionError):
            if k == 3:
                raise
        time.sleep(2 ** k)


def api(url, headers=None):
    return json.load(request(url, headers))


def sha(path):
    h = hashlib.sha256()
    with open(path, 'rb') as f:
        for b in iter(lambda: f.read(1 << 20), b''):
            h.update(b)
    return h.hexdigest()


def pull(url, dst, md5=None, key=None):
    """下载一个文件；已在且校验一致就跳过。"""
    key = key or str(dst.relative_to(CACHE))
    if dst.exists() and lock.get(key) == sha(dst):
        return 0
    dst.parent.mkdir(parents=True, exist_ok=True)
    tmp = dst.with_name(dst.name + '.part')
    with request(url) as r, open(tmp, 'wb') as f:
        shutil.copyfileobj(r, f, 1 << 20)
    if md5 and hashlib.md5(tmp.read_bytes()).hexdigest() != md5:
        raise RuntimeError(f'{key} 的 md5 与来源不符')
    s = sha(tmp)
    if lock.get(key, s) != s:
        raise RuntimeError(f'{key} 与 lock.json 记录的不一致：来源可能更新了，确认后删掉 lock.json 里这一行再试')
    tmp.replace(dst)
    with guard:
        lock[key] = s
    return dst.stat().st_size


def unzip(z, dst):
    root = dst.resolve()
    with zipfile.ZipFile(z) as f:
        for n in f.namelist():
            if not (root / n).resolve().is_relative_to(root):
                raise RuntimeError(f'{z.name} 里有越界路径 {n}')
        f.extractall(dst)


def polyhaven(a, kind, res):
    f, out, n = api(f'https://api.polyhaven.com/files/{a["id"]}'), CACHE / kind / a['id'] / res, 0
    if kind == 'models':
        g = f['gltf'][res]['gltf']
        n += pull(g['url'], out / f'{a["id"]}.gltf', g['md5'])
        for rel, x in g['include'].items():
            n += pull(x['url'], out / rel, x['md5'])
    elif kind == 'hdris':
        x = f['hdri'][res]['exr']
        n += pull(x['url'], out / f'{a["id"]}.exr', x['md5'])
    else:  # 法线、置换用 16 位，湿路面的高光才不会出现色阶
        for m, fmts in (('Diffuse', ('jpg',)), ('Rough', ('jpg',)), ('nor_gl', ('exr', 'png')), ('Displacement', ('png', 'exr')), ('AO', ('jpg',)), ('Metal', ('jpg',))):
            v = f.get(m, {}).get(res)
            if v:
                e = next(k for k in (*fmts, 'jpg') if k in v)
                n += pull(v[e]['url'], out / f'{m}.{e}', v[e]['md5'])
    return n


def ambientcg(a, kind, res):
    out = CACHE / kind / a['id'] / res
    z = out / f'{a["id"]}.zip'
    n = pull(f'https://ambientcg.com/get?file={a["id"]}_{res.upper()}-{"PNG" if a.get("hero") else "JPG"}.zip', z)
    if n or len(list(out.iterdir())) < 2:
        unzip(z, out)
    return n


def objaverse(a, kind, res):
    out = CACHE / kind / a['id'] / f'{a["id"]}.glb'
    n = pull(f'{HF}/datasets/allenai/objaverse/resolve/main/glbs/{a["path"]}/{a["uid"]}.glb', out)
    with open(out, 'rb') as f:  # GLB 自带原页面地址和许可，逐个核对
        head = f.read(20)
        e = json.loads(f.read(int.from_bytes(head[12:16], 'little')))['asset'].get('extras', {})
    if not e.get('source', '').endswith(a['uid']) or not re.search(r'CC-BY-4\.0|CC0', e.get('license', '')):
        raise RuntimeError(f'许可或来源不符：{e.get("license")}，{e.get("source")}')
    return n


def norm(name):
    return re.sub('[^0-9a-z]', '', name.lower())


@functools.lru_cache(1)
def release():
    """仓库 Release 里手动上传的文件，按归一化的文件名索引；没有这个 Release 就是空的。"""
    try:
        return {norm(Path(x['name']).stem): x for x in api(RELEASE)['assets']}
    except urllib.error.URLError:
        return {}


def gov3d(a, kind, res):
    """政府三维建筑：文件名里带图幅编号就认得出，例如 11-SW-8B.zip、3DVM_11SW8B_glTF.zip。"""
    if (HERE / a.get('geo', '-')).is_file():  # 用得上的几何已经取出入库
        return 0
    out, k = CACHE / kind / a['id'], norm(a['id'])
    arc = out / f'{a["id"]}.zip'
    if arc.exists() and lock.get(str(arc.relative_to(CACHE))) == sha(arc):
        return 0
    for p in sorted(MANUAL.glob('**/*.zip')):
        if k in norm(p.stem):
            unzip(p, out)
            return p.stat().st_size
    x = next((x for n, x in sorted(release().items()) if k in n), None)
    if not x:
        raise LookupError(f'要手动下载：{a["use"]}')
    n = pull(x['browser_download_url'], arc)
    unzip(arc, out)
    return n


def sketchfab(a, kind, res):
    out = CACHE / kind / a['id']
    glb, arc = out / f'{a["id"]}.glb', out / 'gltf.zip'
    if any(f.exists() and lock.get(str(f.relative_to(CACHE))) == sha(f) for f in (glb, arc)):
        return 0
    for p in sorted(MANUAL.glob(f'{a["id"]}.*')):  # 手动放进来的优先，连不上接口也能用
        out.mkdir(parents=True, exist_ok=True)
        if p.suffix == '.zip':
            unzip(p, out)
        elif p.suffix in ('.glb', '.fbx', '.blend'):
            shutil.copy2(p, out / p.name)
        else:
            continue
        return p.stat().st_size
    x = release().get(norm(a['id'])) or release().get(norm(a['name']))  # Sketchfab 的原文件名就是模型名，不用改名
    if x:
        z = x['name'].lower().endswith('.zip')
        n = pull(x['browser_download_url'], arc if z else glb)
        if z:
            unzip(arc, out)
        return n
    tok = os.environ.get('SKETCHFAB_TOKEN')
    try:
        d = api(f'https://api.sketchfab.com/v3/models/{a["uid"]}/download', {'Authorization': f'Token {tok}'} if tok else None)
    except urllib.error.HTTPError as e:
        if e.code in (401, 403):
            raise LookupError('要登录 Sketchfab') from e
        raise
    except urllib.error.URLError as e:
        raise LookupError(f'连不上 api.sketchfab.com：{e.reason}') from e
    if 'glb' in d:
        return pull(d['glb']['url'], glb)
    n = pull(d['gltf']['url'], arc); unzip(arc, out)
    return n


def docs():
    auto = lambda k: sum(a['src'] != 'sketchfab' for a in MAN[k])
    g = MAN['gov3d']
    t = ['# 需要你提供的模型', '', f'由 `fetch.py --docs` 从 `manifest.json` 生成。{auto("models")} 个模型、{auto("materials")} 套材质、{auto("hdris")} 张 HDRI 不用登录，`fetch.py` 会自动下好。', '',
         f'## 一、香港政府三维建筑（{len(g["tiles"])} 张图幅都已入库，不用再下）', '',
         f'来源是地政总署的[{g["name"]}]({g["page"]})（[数据集说明]({g["dataset"]})）。可免费下载、分发、商用，条件是注明来源，另有一条弥偿条款；使用条款只能由本人勾选。', '',
         '夜景只要建筑几何，不要白天的照片贴图，所以用 `gov.py` 把几何取出来压成小文件直接入库，原压缩包不用再传。', '',
         '| 图幅 | 用到的建筑 | 入库文件 |', '| --- | --- | --- |'] + [f'| `{x["id"]}` | {x["use"]} | `assets/{x["geo"]}` |' for x in g['tiles']]
    t += ['', '图幅以外的楼用城市图 `harbour_map` 的几何，只有平面轮廓和高度。', '',
          '以后要加图幅：同意条款后选 glTF 下载，再运行 `python film60/assets/gov.py --sheet 图幅.zip --out film60/assets/gov/名字.npz`。', '',
          '## 二、Sketchfab 的 11 个原选模型（可选）', '',
          'Sketchfab 现在只能用 Epic Games 账号注册，而且[要求年满 18 岁](https://help.sketchfab.com/en/articles/16152131-creating-an-account)。未满 18 岁就不要注册，用下表的替代即可，片子照样能做完。', '',
          '| 原选 | 用途 | 免登录替代 | 差别 |', '| --- | --- | --- | --- |']
    for a in (a for a in MAN['models'] if a['src'] == 'sketchfab'):
        sub = [f'`{i}`' for i in a.get('alt', [])] + ([f'政府图幅 `{a["gov"]}`'] if 'gov' in a else [])
        t.append(f'| [{a["name"]}](https://sketchfab.com/3d-models/{a["uid"]})，{a["mb"]:.0f} MB | {a["use"]} | {"；".join(sub)} | {a["gap"]} |')
    t += ['', '已满 18 岁、想换回原选的，二选一：', '',
          '- **自动**：登录后在 [Password & API](https://sketchfab.com/settings/password) 复制 API Token。自己的机器设环境变量 `SKETCHFAB_TOKEN`；Claude 云端会话在环境设置的 Network secrets 里加一条：网站 `api.sketchfab.com`，请求头 `Authorization`，前缀 `Token`（不是默认的 `Bearer`），值填 API Token。Token 等于账号钥匙，不要贴进聊天或仓库。',
          '- **手动**：打开链接 → Download 3D Model → 选 **GLB**，在仓库网页[新建一个 Release](https://github.com/Danny120128/hk-neon-fpv/releases/new)，标签填 `film60-assets`，把文件拖进去，文件名不用改；说明里加一句 `3D 模型来自 Sketchfab，CC BY 4.0，作者名单见 film60/assets/CREDITS.md`。', '',
          '也可以放进 `film60/assets/manual/` 再 `git push`（每个最多 100 MB），这样要改名成 `' + '`、`'.join(f'{a["id"]}.glb' for a in MAN['models'] if a['src'] == 'sketchfab') + '`。']
    (HERE / 'MANUAL.md').write_text('\n'.join(t) + '\n', 'utf-8')
    c = ['# 素材署名', '', '由 `fetch.py --docs` 从 `manifest.json` 生成。CC BY 4.0 的模型必须署名，片尾或发布说明里要带上这份名单。所有模型都有修改（缩放、换材质、删件、补细节），也要一并写明。']
    for h, src in (('CC BY 4.0（作者发布在 Sketchfab，经 Objaverse 公开镜像下载）', 'objaverse'), ('CC BY 4.0（Sketchfab 原选模型，只在用上时署名）', 'sketchfab')):
        c += ['', f'## {h}', ''] + [f'- [{a["name"]}](https://sketchfab.com/3d-models/{a["uid"]})，作者 {a["author"]}' + (f'；{a["credit"]}' if 'credit' in a else '') for a in MAN['models'] if a['src'] == src]
    c += ['', '## 香港政府三维建筑', '', '建筑模型来自香港特别行政区政府地政总署，知识产权归政府所有。用到图幅 ' + '、'.join(f'`{x["id"]}`' for x in MAN['gov3d']['tiles']) + '，只取几何，去掉贴图，另配夜间立面。',
          '', '## 招牌字体（SIL OFL 1.1）', '', '招牌灯管走线从 [Noto Sans TC](https://fonts.google.com/noto/specimen/Noto+Sans+TC)、[Noto Serif TC](https://fonts.google.com/noto/specimen/Noto+Serif+TC)、[LXGW WenKai TC](https://fonts.google.com/specimen/LXGW+WenKai+TC)、[Yuji Boku](https://fonts.google.com/specimen/Yuji+Boku)、[Huninn](https://fonts.google.com/specimen/Huninn) 的字形提取。', '',
          '## 车牌、路线牌、车身广告和铺头灯箱的字体', '', '用 [文泉驿正黑](http://wenq.org/)，GPLv2 加字体嵌入例外（另含 M+ FONTS License 的部分）。字体文件打包在 `film60.blend` 里，嵌入例外允许这样用。']
    for s, n, u in (('polyhaven', 'Poly Haven', 'https://polyhaven.com/a/'), ('ambientcg', 'ambientCG', 'https://ambientcg.com/a/')):
        c += ['', f'## CC0（{n}，无需署名）', '', '、'.join(f'[{a["id"]}]({u}{a["id"]})' for k in ('models', 'materials', 'hdris') for a in MAN[k] if a['src'] == s)]
    (HERE / 'CREDITS.md').write_text('\n'.join(c) + '\n', 'utf-8')


def main():
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    p.add_argument('--res', default='2k'); p.add_argument('--hero', default='2k'); p.add_argument('--only'); p.add_argument('--docs', action='store_true')
    o = p.parse_args()
    docs()
    if o.docs:
        return 0
    pick = set(o.only.split(',')) if o.only else None
    tiles = [{**x, 'src': 'gov3d'} for x in MAN['gov3d']['tiles']]
    jobs = [(k, a) for k, v in (*((k, MAN[k]) for k in ('models', 'materials', 'hdris')), ('gov3d', tiles)) for a in v if not pick or a['id'] in pick]
    t0, total, bad, miss = time.time(), 0, [], []
    with cf.ThreadPoolExecutor(8) as ex:
        fs = {ex.submit(globals()[a['src']], a, k, o.hero if a.get('hero') else o.res): a for k, a in jobs}
        for f in cf.as_completed(fs):
            a = fs[f]
            try:
                n = f.result(); total += n
                print(f'  ✔ {a["id"]}' + (f'  {n / 1e6:.1f} MB' if n else '  已在'), flush=True)
            except LookupError as e:
                miss.append(a)
                if a['src'] == 'gov3d' or pick:
                    print(f'  … {a["id"]}  {e}', flush=True)
            except Exception as e:
                bad.append(a); print(f'  ✘ {a["id"]}  {type(e).__name__}: {e}', flush=True)
    LOCK.write_text(json.dumps(dict(sorted(lock.items())), ensure_ascii=False, indent=1) + '\n', 'utf-8')
    gov = sum(a['src'] == 'gov3d' for a in miss)
    print(f'下载 {total / 1e6:.0f} MB，用时 {time.time() - t0:.0f} 秒；失败 {len(bad)} 个；还缺政府图幅 {gov} 张；可选的 Sketchfab 原选没下 {len(miss) - gov} 个（见 MANUAL.md）')
    return 1 if bad else 0


if __name__ == '__main__':
    sys.exit(main())
