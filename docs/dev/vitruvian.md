# Vitruvian machine control (MJH Training fork)

The first, safe layer of driving a Vitruvian Trainer cable machine from the app. It is **off** and
cannot be reached: there is no screen for it, nothing in the app imports it, and it only switches on
in a build made with `VITE_VITRUVIAN=1`. Even then, the real Bluetooth transports are stubs, so this
layer cannot move a machine yet.

The protocol is reverse-engineered and unofficial. Vitruvian does not document, endorse or support
it, and a firmware update could change what these bytes mean without warning.

## What is built

All in `frontend/src/lib/vitruvian/`, TypeScript, pure, tested with vitest:

| File | What it does |
|---|---|
| `protocol.ts` | The command frames: the 96-byte program frame (Old School, Pump, TUT, TUT Beast, Eccentric Only), the 32-byte Echo frame, reset/release. Telemetry parsing: the sample (positions, loads, status bits) and the reps counters (24-byte and legacy). The builders refuse out-of-range values (RangeError) instead of encoding them. |
| `transport.ts` | The transport interface the safety layer talks to, an in-memory `FakeTransport` for tests, and **stubs** for Web Bluetooth and a Capacitor BLE plugin (they throw "not built yet"). |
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
`gate.test.js` fails if any file outside `lib/vitruvian` imports it; a future screen that does must
check `vitruvianEnabled()` and be added to its allow-list with its own flag-off test.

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

## Light-load test checklist (before this is ever switched on)

This can only be run once a real transport is built. Run it on **each** machine in the gym, on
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
