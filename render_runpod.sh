#!/usr/bin/env bash
#
# RunPod 一键出片（Ubuntu 22.04 / 24.04 + NVIDIA，RTX 4090 / 5090 均可）
#
#   bash render_runpod.sh              1080p 成片：20–40 次子采样，附自检
#   RES=4k bash render_runpod.sh       4K 成片
#   bash render_runpod.sh --check      只配环境、验证硬件 WebGL、满采样试渲两帧，报告显存峰值（可配 RES=4k）
#   bash render_runpod.sh --preview    用显卡渲 7 张定格到 previews/
#
# 可选变量：SAMPLES=20,40  CONCURRENCY=2  CRF=11  GL=angle-egl|vulkan|angle
# 中途断线：原样再跑一遍，已经落盘的帧会直接沿用。
#
# 显存：4K 一个浏览器的画面缓冲约 1 GB，加上驱动和页面合成按 2 GB 估；默认两路并行，24 GB 与 32 GB 的卡都绰绰有余。
# 空闲显存或内存不够时自动减到一路；中途崩溃也会先减一路、把没渲完的帧排回去接着干。
#
# 说明：WebGL 走的是驱动里的图形库（EGL / Vulkan），不是 CUDA。有些镜像只挂载了 CUDA 部分，
# 第 4 步会检查，缺了就按当前驱动版本补上用户态图形库，不动内核模块，也不碰宿主机挂进来的文件。

set -Eeuo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")"

MODE=final
case "${1:-}" in
  '' | --final) ;;
  --check) MODE=check ;;
  --preview) MODE=preview ;;
  -h | --help) sed -n '2,18p' "$0" | sed 's/^# \{0,1\}//'; exit 0 ;;
  *) echo "未知参数 $1（可用 --check / --preview / --help）" >&2; exit 64 ;;
esac

NODE_MAJOR=22
STEP=0
step() { STEP=$((STEP + 1)); printf '\n\033[1;36m[%d/6] %s\033[0m\n' "$STEP" "$*"; }
info() { printf '  • %s\n' "$*"; }
die() { printf '\n\033[1;31m✘ %s\033[0m\n' "$*" >&2; exit 1; }
# 两个都会读完整个输入。换成 head -n1 / grep -q 会提前关掉管道，上游收到 SIGPIPE，
# 在 pipefail 下整条管道算失败，"有这个库"会被误判成"没有"
first() { sed -n 1p; }
has() { grep -F -- "$1" >/dev/null; }
trap 'printf "\n\033[1;31m✘ 第 %s 行出错：%s\033[0m\n" "$LINENO" "$BASH_COMMAND" >&2' ERR

[ "$(uname -s)-$(uname -m)" = Linux-x86_64 ] || die "只支持 x86_64 Linux"
command -v apt-get >/dev/null || die "需要 Ubuntu / Debian 系镜像（没有找到 apt-get）"
SUDO=''
if [ "$(id -u)" -ne 0 ]; then
  command -v sudo >/dev/null || die "请用 root 运行，或先安装 sudo"
  SUDO=sudo
fi

# ───────────────────────── 1. 显卡 ─────────────────────────
step "检查显卡"
command -v nvidia-smi >/dev/null || die "没有 nvidia-smi：这个 Pod 没挂 GPU，请换带 RTX 4090 / 5090 的机型"
# 先跑一次 nvidia-smi 还有个作用：容器里第一次调用会创建 /dev/nvidia* 设备节点
GPU="$(nvidia-smi --query-gpu=name,memory.total --format=csv,noheader | first)" || die "nvidia-smi 执行失败，驱动没有就绪"
DRIVER="$(nvidia-smi --query-gpu=driver_version --format=csv,noheader | first | tr -d '[:space:]')"
[[ "$DRIVER" =~ ^[0-9]+(\.[0-9]+)+$ ]] || die "读不到驱动版本：$DRIVER"
info "$GPU，驱动 $DRIVER"

