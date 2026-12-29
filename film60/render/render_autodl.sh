#!/usr/bin/env bash
# AutoDL 一键出片：装 Blender → 查显卡 → 备工程 → 试渲估时 → 后台渲 4K 全片 → 合成 MP4。
# 断线、关机、出错都不怕：重跑同一条命令就接着渲，渲好的帧不会重来。
#
#   bash film60/render/render_autodl.sh            一条龙，出 4K 全片
#   bash film60/render/render_autodl.sh draft      先出一条 720p 动态小样，看运镜和节奏
#   bash film60/render/render_autodl.sh test       只试渲 5 张 4K 关键帧，给出耗时和磁盘估算
#   bash film60/render/render_autodl.sh status     看进度和剩余时间
#   bash film60/render/render_autodl.sh stop       停下，渲好的帧保留
#   bash film60/render/render_autodl.sh encode     只合成 MP4；带声音：AUDIO=混音.wav bash film60/render/render_autodl.sh encode
#
# 设置写在命令前面，例如 SAMPLES=192 SHUTDOWN=1 bash film60/render/render_autodl.sh
#   RES 分辨率（3840x2160）   SAMPLES 采样上限（128，镜头慢的几段自动加倍）   NOISE 噪声门槛（0.01，越小越干净越慢）
#   JOBS 同时开几个渲染进程（默认按内存定，1 或 2）   BITS 帧的位深（16，实存 10 位；磁盘小可用 8）
#   DEVICE 计算方式（OPTIX；不行再用 CUDA）   OUT 输出目录   BLEND 工程文件
#   SHUTDOWN=1 后台渲完或中途出错都自动关机，省得空转计费
set -euo pipefail
export LC_ALL=C.UTF-8 PYTHONUTF8=1
SELF=$(readlink -f "${BASH_SOURCE[0]}"); HERE=$(dirname "$SELF"); F60=$(dirname "$HERE"); source "$F60/env/VERSION"
CMD=${1:-all}; KIND=${2:-final}
if [ -d /root/autodl-tmp ]; then : "${FILM60_HOME:=/root/autodl-tmp/film60}" "${OUT:=/root/autodl-tmp/film60-out}"; else : "${FILM60_HOME:=/opt/film60}" "${OUT:=$F60/out}"; fi
OUT=$(readlink -m "$OUT")

say() { printf '\n== %s\n' "$*"; }
die() { printf '\n✘ %s\n' "$*" >&2; exit 1; }
note() { echo "$(date '+%m-%d %H:%M:%S') $*"; }
alive() { local p; p=$(cat "$OUT/$1/run.pid" 2>/dev/null) && [[ "$(tr '\0' ' ' 2>/dev/null <"/proc/$p/cmdline")" == *"render_autodl.sh _run $1 "* ]]; }

KEYS='RES SAMPLES NOISE BITS DEVICE FRAMES JOBS AUDIO SHUTDOWN BLEND'
case $CMD in
  all | test | draft)
    [ "$CMD" != draft ] || KIND=draft
    for k in final draft; do if alive $k; then echo "后台已经在渲，等它完，或先用 stop 停下。"; CMD=status KIND=$k; unset $KEYS; fi; done ;;
  status | stop)  # 没写明就看正在渲的那个；都没在渲就看最近一次
    if [ -z "${2:-}" ] && ! alive final && { alive draft || [ "$OUT/draft/run.env" -nt "$OUT/final/run.env" ]; }; then KIND=draft; fi ;;
  encode | _run) ;;
  *) sed -n '2,16p' "$SELF"; exit 2 ;;
esac
D=$OUT/$KIND
if [[ $CMD =~ ^(status|encode)$ ]] && [ -f "$D/run.env" ]; then  # 沿用渲染时的设置；这次命令前面写了的优先
  while IFS='=' read -r k v; do [ -n "${!k+x}" ] || printf -v "$k" %s "$v"; done <"$D/run.env"
