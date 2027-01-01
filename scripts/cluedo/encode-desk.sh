#!/usr/bin/env bash
# Native-resolution renders for large screens and the short accusation.
set -euo pipefail
frames=$1
out=${2:-$frames}
part=${3:-all}
mkdir -p "$out"
video=(-an -c:v libx264 -threads 4 -preset slow -g 48 -pix_fmt yuv420p -profile:v high
  -colorspace bt709 -color_primaries bt709 -color_trc iec61966-2-1 -movflags +faststart)
probe() {
  local movie=$1 size=$2 count=$3 actual
  actual=$(ffprobe -v error -count_frames -show_entries stream=codec_name,width,height,pix_fmt,avg_frame_rate,nb_read_frames -of csv=p=0 "$movie")
  echo "$movie $actual $(wc -c < "$movie") bytes"
  [[ "$actual" == "h264,$size,yuv420p,24/1,$count" ]]
}
if [[ "$part" == case || "$part" == all ]]; then
  ffmpeg -hide_banner -loglevel error -y -framerate 24 -start_number 1 -i "$frames/file/file-%03d.png" \
    -frames:v 54 -vf 'scale=out_color_matrix=bt709,format=yuv420p' -crf 20 -level:v 3.1 "${video[@]}" "$out/accusation.mp4"
  probe "$out/accusation.mp4" 1280,720 54
fi
if [[ "$part" == hd || "$part" == all ]]; then
  # Preserve edge contrast on the stonework, door panels and tiny room props.
  # Only the luminous pixels bloom. The clean pass remains sharp throughout.
  glow='max(val-162,0)*1.55'
  grade="[0:v]trim=end_frame=96,setpts=PTS-STARTPTS[gate];
    [1:v]trim=end_frame=48,setpts=PTS-STARTPTS[tilt];
    [2:v]trim=end_frame=96,setpts=PTS-STARTPTS[hall];
    [gate][tilt][hall]concat=n=3:v=1:a=0,format=gbrp,split[clean][high];
    [high]lutrgb=r='$glow':g='$glow':b='$glow',gblur=sigma=16,fade=out:175:45[soft];
    [clean][soft]blend=all_mode=screen:all_opacity=0.2,
    scale=1920:1080:flags=lanczos:out_color_matrix=bt709,format=yuv420p,unsharp=5:5:0.24[v]"
  ffmpeg -hide_banner -loglevel error -y -filter_complex_threads 2 \
    -framerate 24 -start_number 1 -i "$frames/hd/film/gate-%03d.png" \
    -framerate 24 -start_number 1 -i "$frames/hd/tilt/tilt-%03d.png" \
    -framerate 24 -start_number 1 -i "$frames/hd/hall/hall-%03d.png" \
    -filter_complex "$grade" -map '[v]' -crf 22 -level:v 4.1 -maxrate 11M -bufsize 14M "${video[@]}" "$out/arrival-hd.mp4"
  probe "$out/arrival-hd.mp4" 1920,1080 240
fi