# 一个浏览器至少要的显存（MB）、整个 PNG 序列加成片要的磁盘（G）
vneed=800 need=4
case "${RES:-1080p}" in 4k | 4K | uhd | UHD | 2160p | 3840x2160) vneed=2100 need=14 ;; esac
vram() { nvidia-smi --query-gpu="memory.$1" --format=csv,noheader,nounits 2>/dev/null | first | tr -dc '0-9'; }
VFREE="$(vram free)"
[ -n "$VFREE" ] || die "读不到空闲显存"
[ "$VFREE" -ge "$vneed" ] || die "空闲显存只剩 ${VFREE} MB，${RES:-1080p} 至少要 ${vneed} MB。先用 nvidia-smi 看看是谁占着"
free="$(df -BG --output=avail . | tail -n1 | tr -dc '0-9')"
[ "$free" -ge "$need" ] || die "磁盘只剩 ${free}G，${RES:-1080p} 的 PNG 序列大约要 ${need}G，请把 Container Disk 调大"
info "空闲显存 ${VFREE} MB，磁盘 ${free}G，/dev/shm $(df -h --output=size /dev/shm 2>/dev/null | tail -n1 | tr -d ' ' || true)（浏览器已设为不用它，小也没关系）"

# ───────────────────────── 2. 系统依赖 ─────────────────────────
step "系统依赖"
export DEBIAN_FRONTEND=noninteractive
installed() { dpkg-query -W -f='${db:Status-Status}' "$1" 2>/dev/null | has installed; }
WANT=(
  ca-certificates curl xz-utils ffmpeg dbus fontconfig fonts-liberation
  libnss3 libnspr4 libdbus-1-3 libatk1.0-0 libatk-bridge2.0-0 libatspi2.0-0 libcups2 libasound2 libglib2.0-0
  libxkbcommon0 libx11-6 libxcb1 libxext6 libxfixes3 libxcomposite1 libxdamage1 libxrandr2 libexpat1 libudev1
  libpango-1.0-0 libpangocairo-1.0-0 libcairo2 libgbm1 libgtk-3-0
  libglvnd0 libegl1 libgl1 libgles2 libopengl0 libvulkan1
)
# Ubuntu 24.04 把一部分库改名成了 *t64
MISSING=()
for p in "${WANT[@]}"; do installed "$p" || installed "${p}t64" || MISSING+=("$p"); done
if [ "${#MISSING[@]}" -gt 0 ]; then
  info "安装 ${#MISSING[@]} 个包：${MISSING[*]}"
  $SUDO apt-get update -qq
  PICK=()
  for p in "${MISSING[@]}"; do
    if apt-cache show "${p}t64" >/dev/null 2>&1; then PICK+=("${p}t64"); else PICK+=("$p"); fi
  done
  $SUDO apt-get install -y -qq --no-install-recommends "${PICK[@]}" >/dev/null
else
  info "已齐全"
fi
info "$(ffmpeg -version | first | cut -d' ' -f1-3)"
ffmpeg -hide_banner -encoders 2>/dev/null | has libx264 || die "这个 ffmpeg 不带 libx264"
# 完整版 Chrome 会去连系统总线，没有它会刷一屏无害的报错
if [ ! -S /run/dbus/system_bus_socket ]; then
  $SUDO mkdir -p /run/dbus && $SUDO dbus-daemon --system --fork >/dev/null 2>&1 || info "dbus 没有起来，不影响渲染"
fi

