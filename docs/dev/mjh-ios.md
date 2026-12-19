# InTrain on iPhone (formerly MJH Training)

The `mjh` branch builds the openGym iPhone app (`frontend/ios`, Capacitor) as **InTrain** (renamed
from "MJH Training" on 2026-12-19). The bundle id, App Group, keychain group and URL scheme did not
change with the name; the App Store Connect record's name is changed there by hand. Tables below
that say "MJH Training" mean the shown name, which is now "InTrain".
GitHub's Mac runner builds an unsigned Release archive (`.github/workflows/mjh-ios.yml`). Michael
signs, exports and uploads it to TestFlight on his Mac (`scripts/ios/mjh-export-upload.sh`).
Nothing is signed in CI and nothing heavy is built locally.

The web app's rebrand is in [mjh-brand.md](mjh-brand.md). This file covers the native shell only:
every identifier, what changed and what was left alone. Use it when an upstream merge conflicts.

## The bundle id lives in one place

`frontend/ios/App/MJH.xcconfig` is fork-only:

```
MJH_BUNDLE_ID = yoga.mjh.training          # the iPhone app; every other id starts with it
MJH_APP_GROUP = group.$(MJH_BUNDLE_ID)     # the App Group
DEVELOPMENT_TEAM = 44L5J9BK78
```

It is the base configuration of the **project** (not of a target), so every target inherits it:

- the App target, whose own base stays CocoaPods' `Pods-App.*.xcconfig`;
- the widget, watch and asset-pack targets that `ios/ci/add-*.rb` add in CI.

The Info.plists, the entitlements, `ios/ci/add-*.rb`, the CI check and the export script all read
these variables. Nothing else spells the id out.

**`yoga.mjh.training` is not final until Michael confirms it.** To change it:

1. Edit the `MJH_BUNDLE_ID` line in `frontend/ios/App/MJH.xcconfig`, and nothing else.
2. Run `mjh-ios.yml` again. The new id goes on every bundle, the App Group becomes
   `group.<new id>`, and the CI step "Check the identifiers in the archive" confirms it.
3. Register the new ids with Apple (see "Before the first upload").

An id can only be changed freely before the first upload. Once App Store Connect has a build, the
app record is tied to its bundle id for good.

## Identifiers: before and after

"Set in" is where the value is now written. `$(…)` means it comes from `MJH.xcconfig`.

### Bundle ids and team

| What | Upstream | MJH Training | Set in |
|---|---|---|---|
| iPhone app (target App) | `ch.opengym.app` | `yoga.mjh.training` | `App.xcodeproj/project.pbxproj`, `PRODUCT_BUNDLE_IDENTIFIER = "$(MJH_BUNDLE_ID)"` (Debug and Release) |
| Widgets and Live Activity (OpenGymWidgets.appex) | `ch.opengym.app.widgets` | `yoga.mjh.training.widgets` | `ios/ci/add-widgets.rb` `BUNDLE_ID` |
| Apple Watch app (OpenGymWatch.app) | `ch.opengym.app.watchkitapp` | `yoga.mjh.training.watchkitapp` | `ios/ci/add-watch-app.rb` `BUNDLE_ID` |
| Watch complications (OpenGymWatchWidgets.appex) | `ch.opengym.app.watchkitapp.widgets` | `yoga.mjh.training.watchkitapp.widgets` | `ios/ci/add-watch-app.rb` (`#{BUNDLE_ID}.widgets`) |
| Animation-pack downloader (AnimationPacksDownloader.appex) | `ch.opengym.app.AnimationPacksDownloader` | `yoga.mjh.training.AnimationPacksDownloader` | `ios/ci/add-asset-downloader.rb` `BUNDLE_ID` |
| iPhone UI tests (CI only, never archived) | `ch.opengym.app.uitests` | unchanged | `ios/ci/add-ui-tests.rb` |
| Watch UI tests (CI only, never archived) | `ch.opengym.app.watchkitapp.uitests` | unchanged | `ios/ci/add-watch-ui-tests.rb` |
| Development team | none in the project (the release machine signs with a .p12) | `44L5J9BK78` | `MJH.xcconfig` `DEVELOPMENT_TEAM` |
| Capacitor `appId` | `ch.duartesantos.opengym` | unchanged | `frontend/capacitor.config.json`. iOS does not use it (the pbxproj sets the id); it is the Android id |

### Watch companion and App Group

