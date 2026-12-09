/* The practice-calendar sender (docs/dev/tyc-practice.md): a workout a linked member finishes,
 * edits or deletes, on any device, goes to theyoga.club, which puts it on their practice calendar
 * and forwards it to ashtanga.tech.
 *
 *   POST   {site}/wp-json/yogaclub/v1/practice/external   JSON body { email, ts, source, external_id, … }
 *   DELETE {site}/wp-json/yogaclub/v1/practice/external   JSON body { email, ts, external_id, source }
 *   No query string, so no e-mail in a URL anywhere.
 *   X-YC-Source: mjh-training
 *   X-YC-Signature: hex HMAC-SHA256(secret,
 *     "<METHOD>|/yogaclub/v1/practice/external|<lowercased email>|<ts>|<sha256 hex of the raw body>")
 *   ts in seconds, checked there within ±300 s, so every attempt is signed afresh.
 *
 * A 401 says why in its body: { code: "stale" } (our ts was off) is signed again with a fresh ts
 * and sent once more at once; anything else is a wrong secret (bad_signature). On the first
 * bad_signature every other job waits while that one job tries again SIG_RETRIES times over about
 * two hours (cfg.sigDelaysMs); if it never goes, it is marked failed, the operator is told (the
 * activity log and the admin dashboard, through d.onAlert) and nothing is sent until a restart
 * (a new secret) or the admin's dismiss (resume()). Both re-arm the failed jobs; so does an edit of
 * that workout. The hold lives in memory only.
 *
 * Off unless TYC_PRACTICE=on, TYC_PRACTICE_SECRET is set, and TYC sign-in is on. Each member
 * opts in on Settings, The Yoga Club (`tycPractice: true` in their profile, stamped and synced like
 * any setting); off, nothing of theirs is sent.
 *
 * Detected where the integrations' webhook is: after every stored write of a profile (PUT
 * /api/data, a scoped token's write, a trainer's write), from the document before and after it.
 * A job is only { uid, workout id }: what is sent is read from the profile at the moment of
 * sending, so a retry hours later carries the newest edit, a fresh ts, and nothing signed or
 * secret is ever written to disk. `sent` remembers what theyoga.club last accepted for each
 * workout (a hash of the entry), so the same workout pushed by two devices is sent once, an edit
 * is sent again, and a deletion is sent only for a workout that was sent.
 *
 * DATA_DIR/tyc/practice/outbox.json, 0600, temp-then-rename. The secret lives in this closure
 * only: never in a file, a log line, the audit log or an answer. */
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { atomicWrite } from '../durable.js';
import { backoffDelay } from '../integrations/outbox.js';
import { workoutTime, RECENT_MS } from '../integrations/events.js';
import { practiceShape } from './practice-shape.js';

export const SOURCE = 'mjh-training';
export const ROUTE = '/yogaclub/v1/practice/external';
// 30 s doubling to the 6 h ceiling: twelve tries reach about 14 hours after the first.
export const MAX_ATTEMPTS = 12;
export const RETRY_AFTER_CAP_MS = 6 * 3600_000;
export const MAX_JOBS = 5000;
export const MAX_PER_USER = 200;
export const MAX_SENT_PER_USER = 5000;
const TIMEOUT_MS = 10_000;
// A bad_signature is tried again this many times, after 10, 30 and 80 minutes (about 2 h in all).
export const SIG_RETRIES = 3;
export const SIG_DELAYS_MS = [10 * 60_000, 30 * 60_000, 80 * 60_000];
// A workout finished a little before the switch went on (the stamp is the device's) still counts.
const OPT_IN_GRACE_MS = 60_000;

const on = v => /^(1|true|yes|on)$/i.test(String(v || ''));
const sha256 = s => crypto.createHash('sha256').update(s, 'utf8').digest('hex');
const hmac = (secret, s) => crypto.createHmac('sha256', secret).update(s, 'utf8').digest('hex');

