#!/usr/bin/env python3
"""按 manifest.json 下载外部资产到 cache/（不入库），只用标准库。

  python3 film60/assets/fetch.py                    全部下载；普通资产 2K 贴图，hero 资产用 --hero 指定的分辨率
  python3 film60/assets/fetch.py --hero 4k          成片用：贴近镜头的资产换 4K 贴图
  python3 film60/assets/fetch.py --only kmb_bus     只处理指定的几个（逗号分隔）
  python3 film60/assets/fetch.py --docs             只重写 MANUAL.md（手动下载清单）和 CREDITS.md（署名）

来源：Poly Haven、ambientCG、Objaverse（Hugging Face 公开镜像）直接下载。
Sketchfab 要登录，按顺序找：manual/ 里的文件 → 仓库 Release（标签 film60-assets）里的文件 → 用环境变量 SKETCHFAB_TOKEN 直接下载。
国内机器可以设 HF_ENDPOINT=https://hf-mirror.com。
校验：每个文件的 sha256 记在 lock.json，换机器再下载时必须一致。
"""
import argparse, concurrent.futures as cf, functools, hashlib, json, os, re, shutil, sys, threading, time, urllib.error, urllib.request, zipfile
from pathlib import Path

HERE = Path(__file__).resolve().parent
CACHE, MANUAL, LOCK = HERE / 'cache', HERE / 'manual', HERE / 'lock.json'
UA = {'User-Agent': 'film60-asset-fetch'}
RELEASE = 'https://api.github.com/repos/Danny120128/hk-neon-fpv/releases/tags/film60-assets'
HF = os.environ.get('HF_ENDPOINT', 'https://huggingface.co').rstrip('/')
MAN = json.loads((HERE / 'manifest.json').read_text('utf-8'))
lock = json.loads(LOCK.read_text('utf-8')) if LOCK.exists() else {}
guard = threading.Lock()


def request(url, headers=None):
    for k in range(4):
        try:
            return urllib.request.urlopen(urllib.request.Request(url, headers={**UA, **(headers or {})}), timeout=60)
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
    return pull(f'{HF}/datasets/allenai/objaverse/resolve/main/glbs/{a["path"]}/{a["uid"]}.glb', CACHE / kind / a['id'] / f'{a["id"]}.glb')


def norm(name):
    return re.sub('[^0-9a-z]', '', name.lower())


@functools.lru_cache(1)
def release():
    """仓库 Release 里手动上传的文件，按归一化的文件名索引；没有这个 Release 就是空的。"""
    try:
        return {norm(Path(x['name']).stem): x for x in api(RELEASE)['assets']}
    except urllib.error.URLError:
        return {}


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
    m = sorted((a for a in MAN['models'] if a['src'] == 'sketchfab'), key=lambda a: a['need'] != '必需')
    t = ['# 需要你提供的模型', '', '由 `fetch.py --docs` 从 `manifest.json` 生成。能直接下载的 42 个模型、13 套材质、1 张 HDRI 不用管，`fetch.py` 会自动拉。', '',
         '## 一、Sketchfab（要登录）', '',
         '**自动**：在 Sketchfab 账户设置里取 API Token，按运行的地方二选一，`fetch.py` 会自己下完：', '',
         '- 自己的机器：跑之前设环境变量 `SKETCHFAB_TOKEN`。',
         '- Claude 云端会话：在环境设置的 Network secrets 里加一条，网站 `api.sketchfab.com`，请求头 `Authorization`，前缀 `Token`（不是默认的 `Bearer`），值填 API Token；不用设环境变量。', '',
         '**手动**：登录 → 打开链接 → Download 3D Model → 选 **GLB**。下好后在仓库网页[新建一个 Release](https://github.com/Danny120128/hk-neon-fpv/releases/new)，标签填 `film60-assets`，把文件一次拖进去发布，`fetch.py` 会自动认领。文件名不用改，每个文件最多 2 GB。',
         '仓库是公开的，Release 说明里要写明来源：`3D 模型来自 Sketchfab，CC BY 4.0，作者名单见 film60/assets/CREDITS.md`。', '',
         '也可以按“存成”改名，放进 `film60/assets/manual/` 用 `git push` 推上来（每个文件最多 100 MB）。', '',
         '| 级别 | 存成 | 大小 | 用途 | 链接 | 作者 |', '| --- | --- | --- | --- | --- | --- |']
    for a in m:
        t.append(f'| {a["need"]} | `{a["id"]}.glb` | {a["mb"]:.0f} MB | {a["use"]} | [{a["name"]}](https://sketchfab.com/3d-models/{a["uid"]}) | {a["author"]} |')
    g = MAN['gov3d']
    t += ['', '## 二、香港政府 3D 建筑（强烈建议，第四、五幕的真实中环楼群）', '',
          f'[{g["name"]}]({g["page"]})（[数据集说明]({g["dataset"]})）：地政总署的带贴图单体建筑，覆盖全港，可免费下载、分发、商用，条件是注明来源，另有一条弥偿条款。',
          '下载页要本人勾选“已阅读并同意使用条款”，所以没有代下。格式选 glTF，按 1:1000 图幅下载，压缩包原样拖进上面那个 Release，说明里写明来源：`建筑模型来自香港特别行政区政府地政总署，知识产权归政府所有`。要下的图幅：', '',
          '| 图幅 | 要用的建筑 |', '| --- | --- |'] + [f'| `{x["id"]}` | {x["use"]} |' for x in g['tiles']]
    t += ['', '没有这批模型也能做：地标用上面的 Sketchfab 模型，周围楼群用带窗格贴图的程序化排布，但近看的真实感会差一截。']
    (HERE / 'MANUAL.md').write_text('\n'.join(t) + '\n', 'utf-8')
    c = ['# 素材署名', '', '由 `fetch.py --docs` 从 `manifest.json` 生成。CC BY 4.0 的模型必须署名，片尾或发布说明里要带上这份名单；改动过的（换材质、缩放、删件）也要写明“有修改”。', '', '## CC BY 4.0（Sketchfab）', '']
    c += [f'- [{a["name"]}](https://sketchfab.com/3d-models/{a["uid"]})，作者 {a["author"]}' for a in MAN['models'] if a['src'] in ('sketchfab', 'objaverse')]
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
    jobs = [(k, a) for k in ('models', 'materials', 'hdris') for a in MAN[k] if not pick or a['id'] in pick]
    t0, total, bad, miss = time.time(), 0, [], []
    with cf.ThreadPoolExecutor(8) as ex:
        fs = {ex.submit(globals()[a['src']], a, k, o.hero if a.get('hero') else o.res): a for k, a in jobs}
        for f in cf.as_completed(fs):
            a = fs[f]
            try:
                n = f.result(); total += n
                print(f'  ✔ {a["id"]}' + (f'  {n / 1e6:.1f} MB' if n else '  已在'), flush=True)
            except LookupError as e:
                miss.append(a); print(f'  … {a["id"]}  {e}', flush=True)
            except Exception as e:
                bad.append(a); print(f'  ✘ {a["id"]}  {type(e).__name__}: {e}', flush=True)
    LOCK.write_text(json.dumps(dict(sorted(lock.items())), ensure_ascii=False, indent=1) + '\n', 'utf-8')
    print(f'下载 {total / 1e6:.0f} MB，用时 {time.time() - t0:.0f} 秒；失败 {len(bad)} 个；待手动下载 {len(miss)} 个（见 MANUAL.md）')
    return 1 if bad else 0


if __name__ == '__main__':
    sys.exit(main())
