# Plan: the calendar, programs with versions, and the library (MJH Training fork, 2026-12-18)

The owner: "I wish the training mode's Rotation info was more clear… even going to Plan gets
confusing." His plan had grown to some 270 routines in one flat list (Functional Ashtanga prep and
focus routines, 30 Vitruvian shelf routines, small groups, his 6-day program in four versions, and
clients' routines named "Name · …"). He was running no program.

## Routine metadata (`lib/routine-meta.ts`)

Three plain, optional fields on a routine. Each is read with an inferred default, so an old
routine with none of them still sorts and filters.

| field | values | default |
|---|---|---|
| `type` | `fa`, `vitruvian`, `circuit`, `strength`, `group`, `other` | from the name and the exercises (`inferType`) |
| `equipment` | `vitruvian`, `row`, `kbdb`, `bodyweight`, `mix` | from the slots: machine slots, a rower, kettlebells and dumbbells, body weight (`inferEquipment`) |
| `people` | roster ids | none: then a roster member whose name is the routine's first "Name · " segment (`peopleOf`) |

An own `people` array, even an empty one, wins over the name. The tags sheet (RoutineFinder
`openTagsSheet`) sets all three; a value equal to the inferred one is not stored.

Sync: routines merge field by field (`_f` stamps) and the server keeps unknown fields
(`keepUnknown`), so the new fields need no change to `sync-merge.js` or `api/sync-stamps.js`.

## Programs (`lib/step-programs.ts`) extend `S.programmes`

A program is `{ id, name, steps: [{ id, name, versions: [{ routineId, label }], pick? }], version?,
trainDays?, people?, weeks: [{}] }`. It is stored as a Programme, beside upstream's week-by-week
programmes, because that feature already had what a program needs:

- `S.programmes` is synced per key (`PER_KEY` on both sides), reset-aware, counted at sign-in.
- `startProgramme` / `endProgramme` save and restore the plan you had (`run.saved`): starting a
  program keeps your loop, stopping brings it back.
- Starting writes the program's `sequence` (each step's chosen version) into `S.rotation` /
  `S.queue`, so Home's Today, Start, reminders, the watch and older apps follow it unchanged.

`isStepProgramme(p)` (steps present) keeps them apart: `programmeStatus` never calls them done
by weeks, `programmeChip` returns null, and the Programmes screen and the trainer's send list
leave them out. One active program per person: `S.programme` for you; a client's are
`programsFor(S, personId)` via `people`.

A version is chosen per step (`chooseVersion`, stored as `pick`) or for the whole program
(`chooseProgramVersion`); a running program rewrites the loop with `saveRotation`, which keeps the
pass's `since`, so what was done stays done.

Known gap: a plan file export/import (`importedProgramme`) keeps only upstream's fields, so a
program arrives as a plain loop on another account.

## Sorting a long plan (`lib/program-proposal.ts`)

`proposePrograms(S, { ownName })` reads routine names only and returns a review list:

- programs: a run of "Day n" / "Session n" / "A–H" / "Glutes A" steps in versions (a leading
  Studio / Vitruvian / Circuit after your name, or a trailing Studio / Home / Gym place), two or
  more steps each;
- folders: shelves ("Vitruvian · …", "Small group …", "… · FRC prep (short)") and your programs'
  routines, only for routines without a folder;
- people: clients' routines without a `people` field (the roster member is added if missing).

Nothing changes until Apply. `applyProposal` sets folders and `people` and saves programs (not
started); it never renames a routine. It returns a snapshot, and the toast's Undo
(`undoProposal`) restores every field exactly and drops what was added.

## The calendar (`lib/plan-calendar.ts`, `components/TrainingCalendar.jsx`)

`calendarRange(S, from, to, today)` gives each day `done` (workouts), `planned` (with where it came
from: today, the loop, the fixed week, the day's own plan; and its step), and a state: done,
planned, missed (a past day with its own plan and no workout or note; soft), rest, none.
`loopAhead` lays the queue's remaining sessions one a day from tomorrow, skipping days with their
own plan; a running program continues round after round on its `trainDays`.

The day sheet (`PlanSheets.jsx`) changes only keys the app already reads (`lib/plan-day.ts`):
`S.dayPlan[iso]` for a planned day or rest, a pin of a queue session for a moved loop session,
`versionForToday` for another version of the day's step. The program keeps its order.

A day trained outside the running program (`lib/program-status.ts` `offProgram`) gets a subtle
striped cell and a key entry in the calendar. That is the only On/Off program mark: the pill on
Home, Plan and Coaching was tried and taken out the same day (owner, 2026-12-18).

`memberRange` builds a client's calendar from `S.coachLog` and their weekdays; Coaching shows it
read-only on the person's page.

## Screens

- Plan: calendar (Week / Month / Quarter), Coming up, My program (or "No program right now" with
  Start a program / Find programs in my plan / Pick for me), "How you train" (upstream's Schedule,
  a page of its own, remembered in `gym_plan_view`), Library (Sort my plan banner, search, Type /
  Equipment / Time / Focus filters, folders with short names, clients folded into Clients).
- Home: your own loop or program shows the week strip and one "Next: … · Tue" line (a coach's
  week keeps its progress row); the Today card is the day's workout, Start, and "Choose a
  different workout" (no inline rows, no "Find a routine": search is in the sheet); with no
  program, recent workouts and Pick for me.

## Build a plan (`lib/build-plan.ts`, `components/BuildPlanSheet.jsx`)

With no program running, Plan's top is one card, "No plan yet" + **Build a plan** (the old "No
program right now" card is gone; "Find programs in my plan" stays under My program when the sort
has something). Three steps:

