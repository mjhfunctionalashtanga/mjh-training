// The sets of a member with no account, kept on the coach's own profile (MJH Training fork, owner
// 2026-12-17). A client who trains in Train Together as a named guest used to lose every set. Now a
// guest who is a member on the coach's roster (S.coachPeople) has their sets kept here, under that
// person, never in the coach's own workouts: the coach's history, stats, records and streaks do not
// see them.
//
//   S.coachLog = { [roster person id]: [day, …] }   oldest day first
//   day = { d, unit, start, end, name, routineIds, entries: [{ id, vitruvian?, sets: [{ sid, w?, r | sec, done, src? }] }] }
//
// One day per person (not one row per set: a circuit session is dozens of sets), the machine's
// settings once per exercise, each set with its own id (`sid`, the id the trainer gave the set) so a
// set filed twice is kept once. Days older than KEEP_DAYS before the newest one go, and at most
// MAX_DAYS days are kept per person: a few months of sessions, a few hundred KB at the very most.
//
// When the person is later linked to a member account, "Move their sets to their account" sends
// them with POST /api/trainer/member/workouts (api/trainers/ops.js cleanLog takes the same entry
// and set shape), one workout per day, with an id worked out from the sets' own ids (a retry is the
// same workout, the server answers "duplicate").
//
// Sync: one plain setting, stamped and merged as a whole like S.coachPeople (lib/sync-merge.js; the
// server keeps a key an older app does not know, api/sync-stamps.js keepUnknown). Pure.

export const KEEP_DAYS = 180
export const MAX_DAYS = 120
const LB = 2.20462262
const isMap = v => !!v && typeof v === 'object' && !Array.isArray(v)
const num = v => (v != null && Number.isFinite(Number(v)) ? Number(v) : null)
const isDay = d => typeof d === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(d)

/** The log, cleaned: person ids to days that hold at least one set. Never throws. */
export function cleanCoachLog(v) {
  if (!isMap(v)) return {}
  const out = {}
  for (const [pid, list] of Object.entries(v)) {
    if (!pid || !Array.isArray(list)) continue
    const keep = list.filter(w => isMap(w) && isDay(w.d) && Array.isArray(w.entries)
      && w.entries.some(e => isMap(e) && e.id != null && Array.isArray(e.sets) && e.sets.length))
    if (keep.length) out[pid] = keep
  }
  return out
}

/** A weight from one unit to another, to a tenth. */
export function convertW(w, from, to) {
  const n = num(w)
  if (n == null) return w
  if (from === to) return n
  return Math.round((to === 'lb' ? n * LB : n / LB) * 10) / 10
}

const dayMs = d => Date.parse(d + 'T12:00:00Z')

/**
 * The log with the sets of `workout` added for `personId`: a workout as the trainer files one for
 * someone (lib/vitruvian remoteWorkoutOf, lib/machine-rotation stationWorkout: { id, d, start, end,
 * name, routineIds, entries }), its weights in `unit`. Into that person's day; a set whose id is
 * there already is not added again. Old days go (KEEP_DAYS, MAX_DAYS).
 */
export function withSet(log, personId, workout, unit = 'kg') {
  const all = cleanCoachLog(log)
  if (!personId || !isMap(workout) || !workout.id || !isDay(workout.d) || !Array.isArray(workout.entries)) return all
  const from = unit === 'lb' ? 'lb' : 'kg'
  const days = [...(all[personId] || [])]
  const at = days.findIndex(x => x.d === workout.d)
  const day = at >= 0 ? { ...days[at], routineIds: [...(days[at].routineIds || [])], entries: days[at].entries.map(e => ({ ...e, sets: [...e.sets] })) }
    : { d: workout.d, unit: from, start: 0, end: 0, name: String(workout.name || ''), routineIds: [], entries: [] }
  const sid0 = String(workout.id)
  if (day.entries.some(e => e.sets.some(s => s.sid === sid0 || String(s.sid || '').startsWith(sid0 + ':')))) return all
  const one = workout.entries.length === 1 && workout.entries[0]?.sets?.length === 1
  workout.entries.forEach((e, ei) => {
    if (!isMap(e) || e.id == null || !Array.isArray(e.sets)) return
    let entry = day.entries.find(x => x.id === String(e.id))
    if (!entry) { entry = { id: String(e.id), ...(isMap(e.vitruvian) ? { vitruvian: e.vitruvian } : {}), sets: [] }; day.entries.push(entry) }
    e.sets.forEach((s, si) => {
      if (!isMap(s)) return
      const { vitruvian: _v, w, ...rest } = s
      entry.sets.push({ sid: one ? sid0 : `${sid0}:${ei}.${si}`, ...rest, ...(w != null ? { w: convertW(w, from, day.unit) } : {}) })
    })
  })
  for (const r of workout.routineIds || []) if (!day.routineIds.includes(String(r))) day.routineIds.push(String(r))
  const st = num(workout.start), en = num(workout.end)
  if (st) day.start = day.start ? Math.min(day.start, st) : st
  if (en) day.end = Math.max(day.end || 0, en)
  if (at >= 0) days[at] = day; else days.push(day)
  days.sort((a, b) => (a.d < b.d ? -1 : a.d > b.d ? 1 : 0))
  const newest = dayMs(days[days.length - 1].d)
  all[personId] = days.filter(x => newest - dayMs(x.d) <= KEEP_DAYS * 86400000).slice(-MAX_DAYS)
  return all
}