| What | Upstream | MJH Training | Set in |
|---|---|---|---|
| `WKCompanionAppBundleIdentifier` | `ch.opengym.app` | `$(MJH_BUNDLE_ID)` | `Watch/Info.plist` |
| App Group in all five entitlements files | `group.ch.opengym.app` | `$(MJH_APP_GROUP)` = `group.yoga.mjh.training` | `App/App.entitlements`, `OpenGymWidgets/OpenGymWidgets.entitlements`, `Watch/OpenGymWatch.entitlements`, `WatchWidgets/OpenGymWatchWidgets.entitlements`, `AnimationPacksDownloader/AnimationPacksDownloader.entitlements` |
| `BAAppGroupID` (Background Assets) | `group.ch.opengym.app` | `$(MJH_APP_GROUP)` | `App/Info.plist`, `AnimationPacksDownloader/Info.plist` |
| App Group read in Swift | literal `"group.ch.opengym.app"` | a new Info.plist key `MJHAppGroup = $(MJH_APP_GROUP)`, with upstream's literal as the fallback | `App/WorkoutActivity.swift` (`OpenGymGroup.id`, compiled into the app and the widgets); `Watch/WidgetState.swift` (`groupId`, compiled into the watch app and its complications). The key is added to the Info.plist of App, OpenGymWidgets, Watch and WatchWidgets |

### URL schemes and associated domains

| What | Upstream | MJH Training | Set in |
|---|---|---|---|
| The app's own scheme | `opengym://` (URL name `ch.opengym.app.widgets`) | `mjhtraining://` (URL name `$(MJH_BUNDLE_ID).links`) | `App/Info.plist` `CFBundleURLTypes` |
| Links the app builds (widgets, Live Activity Finish, Siri "Start my workout") | `opengym://home`, `opengym://start?...` | `mjhtraining://...` | `App/WidgetViews.swift`: `GymLink.scheme = "mjhtraining"` is the one place. `VoiceIntents.swift` and the Live Activity's Finish link use it |
| Links the page reads | `opengym://` only | `mjhtraining://` **and** `opengym://` | `frontend/src/lib/widget-links.js` (`WIDGET_SCHEME = APP_SCHEME` from `brand.js`; the parser takes both) |
| Garmin Connect return scheme | `opengym-ciq` (URL name `ch.opengym.app.garmin`) | `mjhtraining-ciq` (`$(MJH_BUNDLE_ID).garmin`) | `App/Info.plist` and `GarminLink.swift` `urlScheme` (`garmin-contract.test.js` checks that the two agree) |
| Watch app scheme | `opengym-watch` (URL name `ch.opengym.app.watchkitapp`) | `opengym-watch`, unchanged (URL name now `$(PRODUCT_BUNDLE_IDENTIFIER)`) | `Watch/Info.plist`. Complication taps open their own containing app, so the name never clashes |
| OIDC and OpenRouter sign-in return | `opengym://oidc`, `opengym://openrouter` | unchanged | `lib/oidc-app.js` and `OidcBrowserPlugin.swift`. `ASWebAuthenticationSession` catches its callback scheme itself, without an Info.plist entry, so `opengym` never clashes with the real openGym app. The server's allow-list (`api/oidc/config.js`) and the opengym.ch OpenRouter bridge keep working |
| Associated domains | `applinks:opengym.ch` | **removed** | `App/App.entitlements`. TODO: `applinks:training.mjh.yoga`, once that site serves `/.well-known/apple-app-site-association` for `44L5J9BK78.yoga.mjh.training` and the App ID has Associated Domains |
| Internal scheme handler | `opengym-pack://` | unchanged | `AnimationPacksPlugin.swift`. It is served only inside the app's own WebView |

### Capabilities and background work