1. Start from, three choices in this order:
   - **My routines**: your programs first (`programsFor`: yours and ones your coach tagged you on;
     picking one uses its days), then your own routines to tick, 2 to 6, one a day (`ownRoutines`
     leaves out classes, routines tagged for someone else and days built for a day). Ticking a
     routine lets go of the program.
   - **All routines**: the whole library you can see (your routines, your coach's and your
     members', the Vitruvian shelf on that build, Functional Ashtanga) plus the app's own starter
     routines (`libraryRoutines` in `lib/starter.js`, under "Built into the app"), in the usual
     finder with its search and chips; tick 2 to 6. An app routine is copied into your list with a
     new id only when the plan starts (`bringIn`), and Undo takes the copy out again.
   - **Pick for me**: `pickDays`, one of each focus in turn.
2. Days: 2 to 6 a week (a spread) and the weekdays (`trainDays`; the fixed week's days first).
3. How you like to train: How / With (and the bar) / Duration, saved on the program as `how` and
   `minutes`, which every day's Quick change opens on.

Start plan saves a program of steps and starts it (`buildPlan`); the toast's Undo puts back the
programs and what ran before (`undoBuild`).

## Choose a workout (`components/PlanSheets.jsx` ChooseSheet, `components/WayPicker.jsx`)

One sheet, opened by Home's "Choose a different workout" and the calendar day's button of the same
name (`swapSheet(iso, item)`, `chooseWorkoutSheet(iso)`):

1. **Quick change**, for a program's step: How? (Sets · Supersets · Circuits with AMRAP · EMOM ·
   Timed · Free reign), With? (No equipment, with an "I have a pull-up bar" toggle · Vitruvian
   only · My presets, the step's own versions by label, the plain one shown as Gym) and Duration
   (15 to 60 min, the day's own length lit). The words are in one object, `WAY_WORDS`.
2. **Something else entirely**: Pick for me, Start an open session (today), and the library
   (search and filters, your own routines only).

`lib/version-picker.ts` (pure) reads each saved version as a How (`kindOf`, from its blocks or a
built one's `continuity`) and a With (`withOf`), and resolves a choice to a saved version or a
build request. How and With (and the bar) are remembered on the program (`how`), so per person;
Duration never is.

- A saved version that fits runs **for that day only**: `versionForToday` records what to go back
  to in the program's `restore`, and `settleProgram` (Home, on open) puts it back once the day is
  over and the step was not trained. "Use this from now on" drops the restore (`keepVersion`).
- No saved version fits (the chip wears a sparkle): a tap builds a **preview in memory**
  (`components/pick-run.js` `buildPreview` → `lib/pick-apply.ts` `buildForStep` →
  `lib/pick-for-me.ts` `buildVariant`), shown as its line and its exercises. Nothing is saved;
  another chip replaces it. **Start** (or "Use this from now on") saves it (`saveBuilt` →
  `runBuilt`): a routine marked `built: { on }` with the engine's `continuity`, added to the step
  as a version labelled "Supersets · 30 min", and run for the day (kept: `built.kept`).
  `dropUnusedBuilt` (Home, on open) removes a started day's build that was neither kept nor
  trained, once the day is over. A build you only looked at never reaches the library.
- The build starts from the step's base (its Studio version, else the plain one), reads your kit
  from the step's saved versions (the engine's `defaultKit`), passes `group` when the day's routine
  is a class (`isGroupWorkout`: one machine station a circuit, applied when the format is kept)
  and `kit: ['pullupBar']` with the toggle on.
- Free reign builds nothing: an open session, and on the Vitruvian build where the machine can run
  "Open the Vitruvian trainer" (Quick is one tap there; the handoff carries only a routine).

## Pick for me (`components/pick-run.js`)

`setPickForMe(fn)` can replace it; by default `runPickForMe(opts)`:

- with a choice (`{ iso, programId, step, how, with, minutes, bar }`): builds it and saves it for
  the day;
- with nothing said (`{ iso, close, stepId? }`: the day sheet, the sheet above, Home's recent
  card): the running program's step on that day (else the next), its last choice and its own
  length; a saved version that fits runs, else one is built and saved; its preview then opens with
  Start. Without a running program, a line says to start one.
