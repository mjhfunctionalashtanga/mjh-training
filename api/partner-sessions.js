/* Partner sessions on one Vitruvian (MJH Training fork, docs/dev/vitruvian.md, "Partner sessions").
 *
 * A person who may use the Vitruvian (an admin, or "May use the Vitruvian") hosts a short-lived
 * session on their device; friends join it from their OWN phone, signed in as themselves, with a
 * 6-character code (or the QR of `<origin>/#/partner/<code>`). Joining is the consent: until the
 * session ends, the host's device may save that friend's sets into the friend's own history.
 *
 *   POST /api/partner/sessions                 the host starts one (ends any other of theirs)
 *   GET  /api/partner/sessions/{id}            the host: who joined (id, first name, unit)
 *   POST /api/partner/sessions/join            a friend joins by code ({ code, confirm: true });
 *                                              without confirm it only says whose session it is
 *   POST /api/partner/sessions/{id}/workouts   the host saves a joined friend's set
 *   POST /api/partner/sessions/{id}/end        the host ends it
 *
 * Sessions live in memory: at most 3 hours, ended by the host, and gone with a restart (a friend
 * then joins again). The host sees the friends' first names and units only, never their history;
 * a friend sees the host's first name only. The set goes in through the server's own sync path
 * (writeStateAs: the stamps of PUT /api/data, one revision further), so the friend's devices merge
 * it like a write from a second device, idempotent by the workout's id (trainers/ops.js
 * `workout.log`). Create, join and end are audited with ids only. */
import crypto from 'node:crypto';
import { cleanLog, applyOps, OpError } from './trainers/ops.js';
import { OrgError } from './trainers/org-store.js';

export const PARTNER = Object.freeze({ ttlMs: 3 * 3600000, maxJoined: 5, codeLength: 6 });
const ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
const ID = /^ps_[A-Za-z0-9_-]{16}$/;
export const SESSION_PATH = /^\/api\/partner\/sessions\/(ps_[A-Za-z0-9_-]{16})(\/workouts|\/end)?$/;

const firstName = name => String(name || '').trim().split(/\s+/)[0].slice(0, 40);
const cleanCode = c => (typeof c === 'string' ? c.toUpperCase().replace(/[^A-Z0-9]/g, '') : '');

