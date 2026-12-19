// Auto (MJH Training fork, owner 2026-12-12; docs/dev/vitruvian.md "Auto"): in a routine, a class or
// a shelf workout (Solo and Group) the app steps through the plan by itself, as the official
// Vitruvian app does. A set that ended normally moves on to the next step, the plan's rest counts
// down, then "Lift to start": the next set is sent only once the app sees the handles picked up
// (grab.ts). Pure: the chain as a reducer, and where each step's rest comes from.
//
//   off      nothing armed. The first set of a run is still a Start tap (Quick: "Lift to start",
//            armed once by 'lift-to-start', owner 2026-12-17); any set that ends
//            normally (delivered, reason 'complete') with a next step starts the chain again.
//   resting  the plan's rest, on a wall clock (`endsAt`), then `waiting` (or `tap`).
//   tap      the next turn is someone else (training together): their name shows, and only a
//            tap ("Arm for <Name>") goes on to `waiting`.
//   waiting  "Lift to start": the idle handle watch runs; a grab sends the step's frame (the
//            machine hook's voice-start path: every plan check, no 3-2-1, a "Go").
//
// Anything else ends it (`cancel`): STOP, space, Escape or voice "stop", leaving the trainer, a
// disconnect, the page hidden, an alarm or a refused start, a plan or exercise changed by hand. A
// cancelled chain is never resumed by itself.
import { cleanCircuit, stepAt, stepCount } from '../circuit.js'

export type AutoPhase = 'off' | 'resting' | 'tap' | 'waiting'
export interface AutoState {
  phase: AutoPhase
  /** resting: when the rest is over (wall clock, ms). */
  endsAt?: number
  /** resting: what comes after it. */
  then?: 'wait' | 'tap'
  /** tap (and a rest before one): who is up next, by name. */
  who?: string | null
}
export const AUTO_OFF: AutoState = Object.freeze({ phase: 'off' })

/** What follows a set: its rest, and whether the next turn needs a tap (a different person). */
export interface AutoNext { restSec: number, tap?: boolean, who?: string | null, classNext?: boolean }

export type AutoEvent =
  | { type: 'set-ended', at: number, normal: boolean, next: AutoNext | null }
  | { type: 'tick', at: number }
  | { type: 'skip-rest' }
  | { type: 'arm' }
  | { type: 'grab' }
  | { type: 'cancel' }
  /** Quick's first set (owner, 2026-12-17): "Lift to start" with no set before it, once. */
  | { type: 'lift-to-start', at: number }

/**
 * The shortest wait between a set's end and "Lift to start", whatever the plan's rest: the release
 * after a set may be sent again for about a second (session.ts watchRelease), and the handles need
 * a moment to settle at the bottom. The session also refuses to watch while a release may land.
 */
export const AUTO_MIN_GAP_MS = 2_000

/**
 * Only a set that ended on its own with the release delivered moves the chain on: its target
 * reached ('complete'), or the handles held still with at least one working rep in ('stall', filed
 * like a normal end). Never STOP ('user'), a fault, a timeout or a lost link.
 */
export const endedNormally = (r: { reason?: unknown, delivered?: unknown, working?: unknown } | null | undefined): boolean =>
  !!r && r.delivered === true && (r.reason === 'complete' || (r.reason === 'stall' && Number(r.working) >= 1))

export function autoStep(s: AutoState, ev: AutoEvent): AutoState {
  switch (ev.type) {
    case 'cancel': return AUTO_OFF
    case 'set-ended': {
      if (!ev.normal || !ev.next) return AUTO_OFF
      const who = ev.next.who ?? null
      // Someone else is up: no rest of yours to wait out, their tap arms it.
      if (ev.next.tap) return { phase: 'tap', who }
      const ms = Math.max(AUTO_MIN_GAP_MS, Math.max(0, Number(ev.next.restSec) || 0) * 1000)
      return { phase: 'resting', endsAt: ev.at + ms, then: 'wait', who }
    }
    case 'tick':
      if (s.phase === 'resting' && typeof s.endsAt === 'number' && ev.at >= s.endsAt) return s.then === 'tap' ? { phase: 'tap', who: s.who ?? null } : { phase: 'waiting', who: s.who ?? null }
      return s
    case 'skip-rest':
      return s.phase === 'resting' ? (s.then === 'tap' ? { phase: 'tap', who: s.who ?? null } : { phase: 'waiting', who: s.who ?? null }) : s
    case 'arm':
      return s.phase === 'tap' ? { phase: 'waiting', who: s.who ?? null } : s
    case 'grab':
      return s.phase === 'waiting' ? AUTO_OFF : s
    // Only from nothing armed; the same short gap as after a set, so the handles settle first.
    case 'lift-to-start':
      return s.phase === 'off' ? { phase: 'resting', endsAt: ev.at + AUTO_MIN_GAP_MS, then: 'wait', who: null } : s
    default: return s
  }
}

