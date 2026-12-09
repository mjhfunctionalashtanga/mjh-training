/* What the coach's TV gets of one member (MJH Training fork, docs/dev/coach-tv.md): enough to pick
 * the person and run their cable exercises, nothing else. Built from an allow-list, never from
 * the member's document or the dashboard's projection: no measurements, photos, notes, body
 * weight, heart rate or e-mail, and the routines and workouts only where the member shares them.
 * Pure, no node imports, so it tests without a server.
 *
 *   tvMember(S, { id, name }, levels, { today })
 *     -> { id, firstName, unit, levels: { plans, workouts, workoutlog }, canLog,
 *          routines?, week?, todayRoutineId?, workouts?, exNames } */
import { effectiveRoutineId } from '../queue.js';
import { libraryName } from '../coach/core/library.js';

const records = v => (Array.isArray(v) ? v.filter(x => x && typeof x === 'object' && !Array.isArray(x)) : []);
const isISO = d => typeof d === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(d);
const num = v => (Number.isFinite(+v) ? +v : 0);
const str = (v, n) => (typeof v === 'string' ? v.slice(0, n) : '');
const on = (levels, cat) => !!levels?.[cat] && levels[cat] !== 'off';
const isWarm = s => s?.phase === 'warmup' || (s?.phase == null && s?.warmup === true);
const scalar = v => v === null || ['string', 'number', 'boolean'].includes(typeof v);

/** The first word of a name: what the TV shows across the room. */
export const firstName = name => str(String(name || '').trim().split(/\s+/)[0] || '', 40);

// A routine slot's plan, by name, and the machine's settings where the app keeps them.
const SLOT_KEYS = ['id', 'sets', 'reps', 'repsMin', 'repsMax', 'setsMax', 'sec', 'm', 'w', 'weight', 'restSec', 'sg'];
const VITRUVIAN_MAX = 4096;
function slot(e) {
  const o = {};
  for (const k of SLOT_KEYS) if (e[k] !== undefined && scalar(e[k])) o[k] = typeof e[k] === 'string' ? str(e[k], 80) : e[k];
  if (e.vitruvian && typeof e.vitruvian === 'object' && !Array.isArray(e.vitruvian) && JSON.stringify(e.vitruvian).length <= VITRUVIAN_MAX) o.vitruvian = e.vitruvian;
  return o;
}
const routine = r => ({ id: r.id, name: str(r.name, 80), ...(typeof r.emoji === 'string' ? { emoji: str(r.emoji, 8) } : {}), ex: records(r.ex).filter(e => e.id != null).map(slot) });

/** One workout as a line: when, what, how much. No sets, notes, media or heart rate. */
function workoutLine(w) {
  const entries = records(w.entries).map(e => {
    const sets = records(e.sets).filter(s => s.done && !isWarm(s));
    const loads = sets.map(s => num(s.w)).filter(x => x > 0);
    return { id: e.id, sets: sets.length, topW: loads.length ? Math.max(...loads) : null };
  });
  const vol = records(w.entries).reduce((v, e) => v + records(e.sets).reduce((a, s) => a + (s.done && !isWarm(s) ? num(s.w) * num(s.r) : 0), 0), 0);
  const start = num(w.start), end = num(w.end);
  return {
    id: String(w.id ?? `${w.d}|${w.start}`), d: w.d, name: str(w.name, 80), start: start || null, end: end || null,
    mins: end > start && start > 0 ? Math.round((end - start) / 60000) : null,
    sets: entries.reduce((n, e) => n + e.sets, 0), volume: Math.round(vol), exercises: entries,
    ...(w._by && w._by.kind === 'trainer' ? { byCoach: true } : {}),
  };
}

export function tvMember(S, member, levels, { today, limit = 10 } = {}) {
  const lv = { plans: levels?.plans || 'off', workouts: levels?.workouts || 'off', workoutlog: levels?.workoutlog || 'off' };
  const out = { id: member.id, firstName: firstName(member.name), unit: S?.unit === 'lb' ? 'lb' : 'kg', levels: lv, canLog: lv.workoutlog === 'apply' };
  const ids = new Set();
  if (S && typeof S === 'object' && on(lv, 'plans')) {
    out.routines = records(S.routines).filter(r => r.id != null).map(routine);
    for (const r of out.routines) for (const e of r.ex) ids.add(String(e.id));
    const week = {};
    for (const [d, v] of Object.entries(S.week && typeof S.week === 'object' ? S.week : {})) if (/^[0-6]$/.test(d)) week[d] = [].concat(v || []).filter(scalar).slice(0, 4);
    out.week = week;
    let rid = null;
    try { rid = today ? effectiveRoutineId({ ...S, workouts: records(S.workouts), routines: records(S.routines) }, today) : null; } catch { rid = null; }
    out.todayRoutineId = rid ?? null;
  }
  if (S && typeof S === 'object' && on(lv, 'workouts')) {
    const dated = records(S.workouts).filter(w => isISO(w.d)).sort((a, b) => (a.d < b.d ? 1 : a.d > b.d ? -1 : num(b.start) - num(a.start)));
    out.workouts = dated.slice(0, limit).map(workoutLine);
    for (const w of out.workouts) for (const e of w.exercises) ids.add(String(e.id));
  }
  // Words for every exercise mentioned: the member's own name for a custom one, else the catalogue's.
  const customs = new Map(records(S?.customEx).map(c => [String(c.id), str(c.name || c.n, 80)]));
  out.exNames = Object.fromEntries([...ids].map(id => [id, customs.get(id) || libraryName(id) || null]));
  return out;
}
