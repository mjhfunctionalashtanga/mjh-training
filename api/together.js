/* Together sessions: one live class or partner session across the studio and people at home
 * (MJH Training fork, docs/dev/partner-session.md). Phase 1: the session, its people, whose turn it
 * is at the Vitruvian, the live count of whoever lifts, each set's result and the leaderboard. No
 * video (phase 2), and nothing here ever reaches a machine: every person's own phone runs their own
 * Vitruvian; this channel is display only.
 *
 *   POST /api/together/sessions                  the host starts one (ends any other of theirs)
 *   POST /api/together/join                      someone asks to join by code ({ code, confirm: true });
 *                                                they wait until the host lets them in. Without
 *                                                confirm it only says whose session it is
 *   GET  /api/together/sessions/{id}             the snapshot; ?since=<rev>&wait=<s> holds the
 *                                                answer up to `wait` seconds until something changes
 *   POST /api/together/sessions/{id}/people      the host: the studio people, the order, the class
 *   POST /api/together/sessions/{id}/turn        the host: whose turn it is ({ key } or { next })
 *   POST /api/together/sessions/{id}/admit       the host: "Let in" or "Not now" ({ wk, admit })
 *   POST /api/together/sessions/{id}/live        the lifter's own device: the live count (or null)
 *   POST /api/together/sessions/{id}/results     the lifter's own device: one finished set
 *   POST /api/together/sessions/{id}/workouts    the host saves a studio joiner's set into THEIR history
 *   POST /api/together/sessions/{id}/heart       a studio joiner's own phone: their heart rate now, when they
 *                                                chose "Share my heart rate" (memory only, the host's answer only)
 *   POST /api/together/sessions/{id}/leave       someone who joined leaves
 *   POST /api/together/sessions/{id}/end         the host ends it
 *
 * Joining needs the host's yes (owner, 2026-12-11): someone who asks waits ("pending") and is in
 * no list, board, order or TV until the host lets them in; a waiting person's snapshot carries only
 * the host's first name and that they wait (or were told "not now").
 *
 * One code, two ways in (owner, 2026-12-11, "one button and one code"): the joiner says where they
 * are, on their own phone, when they ask: "I'm here in the studio" or "I'm at home". The host's
 * "Let in" never changes it. At home: their own machine, their own posts (at most 4). In the
 * studio: they take turns on the host's machine (at most 5, the old partner session's limit), the
 * host's phone lists them as people to add to the rotation, and while the session is live the
 * host's phone may save their sets into THEIR OWN history (`/workouts`, the old partner session's
 * write, ported). Nobody else may, and only into that person's history.
 *
 * Names (owner, 2026-12-11): people at home see a studio person's first name only when that person
 * agreed ("Show my first name in live classes", their own account's `liveName`), or the host said so
 * for them in this session (`nameOk`); else no name, only a number ("Studio lifter 2" on screen).
 * Checked on every answer, so a switch turned off mid-class takes effect at once.
 *
 * Who may post for whom: the host for the studio people (the host's own device runs the studio
 * machine), a remote person for themselves only. Keys in every answer are opaque (s1, r1, ...),
 * never an account id; names are first names. The host's own references for the studio people
 * (`ref`, the rotation's ids) are only in the host's answer.
 *
 * Sessions are kept in DATA_DIR/together.json (written temp-then-rename on every change but the
 * live count), so a redeploy mid-class keeps the session, its people and its results; the live
 * count is memory only. At most 3 hours. Create, join, leave and end are audited with the session
 * id only; sets are not (one per set would flood the log). */
import crypto from 'node:crypto';
import { leaderboard, improvedBoard } from './together-score.js';
import { cleanLog, applyOps, OpError } from './trainers/ops.js';
import { OrgError } from './trainers/org-store.js';

export const TOGETHER = Object.freeze({
  ttlMs: 3 * 3600000, codeLength: 6, maxRemote: 4, maxStudio: 6, maxStudioJoined: 5, maxResults: 120, waitMaxSec: 25, liveStaleMs: 30000, maxPending: 8,
  // A studio joiner's shared heart rate: kept in memory this long after their phone last sent it.
  heartStaleMs: 20000,
  maxSegs: 400, maxSegSec: 3600, maxClockSec: 4 * 3600,
});
const ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
export const TOGETHER_PATH = /^\/api\/together\/sessions\/(ts_[A-Za-z0-9_-]{16})(\/people|\/turn|\/admit|\/clock|\/live|\/results|\/workouts|\/heart|\/leave|\/end)?$/;
const MODES = new Set(['oldSchool', 'pump', 'tut', 'tutBeast', 'eccentricOnly', 'echo', 'justLift']);
const PHASES = new Set(['countdown', 'calibrating', 'working']);
const STATUS = new Set(['on', 'next', 'stations', 'rest', 'done']);

const firstName = name => String(name || '').trim().split(/\s+/)[0].slice(0, 40);
const cleanCode = c => (typeof c === 'string' ? c.toUpperCase().replace(/[^A-Z0-9]/g, '') : '');
const text = (v, max = 60) => (typeof v === 'string' ? v.replace(/[\u0000-\u001f]/g, '').trim().slice(0, max) : '');
const bounded = (v, lo, hi, { int = false } = {}) => {
  const n = typeof v === 'number' ? v : NaN;
  if (!Number.isFinite(n) || n < lo || n > hi) return null;
  return int ? Math.round(n) : Math.round(n * 100) / 100;
};

