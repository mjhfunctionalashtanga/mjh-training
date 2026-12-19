# Coach mode, Training mode and finding routines (MJH Training fork)

Owner, 2026-12-17. At a client's private session he opened the Vitruvian trainer, Group, Train
Together, and could not find the client's sessions: his account holds some 250 routines (his own
plan, Functional Ashtanga, class shelves, the Vitruvian shelf, client routines named "<First> · …")
in one flat list, with no way to look inside a routine before starting it.

## What there is

| Piece | File |
|---|---|
| Tags worked out for every routine: minutes, focus, where, collection | `frontend/src/lib/routine-tags.js` |
| The tags for a plan file, printed (guesses marked `?`) | `frontend/scripts/routine-tags.mjs` |
| Search, chips with counts, groups | `frontend/src/lib/routine-finder.js`, `components/RoutineFinder.jsx` |
| The preview | `components/RoutinePreview.jsx` |
| The roster, the week strip, the mode | `frontend/src/lib/coach-roster.js`, `components/app-mode.js`, `components/CoachHome.jsx` |
| A routine handed to the Vitruvian trainer | `frontend/src/lib/trainer-handoff.js` |

## The two modes

At the top of Home, for an account that coaches (an admin, or a trainer on a server with trainers
on: `canCoach`): **Coach mode · Training mode**, one tap, the last one kept on the device
(`localStorage` `mjh_app_mode_v1`; a coach starts in Coach mode). Anyone else is always in Training
mode and sees no switch.