# ───────────────────────── 3. Node 与项目依赖 ─────────────────────────
step "Node.js 与项目依赖"
node_ok() { command -v node >/dev/null && [ "$(node -p 'process.versions.node.split(".")[0]')" -ge 20 ]; }
if ! node_ok; then
  BASE="https://nodejs.org/dist/latest-v${NODE_MAJOR}.x"
  TMP="$(mktemp -d)"
  curl -fsSL --retry 4 "$BASE/SHASUMS256.txt" -o "$TMP/sums"
  TAR="$(awk '{print $2}' "$TMP/sums" | grep -E '^node-v[0-9.]+-linux-x64\.tar\.xz$')"
  info "下载 $TAR"
  curl -fsSL --retry 4 "$BASE/$TAR" -o "$TMP/$TAR"
  (cd "$TMP" && grep " $TAR\$" sums | sha256sum -c --quiet -) || die "Node.js 安装包校验失败"
  $SUDO tar -xJf "$TMP/$TAR" -C /usr/local --strip-components=1 --exclude='*.md' --exclude=LICENSE
  rm -rf "$TMP"
  hash -r
  node_ok || die "Node.js 安装后仍不可用"
fi
info "Node $(node -v)，npm $(npm -v)"
if [ ! -f node_modules/.package-lock.json ] || [ package-lock.json -nt node_modules/.package-lock.json ]; then
  npm ci --no-audit --no-fund --loglevel=error
fi
# 硬件 WebGL 需要完整版 Chrome；无头外壳（headless shell）只适合软件渲染
npx remotion browser ensure --chrome-mode=chrome-for-testing

# ───────────────────────── 4. NVIDIA 图形库 ─────────────────────────
step "NVIDIA 图形库（EGL / Vulkan）"
has_lib() { ldconfig -p | has "$1"; }
first_file() { for f in "$@"; do [ -f "$f" ] && { echo "$f"; return 0; }; done; return 1; }

$SUDO ldconfig 2>/dev/null || true
if has_lib 'libEGL_nvidia.so.0' && has_lib 'libGLX_nvidia.so.0'; then
  info "驱动已带图形库"
else
  info "容器只挂载了 CUDA 部分，按驱动 $DRIVER 补用户态图形库"
  LIBDIR="/usr/local/lib/nvidia-gl-$DRIVER"
  TMP="$(mktemp -d)"
  RUN="NVIDIA-Linux-x86_64-$DRIVER.run"
  OK=''
  # 桌面驱动与数据中心驱动放在两个目录
  for path in "XFree86/Linux-x86_64" tesla; do
    if curl -fL --retry 3 --progress-bar "https://us.download.nvidia.com/$path/$DRIVER/$RUN" -o "$TMP/$RUN"; then OK=1; break; fi
  done
  [ -n "$OK" ] || die "NVIDIA 官网没有 $DRIVER 的安装包。请在 Pod 模板里加环境变量 NVIDIA_DRIVER_CAPABILITIES=all 后重建"
  # -x 只解压、不安装：不编译内核模块，也不覆盖宿主机挂载进来的库
  sh "$TMP/$RUN" -x --target "$TMP/x" >/dev/null
  $SUDO mkdir -p "$LIBDIR"
  for lib in libEGL_nvidia libGLX_nvidia libGLESv2_nvidia libGLESv1_CM_nvidia libnvidia-eglcore libnvidia-glcore libnvidia-glsi \
    libnvidia-tls libnvidia-gpucomp libnvidia-glvkspirv libnvidia-rtcore libnvidia-allocator libnvidia-cfg; do
    if [ -f "$TMP/x/$lib.so.$DRIVER" ]; then $SUDO cp "$TMP/x/$lib.so.$DRIVER" "$LIBDIR/"; fi
  done
  for f in 10_nvidia.json nvidia_icd.json; do
    if [ -f "$TMP/x/$f" ]; then $SUDO cp "$TMP/x/$f" "$LIBDIR/"; fi
  done
  $SUDO ldconfig -n "$LIBDIR"
  echo "$LIBDIR" | $SUDO tee /etc/ld.so.conf.d/nvidia-gl.conf >/dev/null
  $SUDO ldconfig
  rm -rf "$TMP"
  has_lib 'libEGL_nvidia.so.0' || die "图形库补装失败"
  info "已放到 $LIBDIR"
fi

