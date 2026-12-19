// One person's progress, as a coach reads it (MJH Training fork, owner 2026-12-18: "as coach, can I
// pull people's info, charts, graphs, etc we can make from the data"). The Progress tab
// (components/Progress.jsx) and its one-page report (lib/progress-print.js) draw what this file
// counts, so every number on the screen and on paper is tested here without a browser.
//
// Three places the sets come from, each turned into the same sessions by an adapter:
//   a member's projection   GET /api/trainer/member `workouts.list` (only when they share workouts)  fromProjection
//   a roster client         S.coachLog[their roster id] (lib/coach-log.js), sets kept on the coach    fromCoachLog
//   your own                S.workouts                                                              fromWorkouts
//
//   session = { d, at, name, prs: [exercise id] | null, entries: [{ id, machine, sets: [{ w, r }] }] }
//
// Work sets only: warm-ups and sets not ticked are left out. Weights are in one unit, the person's.
// A Vitruvian set (`machine`) is shown per cable, as the trainer board says it ("12 kg per cable"):
// the logged weight is both cables, so it is halved here, and its lift is a line of its own
// (`key` "id|m"), never mixed with the same exercise on a gym's cable stack. Echo sets carry no set
// weight (the machine sets the load), so they count as sessions and reps, never as a weight.
// Only your own rows (`src: 'vitruvian'`) and the kept sets (`vitruvian` settings) say they were on
// the machine: a member's projection drops that mark, so their machine sets read as logged, total.
//
// Pure. Nothing here writes anything.
import { estimate1RM } from './onerm.js'
import { isoOf, weekKey } from './format.js'
import { convertW } from './coach-log.js'

const DAY = 86400000
const isMap = v => !!v && typeof v === 'object' && !Array.isArray(v)
const num = v => (v != null && v !== '' && Number.isFinite(Number(v)) ? Number(v) : null)
const isDay = d => typeof d === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(d)
const noon = d => new Date(d + 'T12:00:00').getTime()
const addDays = (iso, n) => { const d = new Date(iso + 'T12:00:00'); d.setDate(d.getDate() + n); return isoOf(d) }
const round1 = v => Math.round(v * 10) / 10
const isWork = s => isMap(s) && s.done !== false && s.phase !== 'warmup' && s.warmup !== true
export const liftKey = (id, machine) => String(id) + (machine ? '|m' : '')

// A set's weight and reps; a per-side set reads as its better side.
function wr(s) {
  if (isMap(s.sides)) {
    const L = isMap(s.sides.L) ? s.sides.L : {}, R = isMap(s.sides.R) ? s.sides.R : {}
    if (L.done === false && R.done === false) return null
    return { w: Math.max(num(L.w) || 0, num(R.w) || 0) || null, r: Math.max(num(L.r) || 0, num(R.r) || 0) || null }
  }
  return { w: num(s.w), r: num(s.r) }
}

function pushSet(byKey, entries, id, machine, set) {
  const k = liftKey(id, machine)
  let e = byKey.get(k)
  if (!e) { e = { id: String(id), machine, sets: [] }; byKey.set(k, e); entries.push(e) }
  e.sets.push(set)
}

/** A member's projected workouts (GET /api/trainer/member), weights as they logged them, in `unit`. */
export function fromProjection(list) {
  const out = []
  for (const w of Array.isArray(list) ? list : []) {
    if (!isMap(w) || !isDay(w.d) || !Array.isArray(w.entries)) continue
    const entries = [], byKey = new Map()
    for (const e of w.entries) {
      if (!isMap(e) || e.id == null || !Array.isArray(e.sets)) continue
      for (const s of e.sets) {
        if (!isWork(s)) continue
        const x = wr(s)
        if (x && (x.w > 0 || x.r > 0)) pushSet(byKey, entries, e.id, false, { w: x.w > 0 ? x.w : null, r: x.r > 0 ? x.r : null })
      }
    }
    if (entries.length) out.push({ d: w.d, at: num(w.end) || num(w.start) || noon(w.d), name: String(w.name || ''), prs: Array.isArray(w.prs) ? w.prs.map(String) : [], entries })
  }
  return sortSessions(out)
}