export function partnerRoutes({ json, readBody, readSession, isAdmin, audit, origin, budgets, backoff, addressOf, state, userById, rand = crypto.randomBytes }) {
  const sessions = new Map();   // id -> { id, code, hostId, created, expires, ended, joined: Map<uid, at> }
  const now = () => Date.now();
  const live = s => s && !s.ended && s.expires > now();
  const sweep = () => { for (const [id, s] of sessions) if (!live(s) && s.expires + 3600000 < now()) sessions.delete(id); };
  const mayHost = u => !!u && (isAdmin(u) || u.vitruvian === true);
  const newCode = () => {
    for (;;) {
      const b = rand(PARTNER.codeLength);
      const code = Array.from(b, x => ALPHABET[x % ALPHABET.length]).join('');
      if (![...sessions.values()].some(s => live(s) && s.code === code)) return code;
    }
  };
  const tooMany = (res, wait) => json(res, 429, { error: 'slow down a little', code: 'rate-limited', retryAfter: wait }, { 'Retry-After': String(wait) });
  const fail = (res, e) => {
    if (e instanceof OpError || e instanceof OrgError) { json(res, e.status, { error: e.message, code: e.code }); return true; }
    return false;
  };

  /** The host's own session behind req.partnerId, or an answer already sent (null). */
  function hostSession(req, res) {
    const user = readSession(req);
    if (!user) { json(res, 401, { error: 'not signed in' }); return null; }
    if (!mayHost(user)) { json(res, 403, { error: 'only someone who may use the Vitruvian hosts a session', code: 'not-allowed' }); return null; }
    const s = sessions.get(req.partnerId);
    if (!s) { json(res, 404, { error: 'no such session', code: 'no-session' }); return null; }
    if (s.hostId !== user.id) { json(res, 403, { error: 'this is not your session', code: 'not-host' }); return null; }
    return { user, s };
  }

  const view = s => ({
    id: s.id, code: s.code, expires: s.expires, ended: !live(s), url: `${origin}/#/partner/${s.code}`,
    people: [...s.joined.keys()].map(uid => {
      const u = userById(uid);
      const S = u ? state.read(uid) : null;
      return u ? { id: uid, firstName: firstName(u.name), unit: S?.unit === 'lb' ? 'lb' : 'kg' } : null;
    }).filter(Boolean),
  });

  return {
    'POST /api/partner/sessions': async (req, res) => {
      const user = readSession(req);
      if (!user) return json(res, 401, { error: 'not signed in' });
      if (!mayHost(user)) return json(res, 403, { error: 'only someone who may use the Vitruvian hosts a session', code: 'not-allowed' });
      const wait = budgets.take('partner.host', user.id);
      if (wait) return tooMany(res, wait);
      sweep();
      // One live session per host: a new one ends the last.
      for (const s of sessions.values()) if (s.hostId === user.id && live(s)) { s.ended = true; audit(req, 'partner.end', { user, msg: s.id }); }
      const t = now();
      const s = { id: 'ps_' + rand(12).toString('base64url'), code: newCode(), hostId: user.id, created: t, expires: t + PARTNER.ttlMs, ended: false, joined: new Map() };
      sessions.set(s.id, s);
      audit(req, 'partner.create', { user, msg: s.id });
      json(res, 200, view(s));
    },

    'GET /api/partner/sessions/{id}': async (req, res) => {
      const h = hostSession(req, res); if (!h) return;
      json(res, 200, view(h.s));
    },

    'POST /api/partner/sessions/join': async (req, res) => {
      const user = readSession(req);
      if (!user) return json(res, 401, { error: 'not signed in' });
      const addr = addressOf(req);
      const paused = Math.max(backoff.addr.retryAfter(addr), backoff.acct.retryAfter(user.id));
      if (paused) return tooMany(res, paused);
      const wait = budgets.take('partner.join', user.id);
      if (wait) return tooMany(res, wait);
      const body = await readBody(req);
      const code = cleanCode(body.code);
      const s = code.length === PARTNER.codeLength ? [...sessions.values()].find(x => live(x) && x.code === code) : null;
      if (!s) {
        backoff.addr.fail(addr); backoff.acct.fail(user.id);
        return json(res, 404, { error: 'no session with that code, or it has ended', code: 'no-session' });
      }
      const host = userById(s.hostId);
      if (!host || !mayHost(host)) return json(res, 404, { error: 'no session with that code, or it has ended', code: 'no-session' });
      if (s.hostId === user.id) return json(res, 400, { error: 'this is your own session', code: 'self' });
      const hostName = firstName(host.name);
      const already = s.joined.has(user.id);
      if (body.confirm !== true) return json(res, 200, { ok: true, joined: already, host: hostName, expires: s.expires });
      if (!already && s.joined.size >= PARTNER.maxJoined) return json(res, 409, { error: `at most ${PARTNER.maxJoined} people join a session`, code: 'full' });
      if (!already) {
        s.joined.set(user.id, now());
        audit(req, 'partner.join', { user, msg: s.id });
      }
      json(res, 200, { ok: true, joined: true, id: s.id, host: hostName, expires: s.expires });
    },

    'POST /api/partner/sessions/{id}/workouts': async (req, res) => {
      const h = hostSession(req, res); if (!h) return;
      const { user, s } = h;
      if (!live(s)) return json(res, 403, { error: 'the session has ended', code: 'ended' });
      const wait = budgets.take('partner.log', user.id);
      if (wait) return tooMany(res, wait);
      const body = await readBody(req);
      const uid = typeof body.uid === 'string' ? body.uid : '';
      if (uid === user.id) return json(res, 403, { error: 'your own sets go into your history from your app', code: 'self' });
      if (!s.joined.has(uid)) return json(res, 403, { error: 'they have not joined this session', code: 'not-joined' });
      const friend = userById(uid);
      if (!friend || friend.disabled) return json(res, 403, { error: 'they have not joined this session', code: 'not-joined' });
      let workout;
      try { workout = cleanLog(body.workout); } catch (e) { if (fail(res, e)) return; throw e; }
      try {
        state.write(uid, (S, t) => applyOps(S, [{ op: 'workout.log', workout: { ...workout, _by: { kind: 'partner', id: user.id, name: firstName(user.name), at: t } } }], { t }));
        json(res, 200, { ok: true, id: workout.id, duplicate: false });
      } catch (e) {
        if (e instanceof OpError && e.code === 'duplicate') return json(res, 200, { ok: true, id: workout.id, duplicate: true });
        if (fail(res, e)) return;
        throw e;
      }
    },

    'POST /api/partner/sessions/{id}/end': async (req, res) => {
      const h = hostSession(req, res); if (!h) return;
      if (!h.s.ended) { h.s.ended = true; audit(req, 'partner.end', { user: h.user, msg: h.s.id }); }
      json(res, 200, { ok: true, id: h.s.id });
    },
  };
}

export const isSessionId = id => ID.test(id);
