/* A trainer's writes into a member's profile: a small whitelist of patch operations, applied on
 * the server to a copy of the member's document, never a whole document sent by the trainer
 * (docs/TRAINERS.md, "Changes and undo").
 *
 *   cleanOps(raw)                       the ops a request may carry, validated, or an OpError
 *   applyOps(S, ops, { by, t })         applies them to S (mutated) and returns, per op, what it did
 *                                       and its inverse
 *   applyRestores(S, restores, { t })   puts entries back the way an inverse says (the member's Undo)
 *
 * Every change is stamped here the way the app stamps its own (sync-stamps.js stampEntry, the
 * `deleted` and `edited` records), so the member's devices merge it like a change made on a second
 * device: the newer stamp per field wins and a deletion stays deleted. server.js then writes the
 * document through stampPut, the same path as PUT /api/data. Every entry a trainer writes carries
 * `_by: { kind: 'trainer', id, name, at }`, which syncs as an ordinary field.
 *
 * An inverse is a list of restores: { list, key, value } where `value` is the entry as it was
 * (null: it did not exist), or for the week plan the weekday's value. */
import crypto from 'node:crypto';
import { stampEntry } from '../sync-stamps.js';
import { cleanOrigin } from '../origin.js';
import { remapProgramme } from './programme-shape.js';
import { cleanCheckRow } from './strength-check.js';

export class OpError extends Error {
  constructor(status, code, message) { super(message); this.status = status; this.code = code; }
}

// The category each op needs (scopes.js), checked by the caller for every op on its own.
export const OP_CATEGORY = {
  'routine.put': 'plans', 'routine.remove': 'plans', 'week.set': 'plans',
  'bodyweight.put': 'bodyweight', 'measurement.put': 'measurements',
  'workout.add': 'workouts', 'workout.edit': 'workouts',
  // Only the server makes these, as part of assigning a routine (never from a request body):
  // the trainer's custom exercises the routine needs, and the routine put on a weekday; and, for
  // "Send a programme" (POST /api/trainer/assign-programme), the programme over the routine copies.
  'custom.put': 'plans', 'week.add': 'plans', 'programme.put': 'plans',
  // Only POST /api/trainer/member/workouts makes this one (the coach's TV, docs/dev/coach-tv.md):
  // a finished workout with the id the coach's device gave it, under its own switch, workoutlog.
  'workout.log': 'workoutlog',
};
const INTERNAL = new Set(['custom.put', 'week.add', 'workout.log', 'programme.put']);
export const MAX_OPS = 20;

const isMap = v => !!v && typeof v === 'object' && !Array.isArray(v);
const isISO = d => typeof d === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(d) && !Number.isNaN(Date.parse(d + 'T00:00:00Z'));
const clone = v => (v === undefined ? v : JSON.parse(JSON.stringify(v)));
const text = (v, n) => (typeof v === 'string' ? v.replace(/[\u0000-\u001f\u007f‪-‮⁦-⁩]/g, '').trim().slice(0, n) : '');
const idOk = v => (typeof v === 'string' && /^[A-Za-z0-9_.:-]{1,80}$/.test(v)) || (Number.isInteger(v) && v >= 0);
const finite = (v, lo, hi) => Number.isFinite(+v) && +v >= lo && +v <= hi;
const bad = msg => new OpError(400, 'bad-op', msg);
// Fields of a routine or custom exercise that point at media, which never travel to another profile.
const MEDIA_KEY = /photo|video|media|img|image|gif|sound|audio|avatar/i;
const noMedia = o => { const out = {}; for (const [k, v] of Object.entries(o)) if (!MEDIA_KEY.test(k) && k !== '_f' && k !== '_u' && k !== '_ts') out[k] = v; return out; };

// Built-in measurement fields (frontend lib/measurements.js MEASUREMENT_KEYS), in cm or %.
export const MEASUREMENT_KEYS = ['neck', 'shoulders', 'chest', 'waist', 'hips', 'abdomen', 'upperArmLeft', 'upperArmRight', 'forearmLeft',
  'forearmRight', 'wristLeft', 'wristRight', 'thighLeft', 'thighRight', 'calfLeft', 'calfRight', 'ankleLeft', 'ankleRight', 'bodyFat'];

