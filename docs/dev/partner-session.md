# Partner session: the studio and people at home, live (MJH Training fork)

One live session for Vitruvian small-group training. It can hold people at the studio taking turns
on Michael's machine, people at home who own a Vitruvian and join from their own iPhone, and (phase
2) extra camera devices such as the house iPad on a stand facing the machine. On the studio TV
(mirrored from Michael's iPhone, `TrainerTVPlugin.swift`), whoever is lifting shows big with their
count, weight, cable bars and heart rate; between sets, a leaderboard.

Phase 1 is built: the session, turns, the live count, set results, the leaderboard, the TV's
multi-view slots with placeholders. No video yet. This file is the design for every phase.

**One button, one code** (owner, 2026-12-11). Group has one way to bring people in: "Start a
session" on the live session panel, one code and one link (`#/together/<code>`). The joiner says
where they are, **"I'm here in the studio"** or **"I'm at home"**, and the host lets each one in.
In the studio they take turns on the host's machine and their sets go into their own history (the
old partner session's write, ported: see "One code: the studio side" below); at home they run their
own machine, as before. The old in-memory partner session (`api/partner-sessions.js`, `ps_` ids,
`#/partner/<code>`, "Start a partner session") is gone; its links open the same join with "here in
the studio" picked.

Code: `api/together.js`, `api/together-score.js`, `frontend/src/lib/together.ts`,
`frontend/src/components/TogetherSession.jsx`, `frontend/src/views/TogetherJoin.jsx`, the
`together` part of the TV state (`lib/lift-camera.ts` `TvState`) and its drawing in
`ios/App/App/TrainerTVPlugin.swift`. The machine side is `docs/dev/vitruvian.md`.

## The safety rules (they outrank everything below)

1. **Each person's own phone runs their own machine**, with its own limits (the protocol's 100 kg
   per cable; no per-person caps since 2026-12-11), its own plan check, its own STOP. Nothing in a session changes that.
2. **Nothing remote can start, change or stop someone else's machine.** The channel is display only.
   The one thing that comes "from" the session is the words "Your turn" on a remote person's screen;
   they press Start themselves, and that tap runs the trainer's full flow (plan check, countdown,
   the protocol maximum). Remote state is never fed into the machine hook.
3. **Machine connection and STOP outrank all session and video work.** The session code runs beside
   the machine, never in its path. A video stream that stalls, a camera that is busy, a decoder that
   heats the phone: none of them may delay a BLE write or cover STOP (phase 2 adds thermal rules).
4. **A server or network drop never affects a set** (commit 07cf71ba8's rule). A failed poll backs
   off and asks again; only our server saying the session is gone (`no-session`, `ended`) stops the
   channel, and then the channel only, never the screen and never the link (no `onGateLost`). A set's result that cannot be sent waits on the device and goes
   again with the same id.
5. **Video is only between participants and never recorded.** Recording stays the separate opt-in
   "Record to my Photos", for one's own set, on one's own device.

How these are held in code: `lib/together.ts`, `components/TogetherSession.jsx` and
`views/TogetherJoin.jsx` import nothing from `lib/vitruvian`, not the machine hook, not the
rotation's set functions (`gate.test.js` rule 7 and `together.test.js` "cannot reach a machine").
The hook is handed data by the trainer (the live count, a finished set after it is logged) and
returns nothing the trainer acts on. `VitruvianTrainer.together.test.jsx` "safety" feeds hostile
snapshots (made-up `start`/`stop` fields, someone else's turn, a 100 kg live count, an ended
session) and every kind of failed poll (502, 401, 404, offline), idle and mid-set, and asserts that
`fake.command.landed` (every BLE write) does not change and that the set finishes and is logged.

## Session model

| | |
|---|---|
| Id | `ts_` + 16 url-safe characters (96 random bits). In paths only, never shown. |
| Code | 6 characters from `ABCDEFGHJKMNPQRSTUVWXYZ23456789` (no 0/O/1/I/L), unique among live sessions. |
| Link | `<origin>/#/together/<code>`, shown as a QR on the host's screen. |
| Life | 3 hours at most; the host ends it; a new session by the same host ends the last. |
| Kept | `DATA_DIR/together.json` (temp-then-rename, 0600) on every change but the live count, so a redeploy mid-class keeps the session, its people, the order and the results. Ended and expired sessions are dropped from the file. |

**Roles.**

- **Host**: any signed-in account (owner, 2026-12-12: the "May use the Vitruvian" switch is gone;
  `api/together.js` `mayHost`). What a host may do for others is bounded by its own session: each
  person who asks waits for the host's "Let in", names at home need the person's own consent
  ("Names"), and the host's phone writes sets only for someone let in to the host's own live
  session in the studio, only while it is live (`POST /api/together/sessions/{id}/workouts`,
  checked on the server: host, live, `joinedStudio`). Coach mode stays admin-only. Starts it,
  runs the studio machine, publishes the studio people and the class, moves the turn, ends it.
  The host's other devices (the house iPad, a phone on the TV) open the same code and read the
  session as the host (`self: true`).
- **Studio lifter**: anyone on the host's rotation (`lib/machine-rotation.ts`): the host, coached
  members, people let in to the studio with the code, guests. They have no device role; the host's
  phone posts their live count and results. Shown by first name; their key is opaque, the host's own
  reference (the rotation id) stays in the host's answer only.
- **Studio joiner** (role `studio`): someone with an MJH Training account, who need not be the host's
  member, who asked with "I'm here in the studio" and was let in. Their phone only shows (whose turn,
  the boards, their own name); it posts nothing but, when they chose it, their own heart rate (see
  "A studio joiner's heart rate" below). The host's phone lists them (`joiners`, the host's
  answer only: `{ id, firstName, unit }`), offers each as a chip already picked in the setup, and runs
  their sets on the studio machine like anyone's. At most 5 (the old partner session's limit).