| What | Value | Where |
|---|---|---|
| HealthKit | on (`com.apple.developer.healthkit`, empty `healthkit.access`); iPhone app and watch app | `App.entitlements`, `OpenGymWatch.entitlements` (unchanged) |
| NFC tag reading | `TAG` | `App.entitlements` (unchanged) |
| Push notifications (`aps-environment`) | none; upstream uses local notifications only | not added (no OneSignal for now) |
| iCloud | none | — |
| Background modes, iPhone | `fetch`, `processing`, `bluetooth-central` (build 16 removed it with the Garmin; build 17 restored it for the Vitruvian's idle link) | `App/Info.plist`. The Vitruvian plugin keeps an idle link up to 10 minutes in the background and drops it at once with a set loaded |
| Background mode, watch | `workout-processing` | `Watch/Info.plist` (unchanged) |
| BGTask id | `ch.opengym.app.nudge-check` | `App/Info.plist` and `NudgeCheckPlugin.swift`, unchanged. Apple does not require it to start with the bundle id; the two only have to match |
| Live Activities | `NSSupportsLiveActivities` | unchanged |
| Background Assets (Apple-hosted packs) | `BAHasManagedAssetPacks`, `BAUsesAppleHosting`; pack ids `anim-<240\|360\|480\|720\|1080>-<male\|female>` | unchanged in the committed Info.plist. `mjh-ios.yml` leaves the downloader out and drops `BAHasManagedAssetPacks` / `BAUsesAppleHosting` from the build by default, so no packs are offered (see "Known limits") |
| Keychain service | `Bundle.main.bundleIdentifier` | follows the bundle id by itself |
| Logger subsystem, queue labels | `ch.opengym.app...` | unchanged (log labels only; `live-native-source.test.js` pins the logger) |
| HealthKit "own sample" check | `HealthReadCore.ownPrefix = "ch.duartesantos.opengym"`; `lib/activities.js` `OWN_ORIGIN` | unchanged. Our own samples are still recognised by their sync identifier (`opengym-...`), which the app writes on every sample it saves |

### Release tooling (left as upstream)

| What | Holds | Status |
|---|---|---|
| `fastlane/` | `metadata/android` only (Play store texts). No Appfile, Fastfile or iOS metadata | nothing to change for iOS |
| `scripts/ios/finish-ipa.sh` | upstream's Linux signing route; asserts `ch.opengym.app*` and `group.ch.opengym.app` in the profiles | left as upstream; MJH uses `scripts/ios/mjh-export-upload.sh` instead |
| `.github/workflows/ios.yml` | simulator launch steps name `ch.opengym.app` / `ch.opengym.app.watchkitapp` | left as upstream (see "CI") |
| `frontend/ios/ci/add-ui-tests.rb`, `add-watch-ui-tests.rb` | test bundle ids `ch.opengym.app.uitests`, `.watchkitapp.uitests` | left as upstream; never archived |

### Names and icons

| What | Upstream | MJH Training | Set in |
|---|---|---|---|
| Home-screen name | `openGym` | `InTrain` | `App/Info.plist` `CFBundleDisplayName`. No `InfoPlist.strings` localises it |
| Watch app, widgets and complications names | `openGym` | `InTrain` | `CFBundleDisplayName` in `Watch/`, `OpenGymWidgets/` and `WatchWidgets/Info.plist` |
| Downloader name | `openGym animations` | `InTrain animations` | `AnimationPacksDownloader/Info.plist` |
| iPhone permission prompts that named the app | "openGym" | "InTrain" | `App/Info.plist` (6 strings; the two Bluetooth ones also name the Vitruvian trainer), `App/en.lproj` and `App/it.lproj/InfoPlist.strings` (1 string each). `check-native-localizations.mjs` passes |
| App icon (iPhone) | openGym mark | the elephant, 1024x1024, opaque | `App/Assets.xcassets/AppIcon.appiconset/AppIcon-512@2x.png` |
| App icon (watch) | openGym mark | the same elephant | `Watch/Assets.xcassets/AppIcon.appiconset/AppIcon-1024.png` |
| Alternate icons (Settings → App icon) | 9 openGym variants | **left out of the build** (build 16): the picker is hidden (`brand.js` `HIDDEN.appIcons`), and the build empties `ASSETCATALOG_COMPILER_ALTERNATE_APPICON_NAMES` (`mjh-ios.yml` step "No alternate app icons"). The committed project keeps upstream's list, which `scripts/app-icons.test.mjs` checks | `project.pbxproj` at build time, `src/views/Settings.jsx` |
| Splash screen | a small barbell on dark | unchanged | `App/Assets.xcassets/Splash.imageset` |
| Version / build | `MARKETING_VERSION` 1.4.6, `CURRENT_PROJECT_VERSION` 83 | `MARKETING_VERSION = 1.0` from build 16 (the App Store version is 1.0; builds 1 to 15 were 1.4.6). The watch and widget targets copy it (`ios/ci/add-*.rb`). `--build N` on the export script sets the build per upload | `project.pbxproj` |

Both catalogs are "single size": one 1024 px image, and Xcode makes every other size. So one file
per catalog is enough. The icon is `~/mjh-training/brand/logo.jpg` with the elephant block cropped
out (712x614 at 172,32, no "MJH YOGA" text). It is padded to a square on the logo's brown
`#a77f66`, with the mark at 80 % of the width, and has no alpha channel. Made with `sips` only:

```
sips -s format png -c 614 712 --cropOffset 32 172 logo.jpg --out crop.png
sips --padToHeightWidth 890 890 --padColor A77F66 crop.png --out pad.png
sips -z 1024 1024 pad.png --out pad1024.png
sips -s format jpeg -s formatOptions 100 pad1024.png --out flat.jpg && sips -s format png flat.jpg --out AppIcon-1024.png   # drops alpha
```

The alternate icons were kept because removing them would touch `app-icon-variants.js`, its
tests, `AppIconPlugin.swift`, the pbxproj and the Android resources. They are openGym's mark in
other colours. To hide them later, drop the non-default entries from `src/lib/app-icon-variants.js`
and empty `ASSETCATALOG_COMPILER_ALTERNATE_APPICON_NAMES` (the test `scripts/app-icons.test.mjs`
follows that list).

## App Intents and Apple product names

App Store Connect turns down a build whose App Intent or App Shortcut titles or phrases name an
Apple product (iPhone, iPad, Apple Watch, Watch, Siri). All of them were checked on 2026-12-09:

- `App/VoiceIntents.swift`: StartWorkout, LogWeight, TodayWorkout, Streak, and the
  `OpenGymShortcuts` phrases ("Start my workout in \(.applicationName)", …).
- `App/WorkoutActivity.swift`: the Live Activity buttons (Done, Next exercise, Skip rest, Stop
  auto, Change the set, More rest, Workout button, Log set) and their `@Parameter` titles.
- `OpenGymWidgets/OpenGymWidgets.swift`: "What to show", `GymWidgetKind` display names, and the
  widget names and descriptions.
- `App/*.lproj/AppShortcuts.strings` and `App/*.lproj/Localizable.strings` in all 19 languages
  (`ios/ci/voice-strings.mjs`).

**None names an Apple product. Nothing needed changing.** Phrases use `\(.applicationName)`, so
Siri now says "InTrain" by itself. Three spoken or shown texts still say "openGym":

- "Logs your body weight without opening openGym." (the LogWeight description);
- "Open openGym once, then ask me again." (a Siri answer);
- the configurable widget's gallery name (`.configurationDisplayName("openGym")`).

They are localisation keys for `voice-strings.mjs` and `widget-strings.mjs`, so they were left
alone. The watch app's own `Localizable.strings` do mention iPhone and Apple Watch, but they are
screen text, not App Intents.

## Default server

`brand.js` `DEFAULT_SERVER = 'https://training.mjh.yoga'`. The phone's "Connect to my server"
sheet (`views/MobileOnboarding.jsx` `ConnectSheet`) opens with that address filled in and focuses
the pairing-code field. A client only types the code from Settings → Account → "Pair the mobile
app" in a signed-in browser (docs/MOBILE.md, "Connecting the app to your own server"). The address
can still be changed. The first-launch choice ("on this phone only" or connect) is upstream's.

## Exercise media

`npm run build:mobile` stages the repository's own media (`catalogue/media`, 180 px stills and MP4
animations) into `App/App/public/exercise-media`. That is the only size allowed in CI. Unlike
upstream's `device-archive` job, `mjh-ios.yml` **keeps them in the archive**, so the app has
exercise pictures. The step "Check the exercise media (180 px only)" then measures every file
inside the archived app and fails on anything larger.