function cleanRoutine(r) {
  if (!isMap(r)) throw bad('routine must be an object');
  const name = text(r.name, 80);
  if (!name) throw bad('a routine needs a name');
  if (!Array.isArray(r.ex) || r.ex.length > 80) throw bad('routine.ex must be a list of at most 80');
  const ex = r.ex.map(e => {
    if (!isMap(e) || !idOk(e.id)) throw bad('every exercise needs an id');
    const x = noMedia(e);
    if (JSON.stringify(x).length > 4000) throw bad('an exercise is too big');
    return x;
  });
  const out = { ...noMedia(r), name, ex };
  delete out.id; delete out._by; delete out.origin;
  if (JSON.stringify(out).length > 60000) throw bad('that routine is too big');
  return out;
}
function cleanWorkout(w) {
  if (!isMap(w) || !isISO(w.d)) throw bad('a workout needs a date');
  if (!Array.isArray(w.entries) || !w.entries.length || w.entries.length > 40) throw bad('a workout needs 1 to 40 exercises');
  const entries = w.entries.map(e => {
    if (!isMap(e) || !idOk(e.id) || !Array.isArray(e.sets) || e.sets.length > 30) throw bad('every exercise needs an id and its sets');
    return { id: e.id, sets: e.sets.map(s => {
      if (!isMap(s) || !finite(s.w ?? 0, 0, 2000) || !finite(s.r ?? 0, 0, 1000)) throw bad('a set is a weight and reps');
      return { w: +(s.w ?? 0), r: Math.round(+(s.r ?? 0)), done: s.done !== false };
    }) };
  });
  const start = finite(w.start, 1, 9e15) ? Math.floor(+w.start) : Date.parse(w.d + 'T12:00:00Z');
  const end = finite(w.end, start, 9e15) ? Math.floor(+w.end) : start;
  return { d: w.d, name: text(w.name, 80) || 'Workout', start, end, entries, prs: [], routineIds: [], routineId: null };
}

