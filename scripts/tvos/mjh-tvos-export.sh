#!/usr/bin/env bash
# MJH Training (fork-only): signs the unsigned Apple TV archive CI built (.github/workflows/mjh-tvos.yml)
# on Michael's Mac, exports an App Store package for appletvos and, with --upload, sends it to App
# Store Connect for TestFlight. Nothing is built here. docs/dev/mjh-tvos.md, "Sign and upload".
#
# Usage:
#   ASC_KEY_ID=... ASC_ISSUER_ID=... ASC_KEY_PATH=~/keys/AuthKey_XXXX.p8 \
#     scripts/tvos/mjh-tvos-export.sh <mjh-tvos-archive.zip | MJHTV.xcarchive> [--build N] [--upload] [--out DIR]
#
#   --build N   set CFBundleVersion to N (each upload needs a build number App Store Connect has not
#               seen for this version; with the universal purchase the iPhone and TV builds share
#               one app record, so pick a number neither has used).
#   --upload    after the export, upload the package (xcrun altool -t appletvos). Without it: export only.
#   --out DIR   where the package goes (default: ./mjh-tvos-export-<timestamp>).
#
# The App Store Connect API key is only ever read from ASC_KEY_PATH. Keep it outside this
# repository; the script refuses a key inside. Same variables as scripts/ios/mjh-export-upload.sh.
set -euo pipefail

die() { echo "error: $*" >&2; exit 1; }
ROOT=$(cd "$(dirname "$0")/../.." && pwd)
XCCONFIG="$ROOT/tvos/MJHTV.xcconfig"

SRC="" BUILD="" UPLOAD=0 OUT=""
while [ $# -gt 0 ]; do
  case "$1" in
    --upload) UPLOAD=1 ;;
    --build) BUILD=${2:?--build needs a number}; shift ;;
    --out) OUT=${2:?--out needs a folder}; shift ;;
    -h|--help) sed -n '2,17p' "$0"; exit 0 ;;
    -*) die "unknown option $1" ;;
    *) [ -z "$SRC" ] || die "one archive at a time"; SRC=$1 ;;
  esac
  shift
done
[ -n "$SRC" ] || die "give the archive (the CI artifact's zip or an .xcarchive folder)"
[ -e "$SRC" ] || die "$SRC does not exist"
[ -z "$BUILD" ] || [[ "$BUILD" =~ ^[0-9]+(\.[0-9]+){0,2}$ ]] || die "--build must be a number like 84 or 84.1"

: "${ASC_KEY_ID:?set ASC_KEY_ID (the App Store Connect API key id)}"
: "${ASC_ISSUER_ID:?set ASC_ISSUER_ID (the API key issuer id)}"
: "${ASC_KEY_PATH:?set ASC_KEY_PATH (the path to the AuthKey_*.p8 file)}"
[ -f "$ASC_KEY_PATH" ] || die "ASC_KEY_PATH: no file at $ASC_KEY_PATH"
KEY_ABS=$(cd "$(dirname "$ASC_KEY_PATH")" && pwd)/$(basename "$ASC_KEY_PATH")
case "$KEY_ABS" in "$ROOT"/*) die "the API key is inside the repository ($KEY_ABS): move it out, never commit it" ;; esac

# The bundle id and team this checkout expects (MJHTV.xcconfig).
setting() { sed -n "s/^[[:space:]]*$1[[:space:]]*=[[:space:]]*\([^[:space:]]*\).*/\1/p" "$XCCONFIG" | head -1; }
BUNDLE_ID=$(setting MJH_TV_BUNDLE_ID)
TEAM_ID=$(setting DEVELOPMENT_TEAM)
[ -n "$BUNDLE_ID" ] && [ -n "$TEAM_ID" ] || die "could not read MJH_TV_BUNDLE_ID / DEVELOPMENT_TEAM from $XCCONFIG"

WORK=$(mktemp -d "${TMPDIR:-/tmp}/mjh-tvos-export.XXXXXX")
trap 'rm -rf "$WORK"' EXIT
OUT=${OUT:-"$PWD/mjh-tvos-export-$(date +%Y%m%d-%H%M%S)"}
mkdir -p "$OUT"

# 1. The archive, unpacked into a scratch copy (the download itself is never changed).
if [ -d "$SRC" ]; then
  ditto "$SRC" "$WORK/MJHTV.xcarchive"
