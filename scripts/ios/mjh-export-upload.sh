#!/usr/bin/env bash
# MJH Training (fork-only): signs the unsigned archive CI built (.github/workflows/mjh-ios.yml) on
# Michael's Mac, exports an App Store IPA and, with --upload, sends it to App Store Connect for
# TestFlight. Nothing is built here. docs/dev/mjh-ios.md, "Sign and upload".
#
# Usage:
#   ASC_KEY_ID=... ASC_ISSUER_ID=... ASC_KEY_PATH=~/keys/AuthKey_XXXX.p8 \
#     scripts/ios/mjh-export-upload.sh <mjh-ios-archive.zip | App.xcarchive> [--build N] [--upload] [--out DIR]
#
#   --build N   set CFBundleVersion to N in the app and everything embedded in it (each upload
#               needs a build number App Store Connect has not seen for this version).
#   --upload    after the export, upload the IPA (xcrun altool). Without it: export only.
#   --out DIR   where the IPA goes (default: ./mjh-export-<timestamp>).
#
# The App Store Connect API key (a .p8 from App Store Connect, Users and Access, Integrations) is
# only ever read from ASC_KEY_PATH. Keep it outside this repository; the script refuses a key inside.
set -euo pipefail

die() { echo "error: $*" >&2; exit 1; }
ROOT=$(cd "$(dirname "$0")/../.." && pwd)
XCCONFIG="$ROOT/frontend/ios/App/MJH.xcconfig"
IOS="$ROOT/frontend/ios/App"
TEAM_ID=44L5J9BK78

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

# The ids this checkout expects (MJH.xcconfig: MJH_BUNDLE_ID, MJH_APP_GROUP = group.$(MJH_BUNDLE_ID)).
setting() { sed -n "s/^[[:space:]]*$1[[:space:]]*=[[:space:]]*\([^[:space:]]*\).*/\1/p" "$XCCONFIG" | head -1; }
BUNDLE_ID=$(setting MJH_BUNDLE_ID)
APP_GROUP=$(setting MJH_APP_GROUP); APP_GROUP=${APP_GROUP//\$(MJH_BUNDLE_ID)/$BUNDLE_ID}
[ -n "$BUNDLE_ID" ] && [ -n "$APP_GROUP" ] || die "could not read MJH_BUNDLE_ID / MJH_APP_GROUP from $XCCONFIG"

WORK=$(mktemp -d "${TMPDIR:-/tmp}/mjh-export.XXXXXX")
trap 'rm -rf "$WORK"' EXIT
OUT=${OUT:-"$PWD/mjh-export-$(date +%Y%m%d-%H%M%S)"}
mkdir -p "$OUT"

# 1. The archive, unpacked into a scratch copy (the download itself is never changed).
if [ -d "$SRC" ]; then
  ditto "$SRC" "$WORK/App.xcarchive"
else
  ditto -x -k "$SRC" "$WORK/unzipped"
  FOUND=$(find "$WORK/unzipped" -maxdepth 3 -name '*.xcarchive' -type d | head -1)
  [ -n "$FOUND" ] || die "no .xcarchive inside $SRC"
  mv "$FOUND" "$WORK/App.xcarchive"
fi
ARCHIVE="$WORK/App.xcarchive"
APP="$ARCHIVE/Products/Applications/App.app"
[ -d "$APP" ] || die "the archive has no Products/Applications/App.app"

plist() { /usr/libexec/PlistBuddy -c "Print :$2" "$1/Info.plist" 2>/dev/null || true; }
GOT=$(plist "$APP" CFBundleIdentifier)
[ "$GOT" = "$BUNDLE_ID" ] || die "the archive's app is $GOT, MJH.xcconfig says $BUNDLE_ID (rebuild in CI after changing it)"
echo "app: $GOT $(plist "$APP" CFBundleShortVersionString) ($(plist "$APP" CFBundleVersion)), \"$(plist "$APP" CFBundleDisplayName)\""
[ ! -f "$ARCHIVE/ci-commit.txt" ] || echo "built in CI from commit $(cat "$ARCHIVE/ci-commit.txt")"
# MJH Training ships without the Gym visual exercise media (NOTICE.md; frontend/src/lib/exercise-media-off.js).
MEDIA=$(find "$APP" \( -path '*exercise-media*' -o -iname '*.mp4' -o \( -iname '*.webp' -path '*/public/*' \) \) -type f 2>/dev/null | wc -l | tr -d ' ')
[ "$MEDIA" = 0 ] || { echo "the app carries $MEDIA exercise media files: MJH Training ships without them (build with VITE_VITRUVIAN=1 or VITE_NO_EXERCISE_MEDIA=1)" >&2; exit 1; }
echo "exercise media in the app: none"

# Every bundle in the app: the app itself last, the ones inside it first (signing order).
BUNDLES=()
while IFS= read -r b; do BUNDLES+=("$b"); done < <(find "$APP" -mindepth 1 \( -name '*.appex' -o -name '*.app' \) -type d | awk '{ print length, $0 }' | sort -rn | cut -d' ' -f2-)
BUNDLES+=("$APP")

# 2. A build number of its own, in the app and in everything embedded (they must match).
if [ -n "$BUILD" ]; then
  for b in "${BUNDLES[@]}"; do /usr/libexec/PlistBuddy -c "Set :CFBundleVersion $BUILD" "$b/Info.plist"; done
  echo "build number set to $BUILD"
fi

# 3. Entitlements. CI archives with CODE_SIGNING_ALLOWED=NO, so the binaries carry none, and the
#    export takes the entitlements (HealthKit, the App Group, NFC) from the archived signature. So
#    each bundle gets an ad-hoc signature here with its own entitlements file from the repo, the
#    App Group filled in; the export then signs again with the real certificate and profiles.
entitlements_for() {
  case "$(basename "$1")" in
    App.app) echo "$IOS/App/App.entitlements" ;;
    OpenGymWidgets.appex) echo "$IOS/OpenGymWidgets/OpenGymWidgets.entitlements" ;;
    AnimationPacksDownloader.appex) echo "$IOS/AnimationPacksDownloader/AnimationPacksDownloader.entitlements" ;;
    OpenGymWatch.app) echo "$IOS/Watch/OpenGymWatch.entitlements" ;;
    OpenGymWatchWidgets.appex) echo "$IOS/WatchWidgets/OpenGymWatchWidgets.entitlements" ;;
    *) echo "" ;;
  esac
}
# Whether the app's signature already carries the App Group (a signed archive from Xcode does; an
# unsigned or linker-signed one from CI does not).
if codesign -d --entitlements - --xml "$APP" 2>/dev/null | grep -q "$APP_GROUP"; then
  echo "the archive's signature carries its entitlements already: keeping them"