/* ---------- a finished workout the coach logs (workout.log) ---------- */
// The bounds of one: the app's own (frontend lib/log-workout.js LOG_LIMITS) and, for the machine's
// settings that ride along verbatim, a size and a nesting depth.
export const LOG_BOUNDS = { maxExercises: 40, maxSets: 50, maxKg: 2000, maxReps: 1000, maxSec: 6 * 3600, maxBytes: 64 * 1024, maxVitruvianBytes: 4096, maxVitruvianDepth: 4 };
const LOG_ID = /^[A-Za-z0-9_.:-]{1,80}$/;
const SRC = /^[a-z0-9_-]{1,24}$/i;
const PHASE = /^[a-z]{1,16}$/;
const depthOf = (v, d = 0) => (v && typeof v === 'object' ? 1 + Math.max(0, ...Object.values(v).map(x => depthOf(x, d + 1))) : 0);
/** A `vitruvian` settings object, kept exactly as sent (it is parsed JSON already), or an OpError. */
function machineSettings(v, where) {
  if (v === undefined || v === null) return undefined;
  if (!isMap(v)) throw bad(`${where}.vitruvian must be an object`);
  if (depthOf(v) > LOG_BOUNDS.maxVitruvianDepth) throw new OpError(413, 'too-big', `${where}.vitruvian is nested too deep`);
  if (Buffer.byteLength(JSON.stringify(v)) > LOG_BOUNDS.maxVitruvianBytes) throw new OpError(413, 'too-big', `${where}.vitruvian is over ${LOG_BOUNDS.maxVitruvianBytes} bytes`);
  return clone(v);
}
const opt = (k, v) => (v === undefined ? {} : { [k]: v });
function logSet(s, where) {
  if (!isMap(s)) throw bad(`${where} must be an object`);
  const out = {};
  if (s.w != null) { if (!finite(s.w, 0, LOG_BOUNDS.maxKg)) throw bad(`${where}.w is 0 to ${LOG_BOUNDS.maxKg}`); out.w = Math.round(+s.w * 1000) / 1000; }
  if (s.r != null) { if (!finite(s.r, 0, LOG_BOUNDS.maxReps)) throw bad(`${where}.r is 0 to ${LOG_BOUNDS.maxReps}`); out.r = Math.round(+s.r); }
  if (s.sec != null) { if (!finite(s.sec, 0, LOG_BOUNDS.maxSec)) throw bad(`${where}.sec is 0 to ${LOG_BOUNDS.maxSec}`); out.sec = Math.round(+s.sec); }
  if (out.r == null && out.sec == null) throw bad(`${where} needs reps (r) or seconds (sec)`);
  out.done = s.done !== false;
  if (s.phase != null) { if (typeof s.phase !== 'string' || !PHASE.test(s.phase)) throw bad(`${where}.phase is a short word`); out.phase = s.phase; }
  if (s.rir != null) { if (!finite(s.rir, 0, 10)) throw bad(`${where}.rir is 0 to 10`); out.rir = +s.rir; }
  if (s.rpe != null) { if (!finite(s.rpe, 1, 10)) throw bad(`${where}.rpe is 1 to 10`); out.rpe = +s.rpe; }
  if (s.rir != null && s.rpe != null) throw bad(`${where}: give rir or rpe, not both`);
  if (s.failure === true) out.failure = true;
  if (s.src != null) { if (typeof s.src !== 'string' || !SRC.test(s.src)) throw bad(`${where}.src is a short word`); out.src = s.src; }
  // The set's heart rate, as the app keeps it (frontend lib/heart-rate.js): { avg, max } in whole
  // beats a minute. A studio joiner who shares theirs gets it on the sets the host saves for them.
  if (s.hr != null) {
    const avg = Math.round(+s.hr?.avg), max = Math.round(+s.hr?.max);
    if (!isMap(s.hr) || !finite(avg, 25, 250) || !finite(max, 25, 250) || max < avg) throw bad(`${where}.hr is { avg, max }, 25 to 250 beats a minute`);
    out.hr = { avg, max };
  }
  // A Strength check's figures on the row (strength-check.js), kept as cleaned; anything else dropped.
  const sc = cleanCheckRow(s.sc);
  if (sc) out.sc = sc;
  return { ...out, ...opt('vitruvian', machineSettings(s.vitruvian, where)) };
}
/**
 * The workout a coach's device logs (POST /api/trainer/member/workouts), in the shape the app
 * stores (frontend lib/finish-workout.js buildCompletedWorkout): { id, d, start, end, name,
 * routineIds, routineId, entries: [{ id, sets: [{ w, r | sec, done, phase?, rir? | rpe?, failure?,
 * src? }], topW, note? }], prs: [], note? }, plus the machine's `vitruvian` settings on the
 * workout, an entry or a set, kept verbatim. Weights are in the member's profile unit. The id is
 * the caller's own: a retry with the same one is the same workout.
 */
export function cleanLog(w) {
  if (!isMap(w)) throw bad('workout must be an object');
  if (Buffer.byteLength(JSON.stringify(w)) > LOG_BOUNDS.maxBytes) throw new OpError(413, 'too-big', `a workout is at most ${LOG_BOUNDS.maxBytes} bytes`);
  if (typeof w.id !== 'string' || !LOG_ID.test(w.id)) throw bad('workout.id is 1 to 80 of A-Z a-z 0-9 _ . : -');
  if (!isISO(w.d)) throw bad('workout.d is the day, YYYY-MM-DD');
  if (!Array.isArray(w.entries) || !w.entries.length || w.entries.length > LOG_BOUNDS.maxExercises) throw bad(`a workout has 1 to ${LOG_BOUNDS.maxExercises} exercises`);
  const entries = w.entries.map((e, i) => {
    const at = `entries[${i}]`;
    if (!isMap(e) || !idOk(e.id)) throw bad(`${at}.id is the exercise id`);
    if (!Array.isArray(e.sets) || !e.sets.length || e.sets.length > LOG_BOUNDS.maxSets) throw bad(`${at} has 1 to ${LOG_BOUNDS.maxSets} sets`);
    const sets = e.sets.map((s, j) => logSet(s, `${at}.sets[${j}]`));
    const work = sets.filter(s => s.done && s.phase !== 'warmup' && s.w > 0).map(s => s.w);
    const note = text(e.note, 500);
    return { id: e.id, sets, topW: work.length ? Math.max(...work) : null, ...(note ? { note } : {}), ...opt('vitruvian', machineSettings(e.vitruvian, at)) };
  });
  const start = finite(w.start, 1, 9e15) ? Math.floor(+w.start) : Date.parse(w.d + 'T12:00:00Z');
  const end = finite(w.end, start, 9e15) ? Math.floor(+w.end) : start;
  const routineIds = (Array.isArray(w.routineIds) ? w.routineIds : w.routineId != null ? [w.routineId] : []).slice(0, 4);
  if (!routineIds.every(idOk)) throw bad('routineIds are routine ids');
  const note = text(w.note, 1000);
  return { id: w.id, d: w.d, start, end, name: text(w.name, 80) || 'Workout', routineIds, routineId: routineIds[0] ?? null, entries, prs: [],
    ...(note ? { note } : {}), ...opt('vitruvian', machineSettings(w.vitruvian, 'workout')) };
}

