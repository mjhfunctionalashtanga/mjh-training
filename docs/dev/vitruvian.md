# Vitruvian machine control (MJH Training fork)

Driving a Vitruvian Trainer cable machine from the app. It is **off** in every build but one made
with `VITE_VITRUVIAN=1`. There, since 2026-12-12 ("Who may use it" below), **everyone** using the app
reaches the trainer, with or without a server account, in a browser with Web Bluetooth or in the
MJH iPhone app, after a one-time safety screen. Two screens:

- the **read-only test screen** (`#/vitruvian-test`), admins only: telemetry only, the transport
  refuses every frame but one harmless reset ("Read-only session 1" below);
- the **trainer** (`#/vitruvian`, the Vitruvian trainer card on Home; in a browser also Settings → Account → Vitruvian trainer): picks a mode and a
  weight, starts a set after a 3-2-1 countdown, counts reps live, STOP unloads, and the finished
  set lands in the workout history ("The trainer" below). Before the first loaded set, go through
  "First loaded set" below.

The trainer runs in Chrome or Edge (Mac, Windows, Android) over Web Bluetooth, and in the MJH
Training **iPhone app** over a native CoreBluetooth plugin ("iPhone" below). Not in Safari, and not
in the Android app (its WebView has no Web Bluetooth and no plugin is written).

The protocol is reverse-engineered and unofficial. Vitruvian does not document, endorse or support
it, and a firmware update could change what these bytes mean without warning.

## What is built

All in `frontend/src/lib/vitruvian/`, TypeScript, pure, tested with vitest:

| File | What it does |
|---|---|
| `protocol.ts` | The command frames: the 96-byte program frame (Old School, Pump, TUT, TUT Beast, Eccentric Only), the 32-byte Echo frame, reset/release. Telemetry parsing: the sample (positions, loads, status bits) and the reps counters (24-byte and legacy). The builders refuse out-of-range values (RangeError) instead of encoding them. |
| `transport.ts` | The transport interface the safety layer talks to, an in-memory `FakeTransport` for tests and the **read-only** Web Bluetooth transport (`WebBluetoothReadOnlyTransport`, below). The Capacitor link is `capacitor-transport.ts` ("iPhone" below). |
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
   reached, stall, deload flag, set too long (3 min), telemetry silent (3 s), app backgrounded, a
   write failing mid-start, and for an open Just Lift set the handles left at the bottom. A set
   ending on its own never lets go at the top of a rep ("Where a set ends" below).
4. **Auto-stop hooks.** `appBackgrounded()` stops a running set; `bindPageLifecycle(session)` calls it
   on `visibilitychange` (hidden), `pagehide` and `freeze`. On the iPhone the native plugin also
   writes the release itself when the app resigns active or goes to the background ("iPhone"
   below), since the page may be asleep by then. A disconnect cannot release
   anything, because the link is gone: it raises `link-lost-during-set` and voids the confirmation.
5. **The protocol maximum, and no per-person caps.** The one ceiling on weight is the protocol's
   own, 100 kg per cable (`PROTOCOL_LIMITS.maxKgPerCable`, `MAX_KG_PER_CABLE` in `control.ts`).
   The owner removed every per-person cap on 2026-12-11 ("that cap and all caps like that go
   away"): the admin "Weight cap per cable" setting (default 15 kg), the 15 kg for members and
   friends, the 5 kg first set per person per machine (and with it "Echo may not be a first set"),
   and the +5 kg step-up between a lifter's sets. Still enforced: STOP, release verification, the
   protocol range checks below, Echo eccentric at most 150 %, progression within ±3 (and only 0 for
   now), and the +2.5 kg step for a weight change DURING a set (a load change under the hands, not
   a cap). A cap stored by an older build (`capKg` in `mjh_vitruvian_trainer_v1`) is ignored. The
   session's limits can be set lower per session (tests do) but never above the ceilings (100 kg
   per cable, 150 % eccentric). The trainer's sessions allow Echo eccentric up to 150 % (`ECHO_ECC_MAX`,
   the protocol's own top) for everyone, admins and members alike (owner, 2026-12-11); above 100 %
   the screen warns that the way down is heavier than the way up. A new Echo set starts at 100 % (`ECHO_ECC_DEFAULT`, owner 2026-12-11; was 75), as does the tvOS app (`SetPlan.default`). The protocol builders also refuse anything over 100 kg, NaN or Infinity,
   reps outside 1..30, warm-up outside 1..3, and a rep count that would wrap into 0xFF ("no limit").
   0xFF itself is sent only for an open set, asked for explicitly (`SetPlan.open`); a missing or 0
   rep count is refused, never read as "no limit".
6. **Not allowed yet:** progression/regression (its meaning is unverified, see below). The
   machine's own Just Lift mode (no rep target) runs only from a Quick set with "No limit" (its
   Start set, or Auto's grab in Quick: "Auto" below) ("Just Lift" below), and the session ends it.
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
  Leaving the screen or the page disconnects too, and sends nothing on the way out (the read-only
  screen; the trainer keeps its link, "Staying connected").

## The trainer (machine control)

**The reference.** On 12-09 Michael ran workoutmachineappfree, unmodified, in Chrome on his Mac
against his own machine (`Vee_0000BC2C_1A519140`), Echo included, and it worked. So where the two
references differ, the trainer copies **workoutmachineappfree** exactly, and the Cable difference
is noted below.

| File | What it does |
|---|---|
| `control-transport.ts` | `WebBluetoothControlTransport`: the link that may load the cables. Connects like `device.js`, subscribes to every notifier, polls the sample (~100 ms) and the property characteristic (500 ms, the keep-alive `device.js:385` runs during every set) one read at a time, writes **with response** (`device.js:221-234`; his `6e400002` is write-with-response). Writes only trainer frames: the reset, the init preset, a 96-byte program frame within 100 kg per cable and without progression, a 32-byte Echo frame; anything else (LED colours, `50 00`, `03`/`05`, `00 00 00 00`) is refused before any Bluetooth call. `writeUrgent` is the STOP lane. |
| `control.ts` | The one door for the trainer screen: the gate (flag + Bluetooth), the role for acting for others and its re-check, the safety-notes acceptance, the record of which machines and people ran a set, the link and the session with the trainer's limits, `trainerPlan` (calibration reps pinned to 3, progression to 0, over 100 kg refused). Exports no frame builder and no session class. |
| `reps.ts` | Rep counting from the positions (below). |
| `log-set.ts` | A finished set as a `log_workout` description, and the `src: 'vitruvian'` marker. |
| `settings-shape.ts` | The shared settings JSON ("Shared settings shape" below). Pure data. |
| `views/VitruvianTrainer.jsx` | The screen. |
| `components/VitruvianMachine.jsx` | The machine hook the screen and the workout panel share: link, session, countdown, STOP and keys, lifecycle, gate re-check. The only file outside the folder that starts a set (`gate.test.js`). |
| `components/VitruvianWorkoutPanel.jsx` | The machine panel inside a workout ("In the workout" below). |

**Sequences** (workoutmachineappfree):

| When | Sent | Reference | Cable differs |
|---|---|---|---|
| Connect | `0A 00 00 00`, 50 ms, the 34-byte init preset (the LED frame, pink 0.4) | `device.js:252-267` sendInit, called by `app.js:1164` | Cable's Android app sends nothing ("official app doesn't use 0x0A"); its web app sends nothing. |
| Start a set | the mode frame alone | `device.js:282-345` startProgram / startEcho | Cable's web app sends `0A 00 00 00`, 50 ms, then the frame (`WebTrainerGateway.kt:506-512`). Kept as the `resetBeforeStart` option, off. |
| Stop | `0A 00 00 00` with response | `device.js:270-279` sendStopCommand | Same in both Cable apps (`WebTrainerGateway.kt:569`). |
| During a set | sample poll 100 ms, property read 500 ms | `device.js:385`, `422` | Cable's Android app also heartbeats every 2 s (reads the command characteristic, else writes `00 00 00 00`); not copied (not in either web app). |
| Weight change during a set | reset, 50 ms, the same frame at the new weight, during the warm-up only, +2.5 kg per step at most | `WebTrainerGateway.kt:519` (workoutmachineappfree has no mid-set change) | |