else
  ditto -x -k "$SRC" "$WORK/unzipped"
  FOUND=$(find "$WORK/unzipped" -maxdepth 3 -name '*.xcarchive' -type d | head -1)
  [ -n "$FOUND" ] || die "no .xcarchive inside $SRC"
  mv "$FOUND" "$WORK/MJHTV.xcarchive"
fi
ARCHIVE="$WORK/MJHTV.xcarchive"
APP="$ARCHIVE/Products/Applications/MJHTV.app"
[ -d "$APP" ] || die "the archive has no Products/Applications/MJHTV.app"

plist() { /usr/libexec/PlistBuddy -c "Print :$2" "$1/Info.plist" 2>/dev/null || true; }
GOT=$(plist "$APP" CFBundleIdentifier)
[ "$GOT" = "$BUNDLE_ID" ] || die "the archive's app is $GOT, MJHTV.xcconfig says $BUNDLE_ID (rebuild in CI after changing it)"
PLATFORM=$(plist "$APP" DTPlatformName)
[ "$PLATFORM" = "appletvos" ] || die "the archive was built for $PLATFORM, not appletvos"
[ -n "$(plist "$APP" NSBluetoothAlwaysUsageDescription)" ] || die "the app has no Bluetooth usage text (App Review rejects it)"
echo "app: $GOT $(plist "$APP" CFBundleShortVersionString) ($(plist "$APP" CFBundleVersion)), \"$(plist "$APP" CFBundleDisplayName)\""
[ ! -f "$ARCHIVE/ci-commit.txt" ] || echo "built in CI from commit $(cat "$ARCHIVE/ci-commit.txt")"

# 2. A build number of its own.
if [ -n "$BUILD" ]; then
  /usr/libexec/PlistBuddy -c "Set :CFBundleVersion $BUILD" "$APP/Info.plist"
  echo "build number set to $BUILD"
fi

# 3. The app needs no entitlements (Bluetooth on tvOS is the usage text only); the export signs it
#    with Apple Distribution and an App Store profile for appletvos, fetched or made.
cat > "$WORK/ExportOptions.plist" <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
	<key>method</key>
	<string>app-store-connect</string>
	<key>teamID</key>
	<string>$TEAM_ID</string>
	<key>signingStyle</key>
	<string>automatic</string>
	<key>destination</key>
	<string>export</string>
	<key>manageAppVersionAndBuildNumber</key>
	<false/>
	<key>uploadSymbols</key>
	<true/>
</dict>
</plist>
PLIST
cp "$WORK/ExportOptions.plist" "$OUT/ExportOptions.plist"
xcodebuild -exportArchive -archivePath "$ARCHIVE" -exportPath "$OUT" \
  -exportOptionsPlist "$WORK/ExportOptions.plist" -allowProvisioningUpdates \
  -authenticationKeyPath "$KEY_ABS" -authenticationKeyID "$ASC_KEY_ID" -authenticationKeyIssuerID "$ASC_ISSUER_ID" \
  2>&1 | tee "$OUT/export.log" | grep -E "error|warning: |EXPORT|Exported" || true
PKG=$(find "$OUT" -maxdepth 1 \( -name '*.ipa' -o -name '*.pkg' \) | head -1)
[ -n "$PKG" ] || die "the export made no package (see $OUT/export.log)"
rm -rf "$WORK/ipa" && ditto -x -k "$PKG" "$WORK/ipa"
codesign -v --strict "$WORK/ipa/Payload/MJHTV.app" || die "the exported app's signature does not verify"
echo "exported: $PKG"

# 4. Upload, only when asked.
if [ "$UPLOAD" = 1 ]; then
  mkdir -p "$WORK/private_keys"
  cp "$KEY_ABS" "$WORK/private_keys/AuthKey_${ASC_KEY_ID}.p8"
  (cd "$WORK" && API_PRIVATE_KEYS_DIR="$WORK/private_keys" xcrun altool --upload-app -f "$PKG" -t appletvos \
    --apiKey "$ASC_KEY_ID" --apiIssuer "$ASC_ISSUER_ID")
  echo "uploaded: TestFlight shows the build once App Store Connect has processed it (often 10 to 30 minutes)"
else
  echo "not uploaded (export only). To upload: run again with --upload, or drag it into Transporter."
fi
