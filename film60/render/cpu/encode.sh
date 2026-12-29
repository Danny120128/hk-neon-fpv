#!/usr/bin/env bash
# 帧 + 声音 → MP4。画面按 720p 渲，放大到 1080p 再轻微锐化，全屏看更清楚。
#   bash film60/render/cpu/encode.sh 帧目录 声音.wav 输出.mp4 [起始帧] [帧数]
set -euo pipefail
D=$1; A=$2; O=$3; S=${4:-1}; N=${5:-1440}; at=$(awk "BEGIN { print ($S - 1) / 24 }"); len=$(awk "BEGIN { print $N / 24 }")
ffmpeg -hide_banner -loglevel error -y -framerate 24 -start_number "$S" -i "$D/%04d.png" -ss "$at" -t "$len" -i "$A" -map 0:v -map 1:a -frames:v "$N" -t "$len" \
  -vf "format=gbrp16le,scale=1920:1080:flags=lanczos+accurate_rnd,cas=0.35,zscale=matrixin=gbr:rangein=full:matrix=709:transfer=709:primaries=709:transferin=709:primariesin=709:range=limited:dither=error_diffusion,format=yuv420p" \
  -c:v libx264 -preset slow -crf 18 -g 48 -x264-params "aq-mode=3:aq-strength=0.9:deblock=-1,-1" -maxrate 40M -bufsize 60M -colorspace bt709 -color_primaries bt709 -color_trc bt709 -color_range tv \
  -c:a aac -b:a 320k -ar 48000 -movflags +faststart "$O"
ffprobe -v error -show_entries format=duration,size,bit_rate:stream=codec_name,width,height,nb_frames,color_space,color_range -of compact=p=0:nk=0 "$O"
