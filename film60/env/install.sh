#!/usr/bin/env bash
# 装 Blender，版本由 VERSION 锁定。
#   bash film60/env/install.sh           官方压缩包（AutoDL 用；自带 Python，不挑系统环境）
#   bash film60/env/install.sh bpy       pip 版 bpy（构建机用；要能拿到 Python 3.13）
# 装到 $FILM60_HOME；没设时 AutoDL 用数据盘 /root/autodl-tmp/film60，其余用 /opt/film60。
set -euo pipefail
HERE=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd); source "$HERE/VERSION"
MODE=${1:-blender}
[ -d /root/autodl-tmp ] && DEF=/root/autodl-tmp/film60 || DEF=/opt/film60
DIR=${FILM60_HOME:-$DEF}; mkdir -p "$DIR/dl"

# 无界面也要的几个系统库和工具；缺了才装
LIBS='libX11.so.6:libx11-6 libXext.so.6:libxext6 libXfixes.so.3:libxfixes3 libXi.so.6:libxi6 libXrender.so.1:libxrender1 libxkbcommon.so.0:libxkbcommon0 libSM.so.6:libsm6 libICE.so.6:libice6 libGL.so.1:libgl1 libEGL.so.1:libegl1'
need=(); have=$(ldconfig -p)
for x in $LIBS; do grep -q "${x%%:*}" <<<"$have" || need+=("${x##*:}"); done
for x in curl:curl xz:xz-utils; do command -v "${x%%:*}" >/dev/null || need+=("${x##*:}" ca-certificates); done
[ -f /usr/share/fonts/truetype/wqy/wqy-zenhei.ttc ] || need+=(fonts-wqy-zenhei)  # 巴士路线牌、铺头灯箱的中文字，搭场景时要用
if [ ${#need[@]} -gt 0 ]; then
  echo "补系统库：${need[*]}"; apt-get update -qq && DEBIAN_FRONTEND=noninteractive apt-get install -y -qq --no-install-recommends "${need[@]}"
fi

if [ "$MODE" = bpy ]; then
  V="$DIR/venv"
  if command -v uv >/dev/null; then [ -x "$V/bin/python" ] || uv venv -q --python "$PYTHON" "$V"; uv pip install -q --python "$V/bin/python" "bpy==$BLENDER" pillow
  else [ -x "$V/bin/python" ] || "python$PYTHON" -m venv "$V"; "$V/bin/python" -m pip install -q "bpy==$BLENDER" pillow; fi
  RUN=("$V/bin/python" "$HERE/check_env.py")
else
  B="$DIR/${TARBALL%.tar.xz}"; F="$DIR/dl/$TARBALL"
  ok() { [ -f "$F" ] && echo "$TARBALL_SHA256  $F" | sha256sum -c --status; }
  if [ ! -x "$B/blender" ]; then
    # 国内镜像在前，官网兜底；不管从哪下，都要过官方 sha256
    for U in https://mirrors.aliyun.com/blender/release https://mirrors.tuna.tsinghua.edu.cn/blender/release https://mirror.nju.edu.cn/blender/release https://download.blender.org/release; do
      ok && break
      echo "下载 $U"; curl -fL --connect-timeout 10 --retry 2 --speed-limit 200000 --speed-time 20 -sS -o "$F" "$U/Blender${BLENDER%.*}/$TARBALL" || true
    done
    ok || { echo "下载失败或校验不符：$F"; exit 1; }
    tar -xJf "$F" -C "$DIR"
  fi
  RUN=("$B/blender" -b --factory-startup --python-exit-code 1 --python "$HERE/check_env.py" --)
fi
QUIET='^EGL Error|WARNING (CUEW|Unable to initialize a Vulkan)|render +\| Saved'  # 没有图形接口时的例行提示，不影响渲染
echo "已装到 $DIR，开始自检"
"${RUN[@]}" --out "$DIR/check" "${@:2}" 2>&1 | grep -vE "$QUIET"