fi
if [ "$KIND" = draft ]; then : "${RES:=1280x720}" "${SAMPLES:=24}" "${NOISE:=0.03}" "${BITS:=8}"; fi
: "${RES:=3840x2160}" "${SAMPLES:=128}" "${NOISE:=0.01}" "${BITS:=16}" "${DEVICE:=OPTIX}" "${FRAMES:=1:1440}" "${SHUTDOWN:=0}" "${AUDIO:=}" "${JOBS:=}" "${BLEND:=$F60/out/film60.blend}"
BLEND=$(readlink -m "$BLEND"); [ -z "$AUDIO" ] || AUDIO=$(readlink -m "$AUDIO")
export $KEYS FILM60_HOME OUT
ROOT=$FILM60_HOME/${TARBALL%.tar.xz}; PY=$ROOT/${BLENDER%.*}/python/bin/python$PYTHON; LIBS=$FILM60_HOME/optix
RELEASE=https://github.com/Danny120128/hk-neon-fpv/releases/download/film60-v1/film60.blend

blender() { LD_LIBRARY_PATH="$LIBS${LD_LIBRARY_PATH:+:$LD_LIBRARY_PATH}" "$ROOT/blender" -b --factory-startup --python-exit-code 1 --python "$@"; }
frames() { blender "$HERE/frames.py" -- --blend "$BLEND" --out "$D" --res "$RES" --samples "$SAMPLES" --noise "$NOISE" --bits "$BITS" --device "$DEVICE" --log "$D/frames.log" "$@"; }
progress() { local w=$1; shift; "$PY" "$HERE/progress.py" "$w" "$D" --res "$RES" --bits "$BITS" --frames "$FRAMES" "$@"; }
driver() { nvidia-smi --query-gpu=driver_version --format=csv,noheader 2>/dev/null | sed -n 1p || true; }

# 有的容器只挂了 CUDA 的库，没挂 OptiX 的。从同一版本的驱动包里取出来放进自己的目录；不装驱动，不动系统里的库
optix_libs() {
  local v t u f have; v=$(driver); have=$(ldconfig -p)
  if grep -q 'libnvoptix\.so\.1' <<<"$have" || [ -e "$LIBS/libnvoptix.so.$v" ]; then return 0; fi
  say "容器里没有 OptiX 的库，从 NVIDIA 官网取 $v 版驱动包里的那几个（约 400 MB，只解压不安装）"
  t=$FILM60_HOME/dl/nvidia-$v; rm -rf "$t"; mkdir -p "$FILM60_HOME/dl"
  for u in cn.download.nvidia.com/tesla cn.download.nvidia.com/XFree86/Linux-x86_64 us.download.nvidia.com/tesla us.download.nvidia.com/XFree86/Linux-x86_64; do
    curl -fL --connect-timeout 10 --retry 2 -sS -o "$t.run" "https://$u/$v/NVIDIA-Linux-x86_64-$v.run" && break || rm -f "$t.run"
  done
  [ -f "$t.run" ] || { echo "没下到这一版的驱动包"; return 0; }
  sh "$t.run" --extract-only --target "$t" >/dev/null || { echo "驱动包解压失败"; return 0; }
  rm -rf "$LIBS"; mkdir -p "$LIBS" /usr/share/nvidia
  for f in libnvoptix libnvidia-rtcore libnvidia-gpucomp libnvidia-ptxjitcompiler; do
    if [ -e "$t/$f.so.$v" ] && ! grep -q "$f\.so" <<<"$have"; then cp "$t/$f.so.$v" "$LIBS/"; fi
  done
  ln -sf "libnvoptix.so.$v" "$LIBS/libnvoptix.so.1"
  [ -e /usr/share/nvidia/nvoptix.bin ] || cp "$t/nvoptix.bin" /usr/share/nvidia/
  rm -rf "$t" "$t.run"
}