- **Remote lifter**: someone at home with an MJH Training account, signed in on their own phone.
  Asks to join with the code and "I'm at home" (the host gives it to them: that is the invite), and
  **waits until the host lets them in** (below). Posts their own live count and results, for
  themselves only. At most 4.
- **Camera** (phase 2): a device that only sends a picture (the house iPad facing the machine or
  the coach). Signed in as the host. No machine, no posts beyond signalling.
- **Display** (phase 2): a device that only shows (a second TV, a tablet). Signed in as the host.

**Sizes.** Host plus up to 6 studio people (the rotation's own limit, `MAX_PEOPLE`; Michael's
class has about 4; of them up to 5 let in with the code, the rest members, guests and the host) plus
up to 4 at home, plus camera devices. 8 waiting at once. 120 sets a person a session.

**People, stations and the turn.** Each person is `{ key, name, where: studio|remote, status,
station, stationIndex }`. For the studio, `status` is the rotation board's (`on`, `next`, `stations`,
`rest`, `done`) and, at the stations, which one (the first not ticked this round, by index and
name), published by the host after every change. People at home have no station in phase 1 (their
live count says when they are at the machine); phase 1b adds theirs with the shared clock. The **order** is every person's key once: the
studio people in rotation order first, then the people at home in the order they joined; the host
can move anyone up. **The turn** is one key in the order: whose turn it is at the Vitruvian.

- It moves on when the person whose turn it is finishes a set (their result arrives), or when the
  host taps Next turn.
- On the host's phone it follows the studio rotation: when the machine's person changes (or a set
  starts), the turn goes to them, unless someone at home holds it. A remote turn is never taken away
  by the studio machine; it ends with that person's set or the host's tap.
- Someone at home whose turn it is sees "Your turn. Press Start when you are ready." Nothing else
  happens. They may also lift out of turn: their own machine, their own call.
- **Who shows big** is not the turn but who is lifting: a live count on the channel (the turn holder
  first if several). A studio set on the host's own machine always shows big on the host's TV.

**The class.** A studio class (`lib/trainer-classes.ts`: 3 circuits × 4 stations, one of them the
Vitruvian, about 45 minutes) runs as the host's rotation in Group circuit. The host publishes `cls`:
the class name, circuit n of N, round r of R, the station names. People at home follow the same
circuit: their own Vitruvian is their Vitruvian station; for the other stations they follow the
circuit (phase 1 shows the circuit, round and station names; phase 1b adds the shared clock below).
Whenever someone reaches the Vitruvian station and lifts, they show up big on the TV; the rest of
the time they are tiles or rows on the leaderboard.

### The shared clock (phase 1b, built; owner, 2026-12-11)

One clock a session, kept on the server (`api/together.js` `POST …/clock`, `clockPos`; the client's
twin is `lib/together-clock.ts`):

- **The plan.** The trainer's Group circuit had no timer of its own, so the clock's steps come from
  the class circuit itself, through the workout's circuit clock (`lib/circuit.js` `stepAt`): get
  ready, work and rest by the routine's circuit settings, each step named "Station 2 · Bench" with
  the next one. A reps station on a plain circuit has no length: its step **counts up until the
  host taps Skip** (`sec: null`). At most 400 steps, 4 hours.
- **The host** starts it from the session panel or the lift view (inline, never a sheet), and has
  Pause, Resume, Skip and Stop. It stops by itself when the class or the rotation ends. The clock
  follows the circuit, never the other way: a step ending changes no rotation, lifter, turn or
  weight.
- **One time, the server's.** The server stamps every start, pause and skip with its own clock
  (`anchor`: server ms when step `idx` began; `paused`: ms into it while held). A device's times
  are ignored.
- **Every device counts by itself.** Each answer carries the server's time as it is written
  (`now`); a device's offset is the largest `now − received` of its last 8 answers (a held long poll
  only makes that smaller, so it never pulls the estimate wrong). The countdown is worked out
  locally once a second, in the clock card only; the trainer re-renders at a step's end, not every
  second. Nothing is sent every second.
- **The TV** gets the step's words and one end time on its own clock, rounded to the second (so a
  new offset estimate pushes nothing), and counts down to it by itself: big at the top right of the
  leaderboard ("0:42", "Station 2 · Bench · next: Station 3 · Row"), and a line at the top of the
  lift and turn panels. A step ending re-pushes the words.
- **People at home** see the same card on their phone: the time, the station and the next, and
  who's where.