Upstream's App Store build (docs/APP_STORES.md, "iPhone") goes further. Its CI archive
(`ios.yml` `device-archive`) leaves the media out. The release machine then builds the page again
with the built-in animations as animated WebP from a private folder (`VITE_CLIP_EXT=webp`,
`VITE_BUILTIN_CLIP_PX=<px>`, `APP_MEDIA_DIR=<media>/quality/<px>`; the App Store app carries the
box-free 180 px set, about 6,000 animations). `scripts/ios/finish-ipa.sh` puts that into the IPA
and signs it with `rcodesign`. The sharper qualities (240, 360, 480, 720, 1080 px) are
Apple-hosted Background Assets packs, `anim-<px>-<male|female>`, uploaded to openGym's own app
record with `xcrun ba-package`.

MJH Training has neither. The media licence (NOTICE.md) is openGym's, and no larger copy is in
this repository. So the app shows the repository's 180 px stills and MP4 animations, and the
pack downloader is off (see "Known limits").

## Vitruvian trainer (Bluetooth)

The iPhone app carries the Vitruvian trainer (docs/dev/vitruvian.md, "iPhone"). WKWebView
has no Web Bluetooth, so a fork-only Capacitor plugin, `VitruvianBLE`
(`App/VitruvianBLEPlugin.swift`, CoreBluetooth), moves the bytes; the page builds and checks every
frame. It is registered in `MainViewController.capacitorDidLoad`.

