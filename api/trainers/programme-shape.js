/* A programme as a trainer sends it ("Send a programme", docs/TRAINERS.md): a hand copy of the
 * shape rules of frontend/src/lib/programmes.js (cleanWeek, normalizeProgramme and the caps), since
 * the API image cannot import the frontend. api/test/programme-shape-parity.test.js holds both
 * sides to the same answers; change them together.
 *
 *   sendableProgramme(raw)   the trainer's programme, checked against the caps and cleaned to the
 *                            fields a member's app reads, or an OpError (400 malformed, 413 too big)
 *   remapProgramme(p, ridMap) its routine ids (days, sequence, `rid:exId` target keys) moved to the
 *                            member's copies, the way plan import does it (importedProgramme) */
import { OpError } from './ops.js';

export const MAX_WEEKS = 16;
export const PCT_MIN = 30;
export const PCT_MAX = 110;
export const RPE_MIN = 6;
export const RPE_MAX = 10;
export const IMPORT_MAX_SEQUENCE = 64;
export const IMPORT_MAX_TARGETS = 200;
export const REST = 'rest';
// What a sent programme may bring beyond the app's own caps: these travel as one request's ops (and
// sit whole in the inbox while a suggestion waits), so the routines and the bytes are bounded too.
export const SEND_MAX_ROUTINES = 32;
export const SEND_MAX_PER_DAY = 8;
export const SEND_MAX_BYTES = 400 * 1024;

const isMap = v => !!v && typeof v === 'object' && !Array.isArray(v);
const num = v => (typeof v === 'number' && Number.isFinite(v) ? v : Number.NaN);
const half = v => Math.round(v * 2) / 2;
const bad = msg => new OpError(400, 'bad-programme', msg);
const big = msg => new OpError(413, 'too-big', msg);

export const cleanPct = v => { const n = num(v); return n >= PCT_MIN && n <= PCT_MAX ? half(n) : null; };
export const cleanRpe = v => { const n = num(v); return n >= RPE_MIN && n <= RPE_MAX ? half(n) : null; };

function cleanTarget(x) {
  if (!isMap(x)) return null;
  const pct = cleanPct(x.pct), rpe = cleanRpe(x.rpe);
  if (pct == null && rpe == null) return null;
  return { ...(pct != null ? { pct } : {}), ...(rpe != null ? { rpe } : {}) };
}

/** One week as stored: only what it says (programmes.js cleanWeek). */
export function cleanWeek(w) {
  const out = {};
  if (!isMap(w)) return out;
  if (w.deload === true) out.deload = true;
  const rpe = cleanRpe(w.rpe);
  if (rpe != null) out.rpe = rpe;
  if (isMap(w.t)) {
    const t = {};
    for (const [k, v] of Object.entries(w.t)) {
      const c = cleanTarget(v);
      if (c && k && k !== '__proto__') t[k] = c;
    }
    if (Object.keys(t).length) out.t = t;
  }
  return out;
}

const cleanDays = days => {
  const out = {};
  if (!isMap(days)) return out;
  for (const d of [0, 1, 2, 3, 4, 5, 6]) {
    const ids = [].concat(days[d] ?? []).filter(x => typeof x === 'string' && x);
    if (ids.length) out[d] = ids;
  }
  return out;
};

/** programmes.js normalizeProgramme: 1 to 16 weeks, weekdays or a loop, a name; null if not one. */
export function normalizeProgramme(p) {
  if (!isMap(p) || typeof p.id !== 'string' || !p.id) return null;
  const weeks = (Array.isArray(p.weeks) ? p.weeks : []).slice(0, MAX_WEEKS).map(cleanWeek);
  if (!weeks.length) weeks.push({});
  const seq = Array.isArray(p.sequence) ? p.sequence.filter(x => typeof x === 'string' && x) : [];
  const out = { ...p, name: String(p.name ?? '').trim().slice(0, 80), weeks };
  if (seq.some(x => x !== REST)) { out.sequence = seq; delete out.days; }
  else { delete out.sequence; out.days = cleanDays(p.days); }
  return out;
}