// ---------------------------------------------------------------------------------------------
// The shared circuit clock (phase 1b, docs/dev/partner-session.md "The shared clock"). The host
// sends the plan's steps once and then only Start / Pause / Resume / Skip / Stop; the server stamps
// every time with its own clock. Each device works out the countdown from it (frontend
// lib/together-clock.ts clockAt, the same walk as below), so nothing is sent every second.
// A step with no length (`sec: null`, a reps station on an open circuit) counts up until Skip.
// DISPLAY ONLY: no machine reads this.
const SEG_KINDS = new Set(['prep', 'work', 'rest']);
/** The plan's steps as kept, or null when they are not a plan. */
export function cleanSegs(v) {
  if (!Array.isArray(v) || !v.length || v.length > TOGETHER.maxSegs) return null;
  const out = [];
  let total = 0;
  for (const x of v) {
    if (!x || typeof x !== 'object' || !SEG_KINDS.has(x.k)) return null;
    const sec = x.sec === null ? null : bounded(x.sec, 1, TOGETHER.maxSegSec, { int: true });
    if (sec === null && x.sec !== null) return null;
    total += sec || 0;
    out.push({ k: x.k, sec, m: bounded(x.m, 0, 40, { int: true }) ?? 0, r: bounded(x.r, 0, 99, { int: true }) ?? 0, name: text(x.name), next: text(x.next) });
  }
  return total <= TOGETHER.maxClockSec ? out : null;
}
/** Where the clock is at `t` (ms): the step and how far into it. Past the last step: done. */
export function clockPos(c, t) {
  let i = c.idx;
  let into = c.paused !== null ? c.paused : Math.max(0, t - c.anchor);
  while (i < c.segs.length) {
    const sec = c.segs[i].sec;
    if (sec === null || into < sec * 1000) return { i, into, done: false };
    into -= sec * 1000;
    i += 1;
  }
  return { i: c.segs.length, into: 0, done: true };
}

/** One finished set as kept, or null when it is not one. Load in kg (both cables), kg internally. */
export function cleanResult(r) {
  if (!r || typeof r !== 'object') return null;
  const id = typeof r.id === 'string' && /^[A-Za-z0-9_-]{4,64}$/.test(r.id) ? r.id : null;
  const reps = bounded(r.reps, 0, 1000, { int: true });
  if (!id || reps === null) return null;
  const out = { id, reps, at: bounded(r.at, 0, 8.64e15, { int: true }) ?? 0, mode: MODES.has(r.mode) ? r.mode : 'other' };
  const loadKg = bounded(r.loadKg, 0, 400); if (loadKg !== null) out.loadKg = loadKg;
  const peak = bounded(r.echoPeakKg, 0, 400); if (peak !== null && out.mode === 'echo') out.echoPeakKg = peak;
  const bpm = bounded(r.bpm, 30, 250, { int: true }); if (bpm !== null) out.bpm = bpm;
  const zone = bounded(r.zone, 1, 5, { int: true }); if (zone !== null) out.zone = zone;
  const sec = bounded(r.sec, 0, 900, { int: true }); if (sec !== null) out.sec = sec;
  // "Most improved": the exercise, and the lifter's own best set of it before the session
  // (reps × kg, both cables), worked out on their own phone. Optional.
  if (typeof r.exId === 'string' && /^[A-Za-z0-9_.:-]{1,64}$/.test(r.exId)) out.exId = r.exId;
  const best = bounded(r.best, 0, 1e6); if (best !== null && best > 0 && out.exId) out.best = best;
  return out;
}

/** The live count as kept, or null (nothing running). Display only: nothing reads it back. */
export function cleanLive(l) {
  if (!l || typeof l !== 'object' || !PHASES.has(l.phase)) return null;
  const out = { phase: l.phase, reps: bounded(l.reps, 0, 1000, { int: true }) ?? 0 };
  const of = bounded(l.of, 1, 1000, { int: true }); if (of !== null) out.of = of;
  if (l.warmup === true) out.warmup = true;
  const kg = bounded(l.kgPerCable, 0, 100); if (kg !== null) out.kgPerCable = kg;
  if (MODES.has(l.mode)) out.mode = l.mode;
  const bpm = bounded(l.bpm, 30, 250, { int: true }); if (bpm !== null) out.bpm = bpm;
  const zone = bounded(l.zone, 1, 5, { int: true }); if (zone !== null) out.zone = zone;
  return out;
}

function cleanClass(c) {
  if (!c || typeof c !== 'object') return null;
  const name = text(c.name);
  if (!name) return null;
  return {
    name,
    part: bounded(c.part, 1, 20, { int: true }) ?? 1,
    parts: bounded(c.parts, 1, 20, { int: true }) ?? 1,
    round: bounded(c.round, 0, 50, { int: true }) ?? 0,
    rounds: bounded(c.rounds, 1, 50, { int: true }) ?? 1,
    stations: (Array.isArray(c.stations) ? c.stations : []).slice(0, 12).map(s => text(s)).filter(Boolean),
  };
}