// A trainer may only say a routine came from a trainer (applyOps makes it this trainer).
const trainerOrigin = raw => { const og = cleanOrigin(raw); return og?.kind === 'trainer' ? { origin: og } : {}; };

/** The ops of one request, checked and cleaned. Unknown ops and fields never get through. */
export function cleanOps(raw) {
  if (!Array.isArray(raw) || !raw.length) throw bad('ops must be a non-empty list');
  if (raw.length > MAX_OPS) throw bad(`at most ${MAX_OPS} ops at a time`);
  return raw.map(o => {
    if (!isMap(o) || !(o.op in OP_CATEGORY) || INTERNAL.has(o.op)) throw bad('unknown op');
    switch (o.op) {
      case 'routine.put': return { op: o.op, ...(o.id != null ? (idOk(o.id) ? { id: o.id } : (() => { throw bad('bad routine id'); })()) : {}), routine: cleanRoutine(o.routine), ...trainerOrigin(o.origin) };
      case 'routine.remove': if (!idOk(o.id)) throw bad('bad routine id'); return { op: o.op, id: o.id };
      case 'week.set': {
        const day = Number(o.day);
        if (!Number.isInteger(day) || day < 0 || day > 6) throw bad('day is 0 (Sunday) to 6');
        const ids = o.ids == null ? [] : [].concat(o.ids);
        if (ids.length > 4 || !ids.every(idOk)) throw bad('ids are up to 4 routine ids');
        return { op: o.op, day, ids };
      }
      case 'bodyweight.put':
        if (!isISO(o.d) || !finite(o.w, 1, 1000)) throw bad('a weigh-in is a date and a weight');
        return { op: o.op, d: o.d, w: Math.round(+o.w * 100) / 100 };
      case 'measurement.put': {
        if (!isISO(o.d) || !isMap(o.values)) throw bad('a check-in is a date and values');
        const values = {};
        for (const [k, v] of Object.entries(o.values)) {
          if (!MEASUREMENT_KEYS.includes(k)) throw bad('unknown measurement ' + k);
          if (!finite(v, 0, 1000)) throw bad('a measurement is a number');
          values[k] = Math.round(+v * 100) / 100;
        }
        if (!Object.keys(values).length) throw bad('nothing measured');
        return { op: o.op, d: o.d, values };
      }
      case 'workout.add': return { op: o.op, workout: cleanWorkout(o.workout) };
      case 'workout.edit': {
        // A correction of a logged workout: its name and the weight, reps or tick of sets it has.
        // Sets are addressed by position (e, s) as the projection lists them, with the exercise id
        // to make sure the workout still looks that way; nothing is added, removed or reordered.
        // A workout without an id of its own goes by date|start, the way the projection names it.
        if (!idOk(o.id) && !(typeof o.id === 'string' && /^\d{4}-\d{2}-\d{2}\|\d{1,16}$/.test(o.id))) throw bad('bad workout id');
        const sets = o.sets == null ? [] : o.sets;
        if (!Array.isArray(sets) || sets.length > 200) throw bad('sets are at most 200 changes');
        const clean = sets.map(x => {
          if (!isMap(x) || !Number.isInteger(x.e) || !Number.isInteger(x.s) || x.e < 0 || x.s < 0 || !idOk(x.ex)) throw bad('a set change names its exercise and position');
          if (x.side != null && x.side !== 'L' && x.side !== 'R') throw bad('side is L or R');
          if (x.w != null && !finite(x.w, 0, 2000)) throw bad('a weight is 0 to 2000');
          if (x.r != null && !finite(x.r, 0, 1000)) throw bad('reps are 0 to 1000');
          if (x.w == null && x.r == null && x.done == null) throw bad('a set change changes something');
          return { e: x.e, s: x.s, ex: x.ex, ...(x.side ? { side: x.side } : {}), ...(x.w != null ? { w: Math.round(+x.w * 1000) / 1000 } : {}),
            ...(x.r != null ? { r: Math.round(+x.r) } : {}), ...(x.done != null ? { done: !!x.done } : {}) };
        });
        const name = o.name == null ? null : text(o.name, 80);
        if (!clean.length && !name) throw bad('nothing to correct');
        return { op: o.op, id: o.id, ...(name ? { name } : {}), sets: clean };
      }
    }
    throw bad('unknown op');
  });
}