- **Coach mode**: This week (each day with the members training and their session, "Sam · Glutes A
  (Studio)"), Your session today, Classes today, Members, Find a routine. Nothing else.
- **Training mode**: Home as it was (your own plan, your week, your history), Find a routine over
  your own routines. "Choose a different workout" (also the Start tab's long press) lists the other
  routines through the finder, the Workout tab's Start screen lists only those, your own only: no
  member's routines, no classes. In the Vitruvian trainer's Group class list, a member's
  class-shaped routine is left out; the classes and the Vitruvian shelf stay (Group is for them).

Today's row on Home opens the preview too, in both modes (each routine of a two-routine day in turn,
Start for all of them); Start goes through `startOrPreview(ids, { preview: false })`, so the
exercises left over last time are still offered first and the older preview is not stacked on it.

A session tapped opens its preview (owner 2026-12-18: three start buttons were confusing, and "you
can't do a Vitruvian workout without a Vitruvian"). A routine with machine settings on a slot, in the
Vitruvian build, gets only the machine's buttons: a client's gets **Coach <name> on the Vitruvian**
(the big one: only they lift, you coach) and **Join <name> (take turns)** (you and they, as Train
together was); your own gets **Start on the Vitruvian**. A routine with no machine parts (or the build
without the machine) keeps **Start workout**. The search card's row icons follow the same rule.

## The roster: `S.coachPeople`

```json
[{ "id": "cp…", "name": "Sam", "kind": "member", "place": null, "days": { "1": "<routineId>", "4": "<routineId>" }, "uid": "<their account, optional>" },
 { "id": "cp…", "name": "Thursday circuit", "kind": "class", "place": "studio", "days": { "4": "<routineId>" } }]
```

- Days are `getDay()` numbers (0 is Sunday), as `S.week` and `POST /api/trainer/assign`.
- It works for a client with no account: their routines are the coach's own. On first open, people
  are offered from routine-name prefixes used by two routines or more ("Sam · …"), never the shelf,
  classes or Functional Ashtanga, each name a chip of its own: a tap leaves one out (your own name
  when the account is called something else), "Add them as members" adds the rest.
- `place` picks the version of a routine for that place ("… · Studio" → "… · Home") when there is one.
- A member linked to a connected account can get the week in their own app: **Send this week to
  their app** calls the existing `POST /api/trainer/assign` once per day (a copy of the routine and
  that weekday, which they are told about). Only on that tap, never when a day is edited. Tapped
  again, a day they already have exactly so answers `unchanged` (no write, no push, no Undo entry,
  no second suggestion: `opsChange` in `api/trainers/ops.js`); the screen says "Already in Sam's
  app. Nothing changed." A changed routine replaces their copy (origin sourceId). Send this week
  sends `replace: true`: a weekday given another of your routines drops your old copy from that day
  (the copy stays in their routines, their own routines on that day stay). Not handled: a day you
  cleared on the roster is not sent, so last week's copy stays on that weekday in their app.

## A member with no account: their sets (`S.coachLog`)

A client with no account trains in Train Together as a guest with their name. When that name is a
member on the roster, each set (and each circuit station) is kept on the coach's account under that
person, `S.coachLog = { [roster id]: [day…] }` (`frontend/src/lib/coach-log.js`): one day per
person, each exercise once with its machine settings, each set with its own id (`sid`), the unit
the weights are in. Kept: 180 days back from the newest, at most 120 days a person (a few hundred KB
at the very most). Never in `S.workouts`, the session workout, stats, records or streaks. Other
guests ("Guest 2" added in the trainer): not saved, as before.

- The member's sheet shows "Sets kept for them": date, exercise, "3 × 10 × 40 kg".
- The Vitruvian trainer reads them back: their weight starts from what they lifted last time, built
  on, and "Save Sam's weights" after the session writes it into their routine (docs/dev/vitruvian.md,
  "Real weights, built on").
- Linked to their account: **Move their sets to their account** sends them with the existing
  `POST /api/trainer/member/workouts` (the member's "My coach may log my workouts" switch, not plans
  at "Change directly"), one workout per day in their unit, an id worked out from the sets' ids (a
  retry answers duplicate). Each sent day leaves the log; with the switch off (403 `level`) nothing
  leaves and the coach is told where the switch is. Exercises only the coach has (custom ones) are
  sent as ids, as the trainer's member logging already does.
- Sync: one plain setting like `coachPeople`; an older app keeps it (`api/sync-stamps.js`
  keepUnknown; test "an older app keeps the coach's roster and the sets kept for members"). One
  setting means the newest whole log wins: two phones logging the same member's sets at the same
  time could lose one phone's sets.
- Sync: one plain setting, stamped and merged as a whole (`lib/sync-merge.js` handles a key it does
  not know as a setting; the server keeps unknown keys). An older app keeps it and passes it on.
  Test: `coach-roster.test.js`, "the roster syncs as one plain setting".

## Tags

Worked out on the fly, never stored, unless a routine carries its own: `rt.tags = { minutes, focus,
where }` (additive; "Change tags" in the preview). Each tag set by hand wins.

- **Minutes**: minutes in the name; else clock groups by rounds, work, rest and the rest after
  (their slots' sets not counted again); else sets × (work + rest) + a minute per exercise. Buckets
  20 · 30 · 45 · 60.
- **Focus**: a word in the name (Lower, Upper, Push, Pull, Legs, Glutes, Full body); else the
  exercises' body parts vote, cardio stations left out (≥ 70 % lower: Lower; ≥ 70 % upper: Upper,
  and Push or Pull when one side holds most of it; else Full body).
- **Where**: a "· Studio / · Home / · Gym" part of the name; machine slots: Studio, and Vitruvian
  only when every counted slot is a machine slot (or the shelf); else the equipment, as a guess.
- **Collection**: Members (the part of the name before the first " · " is a member on the roster,
  and nothing else: not the account's name, not a name that only looks like one), Classes
  ("Class 001", "Small group"), Functional Ashtanga (FRC in the name, or mostly `fa-` exercises),
  Your own (everything else, the Vitruvian shelf included). Until a client is on the roster their
  routines count as your own.

`node scripts/routine-tags.mjs <plan.json> --coach --member Sam [--member Alex] [--low]` prints them.

## In the Vitruvian trainer

- **Run a routine…**, My routines: today's first, then the picker (search, chips, groups); a row runs
  on one tap, its list button opens the preview with Run this routine. Vitruvian only is as before.
- **Train Together**'s circuit chooser: the picker in radio rows; from 7 circuits a search and chips;
  the routines of the people picked come first, and the first of them is the default circuit.
- **A handed routine** (`trainer-handoff.js`): taken once as the screen opens. Without a person:
  Solo, the routine loaded (or the shelf workout). With a person: Group, the class or circuit loaded,
  that person picked: their account if they are one of your coached members, else a guest with
  their name (a roster member's sets kept for them, `S.coachLog`). A routine that is not a class
  (a client's circuits with a plain warm-up, plain exercises) runs **whole** (owner 2026-12-18):
  `trainer-classes.ts` `routinePlanOf` turns it into a class's parts, in order, and the Group class
  flow runs them (`useClass`, `nextCircuit`, the part bar). A circuit: its machine slot with the
  circuit's other slots as stations and its rounds (Group circuit; a second machine slot in the same
  circuit is a part of its own, no stations; a cable exercise with no machine settings stays a
  station beside the circuit's machine slot). A plain machine slot: its sets, taking turns (Partner),
  "Exercise 2 of 4". Next circuit / Next exercise moves on with the same people; with Auto a plain
  exercise moves on by itself once everyone's sets are in, a circuit waits for its stations and the
  tap, as a class does.
  **Stations-only parts** (owner 2026-12-18, "stations-only step"): nothing is left out. A circuit
  with no machine slot is one part with its stations and rounds; plain slots the machine does not
  run, one after the other (a plain superset's together, keeping its name), are one part of their
  stations, each with its own sets and reps or time. Such a part has no machine slot (`stationsOnly`,
  slot -1, no exercise): the trainer shows its stations ("No machine in this part.", its rounds, who
  is training) and the part bar's Next; no exercise or weight loads, the Set card and Start are
  hidden, `start()` refuses (a tap, a voice "start set" and Auto's grab alike), Auto is not offered
  there and its chain ends on reaching one (no rest, no "Lift to start"), and Connect is untouched.
  Start training on a stations-only first part keeps the people (`held`, no rotation: there is
  nothing to take turns on); a machine part finishing into one ends its rotation and keeps its
  people; Next out of it starts the next machine part's rotation with them. Done ends a last one.
  Labels count by kind: "Circuit 2 of 3" among the routine's circuits (with or without the
  machine; a routine with one circuit shows its name), "Exercise 1 of 2" among its plain machine
  exercises, an unnamed plain group before anything on the machine is "Warm-up", any other is its
  name or its exercises. Next says Next circuit when a circuit comes next, else Next exercise.
  Not logged: a stations-only part's stations are shown, not ticked, so nothing is saved for them
  (class circuit stations are still logged when ticked on the rotation board). The live session
  gets the part (routine name, "Warm-up" or the circuit, its name) and its stations in `cls`; its
  line on the TV still says "Circuit n of N" counting every part (`classLine`), and the studio
  people are not published during such a part (no rotation): both left for later.
  **Join <name> (take turns)** also
  hands `withMe: true`: you are picked first, then them, so Start is the only tap left.
  **Coach <name> on the Vitruvian** hands no `withMe`: only they are picked. Their weights come from
  their history (`vit-weights.ts`), their sets and ticked stations are kept for them (a roster
  client: `S.coachLog`; a linked member: their own account, as Train together), nothing goes into
  your own history. The one exception is Train together's too: a linked member whose "My coach may
  log my workouts" is off gets the machine set filed in your history, with a warning line. One person you coach on a circuit runs as Group with one person
  (`machine-rotation.ts`: group is 1 to 6), so the circuit's stations are on their row; yourself
  alone stays set after set. Neither hand-off connects or starts a set; the safety flow is untouched.
  **+ Add someone** under the rotation board (and on a stations-only part) pops another person into
  the turns, mid-workout too (`addPerson`: last in the order, nothing done yet, a single session
  becomes partner, a one-sided move starts them on the Left): you, a member or roster client by
  name, a guest by name (nothing saved), or someone let in with the live session's code ("Scan to
  join" starts the session; its QR is on the screen). Only the host's tap adds anyone. Adding does
  not end Auto: the chain goes on for whoever is up. A roster client linked to an account (`uid`)
  comes in as that account, loaded first if Load my members was not tapped.
  Test: `VitruvianTrainer.handoff.test.jsx`.

## Coach settings (owner, 2026-12-18)

A gear at the top of Coach mode's Home (and a "Coach settings" row under Find a routine) opens
`components/CoachSettings.jsx`:

- **Add a client** (admins only, as Admin): Admin's own New client sheet
  (`components/AdminNewClient.jsx`, loaded on the tap). Admin keeps its button.
- **Members**: the roster sheet. A member's own sheet now lists **Their routines** (named for them,
  or on one of their days); each opens the preview (machine routines: Coach them or Join them).
- **Trainer dashboard** (`/trainer`), for a trainer or a lead, as in Settings.
- **Coaching defaults** (the Vitruvian build): Coaching cues (`S.vitCoachCues`, the trainer's
  setting) and **Sides on one-sided exercises**: `S.vitSidesMode = 'both' | 'alternate'`,
  'both' when missing. Training together: "Both sides, then switch" is A left, A right, then
  B left, B right; "Alternate by side" is A left, B left, A right, B right. Read it with
  `sidesModeOf` in `frontend/src/lib/sides-mode.ts`. One plain synced setting, like the roster
  (test: `sides-mode.test.js`).

## Search and Progress (2026-12-18)

- **One search at the top of Coaching** (`HomeSearch` → `SearchResults` in `CoachHome.jsx`):
  people first, then routines. People come from the roster and, for a trainer, the accounts
  connected to them (`getMembers()`, fetched once on the first search, kept five minutes in
  memory), one entry per person (a roster member linked by `uid` is not listed twice). Matching
  is `lib/people-search.js`: every word typed starts a name word, any order, accents and case
  ignored; two letters or more also match inside a word, ranked lower. The first person found
  opens in place: next day, last workout, a small line of their most trained lift, their
  routines with Start (and Train together on machine routines), Progress, and their page.
  Routines under a person found are not listed again below. The Members sheet has its own
  filter field with the same matcher, and so does the trainer dashboard (its search field had
  been passed the event, not the text: fixed).
- **Progress** (`components/Progress.jsx`, logic in `lib/progress.js`, report in
  `lib/progress-print.js`): a tab on the trainer dashboard's member page, and a sheet from
  a roster member's card or sheet. Range 4 weeks / 12 weeks / 6 months / all; headline lift;
  sessions against plan, streak, records; each lift's top set or estimated 1RM line; sessions
  or volume per week with the planned line; records; body weight. Every figure only from a
  category the member shares. Machine lifts are per cable for roster members (kept sets carry
  the Vitruvian mark); the member projection drops that mark, so a member's machine sets show
  as logged. Wider ranges page older workouts in, 100 at a time, at most five pages.
