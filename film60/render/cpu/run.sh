#!/usr/bin/env bash
# 没有显卡时出一条成片（按 720p 渲，合成时放大到 1080p）：每帧只打 1 到 3 条光线，靠跨帧累积和降噪补回来。
#   bash film60/render/cpu/run.sh            4 核 16 GB 的机器约 5 到 6 小时；断了重跑同一条命令会接着做
# 要先有 film60/out/film60.blend（从 Release 下载，或按 README 重新搭）和 pip 版 bpy（film60/env/install.sh bpy）。空闲硬盘留 25 GB。
set -euo pipefail
HERE=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd); FILM=$(cd "$HERE/../.." && pwd); export FILM60_HOME=${FILM60_HOME:-/opt/film60} FILM60_CPU=${FILM60_CPU:-$FILM/out/cpu} PYTHONDONTWRITEBYTECODE=1
W=$FILM60_CPU; BPY=$FILM60_HOME/venv/bin/python; LIB=$FILM60_HOME/cpu; PY=$LIB/bin/python; mkdir -p "$W"
[ -f "$FILM/out/film60.blend" ] || { echo "缺 $FILM/out/film60.blend"; exit 1; }
[ -x "$BPY" ] || { echo "先装 bpy：bash $FILM/env/install.sh bpy"; exit 1; }
if [ ! -x "$PY" ]; then "$BPY" -m venv "$LIB" 2>/dev/null || uv venv -q --python "$BPY" "$LIB"; fi
"$PY" -c 'import cv2, numpy, OpenEXR, zstandard' 2>/dev/null || uv pip install -q --python "$PY" numpy opencv-python-headless OpenEXR zstandard || "$PY" -m pip install -q numpy opencv-python-headless OpenEXR zstandard
export FILM60_LIBS=$("$PY" -c 'import site; print(site.getsitepackages()[0])')
for n in accumulate layers tubes; do [ "$W/$n.so" -nt "$HERE/$n.cpp" ] || g++ -O3 -march=native -fopenmp -shared -fPIC "$HERE/$n.cpp" -o "$W/$n.so"; done
[ -f "$W/comp.blend" ] || "$BPY" "$HERE/export.py" "$W" | tail -1

# 工程打开要 5 GB 内存，最多同时开两个。每个进程中途没了会自动接着跑
export GLIBC_TUNABLES=glibc.malloc.hugetlb=1
keep() { local log=$1 n=0; shift; until "$@" >>"$W/$log" 2>&1; do n=$((n + 1)); [ $n -lt 20 ] || { echo "$log 反复出错，看 $W/$log" >&2; kill $$; return 1; }; sleep 5; done; }
slot1() { keep 1.log "$BPY" "$HERE/raw.py" 748:1080 "$W" --clean && keep 1.log "$BPY" "$HERE/raw.py" 1:720 "$W"; }
slot2() { keep 2.log "$BPY" "$HERE/raw.py" 1153:1440,721:764,765:1063:3,1064:1152,720:1:-1 "$W"; }  # 倒着渲过来，和上面那个在中间碰头
trap 'kill $(jobs -p) 2>/dev/null; pkill -f "$HERE/raw.py" || true' EXIT
show() { while kill -0 "$1" 2>/dev/null; do printf '\r%s  渲好 %4d/1241  去噪 %4d/1440  调色 %4d/1440 ' "$(date +%T)" "$(count raw '*.fz')" "$(count lin '*.lz')" "$(count png '[0-9]*.png')"; sleep 20; done; }
count() { find "$W/$1" -name "$2" 2>/dev/null | wc -l; }
mkdir -p "$W/exr" "$W/exr_clean"; rm -f "$W"/exr*/.[0-9]*.exr; slot1 & a=$!; slot2 & b=$!  # 先清掉上次中断留下的半张
keep pack.log "$PY" "$HERE/pack.py" "$W/exr" "$W/raw" 1241 & c=$!; keep pack.log "$PY" "$HERE/pack.py" "$W/exr_clean" "$W/clean" 333 & d=$!
show $c; wait $a; wait $b; wait $c; wait $d
# 后期等场景渲完再开始：两份场景占着 11 GB，再加降噪和调色，16 GB 的机器会爆内存
keep den.log "$PY" "$HERE/den.py" & c=$!; keep fin.log "$BPY" "$HERE/fin.py" & d=$!; show $d; wait $c; wait $d; echo
[ -f "$W/sound.wav" ] || "$PY" "$HERE/../sound.py" "$W/sound.wav"
bash "$HERE/encode.sh" "$W/png" "$W/sound.wav" "$W/film60.mp4"