/** The log without the sets in `sids` for `personId` (moved to their account). */
export function withoutSets(log, personId, sids) {
  const all = cleanCoachLog(log)
  const drop = new Set(sids)
  const days = (all[personId] || []).map(day => ({
    ...day, entries: day.entries.map(e => ({ ...e, sets: e.sets.filter(s => !drop.has(s.sid)) })).filter(e => e.sets.length),
  })).filter(day => day.entries.length)
  if (days.length) all[personId] = days; else delete all[personId]
  return all
}

/** How many sets are kept for `personId`. */
export const keptCount = (log, personId) => (cleanCoachLog(log)[personId] || []).reduce((n, d) => n + d.entries.reduce((m, e) => m + e.sets.length, 0), 0)

/**
 * The recent sets of one person for a short list, newest day first: [{ d, exId, sets, unit }], one
 * row per day and exercise, the sets in the order lifted. `limit` rows.
 */
export function recentRows(log, personId, limit = 8) {
  const days = [...(cleanCoachLog(log)[personId] || [])].reverse()
  const out = []
  for (const day of days) {
    for (const e of day.entries) {
      const sets = e.sets.filter(s => isMap(s) && s.done !== false && s.phase !== 'warmup').map(s => ({ w: num(s.w), r: num(s.r), sec: num(s.sec) }))
      if (sets.length) out.push({ d: day.d, exId: String(e.id), sets, unit: day.unit === 'lb' ? 'lb' : 'kg' })
      if (out.length >= limit) return out
    }
  }
  return out
}

const amount = s => (s.r != null ? String(s.r) : s.sec != null ? `${s.sec} s` : '')
const load = (w, unit) => (w != null && w > 0 ? `${Math.round(w * 10) / 10} ${unit}` : '')
/**
 * "3 × 10 × 40 kg" when every set is the same, else "10 × 40 kg, 8 × 42.5 kg"; sets without a
 * weight are "3 × 10" or "10, 8".
 */
export function setsText(row) {
  const s = row.sets
  if (!s.length) return ''
  const same = s.every(x => x.r === s[0].r && x.sec === s[0].sec && x.w === s[0].w)
  if (same) return [String(s.length), amount(s[0]), load(s[0].w, row.unit)].filter(Boolean).join(' × ')
  return s.map(x => [amount(x), load(x.w, row.unit)].filter(Boolean).join(' × ')).join(', ')
}

/** A short id from a string (FNV-1a, base 36): the same sets give the same workout id. */
function hashId(str) {
  let h = 0x811c9dc5
  for (let i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0 }
  return h.toString(36)
}

/**
 * What "Move their sets to their account" sends: one workout per day, weights in `toUnit` (the
 * member's own unit). [{ workout, sids }], `sids` the sets it holds (taken out of the log once the
 * server has it). Within the server's bounds: a day past 40 exercises or 50 sets of one exercise
 * goes as more than one workout; no set is ever left out.
 */
export function movePlan(log, personId, toUnit = 'kg') {
  const out = []
  for (const day of cleanCoachLog(log)[personId] || []) {
    const from = day.unit === 'lb' ? 'lb' : 'kg'
    let cur = null
    const flush = () => { if (cur && cur.entries.length) out.push(cur); cur = null }
    for (const e of day.entries) {
      for (const s of e.sets) {
        if (cur) {
          const have = cur.entries.find(x => x.id === String(e.id))
          if ((have && have.sets.length >= 50) || (!have && cur.entries.length >= 40)) flush()
        }
        if (!cur) cur = { day, entries: [], sids: [] }
        let entry = cur.entries.find(x => x.id === String(e.id))
        if (!entry) { entry = { id: String(e.id), ...(isMap(e.vitruvian) ? { vitruvian: e.vitruvian } : {}), sets: [] }; cur.entries.push(entry) }
        const { sid, w, ...rest } = s
        entry.sets.push({ ...rest, ...(w != null ? { w: convertW(w, from, toUnit) } : {}) })
        cur.sids.push(sid)
      }
    }
    flush()
  }
  return out.map(c => {
    const start = num(c.day.start) > 0 ? num(c.day.start) : undefined
    return {
      sids: c.sids,
      workout: {
        id: `cl_${c.day.d}_${hashId(c.sids.join(','))}`, d: c.day.d, ...(start ? { start, end: Math.max(start, num(c.day.end) || 0) } : {}),
        name: c.day.name || 'Workout', routineIds: (c.day.routineIds || []).slice(0, 4), entries: c.entries,
      },
    }
  })
}