/* ---------- applying ---------- */
const LIST_KEY = { customEx: x => x?.id, routines: x => x?.id, bodyweight: e => e?.d, measurements: e => e?.d, workouts: w => (w?.id != null ? w.id : `${w?.d}|${w?.start}`) };
const list = (S, l) => (Array.isArray(S[l]) ? S[l] : (S[l] = []));
const findIn = (S, l, key) => list(S, l).findIndex(x => x && String(LIST_KEY[l](x)) === String(key));
function noteDeleted(S, l, key, t) {
  if (!isMap(S.deleted)) S.deleted = {};
  if (!isMap(S.deleted[l])) S.deleted[l] = {};
  S.deleted[l][String(key)] = t;
}
function noteEdited(S, k, t) {
  if (!isMap(S.edited)) S.edited = {};
  S.edited[k] = t;
}
// Weigh-ins and check-ins carry their edit time as `t` (sync-stamps.js DEL_TIME); the rest `_ts`/`_f`.
const STAMP_T = new Set(['bodyweight', 'measurements']);

/** Puts `value` in place of the entry `key` of list `l` (null takes it out), stamped at `t`. */
function putEntry(S, l, key, value, t) {
  const i = findIn(S, l, key);
  const old = i >= 0 ? S[l][i] : null;
  if (value == null) {
    if (i < 0) return;
    S[l].splice(i, 1);
    noteDeleted(S, l, key, t);
    return;
  }
  const x = clone(value);
  if (STAMP_T.has(l)) x.t = t;
  else if (old) stampEntry(old, x, t);
  else x._ts = t;
  if (i >= 0) S[l][i] = x; else S[l].push(x);
  if (l === 'bodyweight' || l === 'measurements') S[l].sort((a, b) => (a.d < b.d ? -1 : a.d > b.d ? 1 : 0));
}
function setWeek(S, day, value, t) {
  if (!isMap(S.week)) S.week = {};
  if (value == null || (Array.isArray(value) && !value.length)) delete S.week[day]; else S.week[day] = value;
  noteEdited(S, `week.${day}`, t);
}
// S.programmes is a map stamped per programme (`edited['programmes.<id>']`, sync-stamps.js PER_KEY),
// like a weekday of S.week: never a list.
const programmeAt = (S, id) => (isMap(S.programmes) && Object.hasOwn(S.programmes, id) ? clone(S.programmes[id]) : null);
function setProgramme(S, id, value, t) {
  const m = isMap(S.programmes) ? S.programmes : (S.programmes = {});
  if (value == null) delete m[id]; else m[id] = value;
  noteEdited(S, `programmes.${id}`, t);
}
const snapshot = (S, l, key) => { const i = findIn(S, l, key); return i >= 0 ? clone(S[l][i]) : null; };
const newId = (prefix, rand) => prefix + rand(6).toString('hex');

/**
 * Applies `ops` (from cleanOps) to `S`, labelled `by`. Returns one record per op:
 *   { op, cat, summary: { kind, name?, d?, isNew? }, inverse: [restores], touched: [{ list, key }] }
 * `ctx.copyFor(op)` may give a `routine.put` its copy of a trainer's own routine (assign).
 */
