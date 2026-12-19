// A person's weight on the Vitruvian, preloaded from what they really lifted and built on (MJH
// Training fork, owner 2026-12-18: "It would be cool if the user's real weights could be pre loaded
// and built on", "unlike Echo, which doesn't require a weight, but TUT, Old School, Pump are
// helpful"). docs/dev/vitruvian.md, "Real weights, built on".
//
// Pure: the trainer screen (views/VitruvianTrainer.jsx choiceFor) hands in one person's past sets of
// the exercise, from wherever they are kept:
//   me                 S.workouts, the rows marked as done on a Vitruvian (`vit`)       setsFromWorkouts
//   a roster member    S.coachLog[their roster id] (lib/coach-log.js)                    setsFromCoachLog
//   a linked member    GET /api/trainer/tv/members `workouts` lines (top weight only)    setsFromLines
// and gets back what to show and load: { last, todayKg, kind, source }.
//
// Weight modes only (Old School, Pump, TUT, TUT Beast, Eccentric): Echo sets no weight, so Echo sets
// are never read as a weight, and an Echo exercise is not progressed (lastEcho keeps its level and
// eccentric % instead). Sets of the same mode family count: TUT and TUT Beast are one family, every
// other mode its own (a TUT load says little about an Old School one).
//
// Precedence (the rule, also in the doc):
//   1. The last lifted, built on, when it is newer than the routine slot's last save, or the slot's
//      save time is unknown (a member's routine comes without one), or the slot holds the same weight.
//   2. The routine slot's saved weight when it was saved after the last session and differs from it:
//      a coach who typed a new weight into the slot (or tapped "Save … weights") meant it. Shown as is.
//   3. The slot's weight when nothing was lifted; else 5 kg.
//   A linked member's top weights carry no mode (they may be from other kit): their slot comes first.
//   The save time is passed only for a slot that is the person's own (not a class's).
// The cap (the machine's most per cable) clamps whatever comes out; `capped` says so.
//
// Built on: the app's own progression engine (lib/progression.js nextPrescription) over the
// person's sessions of this exercise, one session per day, in kg (or lb) PER CABLE, its step half the
// app's step for the exercise (or the slot's own `inc`) on the machine's grid: 0.5 kg, or whole
// pounds for an lb lifter. The rule is the slot's (`prog`), else the routine's, else the profile's
// default (linear unless changed in Settings). So: every set at its rep target, up a step; a miss,
// the same weight; misses in a row (three under linear), a deload.

import { nextPrescription } from './progression.js'
import { defaultIncrement } from './exercises.js'

export type Unit = 'kg' | 'lb'
const KG_PER_LB = 0.45359237
const DEFAULT_KG = 5
const MIN_KG = 0.5
/** How many past sessions the engine reads: enough for a stall count, small enough to be quick. */
export const SESSIONS_READ = 8

/** One past set of the exercise, as the trainer reads it. `kgPerCable` null: no weight (Echo). */
export interface LiftedSet {
  /** The day (YYYY-MM-DD): a day's sets are one session. */
  d: string
  /** When, ms (the workout's end or start; noon of the day when unknown). */
  at: number
  kgPerCable: number | null
  /** Working reps done; null when the source does not say (a linked member's top weight). */
  reps: number | null
  /** The set's rep target, from its machine settings; null when unknown. */
  target: number | null
  /** The machine mode; null when the source does not say. */
  mode: string | null
  echoLevel?: string
  eccentricPct?: number
}

export interface WeightPlan {
  /** The newest session in this mode family: its top kg per cable and the reps done at it. */
  last: { d: string, kgPerCable: number, reps: number | null } | null
  /** What loads: kg per cable, on the person's grid, never above the cap. */
  todayKg: number
  /** up / hold / deload: the engine's call on the last session; slot: the routine's saved weight; first: nothing lifted. */
  kind: 'up' | 'hold' | 'deload' | 'slot' | 'first'
  source: 'lifted' | 'slot' | 'default'
  /** The weight was held lower by the cap. */
  capped: boolean
}

const isMap = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v)
const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null)
const isDay = (d: unknown): d is string => typeof d === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(d)
const noon = (d: string): number => Date.parse(d + 'T12:00:00Z')