/** A roster client's kept sets (S.coachLog[id]), each day's weights from its own unit into `unit`. */
export function fromCoachLog(days, unit = 'kg') {
  const out = []
  for (const day of Array.isArray(days) ? days : []) {
    if (!isMap(day) || !isDay(day.d) || !Array.isArray(day.entries)) continue
    const from = day.unit === 'lb' ? 'lb' : 'kg'
    const entries = [], byKey = new Map()
    for (const e of day.entries) {
      if (!isMap(e) || e.id == null || !Array.isArray(e.sets)) continue
      for (const s of e.sets) {
        if (!isWork(s)) continue
        const settings = isMap(s.vitruvian) ? s.vitruvian : isMap(e.vitruvian) ? e.vitruvian : null
        const machine = !!settings || s.src === 'vitruvian'
        const echo = settings?.mode === 'echo'
        const x = wr(s)
        if (!x) continue
        let w = !echo && x.w > 0 ? convertW(x.w, from, unit) : null
        if (w != null && machine) w = round1(w / 2)
        if (w || x.r > 0) pushSet(byKey, entries, e.id, machine, { w, r: x.r > 0 ? x.r : null })
      }
    }
    const at = num(day.end) || num(day.start) || noon(day.d)
    if (entries.length) out.push({ d: day.d, at, name: String(day.name || ''), prs: null, entries })
  }
  return sortSessions(out)
}

/** Your own workouts (S.workouts), in your unit; rows done on the Vitruvian per cable. */
export function fromWorkouts(workouts) {
  const out = []
  for (const w of Array.isArray(workouts) ? workouts : []) {
    if (!isMap(w) || !isDay(w.d) || !Array.isArray(w.entries)) continue
    const entries = [], byKey = new Map()
    for (const e of w.entries) {
      if (!isMap(e) || e.id == null || !Array.isArray(e.sets)) continue
      for (const s of e.sets) {
        if (!isWork(s)) continue
        const machine = s.src === 'vitruvian'
        const echo = machine && isMap(s.vit) && s.vit.mode === 'echo'
        const x = wr(s)
        if (!x) continue
        let w = !echo && x.w > 0 ? x.w : null
        if (w != null && machine) w = round1(w / 2)
        if (w || x.r > 0) pushSet(byKey, entries, e.id, machine, { w, r: x.r > 0 ? x.r : null })
      }
    }
    if (entries.length) out.push({ d: w.d, at: num(w.end) || num(w.start) || noon(w.d), name: String(w.name || ''), prs: Array.isArray(w.prs) ? w.prs.map(String) : [], entries })
  }
  return sortSessions(out)
}

function sortSessions(list) {
  return list.sort((a, b) => (a.d < b.d ? -1 : a.d > b.d ? 1 : a.at - b.at))
}

/** Two sources of one person (a linked member's workouts and the sets still kept for them), as one. */
export const mergeSessions = (...lists) => sortSessions(lists.flat().filter(Boolean))

/* ------------------------------------------------------------------ ranges -- */

export const RANGES = ['4w', '12w', '6m', 'all']
const RANGE_DAYS = { '4w': 28, '12w': 84, '6m': 182 }

/** The days a range covers, both ends included: { key, from, to, days }. 'all' starts at the first session. */
export function rangeOf(key, today, sessions = []) {
  const k = RANGES.includes(key) ? key : '12w'
  let from
  if (k === 'all') from = sessions.length ? sessions[0].d : addDays(today, -27)
  else from = addDays(today, -(RANGE_DAYS[k] - 1))
  if (from > today) from = today
  return { key: k, from, to: today, days: Math.round((noon(today) - noon(from)) / DAY) + 1 }
}

/**
 * Whether a list of workouts (newest first or any order, each with `d`) stops short of a range:
 * its oldest day is still inside it, so older pages may hold more of it. Pure.
 */
export function reachesPast(list, key, today) {
  if (!list?.length) return false
  const oldest = list.reduce((m, w) => (w.d < m ? w.d : m), list[0].d)
  return key === 'all' || oldest > rangeOf(key, today).from
}

/**
 * Pages older workouts in until the range is covered, the server has no more, or `cap` pages
 * have come: `fetchPage(before)` answers { list, next }. Returns { list, next, pages }.
 */
export async function pageUntil({ list, next, key, today, fetchPage, cap = 5 }) {
  let pages = 0
  while (next && pages < cap && reachesPast(list, key, today)) {
    const r = await fetchPage(next)
    list = [...list, ...(r?.list || [])]
    next = r?.next || null
    pages++
  }
  return { list, next, pages }
}

const inRange = (sessions, r) => sessions.filter(s => s.d >= r.from && s.d <= r.to)

/* ------------------------------------------------------------------- lifts -- */

// One session of one lift: the heaviest set (and the reps it was done for), the best estimated 1RM
// of its sets (Epley, capped at 12 reps like the app's own estimate), the most reps, its volume.
function liftPoint(sets) {
  let top = null, e1rm = null, reps = 0, volume = 0
  for (const s of sets) {
    if (s.r) reps = Math.max(reps, s.r)
    if (!(s.w > 0)) continue
    if (!top || s.w > top.w || (s.w === top.w && (s.r || 0) > (top.r || 0))) top = { w: s.w, r: s.r }
    if (s.r) { const e = estimate1RM(s.w, s.r); if (e != null && (e1rm == null || e > e1rm)) e1rm = e }
    volume += s.w * (s.r || 0)
  }
  return { top: top ? top.w : null, topReps: top ? top.r : null, e1rm, reps: reps || null, volume: round1(volume) }
}