- **Who's where** comes from the studio rotation (the host publishes each person's status and
  station on every change: on the Vitruvian, at Station 2 · Bench, Up next, Waiting for the
  machine) and the people at home ("At home"). Built on each device from the names it may see, so
  "Studio lifter 2" stays a number. On the TV it fills the who's-where lines when the trainer has
  none of its own (a phone at home).
- **An outage** changes nothing on a screen: every device keeps counting from the last clock it
  had; the next answer puts it where the server is (a skip made meanwhile included). A restart of
  the server keeps the clock with its server times.
- **Never a machine.** No machine, BLE write or Start comes from the clock; lifters still press
  Start or say it. The hostile-channel test runs clock snapshots (a step ending now, huge, negative,
  paused, an anchor or server time far off) idle and mid-set.
- **One line for everyone**: the clock's step is the class's step. People at home following their
  own staggered stations is not built (open question).

## Transport: long poll on our api

| | SSE | WebSocket | Polling | **Long poll** (chosen) |
|---|---|---|---|---|
| Server | `text/event-stream` on node:http, easy | an upgrade handler and framing by hand, or a new dependency (`ws`): the api has three on purpose | trivial | trivial: hold the answer until the revision moves |
| Our nginx (`web/nginx.conf.template`) | buffered by default on `/api/`: needs `X-Accel-Buffering: no` from the api or `proxy_buffering off` | needs `proxy_set_header Upgrade` / `Connection "upgrade"`: not there today | works | works: an ordinary request; `proxy_read_timeout` is 300 s, the wait is 25 s at most |
| Cloudflare | works, but cuts a stream idle for 100 s (heartbeats needed); some plans buffer | works (WebSockets are on by default) | works | works: answers come well inside 100 s |
| The iPhone app | `EventSource` cannot send headers: the app signs in with `Authorization: Bearer` plus the Cloudflare Access headers (`lib/api.js` `remoteHeaders`); a token in the URL would land in access logs; `fetch` streaming in WKWebView works but is untested here | the same header problem for the browser `WebSocket` | `lib/api.js` as is | `lib/api.js` as is: bearer, Access headers, timeouts, all of it |
| Latency | instant | instant | the poll interval | instant on a change (one round trip) |
| Tests | new harness | new harness | the existing `api` mock | the existing `api` mock |

So the channel is `GET /api/together/sessions/{id}?since=<rev>&wait=20`: the server answers at once
when the revision is newer, else holds the request until something changes (any post bumps the
revision and answers every waiting request) or 20 s pass. The client asks again at once; on no
answer, a 5xx, a proxy's page or a bare 401/403/404 (Cloudflare Access or a proxy mid-redeploy can
answer those) it backs off 2, 4, 8, 16, 30 s and asks again; it stops only on our server's own
`no-session` or `ended`. Nothing to change on deploy.

What it costs: one open request per device in the session (at most about 15), each answered at most
every 20 s when nothing happens, and on every change: a rep is one change, so about one round of
answers every 2 to 3 s while someone lifts. The live count itself goes up as one small POST per
change, one in flight at a time, the newest winning (`createLiveSender`).

**Phase 2 signalling rides the same channel.** WebRTC offers, answers and ICE candidates are a few
KB, a handful per connection: `POST /signal { to, data }` queues them for the recipient, and the
recipient's next long-poll answer carries them (`signals: [...]`, removed once delivered). Long poll
answers within one round trip, which is fine for call setup.

**When to move off it.** If the live count needs to be smoother than one round trip, or the device
count grows past about 30, switch the snapshot to SSE over `fetch` streaming (the api sends
`X-Accel-Buffering: no` and a comment line every 15 s; nginx then needs nothing). WebSocket only if
a phase brings its own (LiveKit, below), on its own path.

**Joining needs the host** (owner, 2026-12-11). The code alone lets nobody in:

- The joiner picks where they are and taps Join (`POST /api/together/join {code, confirm, where}`,
  `where` `studio` or `home`, absent meaning `home` for apps from before; answers `waiting: true`).
  Their phone shows "Waiting for Michael to let you in." Their snapshot then has `role: waiting`,
  `where`, the host's first name and nothing else: no people, order, boards, turn, class or live
  counts. The join screen (`views/TogetherJoin.jsx`) waits on the session's own long poll, so a
  studio joiner without the trainer still sees "You are in" (or "Not now" and Ask again).
- **Where is the joiner's own word.** Changing it before the host answers keeps the one request at
  the new place; "Let in" takes no place and never changes it (a host cannot turn someone at home into
  someone whose history the host's phone may write).
- The host's lift view shows "Lea wants to join from home" or "Sam wants to join in the studio" with
  **Let in** and **Not now**, inline (never a sheet: it can come mid-set, and nothing covers STOP).
  `POST …/admit {wk, admit}`; the request key `wk` is opaque, like a person's key.
- Until let in, a person is in no list, board, order, TV or anyone else's answer. "Not now" shows
  "Michael said not now." with **Ask again**; the joiner may also cancel. At most 8 waiting.
- The long poll wakes the joiner when the host answers.

**Names** (owner, 2026-12-11). People at home see a studio person's first name only with consent:

- the person's own switch, **"Show my first name in live classes"** in Settings (off by default;
  `POST /api/me/live-name`, `liveName` on the account), or
