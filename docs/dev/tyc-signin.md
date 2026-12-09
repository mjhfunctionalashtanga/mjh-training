# Sign in with The Yoga Club (MJH Training fork)

MJH Training clients sign in with their theyoga.club WordPress account. A Training Pass holder
becomes a member of the gym "The Yoga Club" and, after one consent screen, is connected to the
trainer (Michael). Their messages go to the studio's existing conversation thread on theyoga.club.

Everything here is behind `TYC_SIGNIN`, off by default. Off, every `/api/tyc/*` route answers 404,
`/api/config` has no `tyc` key, the login screen has no extra button, and INVITE_ONLY behaves as
upstream (`api/test/server-tyc.test.js`, "off").

The practice calendar (finished workouts sent to theyoga.club, behind `TYC_PRACTICE`) builds on
this link: [tyc-practice.md](tyc-practice.md).

## The flow

1. Login screen: "Sign in with The Yoga Club" goes to `GET /api/tyc/start`.
2. `start` makes a short-lived state (10 min, server side, single use) bound to a flow cookie
   (SHA-256 binding, like `api/oidc/`) and redirects to WordPress core
   `{TYC_SITE}/wp-admin/authorize-application.php?app_name=MJH Training&app_id=…&success_url=…&reject_url=…`.
   The state rides in `success_url` / `reject_url` (`{ORIGIN}/api/tyc/callback?state=…`).
3. The member approves on theyoga.club. WordPress 302s to the callback with `site_url`,
   `user_login` and `password` (an Application Password), or `success=false` on decline.
4. `GET /api/tyc/callback`:
   - checks the state and the flow cookie, and that `site_url` is TYC_SITE;
   - `GET {site}/wp-json/yogaclub/v1/app/session` (Basic auth) for the WP user id, name, e-mail;
   - `GET {site}/wp-json/tyc/v1/me/training-pass` for the pass;
   - decides the account (see "Accounts"), seals the app password, signs the member in (session
     cookie) and lands on the consent screen (`#/settings/tyc`) when a connection is on offer,
     in the app (`#/`) otherwise.
   - No pass and no linked profile: a polite refusal (`?tyc-error=no-pass`), no account made.
5. First time: the consent screen (Settings, The Yoga Club) shows the trainer, the gym, what is
   shared (prefilled with the gym's defaults; per-category control as in Trainer & gym) and the
   consent text. Connect calls `POST /api/tyc/connect`; Not now calls `POST /api/tyc/decline`.
6. Connect creates the trainer connection through `org-store.connect` (`source: 'tyc'`) and the
   trainer's confirm is accepted automatically, on this path only. The share log records
   `grant.create`, `gym.lead` and `grant.accept` with "auto-accepted: Training Pass"; the audit
   log records `tyc.connect`.

Gym membership is set at sign-in with `org.syncClaimRoles(uid, { memberOf: [TYC_GYM_ID] }, 'tyc')`.
org.json is never edited by hand.

### Native app (planned, `mjhtraining://auth`)

The WordPress password never crosses the custom scheme. The app opens
`/api/tyc/start?mode=app&return=mjhtraining://auth&challenge=<S256>&astate=<random>`; the https
callback stays the WordPress success URL; the server keeps the password and sends the app a
one-time handoff code (`mjhtraining://auth?code=…&astate=…`), which the app redeems with its
verifier at `POST /api/tyc/app/redeem` for a bearer session. Only `mjhtraining://auth` is an
allowed return. The server side is built and tested; the app side (scheme registration in the
iOS and Android shells and the JS helper) is not.

## Accounts

- Linked by WP user id (`user.tyc.wpId` with the site). A linked member signs in to their own
  profile whatever their pass says; only the trainer connection pauses.
- First sign-in, no link yet: a new profile, unless `TYC_EMAIL_LINKING=on` and an existing profile
  has the same e-mail **and** that e-mail was verified by a provider (OIDC-style; an e-mail typed
  into a profile does not count). Any other e-mail match is refused (`link-needed`) rather than
  taken over.
- No pass is answered before any e-mail match, so the refusal does not tell who has an account.
- Works under `INVITE_ONLY=1`: a Training Pass is the invite. Passkey sign-up stays invite-only.
- Never makes anyone admin (`claimFirstAdmin` is not called on this path).

## The pass

Checked at each sign-in and by a sweep (every `TYC_SWEEP_MS`, default 1 h) when the last check is
older than `TYC_RECHECK_HOURS` (default 24):

- 200: `pass = training_pass === true`.
- 401 (`rest_not_logged_in`, the app password was revoked): pass unknown, "sign in again" shown.
- network error or 5xx: nothing changes.

The pause is derived, never stored: a `source: 'tyc'` grant counts as held while
`user.tyc.pass !== true` (`api/permissions.js` `held`, `api/trainers/routes.js` `pausedWhy`
"pass-ended"). The trainer sees nothing while it is held. Nothing is deleted; when the pass comes
back, the connection is live again.

## Messages

`GET` / `POST /api/tyc/conversation` proxy `{site}/wp-json/yogaclub/v1/app/conversation` with the
member's own app password. One thread per member, at most 2000 characters, 20 per hour (counted
here too). Direction `in` is the member, `out` a staff reply. A 401 from WordPress becomes 409
`tyc-reconnect` (never our own 401, which would sign the member out); WordPress down is 502
`tyc-down`. The Messages screen (Settings, The Yoga Club, Messages) is shown only when
`TYC_MESSAGES=on` and the member is linked; it reloads on open and every 30 s.

