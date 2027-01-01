#!/usr/bin/env bash
# Export both browser clips from the Blender frames in a render directory.
set -euo pipefail

if (( $# < 1 || $# > 2 )); then
  echo 'Usage: bash scripts/cluedo/encode.sh <render-directory> [output-directory]' >&2
  exit 2
fi
frames=$1
out=${2:-$frames}
mkdir -p "$out"

check_sequence() {
  local prefix=$1 count=$2 i image
  for (( i=1; i<=count; i++ )); do
    printf -v image '%s/%s-%03d.png' "$frames" "$prefix" "$i"
    if [[ ! -s "$image" ]]; then
      echo "Missing frame $image" >&2
      exit 1
    fi
  done
}
check_sequence film/gate 96
check_sequence tilt/tilt 48
check_sequence hall/hall 96

# The night exterior uses optical diffusion only around highlights. Fade the
# glow away before reaching the playable board so both endings match.
glow="max(val-130,0)*1.68"
grade="[0:v]trim=end_frame=96,setpts=PTS-STARTPTS[gate];
  [1:v]trim=end_frame=48,setpts=PTS-STARTPTS[tilt];
  [2:v]trim=end_frame=96,setpts=PTS-STARTPTS[hall];
  [gate][tilt][hall]concat=n=3:v=1:a=0,format=gbrp,split[clean][high];
  [high]lutrgb=r='$glow':g='$glow':b='$glow',gblur=sigma=14,fade=out:175:45[soft];
  [clean][soft]blend=all_mode=screen:all_opacity=0.31,
  scale=out_color_matrix=bt709,format=yuv420p,hqdn3d=1.3:1:2:1.6[v]"
video=(-an -c:v libx264 -threads 4 -preset slow -g 48 -pix_fmt yuv420p
  -profile:v high -level:v 3.1 -colorspace bt709 -color_primaries bt709
  -color_trc iec61966-2-1 -movflags +faststart)

ffmpeg -hide_banner -loglevel error -y -filter_complex_threads 2 \
  -framerate 24 -start_number 1 -i "$frames/film/gate-%03d.png" \
  -framerate 24 -start_number 1 -i "$frames/tilt/tilt-%03d.png" \
  -framerate 24 -start_number 1 -i "$frames/hall/hall-%03d.png" \
  -filter_complex "$grade" -map '[v]' -crf 27.5 "${video[@]}" "$out/arrival.mp4"

ffmpeg -hide_banner -loglevel error -y \
  -framerate 24 -start_number 79 -i "$frames/hall/hall-%03d.png" \
  -frames:v 18 -vf 'scale=960:540:out_color_matrix=bt709,format=yuv420p,hqdn3d=1.3:1:2:1.6' \
  -crf 26 "${video[@]}" "$out/board-reveal.mp4"

check_clip() {
  local file=$1 width=$2 height=$3 count=$4 metadata field
  metadata=$(ffprobe -v error -count_frames \
    -show_entries 'stream=codec_name,width,height,avg_frame_rate,pix_fmt,nb_read_frames:format=duration,size,nb_streams' \
    -of default=nw=1 "$file")
  echo "$file"
  echo "$metadata"
  for field in codec_name=h264 pix_fmt=yuv420p avg_frame_rate=24/1 nb_streams=1 \
               "width=$width" "height=$height" "nb_read_frames=$count"; do
    if ! grep -Fqx "$field" <<< "$metadata"; then
      echo "Expected $field" >&2
      exit 1
    fi
  done
}
check_clip "$out/arrival.mp4" 1280 720 240
check_clip "$out/board-reveal.mp4" 960 540 18