- the host's yes on their behalf, for this session: "They agreed" on the session panel, kept on the
  host's device per rotation id and sent with the studio people (`nameOk`). The host never writes
  into the member's account.

Otherwise people at home see **"Studio lifter 2"**: the server sends an empty name and a number
kept for the session (`num`). Worked out per viewer on every answer, boards and TV included, so a
switch turned off mid-class takes effect on the next answer. The host's own name always shows; the
studio (the host's devices) sees every name; people at home always show by first name to everyone
(joining is their consent).

### One code: the studio side (owner, 2026-12-11)

The old partner session, inside the together session. Every capability it had is kept:

- **Who.** Anyone signed in, not only the host's members: the code is the invite, Let in the yes.
  At most 5 in the studio. Guests stay as they were: added on the host's phone ("Add a guest"), never
  saved anywhere.
- **The rotation.** A studio joiner let in appears in the setup as a chip, picked for the next start
  (the host can untick them); one who leaves is unpicked. The snapshot only offers chips: a running
  rotation, a choice, a weight or a set is never changed by what the session says (the hostile-channel
  test sends made-up, broken and vanishing joiners, idle and mid-set). The rotation id is their
  account id, as the old partner session's was, so "Show my first name in live classes" works for
  them as for a member: they can consent themselves.
- **Their sets go into their own history.** After the host's phone logs a set for a studio joiner,
  the trainer's outbox sends it to `POST /api/together/sessions/{id}/workouts {uid, workout}` (the
  old partner write, ported): only the session's host, only while it is live, only for someone let
  in to the studio (never someone from home, waiting, told "not now", or gone: `not-joined`; never
  the host: `self`), only into that person's account. `cleanLog`, then `workout.log` through
  `writeStateAs` (idempotent by id, merges with their phones' stale copies), marked
  `_by: {kind: 'partner', id, name}` with the host's first name. Budget `together.log` 300/h.
- **A drop never touches a set.** The set is logged first; the outbox keeps it on the device and
  sends it again with the same workout id (`logOutcome`: no answer, 401, 5xx and 429 wait). Since the
  session is kept in `together.json`, a redeploy mid-class no longer loses the people who joined (the
  old partner session lived in memory). An outbox item kept from an old partner session (a `ps_` id)
  is not sent anywhere.
- **On the session.** Their live count and results go up from the host's phone under their studio
  key, like anyone in the studio, so they are on the TV, the boards and the clock's who's-where, by
  name under the rules in "Names". Their own phone (`role: studio`) posts nothing (`not-yours`).
- **Leaving.** "Leave" on their phone takes them out of `joiners`: nothing more is saved for them.
- **Their heart rate**, if they share it: the next section.
- **Old links.** `#/partner/<code>` opens the same join screen with "here in the studio" picked. An
  installed app from before still shows the old button until it updates; its calls to
  `/api/partner/*` answer 404.

### The join QR while setting up (MJH Training, owner 2026-12-18)

"Could a little QR code be used there again to help people sync? Not between sets, but when setting
up." In Group, while picking who trains (before Start training), the trainer shows a join card
(`components/JoinQrCard.jsx`): "Scan to log your sets", the session's join link as a QR, the
6-character code, and who is in so far (the people picked and the studio people let in). The link is
the session's own `url` with `?where=studio`, so `TogetherJoin` opens with "I'm here in the studio"
picked; the host still lets each person in. With no live session yet the card is one button, "Let
people log their own sets", which starts the session the usual way: it is never started by itself.
The same card goes to the TV (`joinQr` in the TV state: title, code, link, names), where
`TrainerTVPlugin.swift` draws the QR itself with CoreImage. Once training starts the card goes on
both, and the session panel's own code block comes back (it is hidden while the card shows it).
Nothing new between sets.

### A studio joiner's heart rate (owner, 2026-12-18)

Someone let in to the studio may share their Apple Watch (or heart-rate AirPods) heart rate, so when
it is their turn on the host's machine the TV and the lift view show "♥ 142" beside their count, their
set results carry the bpm and zone, and their heart points count on "Most work".

- **Their choice, on their own iPhone.** "Share my heart rate" on the joined screen (the join screen
  once let in, and the trainer's session panel), with the words "Everyone in this session sees your
  heart rate, on the studio TV, the board and their phones." Off by default, one tap, remembered on
  that device per
  person (`mjh_together_heart_v1:<uid>`). Not shown on the web or Android: no heart rate to share there.
- **How it is measured: the way the app already does** (`lib/phone-workout.js`). Both the phone's
  own workout session (iOS 26, heart-rate AirPods) and the Apple Watch app run for a workout in
  progress, and a studio joiner has none (the host's phone files their sets). So, once the server
  says they are let in, their phone starts an empty one, **"Live session"** (`S.active.heartShare =
  <session id>`), unless a workout of their own is running already (then that one carries it and stays
  theirs). The Apple Watch app opens with it as with any workout started on the phone and now sends
  its **live reading** to the phone every 5 s or so while the phone is in reach
  (`Watch/SessionStore.swift sendLiveHeartRate`, a plain message, never queued; `WatchBridgePlugin`
  `watchHeartRate`; `phone-workout.js noteWatchHeartRate`). That reading also reaches the host's own
  lift view and TV now, which before showed only the watch's per-set figure.
- **Sent** (`components/TogetherHeart.jsx`, mounted once in `App.jsx`): about every 5 s while the
  app is open and in front, only a reading under 20 s old, with the zone worked out on their phone
  from their own birth year (`hrZone`; no birth year: no zone, no heart points, as for anyone). It
  stops for good on our server's `ended`, `no-session` or `not-yours`, and asks the session again
  after 30 s without a send, so a session that ended while the phone was away still ends the
  carrier. **Only while the app is in front**: a locked phone or another app in front sends nothing
  until it is opened again. The app's usual keep-awake for a workout in progress applies, which lets
  the screen lock after 15 quiet minutes (`lib/wakelock-quiet.js`).
- **The server** (`POST /api/together/sessions/{id}/heart {bpm, zone?}`, `bpm: null` takes it back):
  only someone let in to the studio, only for themselves, only while live; budget `together.heart`
  1200/h. Kept **in memory only** (never in `together.json`; a restart forgets it), forgotten 20 s
  after the last one, on leave and at the end. Only the host's answer carries it:
  `joiners[].heart: {bpm, zone?, age}`. A new value wakes the long polls, and a steady one every
  10 s or so (the host's copy is fresh for 20 s, as long as a long poll may wait).
- **The host's phone** (`VitruvianTrainer.jsx`): when a studio joiner is on the machine, the heart
  shown, sent as the live count and put on their result is **theirs** (`lib/together.ts joinerHeart`,
  fresh within 20 s by the server's clock), or none: never the host phone's own reading under their
  name. **Anyone else on the machine** (a joiner not sharing, a member, a guest, a client logged
  for) shows **no heart rate** and their set gets no bpm, zone or heart points (owner, 2026-12-18):
  the host phone's reading is the host's, shown only for the host's own sets. A set's result takes
  the heart only when it belongs to that same lifter. The readings seen during a joiner's set go into the set
  saved into their history as `hr: {avg, max}` (`/workouts`; `api/trainers/ops.js logSet` keeps
  `hr` now, for coach logging too).
- **Finished from anywhere.** A Finish of the carrier with nothing of their own in it (the watch's
  Finish, "Still training?", the Finish button) drops it unsaved too (`sheets.jsx doFinishWorkout`).
- **Apple Health, no double save.** The sets the host saves into their history arrive on their phone
  as one workout per set and go to Apple Health the way every workout in their history does (Apple
  Health switch on). So when sharing stops (switched off, they leave, the session ends) the empty
  "Live session" is **discarded**, not saved: no extra workout in the app, none in Apple Health, the
  watch told it was discarded (`markDiscarded`). If they logged something of their own into it
  meanwhile, it stays for their own Finish.
- **Privacy.** The bpm and zone go to the server, which hands them to the host's phone only. While
  the joiner lifts, the host's phone puts them on the live count and the result, exactly as for the
  host's own sets, so everyone in the session (people at home included) sees "♥ 142" and the heart
  points on the board, like any lifter's. Nothing else is stored beyond the set's heart rate in their
  own history and the bpm and zone on their session results (gone with the session). The consent
  words say so.

## Leaderboard

**Two boards, side by side** (owner, 2026-12-11: "both"): **Most work** (below) and **Most
improved**. On the phone they are two tabs; on the TV they stand side by side on a landscape screen
and stacked on a vertical one. Beside "Most improved", "Most work" keeps rank, name, points, reps
and kg moved (Echo peak and heart give way to the half width); until anyone has a "Most improved"
number (before the first set), "Most work" takes the whole area with every column.

Worked out on the server from the results (`api/together-score.js`, tests in
`api/test/server-together.test.js`), sent in every snapshot, so every screen shows the same
numbers. One set scores:

- **1 point a working rep;**
- **1 point per 100 kg moved** (reps × the load of a rep, both cables; an Echo set's load is the
  mean the machine measured);
- **Echo: 1 point per 10 kg of the set's peak** (both cables);
- **the heart: each minute of the set scores its heart-rate zone, 1 to 5.** The zone is worked out on
  the lifter's own phone (`hrZone`, from their birth year, which never leaves the phone); the
  session gets the bpm and the zone. No reading, no heart points. On the host's machine only the
  host's own sets and a studio joiner's shared heart rate count: never the host phone's reading for
  anyone else.

A person's points are the sum, rounded at the end; ties share a rank. The columns: points, reps, kg
moved, the best Echo peak, heart points. Weights are kg on the wire and in the file; each screen
shows its own unit. The line under the board says how points are made, in one sentence.

**Most improved** scores each set against the lifter's own best: reps × kg of the set against
`best`, their best set of that exercise before the session (reps × the logged weight, warm-ups and
undone sets out), worked out **on the lifter's own phone from their own history** and sent with the
result. Their best set this session is the number: +12 % is 12 % past their best, 0 % equals it.
Without a best (a new exercise, a studio person whose history is not on the host's phone, a guest,
reps-only Echo), the yardstick is their own first set of that exercise this session. The host's
phone never looks a studio person's best up in its own history: only the lifter's own phone does,
for its own sets. Nulls (no set yet) go last; ties share a rank.

This is a minimal port of the improvement view on the unmerged `mjh-leaderboard` branch
(`#/board/<code>`, `personScore` and `bestSetWork`); nothing of that branch is merged, and **it can be
retired**.

## Results and the queue

A finished set on a machine in the session (studio: on the host's phone; remote: on their own) goes:

1. into the lifter's own history first, exactly as without a session (the session workout, coach
   mode, partner sessions: `docs/dev/vitruvian.md`);
2. then into the session as `{ id, at, reps, loadKg, mode, echoPeakKg?, bpm?, zone?, sec? }`, the
   id being the set's own workout id. It is queued in `localStorage` per signed-in person
   (`mjh_together_results_v1:<uid>`, separate from the trainer's outbox so neither drops the other's
   kinds) and sent; the server keeps it once by id (`duplicate: true` on a resend). No answer, a
   5xx, a proxy page, a bare 401/403/404, 429: it waits and goes again every 15 s. Dropped only on
   our server's own words: `no-session`, `ended`, `not-yours`, `bad-result`, `full`. A studio
   person's key is looked up when it is sent, so a set filed before the snapshot is in (the trainer
   reopened during an outage) waits instead of being lost.

A failure anywhere in step 2 cannot reach step 1 or the machine (wrapped, after the log).

## The TV: multi-view from the start

The TV state gets a `together` part (`lib/together.ts` `tvTogether`, strings only; the native side
lays out and decides nothing). It is compared by its words, so a new snapshot that changes nothing
pushes nothing (`createTvPusher`). Slots, by role, not by camera:

- **The lifter, big.** A set on the host's machine: the TV's own camera and panel, as before. Someone
  at home lifting: their name ("Lea's turn"), count, weight and mode, heart in its zone colour, from
  the channel, and their tile's placeholder where the video goes. Never the host phone's camera
  under a remote person's name.
- **The coach tile, optional** (the coach camera: the back camera of the host's phone, the house
  iPad's camera, or the coach's phone, below). It is there only when a coach camera is on; absent,
  the strip closes up around the tiles that are left, and with no tile at all the strip goes and the
  main area takes the whole screen. Phase 1 has no coach camera, so no coach tile
  (`tvTogether(..., { coach: null })`).
- **People at home as tiles**: name and a short note (their live reps, Up next, At home).
- **Between sets: the leaderboard** in the main area, with the class line and who is up next.
- **Landscape TV**: the strip of tiles (when there is one) is a column on the right (20 %). **Vertical TV** (the
  existing Rotate left / right): the strip is a row along the bottom (17 %), everything stacked.

Phase 1 fills every tile with a placeholder figure and the name; phase 2 only puts pictures in the
same slots. Without a session the TV draws exactly as before. For screenshots:
`-MJHTrainerTVDemo off|left|right -MJHTrainerTVDemoTogether lift|turn|board`.

## Phase 2: video

**Two cameras, one device, is the main setup.** One iPhone or iPad on a stand uses both cameras at
once (`AVCaptureMultiCamSession`): the **front camera on the Vitruvian and the lifter** (the way
Michael props the phone facing him; the default machine camera, as the trainer's own camera already
defaults to `facing: 'user'`), the **back camera on the coach**. Either may be swapped: the machine
camera is whichever the lifter picked. Both go to the TV at once: the machine tile big, the coach
tile in the strip.

**The coach camera is a toggle, off by default** (owner, 2026-12-11: "the back camera can be
toggleable"). It sits in the camera panel next to Back camera and Record, and changes **between sets
only** (greyed during a countdown or a set, like the other camera controls: starting or stopping a
capture session mid-set is not worth the risk to the BLE timing). Off: only the front (lifter) camera
runs, an ordinary `AVCaptureSession`, no MultiCam, so the phone carries less; the TV has no coach
tile from this phone (the strip closes up), or shows the house iPad's coach tile if one has joined.
On: MultiCam as below, where the device supports it (on a phone without it, the toggle says the
coach tile needs a second device).

- **Devices.** `AVCaptureMultiCamSession.isMultiCamSupported` decides, checked at run time: iPhone
  XS / XR and later, iPad Pro (2018 on) and other iPads with an A12 or newer that report it. Without
  it: one camera (the lifter's pick), and the coach tile comes from another device.
- **Load budget.** MultiCam, BLE and the TV share one phone. Check `hardwareCost` and
  `systemPressureCost` (both must stay under 1.0) and pick formats at 30 fps, 720p for the machine,
  540p or less for the coach. Watch `ProcessInfo.thermalState` and the session's
  `systemPressureState`: at `.serious`, drop the coach camera to 15 fps and 360p; at `.critical`,
  stop the coach camera (its tile shows the placeholder and "Paused, the phone is warm"); never
  touch the BLE link, the machine hook or STOP. The second camera always degrades first; the
  machine's picture next; the machine never.
- **The coach tile, other sources.** The house iPad (a **camera** device: signed in as the host,
  opens the code, shares its camera, nothing else) or the coach's phone. Any of them fills the
  coach slot; the host picks which when there are several.
- **One capture owner.** iOS lets one capture session hold a camera at a time, and WebKit's
  `getUserMedia` is one (see vitruvian.md "One camera, one user"). MultiCam is native only, so phase
  2 video is native: the TrainerTV plugin owns the capture session (it already does with a TV) and
  a native WebRTC stack (Google's `WebRTC.xcframework` or the LiveKit Swift SDK) sends its frames and
  renders remote tracks straight into the TV's tile views. The page only does the signalling over
  the session channel and says which slot shows whom.
- **What each device sends and shows.** A remote lifter sends their machine camera (one track,
  simulcast 720p / 360p / 180p). The host's phone sends the studio machine camera and, with
  MultiCam, the coach camera. Only tracks that are shown are subscribed: the TV shows the lifter big
  plus the coach and 1 or 2 small tiles, so a viewer decodes 2 to 4 tracks, never 8.
- **Recording**: none. Streams are never written anywhere; the server forwards packets (SFU) or
  relays them (TURN), and keeps nothing. "Record to my Photos" stays a separate tap for one's own set.

**Mesh or SFU.** Budget: about 8 participants plus cameras, 1 to 3 pictures shown at once.

- **Mesh** (every sender sends to every viewer itself): the lifter at home sending 720p (about 1.5
  Mbit/s) to 8 viewers needs about 12 Mbit/s of upload from a home connection, and the host's phone
  encodes one copy per viewer: not workable beyond about 3 or 4 senders and viewers. It is fine for
  **phase 2a: video to the studio TV only** (each remote lifter sends one stream, to the host's
  phone; the host phone receives at most 4 and decodes the 1 to 3 shown). Signalling over our
  channel, coturn for the connections NAT blocks.
- **SFU** (each sender uploads once, the server forwards): needed for **phase 2b, everyone sees the
  TV's picture** (people at home see the lifter and the coach too). Estimate for 8 senders with
  simulcast and 9 viewers each taking one 720p plus two 180p tracks: ingress about 8 × 2.2 = 18
  Mbit/s, egress about 9 × 2 = 18 Mbit/s, so about 20 Mbit/s each way during a class (about 9 GB a
  45-minute class each way). CPU: forwarding only, no transcoding: well under one vCPU at this
  size; memory about 200 to 300 MB. **LiveKit self-hosted** (one Go binary, about 50 MB, built-in
  TURN over TLS 443, simulcast and per-subscriber layer choice, iOS SDK) is the candidate; it brings
  its own WebSocket signalling on its own path (`/rtc`, nginx needs the Upgrade headers there) and
  our api only mints its access tokens for session members. The alternative, mesh with simulcast,
  does not fix the sender's upload.

**TURN on the VPS (phase 2a).** coturn, a few MB of disk (the disk is about 89 % full: no
recordings, logs to stdout, nothing kept), UDP 3478 and TLS 5349 (or 443 on its own IP), a relay
port range opened in the firewall, credentials minted per session by our api (the TURN REST
scheme: `use-auth-secret`, HMAC of `expiry:uid`, 1 to 3 hours). Cloudflare does not proxy TURN: it
needs a grey-cloud DNS name (`turn.mjh.yoga`).

```
# /etc/turnserver.conf (phase 2a)
listening-port=3478
tls-listening-port=5349
fingerprint
use-auth-secret
static-auth-secret=<TURN_SECRET, also given to the api>
realm=turn.mjh.yoga
cert=/etc/letsencrypt/live/turn.mjh.yoga/fullchain.pem
pkey=/etc/letsencrypt/live/turn.mjh.yoga/privkey.pem
min-port=49160
max-port=49260
no-cli
no-multicast-peers
denied-peer-ip=10.0.0.0-10.255.255.255
denied-peer-ip=172.16.0.0-172.31.255.255
denied-peer-ip=192.168.0.0-192.168.255.255
log-file=stdout
```

## Privacy and permissions

- **Joining is the consent**, by a tap after the words: "Your first name, your sets and your live
  count show to everyone in Michael's session until it ends. Your own phone runs your own machine."
  Phase 2 adds the camera's own question and a line: "Your camera shows on the studio TV while you
  lift. Nothing is recorded."
- **What anyone sees**: first names, opaque keys (`s1`, `r2`, never an account id), the set
  results and live counts of this session, the class line. Not history, not body data, not the
  birth year. The host sees each studio person's own reference (the rotation's id), nobody else
  does. A stranger gets the same 404 as a wrong id.
- **Who may post**: the host for studio people only; a remote person for themselves only (the key
  they send is ignored); a studio joiner for nobody but their own shared heart rate (`/heart`). Only the host writes into a studio joiner's
  history (`/workouts`). Budgets per account: `together.host` 30/h, `together.join` 60/h (wrong
  codes also back off per address and account), `together.host.update` 1800/h, `together.live`
  7200/h, `together.result` 900/h, `together.log` 300/h, `together.heart` 1200/h.
- **Approval and names**: see "Joining needs the host" and "Names" above. Budget `me.liveName` 60/h.
- **Audit**: `together.create`, `.ask`, `.join` (let in, studio or home), `.decline`, `.leave` and
  `.end`, with the session id only (never the code); `user.liveName.on` / `.off`. Sets, the
  history writes and live counts are not audited (one per rep would flood the log), as the old
  partner session did not audit its writes either.
- **Kept**: until the session ends or expires (3 h), then dropped from `together.json`. Each
  person's own sets live in their own history, as always.

## Failure modes

| What | What happens |
|---|---|
| The server restarts mid-class | The session, people, order and results come back from `together.json`; live counts are gone until the next rep; every device's poll fails once, backs off 2 s, and carries on. Sets never notice. |
| No network on a remote phone | Their machine and sets go on; results queue on the phone and go when it is back; the TV shows them as a tile without a live count. |
| A poll answers 502 / a proxy page / nothing | Back off 2 to 30 s, ask again. |
| Our server says `no-session` or `ended` | The channel stops; the panel says "The session has ended."; the queue drops that session's results. The trainer, the link and any set are untouched. |
| A bare 401/403/404 (a proxy, Cloudflare Access, signed out) | Treated as no answer: back off, ask again. A real sign-out is the trainer's own gate's business (`/api/me`), not the session's. |
| The host's phone dies | The session lives on the server; the host reopens the trainer (the session is kept per device) or ends it from another device signed in as the host. Remote people keep lifting on their own machines. |
| A remote person leaves | Out of the order; their sets stay on the board until the end. |
| Two people lift at once | Both live counts show; the turn holder is big, the other a tile. |
| Video (phase 2) stalls, a camera is taken, the phone heats up | The tile shows its placeholder; the coach camera degrades first; BLE and STOP are never touched. |

## Phases

1. **Done (this change)**: sessions, join by code or link, roles host and remote, the order and the
   turn, live count, results with an offline queue, the leaderboard, Your turn, the TV's
   multi-view slots with placeholders, `together.json` across restarts.
2. **1b, done**: the shared circuit clock (one countdown on every screen and the TV), the clock
   card with who's where for people at home. Still open: the host's order editor beyond "move up",
   per-person staggered stations at home.
3. **2a**: video to the studio TV: MultiCam on the host phone (front = machine, back = coach),
   remote lifters' machine cameras, the house iPad as a camera device; WebRTC mesh to the host phone
   only, signalling on the session channel, coturn on the VPS; thermal rules.
4. **2b**: everyone sees the picture: an SFU (LiveKit self-hosted), simulcast, the split screen on
   phones too.
5. **Later**: several machines in the studio (each machine's phone posts for its own people: the
   model already allows it), the tvOS app as a display device.

## Deploy

Phase 1 needs no nginx, Cloudflare or VPS change: the long poll is an ordinary `/api/` request,
answered within 25 s, inside the template's `proxy_read_timeout 300s` and Cloudflare's 100 s.
Check only that any reverse proxy in front of the web container (the VPS's own nginx or Caddy, not
in this repo) does not cut `/api/` requests under 30 s. The api writes one new file,
`DATA_DIR/together.json` (0600, small: kilobytes).

## Tests

- `api/test/server-together-studio.test.js` (the old partner session's tests, ported): join with a
  studio or home choice, the choice kept through Let in, the write into a studio joiner's history
  (host only, the right account, once by id, merged with a stale phone, never someone from home,
  waiting or gone, never after the end or expiry), the trainer's real payloads, the 5 and 4 limits,
  a restart that keeps the studio joiners, self-consent for names, wrong codes backing off.
- `api/test/server-together.test.js`: who hosts and joins, nobody else reads, first names and opaque
  keys only, the code never audited; who may post for whom; the turn (order, host moves it, a result
  moves it on, leave); the long poll wakes on a change and times out quietly; results kept once and
  scored; the end, and a restart that keeps the session; the scoring by itself.
- `frontend/src/lib/together.test.js`: the channel, the queue, the live sender, a set as a result,
  your turn, who lifts, the class line, the TV payload in each view and the pusher; the together
  files import nothing that reaches a machine.
- `frontend/src/views/TogetherJoin.test.jsx`: preview, the where choice and its consent, join only
  on the tap, waiting on the long poll for Let in or Not now, the old `#/partner/` link.
- `frontend/src/views/VitruvianTrainer.together.test.jsx`: the host's session and the TV; a studio
  set's live count and result; joining with a code in Group, leaving; Your turn as words only; a
  result through a 502 sent again with the same id; the safety rule, idle and mid-set. One code:
  a studio joiner let in becomes a picked chip, the rotation has them, their set goes to `/workouts`
  with their id; a snapshot dropping them mid-rotation changes nothing; a kept `ps_` item is not sent.
- A studio joiner's heart rate: `api/test/server-together-studio.test.js` (only theirs, only the
  host sees it, memory only, stale after 20 s, gone on leave, end and restart, `hr` kept on the
  saved set), `components/TogetherHeart.test.jsx` (off by default, the carrier started and
  discarded, a workout of their own untouched, waiting for Let in), `lib/together.test.js`,
  `lib/phone-workout.test.js` (the watch's live reading) and `VitruvianTrainer.together.test.jsx`
  (Sam's bpm, never the host phone's, on his live count, result and history; hostile readings).
- The Swift (TV tiles, board, turn view) type-checks against the iOS simulator SDK; it has not been
  run on a device or a TV yet.
