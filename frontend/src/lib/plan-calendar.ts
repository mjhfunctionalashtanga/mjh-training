// The training calendar (MJH Training fork, owner 2026-12-18, after the Yoga Club app's practice
// calendar): what each day holds, done, planned, missed or nothing, for a Week, a Month or a Quarter.
//
// ONE SOURCE FOR TODAY. Today is exactly what Home's today row offers (effectiveRoutineIds): the
// override for the day, the loop's next session, the weekday's routines. The calendar adds only a
// look ahead: the loop's sessions still to do laid on the days after, one a day, a day's own plan
// and a day off taking their day, a session pinned to a day on it (S.dayPlan, queue.js), and the
// weekday routines that ride along. A program of steps (lib/step-programs.ts) is the loop, laid on
// its train days, round after round; a loop of your own without a program shows its round only.
//
// MISSED IS SOFT. Only a past day that had its own plan (a routine put on that date) and no workout
// and no note says missed. A standing weekday pattern never paints weeks of red behind you.
import { effectiveRoutineIds } from './history.js'
import { queueOf, queueRemaining, queueNext } from './queue.js'
import { sequenceOf, isSimpleSequence, segmentAt, rotationIds, REST } from './rotation.js'
import { isoOf, todayISO } from './format.js'
import { dayNoteOf } from './day-notes.js'
import { runningProgram } from './step-programs.ts'
import { offProgram } from './program-status.ts'
import type { PState } from './step-programs.ts'

export interface DayWorkout { id: string; name: string; workout: Record<string, unknown>; /** Done while a program ran, and not one of its steps (lib/program-status.ts). */ off?: boolean }
export interface PlannedItem {
  routineId: string
  name: string
  /** 'today' (Home's answer), 'loop' (the loop or program), 'week' (a weekday's routine), 'day' (planned on this date). */
  from: 'today' | 'loop' | 'week' | 'day'
  step?: { programId: string; stepId: string; index: number; label: string }
}
export interface DayInfo {
  iso: string
  done: DayWorkout[]
  planned: PlannedItem[]
  state: 'done' | 'planned' | 'missed' | 'rest' | 'none'
  today: boolean
  noted: boolean
}
type CState = PState & { workouts?: unknown; dayPlan?: unknown; week?: unknown; queue?: unknown; rotation?: unknown }

const isMap = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v)
export const addDays = (iso: string, n: number) => { const d = new Date(iso + 'T12:00:00'); d.setDate(d.getDate() + n); return isoOf(d) as string }
const weekday = (iso: string) => new Date(iso + 'T12:00:00').getDay()
/** The days from `from` to `to`, both in. */
export function daysBetween(from: string, to: string): string[] {
  const out: string[] = []
  for (let d = from; d <= to && out.length < 400; d = addDays(d, 1)) out.push(d)
  return out
}

/**
 * Where the loop's sessions fall from tomorrow (or from the day its pass starts) up to `to`:
 * `{ [iso]: routineId }`. Today's own session is left to Home's answer.
 */
export function loopAhead(S: CState, today: string, to: string): Record<string, string> {
  const out: Record<string, string> = {}
  const q = queueOf(S)
  if (!q) return out
  const plan = (isMap(S.dayPlan) ? S.dayPlan : {}) as Record<string, string>
  const remaining: string[] = queueRemaining(S, today)
  const pins = new Map<string, string>()
  for (const [iso, id] of Object.entries(plan)) if (iso > today && remaining.includes(id)) pins.set(iso, id)
  const pinned = new Set(pins.values())
  const floating = remaining.filter(id => !pinned.has(id))
  const start = q.startsOn > today ? q.startsOn : addDays(today, 1)
  // Today's session (when the pass runs today) is today's, not tomorrow's.
  if (q.startsOn <= today) {
    const now = queueNext(S, today, today)
    const at = floating.indexOf(now)
    if (at >= 0) floating.splice(at, 1)
  }
  const run = runningProgram(S)
  const days = run?.program.trainDays?.length ? new Set(run.program.trainDays) : null
  // A program goes on round after round; a loop of your own shows the round it is in.
  const rotation = isMap(S.rotation) ? S.rotation : null
  const managed = !!rotation && q.rotationId === rotation.id
  const seq: string[] = run && managed ? sequenceOf(S) : []
  const looped = seq.length > 0 && !isSimpleSequence(seq)
  let k = looped ? segmentAt(seq, typeof rotation?.at === 'number' ? rotation.at : 0)?.next ?? 0 : 0
  const nextOfRound = (): string | null => {
    if (!seq.length) return null
    if (!looped) { const ids: string[] = rotationIds(S); const id = ids[k % ids.length] ?? null; k++; return id }
    const id = seq[k % seq.length] ?? null
    k++
    return id
  }
  for (let d = start; d <= to; d = addDays(d, 1)) {
    if (pins.has(d)) { out[d] = pins.get(d)!; continue }
    if (plan[d] !== undefined) continue
    if (days && !days.has(weekday(d))) continue
    const id = floating.length ? floating.shift()! : nextOfRound()
    // Nothing left to lay: only a session pinned further on is still to come.
    if (!id) { if (!seq.length && ![...pins.keys()].some(p => p > d)) break; continue }
    if (id === REST) continue
    out[d] = id
  }
  return out
}