export function applyOps(S, ops, { by, t, rand = crypto.randomBytes } = {}) {
  const label = by ? { kind: 'trainer', id: by.id, name: String(by.name || '').slice(0, 60), at: t } : null;
  const out = [];
  let lastRoutine = null;
  // The trainer's routine id -> the member's copy, for a programme.put later in the same ops.
  const copies = {};
  for (const o of ops) {
    const rec = { op: o.op, cat: OP_CATEGORY[o.op], inverse: [], touched: [] };
    switch (o.op) {
      case 'routine.put': {
        // The same trainer's routine again (a new version of an assigned one) replaces the copy.
        let id = o.id;
        const origin = o.origin && by ? { ...o.origin, id: String(by.id), by: label.name } : o.origin;
        if (id == null && origin?.sourceId) {
          const prev = list(S, 'routines').find(r => r?.origin?.kind === 'trainer' && r.origin.id === origin.id && r.origin.sourceId === origin.sourceId);
          if (prev) id = prev.id;
        }
        if (id != null && findIn(S, 'routines', id) < 0) throw new OpError(404, 'no-routine', 'no such routine');
        if (id == null) id = newId('tr_', rand);
        const before = snapshot(S, 'routines', id);
        const value = { ...(before || {}), ...o.routine, id, ...(origin ? { origin } : {}), ...(label ? { _by: label } : {}) };
        delete value._ts; delete value._f; delete value._u;
        rec.inverse.push({ list: 'routines', key: id, value: before });
        putEntry(S, 'routines', id, value, t);
        rec.summary = { kind: o.op, name: value.name, isNew: !before, id };
        rec.touched.push({ list: 'routines', key: id });
        lastRoutine = id;
        if (origin?.sourceId) copies[origin.sourceId] = id;
        break;
      }
      case 'routine.remove': {
        const before = snapshot(S, 'routines', o.id);
        if (!before) throw new OpError(404, 'no-routine', 'no such routine');
        rec.inverse.push({ list: 'routines', key: o.id, value: before });
        // Take it off the week plan as well, so no weekday points at nothing.
        for (const [day, v] of Object.entries(isMap(S.week) ? S.week : {})) {
          const ids = [].concat(v || []);
          if (!ids.includes(o.id)) continue;
          rec.inverse.push({ list: 'week', key: day, value: clone(v) });
          setWeek(S, day, ids.filter(x => x !== o.id), t);
        }
        putEntry(S, 'routines', o.id, null, t);
        rec.summary = { kind: o.op, name: before.name, id: o.id };
        rec.touched.push({ list: 'routines', key: o.id });
        break;
      }
      case 'week.set': {
        const known = new Set(list(S, 'routines').map(r => r?.id));
        if (!o.ids.every(x => known.has(x))) throw new OpError(404, 'no-routine', 'no such routine');
        const before = isMap(S.week) && S.week[o.day] != null ? clone(S.week[o.day]) : null;
        rec.inverse.push({ list: 'week', key: String(o.day), value: before });
        setWeek(S, o.day, o.ids.length ? o.ids : null, t);
        const names = o.ids.map(x => list(S, 'routines').find(r => r?.id === x)?.name).filter(Boolean);
        rec.summary = { kind: o.op, day: o.day, name: names.join(', ') };
        rec.touched.push({ list: 'week', key: String(o.day) });
        break;
      }
      case 'week.add': {
        if (lastRoutine == null) throw bad('week.add follows a routine.put');
        const before = isMap(S.week) && S.week[o.day] != null ? clone(S.week[o.day]) : null;
        const ids = [].concat(before || []).filter(x => x !== lastRoutine);
        rec.inverse.push({ list: 'week', key: String(o.day), value: before });
        setWeek(S, o.day, [...ids, lastRoutine].slice(-4), t);
        rec.summary = { kind: o.op, day: o.day, name: list(S, 'routines').find(r => r?.id === lastRoutine)?.name || '' };
        rec.touched.push({ list: 'week', key: String(o.day) });
        break;
      }
      case 'custom.put': {
        // A custom exercise the member does not have yet; one they have keeps theirs.
        if (findIn(S, 'customEx', o.exercise.id) >= 0) { rec.summary = { kind: o.op, name: o.exercise.name, kept: true }; break; }
        rec.inverse.push({ list: 'customEx', key: o.exercise.id, value: null });
        putEntry(S, 'customEx', o.exercise.id, { ...noMedia(o.exercise), ...(label ? { _by: label } : {}) }, t);
        rec.summary = { kind: o.op, name: o.exercise.name };
        rec.touched.push({ list: 'customEx', key: o.exercise.id });
        break;
      }
      case 'programme.put': {
        // A trainer's programme over the copies of its routines just put (the routine.put ops
        // before it), as plan import maps them (importedProgramme). Written into S.programmes only:
        // never S.programme, S.week or S.rotation, so it is never started for the member. The same
        // trainer's programme again replaces its copy, as routine.put does for a routine.
        const p = remapProgramme(o.programme, copies);
        if (!p) throw new OpError(400, 'bad-programme', 'none of that programme\'s routines came along');
        const origin = o.origin && by ? { ...o.origin, id: String(by.id), by: label.name } : o.origin;
        const mine = isMap(S.programmes) ? S.programmes : {};
        let id = origin?.sourceId ? Object.keys(mine).find(k => { const og = mine[k]?.origin; return og?.kind === 'trainer' && og.id === origin.id && og.sourceId === origin.sourceId; }) : null;
        if (id == null) { do id = newId('tp_', rand); while (Object.hasOwn(mine, id)); }
        const before = programmeAt(S, id);
        rec.inverse.push({ list: 'programmes', key: id, value: before });
        setProgramme(S, id, { ...p, id, at: t, ...(origin ? { origin } : {}), ...(label ? { _by: label } : {}) }, t);
        rec.summary = { kind: o.op, name: p.name, isNew: !before, id, weeks: p.weeks.length };
        rec.touched.push({ list: 'programmes', key: id });
        break;
      }
      case 'bodyweight.put': {
        const before = snapshot(S, 'bodyweight', o.d);
        rec.inverse.push({ list: 'bodyweight', key: o.d, value: before });
        putEntry(S, 'bodyweight', o.d, { ...(before || {}), d: o.d, w: o.w, ...(label ? { _by: label } : {}) }, t);
        rec.summary = { kind: o.op, d: o.d, w: o.w };
        rec.touched.push({ list: 'bodyweight', key: o.d });
        break;
      }
      case 'measurement.put': {
        const before = snapshot(S, 'measurements', o.d);
        rec.inverse.push({ list: 'measurements', key: o.d, value: before });
        putEntry(S, 'measurements', o.d, { ...(before || {}), d: o.d, ...o.values, ...(label ? { _by: label } : {}) }, t);
        rec.summary = { kind: o.op, d: o.d, n: Object.keys(o.values).length };
        rec.touched.push({ list: 'measurements', key: o.d });
        break;
      }
      case 'workout.edit': {
        const before = snapshot(S, 'workouts', o.id);
        if (!before) throw new OpError(404, 'no-workout', 'no such workout');
        const w = clone(before);
        // The same positions the projection showed: entries and sets that are objects, in order.
        const entries = Array.isArray(w.entries) ? w.entries.filter(isMap) : [];
        for (const x of o.sets) {
          const e = entries[x.e];
          const st = e && Array.isArray(e.sets) ? e.sets.filter(isMap)[x.s] : null;
          if (!e || String(e.id) !== String(x.ex) || !st) throw new OpError(409, 'changed-since', 'that workout changed since you looked');
          const target = isMap(st.sides) ? (x.side ? st.sides[x.side] : null) : (x.side ? null : st);
          if (!isMap(target)) throw new OpError(409, 'changed-since', 'that workout changed since you looked');
          if (x.w != null) target.w = x.w;
          if (x.r != null) target.r = x.r;
          if (x.done != null) target.done = x.done;
        }
        if (o.name) w.name = o.name;
        if (label) w._edit = label;
        rec.inverse.push({ list: 'workouts', key: o.id, value: before });
        putEntry(S, 'workouts', o.id, w, t);
        rec.summary = { kind: o.op, d: w.d, name: w.name, n: o.sets.length };
        rec.touched.push({ list: 'workouts', key: o.id });
        break;
      }
      case 'workout.add': {
        const id = newId('tw_', rand);
        const w = { ...o.workout, id, ...(label ? { _by: label } : {}) };
        rec.inverse.push({ list: 'workouts', key: id, value: null });
        putEntry(S, 'workouts', id, w, t);
        rec.summary = { kind: o.op, d: w.d, name: w.name };
        rec.touched.push({ list: 'workouts', key: id });
        break;
      }
      case 'workout.log': {
        // Idempotent by the caller's id: one already there is this workout, logged before (a
        // retry); one the member removed since (or undid) stays removed. Thrown before anything
        // is written, so the document is left alone.
        const id = o.workout.id;
        if (findIn(S, 'workouts', id) >= 0) throw new OpError(200, 'duplicate', 'that workout is logged already');
        if (isMap(S.deleted) && isMap(S.deleted.workouts) && S.deleted.workouts[id] != null) throw new OpError(409, 'deleted', 'that workout was logged and then removed');
        const w = { ...o.workout, ...(label ? { _by: label } : {}) };
        rec.inverse.push({ list: 'workouts', key: id, value: null });
        putEntry(S, 'workouts', id, w, t);
        // In day order, as the app files a workout (backfill.js insertChronological).
        const list_ = S.workouts, at = list_.findIndex(x => x?.id === id);
        const [x] = list_.splice(at, 1);
        const after = list_.findIndex(y => y && (y.d > x.d || (y.d === x.d && (Number(y.start) || 0) > x.start)));
        list_.splice(after < 0 ? list_.length : after, 0, x);
        // Rendered like any trainer's added workout ("Workout logged: …") in the member's Undo list.
        rec.summary = { kind: 'workout.add', d: w.d, name: w.name, id };
        rec.touched.push({ list: 'workouts', key: id });
        break;
      }
    }
    out.push(rec);
  }
  return out;
}

