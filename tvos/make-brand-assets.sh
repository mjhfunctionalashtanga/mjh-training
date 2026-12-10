#!/bin/bash
# The Apple TV app's icon and top-shelf images, made from the iPhone app's 1024 px elephant
# (frontend/ios/App/App/Assets.xcassets/AppIcon.appiconset/AppIcon-512@2x.png) with sips only:
# no new art. The elephant sits on the logo's brown #a77f66, padded to each size Apple asks for.
# The outputs are committed; run this again only if the iPhone icon changes.
#
#   tvos/make-brand-assets.sh
set -euo pipefail
here=$(cd "$(dirname "$0")" && pwd)
src="$here/../frontend/ios/App/App/Assets.xcassets/AppIcon.appiconset/AppIcon-512@2x.png"
xc="$here/MJHTV/Assets.xcassets"
brand="$xc/App Icon & Top Shelf Image.brandassets"
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
BROWN=A77F66

# img <height> <width> <out.png>: the elephant at the full height, padded to the width in brown.
# Through JPEG and back so the PNG carries no alpha channel (opaque, as Apple requires).
img() {
  sips -s format png -z "$1" "$1" "$src" --out "$tmp/sq.png" >/dev/null
  sips --padToHeightWidth "$1" "$2" --padColor "$BROWN" "$tmp/sq.png" --out "$tmp/pad.png" >/dev/null 2>&1
  sips -s format jpeg -s formatOptions 100 "$tmp/pad.png" --out "$tmp/flat.jpg" >/dev/null
  sips -s format png "$tmp/flat.jpg" --out "$3" >/dev/null
}
# solid <height> <width> <out.png>: a plain brown layer (the icon's back layer).
solid() {
  sips -s format png -z 8 8 "$src" --out "$tmp/s.png" >/dev/null
  sips -c 1 1 --cropOffset 0 0 "$tmp/s.png" --out "$tmp/s1.png" >/dev/null   # a corner: the brown
  sips -z "$1" "$2" "$tmp/s1.png" --out "$tmp/s2.png" >/dev/null
  sips -s format jpeg -s formatOptions 100 "$tmp/s2.png" --out "$tmp/flat.jpg" >/dev/null
  sips -s format png "$tmp/flat.jpg" --out "$3" >/dev/null
}

json() { printf '%s\n' "$2" > "$1/Contents.json"; }
INFO='"info" : { "author" : "xcode", "version" : 1 }'

rm -rf "$brand" "$xc/Logo.imageset"
mkdir -p "$brand"

# Layered app icon: Front (the elephant) over Back (the brown), 400x240 @1x and 800x480 @2x;
# the App Store's 1280x768 @1x.
stack() { # <name> <idiom sizes...>
  local name="$1" dir="$brand/$1.imagestack"; shift
  mkdir -p "$dir"
  json "$dir" "{ \"layers\" : [ { \"filename\" : \"Front.imagestacklayer\" }, { \"filename\" : \"Back.imagestacklayer\" } ], $INFO }"
  for layer in Front Back; do
    local L="$dir/$layer.imagestacklayer" C="$dir/$layer.imagestacklayer/Content.imageset"
    mkdir -p "$C"
    json "$L" "{ $INFO }"
    local images=""
    for spec in "$@"; do
      local scale hw h w f
      scale=${spec%%:*}; hw=${spec#*:}; h=${hw%x*}; w=${hw#*x}; f="$layer-$scale.png"
      if [ "$layer" = Front ]; then img "$h" "$w" "$C/$f"; else solid "$h" "$w" "$C/$f"; fi
      images="$images${images:+, }{ \"filename\" : \"$f\", \"idiom\" : \"tv\", \"scale\" : \"$scale\" }"
    done
    json "$C" "{ \"images\" : [ $images ], $INFO }"
  done
}
stack "App Icon" 1x:240x400 2x:480x800
stack "App Icon - App Store" 1x:768x1280

shelf() { # <name> <h1x> <w1x>
  local dir="$brand/$1.imageset"
  mkdir -p "$dir"
  img "$2" "$3" "$dir/shelf-1x.png"
  img "$(($2 * 2))" "$(($3 * 2))" "$dir/shelf-2x.png"
  json "$dir" "{ \"images\" : [ { \"filename\" : \"shelf-1x.png\", \"idiom\" : \"tv\", \"scale\" : \"1x\" }, { \"filename\" : \"shelf-2x.png\", \"idiom\" : \"tv\", \"scale\" : \"2x\" } ], $INFO }"
}
shelf "Top Shelf Image" 720 1920
shelf "Top Shelf Image Wide" 720 2320

json "$brand" "{ \"assets\" : [
  { \"filename\" : \"App Icon - App Store.imagestack\", \"idiom\" : \"tv\", \"role\" : \"primary-app-icon\", \"size\" : \"1280x768\" },
  { \"filename\" : \"App Icon.imagestack\", \"idiom\" : \"tv\", \"role\" : \"primary-app-icon\", \"size\" : \"400x240\" },
  { \"filename\" : \"Top Shelf Image Wide.imageset\", \"idiom\" : \"tv\", \"role\" : \"top-shelf-image-wide\", \"size\" : \"2320x720\" },
  { \"filename\" : \"Top Shelf Image.imageset\", \"idiom\" : \"tv\", \"role\" : \"top-shelf-image\", \"size\" : \"1920x720\" }
], $INFO }"

# The elephant for the home screen's header.
mkdir -p "$xc/Logo.imageset"
sips -s format png -z 256 256 "$src" --out "$xc/Logo.imageset/logo.png" >/dev/null
json "$xc/Logo.imageset" "{ \"images\" : [ { \"filename\" : \"logo.png\", \"idiom\" : \"universal\" } ], $INFO }"

mkdir -p "$xc/AccentColor.colorset"
json "$xc/AccentColor.colorset" "{ \"colors\" : [ { \"color\" : { \"color-space\" : \"srgb\", \"components\" : { \"red\" : \"0.894\", \"green\" : \"0.482\", \"blue\" : \"0.008\", \"alpha\" : \"1.000\" } }, \"idiom\" : \"universal\" } ], $INFO }"
json "$xc" "{ $INFO }"
echo "brand assets written to $xc"
