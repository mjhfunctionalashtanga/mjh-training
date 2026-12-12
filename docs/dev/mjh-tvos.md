# MJH Training on Apple TV (fork-only)

A native tvOS app (`tvos/`, SwiftUI + CoreBluetooth, no WebKit, no Capacitor) that drives a
Vitruvian trainer straight from the Apple TV, with the Siri Remote as the STOP button. It is a
port of [workoutmachineappfree](https://github.com/andokalled-spec/workoutmachineappfree) at
commit `99b047c2f1ed0b4aac0692b7fac52fbeacbd54bc`, the version Michael ran on his machine. That
project has no licence file; it is used with its author's permission and credited here and in
the app's code comments.

## What it does

- **Home:** Connect (scans for names starting `Vee` or `Vitruvian`), mode (Old School, Pump, TUT,
  TUT Beast, Eccentric Only, Echo), weight per cable with - / + in 0.5 kg steps, a rep target or
  Just Lift, the Echo level and eccentric %, Start.
- **Live:** a big rep count (warm-ups shown apart), one range bar per handle in % of the learned
  range, tempo (up / down seconds of the last rep), peak load, the set timer.
- **Remote:** Play/Pause is STOP at any moment (countdown, set, summary). Menu/Back is STOP and
  leave the screen. STOP is written before anything else queued (`VitruvianBLE.writeStopNow` drops
  the queued writes and sends the stop frame directly).
- **History:** every set is kept on the TV (the last 200), with where it was saved.
- **Routines:** when paired, the routines of the account with cable exercises or a stored
  `vitruvian` slot setting; Start runs each slot with its settings (clamped to the safety caps).
- **Coach mode** (Settings): the TV is paired as the coach; see "Coach mode" below.

Brand: accent `#e47b02`, the elephant icon. The layered App Icon, App Store icon and Top Shelf
images are generated from the 1024 px icon by `tvos/make-brand-assets.sh` (sips only, no new art).

## The port

`tvos/MJHTV/Core/VitruvianProtocol.swift`, `Telemetry.swift`, `SetSession.swift` and
`tvos/MJHTV/BLE/VitruvianBLE.swift`. References are workoutmachineappfree files at the pinned commit.

| What | Reference | Swift |
|---|---|---|
| UUIDs: NUS service `6e400001…`, command `6e400002…` written **with response**; monitor `90e991a6…`, property `5fa538ec…`, reps `8308f2a6…` and the other notify characteristics | `device.js` (constants, `connect`) | `VitruvianUUID` |
| Connect: `0A 00 00 00`, 50 ms, the 34-byte init preset | `protocol.js:4-46`, `device.js:252-267` | `SetSession.sendInit` |
| Start a set: the 96-byte program frame alone | `protocol.js:49-119`, `device.js:282-318`, `app.js:1196-1302` | `programFrame` |
| Mode profiles (Old School, Pump, TUT, TUT Beast, Eccentric Only) | `modes.js:87-169` | `modeProfile` |
| Echo frame (32 bytes) and the four levels | `protocol.js:122-168`, `modes.js:52-84`, `app.js:1339-1416`, `device.js:327-340` | `echoFrame`, `echoParams` |
| LED colour frames | `protocol.js:171-198`, `modes.js:172-236` | `colorFrame` |
| STOP: `0A 00 00 00` with response | `device.js:270-279` | `stopCommand` |
| Polling: monitor every 100 ms, property every 500 ms, one GATT queue | `device.js:385`, `422` | `VitruvianBLE` timers |
| Sample parsing (ticks, position and load per handle, bad positions keep the last good one) | `device.js:444-494` | `MonitorParser` |
| Rep counting (baseline, 3 warm-ups, working reps, top/bottom windows) | `app.js:995-1148` | `RepCounter` |
| Just Lift auto-stop (5 s near the bottom of a learned range) | `app.js:898-968` | `JustLiftAutoStop` |
| Target reps reached: polling stops, **nothing is written** | `app.js` completeWorkout | `SetSession.handleRep` |

**Golden tests: 181 frames.** `tvos/golden/dump-frames.mjs` runs the unmodified `protocol.js` and
`modes.js` in Node and writes `tvos/MJHTVTests/Fixtures/frames.json` (init, preset, program frames
for every mode over weights, reps, progression and Just Lift, Echo at every level, the colour
presets), each with the file:line it came from. `ProtocolGoldenTests` asserts the Swift builders
produce every one byte for byte. CI dumps them again from the reference at the pinned commit and
fails if they differ from the committed file.

One addition the reference does not have: the status word at byte 16 of a monitor sample. Bits
`0x8000` (deload occurred) and `0x0040` (deload warning) stop the set; `0x0020` (spotter) is
ignored. The meaning of these bits comes from other open-source clients and needs checking on
the machine (below).

## Safety

`tvos/MJHTV/Core/Safety.swift`, tested in `SessionTests` and `LogicTests`.

- The one ceiling is the protocol's own 100 kg per cable. No per-person cap, no cap setting and no
  first-set cap since 2026-12-11 (owner: "that cap and all caps like that go away"); a cap stored
  by an older build is ignored. The worst case counts progression: kg + |progression| x (reps + 3).
- Echo may be the first set on a device; its eccentric stays 0..150 %.
- A 3-2-1 countdown before the frame is sent; Play/Pause or Menu cancels it and nothing is written.
- STOP on: a warning status bit, 1.5 s without telemetry while loaded, the app leaving the
  foreground, a disconnect. After a reconnect a set is **never** resumed.
- Weight changes: the reference never changes weight mid-set, so the TV does not either. On the
  summary, + raises the **next** set by at most 2.5 kg per press, never above the cap.

## Saving sets

Without pairing the app works fully and keeps a local history.

Paired (Settings, Pair: a code from Settings, Account, "Pair the mobile
app" in the browser; `POST /api/pair/redeem`), the bearer token is kept in the Keychain and renewed
through `GET /api/me`. A set is saved with **`POST /api/workouts/append`** (this branch,
`api/workout-append.js`, `api/test/workout-append.test.js`).

Why a server route and not GET / PUT `/api/data` from the TV: the server stamps every record it
sees change by comparing `JSON.stringify` of the old and new record (`api/sync-stamps.js`). Swift's
JSONSerialization does not keep key order, so a round trip through the TV would look like a change
to every record and stamp them all, which could let the TV's copy win a later merge over a real
edit from the phone. The route instead files the set on the server, in the same document read,
and commits through the same `commitState` a PUT uses, with nothing awaited in between.

What is filed is what the web trainer (`frontend/src/lib/vitruvian/log-set.ts`) files for the same
set: one workout named "Vitruvian", one entry, one done set of the working reps at kg per cable x 2
(0 for Echo) in the profile's unit, the row marked `src: "vitruvian"` with the settings as `vit`,
the note `Vitruvian · Old School · 5 kg per cable · 18:28:00`. A test compares it key by key with
`log-workout.js`. Not done on the server: PR badges and the confirmed weights (`exWeights`), as for
every workout filed without the app. Idempotent by the set's id: a retry is never a second workout.
A profile with no synced document answers 409 and nothing is created from one set.

If the route is not on the server yet (404), or the network fails, the set waits on the TV (the
last 100) and is sent again later with the same id. The TV never falls back to a PUT.

## Coach mode

Michael's yes, 2026-12-09. Server side on `mjh`, contract `docs/dev/coach-tv.md`. The TV is paired
as the coach, shows a member picker (first names only), then that member's routines and their last
10 workouts (`GET /api/trainer/tv/members?today=`), and runs their cable exercises with each slot's
stored `vitruvian` settings (clamped to the TV's caps).

A finished set goes to the member (`POST /api/trainer/member/workouts`, idempotent by the workout
id) only when they turned on "My coach may log my workouts". Otherwise (403 `level`) it is saved to
the coach's own account and the TV says so. Weight as the web: `w` = kg per cable x 2 in the
member's unit; the per-cable settings and the peak ride in the set's `vitruvian` object. 409
`deleted` and 400 / 413 are never resent; 429, 503 and `not-synced` stay queued with the same id.
The TV reads only ids, first names, units, the consent and the plan: no measurements, photos, notes
or e-mails are kept or shown, whatever the server sends.

## Vertical TV

For a TV hung in portrait. An Apple TV only sends a landscape picture, so with **Settings, Screen,
Vertical TV** on, the app lays out its own portrait screens on a 1080 x 1920 canvas (the landscape
frame with its sides swapped) and turns the whole picture a quarter turn: **Rotate left** for a TV
turned clockwise (the default), **Rotate right** for one turned counter-clockwise. If the picture
comes out upside down, pick the other. Off by default; off, the app is exactly as before (one branch
in `RootView`, nothing wrapped). The setting is kept in UserDefaults under its own keys
(`mjhtv.verticalTV`, `mjhtv.verticalTurn`), not in `TVSettings`, so it is still on after a restart
(Single App Mode wakes into it) and settings saved by older builds decode unchanged.

- **Screens.** Home is one tall list: machine, member (coach mode), mode, weight per cable, target,
  reps, progression, Start, Routines, History, Settings. Members is a list of first names, then that
  member's routines. The live screen stacks a rep count as wide as the screen, the weight under it,
  tempo, peak, time and the two handles as horizontal bars. The countdown and the summary are drawn
  the same way. Files: `tvos/MJHTV/App/VerticalRoot.swift`, `VerticalScreens.swift`,
  `tvos/MJHTV/Core/VerticalTV.swift`.
- **The remote.** Under a rotated picture the system focus engine would look for the next button in
  the panel's own landscape space, so "up" would jump sideways on the wall. Vertical mode therefore
  has **one focusable view** (the whole screen) and draws its own highlight: `onMoveCommand` (clicks
  and swipes) steps through the rows (`VerticalFocus`), up/down between rows, left/right change the
  value of a row with arrows. The rows are laid out in the portrait screen the person sees and the
  remote's directions are the person's, so "up" is the row drawn above in either turn and no
  direction is swapped. Select runs the highlighted row. `RemoteRouter` is the table for every press,
  in both modes.
- **STOP.** Play/Pause is STOP on every vertical screen (the one focused view always receives it),
  through `RemoteStop.playPause`, the same handler the landscape live screen uses: a countdown is
  cancelled and the stop frame goes out first. Menu on the live screen is STOP and leave; elsewhere it
  goes back one screen, and from Home it leaves the app as tvOS expects.
- **Not in vertical mode:** pairing (the tvOS keyboard and alerts are not rotated). Pair with Vertical
  TV off, then turn it on.
- **Tests:** `VerticalTVTests` (older settings keep their values, the setting survives a restart,
  rotation and canvas, the landscape routing unchanged, "up" is the row above in both turns,
  left/right only on value rows, Menu, and Play/Pause STOP in idle, countdown, running and finished,
  in landscape and both turns, against the fake link).
- **On the real TV, with it on:** Play/Pause once during the countdown and once during a set before
  trusting it (the tests prove the handler, only the TV proves the press arrives), and that swipes
  move the highlight up and down as you see it.

## Bundle id

`tvos/MJHTV.xcconfig`: `MJH_TV_BUNDLE_ID = yoga.mjh.training`, team `44L5J9BK78`.

- **`yoga.mjh.training` (the default): universal purchase.** The same app record as the iPhone
  app gets a tvOS platform. One App Store page, one TestFlight group, one set of reviews; anyone
  with the iPhone app sees it on their TV. Build numbers are shared across the two platforms per
  version, so pick numbers neither has used.
- **`yoga.mjh.training.tv`: a separate app.** Its own record, name, review and release timing. Use
  it if the TV app should ship (or be pulled) independently of the iPhone app. Change the one
  line in the xcconfig and create the record in App Store Connect.

## First session (on the real TV)

1. 5 kg per cable (the app enforces it for the first set anyway), **Old School**, 5 reps.
2. Handles in your hands before Start, standing in position.
3. The Siri Remote in one hand: Play/Pause is STOP. Try it once during the countdown and once
   during the set before trusting it.
4. Watch the first set end on its own at the target and check the machine releases the load.
5. Only then: higher weights, other modes, Just Lift, then Echo.
6. With Vertical TV on (a TV hung in portrait): repeat 3 on the vertical screens, Play/Pause in the
   countdown and during the set, before trusting it.

## One-time Apple setup

1. App Store Connect: on the MJH Training app record, add the **tvOS** platform (App Information,
   "+" next to the platforms) for the universal purchase. For `.tv`, create a new app record.
2. The Bluetooth usage text is in the app (`NSBluetoothAlwaysUsageDescription`, `tvos/project.yml`);
   App Review reads it. No entitlement or capability is needed for Bluetooth on tvOS.
3. tvOS screenshots (1920x1080) and the App Store icon (in the archive) for the listing.
4. Export compliance: `ITSAppUsesNonExemptEncryption` is `false` (HTTPS only).

## CI, sign and upload

- `.github/workflows/mjh-tvos.yml`, run by hand:
  `gh workflow run mjh-tvos.yml --ref mjh-tvos -f runner=macos-26` (or `macos-15` if macos-26 does
  not start). It re-dumps and compares the golden frames, generates the project with XcodeGen,
  runs the unit tests on an Apple TV simulator, archives an **unsigned** Release build
  (`CODE_SIGNING_ALLOWED=NO`), checks it (bundle id, appletvos, Bluetooth text, icons, Top Shelf)
  and uploads the zipped `.xcarchive` (kept 7 days).
- On Michael's Mac: `scripts/tvos/mjh-tvos-export.sh <mjh-tvos-archive.zip> --build N [--upload]`,
  with `ASC_KEY_ID`, `ASC_ISSUER_ID`, `ASC_KEY_PATH` as for the iPhone script. It checks the bundle
  id against the xcconfig, exports for App Store Connect with automatic signing and uploads with
  `altool -t appletvos` only with `--upload`.

## Only the real TV and machine can tell

- That the TV finds and connects to the machine by name, and the writes are accepted from tvOS
  (the write length the TV reports is logged at connect; the program frame is 96 bytes).
- How quickly the machine releases the load on STOP from the remote.
- The status bits at rest and under load (a false warning would stop every set).
- What the machine does when the Bluetooth link drops mid-set (the TV stops and never resumes;
  the machine's own behaviour is unknown).
- The remote's buttons on the live screen, and that Echo feels right.

## Files

`tvos/project.yml` (XcodeGen), `tvos/MJHTV.xcconfig`, `tvos/MJHTV/` (app), `tvos/MJHTVTests/`
(golden, session and logic tests), `tvos/golden/dump-frames.mjs`, `tvos/make-brand-assets.sh`,
`scripts/tvos/mjh-tvos-export.sh`, `.github/workflows/mjh-tvos.yml`, `api/workout-append.js`; Vertical TV in
`tvos/MJHTV/Core/VerticalTV.swift`, `tvos/MJHTV/App/VerticalRoot.swift`, `tvos/MJHTV/App/VerticalScreens.swift`.