/** The entries an op left behind, as a fingerprint per touched key: Undo can tell whether the
 *  member changed them since. Stamps and labels do not count. */
export function fingerprintOf(S, touched) {
  const out = {};
  for (const { list: l, key } of touched) {
    const v = l === 'week' ? (isMap(S.week) ? S.week[key] ?? null : null) : l === 'programmes' ? programmeAt(S, key) : snapshot(S, l, key);
    const plain = v && typeof v === 'object' && !Array.isArray(v) ? (({ _ts, _f, _u, t, ...rest }) => rest)(v) : v;
    out[`${l}|${key}`] = crypto.createHash('sha256').update(JSON.stringify(plain ?? null)).digest('base64url').slice(0, 16);
  }
  return out;
}

// What an entry holds, without what changes on every write by itself: the sync stamps, the
// trainer's label (`_by`, with its time) and when a copy was made (`origin.at`).
const VOLATILE = new Set(['_ts', '_f', '_u', '_by', 't']);
const plainOf = v => JSON.stringify(v ?? null, (k, x) => {
  if (VOLATILE.has(k)) return undefined;
  if (k === 'origin' && isMap(x)) { const { at, ...rest } = x; return rest; }
  return x;
});
const entryAt = (S, l, key) => (l === 'week' ? (isMap(S.week) ? S.week[key] ?? null : null) : l === 'programmes' ? programmeAt(S, key) : snapshot(S, l, key));