/** Whole seconds of rest left (0 when not resting). */
export const restLeft = (s: AutoState, now: number): number =>
  s.phase === 'resting' && typeof s.endsAt === 'number' ? Math.max(0, Math.ceil((s.endsAt - now) / 1000)) : 0

/** "0:45". */
export const fmtRest = (sec: number): string => `${Math.floor(sec / 60)}:${String(Math.max(0, sec) % 60).padStart(2, '0')}`

// ---------------------------------------------------------------------------------------------
// The plan's rest

interface Slot { id?: unknown, sg?: unknown, sgCircuit?: unknown, sgRest?: unknown, restSec?: unknown, restOff?: unknown }
interface RoutineLike { ex?: unknown }
interface PartLike { sg: string, slot: number, rounds?: number, superset?: { round: number } | null }

/**
 * The rest after one machine set of a class or shelf part, read from the circuit's own steps
 * (lib/circuit.js stepAt, with the group's `sgRest` as the round rest), so it is the rest the
 * workout's clock would run: a superset's set (A1 round 1) is followed by the rest steps after
 * that station in that round (the interval rest, the round rest, or `after` at the group's end).
 * A circuit part with stations runs one machine set per circuit here: the rest after its last
 * round (`after`). EMOM and AMRAP have no rest steps: 0.
 */
export function classPartRest(rt: RoutineLike | null | undefined, part: PartLike | null | undefined): number {
  const ex = Array.isArray(rt?.ex) ? (rt.ex as Slot[]) : []
  if (!part || !ex.length) return 0
  const idx: number[] = []
  ex.forEach((e, i) => { if (e && e.sg === part.sg) idx.push(i) })
  if (!idx.length) return 0
  const first = ex[idx[0] as number] as Slot
  const cfg0 = cleanCircuit(first.sgCircuit) as { mode: string, rounds?: number } | null
  if (!cfg0) return 0
  const roundRest = idx.map(i => Number((ex[i] as Slot).sgRest) || 0).find(v => v > 0) ?? 0
  const cfg = { ...cfg0, roundRest }
  const stations = idx.map(() => ({}))
  const n = stations.length
  const m = part.superset ? Math.max(0, idx.indexOf(part.slot)) : n - 1
  const r = part.superset ? Math.max(0, part.superset.round - 1) : Math.max(0, (cfg0.rounds ?? 1) - 1)
  const total = stepCount(cfg, n, stations)
  if (!Number.isFinite(total)) return 0
  for (let i = 1; i < total; i++) {
    const st = stepAt(cfg, stations, i) as { k: string, m: number, r: number } | null
    if (!st || st.k !== 'work' || st.m !== m || st.r !== r) continue
    let rest = 0
    for (let j = i + 1; j < total; j++) {
      const nx = stepAt(cfg, stations, j) as { k: string, sec: number | null } | null
      if (!nx || nx.k === 'work') break
      rest += Number(nx.sec) || 0
    }
    return rest
  }
  return 0
}

/**
 * The rest after a set of a Solo routine's slot, as the workout's rest timer reads it
 * (supersetFlow.js restSecFor): a superset's own rest (`sgRest`) for a slot in a group, else the
 * slot's `restSec`, 0 with "No timer" (`restOff`), else the profile's default.
 */
export function soloStepRest(rt: RoutineLike | null | undefined, slot: number, defaultRestSec: number): number {
  const ex = Array.isArray(rt?.ex) ? (rt.ex as Slot[]) : []
  const e = ex[slot]
  const fallback = Number(defaultRestSec) > 0 ? Number(defaultRestSec) : 0
  if (!e) return fallback
  if (typeof e.sg === 'string' && e.sg) {
    const group = ex.filter(x => x && x.sg === e.sg)
    const sgRest = group.length > 1 ? group.map(x => Number(x.sgRest) || 0).find(v => v > 0) : undefined
    if (sgRest) return Math.round(sgRest)
  }
  if (e.restOff === true) return 0
  const own = Number(e.restSec)
  return own > 0 ? Math.round(own) : fallback
}

// ---------------------------------------------------------------------------------------------
// The switch: kept on this device, ON unless switched off (owner, 2026-12-12).

export const AUTO_KEY = 'mjh_vitruvian_auto_v1'
interface Store { getItem(k: string): string | null, setItem(k: string, v: string): void }
const store = (): Store | null => { try { return (globalThis as { localStorage?: Store }).localStorage ?? null } catch { return null } }
export function readAuto(s: Store | null = store()): boolean {
  try { return s?.getItem(AUTO_KEY) !== '0' } catch { return true }
}
export function writeAuto(on: boolean, s: Store | null = store()): void {
  try { s?.setItem(AUTO_KEY, on ? '1' : '0') } catch { /* for this visit */ }
}