/** Whether a mode carries a set weight (every mode the shape knows but Echo). */
export const isWeightMode = (mode: unknown): boolean => typeof mode === 'string' && mode !== 'echo' && mode !== ''
/** The family a mode's weights are read in: TUT and TUT Beast together, every other mode alone. */
export const modeFamily = (mode: unknown): string | null => (!isWeightMode(mode) ? null : mode === 'tutBeast' ? 'tut' : String(mode))

/** A logged weight (both cables, in `from`) as kg per cable. */
const perCableKg = (w: number, from: Unit): number => (from === 'lb' ? w * KG_PER_LB : w) / 2

/** The machine settings a set row carries (`vit` on your own, `vitruvian` on one sent or kept). */
const settingsOf = (row: Record<string, unknown>, entry?: Record<string, unknown>): Record<string, unknown> | null =>
  (isMap(row.vit) ? row.vit : isMap(row.vitruvian) ? row.vitruvian : entry && isMap(entry.vitruvian) ? entry.vitruvian : null)

function setOf(row: Record<string, unknown>, settings: Record<string, unknown> | null, d: string, at: number, unit: Unit): LiftedSet | null {
  if (row.done === false || row.phase === 'warmup' || row.warmup === true) return null
  const mode = settings && typeof settings.mode === 'string' ? settings.mode : null
  const w = num(row.w) ?? 0
  const r = num(row.r)
  const target = settings ? num(settings.reps) : null
  if (mode === 'echo') {
    const level = typeof settings?.echoLevel === 'string' ? settings.echoLevel : undefined
    const ecc = num(settings?.eccentricPct)
    return { d, at, kgPerCable: null, reps: r, target, mode, ...(level ? { echoLevel: level } : {}), ...(ecc !== null ? { eccentricPct: ecc } : {}) }
  }
  if (!(w > 0)) return null
  return { d, at, kgPerCable: perCableKg(w, unit), reps: r, target, mode }
}

/**
 * Your own sets of `exId` done on a Vitruvian (rows marked `src: 'vitruvian'` with their settings),
 * from S.workouts in `unit` (the profile's). Rows from other kit (a gym's cable stack) are left out:
 * their weight is not the machine's.
 */
export function setsFromWorkouts(workouts: unknown, exId: string, unit: Unit): LiftedSet[] {
  const out: LiftedSet[] = []
  if (!Array.isArray(workouts)) return out
  for (const w of workouts) {
    if (!isMap(w) || !isDay(w.d) || !Array.isArray(w.entries)) continue
    const at = num(w.end) || num(w.start) || noon(w.d)
    for (const e of w.entries) {
      if (!isMap(e) || String(e.id) !== String(exId) || !Array.isArray(e.sets)) continue
      for (const s of e.sets) {
        if (!isMap(s) || s.src !== 'vitruvian') continue
        const x = setOf(s, settingsOf(s, e), w.d, at, unit)
        if (x) out.push(x)
      }
    }
  }
  return out
}

/**
 * A roster member's kept sets of `exId` (lib/coach-log.js: days with their unit, an exercise's
 * machine settings once per entry). Only the sets the machine ran (`src: 'vitruvian'`): a ticked
 * station has none of its settings.
 */
export function setsFromCoachLog(days: unknown, exId: string): LiftedSet[] {
  const out: LiftedSet[] = []
  if (!Array.isArray(days)) return out
  for (const day of days) {
    if (!isMap(day) || !isDay(day.d) || !Array.isArray(day.entries)) continue
    const unit: Unit = day.unit === 'lb' ? 'lb' : 'kg'
    const at = num(day.end) || num(day.start) || noon(day.d)
    for (const e of day.entries) {
      if (!isMap(e) || String(e.id) !== String(exId) || !Array.isArray(e.sets)) continue
      for (const s of e.sets) {
        if (!isMap(s) || s.src !== 'vitruvian') continue
        const x = setOf(s, settingsOf(s, e), day.d, at, unit)
        if (x) out.push(x)
      }
    }
  }
  return out
}

/**
 * A linked member's workout lines (GET /api/trainer/tv/members `workouts`): the top weight of each
 * exercise only, no reps and no mode. Each is one set of unknown reps, so the plan holds it (the
 * engine cannot tell a hit from a miss without reps).
 */
