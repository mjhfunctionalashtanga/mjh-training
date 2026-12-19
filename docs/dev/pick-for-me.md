# Pick for me: the engine (MJH Training fork)

Owner, 2026-12-18. Workouts live once in a library (Functional Ashtanga, Vitruvian, Circuit:
Vitruvian only, Row only, Kettlebell/Dumbbell only, Bodyweight only, Mix & match), programs couple
them (A/B alternating), clients are tagged on. A member taps **Pick for me**, says what they have
today (Vitruvian, Weights, Bodyweight, Rowing; any mix) and how long (20, 30, 45, 60 min), and gets
the right workout for where they are in their program. When no saved version of that step fits,
the owner's call: **build one**, swapping exercises and keeping continuity (same focus, same place
in the program).

This round is the engine only: pure helpers with tests, no UI, no storage. The UI that drives it
(the Choose a workout sheet's Quick change rows, Pick for me, previews saved only on Start) is in
[plan-programs.md](plan-programs.md) ("Choose a workout");
it calls `buildVariant` through `lib/pick-apply.ts` with `how`, `with`, `minutes`, `saved` (the
step's own versions, built ones left out), `group` (`isGroupWorkout` of the step's base) and
`kit` (['pullupBar'] from "I have a pull-up bar"), and keeps the link by saving a started build
as a routine with its `continuity`.

| Piece | File |
|---|---|
| The movement model: pattern, family, muscles, one-sided, equipment class, complexity | `frontend/src/lib/movement-model.ts` |
| The coach's swap lists and the ranking | `frontend/src/lib/exercise-swap.ts` |
| Prescription translation and fitting to a time | `frontend/src/lib/prescription.ts` |
| How: supersets, AMRAP, EMOM, timed circuits | `frontend/src/lib/workout-format.ts` |
| `buildVariant`, `equipmentTags`, the program shape, `pickFor` | `frontend/src/lib/pick-for-me.ts` |
| Made-up sample workouts (no real person's) | `frontend/src/lib/pick-for-me-samples.test-helper.js` |
| The sample printed (below) | `node frontend/scripts/pick-for-me-sample.mjs [--all] [--md]` |

## The movement model

`makeLibrary(exercises)` indexes a list once (the catalogue `EXDB`, or `allExercises(S)` with your
own exercises); `lib.movement(id)` gives, cached per exercise object:

- **pattern**: squat, lunge (single-leg knee: split squats, step-ups), hinge, bridge (hip thrust,
  glute bridge), hipExt (kickbacks, hip extensions), kneeExt, kneeFlex, hipAbd, hipAdd, hipFlex,
  calf, hpush, vpush, fly, hpull, vpull, shrug, elbowFlex, elbowExt, lateralRaise, frontRaise,
  rearDelt, rotatorCuff, forearm, antiExt (plank, dead bug), antiRot (Pallof, bird dog), rotation,
  flexion, lateralFlex, spinalExt, carry, conditioning, mobility, neck, unknown.
  Read from the name first: **the earliest movement word wins** ("dumbbell lunge with bicep curl"
  is a lunge, "kettlebell swing clean grip front squat" a hinge). "press" and "raise" alone go by
  the target muscle. Catalogue cardio is conditioning; stretching, yoga, mobility, pilates and
  rehab are mobility. No word: the target muscle (lats → vpull). Your own exercise with no fields
  and no movement word is **unknown** and is kept, never swapped blind.
- **family** (knee, hip, push, pull, arms, shoulders, core, conditioning, mobility): the second-best swap.
- **muscles**: the catalogue's target and secondary muscles.
- **oneSided**: `machine-sides.ts` `isOneSided` (the trainer's rule), plus hip extensions,
  side-lying raises, clams and fire hydrants.
- **eq** (equipment class): vitruvian, cable (a gym cable stack the machine cannot do), dumbbell,
  kettlebell, barbell (also EZ, trap bar, landmine), bodyweight, rower, band, machine,
  cardioMachine, other, unknown. Every catalogue equipment word is mapped (tested). The rower is
  catalogue `1161` (its equipment says "leverage machine"). Your own exercises: by the name.
- **complexity** 1 to 3 (machine and isolation 1, free-weight compound 2, barbell squat/hinge/
  press, olympic, plyometric, pull-ups, dips, pistols 3); also `hold` and `distance` from the catalogue.

**What counts as Vitruvian**, as the trainer decides it (`views/VitruvianTrainer.jsx` `canRunSlot`):
a slot with machine settings whose mode the trainer runs (oldSchool, pump, tut, eccentricOnly,
echo) and not Just Lift, or an exercise in `cable-exercises.ts` `cableExercises()` (the floor
anchor, the gym's attachments, the belt squat and the strap-coupler row). The modes are copied, not
imported: `gate.test.js` forbids new imports from `lib/vitruvian`. A slot with machine settings is
Vitruvian whatever its exercise.

## The ranking

`rankSubstitutes(movement, lib, { allowed, fallback, avoid, seed })`, in tiers:

1. the coach's list (`CURATED`, pattern × equipment) in the equipment picked today
2. the coach's list in body weight (`fallback`: always at hand)
3. any other exercise of that pattern in that equipment, plain ones only (no "form check", camera
   angles, "v. 2", stability ball, bosu, chairs and tables, bands, deficits, complexes; no
   stretch-class exercise for a lift; no jumping for a lift that does not jump; not a 3 for a 1 or 2)
4. the same in body weight
5. the coach's lists for a neighbouring pattern (`CROSS`, then the family): a fly becomes a push-up,
   a hip thrust on the machine a cable Romanian deadlift
6. the same target muscle, plain ones only

Within a tier: not already in the workout (never twice while anything else will do), the equipment
nearest the original (`EQ_NEAR`: from the machine to dumbbells before barbells; from a barbell to
dumbbells), the same laterality (a one-arm row stays one-armed), the most movement words in common
(two or more, equipment, posture and side words left out, so a Bulgarian split squat stays
Bulgarian and a hammer curl a hammer curl, but "pull" alone does not turn a pull-up into a cable
twisting pull; for push-ups the angle flips and counts double: an incline press is a **decline**
push-up), then the list's order, then not harder. Deterministic; a `seed` picks among the equally good top three.

Every curated id was copied from a catalogue query; the test checks each exists, is in the
equipment it is listed under and moves in its list's pattern (or family, or `CROSS`). A second test
runs every loaded catalogue lift (cable, dumbbell, kettlebell, barbell) through each pick: the top
swap is always in equipment the member may use, never itself, never junk.

## Prescription

`translateSlot(slot, from, to, { inClock })` keeps the slot's sets, rest, superset or circuit and
note, and drops everything that belonged to the old exercise: machine settings, weight, pyramid,
increment, warm-up rows, planned substitutes, progression rule. **No weight crosses equipment**; the
member picks the load (`rx.load`: 'choose', 'machine' to set on the trainer, 'bodyweight', 'none').
A swap onto the machine never invents settings (the trainer runs a cable exercise without them).

- Vitruvian modes off the machine: TUT and Echo → tempo 3-0-1-0 (slow lowering), eccentric-only →
  4-0-1-0, Old School and Pump → none. A slot's own tempo stays when it is not a machine slot.
- Loaded → body weight, reps by pattern (factor, floor, cap): squat ×1.5 (12 to 25), lunge ×1.25
  (8 to 20), hinge ×1.25 (8 to 15), bridge ×1.5 (12 to 25), push-up ×1.5 (10 to 20), fly ×1.25
  (10 to 20), pike push-up ×0.75 (5 to 12), inverted row ×1.25 (8 to 15), pull-up ×0.6 (3 to 8),
  triceps ×1.25 (8 to 15), raises ×1 to ×1.25, calf ×1.5. The rule of the new exercise and of the
  old one are both worked out and the lower wins (a triceps extension 12 → 15 close-grip push-ups,
  not 18; a lateral raise 12 → 9 pike push-ups). A 4 × 6 bench becomes 4 × 10 push-ups.
  Body weight → loaded: high reps come down (×0.6, 8 to 15).
- A hold (plank, side plank, wall sit): seconds, about 3 s a rep, 20 to 60 s; per side when one-sided.
- A carry: metres (30 m), unless it is a timed circuit station.
- The rower: timed. A circuit station keeps its time; any other set is a 60 s piece with at least
  60 s rest. With Rowing picked and nothing to row in, a **5-minute row opens the session**.
- A timed circuit station stays timed (40 s of KB swings → 40 s of hip thrusts), per side when it
  was and the new exercise is one-sided too.
- Sides: machine settings count one side; a slot's own `reps` on a "per side" slot are both sides
  together (history.js). One-arm → two-arm halves the total; two-arm → one-arm doubles it
  ("3 × 10 each side").

## Fitting the time

`fitMinutes(ex, target, moveOf)` uses `routine-tags.js` `estimateMinutes` (sets × (work + rest), a
circuit by its rounds, gaps and rest after), fed without the name so the name's "45 min" does not
answer for it. It changes one unit at a time until within ±10 % (at least 2 min):

- a circuit or intervals: rounds (every member's `sgCircuit.rounds`, and a circuit's sets with them);
  an EMOM its count, an AMRAP its cap; a superset or a lift: sets.
- Shorter: accessories first, then the main lifts (squat, lunge, hinge, bridge, presses, rows,
  pulls, carries), the most-kept first; main lifts keep 2 sets, circuits 1 round.
- Longer: main lifts first, one more set each before a second to any; at most 2 more, at most 5 sets.
- The warm-up (a group named Warm-up/Prep/Mobility, all mobility, or an opening cardio piece such
  as the 5-minute row) is left alone; only when nothing else can go is a warm-up of sets shortened,
  to 1 set (the opening row never).
- Only when nothing is left to trim does a trailing block go, accessories first; the first two
  blocks of work always stay. `dropped` lists them; the swap list leaves them out.

**Found on the way (not changed here):** `routine-tags.js` counts a "per side" slot's reps twice
(`workSec` doubles reps that are already both sides), so the time chips overestimate one-sided
work (a 3 × 20 per-side Bulgarian split squat reads as about twice its time), and it reads no
cardio minutes (`{ mode: 'cardio', min: 10 }` counts as about a minute and a half). `minutesOf`
here hands it one side's reps and cardio as seconds; the tags file should get the same fixes in
its own round.

## buildVariant

`buildVariant(workout, { equipment, minutes, exercises, kit?, group?, step?, programId?, bodyweightAlways = true, seed? })`
returns

```js
{
  workout: { ...routine, id: 'pick-<sourceId>-<hash>', name: 'Strength A · Bodyweight · 30 min', ex, continuity },
  swaps: [{ index, fromId, toId, from, to, reason: 'equipment' | 'rowing' | 'none' | 'added', rx, text }],
  continuity: { sourceId, step?, programId?, equipment, kit, group, minutes },
  minutes: { before, after, target, fit: 'ok' | 'over' | 'under' },
  dropped: [exerciseId…],
}
```

- Same structure: circuits, supersets and order stay; only exercises change.
- Kept as they are: anything the member can do (Vitruvian slots with Vitruvian picked, weights with
  Weights, body weight always), mobility and warm-up moves, your own exercises the model cannot read.
- Rowing picked: the rower takes the first conditioning station of each block (one per circuit).
- The name: the source's name without its old equipment, place and minutes parts, then the pick
  ("Weights + Rowing") and the time, so `routine-tags.js` reads the right minutes and no stale
  "Studio". The source's own `tags`, `folder`, id, sync stamp `_ts` and `origin` (a library or
  trainer copy) are not inherited; the id is a hash of the source, the pick, the time and the seed
  (same input, same id).
- `swaps[].text` is plain English for logs and this doc; the UI should word its own from the
  structured fields (`from`, `to`, `rx`), in all 26 locales.

### Kit: the pull-up bar

Owner, 2026-12-18: a **Pull-up bar** choice. `kit: ['pullupBar']` (`KIT`, default none).

- `Movement.needsBar`: a body-weight move that hangs from or rows under a bar: pull-ups, chin-ups,
  muscle-ups, hanging raises and holds, scapular pull-ups, **inverted rows of every kind** (under a
  table, between chairs, with a sheet, sliding on the floor: the owner counts them as needing a
  bar), parallel-bar, ring and chest dips, front and back levers, wall bars, monkey bars and
  suspension straps (they hang from something). Not: bench, chair and floor dips, a yoga backbend,
  lying stretches (157 catalogue moves). Every one of them has a bar-free swap.
- Without the bar nothing that needs one is offered, and a pull-up already in the workout is swapped
  (it is body weight, but not at hand). The bar-free pulls, best first: **bodyweight row in a
  doorway**, one-arm towel row, bodyweight squatting row (rows); **sliding floor pulldown on a towel**
  (pulldowns); **lying biceps curl with a towel** (curls); prone Y raise, floor T raise, snow angel
  (rear delts, shoulders); hanging leg raises become reverse crunches, bar dips push-ups. Their reps
  go by the row's rule (a towel pulldown is no pull-up: a 10-rep pulldown becomes 13, not 6), and a
  pull-up or chin-up swapped for one doubles, 8 to 15 (6 pull-ups → 12 towel pulldowns).
- With the bar: pull-ups for a pulldown, inverted rows for a row, as before.
- The name says so: "Upper Push Pull B · Bodyweight + Pull-up bar · 45 min". `continuity.kit` keeps
  it, and the id differs from the bar-free one.
- `equipmentTags(rt).kit`: `['pullupBar']` when anything in it needs a bar (or its own `kit` field
  says so). `pickFor({ …, kit })` uses a saved version only when its kit is at hand; without the bar a
  pull-up day is built bar-free.

### Classes: one Vitruvian station per circuit

Owner, 2026-12-18. `group: true` (a class or other multi-person circuit) keeps **at most one
Vitruvian station per circuit**, the way the classes are built: the machine station that is there
stays (a second one is swapped), and on "Vitruvian only" the other loaded stations go to body weight
(bar or not, as above), or to the rower for a conditioning station when Rowing is picked. A circuit
with no machine station may get one. `group: false` (one person alone, no queue): every loaded
station may go on the machine. `pickFor` for a class does not use a saved version with two machine
stations in a circuit as it is (a one-person version saved earlier); it builds one.

When not given, `group` is `isGroupWorkout(workout)`: the workout is a class **by its name**, as the
routine list files it under Classes ("Class 003 · …", "Small group …"). Not by its shape: the coach's
one-person workouts are 3 circuits × 4 stations too. `continuity.group` keeps what it was built for.

## How × With × Duration

Owner, 2026-12-18, the final picker: three independent choices. `buildVariant(workout, { how, with,
minutes, kit?, saved?, … })`, `pickFor({ …, how, with, minutes, kit? })`. Every combination builds
(tested: 4 sample workouts × 5 formats × 3 kits × 5 lengths, plus Free reign).

**How** (`lib/workout-format.ts`, in the app's own shapes so the trainer, the circuit player and Up
next read them like any routine):

| how | What it does | Shape |
|---|---|---|
| `sets` | the structure as it is (the old `regular`) | as saved |
| `superset` | pairs exercises that do not compete: push with pull, then upper with lower, then core; a main lift takes an accessory before another main lift; the warm-up stays first; leftovers are straight sets | `sg`, `sgName` "Superset n", `sgRest` 60 to 120 s after each pair, the same sets on both |
| `amrap` | 1 block up to 20 min, 2 up to 40, else 3, up to 5 stations each (main lifts kept first), the time split between them as caps; reps as prescribed, cardio a minute | `sgCircuit: { mode: 'amrap', cap }`, 1 row a station |
| `emom` | 1 to 3 blocks of 2 to 4 stations, one station a minute, whole rounds; work sized to about 40 s (tempo, else 3 s a rep, 4 for a main lift; both sides counted), the rest of the minute is rest | `sgCircuit: { mode: 'emom', every: 60, count }`, rows = count ÷ stations |
| `timed` | 1 to 3 blocks of up to 5 stations, 40 s on, 20 s off, rounds sized to the time, a 60 s break between blocks; every station by the clock | `sgCircuit: { mode: 'intervals', work: 40, rest: 20, rounds, after }`, `mode: 'time'` |
| `free` | Free reign: nothing built (`buildVariant` returns null, `pickFor` kind `'free'`) | |

**One attachment a block** (owner, 2026-12-18). On the machine (Vitruvian only, or presets with
machine stations) every AMRAP, EMOM or timed block keeps its machine stations on ONE set-up, as his
own Vitruvian versions are: two handles, one handle, the bar, ankle straps (read from
`lib/cable-exercises.ts`, `Movement.rig`), bench stations together. Blocks on the same set-up come in
a row and the first goes on with what the warm-up ended on, so it changes only between blocks. More
set-ups than blocks: the least important set-up is left out (fewer stations, never mixed). A
superset pairs two machine stations only on the same set-up and bench, and its machine pairs are
ordered by set-up the same way. The sample lines show the set-up after the exercise.

Competing (`competes`): the same family of movement, the same main muscle, or one's main muscle a
helper of the other's (a bench press and a triceps extension), or two big lower-body lifts (a squat
and a deadlift). A class redone in a format is no longer a class (the one-machine-per-circuit rule
applies to `sets` only).

**With**:

- `none` (No equipment): body weight only, same structure; a pull-up bar only with `kit: ['pullupBar']`.
- `vitruvian` (Vitruvian only): every loaded piece on the machine, one person (no class rule).
- `presets` (My presets, the default when nothing else is said): `defaultKit(workout, saved)`, what
  the coach's saved Studio version of the step uses ("… · Studio · …" or `continuity.where`), else his
  other saved versions of it (not ones Pick for me built), else the step's own routine; its pull-up
  bar too. `equipment: [...]` (the earlier chips) still works and means the choices.

**Duration** 15, 20, 30, 45, 60 (`MINUTE_CHOICES`), within ±10% (at least 2 min) by the estimate of
what was built, for every How. Sets: accessories down to 1 set first, main lifts to 2, then the
trailing accessory blocks go (the first two blocks of work stay), then a main lift to 1 set, last of
all the warm-up. Longer: a set more on each main lift first, up to 5; then longer rests (a
superset's rest up to 150 s, a lift's own up to 180 s). Circuits: their rounds, counts or caps.

`resolveWhere('gym' | 'studio' | 'home', saved, exercises)` stays in the engine (a gym: everything
but the Vitruvian, its cable stack runs any Vitruvian exercise with the machine settings off; the
studio: Vitruvian, rower, bells, body weight plus what his saved Studio versions use; home: bells and
body weight), `buildVariant({ where })`; the picker does not ask it.

`pickFor` uses a saved version only in the format asked for (`formatOf`: `continuity.how`, else its
clocks, else "Superset" in the name); a saved one in that format but another length is fitted to
the time, still that format. A saved version counts as the same length within the same ±10%.

## The program shape (for the UI round)

```ts
interface Program { id: string, name?: string, steps: ProgramStep[] }        // done in turn, around again
interface ProgramStep { key: string, workoutId: string, label?: string }       // "A" → the step's own routine
// A saved variant is an ordinary routine with
//   continuity: { sourceId: <step's workoutId>, step?: <key>, programId?, equipment, kit, group, minutes }
//   equipment?: EquipChoice[]   // optional, set by the coach; else inferred (equipmentTags)
// A logged workout counts for a step when its routineIds hold the step's workout or one of its
// variants, or it carries the variant's continuity itself (a built one that was never saved).
```

The app already has programmes (`lib/programmes.js`: weeks of intensity over a weekday plan or a
loop). `programFromSequence(programme)` reads a loop's `sequence` as a Program, rest days left out,
each place its own step keyed by position (so A, B, A, C keeps its two A's apart; a log with only a
routine id counts as the first of them, `continuity.step` says which).

**The UI must keep the link**: save a built workout as a routine (it carries `continuity`), or copy
`continuity` onto the logged workout. A log whose `routineIds` hold only an unsaved `pick-…` id
matches no step, and the member gets the same step again.

`pickFor({ program, routines, history, equipment, kit?, group?, minutes, exercises })` →
`{ step, stepIndex, lastStepIndex, workout, kind, variant, reason }`:

1. The last step done: the newest logged workout (by `start`, else `d`) that counts for a step.
   Next is the one after it, around again; with no history, the first.
2. The step's versions: its own routine and the saved variants (`continuity.sourceId`).
3. **saved**: a version that needs nothing beyond the pick (`equipmentTags`: what its slots need,
   body weight and warm-ups left out; a band, gym cable or bike needs something no pick covers) and
   lasts the same time chip. Among several, the one that uses the most of the pick (Vitruvian +
   Weights gets the machine day, not the dumbbell version).
4. **scaled**: a version that fits the equipment only, fitted to the time (no swaps).
5. **built**: built from the step's own routine.
6. **missing**: the step's routine is gone.

## Open questions

- **Body weight always at hand.** A push-up stays a push-up when the member picked only Vitruvian,
  and Rowing alone turns a strength day into body weight with a row. `bodyweightAlways: false`
  exists; which should the UI use?
- **Kit the picks do not name**, besides the bar (now a choice): a bench or chair (bench dips,
  Bulgarian split squats with a chair), a towel (sliding leg curls, the towel pulldown and rows), a
  door frame (the doorway row). Body weight assumes a chair, a towel and a door.
- **Bands** are no pick: a band warm-up is swapped (lateral walk → side-lying leg raise), and a
  workout with a band never counts as fitting as saved. Add Bands to Weights?
- **Vitruvian loads.** A swap onto the machine has no settings (the trainer picks the weight, as for
  any cable exercise); a swap off it suggests no weight. Should the trainer's last weight on that
  exercise be offered?
- **Classes by name only.** A class not named "Class …" or "Small group …" is read as one person's,
  so on "Vitruvian only" it would put several stations of a circuit on the machine. The UI should
  pass `group` whenever it knows (a booked class, a class run on the trainer).
- **Program position**: a skipped week does not restart the program; a long gap could. Also two
  sessions on one day count by `start`.
- **routine-tags.js** per-side and cardio estimate (above).
- **Arm work with the bar**: a curl becomes an inverted row (2 × 9) with the bar, a towel curl
  without; pull-ups and chin-ups are complexity 3 on the coach's lists for a pulldown or a curl,
  where the plain-list guard (not a 3 for a 1 or 2) does not apply.

## Coverage

Every loaded catalogue lift (Vitruvian, gym cable, machine, band, dumbbell, kettlebell, barbell,
other) gets a swap for each pick; none comes back empty (counted over the catalogue). Gym staples,
top pick for Vitruvian | Weights | Bodyweight | Bodyweight + Pull-up bar:

```
sled 45° leg press        cable goblet squat | dumbbell goblet squat | air squat | air squat
cable pulldown            lying lat pulldown | dumbbell pullover on floor | sliding floor pulldown on towel | pull-up
cable pushdown            cable standing neutral grip overhead triceps extension | dumbbell standing triceps extension | close-grip push-up | close-grip push-up
cable standing face pull  cable standing reverse fly v. 3 | dumbbell rear fly | prone y raise | prone y raise
lever lying leg curl      cable standing leg curl | dumbbell lying leg curl | sliding leg curl on floor with towel | sliding leg curl on floor with towel
lever leg extension       cable seated leg extension | dumbbell goblet squat | wall sit (narrow stance) | wall sit (narrow stance)
lever chest press         cable standing chest press | dumbbell bench press | push-up | push-up
lever seated row          cable seated row | dumbbell bent over row | bodyweight row in doorway | inverted row
lever pec deck fly        cable standing fly | dumbbell fly | push-up | push-up
lever shoulder press      cable shoulder press | dumbbell seated shoulder press | pike push up | pike push up
assisted pull-up          lying lat pulldown | dumbbell pullover on floor | sliding floor pulldown on towel | pull-up
band pull apart           cable standing reverse fly v. 3 | dumbbell rear fly | prone y raise | prone y raise
```

## Sample output

Generated by `node frontend/scripts/pick-for-me-sample.mjs --md` (every pick at 45 min, then
Bodyweight with a pull-up bar (picks without it are bar-free), and for the class Vitruvian for one
person alone (the class itself keeps one machine station per circuit); then each
pick at every time: estimated minutes, then circuit rounds or sets per block; "−n" blocks dropped).
`--all` prints every pick at every time with the full workout.

### Strength A · Studio · 45 min

```
  [Warm-up] world's greatest stretch: 1 × 6 (per side total)
  [Warm-up] jumping jack: 1 × 60 s
  cable goblet squat: 4 × 10 · Vitruvian oldSchool · handles
  cable bench press: 3 × 8 · Vitruvian tut · handles, bench
  cable seated row: 3 × 10 · Vitruvian echo · handles
  cable romanian deadlift: 3 × 10 · Vitruvian oldSchool · handles
  [Arms, rest 60 s] cable lateral raise: 3 × 12 · Vitruvian pump · handles
  [Arms, rest 60 s] cable curl: 3 × 12 · Vitruvian oldSchool · handles
  front plank: 3 × 45 s
```

**Strength A · Vitruvian · 45 min** (41 → 41 min, ok)

```
  (nothing to swap)
```

**Strength A · Weights · 45 min** (41 → 41 min, ok)

```
  cable goblet squat → dumbbell goblet squat, 4 × 10
  cable bench press → dumbbell bench press, 3 × 8, tempo 3-0-1-0
  cable seated row → dumbbell bent over row, 3 × 10, tempo 3-0-1-0
  cable romanian deadlift → dumbbell romanian deadlift, 3 × 10
  cable lateral raise → dumbbell lateral raise, 3 × 12
  cable curl → dumbbell biceps curl, 3 × 12
```

**Strength A · Bodyweight · 45 min** (41 → 45 min, ok)

```
  cable goblet squat → air squat, 4 × 15
  cable bench press → push-up, 3 × 12, tempo 3-0-1-0
  cable seated row → bodyweight row in doorway, 3 × 13, tempo 3-0-1-0
  cable romanian deadlift → hip thrusts, 3 × 13
  cable lateral raise → pike push up, 3 × 9
  cable curl → lying biceps curl with towel, 3 × 15
```

**Strength A · Rowing · 45 min** (41 → 45 min, ok)

```
  jumping jack → rowing (with rowing machine), 1 × 60 s
  cable goblet squat → air squat, 4 × 15
  cable bench press → push-up, 3 × 12, tempo 3-0-1-0
  cable seated row → bodyweight row in doorway, 3 × 13, tempo 3-0-1-0
  cable romanian deadlift → hip thrusts, 3 × 13
  cable lateral raise → pike push up, 3 × 9
  cable curl → lying biceps curl with towel, 3 × 15
```

**Strength A · Weights + Rowing · 45 min** (41 → 41 min, ok)

```
  jumping jack → rowing (with rowing machine), 1 × 60 s
  cable goblet squat → dumbbell goblet squat, 4 × 10
  cable bench press → dumbbell bench press, 3 × 8, tempo 3-0-1-0
  cable seated row → dumbbell bent over row, 3 × 10, tempo 3-0-1-0
  cable romanian deadlift → dumbbell romanian deadlift, 3 × 10
  cable lateral raise → dumbbell lateral raise, 3 × 12
  cable curl → dumbbell biceps curl, 3 × 12
```

**Strength A · Vitruvian + Weights · 45 min** (41 → 41 min, ok)

```
  (nothing to swap)
```

**Strength A · Bodyweight + Pull-up bar · 45 min** (41 → 43 min, ok)

```
  cable goblet squat → air squat, 4 × 15
  cable bench press → push-up, 3 × 12, tempo 3-0-1-0
  cable seated row → inverted row, 3 × 13, tempo 3-0-1-0
  cable romanian deadlift → hip thrusts, 3 × 13
  cable lateral raise → pike push up, 3 × 9
  cable curl → chin-up, 3 × 7
```

Time fitting (estimated minutes for 20 / 30 / 45 / 60):

| Pick | 20 | 30 | 45 | 60 |
|---|---|---|---|---|
| vitruvian | 14 sets 1/1/2/2/2 −4 | 22 sets 1/1/2/2/2/2/1/1/1 | 33 sets 1/1/4/3/3/3/1/1/1 | 41 sets 1/1/4/3/3/3/3/3/3 | 54 sets 1/1/5/5/5/4/3/3/3 |
| weights | 14 sets 1/1/2/2/2 −4 | 22 sets 1/1/2/2/2/2/1/1/1 | 33 sets 1/1/4/3/3/3/1/1/1 | 41 sets 1/1/4/3/3/3/3/3/3 | 54 sets 1/1/5/5/5/4/3/3/3 |
| bodyweight | 16 sets 1/1/2/2/2 −4 | 20 sets 1/1/2/2/2/2 −3 | 32 sets 1/1/4/2/2/2/2/2/1 | 45 sets 1/1/4/3/3/3/3/3/3 | 54 sets 1/1/5/4/4/4/3/3/3 |
| rowing | 16 sets 1/1/2/2/2 −4 | 20 sets 1/1/2/2/2/2 −3 | 32 sets 1/1/4/2/2/2/2/2/1 | 45 sets 1/1/4/3/3/3/3/3/3 | 54 sets 1/1/5/4/4/4/3/3/3 |
| weights + rowing | 14 sets 1/1/2/2/2 −4 | 22 sets 1/1/2/2/2/2/1/1/1 | 33 sets 1/1/4/3/3/3/1/1/1 | 41 sets 1/1/4/3/3/3/3/3/3 | 54 sets 1/1/5/5/5/4/3/3/3 |
| vitruvian + weights | 14 sets 1/1/2/2/2 −4 | 22 sets 1/1/2/2/2/2/1/1/1 | 33 sets 1/1/4/3/3/3/1/1/1 | 41 sets 1/1/4/3/3/3/3/3/3 | 54 sets 1/1/5/5/5/4/3/3/3 |
| bodyweight + pull-up bar | 16 sets 1/1/2/2/2 −4 | 20 sets 1/1/2/2/2/2 −3 | 33 sets 1/1/4/3/2/2/2/2/1 | 43 sets 1/1/4/3/3/3/3/3/3 | 55 sets 1/1/5/4/4/4/4/4/3 |

### Class 003 · Studio · 45 min

```
  [Circuit 1, 3 rounds] cable goblet squat: 3 × 10 · Vitruvian oldSchool · handles
  [Circuit 1, 3 rounds] kettlebell swing: 3 × 40 s
  [Circuit 1, 3 rounds] push-up: 3 × 40 s
  [Circuit 1, 3 rounds] jumping jack: 3 × 40 s
  [Circuit 2, 3 rounds] cable seated row: 3 × 10 · Vitruvian oldSchool · handles
  [Circuit 2, 3 rounds] dumbbell rear lunge: 3 × 40 s (per side total)
  [Circuit 2, 3 rounds] mountain climber: 3 × 40 s
  [Circuit 2, 3 rounds] front plank: 3 × 40 s
  [Circuit 3, 3 rounds] cable shoulder press: 3 × 10 · Vitruvian oldSchool · handles
  [Circuit 3, 3 rounds] dumbbell romanian deadlift: 3 × 40 s
  [Circuit 3, 3 rounds] assault bike run: 3 × 40 s
  [Circuit 3, 3 rounds] dead bug: 3 × 40 s
```

A class: one Vitruvian station per circuit unless it says one person alone.

**Class 003 · Vitruvian · 45 min** (39 → 43 min, ok)

```
  kettlebell swing → hip thrusts, 4 × 40 s
  dumbbell rear lunge → bodyweight rear lunge, 3 × 40 s each side
  dumbbell romanian deadlift → bodyweight single leg deadlift, 3 × 40 s
  assault bike run → high knee run, 3 × 40 s
```

**Class 003 · Weights · 45 min** (39 → 43 min, ok)

```
  cable goblet squat → dumbbell goblet squat, 4 × 10
  cable seated row → dumbbell bent over row, 3 × 10
  cable shoulder press → dumbbell seated shoulder press, 3 × 10
  assault bike run → dumbbell thruster, 3 × 40 s
```

**Class 003 · Bodyweight · 45 min** (39 → 40 min, ok)

```
  cable goblet squat → air squat, 3 × 15
  kettlebell swing → hip thrusts, 3 × 40 s
  cable seated row → bodyweight row in doorway, 3 × 13
  dumbbell rear lunge → bodyweight rear lunge, 3 × 40 s each side
  cable shoulder press → pike push up, 3 × 8
  dumbbell romanian deadlift → bodyweight single leg deadlift, 3 × 40 s
  assault bike run → high knee run, 3 × 40 s
```

**Class 003 · Rowing · 45 min** (39 → 40 min, ok)

```
  cable goblet squat → air squat, 3 × 15
  kettlebell swing → hip thrusts, 3 × 40 s
  jumping jack → rowing (with rowing machine), 3 × 40 s
  cable seated row → bodyweight row in doorway, 3 × 13
  dumbbell rear lunge → bodyweight rear lunge, 3 × 40 s each side
  mountain climber → rowing (with rowing machine), 3 × 40 s
  cable shoulder press → pike push up, 3 × 8
  dumbbell romanian deadlift → bodyweight single leg deadlift, 3 × 40 s
  assault bike run → rowing (with rowing machine), 3 × 40 s
```

**Class 003 · Weights + Rowing · 45 min** (39 → 43 min, ok)

```
  cable goblet squat → dumbbell goblet squat, 4 × 10
  jumping jack → rowing (with rowing machine), 4 × 40 s
  cable seated row → dumbbell bent over row, 3 × 10
  mountain climber → rowing (with rowing machine), 3 × 40 s
  cable shoulder press → dumbbell seated shoulder press, 3 × 10
  assault bike run → rowing (with rowing machine), 3 × 40 s
```

**Class 003 · Vitruvian + Weights · 45 min** (39 → 43 min, ok)

```
  assault bike run → dumbbell thruster, 3 × 40 s
```

**Class 003 · Bodyweight + Pull-up bar · 45 min** (39 → 40 min, ok)

```
  cable goblet squat → air squat, 3 × 15
  kettlebell swing → hip thrusts, 3 × 40 s
  cable seated row → inverted row, 3 × 13
  dumbbell rear lunge → bodyweight rear lunge, 3 × 40 s each side
  cable shoulder press → pike push up, 3 × 8
  dumbbell romanian deadlift → bodyweight single leg deadlift, 3 × 40 s
  assault bike run → high knee run, 3 × 40 s
```

**Class 003 · Vitruvian · 45 min (one person alone)** (39 → 43 min, ok)

```
  kettlebell swing → cable romanian deadlift, 4 × 40 s
  dumbbell rear lunge → cable rear lunge from stepbox, 3 × 40 s each side
  dumbbell romanian deadlift → cable deadlift, 3 × 40 s
  assault bike run → high knee run, 3 × 40 s
```

Time fitting (estimated minutes for 20 / 30 / 45 / 60):

| Pick | 20 | 30 | 45 | 60 |
|---|---|---|---|---|
| vitruvian | 15 rounds 1/1/1 | 19 rounds 2/1/1 | 31 rounds 3/2/2 | 43 rounds 4/3/3 | 55 rounds 5/4/4 |
| weights | 15 rounds 1/1/1 | 19 rounds 2/1/1 | 31 rounds 3/2/2 | 43 rounds 4/3/3 | 55 rounds 5/4/4 |
| bodyweight | 15 rounds 1/1/1 | 20 rounds 2/1/1 | 32 rounds 3/2/2 | 40 rounds 3/3/3 | 57 rounds 5/4/4 |
| rowing | 15 rounds 1/1/1 | 20 rounds 2/1/1 | 32 rounds 3/2/2 | 40 rounds 3/3/3 | 57 rounds 5/4/4 |
| weights + rowing | 15 rounds 1/1/1 | 19 rounds 2/1/1 | 31 rounds 3/2/2 | 43 rounds 4/3/3 | 55 rounds 5/4/4 |
| vitruvian + weights | 15 rounds 1/1/1 | 19 rounds 2/1/1 | 31 rounds 3/2/2 | 43 rounds 4/3/3 | 55 rounds 5/4/4 |
| bodyweight + pull-up bar | 15 rounds 1/1/1 | 20 rounds 2/1/1 | 32 rounds 3/2/2 | 40 rounds 3/3/3 | 57 rounds 5/4/4 |
| vitruvian (one person alone) | 15 rounds 1/1/1 | 19 rounds 2/1/1 | 31 rounds 3/2/2 | 43 rounds 4/3/3 | 55 rounds 5/4/4 |

### Sam · Glutes A · Gym

```
  [Warm-up] band lateral walk: 2 × 20
  barbell hip thrust: 4 × 8
  dumbbell bulgarian split squat: 3 × 20 (per side total)
  cable standing hip thrust: 3 × 12 · Vitruvian tut · handles
  [Finisher, rest 45 s] cable donkey kickback: 3 × 24 (per side total) · Vitruvian oldSchool · ankleStraps
  [Finisher, rest 45 s] cable standing hip abduction v. 3: 3 × 30 (per side total) · Vitruvian oldSchool · ankleStraps
  cable pull through: 3 × 12 · handles
```

**Sam · Glutes A · Vitruvian · 45 min** (45 → 49 min, ok)

```
  band lateral walk → cable hip abduction (toe out), 2 × 20 each side
  barbell hip thrust → hip thrusts, 4 × 12
  dumbbell bulgarian split squat → cable lunge, 3 × 10 each side
```

**Sam · Glutes A · Weights · 45 min** (45 → 50 min, ok)

```
  band lateral walk → side lying leg raise, 2 × 20 each side
  cable standing hip thrust → dumbbell hip thrust, 3 × 12, tempo 3-0-1-0
  cable donkey kickback → dumbbell single leg hip thrust, 3 × 12 each side
  cable standing hip abduction v. 3 → standing hip abduction, 3 × 20 each side
  cable pull through → dumbbell romanian deadlift, 3 × 12
```

**Sam · Glutes A · Bodyweight · 45 min** (45 → 49 min, ok)

```
  band lateral walk → side lying leg raise, 2 × 20 each side
  barbell hip thrust → hip thrusts, 4 × 12
  dumbbell bulgarian split squat → bulgarian split squat with chair, 3 × 13 each side
  cable standing hip thrust → glute bridge two legs on floor, 2 × 18, tempo 3-0-1-0
  cable donkey kickback → single leg glute bridge (arms on chest), 2 × 18 each side
  cable standing hip abduction v. 3 → standing hip abduction, 2 × 20 each side
  cable pull through → bodyweight single leg deadlift, 2 × 15 each side
```

**Sam · Glutes A · Rowing · 45 min** (45 → 48 min, ok)

```
  Opening row, 1 × 5 min
  band lateral walk → side lying leg raise, 2 × 20 each side
  barbell hip thrust → hip thrusts, 3 × 12
  dumbbell bulgarian split squat → bulgarian split squat with chair, 2 × 13 each side
  cable standing hip thrust → glute bridge two legs on floor, 2 × 18, tempo 3-0-1-0
  cable donkey kickback → single leg glute bridge (arms on chest), 2 × 18 each side
  cable standing hip abduction v. 3 → standing hip abduction, 2 × 20 each side
  cable pull through → bodyweight single leg deadlift, 2 × 15 each side
```

**Sam · Glutes A · Weights + Rowing · 45 min** (45 → 49 min, ok)

```
  Opening row, 1 × 5 min
  band lateral walk → side lying leg raise, 2 × 20 each side
  cable standing hip thrust → dumbbell hip thrust, 3 × 12, tempo 3-0-1-0
  cable donkey kickback → dumbbell single leg hip thrust, 2 × 12 each side
  cable standing hip abduction v. 3 → standing hip abduction, 2 × 20 each side
  cable pull through → dumbbell romanian deadlift, 2 × 12
```

**Sam · Glutes A · Vitruvian + Weights · 45 min** (45 → 48 min, ok)

```
  band lateral walk → cable hip abduction (toe out), 2 × 20 each side
```

**Sam · Glutes A · Bodyweight + Pull-up bar · 45 min** (45 → 49 min, ok)

```
  band lateral walk → side lying leg raise, 2 × 20 each side
  barbell hip thrust → hip thrusts, 4 × 12
  dumbbell bulgarian split squat → bulgarian split squat with chair, 3 × 13 each side
  cable standing hip thrust → glute bridge two legs on floor, 2 × 18, tempo 3-0-1-0
  cable donkey kickback → single leg glute bridge (arms on chest), 2 × 18 each side
  cable standing hip abduction v. 3 → standing hip abduction, 2 × 20 each side
  cable pull through → bodyweight single leg deadlift, 2 × 15 each side
```

Time fitting (estimated minutes for 20 / 30 / 45 / 60):

| Pick | 20 | 30 | 45 | 60 |
|---|---|---|---|---|
| vitruvian | 17 sets 2/2/2 −4 | 20 sets 2/2/2/2 −3 | 31 sets 2/3/2/2/1/1/2 | 49 sets 2/4/3/3/3/3/3 | 55 sets 2/5/4/3/3/3/3 |
| weights | 16 sets 2/2/2 −4 | 20 sets 2/2/2/2 −3 | 30 sets 2/2/2/2/2/2 −1 | 50 sets 2/4/3/3/3/3/3 | 55 sets 2/5/4/3/3/3/3 |
| bodyweight | 17 sets 2/2/2 −4 | 22 sets 2/2/2/2 −3 | 28 sets 2/3/3/2 −3 | 49 sets 2/4/3/2/2/2/2 | 60 sets 2/4/3/3/3/3/3 |
| rowing | 17 sets 1/2/1/1 −4 | 21 sets 1/2/1/2 −4 | 28 sets 1/2/2/2/2 −3 | 48 sets 1/2/3/2/2/2/2/2 | 66 sets 1/2/4/3/3/3/3/3 |
| weights + rowing | 17 sets 1/2/1/1 −4 | 22 sets 1/2/2/2 −4 | 28 sets 1/2/3/2/2 −3 | 49 sets 1/2/4/3/3/2/2/2 | 56 sets 1/2/4/3/3/3/3/3 |
| vitruvian + weights | 16 sets 2/2/2 −4 | 20 sets 2/2/2/2 −3 | 33 sets 2/4/2/2/1/1/2 | 48 sets 2/4/3/3/3/3/3 | 55 sets 2/5/4/4/3/3/3 |
| bodyweight + pull-up bar | 17 sets 2/2/2 −4 | 22 sets 2/2/2/2 −3 | 28 sets 2/3/3/2 −3 | 49 sets 2/4/3/2/2/2/2 | 60 sets 2/4/3/3/3/3/3 |

### Upper Push Pull B

```
  barbell bench press: 4 × 6
  lying lat pulldown: 4 × 10 · Vitruvian oldSchool · handles
  dumbbell incline bench press: 3 × 10
  cable one arm bent over row: 3 × 20 (per side total) · Vitruvian eccentricOnly · oneHandle
  [Chest and back, rest 60 s] cable standing fly: 3 × 12 · handles
  [Chest and back, rest 60 s] cable lying face pull: 3 × 15 · handles
  [Arms, rest 60 s] dumbbell standing triceps extension: 3 × 12
  [Arms, rest 60 s] dumbbell hammer curl: 3 × 12
  cable horizontal pallof press: 3 × 20 (per side total) · oneHandle
```

**Upper Push Pull B · Vitruvian · 45 min** (54 → 50 min, ok)

```
  barbell bench press → cable bench press, 4 × 6
  dumbbell incline bench press → cable incline bench press, 3 × 10
  dumbbell standing triceps extension → cable standing neutral grip overhead triceps extension, 2 × 12
  dumbbell hammer curl → cable hammer curl, 2 × 12
```

**Upper Push Pull B · Weights · 45 min** (54 → 48 min, ok)

```
  lying lat pulldown → dumbbell pullover on floor, 4 × 10
  cable one arm bent over row → dumbbell single arm bent over row, 3 × 10 each side, tempo 4-0-1-0
  cable standing fly → dumbbell fly, 3 × 12
  cable lying face pull → dumbbell rear fly, 3 × 15
  cable horizontal pallof press → dead bug, 2 × 10
```

**Upper Push Pull B · Bodyweight · 45 min** (54 → 49 min, ok)

```
  barbell bench press → push-up, 4 × 10
  lying lat pulldown → sliding floor pulldown on towel, 4 × 13
  dumbbell incline bench press → decline push-up, 3 × 15
  cable one arm bent over row → one arm towel row, 3 × 13 each side, tempo 4-0-1-0
  cable standing fly → push up (on knees), 2 × 15
  cable lying face pull → prone y raise, 2 × 15
  dumbbell standing triceps extension → close-grip push-up, 2 × 15
  dumbbell hammer curl → lying biceps curl with towel, 2 × 15
  cable horizontal pallof press → dead bug, 1 × 10
```

**Upper Push Pull B · Rowing · 45 min** (54 → 50 min, ok)

```
  Opening row, 1 × 5 min
  barbell bench press → push-up, 4 × 10
  lying lat pulldown → sliding floor pulldown on towel, 4 × 13
  dumbbell incline bench press → decline push-up, 2 × 15
  cable one arm bent over row → one arm towel row, 2 × 13 each side, tempo 4-0-1-0
  cable standing fly → push up (on knees), 2 × 15
  cable lying face pull → prone y raise, 2 × 15
  dumbbell standing triceps extension → close-grip push-up, 2 × 15
  dumbbell hammer curl → lying biceps curl with towel, 2 × 15
  cable horizontal pallof press → dead bug, 1 × 10
```

**Upper Push Pull B · Weights + Rowing · 45 min** (54 → 50 min, ok)

```
  Opening row, 1 × 5 min
  lying lat pulldown → dumbbell pullover on floor, 4 × 10
  cable one arm bent over row → dumbbell single arm bent over row, 3 × 10 each side, tempo 4-0-1-0
  cable standing fly → dumbbell fly, 2 × 12
  cable lying face pull → dumbbell rear fly, 2 × 15
  cable horizontal pallof press → dead bug, 1 × 10
```

**Upper Push Pull B · Vitruvian + Weights · 45 min** (54 → 50 min, ok)

```
  (nothing to swap)
```

**Upper Push Pull B · Bodyweight + Pull-up bar · 45 min** (54 → 50 min, ok)

```
  barbell bench press → push-up, 4 × 10
  lying lat pulldown → pull-up, 4 × 6
  dumbbell incline bench press → decline push-up, 3 × 15
  cable one arm bent over row → one arm towel row, 3 × 13 each side, tempo 4-0-1-0
  cable standing fly → push up (on knees), 3 × 15
  cable lying face pull → prone y raise, 3 × 15
  dumbbell standing triceps extension → close-grip push-up, 2 × 15
  dumbbell hammer curl → inverted row, 2 × 9
  cable horizontal pallof press → dead bug, 1 × 10
```

Time fitting (estimated minutes for 20 / 30 / 45 / 60):

| Pick | 20 | 30 | 45 | 60 |
|---|---|---|---|---|
| vitruvian | 17 sets 2/2/2/2 −5 | 22 sets 2/2/2/2/1/1/1/1 −1 | 33 sets 4/3/2/2/1/1/1/1/1 | 50 sets 4/4/3/3/3/3/2/2/2 | 54 sets 4/4/3/3/3/3/3/3/3 |
| weights | 17 sets 2/2/2/2 −5 | 22 sets 2/2/2/2/1/1/1/1 −1 | 32 sets 4/3/2/2/1/1/1/1/1 | 48 sets 4/4/3/3/3/3/2/2/2 | 55 sets 5/4/3/3/3/3/3/3/3 |
| bodyweight | 14 sets 2/2/2 −6 | 19 sets 2/2/2/2 −5 | 33 sets 2/2/2/2/2/2/2/2/1 | 49 sets 4/4/3/3/2/2/2/2/1 | 58 sets 4/4/3/3/3/3/3/3/3 |
| rowing | 15 sets 1/2/2 −7 | 20 sets 1/2/2/2 −6 | 31 sets 1/2/2/2/2/2/2 −3 | 50 sets 1/4/4/2/2/2/2/2/2/1 | 64 sets 1/4/4/3/3/3/3/3/3/3 |
| weights + rowing | 14 sets 1/2/2 −7 | 18 sets 1/2/2/2 −6 | 33 sets 1/3/2/2/2/1/1/1/1/1 | 50 sets 1/4/4/3/3/2/2/2/2/1 | 58 sets 1/4/4/3/3/3/3/3/3/3 |
| vitruvian + weights | 17 sets 2/2/2/2 −5 | 22 sets 2/2/2/2/1/1/1/1 −1 | 33 sets 4/3/2/2/1/1/1/1/1 | 50 sets 4/4/3/3/3/3/2/2/2 | 54 sets 4/4/3/3/3/3/3/3/3 |
| bodyweight + pull-up bar | 13 sets 2/2/2 −6 | 18 sets 2/2/2/2 −5 | 31 sets 2/2/2/2/2/2/2/2/1 | 50 sets 4/4/3/3/3/3/2/2/1 | 55 sets 4/4/3/3/3/3/3/3/3 |

## How × With × Duration


**Strength A · Supersets · 45 min** (from "Strength A · Studio · 45 min": how superset, with presets; 41 → 40 min, ok)

```
  [Warm-up] world's greatest stretch: 1 × 6 (per side total)
  [Warm-up] jumping jack: 1 × 60 s
  [Superset 1, rest 90 s] cable goblet squat: 5 × 10 · Vitruvian oldSchool · handles
  [Superset 1, rest 90 s] cable lateral raise: 5 × 12 · Vitruvian pump · handles
  [Superset 2, rest 90 s] cable bench press: 4 × 8 · Vitruvian tut · handles, bench
  [Superset 2, rest 90 s] front plank: 4 × 45 s
  [Superset 3, rest 90 s] cable seated row: 3 × 10 · Vitruvian echo · handles
  [Superset 3, rest 90 s] cable romanian deadlift: 3 × 10 · Vitruvian oldSchool · handles
  cable curl: 3 × 12 · Vitruvian oldSchool · handles
```

**Upper Push Pull B · Vitruvian only · Supersets · 30 min** (from "Upper Push Pull B": how superset, with vitruvian; 54 → 32 min, ok)

```
  cable bench press: 3 × 6 · handles, bench
  [Superset 1, rest 90 s] lying lat pulldown: 3 × 10 · Vitruvian oldSchool · handles
  [Superset 1, rest 90 s] cable standing fly: 3 × 12 · handles
  cable incline bench press: 2 × 10 · handles, bench
  [Superset 3, rest 60 s] cable lying face pull: 1 × 15 · handles
  [Superset 3, rest 60 s] cable standing neutral grip overhead triceps extension: 1 × 12 · handles
  cable hammer curl: 1 × 12 · handles
  [Superset 2, rest 60 s] cable one arm bent over row: 2 × 20 (per side total) · Vitruvian eccentricOnly · oneHandle
  [Superset 2, rest 60 s] cable horizontal pallof press: 2 × 20 (per side total) · oneHandle
```

**Strength A · No equipment · AMRAP · 20 min** (from "Strength A · Studio · 45 min": how amrap, with none; 41 → 21 min, ok)

```
  [Warm-up] world's greatest stretch: 1 × 6 (per side total)
  [Warm-up] jumping jack: 1 × 60 s
  [AMRAP 1] air squat: 1 × 15  {AMRAP 18 min}
  [AMRAP 1] push-up: 1 × 12 · tempo 3-0-1-0  {AMRAP 18 min}
  [AMRAP 1] bodyweight row in doorway: 1 × 13 · tempo 3-0-1-0  {AMRAP 18 min}
  [AMRAP 1] hip thrusts: 1 × 13  {AMRAP 18 min}
  [AMRAP 1] pike push up: 1 × 9  {AMRAP 18 min}
  dropped to fit: lying biceps curl with towel, front plank
```

**Sam · Glutes A · EMOM · 30 min** (from "Sam · Glutes A · Gym": how emom, with presets; 45 → 33 min, ok)

```
  [Warm-up] band lateral walk: 2 × 20
  [EMOM 1] barbell hip thrust: 5 × 8  {EMOM 15 min}
  [EMOM 1] cable standing hip thrust: 5 × 10 · Vitruvian tut · handles  {EMOM 15 min}
  [EMOM 1] cable pull through: 5 × 10 · handles  {EMOM 15 min}
  [EMOM 2] dumbbell bulgarian split squat: 5 × 10 (per side total)  {EMOM 14 min}
  [EMOM 2] cable donkey kickback: 5 × 12 (per side total) · Vitruvian oldSchool · ankleStraps  {EMOM 14 min}
  [EMOM 2] cable standing hip abduction v. 3: 5 × 12 (per side total) · Vitruvian oldSchool · ankleStraps  {EMOM 14 min}
```

**Sam · Glutes A · Vitruvian only · AMRAP · 45 min** (from "Sam · Glutes A · Gym": how amrap, with vitruvian; 45 → 46 min, ok)

```
  [Warm-up] cable hip abduction (toe out): 2 × 40 (per side total) · ankleStraps
  [AMRAP 1] cable donkey kickback: 1 × 24 (per side total) · Vitruvian oldSchool · ankleStraps  {AMRAP 13 min}
  [AMRAP 1] cable standing hip abduction v. 3: 1 × 30 (per side total) · Vitruvian oldSchool · ankleStraps  {AMRAP 13 min}
  [AMRAP 2] hip thrusts: 1 × 12  {AMRAP 13 min}
  [AMRAP 2] cable lunge: 1 × 20 (per side total) · oneHandle  {AMRAP 13 min}
  [AMRAP 3] cable standing hip thrust: 1 × 12 · Vitruvian tut · handles  {AMRAP 13 min}
  [AMRAP 3] cable pull through: 1 × 12 · handles  {AMRAP 13 min}
```

**Class 003 · No equipment · Timed · 45 min** (from "Class 003 · Studio · 45 min": how timed, with none; 39 → 50 min, ok)

```
  [Timed 1] air squat: 4 × 40 s  {40/20 s × 4, 60 s after}
  [Timed 1] bodyweight row in doorway: 4 × 40 s  {40/20 s × 4, 60 s after}
  [Timed 1] front plank: 4 × 40 s  {40/20 s × 4, 60 s after}
  [Timed 1] bodyweight single leg deadlift: 4 × 40 s  {40/20 s × 4, 60 s after}
  [Timed 2] hip thrusts: 4 × 40 s  {40/20 s × 4, 60 s after}
  [Timed 2] jumping jack: 4 × 40 s  {40/20 s × 4, 60 s after}
  [Timed 2] bodyweight rear lunge: 4 × 40 s (per side total)  {40/20 s × 4, 60 s after}
  [Timed 2] high knee run: 4 × 40 s  {40/20 s × 4, 60 s after}
  [Timed 3] push-up: 4 × 40 s  {40/20 s × 4}
  [Timed 3] mountain climber: 4 × 40 s  {40/20 s × 4}
  [Timed 3] pike push up: 4 × 40 s  {40/20 s × 4}
  [Timed 3] dead bug: 4 × 40 s  {40/20 s × 4}
```

**Upper Push Pull B · No equipment · 15 min** (from "Upper Push Pull B": how sets, with none; 54 → 14 min, ok)

```
  push-up: 2 × 10
  sliding floor pulldown on towel: 2 × 13
  decline push-up: 2 × 15
  dropped to fit: dead bug, close-grip push-up, lying biceps curl with towel, push up (on knees), prone y raise, one arm towel row
```
