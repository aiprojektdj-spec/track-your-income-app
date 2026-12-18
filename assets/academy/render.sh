#!/bin/sh
# Rendert die drei Produktbilder (Chrome headless). Aufruf aus dem Repo-Root.
CH="/c/Program Files/Google/Chrome/Application/chrome.exe"
D="$(pwd -W 2>/dev/null || pwd)/assets/academy"
for s in beginner professional scaling; do
  "$CH" --headless=new --disable-gpu --hide-scrollbars --window-size=1920,1080 \
    --screenshot="$D/academy-$s.png" "file:///$D/produktbilder.html?s=$s"
done
