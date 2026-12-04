#!/bin/zsh
# Builds docs/media/safari-demo.gif from frames saved by: node docs/demo/demo.mjs --frames <dir>
set -e

F=${1:?usage: make-safari-gif.sh <frames dir> <out.gif>}; OUT=${2:?out.gif}; B=$(mktemp -d)
W=1100; H=1290; WX=60; WY=40; WW=980; TB=52; CH=1100
cat > $B/base.svg <<SVG
<svg xmlns="http://www.w3.org/2000/svg" width="$W" height="$H">
  <defs>
    <linearGradient id="bg" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#1e1b4b"/><stop offset="1" stop-color="#3b0764"/></linearGradient>
    <radialGradient id="g1" cx="0.1" cy="0" r="0.7"><stop offset="0" stop-color="#e0e7ff"/><stop offset="1" stop-color="#f8fafc" stop-opacity="0"/></radialGradient>
    <filter id="sh" x="-10%" y="-10%" width="120%" height="120%"><feDropShadow dx="0" dy="18" stdDeviation="22" flood-color="#000" flood-opacity=".45"/></filter>
    <clipPath id="win"><rect x="$WX" y="$WY" width="$WW" height="$((TB+CH))" rx="14"/></clipPath>
  </defs>
  <rect width="$W" height="$H" fill="url(#bg)"/>
  <g filter="url(#sh)"><rect x="$WX" y="$WY" width="$WW" height="$((TB+CH))" rx="14" fill="#f8fafc"/></g>
  <g clip-path="url(#win)">
    <rect x="$WX" y="$((WY+TB))" width="$WW" height="$CH" fill="#f8fafc"/>
        <rect x="$WX" y="$WY" width="$WW" height="$TB" fill="#ececef"/>
    <rect x="$WX" y="$((WY+TB-1))" width="$WW" height="1" fill="#d4d4d8"/>
  </g>
  <circle cx="$((WX+24))" cy="$((WY+26))" r="7" fill="#ff5f57"/><circle cx="$((WX+46))" cy="$((WY+26))" r="7" fill="#febc2e"/><circle cx="$((WX+68))" cy="$((WY+26))" r="7" fill="#28c840"/>
  <rect x="$((WX+WW/2-170))" y="$((WY+12))" width="340" height="28" rx="8" fill="#fff" stroke="#dcdce0"/>
  <text x="$((WX+WW/2))" y="$((WY+31))" font-family="Helvetica Neue" font-size="14" fill="#52525b" text-anchor="middle">localhost:4173</text>
  <rect x="$((WX+WW-120))" y="$((WY+14))" width="96" height="24" rx="12" fill="#ede9fe"/>
  <text x="$((WX+WW-72))" y="$((WY+31))" font-family="Helvetica Neue" font-size="12.5" font-weight="bold" fill="#6d28d9" text-anchor="middle">agent tab</text>
</svg>
SVG
rsvg-convert $B/base.svg -o $B/base.png
caps=(
  "00|safari_new_tab|opened in a background tab — nothing changed on screen"
  "02|safari_fill|4 fields filled in one call"
  "03|safari_select|picked the Team plan"
  "04|safari_select|accepted the terms"
  "05|safari_click|submitted — the click reports what changed"
)
i=0; rm -f $B/f_*.png(N)
for c in $caps; do
  n=${c%%|*}; rest=${c#*|}; tool=${rest%%|*}; desc=${rest#*|}
  h=$(sips -g pixelHeight $F/$n.png | tail -1 | awk '{print $2}')
  x=$((WX+(WW-$(sips -g pixelWidth $F/$n.png | tail -1 | awk "{print \$2}"))/2)); y=$((WY+TB+(CH-h)/2))
  cat > $B/cap.svg <<SVG
<svg xmlns="http://www.w3.org/2000/svg" width="$W" height="90">
  <rect x="$((W/2-330))" y="14" width="660" height="52" rx="26" fill="#0b0b12" fill-opacity=".72" stroke="#a78bfa" stroke-opacity=".5"/>
  <text x="$((W/2))" y="47" font-size="19" text-anchor="middle"><tspan font-family="Menlo" font-weight="bold" fill="#c4b5fd">$tool</tspan><tspan dx="14" font-family="Helvetica Neue" fill="#e4e4e7">$desc</tspan></text>
</svg>
SVG
  rsvg-convert $B/cap.svg -o $B/cap.png
  magick $B/base.png $F/$n.png -geometry +$x+$y -composite $B/cap.png -geometry +0+$((H-92)) -composite $B/f_$i.png
  i=$((i+1))
done
# concat with per-frame durations
: > $B/list.txt
for j in 0 1 2 3; do echo "file '$B/f_$j.png'\nduration 1.6" >> $B/list.txt; done
echo "file '$B/f_4.png'\nduration 3\nfile '$B/f_4.png'" >> $B/list.txt
ffmpeg -y -loglevel error -f concat -safe 0 -i $B/list.txt -vf "scale=880:-1:flags=lanczos,split[a][b];[a]palettegen=max_colors=192[p];[b][p]paletteuse=dither=sierra2_4a" -loop 0 $OUT
ls -la $OUT