/**
 * Every lift in the sessions, each with one point per session ({ d, t, top, topReps, e1rm, reps }):
 * [{ key, id, machine, points, n, inRange: [points in range], change, first, last, best }].
 * Most trained in the range first (then over all of it), so the picker opens on what they do most.
 * `change` is the top weight's change across the range (first to last session in it), null under
 * two weighted sessions.
 */
export function liftsOf(sessions, range) {
  const map = new Map()
  for (const s of sessions) {
    for (const e of s.entries) {
      const k = liftKey(e.id, e.machine)
      let l = map.get(k)
      if (!l) { l = { key: k, id: e.id, machine: e.machine, points: [] }; map.set(k, l) }
      l.points.push({ d: s.d, t: s.at, ...liftPoint(e.sets) })
    }
  }
  const out = [...map.values()].map(l => {
    const pts = range ? l.points.filter(p => p.d >= range.from && p.d <= range.to) : l.points
    const weighted = pts.filter(p => p.top > 0)
    const first = weighted[0] || null, last = weighted[weighted.length - 1] || null
    const best = weighted.reduce((b, p) => (!b || p.top > b.top ? p : b), null)
    return {
      ...l, inRange: pts, n: pts.length,
      first, last, best,
      change: weighted.length > 1 ? round1(last.top - first.top) : null,
      changeE1rm: weighted.length > 1 && first.e1rm && last.e1rm ? round1(last.e1rm - first.e1rm) : null,
    }
  })
  return out.sort((a, b) => b.n - a.n || b.points.length - a.points.length || ((b.last?.d || '') > (a.last?.d || '') ? 1 : -1))
}

/** The line a chart draws for a lift: `metric` 'top' (heaviest set) or 'e1rm'. Points without one drop out. */
export function liftLine(lift, metric = 'top') {
  return (lift?.inRange || []).filter(p => (metric === 'e1rm' ? p.e1rm > 0 : p.top > 0))
    .map(p => ({ d: p.d, t: p.t, y: metric === 'e1rm' ? p.e1rm : p.top, r: p.topReps }))
}

/**
 * The one line a coach would say first: the lift that went up the most across the range, by share
 * of where it started (so a small lift's +2 kg is not lost under a squat's +5), at least two
 * weighted sessions. { key, id, machine, change, from: first day, top } or null when nothing rose.
 */
export function headlineOf(lifts) {
  let best = null
  for (const l of lifts) {
    if (!(l.change > 0) || !l.first?.top) continue
    const share = l.change / l.first.top
    if (!best || share > best.share) best = { share, key: l.key, id: l.id, machine: l.machine, change: l.change, from: l.first.d, top: l.last.top }
  }
  if (!best) return null
  const { share: _s, ...rest } = best
  return rest
}

/* ----------------------------------------------------------------- records -- */

/**
 * New bests in the range, newest first: [{ d, key, id, machine, w, r, e1rm }].
 * With recorded records (a workout's own `prs`, a member's and your own), those are taken as they
 * were recorded, with that session's heaviest set. Without (a roster client's kept sets) they are
 * worked out: a session whose best estimated 1RM (or, with no reps, its top weight) beats every
 * session of that lift before it. A lift's first session is never a record: it is a start.
 * Worked out records are "best in what is kept": the coach keeps 180 days of a client's sets.
 */
export function recordsOf(sessions, range) {
  const out = []
  const recorded = sessions.some(s => Array.isArray(s.prs))
  if (recorded) {
    for (const s of inRange(sessions, range)) {
      for (const id of new Set(s.prs || [])) {
        const e = s.entries.find(x => x.id === String(id) && !x.machine) || s.entries.find(x => x.id === String(id))
        if (!e) continue
        const p = liftPoint(e.sets)
        if (!(p.top > 0)) continue
        out.push({ d: s.d, key: liftKey(e.id, e.machine), id: e.id, machine: e.machine, w: p.top, r: p.topReps, e1rm: p.e1rm })
      }
    }
  } else {
    const best = new Map()
    for (const s of sessions) {
      for (const e of s.entries) {
        const p = liftPoint(e.sets)
        if (!(p.top > 0)) continue
        const k = liftKey(e.id, e.machine)
        const score = p.e1rm || p.top
        const prev = best.get(k)
        if (prev != null && score > prev && s.d >= range.from && s.d <= range.to) {
          out.push({ d: s.d, key: k, id: e.id, machine: e.machine, w: p.top, r: p.topReps, e1rm: p.e1rm })
        }
        if (prev == null || score > prev) best.set(k, score)
      }
    }
  }
  return out.sort((a, b) => (a.d < b.d ? 1 : a.d > b.d ? -1 : 0))
}

/* ------------------------------------------------------------------- weeks -- */