setup() {
  say "一、装 Blender $BLENDER"
  if [ ! -x "$ROOT/blender" ] || [ ! -f "$FILM60_HOME/check/check.json" ]; then bash "$F60/env/install.sh" blender; else echo "已装在 $ROOT"; fi
  command -v ffmpeg >/dev/null || { echo "装 ffmpeg"; apt-get update -qq && DEBIAN_FRONTEND=noninteractive apt-get install -y -qq --no-install-recommends ffmpeg; }
  say "二、查显卡"
  if [ "$DEVICE" = CPU ]; then echo "按要求用 CPU，跳过"; return 0; fi
  local v ok; v=$(driver); [ -n "$v" ] || die "看不到 NVIDIA 显卡：nvidia-smi 没有输出。确认实例是带卡开机，不是“无卡模式”。"
  nvidia-smi --query-gpu=name,driver_version,memory.total --format=csv,noheader
  ok=$FILM60_HOME/check/gpu-$v-$DEVICE
  if [ ! -f "$ok" ]; then
    if [ "$DEVICE" = OPTIX ]; then optix_libs; fi
    blender "$F60/env/check_env.py" -- --gpu "$DEVICE" --out "$FILM60_HOME/check" 2>&1 | grep -vE '^EGL Error|WARNING Unable to initialize a Vulkan|render +\| Saved' || die "显卡自检没过，原因看上面打 ✘ 的行。驱动低于 575 的要换一台新驱动的机器（容器里升级不了）；只有 OptiX 不可用时，可以加 DEVICE=CUDA 重跑，画面一样，慢一些。"
    touch "$ok"
  fi
}

