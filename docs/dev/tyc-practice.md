# The practice calendar at The Yoga Club (MJH Training fork)

When a client linked to theyoga.club finishes a workout, MJH Training posts it to theyoga.club.
theyoga.club keeps it as its own calendar item (it never overwrites the daily log) and forwards it
to the practice calendar on ashtanga.tech. Edits update the same item. Deleting the workout
removes the item.

Everything here is behind `TYC_PRACTICE`, off by default. It also needs Sign in with The Yoga Club
(`TYC_SIGNIN`, [tyc-signin.md](tyc-signin.md)). With it off, nothing changes: `/api/tyc/status`
has no `practice` key, `/api/config` is unchanged, nothing is written under `DATA_DIR/tyc/practice/`,
and no request leaves the server (`api/test/server-tyc-practice.test.js`, "switch off").

## The flow

1. **The member opts in.** Settings, The Yoga Club, "Show my training on my practice calendar at
   The Yoga Club". The switch only appears when the server offers the feature
   (`status.practice: true`), and it is off by default. It is saved as `tycPractice: true` in the
   profile, stamped in `edited.tycPractice` and synced like any other setting, so it follows the
   member to every device. While it is off, nothing of theirs is queued or sent.
2. **A workout is stored.** Detection happens where the integrations webhook does it: after every
   stored write of the profile (`commitState` for PUT /api/data and a scoped token's write, and
   `writeStateAs` for a trainer's write). The sender compares the documents before and after the
   write (`api/tyc/practice.js` `onStateWrite`), so a workout counts whichever device logged it.
   - **New workout:** queued when it is recent (7 days, the integrations' rule) and finished no
     earlier than a minute before the switch went on. Turning the switch on never backfills
     history.
   - **Edited workout:** queued again when the workout itself changed and what it would send changed
     with it. The sender keeps a hash of what theyoga.club last accepted for each workout. Renaming
     a routine, or a trainer changing the plan, does not resend the history that used it.
   - **Deleted workout:** a DELETE is queued, but only for a workout that was sent.
   - **Same document pushed twice** (two devices, a retried sync): nothing is queued.
3. **The outbox** is `DATA_DIR/tyc/practice/outbox.json` (0600, written temp-then-rename). It holds
   one job per workout, `{ uid, workout id, attempts, nextAt }` (plus `sig`, the `bad_signature`
   answers so far, and `failed` once it stopped for one), plus the per-member hashes. A job
   carries no body. At each attempt the sender reads the profile as it is now, builds the entry,
   signs it with a fresh `ts`, and sends it. A retry hours later therefore carries the latest edit
   and a valid timestamp, and no signature or secret is ever written to disk. If the workout is
   edited or deleted while its request is on the way, the job goes again straight after, from the
   profile as it is then.
4. **Answers:**

   | Answer | What happens |
   |---|---|
   | `200 {ok:true, entry_id}` | POST done. The hash is kept. A 2xx without `ok: true` (a proxy's page) is retried. |
   | `200 {ok:true, deleted:true\|false}` | DELETE done (`deleted:false`: it was not there). Any 2xx that does not say `ok: false` counts. |
   | `200 {ok:true, ignored:true}` | The student's own off switch on TYC. Done, never retried. |
   | `404 {found:false}` | No such student on TYC. Final: dropped; the log gets the code `not-found` and nothing else. |
   | `401 {code:"stale"}` | Our `ts` was outside ±300 s. Signed again with a fresh `ts` and sent once more at once. Stale a second time: an ordinary backoff retry (`status-401-stale`). |
   | `401 {code:"bad_signature"}`, or any other 401 | A wrong secret. See "A wrong secret" below. |
   | `5xx`, `429`, `408`, network error | Retried with backoff: 30 s doubling up to 6 h, with a quarter jitter (`integrations/outbox.js` `backoffDelay`). A longer `Retry-After` wins, capped at 6 h. After 12 tries, about 14 hours after the first, the job is dropped and the log says `gave up after 12 tries (status-503)`. Nothing brings it back. |
   | any other 4xx | Dropped, with the code logged. |

   **A wrong secret.** On the first `bad_signature` every other job waits, so a wrong secret
   does not fill the logs, while that one job tries again 3 times, after 10, 30 and 80 minutes
   (about two hours; not on the 14-hour backoff). If one of those goes through, or the job ends
   another way (the workout deleted, the member opted out), everything carries on. If all three are
   refused, the job is marked failed (kept in the outbox, not sent), and the operator is told:
   - the activity log gets `tyc.practice.paused` with the code `bad_signature`, and nothing else
     (no member, no e-mail, never the secret);
   - the admin dashboard shows a red line, "The Yoga Club refuses the practice calendar", with a
     Dismiss button (`tyc_practice` on GET /api/admin/users, present only while paused).

   From then on nothing is sent for anyone until the server restarts (with the fixed secret) or an
   admin dismisses the line (POST /api/admin/tyc-practice/resume, logged as
   `admin.tyc-practice.resume`). Either one sends the failed workouts again. An edit of a failed
   workout also arms it again; it goes once the pause is lifted. The pause is kept in memory only.
5. **Stopping:** the member's switch off, "Disconnect theyoga.club" (which drops the kept app
   password), the profile being disabled, or the account being deleted. Each of these drops the
   waiting jobs at the next attempt; account deletion also clears the member's hashes at once.

## The request (contract from the Yoga Club App session, 12-09)

```
POST {TYC_SITE}/wp-json/yogaclub/v1/practice/external
X-YC-Source: mjh-training
X-YC-Signature: hex HMAC-SHA256(secret,
  "POST|/yogaclub/v1/practice/external|<lowercased email>|<ts>|<sha256 hex of the raw body>")
Content-Type: application/json

{ "email": "ana@example.com", "ts": 1765303200, "source": "mjh-training",
  "external_id": "mjh:<workout id>", "local_date": "2026-12-09",
  "title": "Marichyasana D · FRC prep (short)", "duration_min": 40,
  "note": "Marichyasana D, Hip External Rotation",
  "markers": ["body"],
  "focus": { "joints": ["Hip External Rotation"], "poses": ["Marichyasana D"], "muscles": ["upper legs"] },
  "link": "https://ashtanga.tech/functional-ashtanga/?pose=marichyasana-d" }

DELETE {TYC_SITE}/wp-json/yogaclub/v1/practice/external
X-YC-Source: mjh-training
X-YC-Signature: hex HMAC-SHA256(secret,
  "DELETE|/yogaclub/v1/practice/external|<lowercased email>|<ts>|<sha256 hex of the raw body>")
Content-Type: application/json

{ "email": "ana@example.com", "ts": 1765303200, "external_id": "mjh:<workout id>", "source": "mjh-training" }
```

- Neither request has a query string: no e-mail in a URL anywhere, so none in an access log.
- The signed path has no `/wp-json` (it is the REST route). The email is lowercased in both the
  body and the signed string. `ts` is in Unix **seconds**, and every attempt is signed afresh.
- The email is the member's linked theyoga.club e-mail (`user.tyc.email`, from WordPress at
  sign-in). It is never typed in, so it cannot point at someone else.
- The mock (`api/test/mock-tyc.mjs`) verifies all of this exactly, including ts within ±300 s,
  answers 401 `stale` and `bad_signature` as TYC does, and refuses any query string (400 `query`).

### The fields (`api/tyc/practice-shape.js`, pure)

- **local_date:** the day the app filed the workout under (`w.d`, the device's local date).
  When that is missing, the workout's end (or start) in the zone the app reports
  (`reminder.tz`), else UTC. `reminder.tz` is only refreshed while the reminder is on, so `w.d`
  comes first.
- **title:** the first routine's name, else the workout's name, else "Workout" (≤120 characters).
- **duration_min:** end minus start, rounded, or null.
- **note:** the poses and joint movements, else the names of the exercises done, comma separated,
  ≤300 characters. The workout's own private note is never sent.
- **markers:** `body` by default. A routine or exercise named for breath work (pranayama, breath,
  ujjayi, kumbhaka, nadi, kapalabhati, bhastrika, bhramari, ...) adds `breathing`; one named for
  meditation (meditation, dhyana, mindfulness, japa, trataka, yoga nidra, ...) adds `meditation`.
  `body` stays unless every exercise done is breath or meditation work. An Ashtanga practice gets
  all three: a name with "Led <series>" ("Led Half Primary" too; primary, intermediate, advanced, second, third),
  "Mysore", "Ashtanga" with practice, class or series ("Ashtanga primary series"), "Primary
  series", "Intermediate series", "Counted" with a series, class or Ashtanga, or "Short form" with
  Ashtanga, primary, practice, class or series. Bare "Ashtanga", "counted" or "short" is not
  enough, and a name with "FRC" in it is a drill, never a practice: "Marichyasana D · FRC prep
  (short)" stays `body`. The cases are in `api/test/tyc-practice-shape.cases.mjs`.
- **focus.poses / focus.joints:** the exact Functional Ashtanga titles. Routines are read by their
  head before " · ": "<Pose> · FRC prep (short)" and "<Movement> · FRC focus", matched exactly,
  never inside another name, so "Sirsasana A" is not found in "Janu Sirsasana A". Exercises are
  read by their head after the FRC protocol words are dropped. Names are compared with "Joint",
  "& Foot" and "&" dropped and "Spinal" read as "Spine", so "Ankle & Foot Joint Dorsiflexion
  PAILs & RAILs" becomes "Ankle Dorsiflexion" and "Hip Joint External Rotation" becomes "Hip
  External Rotation". The CARs warm-ups ("Hip CARs") name a joint, not a movement, and add
  nothing.
- **focus.muscles:** the openGym body parts (`bp`) of the exercises with a set done.
- Each list has at most 20 items, each at most 60 characters.
- **link:** when the routines name exactly one pose, `https://ashtanga.tech/functional-ashtanga/?pose=<tag slug>`.
  Otherwise, when there is no pose and exactly one movement, `...?movements=<tag slug>`.
  Otherwise there is no link.

### The vocabulary

`api/tyc/fa-vocab.json` is generated from the export of the `functional-ashtanga` posts
(686 posts, titles "<Joint Movement> in <Pose>"): 36 joint movements and 78 poses, each with the
post_tag slug the FA archive filters by.

```
node api/scripts/build-fa-vocab.mjs ~/mjh-training/workouts/source/fa-posts.json          # write
node api/scripts/build-fa-vocab.mjs ~/mjh-training/workouts/source/fa-posts.json --check  # stale?
```

Most slugs are the title slugified. The exceptions (`Sirsasana Series` → `sirsasana-series-2`,
`Ankle & Foot Joint Eversion/Inversion` → `ankle-eversion/-inversion`, `Wrist Joint
Extension/Flexion` → `wrist-extension/-flexion`, `Toe Extension/Flexion` →
`toes-extension/-flexion`) are a named table in the generator. They were read from the live tags
on 12-09; all 114 slugs exist there.

## Config

| Variable | |
|---|---|
| `TYC_PRACTICE` | `on` to turn it on. Off by default. |
| `TYC_PRACTICE_SECRET` | The shared secret for source `mjh-training`, at least 32 characters. Set it on both sides out of band. |
| `TYC_PRACTICE_TICK_MS` | How often the outbox looks for due jobs, default 5000 (a testing knob). |
| `TYC_PRACTICE_SIG_RETRY_MS` | The three waits after a `bad_signature`, "a,b,c" in ms, default 10, 30 and 80 minutes (a testing knob). |

It also needs `TYC_SIGNIN` and everything that requires (`TYC_SITE` is the address it posts to). If
anything is missing, the server starts with this off and logs why, without ever printing the
secret.

### The secret

- It is read once at start and then removed from `process.env`, so nothing the server starts
  later inherits it. It lives only inside the sender's closure. It is not in the config object,
  `/api/config`, `/api/tyc/status`, any other answer, the audit log, the outbox file or any log
  line. The tests search the server's output, every file under DATA_DIR and every response body
  for it.
- Never paste it into a chat, an issue or a commit. Generate it on one side
  (`openssl rand -hex 32`), store it in TYC's option for source `mjh-training`, and set
  `TYC_PRACTICE_SECRET` in the server's environment (the compose `.env`, or a secret in the
  orchestrator) directly from there.

## Go-live checklist

1. Build the intake on theyoga.club (`yogaclub/v1/practice/external`, POST and DELETE) to the
   contract above. The four open questions were answered by TYC on 12-09 and are built in: the
   DELETE carries a signed JSON body and nothing is in the URL; `ts` is in seconds; a 401 says
   `stale` or `bad_signature` in its body; a DELETE answers `{ok:true, deleted:true|false}`.
2. Generate the secret and set it on both sides out of band (see "The secret"). Never put it
   through chat.
3. Set `TYC_PRACTICE=on` and `TYC_PRACTICE_SECRET`, then restart. The log should say
   `TYC practice calendar: on`. If it says `TYC practice calendar is off: ...`, fix what it names.
4. With a test member linked to theyoga.club: turn the switch on, finish a short workout, and check
   the item on the TYC calendar and on ashtanga.tech (`tyc:mjh:<id>`). Then edit it (same item,
   updated), delete it (item gone), and turn on the student's off switch on TYC (nothing shows, no
   retries in our log).
5. Check that `?movements=<slug>` links open the FA archive filtered to that movement (the pose
   links use the same `?pose=` the archive's own menu uses).
6. Watch the server log for `tyc practice: dropped, ...` lines during the first days. Each one is a
   code, never an e-mail. A secret mismatch shows as `failed (bad_signature), sending paused`
   after about two hours, with the red line on the admin dashboard and `tyc.practice.paused` in
   the activity log. Fix the secret, then restart or dismiss; nothing is lost meanwhile.
7. When the FA library changes (new poses or movements, or tags renamed), regenerate
   `api/tyc/fa-vocab.json` and check the slug table in the generator.