/** Every day from `from` to `to`: what was done, what is planned, and how the day reads. */
export function calendarRange(S: CState, from: string, to: string, today = todayISO()): Record<string, DayInfo> {
  const routines = Array.isArray(S.routines) ? S.routines : []
  const nameOf = (id: string) => String(routines.find(r => r.id === id)?.name ?? '')
  const has = (id: string) => routines.some(r => r.id === id)
  const plan = (isMap(S.dayPlan) ? S.dayPlan : {}) as Record<string, string>
  const week = (isMap(S.week) ? S.week : {}) as Record<string, unknown>
  const q = queueOf(S)
  const byDay = new Map<string, DayWorkout[]>()
  for (const w of Array.isArray(S.workouts) ? S.workouts : []) {
    if (!isMap(w) || typeof w.d !== 'string' || w.d < from || w.d > to) continue
    const list = byDay.get(w.d) || []
    const off = offProgram(S, w)
    list.push({ id: String(w.id ?? w.start ?? list.length), name: String(w.name || ''), workout: w, ...(off ? { off } : {}) })
    byDay.set(w.d, list)
  }
  const ahead = to > today ? loopAhead(S, today, to) : {}
  const run = runningProgram(S)
  const stepFor = (rid: string) => {
    if (!run) return undefined
    const index = run.program.steps.findIndex(s => s.versions.some(v => v.routineId === rid))
    const step = run.program.steps[index]
    if (!step) return undefined
    return { programId: run.program.id, stepId: step.id, index, label: step.versions.find(v => v.routineId === rid)?.label ?? '' }
  }
  const item = (routineId: string, from: PlannedItem['from']): PlannedItem => {
    const step = stepFor(routineId)
    return { routineId, name: nameOf(routineId), from, ...(step ? { step } : {}) }
  }
  const out: Record<string, DayInfo> = {}
  for (const iso of daysBetween(from, to)) {
    const done = byDay.get(iso) || []
    const ov = plan[iso]
    let planned: PlannedItem[] = []
    let rest = false
    if (iso === today) planned = (effectiveRoutineIds(S, iso, today) as string[]).map(id => item(id, 'today'))
    else if (iso < today) { if (ov && ov !== REST && has(ov) && !(q && q.ids.includes(ov))) planned = [item(ov, 'day')] }
    else if (ov === REST) rest = true
    else {
      if (ov && has(ov) && !ahead[iso]) planned.push(item(ov, 'day'))
      if (ahead[iso]) planned.push(item(ahead[iso]!, 'loop'))
      if (!(ov && has(ov))) {
        const ids = ([] as unknown[]).concat(week[String(weekday(iso))] ?? []).filter((id): id is string => typeof id === 'string' && has(id))
        for (const id of ids) if (!(q && q.ids.includes(id)) && !planned.some(p => p.routineId === id)) planned.push(item(id, 'week'))
      }
    }
    const noted = dayNoteOf(S, iso) != null
    const state: DayInfo['state'] = done.length ? 'done'
      : planned.length ? (iso < today ? (noted ? 'none' : 'missed') : 'planned')
      : rest ? 'rest' : 'none'
    out[iso] = { iso, done, planned, state, today: iso === today, noted }
  }
  return out
}

const routineIdsOf = (w: Record<string, unknown>): string[] => (Array.isArray(w.routineIds) ? w.routineIds.map(String) : w.routineId != null ? [String(w.routineId)] : [])
const isQueued = (S: CState, id: string) => !!queueOf(S)?.ids.includes(id)

/** The next day from `today` with something planned still to do: `{ iso, items }`, or null. */
export function nextPlanned(S: CState, today = todayISO(), horizon = 28): { iso: string; items: PlannedItem[] } | null {
  const cal = calendarRange(S, today, addDays(today, horizon), today)
  for (const iso of Object.keys(cal).sort()) {
    const d = cal[iso]!
    // Today: what is still to do (the loop only ever names a session not done yet).
    const trained = new Set(d.done.flatMap(w => routineIdsOf(w.workout)))
    const items = iso === today ? d.planned.filter(p => p.from === 'today' && isQueued(S, p.routineId) ? true : !trained.has(p.routineId)) : d.planned
    if (items.length) return { iso, items }
  }
  return null
}

/** The calendar's ranges: a week from its first day, a month's grid (whole weeks), a quarter's three months. */
export function weekStartFor(iso: string, ws = 1) {
  const d = new Date(iso + 'T12:00:00')
  d.setDate(d.getDate() - ((d.getDay() - ws + 7) % 7))
  return isoOf(d) as string
}
export function monthGrid(year: number, month: number, ws = 1): string[] {
  const first = isoOf(new Date(year, month, 1, 12)) as string
  const last = isoOf(new Date(year, month + 1, 0, 12)) as string
  const a = weekStartFor(first, ws)
  const b = addDays(weekStartFor(last, ws), 6)
  return daysBetween(a, b)
}

/**
 * A client's calendar, read-only (Coaching): the days they trained (`done`, sessions or workouts
 * with a day `d` and a name: S.coachLog days, or an account's workouts) and their weekdays on the
 * roster from today on (`days`: { getDay(): routineId }). Nothing is projected behind today, so
 * nothing reads missed.
 */
export function memberRange(
  { done = [], days = {}, routines = [] }: { done?: { d?: unknown; name?: unknown; id?: unknown }[]; days?: Record<string, string>; routines?: { id: string; name?: unknown }[] },
  from: string, to: string, today = todayISO(),
): Record<string, DayInfo> {
  const out: Record<string, DayInfo> = {}
  for (const iso of daysBetween(from, to)) {
    const did = done.filter(w => w && w.d === iso).map((w, i) => ({ id: String(w.id ?? iso + i), name: String(w.name || ''), workout: w as Record<string, unknown> }))
    const rid = iso >= today ? days[String(weekday(iso))] : undefined
    const rt = rid ? routines.find(r => r.id === rid) : undefined
    const planned: PlannedItem[] = rt && !did.length ? [{ routineId: rt.id, name: String(rt.name ?? ''), from: 'week' }] : []
    out[iso] = { iso, done: did, planned, state: did.length ? 'done' : planned.length ? 'planned' : 'none', today: iso === today, noted: false }
  }
  return out
}