/**
 * Sessions and volume per week over the range (the week starting on `ws`), every week there, the
 * empty ones too, so a gap shows. Past 26 weeks, per month. A session is a training day: two
 * workouts on one day are one session. Volume is weight × reps in the person's unit, the machine's
 * sets at their logged weight (both cables), so a week on the Vitruvian weighs what it was logged as.
 * { unit: 'week' | 'month', buckets: [{ key, from, sessions, volume }] }
 */
export function weeksOf(sessions, range, ws = 1) {
  const unit = range.days > 26 * 7 ? 'month' : 'week'
  const keyOf = iso => (unit === 'week' ? weekKey(iso, ws) : iso.slice(0, 7) + '-01')
  const buckets = [], byKey = new Map()
  for (let d = range.from; d <= range.to; d = addDays(d, unit === 'week' ? 7 : 1)) {
    const k = keyOf(d)
    if (!byKey.has(k)) { const b = { key: k, from: d, sessions: 0, volume: 0, days: new Set() }; byKey.set(k, b); buckets.push(b) }
  }
  // The last week may start after the last step: make sure today's week is there.
  const lastK = keyOf(range.to)
  if (!byKey.has(lastK)) { const b = { key: lastK, from: range.to, sessions: 0, volume: 0, days: new Set() }; byKey.set(lastK, b); buckets.push(b) }
  for (const s of inRange(sessions, range)) {
    const b = byKey.get(keyOf(s.d))
    if (!b) continue
    b.days.add(s.d)
    for (const e of s.entries) for (const x of e.sets) if (x.w > 0 && x.r > 0) b.volume += x.w * (e.machine ? 2 : 1) * x.r
  }
  return { unit, buckets: buckets.map(({ days, ...b }) => ({ ...b, sessions: days.size, volume: Math.round(b.volume) })) }
}

/* ----------------------------------------------------------------- summary -- */

/** Training days in the `n` days up to `today`, both ends included. */
export const daysTrained = (sessions, today, n) => {
  const from = addDays(today, -(n - 1))
  return new Set(sessions.filter(s => s.d >= from && s.d <= today).map(s => s.d)).size
}

/**
 * Weeks in a row with at least one session, back from this week (this week not counted against
 * them while it is still going: an empty week so far starts the count from last week).
 */
export function streakOf(sessions, today, ws = 1) {
  const weeks = new Set(sessions.map(s => weekKey(s.d, ws)))
  let k = weekKey(today, ws)
  if (!weeks.has(k)) k = addDays(k, -7)
  let n = 0
  while (weeks.has(k)) { n++; k = addDays(k, -7) }
  return n
}

/**
 * Everything the Progress tab and the report draw, for one range:
 *   sessions  from one of the adapters above        planned   training days a week (null: no plan known)
 *   streak    weeks in a row, when the source has it (a member's key numbers), else worked out here;
 *             `false` leaves it out (a member who does not share key numbers)
 *   bodyweight [{ d, w }] in the person's unit, when shared and logged
 */
export function progressModel({ sessions = [], range: key = '12w', today, ws = 1, planned = null, streak, bodyweight = null }) {
  const range = rangeOf(key, today, sessions)
  const lifts = liftsOf(sessions, range)
  const weeks = weeksOf(sessions, range, ws)
  const bw = Array.isArray(bodyweight)
    ? bodyweight.filter(e => isMap(e) && isDay(e.d) && num(e.w) > 0 && e.d >= range.from && e.d <= range.to)
      .sort((a, b) => (a.d < b.d ? -1 : 1)).map(e => ({ d: e.d, t: noon(e.d), y: num(e.w) }))
    : null
  const inR = inRange(sessions, range)
  return {
    range,
    sessions: inR.length,
    trainingDays: new Set(inR.map(s => s.d)).size,
    last4: daysTrained(sessions, today, 28),
    last12: daysTrained(sessions, today, 84),
    planned: num(planned) > 0 ? num(planned) : null,
    streak: streak === false ? null : num(streak) != null ? num(streak) : streakOf(sessions, today, ws),
    lastDay: sessions.length ? sessions[sessions.length - 1].d : null,
    lifts: lifts.filter(l => l.n > 0),
    headline: headlineOf(lifts.filter(l => l.n > 0)),
    weeks,
    records: recordsOf(sessions, range),
    bodyweight: bw && bw.length ? { points: bw, change: bw.length > 1 ? round1(bw[bw.length - 1].y - bw[0].y) : null } : null,
  }
}

/** Training days a week a plan asks for: the weekdays that carry a routine ({ "1": id, ... } or { 1: [ids] }). */
export function plannedDays(week) {
  if (!isMap(week)) return null
  const n = Object.values(week).filter(v => (Array.isArray(v) ? v.length > 0 : v != null && v !== '')).length
  return n || null
}