/**
 * Whether `ops` would change anything in `S` (worked out on a copy; `S` is not touched): false when
 * every entry they touch would hold exactly what it holds now. The same routine sent again to the
 * same weekday changes nothing: POST /api/trainer/assign then writes nothing and tells no one.
 * An op that cannot apply counts as a change (the real write then says why).
 */
export function opsChange(S, ops, { by } = {}) {
  const base = isMap(S) ? S : {};
  let recs, after;
  try {
    after = clone(base);
    recs = applyOps(after, ops, { by, t: 1 });
  } catch { return true; }
  return recs.some(r => r.touched.some(({ list: l, key }) => plainOf(entryAt(base, l, key)) !== plainOf(entryAt(after, l, key))));
}

/** The same ops, compared without when they were made (`origin.at`): a suggestion sent again is the same one. */
export const sameOps = (a, b) => plainOf(a) === plainOf(b);

/** The member's Undo: every restore of an inverse, newest first, stamped at `t` so it wins.
 *  A programme the member is running is never taken away under them: end it first. */
export function applyRestores(S, restores, { t }) {
  if (restores.some(r => r.list === 'programmes' && r.value == null && isMap(S.programme) && String(S.programme.id) === String(r.key)))
    throw new OpError(409, 'programme-running', 'that programme is running: end it first, then undo');
  for (const r of [...restores].reverse()) {
    if (r.list === 'week') setWeek(S, r.key, r.value, t);
    else if (r.list === 'programmes') setProgramme(S, r.key, r.value, t);
    else if (r.list in LIST_KEY) putEntry(S, r.list, r.key, r.value, t);
  }
}

/** A trainer's own custom exercise as it travels with an assigned routine: no media, no stamps. */
export const customCopy = c => noMedia(c);
/** A trainer's own routine as it travels to a member: the same cleaning a routine.put gets. */
export const routineCopy = r => cleanRoutine(r);
