# The coach's TV: server side (MJH Training fork)

A native Apple TV app (`tvos/`, built separately) lets the coach run a member's cable exercises on
the big screen and log the finished workout into that member's history. The TV signs in as the
**coach** (a trainer on this server, `TRAINERS=on`), never as the member. Everything below is what
the server offers it; the member decides, per trainer, what it may see and whether it may log.

## Auth: a paired bearer token

The same pairing the phone apps and the MCP server use (`mcp/scripts/pair.mjs` does it in 40 lines):

1. The coach, signed in in a browser: Settings → Account → "Pair the mobile app" shows a code
   (`POST /api/pair/create`, which asks for the password or a passkey). One use, five minutes.
2. The TV: `POST /api/pair/redeem` with `{"code":"ABCD-1234"}` (no session needed) answers
   `{"token":"…","user":{"id":"…","name":"…",…}}`. A wrong or old code: `400 {"code":"pair-invalid"}`.
3. Every call after that: `Authorization: Bearer <token>`. No cookie, no Origin header needed (a
   bearer is exempt from the browser origin check). Send `Content-Type: application/json` on POSTs.
4. The token lasts `SESSION_DAYS` (90 by default). `GET /api/me` answers `{"user":…}` and, once the
   token is past half its life, also `"token"`: store the new one. Call it when the app starts.
5. `401 {"error":"not signed in"}` anywhere: the token ended ("Sign out everywhere", a new password,
   an admin reset, the account disabled). Pair again.

`GET /api/config` says whether trainers are on (`trainers.on`) and whether this account is a trainer
(`trainers.roles.trainer`). With trainers off every route below answers `404 {"code":"trainers-off"}`.

## The consent: "My coach may log my workouts"

A trainer grant has one level per category (`off`, `view` = See, `suggest`, `apply` = Change
directly; `api/trainers/scopes.js`). Logging uses its own category, **`workoutlog`**, a switch:

- `off` or `apply`, nothing in between (a `view` or `suggest` sent for it is stored as `off`).
- **Off by default** (`TRAINER_DEFAULTS`), and never implied by anything else: `workouts` at
  Change directly lets a trainer add or correct workouts through `/api/trainer/ops`, but does not
  turn this on, and this does not open `/api/trainer/ops`.
- Never for a gym lead (the lead row is capped at See, which a switch rounds down to off).
- The member turns it on in Settings → Account → Trainer & gym, on the connection's row:
  "My coach may log my workouts". It counts from the next request, and so does turning it off.

Why a new category and not a level above `apply` for `workouts`: levels are one ordered list shared
by every category, each including the ones before it, and `workouts` already reaches `apply`. A
fifth level would make "may log" include "may edit or delete any logged workout", and every
category would grow a level only one of them uses. A separate switch keeps the two permissions
apart: a member can let the coach log without letting them rewrite history, or the other way round.

## GET /api/trainer/tv/members