export function togetherRoutes({
  json, readBody, readSession, isAdmin, audit, origin, budgets, backoff, addressOf, userById,
  /** Whether this account agreed to show its first name to people at home (its own switch). */
  nameConsent = uid => userById(uid)?.liveName === true,
  store = { load: () => null, save: () => {} }, rand = crypto.randomBytes, now = () => Date.now(),
  /** A person's state (`read`, for their unit) and the server's own sync write (`write`, writeStateAs). */
  state = null,
}) {
  const sessions = new Map();
  const waiters = new Map(); // id -> Set<fn>
  const live = s => s && !s.ended && s.expires > now();
  // Any signed-in account hosts (owner, 2026-12-12: no more "May use the Vitruvian" switch). What a
  // host may do for others stays bounded per session: the host's approval of each person who asks,
  // and writes only for people let in to the host's own live session (the workouts route below).
  // A disabled account signs in nowhere (server.js sessionUser); a disabled host's code stops working.
  const mayHost = u => !!u && !u.disabled;

  // Kept across a restart: everything but the live counts and the waiting requests.
  const toDisk = s => ({
    id: s.id, code: s.code, hostId: s.hostId, created: s.created, expires: s.expires, ended: s.ended, rev: s.rev, seq: s.seq,
    remote: [...s.remote.entries()], people: s.people, order: s.order, turn: s.turn, turnAt: s.turnAt, cls: s.cls,
    results: [...s.results.entries()], pending: [...s.pending.entries()], declined: [...s.declined], studioSeq: s.studioSeq,
    joinedStudio: [...s.joinedStudio.entries()],
    clock: s.clock || null,
  });
  // The revision jumps on a restart: live counts moved it on without a save, and a device that saw
  // a higher one must still see the next answer as new.
  const fromDisk = d => ({
    ...d, rev: (Number(d.rev) || 0) + 10000, remote: new Map(d.remote || []), results: new Map(d.results || []), live: new Map(),
    // Files from before host approval have neither: nobody waits.
    pending: new Map(Array.isArray(d.pending) ? d.pending : []), declined: new Set(Array.isArray(d.declined) ? d.declined : []),
    // Files from before "one code": nobody joined in the studio.
    joinedStudio: new Map(Array.isArray(d.joinedStudio) ? d.joinedStudio : []),
    studioSeq: Number(d.studioSeq) || (d.people || []).filter(p => p?.where === 'studio').length,
    // The clock keeps its server times: a restart mid-circuit picks up where the clock is.
    clock: d.clock && Array.isArray(d.clock.segs) ? d.clock : null,
    // Shared heart rates are memory only: a restart starts with none, the phones send again.
    heart: new Map(),
  });
  try {
    const kept = store.load();
    for (const d of Array.isArray(kept) ? kept : []) if (d && typeof d.id === 'string' && d.expires > now() && !d.ended) sessions.set(d.id, fromDisk(d));
  } catch { /* a bad file starts empty */ }
  const save = () => {
    try { store.save([...sessions.values()].filter(live).map(toDisk)); } catch (e) { console.warn('together: could not save', e?.message); }
  };
  const sweep = () => {
    let gone = false;
    for (const [id, s] of sessions) if (!live(s) && s.expires + 3600000 < now()) { sessions.delete(id); gone = true; }
    if (gone) save();
  };
  /** Something changed: a new revision, and every waiting request answers. */
  const bump = (s, { persist = true } = {}) => {
    s.rev += 1;
    if (persist) save();
    const w = waiters.get(s.id);
    if (w) { waiters.delete(s.id); for (const fn of w) { try { fn(); } catch { /* gone */ } } }
  };
  const newCode = () => {
    for (;;) {
      const code = Array.from(rand(TOGETHER.codeLength), x => ALPHABET[x % ALPHABET.length]).join('');
      if (![...sessions.values()].some(s => live(s) && s.code === code)) return code;
    }
  };
  const tooMany = (res, wait) => json(res, 429, { error: 'slow down a little', code: 'rate-limited', retryAfter: wait }, { 'Retry-After': String(wait) });
  const gone = res => json(res, 404, { error: 'no such session', code: 'no-session' });

  /** The person this user is in the session: 'host', a remote key, 'studio' (joined in the studio), 'pending', 'declined', or null. */
  const whoIn = (s, user) => (s.hostId === user.id ? 'host' : s.remote.has(user.id) ? s.remote.get(user.id).key
    : s.joinedStudio.has(user.id) ? 'studio'
    : s.pending.has(user.id) ? 'pending' : s.declined.has(user.id) ? 'declined' : null);
  const unitOf = uid => { try { return state?.read(uid)?.unit === 'lb' ? 'lb' : 'kg'; } catch { return 'kg'; } };
  const waiting = who => who === 'pending' || who === 'declined';

  /** The session behind req.togetherId, for its host or a joined person; null when answered. */
  function member(req, res, { hostOnly = false, waitingToo = false } = {}) {
    const user = readSession(req);
    if (!user) { json(res, 401, { error: 'not signed in' }); return null; }
    const s = sessions.get(req.togetherId);
    const who = s ? whoIn(s, user) : null;
    // Not yours: the same answer as no session at all.
    if (!s || !who) { gone(res); return null; }
    if (hostOnly && who !== 'host') { json(res, 403, { error: 'only the host does this', code: 'not-host' }); return null; }
    if (waiting(who) && !waitingToo) { json(res, 403, { error: 'the host has not let you in', code: 'waiting' }); return null; }
    return { user, s, who };
  }

  /** A studio joiner's shared heart rate while it is fresh, else null. */
  const heartOf = (s, uid) => { const h = s.heart?.get(uid); return h && now() - h.t <= TOGETHER.heartStaleMs ? h : null; };
  const liveView = s => {
    const out = {};
    for (const [k, l] of s.live) if (now() - l.t <= TOGETHER.liveStaleMs) out[k] = l.v;
    return out;
  };
  /** Whether people at home may see this studio person's first name: the host, their own yes, or the host's. */
  const nameShown = (s, p) => p.where !== 'studio' || p.ref === s.hostId || p.nameOk === true || (!!p.ref && nameConsent(p.ref));
  const view = (s, who, viewer = null) => {
    const host = userById(s.hostId);
    const isHost = who === 'host';
    // A person waiting for the host (or told "not now") sees only whose session it is.
    if (waiting(who)) {
      return {
        id: s.id, rev: s.rev, ended: !live(s), expires: s.expires, host: firstName(host?.name), role: who === 'pending' ? 'waiting' : 'declined', you: null,
        ...(viewer && s.pending.get(viewer)?.where ? { where: s.pending.get(viewer).where } : {}),
        people: [], order: [], turn: null, turnAt: 0, cls: null, live: {}, board: [], improved: [],
      };
    }
    // Someone in the studio on the host's machine: their own studio row, once the host's rotation has them.
    const studioYou = who === 'studio' ? s.people.find(p => p.where === 'studio' && p.ref === viewer && !p.gone)?.key ?? null : null;
    // The names this viewer may see: all for the host, consented ones for people at home.
    const people = s.people.map(p => {
      // A studio joiner always sees their own name on their own phone.
      const shown = isHost || nameShown(s, p) || (who === 'studio' && !!viewer && p.ref === viewer);
      return {
        key: p.key, name: shown ? p.name : '', where: p.where, ...(p.where === 'studio' && p.num ? { num: p.num } : {}),
        ...(p.status ? { status: p.status } : {}), ...(p.station ? { station: p.station } : {}), ...(Number.isInteger(p.stationIndex) ? { stationIndex: p.stationIndex } : {}),
        ...(p.gone ? { gone: true } : {}), ...(isHost && p.ref ? { ref: p.ref } : {}), ...(isHost && p.where === 'studio' ? { nameShown: nameShown(s, p) } : {}),
      };
    });
    return {
      id: s.id, rev: s.rev, ended: !live(s), expires: s.expires, host: firstName(host?.name),
      role: isHost ? 'host' : who === 'studio' ? 'studio' : 'remote', you: isHost ? null : who === 'studio' ? studioYou : who,
      ...(isHost ? {
        code: s.code, url: `${origin}/#/together/${s.code}`,
        waiting: [...s.pending.values()].map(w => ({ wk: w.wk, name: w.name, at: w.at, where: w.where === 'studio' ? 'studio' : 'home' })),
        // The people let in to take turns on the host's machine: the host's phone adds them to its
        // rotation by this id (as the old partner session did) and may save their sets to their history.
        // With their heart rate when they share it ("Share my heart rate" on their own phone): the
        // reading and how old it is (ms) as this answer is written. Nobody else's answer has it.
        joiners: [...s.joinedStudio.entries()].map(([uid, j]) => {
          const h = heartOf(s, uid);
          return { id: uid, firstName: j.name, unit: unitOf(uid), ...(h ? { heart: { bpm: h.bpm, ...(h.zone ? { zone: h.zone } : {}), age: Math.max(0, now() - h.t) } } : {}) };
        }),
      } : {}),
      people, order: s.order.slice(), turn: s.turn, turnAt: s.turnAt, cls: s.cls, live: liveView(s),
      board: leaderboard(people, s.results), improved: improvedBoard(people, s.results),
      // The clock, and this server's time as the answer is written (each device's offset estimate).
      clock: s.clock ? { ...s.clock, segs: s.clock.segs.slice() } : null, now: now(),
    };
  };
  const keyOf = (s, prefix) => { s.seq += 1; return prefix + s.seq; };
  const advance = s => {
    if (!s.order.length) { s.turn = null; return; }
    const i = s.order.indexOf(s.turn);
    s.turn = s.order[(i + 1) % s.order.length];
    s.turnAt = now();
  };
  /** May this user post for `key`? The host for a studio person, a remote person for themselves. */
  const mayPostFor = (s, who, key) => {
    const p = s.people.find(x => x.key === key);
    if (!p) return false;
    return p.where === 'studio' ? who === 'host' : who === p.key;
  };

  return {
    'POST /api/together/sessions': async (req, res) => {
      const user = readSession(req);
      if (!user) return json(res, 401, { error: 'not signed in' });
      if (!mayHost(user)) return json(res, 403, { error: 'this account may not host a session', code: 'not-allowed' });
      const wait = budgets.take('together.host', user.id);
      if (wait) return tooMany(res, wait);
      sweep();
      for (const s of sessions.values()) if (s.hostId === user.id && live(s)) { s.ended = true; audit(req, 'together.end', { user, msg: s.id }); bump(s, { persist: false }); }
      const t = now();
      const s = {
        id: 'ts_' + rand(12).toString('base64url'), code: newCode(), hostId: user.id, created: t, expires: t + TOGETHER.ttlMs, ended: false,
        rev: 1, seq: 0, remote: new Map(), people: [], order: [], turn: null, turnAt: 0, cls: null, results: new Map(), live: new Map(),
        pending: new Map(), declined: new Set(), studioSeq: 0, joinedStudio: new Map(), heart: new Map(),
      };
      sessions.set(s.id, s);
      save();
      audit(req, 'together.create', { user, msg: s.id });
      json(res, 200, view(s, 'host'));
    },

    'POST /api/together/join': async (req, res) => {
      const user = readSession(req);
      if (!user) return json(res, 401, { error: 'not signed in' });
      const addr = addressOf(req);
      const paused = Math.max(backoff.addr.retryAfter(addr), backoff.acct.retryAfter(user.id));
      if (paused) return tooMany(res, paused);
      const wait = budgets.take('together.join', user.id);
      if (wait) return tooMany(res, wait);
      const body = await readBody(req);
      const code = cleanCode(body.code);
      const s = code.length === TOGETHER.codeLength ? [...sessions.values()].find(x => live(x) && x.code === code) : null;
      const host = s ? userById(s.hostId) : null;
      if (!s || !host || !mayHost(host)) {
        backoff.addr.fail(addr); backoff.acct.fail(user.id);
        return json(res, 404, { error: 'no session with that code, or it has ended', code: 'no-session' });
      }
      const hostName = firstName(host.name);
      // The host's own other device (the house iPad, the TV page): it reads the session as the host.
      if (s.hostId === user.id) return json(res, 200, { ok: true, self: true, joined: true, id: s.id, host: hostName, expires: s.expires });
      // Where they are is their own word, said when they ask (an app from before "one code" says
      // nothing: at home, as it always meant). The host's "Let in" never changes it.
      const said = body.where === 'studio' || body.where === 'home' ? body.where : null;
      const inHome = s.remote.has(user.id);
      const inStudio = s.joinedStudio.has(user.id);
      const already = inHome || inStudio;
      const asked = s.pending.has(user.id);
      // Asking again without saying keeps what they said before.
      const where = said ?? (asked ? s.pending.get(user.id).where : 'home');
      const whereNow = inStudio ? 'studio' : inHome ? 'home' : asked ? s.pending.get(user.id).where : null;
      if (body.confirm !== true) return json(res, 200, { ok: true, joined: already, waiting: asked, host: hostName, expires: s.expires, ...(already || asked ? { id: s.id, where: whereNow } : {}) });
      if (already) return json(res, 200, { ok: true, joined: true, id: s.id, where: whereNow, ...(inHome ? { you: s.remote.get(user.id).key } : {}), host: hostName, expires: s.expires });
      if (asked && s.pending.get(user.id).where !== where) {
        // Changed their mind before the host answered: the same request, the new place.
        s.pending.get(user.id).where = where;
        bump(s);
      }
      if (!asked) {
        // Asking again after "Not now" is a new request.
        if (where === 'home' && s.remote.size >= TOGETHER.maxRemote) return json(res, 409, { error: `at most ${TOGETHER.maxRemote} people join from home`, code: 'full' });
        if (where === 'studio' && s.joinedStudio.size >= TOGETHER.maxStudioJoined) return json(res, 409, { error: `at most ${TOGETHER.maxStudioJoined} people join in the studio`, code: 'full' });
        if (s.pending.size >= TOGETHER.maxPending) return json(res, 409, { error: 'too many people are waiting already', code: 'full' });
        s.declined.delete(user.id);
        s.seq += 1;
        s.pending.set(user.id, { wk: 'w' + s.seq, name: firstName(user.name) || 'Partner', at: now(), where });
        bump(s);
        audit(req, 'together.ask', { user, msg: s.id });
      }
      json(res, 200, { ok: true, joined: false, waiting: true, id: s.id, where, host: hostName, expires: s.expires });
    },

    'GET /api/together/sessions/{id}': async (req, res) => {
      const m = member(req, res, { waitingToo: true }); if (!m) return;
      const { s, who, user } = m;
      const url = new URL(req.url, 'http://x');
      const since = Number(url.searchParams.get('since'));
      const waitSec = Math.max(0, Math.min(TOGETHER.waitMaxSec, Number(url.searchParams.get('wait')) || 0));
      if (!Number.isFinite(since) || since !== s.rev || !waitSec || !live(s)) return json(res, 200, view(s, who, user.id));
      // Held until something changes, the wait is over, or the caller goes away.
      let done = false;
      const answer = () => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        waiters.get(s.id)?.delete(answer);
        if (res.writableEnded || res.destroyed) return;
        // Who they are now: let in, told "not now", or gone while the request waited.
        const now = whoIn(s, user);
        if (!now) gone(res); else json(res, 200, view(s, now, user.id));
      };
      const timer = setTimeout(answer, waitSec * 1000);
      if (!waiters.has(s.id)) waiters.set(s.id, new Set());
      waiters.get(s.id).add(answer);
      res.on('close', () => { if (!done) { done = true; clearTimeout(timer); waiters.get(s.id)?.delete(answer); } });
    },

    'POST /api/together/sessions/{id}/people': async (req, res) => {
      const m = member(req, res, { hostOnly: true }); if (!m) return;
      const { s, user } = m;
      if (!live(s)) return json(res, 403, { error: 'the session has ended', code: 'ended' });
      const wait = budgets.take('together.host.update', user.id);
      if (wait) return tooMany(res, wait);
      const body = await readBody(req);
      if (Array.isArray(body.studio)) {
        if (body.studio.length > TOGETHER.maxStudio) return json(res, 400, { error: `at most ${TOGETHER.maxStudio} people in the studio`, code: 'too-many' });
        const kept = [];
        for (const p of body.studio) {
          const ref = text(p?.ref, 80);
          // First names; "Guest 2" keeps its number, so two guests stay two rows.
          const full = text(p?.name, 80);
          const name = /^\S+\s+\d{1,2}$/.test(full) ? full : firstName(full);
          if (!ref || !name || kept.some(x => x.ref === ref)) return json(res, 400, { error: 'every studio person needs a ref and a name', code: 'bad-person' });
          const had = s.people.find(x => x.where === 'studio' && x.ref === ref);
          // The number people at home see without a name ("Studio lifter 2"): kept for the session.
          const num = had?.num || (s.studioSeq = (s.studioSeq || 0) + 1);
          kept.push({
            key: had ? had.key : keyOf(s, 's'), ref, name, where: 'studio', num,
            ...(p.nameOk === true ? { nameOk: true } : {}),
            ...(STATUS.has(p.status) ? { status: p.status } : {}), ...(text(p.station) ? { station: text(p.station) } : {}),
            ...(bounded(p.stationIndex, 0, 11, { int: true }) !== null ? { stationIndex: bounded(p.stationIndex, 0, 11, { int: true }) } : {}),
          });
        }
        // A studio person taken off the list leaves the order; their sets stay on the board.
        const dropped = s.people.filter(x => x.where === 'studio' && !kept.some(k => k.key === x.key));
        const remote = s.people.filter(x => x.where === 'remote');
        s.people = [...kept, ...remote, ...dropped.filter(d => s.results.has(d.key)).map(d => ({ ...d, status: 'done', station: undefined, gone: true }))];
        const inOrder = new Set(s.order);
        s.order = s.order.filter(k => kept.some(x => x.key === k) || remote.some(x => x.key === k));
        // New studio people go in before the remote ones, in the order sent.
        const fresh = kept.filter(x => !inOrder.has(x.key)).map(x => x.key);
        const firstRemote = s.order.findIndex(k => remote.some(x => x.key === k));
        if (firstRemote < 0) s.order.push(...fresh); else s.order.splice(firstRemote, 0, ...fresh);
      }
      if (Array.isArray(body.order)) {
        const keys = body.order.filter(k => typeof k === 'string');
        const all = s.people.filter(p => !p.gone).map(p => p.key);
        if (keys.length !== all.length || new Set(keys).size !== keys.length || keys.some(k => !all.includes(k))) {
          return json(res, 400, { error: 'the order names every person once', code: 'bad-order' });
        }
        s.order = keys;
      }
      if ('cls' in body) s.cls = cleanClass(body.cls);
      if (s.turn !== null && !s.order.includes(s.turn)) s.turn = s.order[0] ?? null;
      if (s.turn === null && s.order.length) { s.turn = s.order[0]; s.turnAt = now(); }
      bump(s);
      json(res, 200, view(s, 'host'));
    },

    'POST /api/together/sessions/{id}/turn': async (req, res) => {
      const m = member(req, res, { hostOnly: true }); if (!m) return;
      const { s, user } = m;
      if (!live(s)) return json(res, 403, { error: 'the session has ended', code: 'ended' });
      const wait = budgets.take('together.host.update', user.id);
      if (wait) return tooMany(res, wait);
      const body = await readBody(req);
      if (body.next === true) advance(s);
      else if (body.key === null) s.turn = null;
      else if (typeof body.key === 'string' && s.order.includes(body.key)) { if (s.turn !== body.key) { s.turn = body.key; s.turnAt = now(); } }
      else return json(res, 400, { error: 'no such person in the order', code: 'bad-key' });
      bump(s);
      json(res, 200, view(s, 'host'));
    },

    'POST /api/together/sessions/{id}/clock': async (req, res) => {
      const m = member(req, res, { hostOnly: true }); if (!m) return;
      const { s, user } = m;
      if (!live(s)) return json(res, 403, { error: 'the session has ended', code: 'ended' });
      const wait = budgets.take('together.host.update', user.id);
      if (wait) return tooMany(res, wait);
      const body = await readBody(req);
      const t = now();
      const c = s.clock;
      if (body.action === 'start') {
        const segs = cleanSegs(body.segs);
        if (!segs) return json(res, 400, { error: 'segs: 1 to 400 steps of prep, work or rest, each 1 to 3600 s or null, 4 h in all', code: 'bad-clock' });
        s.clock = {
          segs, idx: 0, anchor: t, paused: null,
          part: bounded(body.part, 0, 20, { int: true }) ?? 0, parts: bounded(body.parts, 0, 20, { int: true }) ?? 0,
        };
      } else if (body.action === 'stop') {
        s.clock = null;
      } else if (['pause', 'resume', 'skip'].includes(body.action)) {
        if (!c) return json(res, 409, { error: 'the clock is not running', code: 'no-clock' });
        const pos = clockPos(c, t);
        if (body.action === 'pause' && c.paused === null && !pos.done) { c.idx = pos.i; c.paused = pos.into; c.anchor = t - pos.into; }
        if (body.action === 'resume' && c.paused !== null) { c.anchor = t - c.paused; c.paused = null; }
        if (body.action === 'skip' && !pos.done) { c.idx = pos.i + 1; c.anchor = t; if (c.paused !== null) c.paused = 0; }
      } else return json(res, 400, { error: 'action: start, pause, resume, skip or stop', code: 'bad-clock' });
      bump(s);
      json(res, 200, view(s, 'host'));
    },

    'POST /api/together/sessions/{id}/admit': async (req, res) => {
      const m = member(req, res, { hostOnly: true }); if (!m) return;
      const { s, user } = m;
      if (!live(s)) return json(res, 403, { error: 'the session has ended', code: 'ended' });
      const wait = budgets.take('together.host.update', user.id);
      if (wait) return tooMany(res, wait);
      const body = await readBody(req);
      if (typeof body.admit !== 'boolean') return json(res, 400, { error: 'admit must be true or false', code: 'bad-admit' });
      const hit = [...s.pending.entries()].find(([, w]) => w.wk === body.wk);
      if (!hit) return json(res, 404, { error: 'nobody waits with that key', code: 'not-waiting' });
      const [uid, w] = hit;
      if (body.admit && w.where === 'studio') {
        // In the studio: on the host's machine, in the host's rotation (the host's phone adds them).
        if (s.joinedStudio.size >= TOGETHER.maxStudioJoined) return json(res, 409, { error: `at most ${TOGETHER.maxStudioJoined} people join in the studio`, code: 'full' });
        s.pending.delete(uid);
        s.joinedStudio.set(uid, { name: w.name, at: now() });
        audit(req, 'together.join', { user, msg: s.id });
      } else if (body.admit) {
        if (s.remote.size >= TOGETHER.maxRemote) return json(res, 409, { error: `at most ${TOGETHER.maxRemote} people join from home`, code: 'full' });
        s.pending.delete(uid);
        const key = keyOf(s, 'r');
        s.remote.set(uid, { key, at: now() });
        s.people.push({ key, name: w.name, where: 'remote' });
        s.order.push(key);
        if (s.turn === null) { s.turn = s.order[0]; s.turnAt = now(); }
        audit(req, 'together.join', { user, msg: s.id });
      } else {
        s.pending.delete(uid);
        s.declined.add(uid);
        audit(req, 'together.decline', { user, msg: s.id });
      }
      bump(s);
      json(res, 200, view(s, 'host'));
    },

    'POST /api/together/sessions/{id}/live': async (req, res) => {
      const m = member(req, res); if (!m) return;
      const { s, user, who } = m;
      if (!live(s)) return json(res, 403, { error: 'the session has ended', code: 'ended' });
      const wait = budgets.take('together.live', user.id);
      if (wait) return tooMany(res, wait);
      const body = await readBody(req);
      const key = who === 'host' ? (typeof body.key === 'string' ? body.key : '') : who;
      if (!mayPostFor(s, who, key)) return json(res, 403, { error: 'not yours to post', code: 'not-yours' });
      const l = cleanLive(body.live);
      if (l) s.live.set(key, { v: l, t: now() }); else s.live.delete(key);
      bump(s, { persist: false });
      json(res, 200, { ok: true, rev: s.rev });
    },

    'POST /api/together/sessions/{id}/results': async (req, res) => {
      const m = member(req, res); if (!m) return;
      const { s, user, who } = m;
      if (!live(s)) return json(res, 403, { error: 'the session has ended', code: 'ended' });
      const wait = budgets.take('together.result', user.id);
      if (wait) return tooMany(res, wait);
      const body = await readBody(req);
      const key = who === 'host' ? (typeof body.key === 'string' ? body.key : '') : who;
      if (!mayPostFor(s, who, key)) return json(res, 403, { error: 'not yours to post', code: 'not-yours' });
      const r = cleanResult(body.result);
      if (!r) return json(res, 400, { error: 'not a set result', code: 'bad-result' });
      const list = s.results.get(key) || [];
      // The same set again (a retry from the queue): answered as saved, kept once.
      if (list.some(x => x.id === r.id)) return json(res, 200, { ok: true, id: r.id, duplicate: true, rev: s.rev });
      if (list.length >= TOGETHER.maxResults) return json(res, 409, { error: 'that is a lot of sets for one session', code: 'full' });
      list.push(r);
      s.results.set(key, list);
      s.live.delete(key);
      if (s.turn === key) advance(s);
      bump(s);
      json(res, 200, { ok: true, id: r.id, duplicate: false, rev: s.rev });
    },

    // The old partner session's write, ported (owner, 2026-12-11): the host's phone saves one set of
    // someone let in to the STUDIO into that person's own history, while the session is live. Only
    // the host, only for a studio joiner, only into their account: never a home joiner (their own
    // phone files their sets), never someone waiting or gone, never the host. The set goes in
    // through the server's own sync path (writeStateAs: one revision further), so their devices merge
    // it like a write from a second device, idempotent by the workout's id (trainers/ops.js
    // `workout.log`), marked `_by: { kind: 'partner', name: <host's first name> }` as before.
    'POST /api/together/sessions/{id}/workouts': async (req, res) => {
      const m = member(req, res, { hostOnly: true }); if (!m) return;
      const { s, user } = m;
      if (!mayHost(user)) return json(res, 403, { error: 'this account may not host a session', code: 'not-allowed' });
      if (!live(s)) return json(res, 403, { error: 'the session has ended', code: 'ended' });
      if (!state) return json(res, 503, { error: 'saving is not available', code: 'no-state' });
      const wait = budgets.take('together.log', user.id);
      if (wait) return tooMany(res, wait);
      const body = await readBody(req);
      const uid = typeof body.uid === 'string' ? body.uid : '';
      if (uid === user.id) return json(res, 403, { error: 'your own sets go into your history from your app', code: 'self' });
      if (!s.joinedStudio.has(uid)) return json(res, 403, { error: 'they have not joined this session in the studio', code: 'not-joined' });
      const friend = userById(uid);
      if (!friend || friend.disabled) return json(res, 403, { error: 'they have not joined this session in the studio', code: 'not-joined' });
      let workout;
      try { workout = cleanLog(body.workout); } catch (e) {
        if (e instanceof OpError || e instanceof OrgError) return json(res, e.status, { error: e.message, code: e.code });
        throw e;
      }
      try {
        state.write(uid, (S, t) => applyOps(S, [{ op: 'workout.log', workout: { ...workout, _by: { kind: 'partner', id: user.id, name: firstName(user.name), at: t } } }], { t }));
        json(res, 200, { ok: true, id: workout.id, duplicate: false });
      } catch (e) {
        if (e instanceof OpError && e.code === 'duplicate') return json(res, 200, { ok: true, id: workout.id, duplicate: true });
        if (e instanceof OpError || e instanceof OrgError) return json(res, e.status, { error: e.message, code: e.code });
        throw e;
      }
    },

    // A studio joiner's heart rate (owner, 2026-12-18): their own phone sends it while they chose
    // "Share my heart rate" on it, about every 5 s; the host's phone uses it for their live count,
    // the TV and their sets' heart points when they are on the machine. Only someone let in to the
    // studio, only for themselves, only while the session is live. Memory only (never in
    // together.json), forgotten after heartStaleMs without a new one, on leave and at the end; only
    // the host's answer carries it. `bpm: null` takes it back at once.
    'POST /api/together/sessions/{id}/heart': async (req, res) => {
      const m = member(req, res); if (!m) return;
      const { s, user, who } = m;
      if (!live(s)) return json(res, 403, { error: 'the session has ended', code: 'ended' });
      if (who !== 'studio') return json(res, 403, { error: 'only someone in the studio shares a heart rate here', code: 'not-yours' });
      const wait = budgets.take('together.heart', user.id);
      if (wait) return tooMany(res, wait);
      const body = await readBody(req);
      if (body.bpm === null) {
        if (s.heart.delete(user.id)) bump(s, { persist: false });
        return json(res, 200, { ok: true });
      }
      const bpm = bounded(body.bpm, 30, 250, { int: true });
      if (bpm === null) return json(res, 400, { error: 'bpm is 30 to 250, or null', code: 'bad-heart' });
      const zone = bounded(body.zone, 1, 5, { int: true });
      const was = heartOf(s, user.id);
      s.heart.set(user.id, { bpm, ...(zone !== null ? { zone } : {}), t: now() });
      // Waking every long poll only when the host would draw something new, or every 10 s or so for a
      // steady reading, so the host's copy (fresh for 20 s) never runs out under a long poll.
      if (!was || was.bpm !== bpm || (was.zone ?? null) !== zone || now() - was.t >= 10000) bump(s, { persist: false });
      json(res, 200, { ok: true });
    },

    'POST /api/together/sessions/{id}/leave': async (req, res) => {
      const m = member(req, res, { waitingToo: true }); if (!m) return;
      const { s, user, who } = m;
      if (who === 'host') return json(res, 400, { error: 'the host ends the session instead', code: 'host' });
      // Someone waiting, or told "not now", takes their request back.
      if (waiting(who)) {
        s.pending.delete(user.id); s.declined.delete(user.id);
        bump(s);
        return json(res, 200, { ok: true });
      }
      // Someone in the studio: no more saving into their history from here. Their studio row is the
      // host's rotation's; it goes when the host's phone takes them off.
      if (who === 'studio') {
        s.joinedStudio.delete(user.id);
        s.heart.delete(user.id);
        bump(s);
        audit(req, 'together.leave', { user, msg: s.id });
        return json(res, 200, { ok: true });
      }
      s.remote.delete(user.id);
      s.live.delete(who);
      s.order = s.order.filter(k => k !== who);
      s.people = s.people.filter(p => p.key !== who || s.results.has(p.key)).map(p => (p.key === who ? { ...p, gone: true } : p));
      if (s.turn === who) { s.turn = s.order[0] ?? null; s.turnAt = now(); }
      bump(s);
      audit(req, 'together.leave', { user, msg: s.id });
      json(res, 200, { ok: true });
    },

    'POST /api/together/sessions/{id}/end': async (req, res) => {
      const m = member(req, res, { hostOnly: true }); if (!m) return;
      m.s.heart.clear();
      if (!m.s.ended) { m.s.ended = true; audit(req, 'together.end', { user: m.user, msg: m.s.id }); bump(m.s); }
      json(res, 200, { ok: true, id: m.s.id });
    },
  };
}