export function setsFromLines(lines: unknown, exId: string, unit: Unit): LiftedSet[] {
  const out: LiftedSet[] = []
  if (!Array.isArray(lines)) return out
  for (const w of lines) {
    if (!isMap(w) || !isDay(w.d) || !Array.isArray(w.exercises)) continue
    const hit = w.exercises.find(e => isMap(e) && String(e.id) === String(exId)) as Record<string, unknown> | undefined
    const top = hit ? num(hit.topW) : null
    if (top && top > 0) out.push({ d: w.d, at: num(w.end) || num(w.start) || noon(w.d), kgPerCable: perCableKg(top, unit), reps: null, target: null, mode: null })
  }
  return out
}

/** The newest Echo settings among the sets (level and eccentric %), or null. */
export function lastEcho(sets: LiftedSet[]): { echoLevel: string, eccentricPct: number } | null {
  let best: LiftedSet | null = null
  for (const s of sets) if (s.mode === 'echo' && s.echoLevel && s.eccentricPct != null && (!best || s.at >= best.at)) best = s
  return best ? { echoLevel: best.echoLevel as string, eccentricPct: best.eccentricPct as number } : null
}

/** kg per cable on the person's grid, floored: 0.5 kg, or a whole pound for an lb lifter. */
export function onGrid(kg: number, unit: Unit): number {
  if (!Number.isFinite(kg) || kg <= 0) return MIN_KG
  if (unit === 'lb') {
    const lb = Math.max(1, Math.floor(kg / KG_PER_LB + 1e-3))
    return lb * KG_PER_LB
  }
  return Math.max(MIN_KG, Math.floor(kg * 2 + 1e-6) / 2)
}

/** The engine's step per cable, in the person's unit: half the exercise's step (or the slot's `inc`), floored to the grid, one grid step at least. */
export function stepPerCable(exId: string, unit: Unit, inc?: number | null): number {
  const total = typeof inc === 'number' && inc > 0 ? inc : defaultIncrement(exId, unit)
  const grid = unit === 'lb' ? 1 : 0.5
  return Math.max(grid, Math.floor(total / 2 / grid + 1e-9) * grid)
}

export interface PlanInput {
  exId: string
  /** Today's mode: only its family's sets count. Echo: not planned (call lastEcho). */
  mode: string
  sets: LiftedSet[]
  unit: Unit
  /** The routine slot's saved kg per cable, if any. */
  slotKg?: number | null
  /** When the slot was last saved (ms), if known: the routine's `_f.ex` or `_ts`. */
  slotSavedAt?: number | null
  /** The slot (its `sets`, `reps`, `prog`, `inc`) and the routine's rule. */
  slot?: { sets?: number, reps?: number, repsMin?: number, prog?: string, inc?: number } | null
  routineProg?: string | null
  /** The profile's default rule (S.progDefault). */
  progDefault?: string | null
  /** The most kg per cable this person's set may carry (machine.capFor). */
  cap: number
}

const toUnit = (kg: number, unit: Unit): number => (unit === 'lb' ? kg / KG_PER_LB : kg)
const fromUnit = (v: number, unit: Unit): number => (unit === 'lb' ? v * KG_PER_LB : v)