project() {
  say "三、备工程"
  local sum=; [ ! -f "$HERE/film60.sha256" ] || sum=$(cut -c1-64 "$HERE/film60.sha256")
  if [ ! -f "$BLEND" ] && [ -n "$sum" ]; then  # 仓库 Release 里有打包好的就直接用
    mkdir -p "$(dirname "$BLEND")"
    if ( [ ! -f /etc/network_turbo ] || source /etc/network_turbo >/dev/null 2>&1; curl -fL --connect-timeout 10 --retry 3 -sS -o "$BLEND.part" "$RELEASE" ) 2>/dev/null && echo "$sum  $BLEND.part" | sha256sum -c --status; then mv "$BLEND.part" "$BLEND"; else rm -f "$BLEND.part"; fi
  fi
  if [ -f "$BLEND" ]; then
    echo "用现成的 $BLEND（$(du -h "$BLEND" | cut -f1)）"
    [ -z "$sum" ] || echo "$sum  $BLEND" | sha256sum -c --status || echo "注意：和仓库记录的校验值不同。自己重新搭过就没问题；如果是传上来的，可能没传完整。"
  else
    echo "没有现成的 film60.blend，用仓库里的脚本重新搭：先下载素材，再组装"
    [ ! -d /root/autodl-tmp ] || export HF_ENDPOINT=${HF_ENDPOINT:-https://hf-mirror.com}
    "$PY" "$F60/assets/fetch.py" || { echo "有素材没下全，再试一次"; "$PY" "$F60/assets/fetch.py"; } || die "素材没下全。网络恢复后重跑同一条命令，已下好的不会重下。"
    blender "$F60/assets/prep.py"; blender "$F60/scene/build.py" -- --pack --out "$BLEND"
  fi
  progress check --samples "$SAMPLES" --noise "$NOISE" --blend "$BLEND" || exit 4
  mkdir -p "$D"; for k in $KEYS; do printf '%s=%s\n' "$k" "${!k}"; done >"$D/run.env"
}

trial() {
  say "四、试渲 5 张关键帧（$RES，$SAMPLES 采样），这几张就是成片的帧，不会白渲"
  local f p="$FRAMES"; frames --frames 120,196,480,900,1280 | grep --line-buffered -E '^(帧|OPTIX|CUDA|找不到|读入|这一份)' || true
  FRAMES=120,196,480,900,1280; progress missing || die "试渲没有完成，原因看上面。"; FRAMES=$p
  mkdir -p "$D/看图"; for f in 0120 0196 0480 0900 1280; do ffmpeg -v error -y -i "$D/$f.png" -q:v 2 -pix_fmt yuvj444p "$D/看图/$f.jpg"; done
  echo "看图：$D/看图"; progress estimate || die "磁盘不够。在 AutoDL 控制台给数据盘扩容，或加 BITS=8 重跑（每帧小一大半，暗部渐变容易出色带）。"
}

jobs_for_ram() {  # 每个进程要十几 GB 内存；有两份的余量就开两个，一个传场景时另一个在算
  local m c; m=$(awk '/MemTotal/ { print int($2 / 1048576) }' /proc/meminfo); c=$(cat /sys/fs/cgroup/memory.max 2>/dev/null || cat /sys/fs/cgroup/memory/memory.limit_in_bytes 2>/dev/null || true)
  if [[ $c =~ ^[0-9]+$ ]] && [ $((c / 1073741824)) -lt "$m" ]; then m=$((c / 1073741824)); fi
  [ "$m" -ge 40 ] && echo 2 || echo 1
}

launch() {
  [ -n "$JOBS" ] || JOBS=$(jobs_for_ram); export JOBS
  setsid nohup bash "$SELF" _run "$KIND" >>"$D/run.log" 2>&1 </dev/null &
  sleep 1; say "开始后台渲染，$JOBS 个进程。关掉终端也会继续"
  echo "看进度：bash $SELF status"; echo "输出：  $OUT"
}

worker() {  # 渲自己那一份；崩了重开，连着三次一帧都没渲出来就放弃
  local k=$1 bad=0 rc a b
  while :; do
    a=$(wc -l <"$D/frames.log"); rc=0; frames --frames "$FRAMES" --worker "$k/$JOBS" >>"$D/worker$k.log" 2>&1 || rc=$?; b=$(grep -c " $k " <(tail -n "+$((a + 1))" "$D/frames.log") || true)
    case $rc in 0) return 0 ;; 3 | 4 | 5) break ;; esac
    if [ "$b" -gt 0 ]; then bad=0; else bad=$((bad + 1)); fi
    [ $bad -lt 3 ] || break
    note "进程 $k 异常退出（代码 $rc），重开"; sleep 3
  done
  note "进程 $k 放弃了（代码 $rc）："; grep -vE '^$|^[0-9:.]+ +(render|blend|cycles)' "$D/worker$k.log" | tail -4 || true
}