**Modes.** Every frame the trainer sends matches workoutmachineappfree's own builders byte for byte
(run unmodified in Node, hex quoted in `protocol.test.js`, "the trainer frames match
workoutmachineappfree"), at warm-up 3 (`app.js:1261`, `1350`) and progression 0, and Cable's
goldens where they overlap:

| Mode | workoutmachineappfree | Cable `TrainerProtocolTest.kt` |
|---|---|---|
| Old School | `protocol.js:49-119` + `modes.js:92-105`, effective kg `app.js:1242` | line 18 |
| Pump | `protocol.js:49-119` + `modes.js:107-120` | line 22 |
| TUT | `protocol.js:49-119` + `modes.js:122-135` | line 26 |
| Eccentric Only | `protocol.js:49-119` + `modes.js:152-165` | line 34 |
| Echo (all four levels) | `protocol.js:122-168` + `modes.js:52-84` | lines 46, 49, 52, 55 |

TUT Beast matches too (`modes.js:137-150`, line 30) but is not offered yet. Progression is not
offered. The machine's Just Lift frame (rep byte 0xFF) runs only for an open Just Lift set; it
matches Cable's golden `TrainerProtocolTest.kt:21` byte for byte (`set-end.test.js`, the trainer test).

**Safety rules and their tests** (`control-session.test.js` over the fake Bluetooth helper, and the
screen's `VitruvianTrainer.test.jsx`):

| Rule | How it works | Tested by |
|---|---|---|
| STOP always works, at once | A compact red pill in the bottom-right corner (owner, 2026-12-11: the full-width bar "is using all that real estate"; at least 48 pt high, 96 pt wide), shown from the moment Connect is tapped, while connecting, connected or reconnecting, and during a countdown or a set; a link that drops mid-set keeps it until the next Connect; hidden with no link at all ("STOP doesn't do much anyway. The Vitruvian isn't even connected"). Above the sheets (z 160; while it shows, the sheets, the circuit player and the toast stand above it, and the page keeps room below its last control); it acts on `pointerdown` (`StopButton`), swallows the click after it, and the edge swipe-back never claims it; space and Escape too (keydown captured, a held key stops once, space never clicks a focused button while loaded). It goes through `writeUrgent`: not behind the queue, retried every 20 ms while Chrome says "operation already in progress", queued reads wait for it. A stop during a start is followed by a second release. | "STOP is a priority path" (program write held, sample read hung, strict per-characteristic busy), screen: button, space, Escape |
| Weight per cable | The protocol's maximum, 100 kg per cable, for everyone; no setting and no per-person cap (owner, 2026-12-11). Refused in `trainerPlan` (`over-max`) and again in `prepareSet` before any frame is encoded; the link refuses a frame over 100 kg again. The + button goes off at 100 kg (220 lb). | "the one ceiling: the protocol maximum" |
| First set ever on a machine | No limit of its own since 2026-12-11 (it was 5 kg per cable, Echo refused). Who has lifted on which machine is still recorded (`lifters`), guests never. | "a first set on a new machine, by a new person" |
| Never auto-start | Start checks the plan, then a cancellable 3-2-1; only its end confirms and sends. **Auto** (below, owner 2026-12-12) is the one exception, and only inside a plan after a set that ended normally: the next set's frame waits for the app to see the handles lifted (`grab.ts`), the same safety model as Just Lift; STOP, space, Escape, voice "stop", the page hidden, leaving, Disconnect and any fault end it. STOP, space and Escape cancel it. "Start set" said aloud (a setting, off by default, "Voice"; also a quick Voice switch beside Start under the camera) goes through the same start and checks, only when connected and idle, and then sends at once with the start cue instead of the 3-2-1 (owner, 2026-12-11: he is in position when he says it). The start cue (owner, 2026-12-12, build 19: "Form check: 3, then 2, then 1, then … Go and started the count"): with Voice, every path (after a tap's silent 3-2-1, a voice start, Auto's grab) says "Form check, 3" as the frame goes out, the calibration reps count down "2", "1", "Go!" comes as the working reps begin, then the count (`rep-cues.ts` `startPhrase`, `phraseFor`); with Tones, a voice start or a grab gets two soft low beeps (`FORM_CHECK_TONES`), the calibration reps soft beeps, the start tone (`GO_TONES`) where Voice says "Go!", then the rep beeps, never a word; Off says and plays nothing. Auto keeps its on-screen "Go". A tap always counts down. With the camera on, Start set sits right under the picture. | screen: countdown, cancel, "voice start and stop" |
| Leaving | Page hidden (tab switch, lock) or the screen left: a set or a countdown stops at once, the link is kept (owner, 2026-12-12; "Staying connected"); 10 minutes hidden, the page frozen or closed, sign-out or Disconnect let it go (`bindKeptLifecycle`, `shutdown`). A Bluetooth drop: alarm, the set is over. A reconnect makes a new session: idle, nothing resumes. | "leaving", screen: hidden, unmount |
| Echo load | Echo sets its load itself, so the screen shows the machine's measured load (the cable carrying more, `LiveStats.loadKg`, u16/100 kg) big, per cable in the lifter's unit, with the last rep's peak and the set's best (owner, 2026-12-11). The camera overlay and the TV show it in place of the set weight; the TV at most once a second. The set is logged with its peak and mean load while loaded (`SetResult.avgKg`, samples of 0.5 kg or more): in the note, and on the row as `vitLoad: { peak, avg, unit }`. | session: "the measured load"; screen: "Echo: the load the machine measures" |
| Cable bars | During a set, a thin bar on each side (left cable left, right cable right) of the lift view, the camera picture and the TV, filled from the bottom with how far that cable is out (owner, 2026-12-11: "so you know to stay within the safety reps"). The 3 Form check reps' range is shaded as a band that builds up while it is learned, then is frozen with ticks at its ends; the fill is neutral inside it, green at the top, amber past the top or below the bottom. The band is the machine's own learned range (the 24-byte reps notification's rangeTop/rangeBottom) when it reports one that fits the positions seen; its unit is unverified, so otherwise it is the trainer's own: each cable's travel in the form check (`cable-bars.ts`). Drawn from refs once an animation frame, never a React render per reading; the TV gets it at most every 100 ms (`TrainerTVCableBar`). | `cable-bars.test.js`; screen: "the cable bars" |
| Trainer settings | The header's gear opens one sheet with every setting (owner, 2026-12-11): voice entry, rep sounds, voice start and stop, the camera's recording sound, Vertical TV. The gear is off during a countdown or a set, and a set that starts (voice) closes the sheet, so it never covers STOP. | screen: "trainer settings" |
| Safety screen | Before the first Connect on a device, the trainer shows a one-time safety screen instead of the screen (the workout panel shows it as its card): start light; STOP is the red button, Space or Esc, or say "stop" if voice is on (spoken stop is off by default; build 19 says so), and the machine lets go if you hold still; leaving the screen releases the weight; keep clear of the cables and check the anchor; "MJH Training isn't made by or affiliated with Vitruvian. Use at your own risk."; **I understand**. Kept on the device (`mjh_vitruvian_safety_v1`) and on the profile (`S.vitSafetyAt`, synced like any setting, so another device of the account does not ask again). The machine hook's `connect` refuses until then (owner, 2026-12-12). | screen: "the one-time safety notes", "accepted on another device"; panel: "the one-time safety notes come first" |
| The server never stops a set | Since 2026-12-12 the server's answer gates nothing about driving the machine. On a paired account `/api/me` is asked again every 30 s and when the page comes back (`gateCheck`), only to move the role for **acting for others** (below): an admin demoted drops coach mode; a 401/403 (the account revoked or deleted) drops coach mode and logging for others at once (the tools refuse at call time too), and the screen draws again; the set, the countdown and the link carry on. No answer (the network, a timeout, a 5xx, a proxy's page during a redeploy, Cloudflare Access) changes nothing (owner, 2026-12-11: a redeploy mid-set used to stop the set). An unpaired phone is never asked. After a 401 the store stops syncing to that server by itself (the sync status says so); your own sets stay in the log on the device. Sets for someone else that meet no answer, or no role for now (the first `/api/me` unanswered, the role taken away or a 401 since), wait in an outbox kept on the device and go again with the same id once it is back: never dropped (the tools refuse with no HTTP status, which the outbox reads as "not now"). | "the re-check never ends a set", "a kept set when the trainer opens with the server away", "a 401 while a member's set waits", "who may do what", screen: "the server away mid-set", "losing the admin answer mid-set", "the account refused (a 401) while training", "a 401", "a crash during a set" |
| Set to set | No step-up limit between sets (owner, 2026-12-11); a reconnect starts fresh. | "no step-up limit between sets" |
| Live weight changes | During the calibration (warm-up) reps only, at most +2.5 kg per step, never over 100 kg per cable. Lowering is always allowed. | "weight changes during a set" |
| Status bits | DELOAD (`0x8000`), WARN (`0x0040`), SPOTTER (`0x0020`): any one stops the set, the alarm names it. | "status bits and telemetry" |
| Telemetry | No sample or rep notification for 1.5 s while loaded: alarm and stop. | same |

**Reps.** The machine sent no rep notifications with no program loaded (session 1), so the session
counts from the positions too: the range is learned from the first rep (as Cable's
`RepCounterFromMachine.kt` keeps per-rep top and bottom positions; Cable then counts from the
machine's counters), then a rep is the handle going above 65 % of that range and back under 30 %
(hysteresis), counted on the way down. The first 3 are the machine's calibration reps
(`warmupReps` in the protocol); the target is working reps.
When the machine does notify (24-byte format: `romCount` warm-ups, `setCount` working), its numbers
win from then on. Legacy firmware (6-byte notifications) is counted on the **bottom** counter
(u16[2], rep complete), warm-ups first, as workoutmachineappfree does (`app.js:1070-1141`); it was
counted on the top counter (as Cable does), which put the count, the cue and the release at the top.

**The counter** (owner, 2026-12-11) shows completed reps, from 0: "Form check 0/3", 1/3, 2/3, 3/3
during the calibration reps, then "Reps 0/10" up to "10/10"; an open set shows "Reps 7" with no
target. The big number is the count of the phase the lifter is in (`RepCounter` in
`components/VitruvianMachine.jsx`, shared by the trainer and the workout panel). One line at a
time: the form check while calibrating, then only the reps. **Build 15 kept "Form check 3/3" on**
beside the reps for the whole set (owner, 2026-12-12: "It says form check the whole time"): the line
showed both. Now it shows one, and a working rep counted ends the calibration whatever the warm-up
count says (`session.ts` `calibrating`, `lift-camera.ts` `countParts`), so a machine `romCount` that
stops short cannot leave it on, nor keep the live weight buttons and their "During the calibration
reps only" hint.

**Where a set ends** (owner field report, build 7, 2026-12-11: "I felt like the weight went off
from the wrong part. Like 'last one' gets said as the finished. I found myself always doing one
more."). A rep is counted when it is done: at the bottom counter (legacy), at `setCount` (24-byte;
Cable-A's `RepCounterFromMachine.kt` shows a rep "pending" at the top and confirms it at the
bottom), or below 30 % of the range on the way down (positions). When the target is in, the
session does not release at once: it waits for the handles in the bottom band (5 % of the learned
range, workoutmachineappfree's bottom zone `app.js:919-930`) and releases there, or 3 s after the
last rep at the latest (`COMPLETE_GRACE_MS`, a slow eccentric or an unknown range). The machine
finishes a counted set at the bottom of the last rep on its own ("the machine thinks the set isn't
finished until the bottom of the final rep", `app.js:1066`), so the two agree. The cues:
"Two more" in place of the count of rep N-2, **"Last one"** in place of rep N-1's ("One more"
was heard during rep N as "one more after this"), nothing on rep N, and "Done" (or the finish
tones) only from the finished set, with the release delivered. **Since 2026-12-17** (owner: "I also
want it to say 'last one' before the next one sooner") "Two more" and "Last one" are said at the
TOP of rep N-2 and rep N-1, where the handle turns to come back (`coach-cues.ts` 'top' event,
`rep-cues.ts` `earlyPhraseFor`): "Last one" is heard during rep N-1's return, before the last rep
starts, instead of near the bottom as rep N begins. Their counts then say nothing. A rep whose top
was not seen (no range learned from the Form check) falls back to the old timing at the count; each
is said once. The last-rep tone moved the same way (`earlyToneFor`). `set-end.test.js` walks
calibration 1..3 and working 1..10 for each source (the fallback path); `rep-cues.test.js` the
early path; the workout panel test walks the screen's counter and cues rep by rep.
**Since 2026-12-18** (owner: "It said the number at the bottom, and I think it should say the number
at the top. Maybe we should have the option") the count has a choice, "Say the count" (`S.vitCountAt`,
synced; the trainer settings under Rep sounds and Coach settings, Coaching defaults): **At the top**
(the default) says every working rep's number at its top too (`earlyPhraseFor(counted, target,
'top')`), "Two more" / "Last one" where they were, nothing for the last rep; **At the bottom** is the
timing above. A rep with no top seen still says its number at the bottom, once. Tones follow it (the
rep beep at the top). The Form check "3, 2, 1", "Go!" and "Done" do not move. UNVERIFIED at the machine.

**STOP, field report 2026-12-11** ("the stop button doesn't really work", "did nothing as far as I
could tell"). Found and fixed:

- **Two releases at once froze the page.** Both control links kept ONE urgent gate and, when a
  release finished, put back "the gate before me". Two releases that finished in order (a double tap,
  Space held down and repeating, the second release after a stop during a start, a STOP meeting the
  set's own end) left the first one's settled gate behind, and the queue's `while (gate) await gate`
  spun in microtasks forever: no render, no timer, no further STOP. The links now keep a set of the
  urgent writes under way (`stop.test.js`, both links).
- **A silent no-op.** The hook's `stop()` sent nothing when it had no session or thought the link
  down. Now: the session's stop (which alarms when it cannot send), else the release straight down the
  link, else the "did not reach the machine" alarm.
- **Retries.** The session's release is tried again 50 ms after a failed write, and another goes out
  beside one with no answer after 300 ms (`RELEASE_RETRY_MS`), until the 1.5 s release timeout. Once
  one landed, the samples the link keeps pushing must show the cables let go (each under half the set's
  weight, 1 kg at least) within 300 ms, else the release is sent again, twice at most
  (`RELEASE_CONFIRM_TRIES`), each resend followed by the **soft stop `50 00`** (`softStopFollowUp`),
  never once the next set is armed (Start tapped), and only after a stop that may have been loaded (a
  set running or a frame on its way; a cancelled 3-2-1 sends the one release). What a released machine
  reads is UNVERIFIED, and so is `50 00` on his firmware: it only ever FOLLOWS `0A 00 00 00`, goes only
  through the STOP lane (`writeUrgent` takes exactly those two frames; the plain lane still refuses
  `50 00`), and a link without a STOP lane sends no `50 00` at all. To confirm on the machine with
  Michael watching, at a light weight.
- **The touch.** STOP acts on `pointerdown`; the "Space or Esc" hint never shows on a touch screen.

The bytes stay `0A 00 00 00`, with response: workoutmachineappfree `device.js:270-279`; Cable
`BleRepositoryImpl.kt:708-735`; and VitruvianProjectPhoenix (the community app Michael uses, read at
`df49d338`) `BleRepositoryImpl.kt:708-743` stopWorkout, "Previous 0x50/0x05 approach did not halt the
session". Phoenix MP (the current app) sends it with response through its queue. `50 00` is the soft stop:
Phoenix once described it as "releases tension and clears the blinking red light fault state"
(dropped since nothing called it), and smart-fitness stops with it (without response). No reference
has a stronger unload than `0A`; `50 00` is the follow-up above.

**Pounds** (owner, 2026-12-11: "The weights are in kg, can we get them in pounds"). The screens
showed kg whatever the profile said (the lifter's `S.unit` reached only the coach endpoints). Now
`lib/vitruvian/units.ts` converts at the edge: an lb lifter (you and your guests: `S.unit`; a member or
a friend: their own) sees lb in the steppers (1 lb steps, at least 2 lb; 5 lb during the calibration
reps, never more than 2.5 kg up), the live weight, "Last", the camera overlay and the TV. The kg sent is that many pounds exactly; the
maximum stays kg and is shown floored (100 kg is 220 lb), and a stepped weight is clamped to it in kg,
so no rounding ever passes it. A planned weight (a routine slot, a class, a member's plan, the starting weight) loads as the whole pound at or under it (12.5 kg shows 27 lb), never above the plan. The shared settings shape keeps 0.5 kg steps (the api's copy checks it too), so a
saved setting takes the nearest 0.5 kg (and can come back a pound lower); the logged weight is exact. `units.test.js`, the trainer's and
the panel's "an lb profile".

**Calibration reps are always 3 (SAFETY, owner, 2026-12-11).** TestFlight build 5 made them a
setting (1, 2 or 3, `S.vitWarmupReps`). The program frame carries only working + calibration at
0x04 (0x05 and 0x06 are a constant 3), and the machine does 3 calibration reps whatever the frame
says: with 1, a 10-rep Old School set was sent 11, and the machine let go of the weight after the
8th working rep. Echo with 1 at 0x04 did not run for him (build 3, with 3, did). So `checkPlan`
(`safety.ts` `MACHINE_WARMUP_REPS`) puts 3 in every frame and every count whatever a plan carries,
the setting is gone from the screen, and a stored `S.vitWarmupReps` is ignored. The regression
tests: `capacitor-transport.test.js` "calibration reps" (a simulated machine that always does 3),
`safety.test.js`, the trainer and workout-panel tests (a stored 1 still sends 3). The screen shows each handle's place in its range as a %, never a length: the
position unit is unknown (a ~2.7 m pull read 141.5).

**Logging.** A set that ends complete, by STOP or on a stall, with at least one working rep, is
filed with `buildLoggedWorkout` + `appendLoggedWorkout` (as the typed-workout sheet does): one
workout "Vitruvian", the chosen exercise (default: cable seated row, `0861`), weight = kg per cable
× 2, in the profile's unit (exact to the tenth: 33 lb per cable logs 66 lb), the working reps, a note with the mode, the weight per cable in that unit and the set's time.
A set ended by a safety stop offers "Log these reps" instead. Echo logs weight 0.

**Quick · Solo · Group** (owner, 2026-12-11, his names). Three buttons at the top replace Start
Lifting / Load a Class; the last one chosen is kept (`mjh_vitruvian_way_v1`), and a set, its
countdown or a session keeps its view (the other two are off). **Quick** is Just Lift (below): no
exercise row, no plan, Start set runs it. **Solo** is your own plan: today's routine is one tap, any
other is in a sheet ("Run a routine…"); the routine's machine slots (a cable exercise, or a slot with
saved machine settings) run set by set ("Exercise 1 of 2 · Set 1 of 2"), each set you log moves it
on, Next exercise skips (`solo-plan.ts`); without a routine it is one exercise from the picker, as
before. The sheet has two chips at the top (owner, 2026-12-11: "Run a Routine should offer a
filter button: <Vitruvian Only> <My Routines>"), each with its count: **Vitruvian only** is the
Vitruvian only shelf (the same workouts Group lists there), by focus ("Vitruvian · Lower · 20 min · 1"
is Lower); **My routines** is every other routine Solo can run. The last chip is kept
(`mjh_vitruvian_run_filter_v1`), My routines the first time (`soloSheetLists`, `SoloRoutineSheet.jsx`).
Vitruvian only has its own sticky bar (owner, 2026-12-11: "a small filter on the top of the Vitruvian
routines for the grouping, like you did for the body parts for exercise"): a search and the cable
picker's chip rows (`components/FilterChips.jsx`, the same element the picker now uses), one by focus
(All, Lower, Upper Push, Upper Pull, Full Body, Glutes + Core; a focus not in that list comes after)
and one by length (All, 20, 30, 45 min), read from the name (`solo-plan.ts` `shelfChips`,
`filterShelf`, `shelfMinutes`). Each chip has its count, which follows the search and the other row;
a row with one value is left out. The search narrows within the chips picked. The picks are kept while
the sheet is open (and in Group while the screen is open). Group's Vitruvian only shelf has the same
rows under its search; a chip picked lists its workouts even before a search, and "Next class" shows
only with nothing picked.
A shelf workout in Solo runs the way Group runs it, with the same class stepping (`useClass`,
`nextCircuit`, the same bar): A1 round 1, A2 round 1, A1 round 2, sides one after the other, each set
you lift moves it on, Next set skips, and A1 round 2 comes back at the weight you set on A1. Save to a routine is in Solo and Group. **Group** is the class list, the Vitruvian only shelf
and training together (members, partners, rotation).

**Just Lift** (owner, 2026-12-11). Quick (not while people take turns): a set with only the weight
and mode on screen, and no exercise. Its reps:
**No limit** (the default) or the number below ("10 reps"). With a number it is a normal set with
the ordinary program frame. With No limit ("Just lift should be able to not use any preset reps and
just go on") it is an **open set**:

- The frame is the machine's own Just Lift frame: 0xFF at 0x04 (program) or 0x05 (Echo), as
  workoutmachineappfree sends it (`protocol.js:61-63`, `133-135`; `app.js:1207` sends reps 0 and
  `isJustLift`) and Cable builds it (`TrainerProtocol.kt:60`, `89`; golden `TrainerProtocolTest.kt:21`;
  `ProtocolBuilderTest.kt:93-94` "Reps should be 0xFF for Just Lift mode"). The tvOS port does the
  same (`VitruvianProtocol.swift:114`, `146`). Same limits, plan check, countdown and 3 calibration reps
  (the reference sets 3 for Just Lift too, `app.js:1261`).
- With 0xFF the machine never ends the set itself, so the session does (`session.ts`): **STOP**
  (button, space, Escape, voice "stop") at any time, or the **handles left at the bottom** for 5 s
  after the calibration reps (or once a working rep was counted): within 5 % of the learned range above its bottom
  (workoutmachineappfree's Just Lift auto-stop, `app.js:898-968`; `BottomRest` in `safety.ts`). The
  release then comes with the handles down, so nobody holds the load when it goes.
- It is never ended mid-rep on its own: the 5 s stall rule (handles still anywhere) does not apply,
  and the 3-minute set limit still holds but ends the set at the next bottom (a normal end: "Done",
  logged). So an open set runs about 3 minutes at most. What still releases anywhere: STOP,
  the status bits, telemetry silent, the link lost, the app backgrounded, a failed write, and a
  backstop at twice the time limit (6 min) wherever the handles are.
- The screen shows "Reps 7" with no target and "Rest the handles at the bottom to finish."; Voice
  says the numbers only (no "Two more"/"Last one"); the set logs the reps done, and its row carries
  `justLift: true` in the shared settings shape.

UNVERIFIED on the machine: that his firmware takes 0xFF as both references send it (no one here
has run a Just Lift frame on it), whether it still does 3 calibration reps in Just Lift and counts
them on the reps characteristic (Cable-A notes "in Just Lift mode, no rep events fire", so the
positions may be what counts), and that the bottom band is where his handles rest.

It is filed under one of the profile's own exercises, **"Vitruvian lift"**
(`lib/vitruvian/just-lift.ts`), added to `customEx` the first time it is used:

- the catalogue has no generic cable exercise, and filing under a real one (the cable row) would put
  squats and curls into that exercise's PRs, 1RM and progression;
- it has no target, muscles or body part, so it adds nothing to the muscle map or recovery;
- its id is fixed (`mcwppnacy7w6`, `importId('mc', 'vitruvian lift')`, the id `log-workout.js` gives
  a new exercise of that name), so every device, and the MCP `log_workout` tool, file under the same one.

**Name it afterwards** (owner, 2026-12-11). After a Quick set is logged, the result card asks "What
was that?" with **Name this lift** (dismissable, never needed to go on). It opens the cable picker;
the one logged row moves from "Vitruvian lift" to the exercise picked, in the workout it went into
(the session workout, or the saved workout with that id), with its weight, reps and `vit` fields as
they were (`lib/vitruvian/name-lift.ts`: the row is found by its tick `at`, so nothing is added
and nothing is logged twice; PRs, 1RM and history are worked out from the rows, so they read the
new exercise). Earlier Quick sets of the visit are under **Unnamed lifts (n)**. Your own sets are
written on this device (the outbox is only for other people's), so it works offline.

**Names without "Cable"** (owner, 2026-12-12: "Cable Standing Chest …" isn't useful cut off, and it
doesn't need to say "Cable" on the Vitruvian). Everywhere in the trainer (the Exercise row, the set
bar's exercise, the position line, the overlay and the TV, the stations, Their plans, the class
subtitles, "Named: …") the name shows without a leading "Cable" or "Vitruvian": the trainer's
`nameOf` goes through `cable-exercises.ts` `shortName`, the picker's helper. Display only: the
library name, what is logged and "Logged to your history as …" are unchanged. The Exercise row
(`vt-ex-row`) never cuts the name with "…": it wraps, and on a phone (600 px and narrower) the name
goes under "Exercise".

**Where you are, during the set** (owner, 2026-12-12: "The next set when I start doesn't show what
the round or row or position is"). The set bar ("A1 · Round 1 of 3 · Side 1", "Circuit 2 of 3", Solo's
"Exercise 1 of 2 · Set 1 of 2") sits with the idle view, so build 15 lost it the moment Start was
tapped. Now one line (`lib/vitruvian/position-line.ts` `classPosition`, `soloPosition`,
`positionLine`: the position, then the exercise, without "Cable") shows big over the 3-2-1 and the
live count (`data-count-where`, `data-live-where`), on the camera overlay (`data-overlay-where`) and
on the TV in `where` (empty there during a set before; between turns it is still who is where). A
class or shelf workout in Group or Solo, and a Solo routine; Quick has none (between Quick sets the
camera and TV show the rest timer instead, "Quick's rest timer" below). Tests:
`position-line.test.js`; screen: "the camera mirror and the TV" (shelf in Group and Solo, a class of
two circuits), "Quick · Solo · Group" (a Solo routine).

**Who's where** (owner, 2026-12-11). In a group circuit each person not on the machine is at the
first of this round's stations they have not ticked (`machine-rotation.ts` `stationNow`, `whoIsWhere`).
Between turns the TV lists everyone, one a line ("Ann: Station 2 · Bench", "Ben: Vitruvian", or
"Waiting for the machine"; `where` in the TV state, `TrainerTVPlugin` `whereLabel`), and not during a
countdown or a set. On the phone the rotation board says "Station 2 · Bench" in place of "At the
stations", so the screen is no busier.

**Don't log this** (owner, 2026-12-11). A switch in Quick and in Group (Train together, for the
host's own turns): your sets are saved nowhere, no session workout is opened for them, no Name
chip, and the status line says **Not logging**. Off every time the trainer opens; changed between
sets only. Guests are never logged in any case (`fileSet`).

Only for one's own history: coached members and partner-session friends do not have the exercise, so
the button is not offered while a rotation runs. "Save to a routine…" still names the exercise
picked on the row (Just Lift does not change it).

## Auto (owner, 2026-12-12)

"It works this way in the official Vitruvian app": in a routine, a class or a shelf workout (Solo
and Group) the set starts when you lift the handles and ends when you drop them, and the app steps
through the plan by itself. The firmware does not wait for the handles (a program frame takes effect
when it is written, the load ramps in over the 3 calibration reps), so **arming waits until the app
sees the lift**. Phoenix (read for the idea only, `HandleStateDetector.kt`) does the same in its app.

- **The switch.** "Auto" on the set bar beside Next set (Solo's routine bar, the class and shelf
  bar, a rotation's own row, and Quick's card), kept on this device (`mjh_vitruvian_auto_v1`), **on**
  unless switched off. The workout's machine panel keeps one tap per set.
- **The chain** (`lib/vitruvian/auto.ts`, a pure reducer: off, resting, tap, waiting). The first set
  of a run is a Start tap (3-2-1) as before. A set that ended **normally** (the release delivered, and
  reason `complete`, or `stall` with at least one working rep, which is filed like a normal end;
  never STOP, a fault, a timeout or a lost link) moves the plan on with the existing stepping
  (Solo's `afterSet`, the class and shelf `nextCircuit`; Group without a rotation now steps on too,
  with Auto), then:
  1. **Resting · 0:45** with **Skip rest**, on a wall clock. The rest is the plan's: a class or shelf
     part reads the rest steps that follow it in its circuit (`lib/circuit.js` `stepAt`, the group's
     `sgRest` as the round rest): the interval rest inside a round, the round rest at its end,
     `after` at the end of the group; a circuit part with stations rests its `after`. A Solo routine
     slot rests as the workout would (`supersetFlow.js` restSecFor): a superset's `sgRest`, else the
     slot's `restSec`, 0 with No timer, else the profile's rest. Never under 2 s
     (`AUTO_MIN_GAP_MS`).
  2. **Lift to start**, big, with the position line and what the set will carry (weight, mode,
     reps), shown during the rest too: the set sent on the lift takes the screen's values then.
     A Solo slot without saved machine settings keeps the weight already on screen. The machine hook's `watchForLift` runs the
     session's idle handle watch (`session.ts` `watchHandles`: the samples both links poll from
     connect on; nothing is written) through the grab detector. Nothing reaches it while a release
     may still land (`releaseBusy`: the release watch after a set, or a release write unanswered),
     so a late `0A 00 00 00` can never meet the next frame.
  3. **A grab** sends that step's set through the voice-start path (`start({ auto: true })`): the
     plan check, `prepareSet`, `confirm` and `startSet` all at that moment (no confirmation is held
     through the wait), no 3-2-1, the start cue ("Form check, 3" with Voice; two soft beeps with Tones).
  4. The set ends the usual way; then the next step. The end of the plan ends the chain.
- **Training together.** The rotation moves on as before. The same person next rests and waits for
  the lift; someone else needs a tap, **Arm for <Name>**, before the lift is watched; nobody up yet
  (stations unfinished) waits for one. A shelf superset's set everyone has done moves on to the next
  one by itself (`nextCircuit`, the same people), and its first person arms it. A class circuit with
  stations still waits for the stations and the host's Next circuit.
- **It ends** (and never comes back by itself) on STOP, space, Escape or voice "stop" (resting or
  waiting count for voice too), leaving the trainer, Disconnect or a dropped link, the page hidden
  (`bindKeptLifecycle` ends the watch as well), an alarm or a refused start, the switch turned off,
  and a plan or exercise changed by hand (Next set, Next exercise, the lists, the way, the Exercise
  row, Skip or End of a rotation). Weight, reps and mode can be changed while it rests: the set
  sent on the grab takes what the screen shows then. A Start tap while it waits runs that set with
  its 3-2-1. The server being away changes nothing (the chain never asks it).
- **The grab detector** (`lib/vitruvian/grab.ts`, pure). The sample has no velocity, so it is
  worked out from the positions and their read times (smoothed 50/50). Positions are parseSample
  units (unknown; ~50 for a metre). The handles must first be seen **at rest**: both cables inside
  the bottom band and slower than 3 units/s for 500 ms (handles already held up when the wait begins
  never trigger). Then **grab**: either cable more than the rise above the band's top while its
  upward speed has stayed at 8 units/s or more for 200 ms. The band is the last set's learned range
  (`session.lastRange`), only when the next set is the same person on the same exercise: its bottom
  plus 5 % of the range (at least 2 units), capped at 3 units above the lowest place the handles
  were seen still (a set started with the handles in hand learns its reps' bottom, not the rest);
  the rise is 5 units or 10 % of the range, whichever is more. Otherwise the band is 3 units above
  the lowest place the handles were seen still, and the rise 5 units. A "rest" is only "still, at
  the lowest place seen": handles held still in the air at the start of the wait, with no learned
  band below them, count as rest, and the next fast pull starts the set. A gap over 1 s between readings starts the speed over.

Tests: `grab.test.js` (rest then a grab, one cable, jitter, a slow drift, held up at the start, a
twitch, no learned range, a gap), `auto.test.js` (the reducer, every cancel, a tap for another
person, the rest of each shelf part and a Solo slot, the switch), `session.test.js` "Auto: the idle
handle watch" (reads while idle and writes nothing; ends on stop, a set, hidden, a disconnect; no
sample while a release may land; the kept link's hidden; the learned range), and
`VitruvianTrainer.test.jsx` "Auto" (set end, step, rest, wait, jitter and drift send nothing, the
grab sends the next step's exact frame; the Go cue; the next set and its round rest; each cancel
path; voice stop; leaving; hidden and back; a Start tap while waiting; the server away; the switch
off; Quick with the switch off; a rotation that needs "Arm for Guest 1"), and "Quick: the rest
timer between sets, and Lift to start" (below).

### Quick uses Auto too (owner, 2026-12-17)

"Getting on the machine starts the reps, you don't have to push Start set." With the switch on:

- **The first set is "Lift to start" as well** (a rule change: everywhere else the first set of a
  run is still a Start tap). Armed **once** when Quick can take a set (`machine.canStart`: connected,
  the session there, nothing running), through `autoStep` `lift-to-start` (off → the 2 s gap →
  waiting), so the handles settle first. STOP, space, Escape, voice "stop", Cancel, the page hidden
  or an alarm end it **and it stays ended**: it arms again only after something the user does: a
  Connect tap, coming back to Quick, or the switch turned off and on (never because the link came
  back by itself, and not while an alarm shows). In Quick the grab detector always learns where the
  handles settle (no exercise to match the last set's band to). Start set stays on the card and still works (its
  3-2-1; a tap cancels the wait).
- **After a Quick set** the chain goes on when it ended normally: `complete`, a `stall` with a
  working rep, or an open set ("No limit", Quick's default) ended with the handles held at the bottom
  (`rest`, with a working rep; `quick-rest.ts` `quickEndedNormally`; `endedNormally` itself is
  unchanged for plans). The chain's own rest is only the 2 s gap (`autoNextAfter` returns 0; no
  "Resting · 0:02" or Skip rest shown in Quick); then the handle watch runs **while the rest timer
  is still counting**, so a lift starts the next set at once, mid-rest or long after (the timer just
  clears). Never after STOP (the timer still runs then, but nothing is armed).
- Every check is the same as any Auto grab: the plan check, the first-set and step-up caps,
  `confirm`, `startSet`, no 3-2-1. STOP, gate, deload and the BLE frames are untouched
  (`gate.test.js` unchanged). Switch off: Quick is the Start tap per set, as before.

### The first set in Solo and Group (owner, 2026-12-18)

"Check out the start set in the panels, since we have the voice and the auto-start when you pick up
handles." With Auto on, the first set of a run starts by lifting the handles there too, the same way
as Quick (the same `lift-to-start` event, the same grab detector, the same `start({ auto: true })`
path with every check and no 3-2-1):

- **Solo**: once a routine or a shelf workout is picked (Solo with one exercise and no routine has no
  Auto, so nothing arms there).
- **Group**: once people train together (Start training), for whoever is "On now"; the card says who
  (and which side). A class loaded with nobody picked yet arms nothing: people are still being set
  up. Between different people the chain still asks "Arm for <Name>" as before.
- Armed **once**, as in Quick: STOP, Cancel, hidden or an alarm end it for good; it arms again only
  after a tap (Connect, a way, a routine, a class, Start training, the switch on again), never after
  a set and never because the link came back. A routine handed over from Coach mode arms nothing
  until a tap on this screen (the handoff never starts a set), even with the link kept.
- While "Lift to start" waits (and during its 2 s gap, which shows no "Resting"), **Start set stays,
  smaller** (`data-start-small`), for a tap; with Auto off it is the big button as before.
- The workout's own machine panel (`VitruvianWorkoutPanel.jsx`) has no Auto: one Start tap per set,
  unchanged.

### Quick's rest timer (owner, 2026-12-17)

"In Quick, it would be great if a timer ran between rest. User can pick the rest, it goes from green
(rest) to red (too long!)." `lib/vitruvian/quick-rest.ts` (pure, `quick-rest.test.js`),
`components/QuickRest.jsx` (`useQuickRest`, the panel and the chips; it reaches `lib/vitruvian` only
through `VitruvianMachine.jsx`, the gate's boundary).

- **When:** a Quick set (your own, no rotation) ends with at least one working rep, any way that
  logs it (the target, the handles at rest, a stall, or STOP). It is cleared by the next set's
  countdown or start (a tap, voice, or Auto's grab), by leaving Quick, or by **Hide timer**.
- **The length:** chips **60 s · 90 s · 2:00 · 3:00** on Quick's card and on the timer, 90 s by
  default, kept on this device (`mjh_vitruvian_quick_rest_v1`; anything else reads as 90). A pick
  during a rest changes that rest.
- **What it shows,** on a wall clock (a late timer never stretches it), drawn again only when the
  second or the stage changes: **Rest** counting down in green (`#30d158`); at 0:00 **Rest’s up** in
  amber (`#ff9f0a`), counting up "+0:05"; from +0:15 **Too long** in red (`#ff453a`). The word, the
  colour and the "+" all change, so it does not rely on colour alone. Big on the lift view (a
  coloured card, the time at 72 px), and in the count's place on the camera overlay and the TV
  (`big` = the time, `line` = the word, `color` = the stage; the TV's existing fields, no Swift
  change).
- **The sound at 0:00,** once per rest: "Rest’s up" spoken (queued, never cutting a word) when the
  rep sounds are Voice; otherwise two short soft beeps (with the rep sounds Off too). It waits while
  the web's speech is talking (the phone apps' own voice cannot be asked) and is skipped if 0:00
  went by more than 5 s ago (the page was away). It never starts a set, changes the load or sends
  anything.

**UNVERIFIED:** how the amber and red read on the TV across a room and on the camera overlay, and
whether +0:15 of amber is the right grace.

**UNVERIFIED on the machine** (every threshold above, in "What is a guess" too): what the positions
read with the handles resting in their docks, how much they wander unloaded, and how fast a real
pick-up is in these units. To check with Michael at the machine, at a light weight, before relying
on it: the handles resting give "Lift to start" and nothing more for a minute; nudging or bumping
the cables sends nothing; a normal pick-up starts the set within about half a second; picking up
slowly then pulling starts it on the pull; the rest shown matches the class.

## Voice

**Voice entry** (owner, 2026-12-11). A mic button on the lift view ("Say a weight or an exercise"):
"twenty kilos", "fifteen", "15 kg per cable", "40 pounds", "belt squat", "seated row, twelve kilos".

- `lib/vitruvian/voice-entry.ts` `parseVoiceEntry` (pure, `voice-entry.test.js`): number words and
  digits ("twelve and a half", "12,5", "15kg"), kilos and pounds (converted), "per cable" (dropped)
  and "total" (halved). A number with no unit is the weight only at the end of what was said or on
  its own, so "one arm row" stays an exercise. The other words, fillers dropped, are searched with
  the app's exercise search over the cable picker's own list (`cable-exercises.ts`
  `cableExerciseFinder`), so voice only ever picks what the picker offers. English is the one table
  (`VOICE_LANGS`); another language is another table, the parsing is shared.
- **It only fills in the idle lift view.** The weight goes through `clampKgPerCable` (`safety.ts`):
  snapped to 0.5 kg and held to 100 kg per cable; held means
  said ("That is the limit for this set."). The plan check still runs at Start, and Start is still a
  tap. The mic is off while a set or its countdown runs (starting one stops it), and a result that
  arrives then is dropped. The screen shows what was heard and what was set, with Undo.
- Recognition (`lib/speech-input.ts`): in the iPhone app the `SpeechInput` plugin
  (`ios/App/App/SpeechInputPlugin.swift`, SFSpeechRecognizer with `requiresOnDeviceRecognition`
  where the phone supports the language, so the audio stays on the phone); in a browser
  `SpeechRecognition` / `webkitSpeechRecognition`, which in Chrome sends the audio to Google. Either
  way, the first time the audio leaves the device, one line says so. No mic where neither exists
  (Firefox, the Android app).
- **The music keeps playing** (iPhone). The plugin's session is `.playAndRecord` with
  `.mixWithOthers` (activating it does not stop another app's audio), `.defaultToSpeaker` (our sounds
  from the speaker, not the earpiece) and `.allowBluetoothA2DP` (headphones keep their music
  profile; the iPhone's own mic listens). Not `.allowBluetooth`: hands-free would take the AirPods'
  mic and turn the music into mono call audio while listening. When it stops it deactivates with
  `.notifyOthersOnDeactivation` and returns to the app's resting `.ambient`. While it listens,
  `RestAlertPlugin` leaves the session alone (`holdsAudio`), so a rep cue plays in it without the
  duck instead of switching the category and cutting the mic off. This is reasoned from Apple's
  documentation, not yet heard on the phone.
- **Build 10 never listened** (owner, 2026-12-11: "voice doesn't work"). `start()` first ran `finish()`,
  which read `engine.inputNode` of the plugin's one `AVAudioEngine` while the session was still the
  resting `.ambient`. An input node made then keeps a 0 Hz format after `.playAndRecord` (seen on the
  iOS 26.5 simulator: 2 ch 0 Hz before and after; a fresh engine after the switch: 1 ch 48 kHz), so
  every start threw "No microphone input" ('unavailable'): fatal for voice start and stop ("not
  available here") and silent for the mic. Now each start makes a fresh engine after the session
  records and nothing reads `inputNode` before; a configuration change while listening (a route
  change, WebKit's own audio changing the session) sets the session again and restarts the engine in
  place, and only ends if that fails. A start that fails now says so on the mic as well.
- **One microphone with the camera.** The camera's picture never opens the mic (`cameraConstraints`
  asks `audio: false`; the TV's AVCaptureSession adds a mic only to record sound, with
  `automaticallyConfiguresApplicationAudioSession = false`). A recording with sound opens a second
  capture of it, so while voice start and stop is on in the iPhone app a recording is made without
  sound, and the Camera setting says so.
- The plugin stops by itself when the app resigns active or goes to the background, on an audio
  interruption (a call, Siri) and on a route change (headphones in or out).
- On the phone, the first use asks twice: **Speech Recognition** ("Used to turn what you say to the
  Vitruvian trainer into a weight or an exercise, and, when you switch it on, into start and stop…")
  and the **Microphone**. Both are needed; after a "Don't Allow", only Settings → MJH Training can
  turn them on, and the screen says so.

**Voice start and stop** (owner, 2026-12-11). A setting on the lift view, **off** unless switched on
(`S.vitVoiceCommands === true`, synced with the profile like the rep sounds).
**Voice is an extra. The STOP button, the space bar and Escape are the sure way to stop**: they are
untouched, never disabled and never wait on voice. A recogniser can mishear, miss a word over loud
music, or be between two listens; never count on it to stop a set.

- While it is on and the lift view shows, a recogniser listens on and on
  (`lib/speech-input.ts` `keepListening`: continuous, interim results; re-armed after every end with a
  backoff of 0.3 s doubling to 30 s, started over by anything heard or 10 s of listening). A refused
  permission or no recogniser ends it and says why. The page hidden stops it (and on the iPhone the
  plugin stops itself on resign active); visible again, it starts afresh. Leaving the screen, the
  Load a Class list and "Turn off" stop it.
- `voice-entry.ts` `parseVoiceCommand` says which command was said; the screen decides:
  - **"stop"**: the word anywhere in what is said ("Stop!", "okay stop it"), interim results too, so
    it reacts fast. During a countdown or a set it calls the same `stop()` as the STOP button.
  - **"start set"** or **"start the set"**: the whole utterance and nothing more, final results only.
    "start", "go", "let's go" or a sentence around it do nothing. Acted on only when connected and
    idle (no countdown, no set); then it calls
    the same `start()` as the Start button, so the plan check and the cancellable 3-2-1 run exactly as
    for a tap. If both words are heard, stop wins.
  - A "stop" is acted on once per utterance: the interim text grows as the person goes on talking,
    so only a NEW "stop" (`stopWordsIn` going up) stops; an old one cannot cancel the next countdown.
  - The commands are English, and the recogniser listens in English unless the app's language has
    its own word table (`voiceRecognitionLang`). The rep voice's "Form check, 3", "Go!", "Last one" and "Done" are
    not commands.
- iPhone: the plugin picks the phone's own recogniser where it can; for any English it tries en-US on
  the phone before anything else (the commands are English); only then Apple's speech service. While it
  listens off the phone the status line says "Your iPhone sends this to Apple's speech service." for as
  long as it listens (not a one-time note). In continuous mode a pause ends the utterance with what was
  heard and the next starts at once, so nothing said in between is lost. An end caused by the audio
  around it changing ("interrupted") is re-armed at once, without growing the backoff. On the web,
  the first listen shows the same one-time "sent to its speech service" note as the mic.
- Limits: "start set" must be the whole utterance, so it needs a short quiet gap; music with vocals
  near the phone can block it. A spoken start is not a tap, so on the iPhone the very first set's
  page tones may stay silent until the screen has been touched once.
- On screen, one status line (`lib/vitruvian/voice-status.ts` `voiceCommandStatus`, from the keeper's
  state): "Starting to listen…" (the first start may be showing iOS's two questions); "Listening for
  "start set" and "stop"" only while the recogniser really listens; "Listening. Connect the machine to
  start a set by voice." when it listens with no machine; "Voice needs the microphone and speech
  recognition…" with **Open Settings** after a refusal (tried again when the app comes back); "Voice
  start and stop is not available here." when no recogniser can listen; between tries, a line for
  why it ended: "Voice could not start listening. Trying again…" (a failed start or listen, with its
  code), "Another sound took the microphone. Listening again…" (`interrupted`), "Paused while the app
  was in the background. Listening again…" (`backgrounded`, the page hidden), "The speech recogniser
  stopped. Listening again…" (`stopped`, `done`, a browser's end, anything else), and "Paused while
  the mic button listens." There is no bare "Not listening right now" any more (build 15 still showed
  it, connected, with no code: every native end without a code, `interrupted`, `backgrounded`,
  `stopped`, came out bare, and so did the mic button holding the recogniser). Beside the line, small,
  the plugin's raw code, else the end's reason (`interrupted`, `stopped`, `ended`…)
  (`mic-denied`, `no-on-device`, `session`, `no-input`, `engine`, `task 1101`…): no diagnostics flag
  exists, and it is what to read back from a TestFlight phone. **Turn off** in one tap. Under the
  camera, the hint beside the Voice switch shows the same line until it listens with the machine.
- **Builds 13/14 said "Not listening right now" and never listened** (owner, 2026-12-11, connected,
  both permissions granted). `nativeListener` reported "not listening" before it passed on why a start
  failed; the keeper re-armed on that end and then ignored the error, so a fatal refusal ("unavailable",
  then also the on-device-only refusal) and every non-fatal failure looked the same: a silent re-arm
  forever, with nothing on screen. Now the error comes first, the keeper lets the start's own outcome
  decide while it is pending, fatal ends say why, and non-fatal ones show their code. Which failure his
  phone hits is not known from here: the plugin now logs every state change with `os.Logger`
  (subsystem `yoga.mjh.training`, category `SpeechInput`; Console.app with the phone attached) and the
  code on screen says it.
- **Build 15 still said "Not listening right now", connected, no code** (owner's screenshots,
  2026-12-12, a podcast playing to an Apple TV). From here it cannot be told which end his phone hits;
  the new line and its reason say it. Two fixes besides the lines: an end `backgrounded` (the plugin
  stops on resign active: Control Center, a banner, the AirPlay picker) is re-armed at once like
  `interrupted`, without growing the backoff to 30 s; and a stale end no longer deafens a fresh
  listener. A listener's `stop()` reaches the plugin before the next listener's start, and its
  "stopped" could reach the new listener's handle while that start was pending; the new listener
  took it as its own and dropped its handles, so it listened on the phone and heard nothing on the
  page. `nativeListener` now ignores a "not listening" while its own start is pending.
- **What the simulator showed** (iOS 26.5, both permissions granted, arm64 build): the session records,
  the microphone gives 48 kHz 1 ch, the engine starts and the plugin says it listens, then every
  recognition task ends at once with `kLSRErrorDomain 300` "Failed to initialize recognizer"
  (`localspeechrecognition`: "No asset found with name: com.apple.siri.asr.assistant"), five in a row,
  and it ends: the same "Not listening right now" his phone showed, now with "(task 300)" beside it.
  `supportsOnDeviceRecognition` says true all the same. So on the first 300 with on-device required,
  the plugin moves to Apple's service for the rest of the app's run (`onDeviceBroken`) and the line says
  Apple hears it. On the simulator that fails the same way (it has no speech asset at all), so it could
  not be heard working there; the phone's code will say whether it is this. The mic button takes the recogniser
  over while it is used, then gives it back.
- iPhone audio: as for the mic above. The session mixes with the music the whole time it listens (a
  set included), the rep cues play in it without the duck, and it is let go when listening stops.

Tests: `voice-entry.test.js` (the commands, casing, punctuation, "start" and "go" alone, stop inside
a sentence, the setting's reader), `speech-input.test.js` (the backoff, a refusal ends it, hidden and
visible, stop; the keeper over a mocked plugin: each refusal code fatal with its code, `no-input` /
`session` / `engine` re-armed with their code, off-device not refused, an interruption back at once,
stop during a pending start), `voice-status.test.js` (every line), `VitruvianTrainer.test.jsx` "voice start and stop" (off by default; "start set" runs
the button's start and countdown; not while disconnected or during a set; "stop"
cancels the countdown and releases a set; the STOP button still works; re-armed after an end; Turn
off and leaving tear it down; the mic takes over and gives back).

## Coaching cues (owner, 2026-12-17)

"Like in a squat if you go below the desired rep, or when you're at the bottom, it can drive up, or
say something like 'Slow that down' if it starts getting faster." `lib/vitruvian/coach-cues.ts`
(pure, `coach-cues.test.js`), run by the machine hook from the `sample` and `reps` events it already
gets. **They only speak and flash.** The engine has no session, no link and no frame: it cannot stop
a set, change the load, release, or write anything; the STOP paths, the gate, deload and the safety
rules are untouched (`gate.test.js` unchanged).

- **The range** is learned in each set's 3 Form check reps, from their turnarounds (the median of
  their bottoms and of their tops), not from where the handles sat before the first pull. So it is
  per person and per exercise, and in Train Together each lifter's set learns their own. No cues
  during the Form check itself. A range under 10 units: no cues at all (and the countdown words
  fall back to the count, above).
- **Direction:** the machine resists the cable going out, so the lift is always the cable getting
  longer and "bottom" is the short-cable end for every exercise (the bottom of a squat, the chest on
  a press, arms long on a row or curl), as `reps.ts` already counts. When the Form check's bottoms
  disagree (spread over 25 % of the range) the depth words are dropped for that set and only the
  tempo words run.
- **The words:** "Up!" when the handle reaches the bottom 8 % of the range on the way down (not on
  the last rep, where the load lets go); "Too deep" 12 % under the bottom; "A little lower" when a
  rep turns around more than 20 % above the bottom; "Slow that down" after 2 reps in a row faster
  than 70 % of the expected rep time (bottom to bottom: the slot's tempo, "3-1-1-0" = 5 s, else the
  Form check's median); "Good" after every 3rd clean rep in a row (not on the rep before the last).
  The same correction at most every 2nd rep. "Slow that down" and "Good" are said at the next top,
  before the lowering.
- **Never over the count:** a named count word ("Go!", "Two more", "Last one", "Done", "Form check,
  3") holds every coaching word back for 1.5 s; a number holds them 0.9 s, except "Up!", which is
  queued right behind the number ("Four, up!") because the position count falls just before the
  bottom. Two coaching words 0.9 s apart at least ("Too deep" may follow "Up!" at once). Coaching
  words never flush the speech queue. A count NUMBER within 0.6 s after a spoken word queues behind
  it instead of cutting it (a machine count lands at the bottom, just after "Up!"); a named count
  word still cuts. A word held back is still flashed.
- **Wobbles:** a turnaround above half the range in the working reps (a dip at lockout, a re-grip)
  is not a rep's bottom: no "A little lower", no tempo reading, and no second top (so "Last one" is
  never said twice). Words are only spoken or flashed while the session is running: never after
  STOP, a safety stop or the release.
- **Speaking and flashing:** spoken only when the rep sounds are Voice (through `t()` and the voice
  language handling, as the count); always flashed for 1.2 s, big and green, on the lift view, the
  workout panel, the camera overlay (`overlay.cue`) and the TV, where it takes the count line's
  place in green (`TrainerTVPlugin.swift`, `cue` in `TvState`; edited without an iOS build here).
- **The switches:** Settings in the trainer, "Coaching cues" On / "Up!" only / Off
  (`S.vitCoachCues`, synced); unset, it is On when the rep sounds are Voice and Off otherwise. Per
  exercise, "Coaching cues for this exercise" Default / On / "Up!" only / Off under "Save to a
  routine…", written straight onto the routine slot as `vitruvian.cues` (the shared shape, additive:
  `cleanVitruvianSettings` keeps it, an older reader drops it; Save keeps it). A Train Together
  lifter's own routine slot decides for their sets; the workout panel reads the slot copied into the
  workout (`target.vitruvian.cues`) and the set's or exercise's tempo.

**UNVERIFIED, all of it**, until a light-weight field test: every number above is a constant in
`COACH` (`coach-cues.ts`) to tune: TURN_FRAC 0.12, LEARN_TURN_UNITS 4, MIN_RANGE 10,
LEARN_AGREE_FRAC 0.25, TOP_MIN_FRAC 0.5, UP_ZONE_FRAC 0.08, DEEP_FRAC 0.12, SHORT_FRAC 0.2,
FAST_FRAC 0.7, FAST_REPS 2, CORRECTION_COOLDOWN_REPS 2, GOOD_EVERY 3, NUMBER_HOLD_MS 900,
NAMED_HOLD_MS 1500, WORD_GAP_MS 900, FLASH_MS 1200, NUMBER_QUEUE_AFTER_WORD_MS 600. Not known yet: whether "Up!" lands at the right
moment after the phone's speech delay, whether queuing it behind the number sounds right or late,
whether the Form check reps (lighter) are a fair tempo yardstick, and how noisy the positions are
at the turnarounds.

## Camera mirror and the TV

**Camera** (owner, 2026-12-11). A Camera button in the lift view's header turns the top of the
screen into a live camera picture (`components/LiftCamera.jsx`). Over it: the count in the same
words as the live counter ("Form check 0/3", "Reps 3/10", an open set "Reps 7"; both come from
`lib/lift-camera.ts` `countParts`, which `RepCounter` uses too), the time in the set, the weight and
the mode; the big number is tinted by the phase (idle, 3-2-1, form check, working). STOP (the pill),
space and Escape are untouched: the camera only watches and never starts, stops or changes a set.

- **Front or back.** The front camera is mirrored like a mirror; the back one is not.
- **Turning it on** waits for no set to be running, so the one-time camera question can never cover
  STOP. Turning it off works at any time.
- **Teardown.** The camera stops when Camera is turned off, when the screen goes (leaving, Load a
  Class), and when the page is hidden or the app goes to the background; it comes back when the
  page shows again with Camera still on.
- **Record** records one set: tapped before a set it waits for the set's 3-2-1, tapped during a set
  it starts at once; it stops when the set ends or on a second tap, and the next set is not recorded
  unless chosen again. MediaRecorder writes MP4 where it can (Safari, the iPhone app) and WebM
  otherwise, at about 2.5 Mbit/s.
- **Kept on the device only.** Web: a download. iPhone app: Photos, add-only
  (`SaveImagePlugin.saveVideo`, `lib/mobile.js` `saveVideoToPhotos`: written to the cache in 3 MB
  pieces, added, the cache copy deleted). Android app: the share sheet. Nothing is uploaded. The
  video is saved once the set is over, never mid-set, so the one-time Photos question never covers
  STOP either.
- **Sound** is off by default ("Sound off" / "Sound on", kept in this browser). The voice start and
  stop listens to the same microphone: in the iPhone app the speech recogniser holds a mixing
  `.playAndRecord` session (SpeechInputPlugin), and a recording with sound opens a second
  microphone capture in WebKit, which can take the microphone from the recogniser for as long as it
  records. The screen says so when sound is on: a spoken "stop" may not be heard then, the STOP
  button always stops. Switching sound on asks for the microphone right then, while idle.

**The TV** (iPhone app only, `ios/App/App/TrainerTVPlugin.swift`, `lib/trainer-tv.ts`). When the
iPhone mirrors to an Apple TV (Screen Mirroring) or a display is plugged in, iOS gives the app a
second scene for that screen: role `UIWindowSceneSessionRoleExternalDisplayNonInteractive` (iOS 16+;
`UIWindowSceneSessionRoleExternalDisplay` before, both matched by raw value).
`AppDelegate.configurationForConnecting` hands that role to `ExternalDisplaySceneDelegate`, not to
the app's own SceneDelegate. A window put on that scene replaces the mirror on that screen (UIScreen.h
`mirroredScreen`: "Moving a UIWindow to this screen will disable mirroring"); without one the TV keeps
mirroring the phone. So the window is there only while the lift screen is up (`update` with
`active: true`); leaving the screen takes it away and the TV mirrors the phone again. The phone keeps
its own screen and STOP throughout.

- **What the TV shows**: full screen, sized to the screen so it reads across a room: the camera
  (left 58 % on a landscape TV, top 62 % on a portrait canvas), and the count tinted by the phase,
  its line, the weight and mode, and the time in the set (the TV runs its own clock from `setStart`).
  Without Camera, the count fills the screen.
- **When it is sent**: `createTvPusher` sends only a change: the count (a rep), the phase, the weight,
  the settings. The handles' readings every 110 ms send nothing.
- **Vertical TV**: Off, Rotate left (a quarter turn counter-clockwise) or Rotate right, kept in this
  browser (`mjh_vitruvian_tv_rotation_v1`), in Trainer settings when the plugin is there.
  On, the TV view turns its whole canvas and lays it out for a portrait screen, so a TV hung on its
  side shows it upright and filled.
- **One camera, one user.** iOS lets one capture session hold a camera at a time (AVCaptureSession.h:
  `AVCaptureSessionInterruptionReasonVideoDeviceInUseByAnotherClient`, "stolen away by another
  AVCaptureSession"), and WebKit's getUserMedia is such a session. Two consumers (the page's preview
  and a native one for the TV) would interrupt each other. So with a TV connected the page lets go of
  its camera first and the plugin runs the only session: an `AVCaptureVideoPreviewLayer` on the TV and
  an `AVCaptureMovieFileOutput` for Record (`startRecording` / `stopRecording` hand back the file;
  `saveRecording` adds it to Photos after the set). The phone's camera panel then shows the count over
  a plain background with "The camera is showing on the TV." The trade-off: no picture on the phone
  while the TV has it; the phone is usually at the machine anyway, the TV is the mirror. When the TV
  goes away, the plugin's session stops and the page takes the camera back.
- **The native session** never configures the app's audio session itself
  (`automaticallyConfiguresApplicationAudioSession = false`); with sound it adds the microphone in the
  same mixing `.playAndRecord` the recogniser uses, and gives the session back to `.ambient` after
  unless the recogniser still holds it. It stops on `didEnterBackground`, on the TV going away and on
  the page's word; an interruption is passed on to the page ("The camera stopped").
- **Upright picture**: iOS 17+ `AVCaptureDevice.RotationCoordinator` (by gravity, so a phone on a
  stand gives an upright picture); before, the app's interface orientation. Vertical TV turns the
  canvas on top of that.
- **Screenshots without a machine**: `-MJHTrainerTVDemo off|left|right` as a launch argument shows a
  sample set on the TV, without the page, Bluetooth or the gate. Nothing else sets it.

**Heart rate** (owner, 2026-12-11), on the overlay and the TV: `lib/lift-camera.ts` `heartView` over
`live-tiles.js` `heartNow(S.active, liveHeartRate())` and `hrZone` (age-based, the zones the live
widget and the watch use; only the colours are new: zone 1 to 5 blue, green, yellow, orange, red).
A live reading shows big, "♥ 142", in its zone's colour (untinted without a birth year). The watch's
last set shows small and grey, "last set 138", so nobody takes it for live. No source, nothing. The
TV gets heart-rate changes at most once a second (`createTvPusher`, the newest wins); a rep or any
other change still goes at once.

Where the live reading comes from during a Vitruvian set: only `phone-workout.js` `liveHeartRate()`,
the last `heartRate` event of the iPhone's own workout session (PhoneWorkoutPlugin.swift, AirPods Pro
3 / Powerbeats Pro 2 sensors, iOS 26+), fresh for 60 s. `device-link-live.js` only reads the same
value for the link sign; `health-read.js` merges readings into finished workouts afterwards. That
session runs only for a live workout in progress on the phone (`phoneSessionPlan`: Apple Health on,
iOS 26, `isLiveWorkout(S.active)`, no Apple Watch taking it), which is why the trainer runs your sets
inside one (the session workout, below): the session is on from your first set, so the live reading
is there while you lift.

### The session workout (owner, 2026-12-11, option a)

`lib/trainer-session.ts`. The lift screen puts your own sets into ONE workout in progress (`S.active`,
marked `vtr: true`) for the whole visit, instead of one finished workout per set. Being the ordinary
workout in progress, everything that follows one comes with it: the iPhone workout session
(`startPhoneWorkout`, live heart rate, and the heart of each set worked out from its tick), the
Lock Screen activity, the forgotten-workout safety net, and one workout saved to Apple Health at
Finish.

- **Start**: when your own first set is armed (alone, or your turn in a rotation), so the session
  measures that set. Nothing is created just by opening the screen.
- **Each set** goes in as it ends: the row built by `log-workout.js` (profile unit, target) and marked
  by `markLoggedWorkout`, done, with its tick `at`. A set of the same exercise right after joins the
  same entry; otherwise a new entry. Just Lift sets, class and superset sets, and your ticked
  circuit stations all join. A row with a tick already there is skipped (no double logging).
- **End**: leaving the trainer (back, or any way out: the session is finished once no trainer screen
  is mounted, which also keeps StrictMode's double mount from ending it), or 20 minutes without a set
  (`TRAINER_IDLE_MS`, checked every 30 s outside a set and on opening the screen): saved through the
  app's own Finish (`finishWorkoutNow`: PRs, best weights, the summary). The idle one is saved as
  "ended by itself" (Reopen for 24 hours) without the summary, whose way out goes home: you stay on
  the trainer, told "Workout saved", and the next set starts a new session. A session with no set done is dropped, not saved.
- **A workout already running** (one started from a routine, say) is joined: your sets are added
  as new entries after its own, never into its planned rows, and the trainer does not finish it.
  One being edited, or logged into the past, is not live: sets then go into history one by one,
  as before.
- **Coach mode and partner sessions**: unchanged per person. A member's or a friend's set still goes
  to their history over the API; a member's set kept for the coach when their logging is off is a
  workout of its own in the coach's history, never in his session; guests are not saved. Only
  Michael's own sets join his session.
- **App killed mid-session**: `S.active` goes to the phone's file at once whenever a set is added
  (store `workoutMoved`), so nothing logged is lost; opening the trainer again within 20 minutes
  carries on, later it is finished as ended by itself (and the app's forgotten-workout prompt
  covers it meanwhile). A workout in progress is not pushed to the server until it is finished,
  as for any workout.

Tests: `lift-camera.test.js` (the counter's words, phase colours, the time, the pusher, the recorder's
format and file name, record only when chosen, the rotation setting), `VitruvianTrainer.test.jsx`
"the camera mirror and the TV" (the toggle, front mirrored and back not, the overlay with the
counter, STOP still stops, teardown on unmount and on hidden, Record only when chosen and saved after
the set, the TV state pushed at rep events only and let go of on the way out, the TV's own camera and
recording, back to the page's camera when the TV leaves, Vertical TV kept), and "the heart on the
camera and the TV" (live tinted, last set untinted, none hidden, the TV's heart once a second);
`lift-camera.test.js` also checks the zone colour against `hrZone` itself and the throttle.
`trainer-session.test.js` and "the session workout" in `VitruvianTrainer.test.jsx`: it starts with
the first set, takes every set, is saved once on leaving, ends after 20 minutes without a set, a set
with nothing done leaves nothing, a running workout is joined and left alone, the same set twice is
added once, a member's set stays out of it, and the heart goes live during the session.

Only a real iPhone and Apple TV can confirm: that Screen Mirroring hands this app (which keeps
`UIApplicationSupportsMultipleScenes` false) its external scene as the simulator's external display
does, the camera hand-over between WebKit and the plugin, the picture's orientation on a turned TV,
AirPlay's latency, and the audio session with sound and voice commands both on.

## In the workout

The same machine, inside the normal workout player, so a routine with Vitruvian slots runs as one
flow with its rest, circuit, EMOM and interval clocks. `views/Workout.jsx` loads
`components/VitruvianWorkoutPanel.jsx` lazily, only in a `VITE_VITRUVIAN=1` build, only while the
workout has an entry whose `target.vitruvian` (the routine slot's settings) is set, and never in a
saved workout being edited, a backfill or the tour. The panel then asks the trainer's gate (the
flag, Web Bluetooth or the iPhone plugin) and renders nothing if it fails; until the safety screen
was accepted it shows that as its card. It files only your own sets, so the server's answer changes
nothing here.

1. **The slot.** The current exercise (`active.cur`) or, with a circuit clock running for this
   workout, its work step now (or the next one during get ready, a rest, or an EMOM minute already
   done). A slot shows when its settings are runnable here (the trainer's modes, a rep target). The
   panel shows the exercise, mode, kg per cable (at most 100), reps (1..30) or Echo's eccentric %, the connect state and Start.
   Changes here are for this workout only; they are not saved to the routine.
2. **Start** checks the plan (`trainerPlan`, then `prepareSet`), then the cancellable 3-2-1. Every
   set needs its own tap: nothing starts from a rest's end, an EMOM minute or a circuit step.
3. **Finish.** A set that ends complete, by STOP or on a stall, with at least one working rep, fills
   the row it was started for (that row if still open, else the exercise's next open work row, else a
   new row): weight = kg per cable × 2 (Echo 0), in the exercise's unit as the workout stores it,
   working reps, `src: 'vitruvian'` and `vit`. Then it is ticked through the workout's own tick (as
   the watch's sets are), so the rest timer, the next exercise and the end sheet follow as for a tap.
   On a circuit clock: if the clock is still on that work step (not paused, ended or split), the
   clock's Done runs (an EMOM minute is split, a circuit moves on); the station's row then takes the
   machine's numbers. A clock that moved on already logged the row; it only takes the numbers, never
   a second Done. No separate "Vitruvian" workout is filed. A set ended by a safety stop (status bit,
   telemetry, link, too long) fills nothing and offers "Log these reps". A workout that changed or an
   exercise that moved fills nothing either; "Log these reps" then takes the same exercise in front of you.
4. **Across slots.** The panel is mounted once for the workout, so the link stays up across other
   exercises (kettlebells, rower…): the next Vitruvian slot is one tap. Those other slots work as
   before; only the connected bar and STOP show for them.

Safety is the trainer's, through the same hook and `control.ts`: STOP is on `document.body` above
the circuit player and the sheets whenever the link is up or a countdown runs; space and Escape stop
then, and stop there (the workout's Space-to-tick and the circuit player's Escape do not also act);
not connected, the keys are the workout's again. Hidden page, freeze, close or leaving the workout
screen: stop, then disconnect; a reconnect starts idle. Tested in
`components/VitruvianWorkoutPanel.test.jsx`. Partner and group rotation stay on the trainer screen
for now; the panel files only for the signed-in person.

## Staying connected (owner, 2026-12-12)

"Stay connected until I tap Disconnect, so I can browse the app and come back." People share one
machine by taking turns from their own phones: one connects and lifts, taps **Disconnect**, the next
connects. So:

- **Leaving the trainer** (or the workout's machine panel) keeps the link. A set or a countdown is
  stopped first (the release), as before; only the disconnect is gone. The link and its session live
  in `lib/vitruvian-kept.js` (opaque objects, nothing imported from this folder); the next screen that
  uses the machine hook adopts them idle, with no reconnect. Home's Vitruvian card says "Connected ·
  <device>" with a green dot while it is kept; one tap goes back.
- **Let go only** on Disconnect (the server's answer never lets it go, since 2026-12-12), signing out or changing account (`App.jsx`), the page closed or frozen (the app
  killed), or **10 minutes hidden** (`session.ts` `bindKeptLifecycle`, `HIDDEN_IDLE_MS`). The page
  hidden stops a set and cancels a countdown at once and starts the 10 minutes; shown again, they are
  cleared.
- **iPhone**: the plugin still writes the armed release and drops the link when the app resigns
  active or goes to the background mid-set. With no set loaded it now keeps the link in the background
  (`idleBackgroundLimit`, 10 minutes, reason `idle`), and on coming back after longer it drops it
  before the page sees it. If iOS suspends the app before the timer fires, the link is held until the
  app comes back or iOS drops it: **tap Disconnect when handing over**.
- **Disconnect** releases, then cancels the peripheral connection in the plugin
  (`cancelPeripheralConnection`; on the web `gatt.disconnect()`), so another phone can connect at once.
- **Nothing reconnects by itself.** There is no automatic reconnect anywhere (the "reconnecting" link
  state only keeps STOP on screen); a connect is always a tap.
- A connect that finds no machine says "No machine found. If it is connected to another phone, ask
  them to tap Disconnect." (a machine held by another phone does not advertise, so it cannot be told
  apart from one that is off).

Tests: `VitruvianTrainer.test.jsx` "leaving" (hidden mid-set, 10 minutes hidden, shown before, the
gate, the countdown, leaving idle and coming back with no new connect, leaving mid-set, Disconnect),
`VitruvianWorkoutPanel.test.jsx`, `vitruvian-kept.test.js`.

## iPhone (the MJH Training app)

WKWebView has no Web Bluetooth, so the iPhone app reaches the machine through its own Capacitor
plugin, **`VitruvianBLE`** (`frontend/ios/App/App/VitruvianBLEPlugin.swift`, CoreBluetooth),
registered in `MainViewController.capacitorDidLoad` like the app's other plugins. The trainer
screen, the gate, the limits and the session are the same code as in Chrome; only the link differs.

**A thin byte pipe.** The plugin builds no frame and knows nothing about sets. Every frame is built
in `protocol.ts` and checked by the same filter as the Web Bluetooth link (`controlWriteProblem`) in
`capacitor-transport.ts`, before any bridge call; the bytes cross the bridge as base64.
`capacitor-transport.test.js` also checks that the Swift file names the same service and
characteristic UUIDs as `protocol.ts`, and holds no frame bytes.

| Plugin call | What it does |
|---|---|
| `scan({ timeoutMs, settleMs })` | Scans for names starting `Vee` or `Vitruvian` (10 s at most; 1.5 s more after the first match, for any other machine in the room). `{ devices: [{ id, name, rssi }] }`, strongest first. The Bluetooth prompt comes with the first scan, not at launch. A link an earlier page left up (a reload, the web content process restarted mid-set; the plugin outlives the page) is released, if armed, and dropped first. |
| `connect({ id, timeoutMs })` | Connects, finds service `6e400001-…` and all its characteristics. `{ id, name, maxWriteWithResponse, maxWriteWithoutResponse, characteristics: [{ uuid, properties }] }`; the write sizes are logged too. |
| `startNotifications({ uuid })` | Turns notifications on (never on the command characteristic). |
| `write({ value, urgent })` | The command characteristic `6e400002-…`, **with response**. One GATT operation at a time, 2 s each at most. `urgent`: the STOP lane; drops every queued write and is handed to CoreBluetooth at once, ahead of queued writes (a frame CoreBluetooth already has goes out first). Each response is matched to its own write by a token, so a late answer after a timeout never completes the next write. |
| `read({ uuid })` | The sample or the property characteristic only. `{ value }`. |
| `setStopOnBackground({ value })` | The release the plugin writes by itself if the app leaves the screen; `null` disarms. |
| `disconnect()` | Drops the link: `cancelPeripheralConnection`, so the machine is free for another phone at once. |
| events | `notify { uuid, value }`, `disconnected { reason, stopSent }` (`peripheral`, `app`, `backgrounded`, `idle`, `failed`), `log { message }`. |

The queue, the STOP lane, the 2 s limit and the name prefixes come from the Apple TV app's
`tvos/MJHTV/BLE/VitruvianBLE.swift` (branch `mjh-tvos`), itself a port of workoutmachineappfree's
`device.js`; the token matching is new.

**`capacitor-transport.ts`** (`CapacitorControlTransport`) is the Web Bluetooth control link's twin
on top of the plugin: the same `VitruvianTransport` interface, the same single queue with the
urgent gate in front of it, the same polling as workoutmachineappfree (the sample every 100 ms, the
property keep-alive every 500 ms, from connect on), the same events for the screen. There is no
chooser on the iPhone: one machine found is taken; more than one is refused, naming them ("switch
the others off"), unless a `chooseDevice` callback is passed.

**Which link.** `control.ts` is the one place it is picked. `bluetoothAvailable()` is true with Web
Bluetooth, or in a MOBILE build running in the iOS shell with the plugin registered
(`nativeVitruvianBle()`); `openControlLink` takes Web Bluetooth where the page has it and the plugin
otherwise. The gate is the same as in a browser: the build flag and that (open to everyone since
2026-12-12, "Who may use it"). `App.jsx` and `Settings.jsx` show the route and the Settings row on the
iPhone app too (their `webBluetooth()` helpers also say yes there); the read-only test screen still
needs Web Bluetooth and stays empty on the iPhone.

**The flag on the iPhone.** Only the MJH iPhone build has `VITE_VITRUVIAN=1`: `mjh-ios.yml` sets it
as `env` on its "Phone build" step. `package.json`'s `build:mobile` is unchanged (upstream's, and the
Android build's). A local build for the phone: `VITE_VITRUVIAN=1 npm run build:mobile`.

**Leaving the screen.** iOS may suspend the page as soon as the app leaves the screen, so the page
cannot be trusted to send the release. While a set may be loaded (a program or Echo frame was
written and no STOP has landed since), the link hands the plugin the release bytes
(`setStopOnBackground`), before the frame goes out. Then:

- the app **resigns active** (app switcher, Control Center, a call) with the release armed: the
  plugin drops any queued write, writes the release, waits for its answer (1 s at most), then
  disconnects;
- the app **goes to the background** with the release armed: the same; unarmed (no set loaded), the
  link is kept for 10 minutes at most ("Staying connected" above, reason `idle` when it is let go);
- the page wakes to a `disconnected` event (reason `backgrounded`): the set is over (the session
  raises `link-lost-during-set`, as for any drop), and a reconnect starts idle. Nothing resumes. If
  the page missed the event while it slept, its next read or write gets "not connected" from the
  plugin and the link counts as dropped all the same.

If the page is still awake, `bindKeptLifecycle` stops the set (and cancels a countdown) as well; a
3-2-1 whose timer fires late or while hidden sends nothing (`start` checks a wall-clock deadline). The
app keeps the `bluetooth-central` background mode (MJH Training restored it in build 17 for the kept
idle link; upstream had it for the Garmin), so iOS itself would not drop the link: the plugin does,
on purpose, at once with a set loaded and after 10 minutes idle. The Bluetooth prompt (`NSBluetoothAlwaysUsageDescription`) now
names the Vitruvian as well as the Garmin.

**Tests** (`capacitor-transport.test.js`, over `fake-ble-plugin.test-helper.js`): the link is picked
only on a MOBILE iOS build with the plugin; base64 round trip; connect writes nothing, subscribes
reps first, polls 100 / 500 ms; no machine or several refused; a link under 96 bytes a write
refused; STOP goes to the plugin while a program frame is in flight and ahead of queued work; the urgent lane
carries the release only; a refused frame (over 100 kg per cable, progression, not a trainer frame) never
reaches the plugin; a loaded set arms the release before its frame, STOP disarms it; backgrounding
mid-set sends the release then drops; page hidden: stop then disconnect; a drop mid-set ends the
set and a reconnect sends nothing and resumes nothing; a link left by an earlier page is released
and dropped before a new connect; a drop the page slept through ends the set at the next failed
read; an old connection's late events are ignored.

**Only a real iPhone at the machine can tell:**

- that the plugin compiles and registers in the real app (CI's `mjh-ios.yml` archive is the first
  compile) and the trainer card shows on Home;
- the Bluetooth prompt, and that the scan finds `Vee_…` by name (the name may come only from the
  scan response);
- `maximumWriteValueLength` on his phone with his machine (the connect log line); under 96 the link
  refuses to connect;
- writes with response land and answer in time (2 s limit), the 100 ms sample poll keeps up over the
  bridge, and rep notifications arrive;
- STOP's latency with a program frame in flight (the fake lands STOP first; on the phone the frame
  already handed to CoreBluetooth goes first);
- the backgrounding path: home button / app switcher / Control Center mid-set at a light load, the
  cables let go, the app comes back "disconnected" and idle;
- whether the page's own timers (the 1.5 s telemetry stop) stall when the WebView is busy; if they
  do, the stop watchdog may need to move native.

## Who may use it

**Owner decision, 2026-12-12** ("Yes, exactly"): the trainer is open to everyone using the app, with
or without a server account, behind a one-time safety screen ("Safety screen" in the rules above).
The app goes to the App Store free for any Vitruvian owner.

`control.ts` `controlGate` makes a pass in a Vitruvian build with Web Bluetooth or the iPhone plugin,
for anyone. A FRESH `/api/me` (never the cached user) decides only what the pass allows **for other
people** (its role, kept inside `control.ts`, not on the object): `admin` for `user.admin === true`,
`account` for any other signed-in user (a `user` with an id), `open` for anything else (no account:
the hook passes no fetch at all on an unpaired phone or for a guest; an error; no answer).

**Owner decision, 2026-12-12, build 19** ("I don't even want the mark box for 'Can use the
Vitruvian'"): the per-person "May use the Vitruvian" switch is gone: no admin checkbox, no
`POST /api/admin/user/vitruvian`, no `vitruvian` in `/api/me` or the admin user detail, no role for
it in `control.ts`. A `vitruvian: true` left in db.json from before is kept and ignored (not migrated,
not deleted). Hosting a live session needs only a signed-in account; acting for others is bounded by
the session itself, on the server.

| | Admin | Signed in (any account) | No account (open) |
|---|---|---|---|
| Train (your own sets) | yes | yes | yes |
| Where your sets go | the profile (synced) | the profile (synced) | the log on this device |
| Most kg per cable | 100 (the protocol's) | 100 | 100 |
| People on this phone (guests, a rotation, a group circuit) | yes | yes | yes |
| Live session (Group, "Live session") | host or join | host or join | "Needs an account" |
| Logging for people let in to your own live session (`partnerTools`) | yes | yes | no |
| Coach mode: members via `GET /api/trainer/tv/members`, "Their plans", logging into their history (`coachTools`) | yes | no | no |
| Read-only test screen | yes | no | no |

**Acting for others, checked on the server** (`api/together.js`): any signed-in, not disabled account
hosts (`mayHost`). The host's write, `POST /api/together/sessions/{id}/workouts`, is taken only from
that session's host, only while it is live, and only for someone in its `joinedStudio`: a person who
asked "I'm here in the studio" with the code and whom the host let in (`/admit` takes only a waiting
request's key, so a host cannot add anyone who never asked). Names at home still need each person's
own consent (docs/dev/partner-session.md, "Names"). Coach mode stays admin-only (and the member's own
"My coach may log my workouts" switch).

The outbox for others is unchanged: a set for someone else that meets no answer or no role for now
(the first `/api/me` unanswered, a 401 since) waits on the device and goes again with the same id.
An older server (before build 19's api) still answers `not-allowed` to a non-admin host; the panel
then says "This server does not let you start a session yet. Ask the person who runs it."

Entry points: Home's card (`views/Home.jsx` `vitruvianHere`), the `/vitruvian` route (`App.jsx`),
`TogetherJoin`'s `canTrain`, and the browser's Settings row: the build flag and Bluetooth, nothing
about the user. "Start a session" shows for everyone signed in (`TogetherPanel` has no `canHost` since
build 19). A kept link is let go on signing out or another account, never because a role changed.

The tests that pin each rule: `gate.test.js` (everyone trains, signed in acts for its live session,
admin only coaches, an old `vitruvian` field counts for nothing, an unpaired phone is never asked,
the test screen stays admin-only, the routes and the Settings and Home entries),
`control-session.test.js` "who may do what" and "the re-check never ends a set",
`VitruvianTrainer.test.jsx` "who may use the trainer" (no answer, no account; an unpaired phone logs
on the device and sees "Needs an account"; a 401 mid-set) and the safety-screen tests,
`VitruvianTrainer.together.test.jsx` (a plain signed-in host), `VitruvianWorkoutPanel.test.jsx`,
`api/test/server-admin-vitruvian.test.js` (the route gone, the field gone, an old value ignored) and
`api/test/server-together-studio.test.js` "a host with no admin and no flag" (logs for the person let
in; not for someone who never asked, is still waiting, or joined another host's session; not after
the end; not by anyone but the host).

## Coach mode (admins)

"Load my members" asks `GET /api/trainer/tv/members` (docs/dev/coach-tv.md) and shows them by first
name. A coached member's sets start from their own routine slot's `vitruvian` settings, else their
last top weight from the workouts that answer shows, else 5 kg, never over 100 kg per cable. Nothing is
shown beyond what that answer holds. A finished set is posted to `POST /api/trainer/member/workouts`
in the `remoteWorkoutOf` shape (kg per cable × 2 in the member's unit, `src: 'vitruvian'`, the
settings in `vitruvian`), and `logOutcome` decides:

- saved: "Saved for Andrea";
- 403 `level` (their "log my workouts" switch is off) or `self`: the set is filed in the coach's own
  history and the screen says so ("Logging for Andrea is off, so this set went into your own
  history.");
- no answer, 401, 503, 429: kept and retried with the SAME workout id (30 s, or `retryAfter`);
  idempotency means a retry never files twice;
- anything else (404 `not-shared` and the rest): "Not saved for Andrea."; a person no longer
  shared leaves the rotation.

**Per set, not per session.** Each set is its own workout, its id minted at Start. The endpoints are
idempotent by id and refuse to grow a workout, so per set is the only shape that saves as you go:
every set that reached the server stays saved if the tablet dies mid-session, and a retry can never
double a set. Sets still waiting to be retried are kept in the screen's memory only: closing the
screen drops them (the screen shows how many are waiting). The cost is more
history entries (and a push and an undo entry per accepted set for a member). The trainer already
filed one workout per set for oneself.

## Partner and group training (one machine)

Pure state machine: `frontend/src/lib/machine-rotation.ts` (tests beside it). The screen:
`views/VitruvianTrainer.jsx` with `components/VitruvianTogether.jsx`.

The circuit chooser and "Run a routine…" use the shared routine picker, and Coach mode can hand a
routine (and a person) to this screen: `docs/dev/coach-modes.md` (owner, 2026-12-17). A routine handed over to
train together that is not a class runs whole, as a class's parts (`lib/trainer-classes.ts`
`routinePlanOf`: each circuit with its stations and rounds, each plain machine exercise taking turns,
Next circuit / Next exercise or Auto moving on; owner 2026-12-18). Its parts with nothing on the
machine (a plain warm-up, a circuit with no machine slot) are stations-only: shown with Next, never
loaded, started or armed (`start()` refuses, Auto off there); see coach-modes.md.

- 1 to 6 people: Me, coached members (admins), people let in to the studio with the live session's
  code, guests.
- **Partner**: sets alternate A, B, A, B on the same exercise, N sets each.
- **Group circuit**: the machine is one station; the other stations are the exercises of one of the
  host's circuit routines (`lib/circuit.js` `cleanCircuit` finds them). People move between the
  machine and the stations; the host ticks each person's stations on the board, and a round closes
  when that person's stations and machine set are done. A ticked station is logged for that person
  once per round (`stationWorkout`).
- Each person keeps their own settings and weight (what they really lifted last time, built on;
  else their slot; else 5 kg: "Real weights, built on" below) and the host can change them before Start; while a set runs, that person's settings are
  locked. Every set goes through the full flow: plan check, 3-2-1, the 100 kg maximum,
  STOP. Rest is shared (the next person is on as soon as the last set ends).
- The board, in big type for a tablet across the room: "On now", "Up next: Andrea, 8 × 12 kg/cable,
  Old School", each person's sets done of N, their last reps, their stations. Skip moves to the
  next person; End finishes.
- Where each set goes: Me → one's own history; a member → coach mode above; someone let in to the
  studio → `POST /api/together/sessions/{id}/workouts` (their own history); a guest → nowhere, with
  "Guest sets are not saved. Make an account to keep these."

### Real weights, built on (owner, 2026-12-18)

"It would be cool if the user's real weights could be pre loaded and built on", "unlike Echo, which
doesn't require a weight, but TUT, Old School, Pump are helpful." Pure helper:
`frontend/src/lib/vit-weights.ts` (tests beside it); the screen calls it from `choiceFor`.

- **Where last time comes from.** You: your history, only rows done on the machine (`src:
  'vitruvian'` with their settings). A roster member with no account (a named guest): the sets kept
  for them, `S.coachLog`. A linked member: their `tv/members` workout lines, which carry only the top
  weight (no reps, no mode), so their weight is preloaded and held, never stepped. Today's sets are
  not "last time". Sets of the same mode family only: TUT and TUT Beast together, every other weight
  mode on its own. Echo is never a weight: an Echo exercise keeps its slot's settings, or your last
  Echo level and eccentric % when there are Echo sets.
- **Precedence.** (1) The last lifted, built on, when the session is newer than the routine slot's
  last save (`_f.ex`, else `_ts`), when the save time is unknown (a member's routine comes without
  one), or when the slot holds what was lifted (on its 0.5 kg grid). (2) The slot's weight when it was
  saved after the last session with another weight: the coach typed it in and meant it. (3) The
  slot's weight when nothing was lifted, else 5 kg. The save time counts only for a slot that is the
  person's own (your own routine; a roster member's routine named for them); a class's slot or a
  roster member's slot used for your set has none, so what you lifted wins. A linked member's top
  weights carry no mode and may come from other kit (a gym's cable stack), so their own slot comes
  first there, as before. The save time is the routine's, not the slot's: editing another slot of the
  routine after a session also makes this slot's weight win (shown as "from the routine").
- **Built on.** The app's own engine, `lib/progression.js` `nextPrescription`, over the last 8
  sessions (one per day, so a member's one-set-per-workout log reads as one session), in weight per
  cable in the person's unit. The rule: the slot's `prog`, else the routine's, else the profile's
  default (linear unless changed). The step per cable is half the exercise's step (the slot's `inc`,
  else the app's default: 5 kg / 10 lb for back and legs, 2.5 kg / 5 lb otherwise), floored to the
  machine's grid (0.5 kg, or whole pounds), one grid step at least. Every set at its rep target: up a
  step (18 kg × 10, 10, 10 → 20.5 kg on a row). A miss: the same weight. Misses in a row (three under
  linear): eased back (the engine's deload). Off: as last lifted.
- **The cap** (`machine.capFor`, the protocol's 100 kg per cable; there is no per-person or first-set
  cap since 2026-12-11, checked) clamps it; the board then says "the machine's most".
- **The board**, under each person: "Last time 18 kg × 10 · Today 20.5 kg" in their unit ("· eased
  back", "· from the routine" when that is why). Today is the weight on their settings now, so a
  stepper nudge before the set shows.
- **Save**: when everyone is done (the Done view, or a last stations-only part's card), a "Save Sam's weights" / "Save my weights" tap per
  person writes the weight each exercise was last lifted at this session into the slot it came from:
  only `kgPerCable` (0.5 kg steps), the mode, reps, cues and sides stay; not an Echo slot or one set to
  another mode family. You: your own routine's slot (never a class's, which every guest starts from,
  nor a roster member's). A roster member: the coach's routine named for
  them ("Sam · …") when that is the one loaded. A linked member: not saved ("Sam's routine is in their
  own app: change it there."). `POST /api/trainer/ops` `routine.put` exists, but it replaces the
  routine's `ex` whole and the trainer only has the trimmed `tv/members` copy, so sending it back
  would strip the member's slot fields; left out. Nothing is ever saved without the tap.

### Sides: one-sided exercises (owner, 2026-12-18)

`frontend/src/lib/machine-sides.ts` (tests beside it). A cable lunge, a single-arm row, a single-leg
RDL is a **Left and a Right per set**:

- **Which**: the routine slot's "per side" switch (`side: true`) or its own order
  (`vitruvian.sides`), else the name: the catalogue's single arm / one leg / unilateral
  (`isOneLimb`), plus lunges, split squats, step-ups, kickbacks (not two-arm or rope ones), woodchops,
  Pallof presses, side bends, hip abduction. "Alternate" moves are not (both sides in one set).
- **The order, people taking turns**: "Both sides, then switch" (A left, A right, B left, B right;
  the default) or "Alternate by side" (A left, B left, A right, B right). The coach's setting
  `S.vitSidesMode`, the slot's `vitruvian.sides` over it, and the board's **Sides** toggle over both
  for the session. A side is half a set: "1 of 3", group rounds and Done count after the Right.
  Each person keeps their weight for both sides. Two-sided exercises keep the rotation's turns.
- **Solo**: Left, then Right, then the next set (the routine steps on after the Right); a "per side"
  slot with no machine settings runs half its reps per side (its `reps` are both sides together).
- **A class's one-sided move** is already two slots (`superset.side` 1 and 2): it is shown as Left and
  Right, never expanded again. People taking turns there go Left for everyone, then Right (the
  class's order, whatever the setting; no Sides toggle there). A one-sided move in a single class
  slot is expanded, so it takes two machine sets per round.
- **Shown and said**: "On now: Sam · Left", "Up next: Sam · Right, 8 × 12 kg/cable, Old School", the
  row's status with its side, the countdown, the live view, the camera and the TV (`who`). With Voice
  rep sounds: "Sam, left side" when a rotation starts or the turn moves, "Right side" after your left.
- **Auto**: the same person's other side follows with the short gap only (no full rest); someone
  else is "Arm for <Name>" as always. The learned handle band is kept per side.
- **Logged**: each side is its own row tagged `side: 'L' | 'R'` (shown as Left / Right in the
  workout), and the note says "Left side" or "Right side" (a server that keeps only known set fields
  still has it there).

## Partner sessions (friends with an account): now the live session's studio side

Since 2026-12-11 (owner: "one button and one code") there is no separate partner session. Friends
with an account join the live session (`docs/dev/partner-session.md`) with its code and "I'm here in
the studio"; the host lets them in; the trainer offers them as chips; their sets go into their own
history through `POST /api/together/sessions/{id}/workouts`, host only, while the session is live,
idempotent by the workout id, marked `_by: {kind: 'partner', name: <host first name>}` as before.
The session is kept across a restart. `#/partner/<code>` links open the same join with "here in
the studio" picked; `api/partner-sessions.js` and `views/PartnerJoin.jsx` are gone. Details and
tests: `docs/dev/partner-session.md`, "One code: the studio side".

## Shared settings shape

One plain JSON object describes a Vitruvian set on every device on an account (web, iPhone, Apple
TV). `frontend/src/lib/vitruvian/settings-shape.ts`, `cleanVitruvianSettings`, tested in
`settings-shape.test.js`.

```json
{ "v": 1, "mode": "oldSchool", "kgPerCable": 5, "reps": 10 }
{ "v": 1, "mode": "echo", "echoLevel": "hard", "eccentricPct": 75, "reps": 8 }
{ "v": 1, "mode": "pump", "kgPerCable": 7.5, "justLift": true }
```

| Field | Values |
|---|---|
| `v` | `1` (may be left out when writing; a reader refuses any other number) |
| `mode` | `oldSchool`, `pump`, `tut`, `tutBeast`, `eccentricOnly`, `echo` |
| `reps` | working reps, whole, 1..30 (warm-ups not counted); absent when `justLift` |
| `justLift` | `true` for no rep target (the trainer's open Just Lift set writes it on its logged row; a routine slot with it is not run) |
| `kgPerCable` | every mode but Echo: 0.5..100 in 0.5 steps, always kg; logged weight is twice this |
| `echoLevel` | Echo only: `hard`, `harder`, `hardest`, `epic` |
| `eccentricPct` | Echo only: whole percent 0..150 (the trainer allows all of it, with a warning above 100) |
| `progressionKg` | -3..3 kg per rep, absent = 0 (the web trainer runs only 0) |

A reader drops unknown fields and refuses (null) what it cannot describe; it never guesses.

Where it lives:
- **On a routine's exercise slot** as `vitruvian`: `routines[].ex[].vitruvian`. It rides with the
  routine through sync (routines merge as whole records, so no merge change was needed) and through
  plan export and import (`plan-share.js` cleans it both ways, and keeps it in kg in an lb plan).
  The lift view has one button, **"Save to a routine…"** (owner, 2026-12-11), hidden when no
  routine has the exercise on screen. Its sheet lists the targets and writes ONE slot: the routine
  and slot index the set was started from, or, for a set not started from a routine, the routine
  picked among those with the exercise (or nothing). It never writes while someone else is training:
  one account often holds several clients' routines that share an exercise (`slotMatches`,
  `routinesWith` in `lib/machine-rotation.ts`; screen test "only ever the one slot").
- **On a logged set row**: `src: "vitruvian"` and `vit: <the settings it ran>`, next to the usual
  `w`, `r`, `done`. Other devices can show the set as a machine set (`isVitruvianRow`).

## First loaded set (Michael, at the machine)

The first time the app puts a load on. Chrome on the Mac (or Android), the server's address,
signed in as the admin.

**Before**
- [ ] Close Vitruvian's own app and workoutmachineappfree everywhere (one connection at a time).
- [ ] Machine on, nobody near the cables, handles resting in their docks.
- [ ] Home → **Vitruvian trainer** (or Settings → Account in a browser). If it is missing: not a
      Vitruvian build, or not Chrome/Edge over https. The first time, read the safety screen and tap
      **I understand**.

**Connect**
- [ ] Tap **Connect**, pick `Vee_0000BC2C_1A519140`. The status turns green; the machine's lights
      may turn pink (that is the init preset, as workoutmachineappfree does).

**The set: 5 kg, Old School**
- [ ] Exercise: Cable seated row (or the one you are doing). Mode **Old School**. **5** kg per
      cable (start light: there is no cap since 2026-12-11). Reps: **5**.
- [ ] **Handles in hand**, standing in position. **STOP within reach**: the red button, or the
      space bar / Escape on the Mac keyboard.
- [ ] Tap **Start set**. 3-2-1 (Cancel stops it), then the cables load.
- [ ] 3 warm-up reps, then 5 working reps. Watch the count, the two range bars, the tempo.
- [ ] Try STOP once mid-set: the load should let go at once. Note how fast.
- [ ] Next set: let it finish on its own; it stops after the 5th working rep and the set appears
      in History.

**Bring back**
- [ ] Did the load let go on STOP, and on the last rep? How quickly?
- [ ] Did the reps count by themselves ("counted by the machine") or from the handles?
- [ ] Any alarm (WARN, SPOTTER, DELOAD, "no readings")?
- [ ] One tape-measured pull (how far the handle went), to settle the position unit.
- [ ] What "Peak load" showed against the 5 kg set. It is the sample's load field read as kg
      (u16 / 100); at rest it read 2.50, pulling 0.30, retracting 4.00, so its meaning under a
      program is unverified.

## What is a guess (UNVERIFIED)

The byte layouts below match **both** references and Cable's golden-byte tests; what is unverified
is how a real machine responds. Each item is also marked UNVERIFIED in the code. Rows settled by
workoutmachineappfree working on Michael's machine are now the trainer's behaviour (see "The
trainer"): connect sends the reset and the preset, a set starts with its frame alone, writes are
with response; the table keeps the read-only layer's view.

| Question | What the code does now | Why it is a guess |
|---|---|---|
| Init on connect | Nothing sent on connect. `initFrame()` (`0A 00 00 00`) and `initPresetFrame()` (34 bytes) exist, tested against both references | The JS app sends `0A`, then the preset 50 ms later; Cable's Android app sends nothing. The "preset" is just the LED colour frame (pink, 0.4). |
| Which command releases the load | `0A 00 00 00` (reset) | Both apps send it to end a set. Cable's comments call `50 00` the "official" stop, but nothing sends it. |
| Start/stop `03` / `05` | Not used; kept for testing | Only Cable's protocol tester sends them. In both working apps, sending the mode frame is the start. |
| Reset before each set | Read-only layer and the `resetBeforeStart` option: sent (reset, 50 ms, frame). The trainer: not sent, as workoutmachineappfree | Cable's web app does; Cable's Android app does not. |
| Keep-alive / heartbeat | The trainer: the property read every 500 ms, as workoutmachineappfree; no heartbeat write | Cable's Android app polls every 500 ms and heartbeats every 2 s; the web app and the JS app do not. Without it the link might drop, which at least raises the disconnect alarm. |
| Progression | Refused (only 0) | Cable subtracts it from the base weight (so a negative value raises the load); the JS app does not. |
| What the machine does when the link drops mid-set | Alarm only | Neither reference documents it. |
| Position sign | Signed, s16 / 10 mm (Cable) | The JS app reads it unsigned and throws away small negative values. |
| Status bits | `0x8000` deload occurred (stops the set), `0x0040` deload warning, `0x0020` spotter | Read only by Cable's Android app, meanings from its log messages. |
| Write with or without response | Up to the transport | The references disagree. |
| A 96-byte frame in one write on iPhone | Assumed. The link logs `maximumWriteValueLength` with and without response at connect and refuses to connect if the with-response figure is under 96 | iOS negotiates the MTU itself, and may report a fixed figure for writes with response whatever the MTU, so that guard may never fire; the without-response figure in the log is the one that shows the real MTU. Not seen on his iPhone yet. |
| Calibration (warm-up) reps | Always 3 | The JS app fixes 3; Cable's web app clamps 1..3. His machine does 3 whatever the frame says (build 5, 2026-12-11): never send anything else. |
| The mode-profile numbers | Copied as captured | Their meaning is undocumented in both references. |
| Auto's grab thresholds | Rest: inside the band and under 3 units/s for 500 ms. Grab: over the band by 5 units (or 10 % of the range) with 8 units/s held 200 ms. Band: learned bottom + 5 % (2 units at least), or 3 units over the settled baseline | The position unit is unknown and nobody has watched an unloaded machine's positions while the handles rest or are picked up. Chosen to miss a lift rather than invent one. |
| Coaching cue tolerances | `COACH` in `coach-cues.ts` (see "Coaching cues") | Chosen on paper from simulated position streams; never heard against a real set. |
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
- [ ] Echo, Hard, eccentric 100 % (the default since 2026-12-11): it adapts and lets go at the end.
- [ ] Two lifters taking turns on one machine: the weight switches with the person.

**The maximum**
- [ ] The + button stops at 100 kg per cable (220 lb); nothing over it is ever sent.

**Afterwards**
- [ ] Keep the command log of every test session.
- [ ] Only once every box is ticked, and the disconnect behaviour is known and acceptable, raise the
      question of switching the flag on for supervised sessions. Clients sign a waiver naming the
      software as unofficial and coach-supervised.

## Up next (owner, 2026-12-18)

Between sets, in a plan (a Solo routine or shelf workout, a Group class or handed routine, people
taking turns, a stations-only part), the trainer shows a card for what comes next
(`components/UpNextCard.jsx`, built in `views/VitruvianTrainer.jsx`, pure parts in
`lib/up-next.ts` and `lib/up-next-cues.ts`). It is gone as soon as a set or its countdown starts.
It only shows: Start, Lift to start (Auto) and how sets start are unchanged.

- **The exercise:** its name and the app's own picture (`<Media>`, so the animation quality
  setting applies; nothing for a custom exercise without one).
- **The machine's mode, Vitruvian exercises only:** a small "Vitruvian" tag, the mode and the
  weight exactly as the trainer shows it for that mode, then the mode's line in the owner's words:
  Old School "Like a barbell. The same weight up and down.", TUT (and TUT Beast) "The slower the
  better.", Pump "The faster the better.", Eccentric "Control the descent. No weight on the way
  up.", Echo "Matches your effort, so you can only go so fast." No "up to" or "max" wording.
  A station off the machine never shows a mode.
- **The format, any exercise:** the plan line (`planLine`: format, sets × reps or time, rest,
  about how long; circuits through `lib/circuit-copy.js`), and what the format means with the
  part's own numbers (`formatExplainer`: straight sets, superset or tri-set/giant set, circuit,
  AMRAP, EMOM, intervals, run/walk). There is no "for time" format in the app, so none here.
- **Cues:** the coach's own ("Your cues" in the exercise sheet, `slot.ownCues`, up to 4 lines of
  80 characters, carried in plan files, dropped when the slot's exercise is replaced), else 3 or 4
  shortened from the catalogue steps (`cuesFor`: English is trimmed by rules; other languages get
  their first three sentences, cut at a word).
- **The rest:** a big countdown in Quick's colours (green, amber "Rest's up" at 0:00 for 15 s,
  then red "Too long"; `restClock`, checked against `quick-rest.ts`).

**Each person's own rest when taking turns.** A person's rest starts when THEIR set ends (not on
a Left half) and lasts the part's rest (or the profile's). The board shows each waiting person's
own countdown; beside the card's big time it says "Sam · Left", then "Sam · Left · ready" (the
TV's line keeps "ready in 0:20"). The rest is information, not a lock (owner, 2026-12-18: "It can
interrupt their rest if it wants to"): with Auto, Lift to start arms for whoever is up as soon as
the machine is free, after Auto's usual 2 s gap, mid-rest or not, and their rest stops when they
grab. In a rotation without stations the "Arm for <Name>" tap is gone; a group circuit with
stations still waits for it. The same person's other side keeps the 2 s gap. Solo and a Group
class work the same way (one timer from the end of the set, shown on the card). Quick keeps its
own rest timer. UNVERIFIED at the machine.

**Said aloud** (`S.vitSpeakUpNext`, "Say what is next" in the trainer settings and in Coaching
defaults; unset, it follows Voice rep sounds): once per exercise, queued behind what is being
said, cut when a set starts, and brief: "Next: goblet squat. TUT, 3 sets of 8, 90 seconds rest."
then the first cue only when the voice cues are on. A circuit or a machine superset is said as the
part: "Next: circuit 2, 3 rounds. First: goblet squat." The format and mode lines are not said.
The catalogue cues are said only in the language they are written in; the coach's own always.

**On the TV** (`TvState.upNext`, `TrainerTVPlugin.swift` `applyUpNext`): between sets the card
replaces the camera: name, who and side, the Vitruvian line, the mode's line, the rest big in its
colour, the plan, the format line, the cues; the app's own 180 px still when the page names one
(`exercise-media/still/<id>.webp` from the app bundle, nothing else). The moving demo stays on the
phone. The set starting brings the camera and count back. `-MJHTrainerTVDemoUpNext YES` shows a
sample.

Not there yet: a running EMOM minute clock or AMRAP time left (the trainer runs no clock for
those; the card shows their plan line and meaning), handle or cable positions (not in the
catalogue), and catalogue steps that name a side ("right foot forward") even when the trainer
starts on the left.

## Strength check (owner, 2026-12-18)

Also called the Strength assessment. A fixed-protocol Echo test that gives objective force readings,
used in coaching and offered to new members as their baseline. `frontend/src/lib/strength-check.ts`
(pure, imports nothing from `lib/vitruvian`; tests beside it), the trainer runs it, the card shows it.

**The protocol, the same every time** (so two checks compare):

- 1 to 3 moves. Default: a one-leg press (catalogue 2611 "lever horizontal one leg press": the
  catalogue has no cable leg press, it is done on the machine and logged under that id), a single-arm
  row (0189) and a single-arm chest press (11764). Two-sided options: seated row, deadlift, squat,
  bench press, shoulder press (both cables, compared cable against cable).
- Per move: **2 warm-up sets of 5 reps at Echo Hard** (the easiest level), each side for a one-sided
  move, then **the test: 3 all-out reps per side at one fixed Echo level** (default Harder) and
  eccentric % (100). The machine always does its 3 Form check (calibration) reps first, so a test set
  is 3 calibration + 3 test reps; only the 3 test reps are read.
- Setup notes per move (seat, strap, stance) are kept with the check. The next check starts from the
  last one's moves, level and notes (`nextSetup`); a level changed from last time is said in the sheet.
- Real counts: the default three one-sided moves are **18 machine sets** (2 warm-ups + 1 test, × 2
  sides, × 3 moves), each with its 3 Form check reps. That is more like 15 to 20 minutes than 10 with
  rests; one move is 6 sets.

**How it runs.** No new machine control and nothing in `lib/vitruvian` changed. The setup sheet
(`components/StrengthCheckSetup.jsx`, from Solo's "Strength check" row or a hand-off) makes a routine
(`checkRoutine`, never saved to the routines) that runs in **Solo** like any other: a warm-up slot
(2 sets) and a test slot (1 set) per move, one-sided slots marked `side: true` so Solo does Left then
Right. `start()` sends a check step exactly as its slot says (Echo, its reps, its level) whatever the
controls show. The line under the run bar says "Warm-up 1 of 2 · Easy, about half effort" or "Test: 3
all-out reps · As hard and fast as you can on the way up". When the last set is in, the result card
opens.

**The trace.** `components/VitruvianMachine.jsx` now keeps every sample the link already polls while a
set runs (`{ t: time seen, a/b: positions, la/lb: loads kg, wu/w: warm-up and working counts }`, at
most 4,000) and hands it to `onFinished(r, { trace })`. It only listens (try/catch, like the cues);
the session, STOP and the link are untouched. The trainer reads it only for a check set and drops it
after filing.

**The numbers** (per side, over the lifting part of each test rep: lowest cable position to highest):

| Figure | How |
|---|---|
| Peak | highest force, kg: both cables added (two-sided) or the working cable (one-sided: the cable that travelled more), best of the 3 reps |
| Mean | average force over the lifting part, averaged over the reps |
| Curve | force at 0, 5, … 100 % of that rep's own travel (21 points, interpolated, readings that go back down the way are skipped), averaged over the reps |
| Range | cable travel in the machine's position units (UNVERIFIED as mm: the doc above notes a ~2.7 m pull read 141.5), averaged |
| Top speed | fastest travel per second over two-reading spans (~10 readings a second, so coarse) |
| Left v right | (stronger − weaker) / stronger by peak; 10 % or more is flagged. Two-sided: cable A as left, cable B as right, as the cable bars draw them |
| v last check | the latest earlier check with the same move, sides, level and eccentric %: % change in peak and mean; otherwise "set up differently", no percentage |

The card says it plainly: force readings for that movement and setup, not a clinic measure of joint
torque; range and speed are the machine's own position readings, for comparing checks.

**Where it is kept.** On the set rows themselves, as `sc` (`{ id, i, role: 'w' | 't', lvl, ecc, sd?,
setup?, m?, cab? }`), so it rides every path a set already takes: your session workout (finishedRow
keeps it), sync (whole workouts), a roster client's `S.coachLog` (`withSet` keeps set fields), "Move
their sets to their account" and a coach logging for a member (`api/trainers/ops.js` logSet keeps a
cleaned `sc`, `api/trainers/strength-check.js`), and a member's projection to their coach
(`projections.js` cleanSet keeps it). Warm-up rows are also `phase: 'warmup'`, so Progress's lifts and
records leave them out. Only summaries are stored, never the samples. `checksOf()` reads the checks
back from any of those lists.

**Where it shows.** The Strength check card (`components/StrengthCheckCard.jsx`): the latest check
(or any, by date chip), per move the figures per side with the change since last time, L/R, the curve
(SVG, left in the accent, right in teal), the setup notes, and every check side by side. In your own
Stats (Lifts, a card in Customize), a member's Progress tab, and a roster client's Progress sheet.
Start points: the card's "Start a strength check" (where the trainer can be reached), a roster
client's page in Coach mode ("Strength check": their sets kept for them on your account), Solo's
"Strength check" row, and on Home for someone new (2 workouts or fewer, no check yet) "Set your
baseline: a strength check of about 15 minutes", with Not now (kept on the device). The hand-off
(`lib/trainer-handoff.js` `{ strengthCheck: true, person? }`) only opens the setup sheet: it never
connects or starts a set.

**Needs the machine (UNVERIFIED):** that the trace's loads during an all-out Echo rep are the force
(peak and mean look right against the machine's own readout); the position unit (range, speed); that
cable A is the lifter's left for a two-sided move; that a one-leg press and the two single-arm moves
put the load on one cable, and which; that Echo Harder lets an all-out rep reach a true peak (or
whether Hardest or Epic reads better), and how repeatable the peak is between two checks a day apart.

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
