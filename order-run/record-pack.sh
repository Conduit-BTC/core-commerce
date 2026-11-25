#!/bin/bash
# Usage: record-pack.sh <run folder> <destination folder>
# After a RECORD=1 order run: joins each step's video, in run order and with a caption naming the step,
# into one order-run.mp4, and copies the per-step videos, traces, screenshots and the run summary.
# Open a trace at https://trace.playwright.dev (or `bunx playwright show-trace <zip>`); it holds only
# throwaway test keys and local-relay data.
R=$1; D=$2
[ -f "$R/order.txt" ] || { echo "no order.txt in $R"; exit 1; }
mkdir -p "$D/steps" "$D/traces" "$D/screenshots"
FONT=/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf
caption(){ case $1 in
  signin) echo "signs in";; m-shipping) echo "sets shipping";; m-product-fill) echo "fills in a product";;
  m-product-publish) echo "publishes the product";; b-add2) echo "adds the product to the cart";;
  b-send-order) echo "sends the order";; m-click) echo "clicks: $2";; m-inv2) echo "sends an invoice";;
  m-ship) echo "ships the order";; b-message) echo "messages the seller";; m-message) echo "replies";;
  m-look) echo "checks the order";; *) echo "$1";; esac; }
LIST=$D/.concat.txt; : > "$LIST"
while IFS='|' read -r label app step click; do
  src=$(ls "$R/out/video/$label"/*.webm 2>/dev/null | head -1); [ -n "$src" ] || continue
  who=$([ "$app" = merchant ] && echo "Seller" || echo "Shopper")
  text="$label  $who $(caption "$step" "$click")"
  text=${text//:/\\:}; text=${text//\'/}
  out="$D/steps/$label-$app.mp4"
  ffmpeg -nostdin -loglevel error -y -i "$src" -vf "drawtext=fontfile=$FONT:text='$text':x=20:y=h-50:fontsize=28:fontcolor=white:box=1:boxcolor=black@0.6:boxborderw=10" -c:v libx264 -pix_fmt yuv420p -r 25 "$out" && echo "file '$out'" >> "$LIST"
done < "$R/order.txt"
ffmpeg -nostdin -loglevel error -y -f concat -safe 0 -i "$LIST" -c copy "$D/order-run.mp4" && rm "$LIST"
cp "$R"/out/trace/*.zip "$D/traces/" 2>/dev/null
cp "$R"/out/*.png "$D/screenshots/" 2>/dev/null
[ -f "$R/summary.txt" ] && cp "$R/summary.txt" "$D/"
ls -la "$D" | tail -n +2
