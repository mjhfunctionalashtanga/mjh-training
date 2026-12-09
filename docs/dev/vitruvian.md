# Vitruvian machine control (MJH Training fork)

The first, safe layer of driving a Vitruvian Trainer cable machine from the app. It is **off** and
cannot be reached except through one hidden, **read-only** test screen, and only in a build made with
`VITE_VITRUVIAN=1`. That screen connects over Web Bluetooth and shows telemetry; it cannot send a
load or a program: the transport refuses every frame but one harmless reset (see "Read-only session
1" below). The Capacitor transport is still a stub, and no screen drives a set, so this layer cannot
move a machine yet.

The protocol is reverse-engineered and unofficial. Vitruvian does not document, endorse or support
it, and a firmware update could change what these bytes mean without warning.

## What is built

All in `frontend/src/lib/vitruvian/`, TypeScript, pure, tested with vitest:

| File | What it does |
|---|---|
| `protocol.ts` | The command frames: the 96-byte program frame (Old School, Pump, TUT, TUT Beast, Eccentric Only), the 32-byte Echo frame, reset/release. Telemetry parsing: the sample (positions, loads, status bits) and the reps counters (24-byte and legacy). The builders refuse out-of-range values (RangeError) instead of encoding them. |
| `transport.ts` | The transport interface the safety layer talks to, an in-memory `FakeTransport` for tests, the **read-only** Web Bluetooth transport (`WebBluetoothReadOnlyTransport`, below) and a **stub** for a Capacitor BLE plugin (throws "not built yet"). |
| `readonly.ts` | The one door from the app: the gate (flag + Web Bluetooth + a fresh admin `/api/me`), the read-only link, the telemetry parsers and the session log. Exports no frame builder and no session. |
| `safety.ts` | The limits, the plan check, the confirmation words, and the stall rule. |
| `session.ts` | `VitruvianSession`: the state machine that applies the rules. |
| `flag.ts` | The build flag. |

### The safety rules, as code

1. **Nothing is sent without an explicit confirmation.** `prepareSet(plan)` checks the plan and
   builds the exact frame; it returns a frozen confirmation with the words
   `Ana · 10 kg per cable · Old School · 10 reps · Vee_A1. Go?` and sends nothing. `confirm(c)` is
   the coach's "Go" tap. `startSet(c)` sends only that stored frame, byte for byte. A confirmation
   is single use, expires after 60 s, and is voided by a newer `prepareSet`, by any stop, by a
   disconnect and by the app going to the background. A copy or a forged object is refused.
   Connecting sends nothing.
2. **STOP is always available.** `stop()` needs no confirmation and no state, never throws, and does
   not wait for a start in progress. It writes the release command. If the release does not get
   through (write fails, link down, or no answer within 1.5 s) it raises a `release-not-delivered`
   alarm and the state becomes `faulted` (or `disconnected`) instead of quietly looking fine. A stop
   during a start means the program frame is never sent, or, if it was already in flight, a second
   release follows it. "Delivered" only means the transport's write resolved; with
   write-without-response that proves the bytes left the phone, not that the cables let go.
3. **Release at the end of every set.** Every way a set ends goes through `stop()`: target reps
   reached, stall, deload flag, set too long (3 min), telemetry silent (3 s), app backgrounded, or a
   write failing mid-start.
4. **Auto-stop hooks.** `appBackgrounded()` stops a running set; `bindPageLifecycle(session)` calls it
   on `visibilitychange` (hidden), `pagehide` and `freeze`. On the phones it must also be called from
   Capacitor's App `pause` event once a real transport exists (TODO). A disconnect cannot release
   anything, because the link is gone: it raises `link-lost-during-set` and voids the confirmation.
5. **Hard caps.** Defaults: 40 kg per cable, a lifter's first set on a session at most 20 kg, at most
   +5 kg from that lifter's previous started set (drops are always fine), Echo eccentric at most
   100 %. They can be configured per session but never above the ceilings (100 kg per cable, 150 %
   eccentric, +20 kg step). The protocol builders also refuse anything over 100 kg, NaN or Infinity,
   reps outside 1..30, warm-up outside 1..3, and a rep count that would wrap into 0xFF ("no limit").
6. **Not allowed yet:** progression/regression (its meaning is unverified, see below), and Just Lift
   or AMRAP (no rep target, so the machine holds the load until told to stop).
7. **Command log.** Every command written or attempted is kept with time, lifter, weight and whether
   it was delivered, for incident review.

### The flag

`VITE_VITRUVIAN=1` at build time, like `VITE_DEMO` and `VITE_MOBILE`. It is deliberately not a
Settings → Modules switch: a module missing from a profile counts as on, and a person must never be
able to turn this on from the app. With the flag off, `new VitruvianSession(...)`,
`createVitruvianSession(...)` and both real transports throw `VitruvianDisabledError`.
`gate.test.js` fails if any file outside `lib/vitruvian` imports it, except the one allowed entry,
`views/VitruvianTest.jsx`, which may import only `readonly.ts`; it also checks that `readonly.ts`
exports no frame builder or session, and that `App.jsx` loads the screen lazily and only behind the
flag. `screen.test.jsx` proves the screen renders nothing with the flag off, for a non-admin, when
`/api/me` fails, and without Web Bluetooth.

## The read-only test screen

Address: `#/vitruvian-test` (hash routing), e.g. `https://<server>/#/vitruvian-test`. There is no menu
entry. It shows only when **all** of these hold:

1. the build was made with `VITE_VITRUVIAN=1` (otherwise Vite drops the screen from the bundle and
   the route does not exist);
2. the signed-in user is an admin: `App.jsx` registers the route only for a cached admin, and the
   screen then asks `/api/me` again and renders nothing unless the **server** answers
   `user.admin === true` (the cached user lives in localStorage and is not trusted). Any error, no
   answer or any other value: nothing. The server image is built with the flag on, so this check is
   what keeps clients out;
3. the browser has Web Bluetooth (Chrome or Edge on Android or desktop, over https).

No Bluetooth call is made before the Connect tap, and `openReadOnlyLink()` refuses to make a link
without the pass object that only a successful gate returns.

### What the read-only transport does

- `requestDevice` with name prefixes `Vee` and `Vitruvian` (Cable's web app) and the service
  `6e400001-…`; `gatt.connect()`; lists every characteristic in the service with its properties.
- Subscribes to the reps characteristic (`8308f2a6-…`) first, then, each on its own, to every other
  characteristic that notifies (as workoutmachineappfree does). Never the command characteristic.
  Subscribing writes the notification descriptor (CCCD), which is Bluetooth's own switch, not a
  command to the machine.
- Polls the sample (`90e991a6-…`) one read at a time with 100 ms after each read, and the
  property/diagnostic characteristic (`5fa538ec-…`) every 500 ms. Every GATT operation goes through
  one queue.
- **Writes: the allowlist is exactly one frame, `0A 00 00 00`** (`READONLY_WRITE_ALLOWLIST`, a frozen
  constant, compared byte for byte on a copy of the frame). Everything else, the 96-byte program
  frame, Echo, the LED "init preset", `50 00`, `03`/`05`, Cable's `00 00 00 00` heartbeat, is
  refused before any Bluetooth call: it throws `WriteRefusedError`, logs to the console, and the
  screen shows a red alarm. A `VitruvianSession` driven over this transport cannot start a set
  (tested). The reset is sent **only** if Michael ticks "Send release on stop" (then STOP sends it
  before disconnecting) or ticks "Allow the init command" and taps "Send init". Both boxes are off
  by default. UNVERIFIED: Cable's web app gets telemetry with no write at all, so init should not be
  needed; workoutmachineappfree sends this reset (plus the LED frame) on connect.
- Disconnect stops the polling, drops the listeners and calls `gatt.disconnect()`; it never throws.
  Leaving the screen or the page disconnects too, and sends nothing on the way out.

## What is a guess (UNVERIFIED)

The byte layouts below match **both** references and Cable's golden-byte tests; what is unverified
is how a real machine responds. Each item is also marked UNVERIFIED in the code.

| Question | What the code does now | Why it is a guess |
|---|---|---|
| Init on connect | Nothing sent on connect. `initFrame()` (`0A 00 00 00`) and `initPresetFrame()` (34 bytes) exist, tested against both references | The JS app sends `0A`, then the preset 50 ms later; Cable's Android app sends nothing. The "preset" is just the LED colour frame (pink, 0.4). |
| Which command releases the load | `0A 00 00 00` (reset) | Both apps send it to end a set. Cable's comments call `50 00` the "official" stop, but nothing sends it. |
| Start/stop `03` / `05` | Not used; kept for testing | Only Cable's protocol tester sends them. In both working apps, sending the mode frame is the start. |
| Reset before each set | Sent (reset, 50 ms, frame) | Cable's web app does; Cable's Android app does not. |
| Keep-alive / heartbeat | None | Cable's Android app polls every 500 ms and heartbeats every 2 s; the web app and the JS app do not. Without it the link might drop, which at least raises the disconnect alarm. |
| Progression | Refused (only 0) | Cable subtracts it from the base weight (so a negative value raises the load); the JS app does not. |
| What the machine does when the link drops mid-set | Alarm only | Neither reference documents it. |
| Position sign | Signed, s16 / 10 mm (Cable) | The JS app reads it unsigned and throws away small negative values. |
| Status bits | `0x8000` deload occurred (stops the set), `0x0040` deload warning, `0x0020` spotter | Read only by Cable's Android app, meanings from its log messages. |
| Write with or without response | Up to the transport | The references disagree. |
| A 96-byte frame in one write on iPhone | Assumed | iOS negotiates the MTU itself; check `maximumWriteValueLength`. |
| Warm-up reps | 3 by default, 1..3 | The JS app fixes 3; Cable's web app clamps 1..3. |
| The mode-profile numbers | Copied as captured | Their meaning is undocumented in both references. |
| Models and firmware | Not checked | Neither reference detects them. Cable says V-Form and Trainer+. |

## Read-only session 1 (the tablet at the machine)

Goal: first contact only. Connect, see the machine's name, watch the numbers while the handles are
moved by hand with **no load**, and bring back the log. Nothing in this build can put a load on.

**Before**
- [ ] On the Android tablet, open Chrome (not the installed app) at `https://<server>/#/vitruvian-test`,
      signed in as Michael (an admin). If the page goes to Home: not an admin, not a Vitruvian build,
      or Chrome has no Bluetooth (turn Bluetooth and Location on).
- [ ] Close Vitruvian's own app on every phone and tablet nearby (a machine takes one connection).
- [ ] On the machine: **no weight selected, no program, no Just Lift**. Handles racked.
- [ ] Stand clear of the cables' path. Leave both boxes ("Send release on stop", "Allow the init
      command") **unticked**.

**Connect**
- [ ] Tap Connect, pick the `Vee…` machine. Write down the name shown under "Device".
- [ ] Under "Characteristics", note the list (a photo is fine): UUIDs and their properties
      (read/write/writeWithoutResponse/notify).
- [ ] Without touching anything for 10 s: does "Cable sample" show bytes? Note the size (`28 B`?),
      the status value (`0x0000`?) and whether DELOAD/WARN/SPOTTER show with the handles racked.

**Move the handles (slowly, by hand, no load)**
- [ ] Pull handle A out slowly to about half a metre and let it back slowly. Watch the A position and
      load. Then the same with B. Which physical side is A?
- [ ] At full retraction: do positions go below 0 (small negatives, e.g. `-1.2 mm`)?
- [ ] Do a few slow "reps" with one handle: does anything appear under "Rep counters" (raw bytes,
      size, `up`/`down`, `romCount`/`setCount`)? Note whether the counters move with no program loaded.
- [ ] Watch "Other notifications": which UUIDs send anything, how often, how many bytes.

**Disconnect mid-move**
- [ ] With a handle pulled out, tap **STOP / Disconnect**. The screen says "Not connected". Note what
      the machine does (nothing is expected: there is no load). Let the handle back slowly.
- [ ] Connect again. Does it reconnect at once?

**Only if no sample data ever arrived**
- [ ] Tick "Allow the init command", tap "Send init" once (sends `0A 00 00 00`), wait 10 s. Did data
      start? Note it. Then untick.
- [ ] Optional, at the end: tick "Send release on stop", tap STOP once, note that nothing happened.

**Afterwards**
- [ ] Tap **Copy log** and paste it to us (if copying fails, use the text box that appears or
      **Download log**). Add: the machine model and firmware (from Vitruvian's own app), the tablet
      model, and anything the machine did (lights, sounds).

**What this session can settle** (from the UNVERIFIED table above)

| UNVERIFIED item | What session 1 shows |
|---|---|
| Status bits at rest | The status value with handles racked: is `0x8000` (deload) already set? |
| Position sign | Negative positions at full retraction, or never |
| Notification and sample sizes | `len` of every read and notify in the log (24-byte reps vs legacy, 28-byte sample) |
| Init on connect | Whether samples arrive with no write at all (expected, as in Cable's web app) |
| Rep counter behaviour | Whether the reps characteristic notifies with no program, and how `up`/`down`/`romCount`/`setCount` move |
| Write with or without response | The command characteristic's properties in the characteristic list |
| Keep-alive | Whether the link stays up for the whole session with no heartbeat writes |
| Other characteristics | Which of the extra notify UUIDs send data, and how often |

It cannot settle anything about loads, releases, modes or what the machine does with a load when
the link drops: those wait for the light-load checklist below, with a build that can send a set.

## Light-load test checklist (before this is ever switched on)

This can only be run once a transport that can send a set is built (the read-only one cannot). Run it on **each** machine in the gym, on
**each** phone type (iPhone and Android), with a build that has `VITE_VITRUVIAN=1` installed only on
Michael's own test device. Never on a client.

**Set-up**
- [ ] Michael is the lifter. A second person holds the phone and stands at the machine's own power
      switch, ready to turn it off.
- [ ] 5 kg per cable for every step. Handles in hand, standing, no bench or overhead exercise.
- [ ] Write down machine model, serial, firmware version (from Vitruvian's own app) and the advertised
      `Vee…` name. Check every machine advertises a different name.
- [ ] Check that using third-party software does not void the warranty, and that the gym's insurance
      covers it.

**Connect and confirm**
- [ ] Connect. Nothing happens on the machine, no load, no LED change. Then start a set: does it
      work without the JS app's init (`0A` + LED preset) on connect?
- [ ] Each phone: write with response and without; record which the machine accepts. On iPhone,
      log `maximumWriteValueLength` for both write types and check the 96-byte frame goes in one
      write.
- [ ] With the handles racked and no set running, read samples: is status bit `0x8000` (deload)
      already set? If so, the deload stop would end every set at its first sample; fix that first.
- [ ] Prepare a set; the confirmation names the right person, weight, mode, reps and machine.
      Without tapping Go, nothing happens on the machine.
- [ ] Let a confirmation sit 61 s, tap Go: it is refused, nothing happens.

**Release (the most important part)**
- [ ] Old School 5 kg, 3 reps: the load comes on, the reps count (warm-up first), and after the last
      rep the load lets go by itself. Note how fast.
- [ ] Start a set, press STOP mid-rep: the load lets go at once. Repeat at the top, the middle and the
      bottom of the rep.
- [ ] Press STOP with no set running: nothing bad happens.
- [ ] Run two sets in a row: after the `0A` between them, do the machine's rep counters
      (`romCount`, `setCount`) start again from 0? A stale count would end the next set at once.
- [ ] If `0A` ever fails to let go, try `50 00` (officialStopFrame) and record which one works.
- [ ] Start a set without the reset before it (a test build only), to settle whether the reset is
      needed.

**Auto-stops**
- [ ] Hold still halfway for 5 s after the warm-up: the set stops and the load lets go.
- [ ] Lock the phone mid-set: the load lets go. Switch to another app mid-set: same. Pull down the
      notification shade: record what happens.
- [ ] Walk the phone out of range mid-set (or turn Bluetooth off): the alarm shows. **Record exactly
      what the machine does with the load**, and how long it holds. This decides whether client use
      is possible at all.
- [ ] Leave the phone connected and idle for 10 minutes: does the link drop (keep-alive question)?
- [ ] Watch a sample with the handles fully retracted: do negative positions appear, and are they
      real (sign question)?

**Each mode, 5 kg, 3 reps**
- [ ] Old School, Pump, TUT, TUT Beast, Eccentric Only: the load feels like Vitruvian's own app at
      the same setting.
- [ ] Echo, Hard, eccentric 75 %: it adapts and lets go at the end.
- [ ] Two lifters taking turns on one machine: the weight switches with the person, and the
      first-set and step-up caps apply per person.

**Caps**
- [ ] A plan over the caps is refused before anything is sent (first set 21 kg, step +6 kg, 41 kg).

**Afterwards**
- [ ] Keep the command log of every test session.
- [ ] Only once every box is ticked, and the disconnect behaviour is known and acceptable, raise the
      question of switching the flag on for supervised sessions. Clients sign a waiver naming the
      software as unofficial and coach-supervised.

## Sources and licences

- `protocol.ts` and the stall rule in `safety.ts` are ported from
  [Cable-4-Vitruvian](https://github.com/NielsNotsmurf/Cable-4-Vitruvian) (`clean-ui/.../trainer/TrainerProtocol.kt`,
  `clean-ui/.../logic/FailureDetector.kt`), MIT, © Vitruvian Project Phoenix contributors and
  © 2026 Niels. The golden bytes in `protocol.test.js` come from its `TrainerProtocolTest.kt`. The
  set flow (reset, gap, frame, poll, reset in `finally`) follows its web app's
  `WebTrainerGateway.kt` `lift()`.
- [workoutmachineappfree](https://github.com/andokalled-spec/workoutmachineappfree) (no licence file; its author gave Michael permission) was used to cross-check
  the frames, the UUIDs and the stop command. No code was copied from it.
- Both are credited in NOTICE.md. Do not ship Cable's `exercise_dump*.json` or its vendor video links.
- Research notes: `mjh-training/notes/vitruvian-findings.md` (outside this repo).