run() {
  trap 'trap - EXIT; exit 143' TERM  # 被 stop 停下的不关机
  trap '[ "$SHUTDOWN" != 1 ] || { note "按 SHUTDOWN=1 关机"; sync; /usr/bin/shutdown; }' EXIT
  local k; echo $$ >"$D/run.pid"; touch "$D/frames.log"; rm -f "$D"/.tmp/*.png; note "开始：$RES，$SAMPLES 采样，$JOBS 个进程"
  for ((k = 0; k < JOBS; k++)); do worker "$k" & done; wait
  if [ "$JOBS" -gt 1 ] && ! progress missing >/dev/null; then note "有进程中途退出，改用一个进程补渲剩下的帧"; JOBS=1; worker 0; fi
  if ! progress missing; then note "没渲齐。原因在 $D/worker*.log，处理后重跑同一条命令"; return 1; fi
  note "帧渲齐了，开始合成"; if bash "$SELF" encode "$KIND"; then note "全部完成"; else note "合成失败，帧都在。处理后运行 encode"; return 1; fi
}

status() {
  local live=0; ! alive "$KIND" || live=1
  echo "$D：$RES，$SAMPLES 采样，$BITS 位"; progress status --live $live || true
  [ $live = 0 ] && echo "后台：没有在跑" || echo "后台：在跑（进程号 $(cat "$D/run.pid")）"
  [ ! -f "$D/run.log" ] || { echo "日志 $D/run.log 的最后几行："; tail -4 "$D/run.log" | sed 's/^/  /'; }
  ls -lh "$OUT"/film60_*.mp4 2>/dev/null | awk '{ print "成片：" $9 "  " $5 }' || true
}

encode() {
  progress missing || die "帧还没渲齐，先渲完再合成。"
  local n first=${FRAMES%%:*} name=film60_$([ "$KIND" != draft ] || echo 小样_)${RES#*x}p au=() map=(-map 0:v)
  n=$("$PY" -c "import sys; sys.path.insert(0, '$HERE'); from progress import spans; f = spans('$FRAMES'); print(len(f) if f == [*range(f[0], f[-1] + 1)] else 0)")
  [ "$n" -gt 0 ] || die "FRAMES=$FRAMES 不是连续的一段，只出帧，不合成。"
  [ "$FRAMES" = 1:1440 ] || name+="_${FRAMES//:/-}"
  if [ -n "$AUDIO" ]; then au=(-i "$AUDIO"); map=(-map 0:v -map 1:a -af apad -c:a aac -b:a 320k -ar 48000); fi
  local in=(ffmpeg -hide_banner -loglevel error -y -framerate 24 -start_number "$first" -i "$D/%04d.png" "${au[@]}" "${map[@]}" -frames:v "$n" -t "$(awk "BEGIN { print $n / 24 }")")
  local tag=(-color_primaries bt709 -color_trc bt709 -colorspace bt709 -color_range tv -movflags +faststart)
  local yuv="scale=in_range=full:out_range=tv:out_color_matrix=bt709:flags=lanczos+accurate_rnd+full_chroma_int+full_chroma_inp"
  if [ "$KIND" != draft ]; then
    say "HEVC 10 位（收藏、投屏、上传平台用这条）"
    "${in[@]}" -vf "$yuv,format=yuv420p10le" -c:v libx265 -preset slow -crf 13 -x265-params "log-level=error:aq-mode=3:keyint=48:colorprim=bt709:transfer=bt709:colormatrix=bt709:range=limited" -tag:v hvc1 "${tag[@]}" "$OUT/${name}_HEVC10.mp4" 2> >(grep -v set_mempolicy >&2)  # 容器里不让 x265 绑内存，它会啰嗦，不影响结果
  fi
  say "H.264 8 位（兼容性最好）"
  "${in[@]}" -vf "$yuv,format=yuv420p" -c:v libx264 -preset slow -crf 14 -g 48 -x264-params "aq-mode=3:aq-strength=0.9:deblock=-1,-1" -maxrate 160M -bufsize 240M "${tag[@]}" "$OUT/${name}_H264.mp4"
  for f in "$OUT/${name}"_*.mp4; do
    echo "$f  $(ffprobe -v error -select_streams v -count_packets -show_entries stream=codec_name,width,height,pix_fmt,r_frame_rate,nb_read_packets:format=duration,bit_rate -of csv=p=0 "$f" | tr '\n' ' ')"
  done
}

stop() {
  alive "$KIND" || die "后台没有在跑"
  local p i; p=$(cat "$D/run.pid"); kill -TERM -- "-$p"; for i in 1 2 3 4 5 6 7 8; do kill -0 -- "-$p" 2>/dev/null || break; sleep 1; done; kill -KILL -- "-$p" 2>/dev/null || true
  echo "停下了，渲好的帧都在 $D"
}

[ -z "$AUDIO" ] || [ -f "$AUDIO" ] || die "找不到 AUDIO=$AUDIO"
{ case $CMD in
  status | stop | encode) $CMD ;;
  _run) run ;;
  test) setup; project; trial; say "满意就跑一条龙：bash $SELF" ;;
  draft) setup; project; launch ;;
  all) setup; project; trial; launch ;;
esac; exit; }  # 整段先读完再执行，渲染途中更新仓库也不会读到新脚本的半截