/** Today's weight for one person (see the top of this file). */
export function planWeight(o: PlanInput): WeightPlan {
  const cap = Math.max(MIN_KG, Number(o.cap) || MIN_KG)
  const fam = modeFamily(o.mode)
  const slotKg = typeof o.slotKg === 'number' && o.slotKg > 0 ? o.slotKg : null
  const finish = (kg: number, kind: WeightPlan['kind'], source: WeightPlan['source'], last: WeightPlan['last']): WeightPlan => {
    const g = onGrid(kg, o.unit)
    const capG = onGrid(cap + 1e-9, o.unit)
    return { last, todayKg: Math.min(g, capG), kind, source, capped: g > capG + 1e-9 }
  }
  const sets = fam ? o.sets.filter(s => s.kgPerCable != null && s.kgPerCable > 0 && (s.mode === null || modeFamily(s.mode) === fam)) : []
  // One session per day, oldest first; only the newest few.
  const byDay = new Map<string, LiftedSet[]>()
  for (const s of [...sets].sort((a, b) => a.at - b.at)) {
    const list = byDay.get(s.d)
    if (list) list.push(s); else byDay.set(s.d, [s])
  }
  const days = [...byDay.entries()].sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0)).slice(-SESSIONS_READ)
  const newest = days[days.length - 1]
  if (!newest) return slotKg ? finish(slotKg, 'slot', 'slot', null) : finish(DEFAULT_KG, 'first', 'default', null)

  const lastSets = newest[1]
  const topKg = Math.max(...lastSets.map(s => s.kgPerCable as number))
  const atTop = lastSets.filter(s => (s.kgPerCable as number) >= topKg - 1e-6 && s.reps != null).map(s => s.reps as number)
  const last = { d: newest[0], kgPerCable: onGrid(topKg + 1e-6, o.unit), reps: atTop.length ? Math.max(...atTop) : null }
  const lastAt = Math.max(...lastSets.map(s => s.at))

  // The slot saved after that session, with another weight: the coach's word.
  const savedAt = typeof o.slotSavedAt === 'number' && o.slotSavedAt > 0 ? o.slotSavedAt : null
  // Compared on the slot's own 0.5 kg grid: whole pounds are saved as the nearest 0.5 kg.
  if (slotKg && savedAt && savedAt > lastAt && Math.abs(slotKg - Math.round(last.kgPerCable * 2) / 2) > 0.01) return finish(slotKg, 'slot', 'slot', last)

  // A source that cannot say it was the machine (a linked member's top weight may be a gym's cable
  // stack): their own slot first, as before; else the weight as last lifted.
  if (slotKg && lastSets.every(s => s.mode === null)) return finish(slotKg, 'slot', 'slot', last)
  // Reps unknown (a linked member's line): the weight as last lifted.
  if (lastSets.some(s => s.reps == null)) return finish(last.kgPerCable, 'hold', 'lifted', last)

  // The engine, per cable in the person's unit.
  const step = stepPerCable(o.exId, o.unit, o.slot?.inc)
  const workouts = days.map(([d, list]) => {
    const targets = list.map(s => s.target).filter((x): x is number => typeof x === 'number' && x > 0)
    const reps = targets.length ? targets[targets.length - 1] as number : (o.slot?.reps || Math.max(...list.map(s => s.reps as number)))
    return {
      d, start: Math.min(...list.map(s => s.at)), end: Math.max(...list.map(s => s.at)),
      entries: [{ id: o.exId, target: { sets: list.length, reps }, sets: list.map(s => ({ w: Math.round(toUnit(s.kgPerCable as number, o.unit) * 1000) / 1000, r: s.reps as number, done: true })) }],
    }
  })
  const lastReps = workouts[workouts.length - 1]?.entries[0]?.target.reps ?? o.slot?.reps ?? 10
  const cfg = { id: o.exId, reps: o.slot?.reps || lastReps, inc: step, ...(o.slot?.prog ? { prog: o.slot.prog } : {}), ...(o.slot?.repsMin ? { repsMin: o.slot.repsMin } : {}) }
  let p: { kind?: string, weight?: number } | null = null
  try {
    p = nextPrescription({ unit: o.unit, workouts, ...(o.progDefault ? { progDefault: o.progDefault } : {}) }, cfg, o.routineProg ? { prog: o.routineProg } : null) as { kind?: string, weight?: number }
  } catch { p = null }
  const w = p && typeof p.weight === 'number' && p.weight > 0 ? fromUnit(p.weight, o.unit) : null
  if (!p || w === null || (p.kind !== 'up' && p.kind !== 'deload')) return finish(last.kgPerCable, 'hold', 'lifted', last)
  // Up never floors back onto the same weight; a deload never lands above it.
  let kg = onGrid(w + 1e-6, o.unit)
  if (p.kind === 'up' && kg <= last.kgPerCable + 1e-6) kg = last.kgPerCable + fromUnit(step, o.unit)
  if (p.kind === 'deload' && kg >= last.kgPerCable - 1e-6) kg = Math.max(MIN_KG, last.kgPerCable - fromUnit(step, o.unit))
  return finish(kg + 1e-6, p.kind, 'lifted', last)
}

/** The routine's last save of its slots (ms), when the store knows it: `_f.ex`, else `_ts`. */
export function slotSavedAtOf(routine: unknown): number | null {
  if (!isMap(routine)) return null
  const f = isMap(routine._f) ? num(routine._f.ex) : null
  return f || num(routine._ts) || null
}