/** The settings, without the secret: { enabled, problems, url, tickMs }. `tyc` is tycConfig's. */
export function practiceConfig(env, tyc) {
  const problems = [];
  if (!on(env.TYC_PRACTICE)) return { enabled: false, problems };
  if (!tyc?.enabled) problems.push('TYC_SIGNIN must be on and configured (the member is matched by their linked theyoga.club e-mail)');
  // Never the value itself into a message.
  if (String(env.TYC_PRACTICE_SECRET || '').length < 32) problems.push('TYC_PRACTICE_SECRET is not set (32 characters or more)');
  return {
    enabled: problems.length === 0, problems,
    url: tyc?.site ? tyc.site + '/wp-json' + ROUTE : null,
    tickMs: Math.max(50, +(env.TYC_PRACTICE_TICK_MS || 5000) || 5000),
    // A testing knob like the tick: "a,b,c" in ms. Anything else keeps the defaults.
    sigDelaysMs: sigDelays(env.TYC_PRACTICE_SIG_RETRY_MS),
  };
}

function sigDelays(v) {
  const xs = String(v || '').split(',').map(x => Math.round(Number(x.trim())));
  return xs.length === SIG_RETRIES && xs.every(x => Number.isFinite(x) && x >= 0) ? xs : [...SIG_DELAYS_MS];
}

/** The signature, as the contract writes it: the same shape for both methods, over the raw body. */
export const sign = (secret, method, email, ts, rawBody) => hmac(secret, `${method}|${ROUTE}|${String(email).toLowerCase()}|${ts}|${sha256(rawBody)}`);
export const signPost = (secret, email, ts, rawBody) => sign(secret, 'POST', email, ts, rawBody);
export const signDelete = (secret, email, ts, rawBody) => sign(secret, 'DELETE', email, ts, rawBody);
export const externalId = wid => 'mjh:' + String(wid).slice(0, 80);

const list = v => (Array.isArray(v) ? v.filter(x => x && typeof x === 'object' && !Array.isArray(x)) : []);
const okId = v => v != null && String(v).length > 0 && String(v).length <= 80;
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

/**
 * d: { cfg, secret, dataDir, vocab, exercise(id) -> { n, bp },
 *      member(uid) -> { email } | null   (linked to the configured site, app password kept, not disabled),
 *      readState(uid) -> the stored profile document | null,
 *      onAlert(code) -> void   (sending stopped for a wrong secret: the operator is told; a code only),
 *      fetch, now, random }
 */