/** The routine ids a programme schedules, each once, in schedule order (rest days aside). */
export function scheduledIds(p) {
  const ids = p.sequence ? p.sequence : Object.keys(p.days || {}).sort().flatMap(d => p.days[d]);
  return [...new Set(ids)].filter(id => id !== REST);
}

/**
 * The trainer's own programme, as it may go out: refused rather than cut when it is past a cap
 * (a trainer should hear that, not find a shorter programme on the member's side), then cleaned by
 * the same normaliser the app uses and cut down to the fields the app reads (no run state, no `src`).
 */
export function sendableProgramme(raw) {
  if (!isMap(raw) || typeof raw.id !== 'string' || !raw.id) throw bad('that is not a programme');
  if (raw.weeks != null && !Array.isArray(raw.weeks)) throw bad('weeks must be a list');
  if (Array.isArray(raw.weeks) && raw.weeks.length > MAX_WEEKS) throw big(`a programme is at most ${MAX_WEEKS} weeks`);
  if (raw.sequence != null && !Array.isArray(raw.sequence)) throw bad('a loop must be a list');
  if (Array.isArray(raw.sequence) && raw.sequence.length > IMPORT_MAX_SEQUENCE) throw big(`a loop is at most ${IMPORT_MAX_SEQUENCE} steps`);
  if (raw.days != null && !isMap(raw.days)) throw bad('days must be weekdays');
  for (const w of Array.isArray(raw.weeks) ? raw.weeks : []) {
    if (isMap(w) && isMap(w.t) && Object.keys(w.t).length > IMPORT_MAX_TARGETS) throw big(`a week has at most ${IMPORT_MAX_TARGETS} targets`);
  }
  for (const v of Object.values(isMap(raw.days) ? raw.days : {})) {
    if ([].concat(v ?? []).length > SEND_MAX_PER_DAY) throw big(`a weekday holds at most ${SEND_MAX_PER_DAY} routines`);
  }
  const n = normalizeProgramme({ id: raw.id, name: raw.name, weeks: raw.weeks, days: raw.days, ...(Array.isArray(raw.sequence) ? { sequence: raw.sequence } : {}) });
  if (!n) throw bad('that is not a programme');
  if (!n.name) n.name = 'Programme';
  const ids = scheduledIds(n);
  if (!ids.length) throw bad('that programme has no routines on its schedule');
  if (ids.length > SEND_MAX_ROUTINES) throw big(`a programme sent to a member uses at most ${SEND_MAX_ROUTINES} routines`);
  return n;
}

/**
 * `p` (sendableProgramme) with its routine ids moved to the member's copies, `ridMap` source id ->
 * copy id; a routine without a copy drops out (importedProgramme). Null when no schedule is left.
 * Plain exercise keys of a target stay: the custom exercises travel under their own ids.
 */
export function remapProgramme(p, ridMap) {
  const own = (m, k) => (isMap(m) && Object.hasOwn(m, k) && typeof m[k] === 'string' ? m[k] : null);
  const rid = id => (id === REST ? REST : own(ridMap, id));
  const key = k => {
    const i = k.indexOf(':');
    if (i < 0) return k;
    const r = own(ridMap, k.slice(0, i));
    return r ? `${r}:${k.slice(i + 1)}` : null;
  };
  const weeks = p.weeks.map(w => {
    if (!w.t) return w;
    const t = {};
    for (const [k, v] of Object.entries(w.t)) { const nk = key(k); if (nk) t[nk] = v; }
    const { t: _, ...rest } = w;
    return Object.keys(t).length ? { ...rest, t } : rest;
  });
  const out = { name: p.name, weeks };
  if (p.sequence) {
    out.sequence = p.sequence.map(rid).filter(Boolean);
    if (!out.sequence.some(x => x !== REST)) return null;
  } else {
    out.days = Object.fromEntries(Object.entries(p.days || {}).map(([d, ids]) => [d, ids.map(rid).filter(Boolean)]).filter(([, ids]) => ids.length));
    if (!Object.keys(out.days).length) return null;
  }
  return out;
}
