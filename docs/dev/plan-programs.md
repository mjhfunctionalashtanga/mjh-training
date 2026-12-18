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
`chooseVersion` for a swap to another version. The program keeps its order.

`memberRange` builds a client's calendar from `S.coachLog` and their weekdays; Coaching shows it
read-only on the person's page.

## Screens

- Plan: calendar (Week / Month / Quarter), Coming up, My program (or "No program right now" with
  Start a program / Find programs in my plan / Pick for me), "How you train" (upstream's Schedule,
  a page of its own, remembered in `gym_plan_view`), Library (Sort my plan banner, search, Type /
  Equipment / Time / Focus filters, folders with short names, clients folded into Clients).
- Home: your own loop or program shows the week strip and one "Next: … · Tue" line (a coach's
  week keeps its progress row); today's versions as chips; with no program, recent workouts and
  Pick for me.
- Pick for me is a placeholder (`setPickForMe(fn)` wires a picker; `lib/pick-*` is another lane).