export function createPractice(d) {
  const { cfg, vocab } = d;
  const secret = String(d.secret || '');
  const f = d.fetch || globalThis.fetch;
  const now = d.now || Date.now;
  const random = d.random || Math.random;
  const dir = path.join(d.dataDir, 'tyc', 'practice');
  const file = path.join(dir, 'outbox.json');

  let st = { v: 1, jobs: {}, sent: {} };
  try {
    const x = JSON.parse(fs.readFileSync(file, 'utf8'));
    if (x && typeof x === 'object') {
      st.jobs = x.jobs && typeof x.jobs === 'object' && !Array.isArray(x.jobs) ? x.jobs : {};
      st.sent = x.sent && typeof x.sent === 'object' && !Array.isArray(x.sent) ? x.sent : {};
    }
  } catch (e) { if (e.code !== 'ENOENT') console.error('tyc practice: outbox unreadable, starting empty'); }
  // A start is a new secret, maybe: whatever failed on the old one goes again.
  const rearm = j => { delete j.failed; delete j.failedAt; j.sig = 0; j.nextAt = Math.min(j.nextAt, now()); };
  for (const j of Object.values(st.jobs)) if (j && (j.failed || j.sig)) rearm(j);
  const sigDelaysMs = Array.isArray(cfg.sigDelaysMs) && cfg.sigDelaysMs.length === SIG_RETRIES ? cfg.sigDelaysMs : SIG_DELAYS_MS;
  // The bad_signature hold: null, or { code, since, probe: the one job allowed to go (null once it
  // failed and everything waits), surfaced: told to the operator }.
  let hold = null;

  let dirty = false;
  function persist() {
    try {
      fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
      atomicWrite(file, JSON.stringify(st), 0o600);
      dirty = false;
    } catch (e) { console.error('tyc practice: could not save the outbox', e?.code || 'error'); }
  }
  const keyOf = (uid, wid) => `${uid}|${wid}`;
  const shapeOf = (w, S) => practiceShape(w, S, { vocab, exercise: d.exercise });
  const hashOf = shape => sha256(JSON.stringify(shape));
  const drop = (code) => console.warn('tyc practice: dropped,', code);

  let timer = null, kick = null, running = false;
  const soon = () => {
    if (!timer || kick) return;
    kick = setTimeout(() => { kick = null; run(); }, 20);
    kick.unref?.();
  };

  function queue(uid, wid) {
    const k = keyOf(uid, wid);
    // Already waiting: it reads the profile when it goes, so it is due now. `stale` tells a request
    // already on its way that it read an older copy and has to go again.
    // A failed one (bad_signature) is armed again by the edit: it goes once the hold is lifted.
    // One waiting out a bad_signature keeps its slow schedule: an edit does not fix the secret.
    const j = st.jobs[k];
    if (j) {
      if (j.failed) rearm(j);
      if (!j.sig) j.nextAt = Math.min(j.nextAt, now());
      j.stale = true;
      return true;
    }
    const all = Object.values(st.jobs);
    if (all.length >= MAX_JOBS || all.filter(j => j.uid === uid).length >= MAX_PER_USER) { drop('outbox-full'); return false; }
    st.jobs[k] = { uid, wid: String(wid), attempts: 0, nextAt: now(), since: now() };
    return true;
  }

  /** After a stored write of `uid`'s profile: what changed for the calendar. Returns how many
   *  workouts were queued. Never throws for a document it does not like. */
  function onStateWrite(uid, prev, next) {
    if (!next || next.tycPractice !== true) return 0;
    if (!d.member(uid)) return 0;
    const optInAt = Number(next.edited?.tycPractice) || 0;
    const before = new Map(list(prev?.workouts).map(w => [String(w.id), w]));
    const sent = st.sent[uid] || {};
    const pending = wid => !!st.jobs[keyOf(uid, wid)];
    const seen = new Set();
    let n = 0;
    for (const w of list(next.workouts)) {
      if (!okId(w.id)) continue;
      const wid = String(w.id);
      seen.add(wid);
      if (sent[wid] || pending(wid)) {
        // Only an edit of the workout itself: a routine renamed or a trainer's change to the plan
        // does not send the history that used it again.
        const old = before.get(wid);
        if (old && same(old, w)) continue;
        if (pending(wid)) { queue(uid, wid); n++; continue; }
        if (hashOf(shapeOf(w, next)) !== sent[wid] && queue(uid, wid)) n++;
        continue;
      }
      if (before.has(wid)) continue;                                // an old one, never sent: not news
      const at = workoutTime(w);
      if (!at || now() - at > RECENT_MS || at - now() > 86400_000) continue;
      if (optInAt && at < optInAt - OPT_IN_GRACE_MS) continue;     // finished before the switch went on
      if (queue(uid, wid)) n++;
    }
    // Gone from the profile: a DELETE for one that reached the calendar (or may be reaching it).
    const gone = new Set([...Object.keys(sent), ...Object.values(st.jobs).filter(j => j.uid === uid).map(j => j.wid)]);
    for (const wid of gone) if (!seen.has(wid) && queue(uid, wid)) n++;
    if (n) { persist(); soon(); }
    return n;
  }

  /** One request to theyoga.club. → { status, data } or { status: 0 } for a network error. */
  async function call(method, url, headers, body) {
    let r;
    try {
      r = await f(url, { method, headers, body, redirect: 'error', signal: AbortSignal.timeout(TIMEOUT_MS) });
    } catch { return { status: 0, data: null, retryAfter: 0 }; }
    let data = null;
    try { data = await r.json(); } catch { data = null; }
    const ra = Number(r.headers?.get?.('retry-after'));
    return { status: r.status, data, retryAfter: Number.isFinite(ra) && ra > 0 ? ra * 1000 : 0 };
  }

  /** What one answer means: 'ok' | 'ignored' | 'not-found' | 'stale' | 'bad-signature' | 'retry' |
   *  'refused'. A POST is accepted only with { ok: true } (a 200 page from a proxy is not); a
   *  DELETE answers { ok: true, deleted: true|false }, so any 2xx that does not say ok: false. */
  function verdict(res, method) {
    if (res.status === 200 && res.data?.ignored === true) return 'ignored';
    if (res.status >= 200 && res.status < 300) {
      if (method === 'POST' ? res.data?.ok === true : res.data?.ok !== false) return 'ok';
      return 'retry';
    }
    if (res.status === 404 && res.data?.found === false) return 'not-found';
    // 401 { code: "stale" }: our ts was outside ±300 s. Any other 401 is a wrong secret.
    if (res.status === 401) return res.data?.code === 'stale' ? 'stale' : 'bad-signature';
    if (res.status === 0 || res.status === 408 || res.status === 429 || res.status >= 500) return 'retry';
    return 'refused';
  }

  async function deliver(job) {
    const who = d.member(job.uid);
    const email = who && typeof who.email === 'string' ? who.email.trim().toLowerCase() : '';
    if (!email) return { done: true, code: 'unlinked' };
    const S = d.readState(job.uid);
    if (!S || S.tycPractice !== true) return { done: true, code: 'opted-out' };
    const sent = st.sent[job.uid] || {};
    const remember = h => { (st.sent[job.uid] ||= {})[job.wid] = h; capSent(job.uid); };
    const forget = () => { if (st.sent[job.uid]) { delete st.sent[job.uid][job.wid]; if (!Object.keys(st.sent[job.uid]).length) delete st.sent[job.uid]; } };
    const w = list(S.workouts).find(x => String(x.id) === job.wid);
    const xid = externalId(job.wid);
    /** One signed request, its body built around a fresh ts; a "stale" 401 is signed again and
     *  sent once more at once. → [verdict, answer] */
    const send = async (method, bodyOf) => {
      let res, v;
      for (let i = 0; i < 2; i++) {
        const ts = Math.floor(now() / 1000);
        const raw = JSON.stringify(bodyOf(ts));
        res = await call(method, cfg.url, { 'X-YC-Source': SOURCE, Accept: 'application/json', 'Content-Type': 'application/json', 'X-YC-Signature': sign(secret, method, email, ts, raw) }, raw);
        v = verdict(res, method);
        if (v !== 'stale') break;
      }
      return [v, res];
    };
    // What is left once the answer is not a success: our own codes, never the site's.
    const other = (v, res) => (v === 'bad-signature' ? { badSig: true, code: 'bad_signature' }
      : v === 'stale' ? { retry: true, code: 'status-401-stale' }
      : v === 'retry' ? { retry: true, after: res.retryAfter, code: 'status-' + res.status }
      : { done: true, code: 'refused-' + res.status });
    if (w) {
      const shape = shapeOf(w, S);
      const h = hashOf(shape);
      if (sent[job.wid] === h) return { done: true };
      if (!shape.local_date) return { done: true, code: 'no-date' };
      const [v, res] = await send('POST', ts => ({ email, ts, source: SOURCE, external_id: xid, ...shape }));
      if (v === 'ok' || v === 'ignored') { remember(h); return { done: true }; }
      if (v === 'not-found') return { done: true, code: 'not-found' };
      return other(v, res);
    }
    if (!sent[job.wid]) return { done: true };                     // never reached the calendar
    const [v, res] = await send('DELETE', ts => ({ email, ts, external_id: xid, source: SOURCE }));
    if (v === 'ok' || v === 'ignored' || v === 'not-found') { forget(); return { done: true }; }
    return other(v, res);
  }

  /** The hold ends when the job it waits on ends another way (sent, dropped, gone) before it failed. */
  function release(k) { if (hold && !hold.surfaced && hold.probe === k) hold = null; }

  function capSent(uid) {
    const m = st.sent[uid];
    const ks = Object.keys(m);
    if (ks.length > MAX_SENT_PER_USER) for (const k of ks.slice(0, ks.length - MAX_SENT_PER_USER)) delete m[k];
  }

  /** Sends what is due, one at a time. Resolves when the pass is over. */
  async function run() {
    if (running) return;
    running = true;
    try {
      for (;;) {
        // While a bad_signature holds, only its one job may go (none once it failed).
        const due = Object.entries(st.jobs).filter(([k, j]) => !j.failed && j.nextAt <= now() && (!hold || k === hold.probe))
          .sort((a, b) => a[1].nextAt - b[1].nextAt)[0];
        if (!due) break;
        const [k, j] = due;
        delete j.stale;
        let out;
        try { out = await deliver(j); }
        catch (e) { out = { retry: true, code: 'error' }; console.error('tyc practice: delivery failed', e?.name || 'error'); }
        if (st.jobs[k] !== j) { release(k); dirty = true; continue; }   // dropped meanwhile (account deleted)
        if (out.badSig) {
          if (!hold) hold = { code: 'bad_signature', since: now(), probe: k, surfaced: false };
          j.sig = (j.sig || 0) + 1;
          // An edit made meanwhile waits for the retry: the secret is what is wrong, not the copy.
          delete j.stale;
          if (j.sig > SIG_RETRIES) {
            // Stopped for this job and, until a restart or the admin's dismiss, for all of them.
            j.failed = 'bad_signature'; j.failedAt = now();
            hold.probe = null;
            if (!hold.surfaced) {
              hold.surfaced = true;
              drop('failed (bad_signature), sending paused');
              try { d.onAlert?.('bad_signature'); } catch { /* the operator's surface must not stop the sender */ }
            }
          } else j.nextAt = now() + sigDelaysMs[j.sig - 1];
          persist();
          continue;
        }
        // Any other end for the job the hold waits on: the secret is not the question any more.
        release(k);
        j.sig = 0;
        // Edited or deleted while this request was on its way: it read an older copy, so it goes
        // again now, from the profile as it is (no attempt spent).
        if (j.stale) { delete j.stale; j.nextAt = now(); persist(); continue; }
        if (out.retry) {
          j.attempts += 1;
          if (j.attempts >= MAX_ATTEMPTS) { delete st.jobs[k]; drop(`gave up after ${j.attempts} tries (${out.code})`); }
          else j.nextAt = now() + Math.max(backoffDelay(j.attempts, random), Math.min(RETRY_AFTER_CAP_MS, out.after || 0));
        } else {
          delete st.jobs[k];
          if (out.code) drop(out.code);
        }
        persist();
      }
    } finally {
      running = false;
      if (dirty) persist();
    }
  }

  return {
    onStateWrite,
    run,
    start() { if (!timer) { timer = setInterval(run, cfg.tickMs || 5000); timer.unref?.(); } soon(); },
    stop() { clearInterval(timer); clearTimeout(kick); timer = null; kick = null; },
    /** Account deleted: nothing of theirs is kept or sent. */
    dropUser(uid) {
      let changed = false;
      for (const [k, j] of Object.entries(st.jobs)) if (j.uid === uid) { delete st.jobs[k]; release(k); changed = true; }
      if (st.sent[uid]) { delete st.sent[uid]; changed = true; }
      if (changed) persist();
    },
    /** For the admin dashboard: { paused, code, since, failed } while sending is stopped for a
     *  wrong secret, else { paused: false }. Never an e-mail, a workout or the secret. */
    status() {
      if (!hold?.surfaced) return { paused: false };
      return { paused: true, code: hold.code, since: hold.since, failed: Object.values(st.jobs).filter(j => j.failed).length };
    },
    /** The admin's dismiss: the hold is lifted and the failed jobs go again. */
    resume() {
      const was = !!hold;
      hold = null;
      let n = 0;
      for (const j of Object.values(st.jobs)) if (j.failed) { rearm(j); n++; }
      if (n) persist();
      if (was || n) soon();
      return was;
    },
    // For the tests.
    snapshot: () => structuredClone(st),
  };
}