- **The flag.** Only `mjh-ios.yml`'s "Phone build" step sets `VITE_VITRUVIAN=1`. For a phone build on
  the Mac: `VITE_VITRUVIAN=1 npm run build:mobile`. Without it the trainer is not in the bundle.
- **Who sees it.** Everyone (owner, 2026-12-12, from build 18): the flag and the plugin, with or
  without a server account ("Use on this device" included), behind a one-time safety screen before
  the first Connect. The card is on Home. A fresh `/api/me` (paired phones only) decides only acting
  for others: coach mode for an admin; hosting a live session and logging for the people let in to it
  for any signed-in account (no "May use the Vitruvian" switch since build 19; docs/dev/vitruvian.md,
  "Who may use it"). Unpaired, sets go into the log on the
  phone, and the live session says "Needs an account".
- **Permissions.** No new entitlement and no new key: `NSBluetoothAlwaysUsageDescription` (and the
  old `NSBluetoothPeripheralUsageDescription`) were already there for the Garmin; their text now
  names the Vitruvian trainer too. iOS asks on the first scan, not at launch.
- **Background.** When the app resigns active or goes to the background with a set loaded, the
  plugin writes the release the page handed it and drops the link. With no set loaded the link is
  kept ("stay connected until Disconnect") for 10 minutes at most (`idleBackgroundLimit`). That is
  what the `bluetooth-central` background mode is for in MJH Training (restored in build 17; the
  Garmin, upstream's reason for it, stays out).

## CI: `.github/workflows/mjh-ios.yml`

Run it by hand (`workflow_dispatch` only), on `mjh`. It runs on `macos-26` and does this:

1. Reads `MJH.xcconfig` and writes the ids to the run summary.
2. `npm ci`, then `npm run build:mobile` (Vite mobile build, the 180 px media, `cap sync`, which
   runs `pod install`), with three tries like `ios.yml`. This step sets `VITE_VITRUVIAN=1` (as its
   `env`), so the archive carries the Vitruvian trainer ("Vitruvian trainer" below).
   `build:mobile` itself is upstream's and stays without it.
3. Adds the targets, each behind a checkbox: `add-watch-app.rb`, `add-widgets.rb` and
   `add-garmin.rb` (on by default); `add-asset-downloader.rb` (off by default: no packs exist for
   this app, and the run then drops the two `BA*` pack keys from the build's Info.plist).
4. Runs `xcodebuild archive`: workspace `App.xcworkspace`, scheme App, Release,
   `generic/platform=iOS`, `CODE_SIGNING_ALLOWED=NO`.
5. Checks the archive and fails if:
   - App.app's `CFBundleIdentifier` is not `MJH_BUNDLE_ID`;
   - any embedded bundle's id is not under it, or its build number differs from the app's;
   - the watch's companion id, `MJHAppGroup`, `BAAppGroupID` or the display name is wrong;
   - `mjhtraining` is not registered;
   - any Info.plist still holds one of openGym's bundle ids or its App Group (the BGTask id
     `ch.opengym.app.nudge-check` is allowed).
6. Measures every exercise still and animation in the app (180x180 at most).
7. Uploads `mjh-ios-archive.zip` (the `.xcarchive`, zipped with `ditto`, with `ci-commit.txt`) as
   the artifact **mjh-ios-xcarchive**, kept 7 days. The archive log is the artifact
   **mjh-ios-archive-log**.

**Starting it:** GitHub lists a `workflow_dispatch` workflow in the Actions tab only once the file
is on the default branch. The fork's default branch is `main`, which follows upstream. Either:

- try `gh workflow run mjh-ios.yml --ref mjh`;
- or make `mjh` the default branch (Settings → General);
- or put this one file on `main` as well.

**If the watch or a widget target breaks the unsigned archive**, untick its box (`watch`,
`widgets`, `garmin`) and run again. The app builds without any of them, which is
how the committed project is. With `watch` off the app has no watch app. With `widgets` off it has
no widgets and no Live Activity. With `garmin` off, the Garmin link compiles to "no Garmin".

`ios.yml` (upstream's) still names `ch.opengym.app` in its simulator steps. It runs on pull
requests and on pushes to `main`, `stores` and `watch`, not on pushes to `mjh`. A pull request into
`mjh` that touches `frontend/ios` would run it, and its launch step would fail. Ignore that or
label around it. Do not edit `ios.yml`: it is upstream's and merges weekly.

## Sign and upload (Michael's Mac)

### Before the first upload (once, at developer.apple.com and App Store Connect)

1. **Identifiers.** Register these App IDs under team `44L5J9BK78`:
   - `yoga.mjh.training` with HealthKit, App Groups and NFC Tag Reading;
   - `yoga.mjh.training.widgets` with App Groups;
   - `yoga.mjh.training.watchkitapp` with HealthKit and App Groups;
   - `yoga.mjh.training.watchkitapp.widgets` with App Groups;
   - `yoga.mjh.training.AnimationPacksDownloader` with App Groups (only if a run ticks
     `asset_downloader`).

   Add the App Group `group.yoga.mjh.training` and tick it on all five. Automatic signing with
   `-allowProvisioningUpdates` can create the profiles. It may not register App IDs or turn on
   capabilities, so do that by hand.
2. **App record.** In App Store Connect, add a new app with bundle id `yoga.mjh.training`, named
   "MJH Training".
3. **API key.** In App Store Connect, Users and Access → Integrations → App Store Connect API, make
   a key with the App Manager role. Download `AuthKey_<KEYID>.p8` once and keep it **outside**
   the repo (for example `~/.appstoreconnect/private_keys/`). Note the Key ID and the Issuer ID.
   None of these ever goes in the repo; the script refuses a key file inside it.
4. **Certificate.** An Apple Distribution certificate for the team, in the login keychain.
   Xcode → Settings → Accounts → Manage Certificates can make one. Automatic export signing can
   also create it with the API key.

### Each build

1. Run "MJH iOS archive" on `mjh`. Download the artifact **mjh-ios-xcarchive** and unzip it once
   to get `mjh-ios-archive.zip`.
2. Export, and check, without uploading:
   ```
   export ASC_KEY_ID=XXXXXXXXXX ASC_ISSUER_ID=xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx
   export ASC_KEY_PATH=~/.appstoreconnect/private_keys/AuthKey_XXXXXXXXXX.p8
   scripts/ios/mjh-export-upload.sh ~/Downloads/mjh-ios-archive.zip --build 84
   ```
   The script:
   - checks that the archive's bundle id matches `MJH.xcconfig`;
   - with `--build`, sets the build number on every bundle;
   - ad-hoc signs each bundle with its own entitlements file from the repo (the App Group filled
     in), because an archive built with `CODE_SIGNING_ALLOWED=NO` carries none;
   - writes `ExportOptions.plist` (`app-store-connect`, team `44L5J9BK78`, automatic, export);
   - runs `xcodebuild -exportArchive -allowProvisioningUpdates` with the API key;
   - checks that the signed app, its widgets, the downloader and the watch app really carry the
     App Group and HealthKit.

   The IPA, `ExportOptions.plist`, `export.log` and the app's entitlements land in
   `./mjh-export-<time>/`.
3. Upload: the same command with `--upload`. It runs `xcrun altool --upload-app` with the API key.
   Or drag the IPA into Transporter. TestFlight shows the build after processing, often 10 to 30
   minutes. The first build also needs the export-compliance answer; `ITSAppUsesNonExemptEncryption`
   is already `false`.

Every upload needs a build number App Store Connect has not seen for that version. CI's archive
says 83, upstream's current `CURRENT_PROJECT_VERSION`. Pass `--build 84`, `85`, … from the second
upload on, or `--build 83.1`.

## Files touched (for upstream merges)

| File | Change | Conflict risk |
|---|---|---|
| `frontend/ios/App/MJH.xcconfig` | new: bundle id, App Group, team | none (fork-only) |
| `frontend/ios/App/App.xcodeproj/project.pbxproj` | file reference and root-group entry for `MJH.xcconfig`, `baseConfigurationReference` on the two project configs, App's `PRODUCT_BUNDLE_IDENTIFIER = "$(MJH_BUNDLE_ID)"` (2 lines) | medium: upstream edits this file often (versions, new files). Keep upstream's change and put the MJH lines back |
| `frontend/ios/ci/add-widgets.rb`, `add-watch-app.rb`, `add-asset-downloader.rb` | the `BUNDLE_ID` line | low |
| `frontend/ios/App/*/*.entitlements` (5) | App Group → `$(MJH_APP_GROUP)`; App: associated domains removed | low |
| `frontend/ios/App/App/Info.plist` | display name, URL schemes, `MJHAppGroup`, `BAAppGroupID`, 6 permission texts (the Bluetooth two name the Vitruvian too) | medium (upstream adds keys here) |
| `frontend/ios/App/App/VitruvianBLEPlugin.swift` | new: the Vitruvian BLE plugin | none (fork-only) |
| `frontend/ios/App/App/SpeechInputPlugin.swift` | new: the trainer's mic (SFSpeechRecognizer, on the phone where it can, a mixing audio session) | none (fork-only) |
| `frontend/ios/App/App/MainViewController.swift` | `registerPluginInstance(VitruvianBLEPlugin())` and `registerPluginInstance(SpeechInputPlugin())` | low |
| `frontend/ios/App/App.xcodeproj/project.pbxproj` | each plugin's four lines (build file, file reference, group, Sources; ids `AA7B1E…` and `AA7B1F…`) | medium, as above |
| `frontend/ios/App/App/RestAlertPlugin.swift` | two `SpeechInputPlugin.holdsAudio` guards (apply's activation, letGo): no category change or deactivation while the mic listens | low |
| `frontend/ios/App/App/Info.plist`, `{en,it}.lproj/InfoPlist.strings`, `frontend/scripts/check-native-localizations.mjs` | the microphone text names the trainer's mic; `NSSpeechRecognitionUsageDescription` added (and to the checked keys) | low |
| `frontend/ios/App/{Watch,WatchWidgets,OpenGymWidgets,AnimationPacksDownloader}/Info.plist` | display name, companion id, `MJHAppGroup`, `BAAppGroupID` | low |
| `frontend/ios/App/App/{en,it}.lproj/InfoPlist.strings` | "openGym" → "InTrain" in the photo-library text; the mic and speech texts above | low |
| `frontend/ios/App/App/WidgetViews.swift` | `GymLink.scheme`, the links built from it | low |
| `frontend/ios/App/App/VoiceIntents.swift` | the Start link uses `GymLink.scheme` | low |
| `frontend/ios/App/App/WorkoutActivity.swift`, `Watch/WidgetState.swift` | App Group from `MJHAppGroup` | low |
| `frontend/ios/App/App/GarminLink.swift` | `urlScheme = "mjhtraining-ciq"` | low |
| `frontend/ios/App/App/Assets.xcassets/AppIcon.appiconset/AppIcon-512@2x.png`, `Watch/Assets.xcassets/AppIcon.appiconset/AppIcon-1024.png` | the elephant | binary: on conflict keep ours |
| `frontend/src/brand.js` | `APP_SCHEME`, `DEFAULT_SERVER` | none (fork-only) |
| `frontend/src/lib/widget-links.js` (+ test) | reads `mjhtraining://` and `opengym://` | low |
| `frontend/src/views/MobileOnboarding.jsx` (+ `MobileOnboarding.ios-keyboard.test.jsx`) | `ConnectSheet` starts on `DEFAULT_SERVER` and focuses the code | low |
| `.github/workflows/mjh-ios.yml`, `scripts/ios/mjh-export-upload.sh`, this file | new | none (fork-only) |

## Hidden in MJH Training (build 16, App Store 1.0)

`frontend/src/brand.js` `HIDDEN` turns off openGym features that lead back to openGym:

- `appIcons`: Settings → App icon (openGym's mark in other colours); the build drops the sets too.
- `nfc`: "Set up an NFC sticker" and "Write NFC sticker for this exercise" (stickers hold opengym.ch links).
- `routineLinks`: shown again since 2026-12-19 (`false`). "Share with a friend" and "Share to the
  InTrain Community" make `https://intrain.cc/r#<routine>` links (`lib/routine-link.js`), whose page
  is `website-intrain/r/index.html`; Plan > Paste a routine link reads them back.
- `garmin`: Settings → Watches → Garmin. `add-garmin.rb` is off by default in `mjh-ios.yml`.
  `bluetooth-central` stays in `App/Info.plist` (build 16 dropped it, build 17 restored it): the
  Vitruvian keeps an idle link for up to 10 minutes in the background (`VitruvianBLEPlugin.swift`).
  `garmin-contract.test.js` checks it is there.

Also from build 16: the workout cards and printouts say "MJH Training" and training.mjh.yoga
(`lib/card-draw.js` `drawBrand`/`SITE`, `lib/print-doc.js`); the onboarding and delete-account texts
name the app through `{0}` (`APP_NAME`); the watch's Health texts say MJH Training; Settings → About
links to the privacy policy and support pages (`brand.js` `PRIVACY_URL`, `SUPPORT_URL`, served from
`frontend/public/privacy/` and `frontend/public/support/`); `PrivacyInfo.xcprivacy` lists the data the
studio's server keeps (`~/mjh-training/app-store/privacy-labels.md`). The credits in About (built on
openGym, AGPL, Gym visual) stay.

## Known limits and open questions

- **Starting the workflow.** The fork's default branch is `main`, and `mjh-ios.yml` lives on
  `mjh` only. It may not be startable until it is on `main` too or `mjh` is the default branch
  (see "CI"). It also refuses any branch but `mjh` unless `any_branch` is ticked.
- **Entitlements at export.** The CI archive is unsigned, and `-exportArchive` takes entitlements
  from the archived signature. The script therefore ad-hoc signs each bundle with its entitlements
  before export, and checks the signed result after. This route has not been run yet. If the
  export still drops HealthKit or the App Group, the check stops the script before any upload.
  The fallback is a signed archive made in Xcode (Product → Archive with the same commit), or
  upstream's route (`finish-ipa.sh`, with profiles made by hand).
- **The media licence.** NOTICE.md: "A non-commercial fork of openGym may keep the unmodified
  180 px media together with this notice. A commercial fork, or any other use, needs its own
  licence from gymvisual.com." If MJH Training is part of paid coaching, it may count as
  commercial. Michael's call, before a public release.
- **AGPL and the App Store.** NOTICE.md's App Store exception is granted for "the openGym mobile
  application". Whether it covers a renamed fork is a question for upstream (or a lawyer). The
  fork's source is public (github.com/mjhfunctionalashtanga/mjh-training), which the AGPL asks
  for anyway.
- **Links through opengym.ch.** The app still writes NFC stickers (Core NFC, NFC Tag Reading
  entitlement). But a sticker holds `https://opengym.ch/nfc?...`, and on iPhone a tap reads it in
  the background and goes through opengym.ch to `opengym://nfc?...` (`NfcTagsPlugin.swift`,
  `lib/nfc.js`). **So stickers do not open MJH Training**: they open openGym if it is installed,
  or the opengym.ch page. Fixing this needs a page of our own, the applinks TODO above, and
  `TAG_HOST` pointed there. Shared routine links are fixed: `https://intrain.cc/r#...`, whose page
  opens `mjhtraining://r#...` (a Universal Link later needs `applinks:intrain.cc` and an
  apple-app-site-association file on intrain.cc for `/r` and `/r/`).
- **Animation packs.** `mjh-ios.yml` leaves the downloader extension out by default
  (`asset_downloader` off). In that run it also deletes `BAHasManagedAssetPacks` and
  `BAUsesAppleHosting` from the build's `App/Info.plist` (the committed file keeps them).
  `AnimationPacksPlugin.supported` is then false and Settings offers no pack downloads. With the
  box ticked, an iOS 26 phone would offer the 240 to 1080 px packs, and every download would fail,
  because MJH Training's app record has no packs.
- **Garmin.** The Garmin link talks to openGym's Connect IQ watch app (its store id and app id).
  It is built in (`garmin` on), but it is openGym's watch face, not ours.
- **The Siri and widget texts** listed under "App Intents" still say "openGym".
- **The TYC native sign-in** (`mjhtraining://auth`, docs/dev/tyc-signin.md) is not wired yet.
  When it is, `ASWebAuthenticationSession` with callback scheme `mjhtraining` needs no further
  Info.plist change.