The picker. Query: `today=YYYY-MM-DD` (optional, the TV's own date; used for `todayRoutineId`).
Budget `trainer.list` (120 an hour).

Every member connected to this coach by their own trainer grant, sorted by first name. Members of
a paused connection (the coach left the gym, the gym is off) are left out. Each look at `plans` or
`workouts` is one line a day in the member's sharing log ("Marco looked at Workouts").

```json
{
  "today": "2026-12-09",
  "members": [
    {
      "id": "u_lea",
      "firstName": "Lea",
      "unit": "kg",
      "levels": { "plans": "view", "workouts": "view", "workoutlog": "apply" },
      "canLog": true,
      "routines": [
        { "id": "r1", "name": "Cable day", "emoji": "💪",
          "ex": [ { "id": "c_cable", "sets": 3, "reps": 10, "restSec": 90,
                    "vitruvian": { "mode": "oldschool", "kg": 12 } } ] }
      ],
      "week": { "1": ["r1"] },
      "todayRoutineId": "r1",
      "workouts": [
        { "id": "w0", "d": "2026-12-08", "name": "Cable day", "start": 1765190000000, "end": 1765191800000,
          "mins": 30, "sets": 3, "volume": 720, "byCoach": true,
          "exercises": [ { "id": "c_cable", "sets": 3, "topW": 24 } ] }
      ],
      "exNames": { "c_cable": "Cable row", "barbell-bench-press": "Bench Press" }
    }
  ]
}
```

- `routines`, `week`, `todayRoutineId` only when `plans` is at See or more; `workouts` (the last 10,
  newest first, one line each, no sets) only when `workouts` is. Absent, not empty, otherwise.
- A routine slot carries only its plan, from an allow-list: `id` always, then whichever of `sets`,
  `reps`, `repsMin`, `repsMax`, `setsMax`, `sec`, `m`, `w`, `weight`, `restSec`, `sg` (superset group)
  the slot has, passed through if present (not every slot has every one, so code for each being
  absent), and a `vitruvian` object if a slot carries one (at most 4 KB; nothing in the app writes
  one yet). No slot notes, photos or media.
- `exNames`: the member's own name for a custom exercise, else the catalogue's English name, else
  `null`. Ids are the app's exercise ids.
- `unit` is the member's profile unit, `kg` or `lb`. **Every weight, read or logged, is in it.**
- Never in the answer: last names, e-mail, body weight, measurements, photos, notes, the daily log,
  heart rate. A gym lead gets an empty list.

## POST /api/trainer/member/workouts

Logs one finished workout into the member's history. Budget `trainer.ops` (300 an hour).

```json
{
  "memberId": "u_lea",
  "workout": {
    "id": "tv_5f0c2a9e-3d1b-4c8e-9a51-0b7e2c4d9f10",
    "d": "2026-12-09",
    "start": 1765280000000,
    "end": 1765281800000,
    "name": "Cable day",
    "routineIds": ["r1"],
    "note": "Good session",
    "vitruvian": { "firmware": "1.2.3" },
    "entries": [
      {
        "id": "c_cable",
        "vitruvian": { "mode": "oldschool", "kgPerCable": 12 },
        "sets": [
          { "w": 24, "r": 10, "done": true, "src": "vitruvian", "vitruvian": { "peakKg": 13.1 } },
          { "w": 24, "r": 8, "src": "vitruvian" }
        ]
      }
    ]
  }
}
```

The workout, in the shape the app itself stores (`frontend/src/lib/finish-workout.js`):

| Field | Rules |
|---|---|
| `id` | **Required, yours.** 1 to 80 of `A-Z a-z 0-9 _ . : -`; make it unique, e.g. `tv_` + a UUID made when the set starts. It is the idempotency key. |
| `d` | Required, the day it counts for, `YYYY-MM-DD` (the member's local day). |
| `start`, `end` | Milliseconds since 1970. `start` defaults to noon of `d`, `end` to `start`. |
| `name` | Up to 80 characters, default "Workout". |
| `routineIds` | Up to 4 routine ids it was run from (or `routineId`). |
| `note` | Up to 1000 characters. Optional. |
| `entries` | 1 to 40 exercises: `id` (the exercise id), `sets` (1 to 50), optional `note` (500). |
| set | `w` weight 0 to 2000 in the member's unit; `r` reps 0 to 1000 and/or `sec` seconds; `done` (default `true`); `phase` (`"warmup"` for a warm-up); `rir` 0 to 10 **or** `rpe` 1 to 10; `failure: true`; `src` a short word such as `"vitruvian"`. Anything else on a set is dropped. |
| `vitruvian` | Optional, on the workout, an entry or a set: any JSON object, stored exactly as sent. At most 4096 bytes and 4 levels deep each. |

**Open decision: per cable or total.** Nothing in the app decides yet whether `w` for a two-cable
Vitruvian movement is the load per cable or the sum of both. It changes the volume, `topW`, the
charts and how it compares with the member's own logged sets of that exercise. Pick one with
Michael before shipping and keep the other number in the set's `vitruvian` object (e.g.
`{"kgPerCable": 12}`), which is stored as sent.

The whole workout is at most 64 KiB of JSON. The server adds `_by: {kind:'trainer', id, name, at}`
(the app shows "from Marco"), `topW` per entry, `prs: []` and the sync stamps.

**Answer:** `200 {"ok":true,"id":"tv_…","duplicate":false,"rev":8,"undoId":"u_…"}`.

**A retry** (same `id`, e.g. after a timeout): `200 {"ok":true,"id":"tv_…","duplicate":true,"rev":8}`,
nothing written. Retry freely with the same id; never make a new id for the same workout.

What happens on the server: the workout is appended to the member's document in day order through
the same steps as `PUT /api/data` (`writeStateAs`: stamped later than everything in it, `_rev` + 1, a
new write id). The member's phone sees the new revision on its next check (every half minute) and
merges it field by field like a write from a second device; a phone that was offline and pushes an
older copy gets a 409 with this workout in it and merges. The member gets a push ("Marco updated
your training"), a line in their sharing log, and can undo it for 30 days from Trainer & gym. The
operator's audit log gets `trainer.log-workout` with the member id and the workout id, nothing of
its content.

Not done on the server: PR badges (`prs` stays empty) and the member's confirmed weights
(`exWeights`) are not moved, because those rules live in the app. The history and charts still read
the sets; a PR badge on that session does not appear.

## Errors

Every error is JSON `{"error":"words for a log","code":"…"}`. Show your own words by `code`.

| Status | `code` | When | What the TV does |
|---|---|---|---|
| 400 | `bad-op` | The workout does not fit the rules above (the `error` says which field). | A bug: log it, do not retry. |
| 401 | (none) | The token ended. | Pair again. |
| 403 | `level` | Connected, but the member's "My coach may log my workouts" is off (or the caller is their gym lead). | Say so; keep the workout on the TV to retry after they switch it on. |
| 403 | `self` | `memberId` is the coach's own account. | Log your own in the app. |
| 403 | `not-shared` | The connection ended (the member disconnected or changed it to share nothing). | Drop the member from the picker. |
| 404 | `not-found` | No such member, or never connected to this coach (a stranger cannot tell which). | Refresh the picker. |
| 404 | `trainers-off` | Trainers are off on the server. | |
| 409 | `deleted` | This `id` was logged before and the member removed or undid it since. | Do not resend; it stays removed. |
| 409 | `not-synced` | The member has never synced their profile with the server. | Ask them to open the app once. |
| 413 | `too-big` | Over 64 KiB, or a `vitruvian` object over 4096 bytes or 4 levels deep. | A bug: trim it. |
| 429 | `rate-limited` | Over the budget. `retryAfter` (seconds) and a `Retry-After` header. | Wait and retry with the same id. |
| 503 | `state-unreadable` | The member's file cannot be read right now. | Retry later with the same id. |

`GET /api/trainer/tv/members` can answer 401, 404 `trainers-off` and 429 the same way.

## Where it lives

`api/trainers/tv.js` (the picker's allow-list), `api/trainers/ops.js` (`cleanLog`, the internal
`workout.log` op), `api/trainers/dashboard-routes.js` (both routes), `api/trainers/scopes.js` and
its hand copy `frontend/src/lib/sharing-scopes.js` (`workoutlog`), `api/permissions.js`. Tests:
`api/test/server-coach-tv.test.js`, `api/test/permissions.test.js`,
`frontend/src/lib/sharing-scopes.test.js`.

## The web trainer uses these too

The Vitruvian trainer's coach mode (admins, `docs/dev/vitruvian.md` "Coach mode") is a second
client of both routes: the picker for "Load my members", and one workout per finished set into a
member's history. It sends `w` as the TOTAL of both cables (kg per cable × 2, converted to the
member's unit), the same as the trainer's own logged sets, and keeps `kgPerCable` and the mode in
the set's `vitruvian` object. On 403 `level` or `self` it files the set in the coach's own history
and says so; on no answer, 401, 429 and 503 it retries with the same id; anything else is shown as
not saved. People let in to the studio with the live session's code (friends who joined on their
own phone) use the session's route, `POST /api/together/sessions/{id}/workouts`, with the same append.