## The app password

- Sealed with `api/integrations/crypto.js` (AES-256-GCM, key from `DATA_DIR/secret`, bound to the
  profile and field) in `DATA_DIR/tyc/<uid>.json`, mode 0600.
- Never logged, never in the audit log, never returned to the client. The callback URL carries it,
  so nginx does not log that location (`web/nginx.conf.template`), and callback errors log only a
  code. The test suite searches every file under DATA_DIR and the server's output for it.
- "Disconnect theyoga.club" (Settings) asks WordPress to revoke it, deletes it here, and tells the
  member they can also revoke it on theyoga.club: Users, Profile, Application Passwords. Deleting
  the account removes it too.

## Config

| Variable | |
|---|---|
| `TYC_SIGNIN` | `on` to turn it on. Off by default. |
| `TYC_SITE` | `https://theyoga.club` (https only; http only for localhost in tests). |
| `TYC_APP_ID` | a fixed UUID for the app (`uuidgen`, once). |
| `TYC_GYM_ID` | the gym's id (Admin, Gyms). |
| `TYC_TRAINER_UID` | the trainer's profile id. |
| `TYC_MESSAGES` | `on` for the Messages screen. |
| `TYC_EMAIL_LINKING` | `on` to link first sign-ins by a verified e-mail. |
| `TYC_RECHECK_HOURS` | pass check age, default 24. |
| `TYC_SWEEP_MS` | how often the sweep runs, default 3600000 (a testing knob). |

Needs `TRAINERS=on`. If anything is missing or wrong, the server starts with it off and logs why.

## What depends on WordPress work not done yet

- `GET /wp-json/tyc/v1/me/training-pass` does not exist yet. Contract used:
  `200 {"user_id","email","name","training_pass": true|false}`, or 401 `rest_not_logged_in`.
- The conversation response shape is not specified. `api/tyc/wp.js` `threadRows` accepts an array
  or `{messages|rows|items: [...]}` / `{thread: {messages}}`, with `direction`, `body|message|text|content` and `created_at|created|at|date|time`.
  Confirm against the real route and tighten the mock (`api/test/mock-tyc.mjs`).
- Whether `/app/session` reports the e-mail as verified. Until it does, email linking only works
  with a provider-verified address on our side.

## Go-live checklist

1. Build `tyc/v1/me/training-pass` on theyoga.club; test it with an app password.
2. Confirm the conversation GET/POST shape and the 20/hour limit response; adjust `threadRows`.
3. Generate `TYC_APP_ID` (`uuidgen`) and keep it fixed.
4. Admin, Gyms: create "The Yoga Club" and make Michael its trainer; note the gym id and his uid.
5. Set `TRAINERS=on` and the `TYC_*` variables; restart; check the log says it is on.
6. Check every proxy in front (Traefik, Cloudflare) does not log query strings for
   `/api/tyc/callback`. Browser history can still hold the callback URL on the member's device.
7. Each sign-in makes a new Application Password on WordPress (WordPress does not reuse them).
   Disconnect revokes ours; consider a WP-side cleanup of old "MJH Training" passwords.
8. Try it with a test account: no pass, pass, pass removed (wait for the sweep or sign in again),
   decline, disconnect, a message each way.
9. Native apps: register `mjhtraining://auth` in the iOS and Android shells and build the app
   flow before shipping it there.