else
  find "$APP" \( -name '*.framework' -o -name '*.dylib' \) -prune | while IFS= read -r f; do codesign -f -s - "$f" >/dev/null; done
  for b in "${BUNDLES[@]}"; do
    src=$(entitlements_for "$b")
    if [ -n "$src" ]; then
      ent="$WORK/$(basename "$b").entitlements"
      # The repo's files use $(MJH_APP_GROUP) (Xcode expands it when it signs); expand it here too.
      sed "s/\$(MJH_APP_GROUP)/$APP_GROUP/g" "$src" > "$ent"
      plutil -lint -s "$ent" || die "bad entitlements for $(basename "$b")"
      codesign -f -s - --entitlements "$ent" --generate-entitlement-der "$b" >/dev/null
    else
      echo "warning: no entitlements file known for $(basename "$b"); signing it without" >&2
      codesign -f -s - "$b" >/dev/null
    fi
  done
  echo "ad-hoc signed ${#BUNDLES[@]} bundles with their entitlements (App Group $APP_GROUP)"
fi

# 4. Export with automatic signing (Apple Distribution, App Store profiles fetched or made).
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
set -o pipefail
xcodebuild -exportArchive -archivePath "$ARCHIVE" -exportPath "$OUT" \
  -exportOptionsPlist "$WORK/ExportOptions.plist" -allowProvisioningUpdates \
  -authenticationKeyPath "$KEY_ABS" -authenticationKeyID "$ASC_KEY_ID" -authenticationKeyIssuerID "$ASC_ISSUER_ID" \
  2>&1 | tee "$OUT/export.log" | grep -E "error|warning: |EXPORT|Exported" || true
IPA=$(find "$OUT" -maxdepth 1 -name '*.ipa' | head -1)
[ -n "$IPA" ] || die "the export made no IPA (see $OUT/export.log)"

# 5. The signed app really has its entitlements (a missing App Group or HealthKit would only show
#    on a phone otherwise).
rm -rf "$WORK/ipa" && ditto -x -k "$IPA" "$WORK/ipa"
SIGNED="$WORK/ipa/Payload/App.app"
check() {
  local b=$1 need=$2 ents
  ents=$(codesign -d --entitlements - --xml "$b" 2>/dev/null || true)
  for k in $need; do
    case "$k" in
      group) grep -q "$APP_GROUP" <<<"$ents" || die "$(basename "$b") was signed without the App Group $APP_GROUP" ;;
      health) grep -q "com.apple.developer.healthkit" <<<"$ents" || die "$(basename "$b") was signed without HealthKit" ;;
    esac
  done
}
check "$SIGNED" "group health"
[ ! -d "$SIGNED/PlugIns/OpenGymWidgets.appex" ] || check "$SIGNED/PlugIns/OpenGymWidgets.appex" group
[ ! -d "$SIGNED/Extensions/AnimationPacksDownloader.appex" ] || check "$SIGNED/Extensions/AnimationPacksDownloader.appex" group
[ ! -d "$SIGNED/Watch/OpenGymWatch.app" ] || check "$SIGNED/Watch/OpenGymWatch.app" "group health"
codesign -d --entitlements - --xml "$SIGNED" 2>/dev/null | plutil -p - > "$OUT/App.entitlements.txt" 2>/dev/null || true
echo "exported: $IPA (entitlements checked; the app's are in $OUT/App.entitlements.txt)"

# 6. Upload, only when asked.
if [ "$UPLOAD" = 1 ]; then
  # altool reads the key as AuthKey_<id>.p8 from a private_keys folder; a scratch one, removed after.
  mkdir -p "$WORK/private_keys"
  cp "$KEY_ABS" "$WORK/private_keys/AuthKey_${ASC_KEY_ID}.p8"
  (cd "$WORK" && API_PRIVATE_KEYS_DIR="$WORK/private_keys" xcrun altool --upload-app -f "$IPA" -t ios \
    --apiKey "$ASC_KEY_ID" --apiIssuer "$ASC_ISSUER_ID")
  echo "uploaded: TestFlight shows the build once App Store Connect has processed it (often 10 to 30 minutes)"
else
  echo "not uploaded (export only). To upload this IPA: run again with --upload, or drag it into Transporter."
fi