# 明确指到 NVIDIA，避免 Mesa 的软件实现抢先
EGL_JSON="$(first_file /usr/share/glvnd/egl_vendor.d/10_nvidia.json /etc/glvnd/egl_vendor.d/10_nvidia.json "/usr/local/lib/nvidia-gl-$DRIVER/10_nvidia.json" || true)"
if [ -z "$EGL_JSON" ]; then
  EGL_JSON=/usr/share/glvnd/egl_vendor.d/10_nvidia.json
  $SUDO mkdir -p "$(dirname "$EGL_JSON")"
  echo '{"file_format_version":"1.0.0","ICD":{"library_path":"libEGL_nvidia.so.0"}}' | $SUDO tee "$EGL_JSON" >/dev/null
fi
VK_JSON="$(first_file /etc/vulkan/icd.d/nvidia_icd.json /usr/share/vulkan/icd.d/nvidia_icd.json "/usr/local/lib/nvidia-gl-$DRIVER/nvidia_icd.json" || true)"
if [ -z "$VK_JSON" ]; then
  VK_JSON=/etc/vulkan/icd.d/nvidia_icd.json
  $SUDO mkdir -p "$(dirname "$VK_JSON")"
  echo '{"file_format_version":"1.0.0","ICD":{"library_path":"libGLX_nvidia.so.0","api_version":"1.3.0"}}' | $SUDO tee "$VK_JSON" >/dev/null
fi
export __EGL_VENDOR_LIBRARY_FILENAMES="$EGL_JSON" __GLX_VENDOR_LIBRARY_NAME=nvidia VK_ICD_FILENAMES="$VK_JSON" VK_DRIVER_FILES="$VK_JSON"
info "EGL  $EGL_JSON"
info "Vulkan  $VK_JSON"

# ───────────────────────── 5. 验证硬件 WebGL ─────────────────────────
step "验证硬件 WebGL"
if ! REQUIRE_GPU=1 npm run -s gpu-probe; then
  echo
  echo "设备节点：$({ ls /dev/nvidia* /dev/dri/* 2>/dev/null || true; } | tr '\n' ' ')"
  echo "图形库：$({ ldconfig -p | grep -oE 'lib(EGL|GLX)_nvidia\.so\.0' || true; } | sort -u | tr '\n' ' ')"
  die "浏览器没有用上显卡。先在 Pod 模板里设 NVIDIA_DRIVER_CAPABILITIES=all 重建；仍不行再试 GL=vulkan bash render_runpod.sh --check"
fi

# ───────────────────────── 6. 渲染 ─────────────────────────
# 渲染期间每秒看一次显存，留下峰值
PEAK="$(mktemp)"
watch_vram() {
  local top=0 now
  while :; do
    now="$(vram used || true)"
    if [ "${now:-0}" -gt "$top" ]; then top="$now"; echo "$top" >"$PEAK"; fi
    sleep 1
  done
}
watch_vram &
WATCH=$!
trap 'kill "$WATCH" 2>/dev/null || true; rm -f "$PEAK"' EXIT
peak() { info "显存峰值 $(cat "$PEAK") MB / 共 $(vram total) MB（含渲染前已被占用的部分）"; }

case "$MODE" in
  check)
    # 第 70 帧：色彩炸开，40 次子采样，画面最重；第 440 帧：茶餐厅，缓冲最多。两个浏览器同时渲，量到的就是全片的显存峰值
    step "满采样试渲两帧 ${RES:-1080p}（第 70、440 帧同时进行）"
    FRAMES=70,440 CHUNK=1 npm run -s render:final
    peak
    echo
    echo "环境就绪。正式出片：${RES:+RES=$RES }bash render_runpod.sh"
    ;;
  preview)
    step "渲染定格"
    npm run -s preview-frames
    peak
    ;;
  final)
    step "满采样出片 ${RES:-1080p}"
    npm run -s render:final
    peak
    echo
    ls -lh out/*.mp4
    ;;
esac
