// "How?" for Pick for me (owner, 2026-12-18): Sets · Supersets · Circuits (AMRAP · EMOM · Timed) ·
// Free reign, chosen apart from "With" (No equipment · Vitruvian only · My presets, pick-for-me.ts).
// A workout redone in a format: 'sets' keeps the structure; 'free' builds nothing. Pure; the result uses the app's own shapes so the trainer, the circuit player and the
// Up next card read it as they read any routine:
//   superset   pairs share a superset tag `sg`, a name `sgName` and a rest after each pair `sgRest`
//              (lib/superset-meta.js, lib/supersetFlow.js restSecFor), the same sets on both
//   amrap      a clock group: every station carries `sgCircuit: { mode: 'amrap', cap }` (lib/circuit.js)
//   emom       a clock group: `sgCircuit: { mode: 'emom', every: 60, count }`, one station a minute
//   timed      a clock group: `sgCircuit: { mode: 'intervals', work: 40, rest: 20, rounds, after }`,
//              every station timed, `after` the break before the next block
// The warm-up (prescription.ts isWarmBlock) stays first and as it was. What does not fit the
// format's stations is left out and reported, main lifts kept first.
//
// Pairing for supersets: two exercises that do not compete (`competes`): not the same family of
// movement, not the same main muscle, and neither's main muscle a helper of the other's (a bench
// press and a triceps extension compete; a squat and a deadlift do). Best first: push with pull,
// then upper body with lower body, then anything with core; a main lift takes an accessory before
// another main lift.
import { blocksOf } from './routine-tags.js'
import { MAIN_PATTERNS, isMachineSlot, type Family, type Movement } from './movement-model.ts'
import { isWarmBlock, type Slot } from './prescription.ts'

export const HOWS = ['sets', 'superset', 'amrap', 'emom', 'timed', 'free'] as const
export type How = (typeof HOWS)[number]
/** The words a variant's name carries ('sets': none, it is the workout as it is built). */
export const HOW_LABEL: Readonly<Record<How, string>> = Object.freeze({
  sets: '', superset: 'Supersets', amrap: 'AMRAP', emom: 'EMOM', timed: 'Timed', free: 'Free reign',
})
/** A `how` as given, or 'sets' (anything else, 'regular' the earlier word included). */
export function cleanHow(v: unknown): How {
  return typeof v === 'string' && (HOWS as readonly string[]).includes(v) ? v as How : 'sets'
}

export interface Formatted {
  ex: Slot[]
  /** For each slot of `ex`, its index in the slots given. */
  from: number[]
  /** Exercise ids left out: more stations than the format holds. */
  dropped: string[]
}

type MoveOf = (s: Slot) => Movement | null
interface Block { sg: string | null, name: string, slots: Slot[], idx: number[] }

const UPPER = new Set<Family>(['push', 'pull', 'arms', 'shoulders'])
const LOWER = new Set<Family>(['knee', 'hip'])
const num = (v: unknown): number => { const n = Number(v); return Number.isFinite(n) && n > 0 ? n : 0 }

/** Two exercises that tire the same muscles: never one superset. */
export function competes(a: Movement, b: Movement): boolean {
  if (a.family === b.family) return true
  if (a.target && a.target === b.target) return true
  if (a.target && b.secondary.includes(a.target)) return true
  if (b.target && a.secondary.includes(b.target)) return true
  // Two big lower-body lifts (a squat and a hip thrust) both load the legs and back.
  if (LOWER.has(a.family) && LOWER.has(b.family) && MAIN_PATTERNS.has(a.pattern) && MAIN_PATTERNS.has(b.pattern)) return true
  return false
}

/** How good a pair is (higher better), or 0 for no pair. */
export function pairScore(a: Movement, b: Movement): number {
  if (competes(a, b)) return 0
  const no = (m: Movement) => m.family === 'conditioning' || m.family === 'mobility' || m.family === 'unknown'
  if (no(a) || no(b)) return 0
  const fam = [a.family, b.family].sort().join('+')
  let s = fam === 'pull+push' ? 3 : (UPPER.has(a.family) && LOWER.has(b.family)) || (LOWER.has(a.family) && UPPER.has(b.family)) ? 2 : 1
  // A main lift with an accessory before two main lifts.
  if (MAIN_PATTERNS.has(a.pattern) !== MAIN_PATTERNS.has(b.pattern)) s += 0.5
  return s
}

/** The leading warm-up slots and the rest, flat (their groups taken off). */
function split(ex: readonly Slot[], moveOf: MoveOf): { warm: number[], work: number[] } {
  const blocks = blocksOf({ ex }) as Block[]
  const warm: number[] = []
  let i = 0
  for (; i < blocks.length; i++) {
    const b = blocks[i] as Block
    if (!isWarmBlock(b, i, moveOf)) break
    warm.push(...b.idx)
  }
  const work = blocks.slice(i).flatMap(b => b.idx)
  return { warm, work }
}

const GROUP_FIELDS = ['sg', 'sgName', 'sgRest', 'sgCircuit', 'preType'] as const
const ungrouped = (s: Slot): Slot => {
  const out: Slot = { ...s }
  for (const k of GROUP_FIELDS) delete out[k]
  return out
}

/** Keeps the `max` stations that matter most (main lifts first, then in order), in their order. */
function choose(work: number[], ex: readonly Slot[], moveOf: MoveOf, max: number): { keep: number[], dropped: number[] } {
  if (work.length <= max) return { keep: work, dropped: [] }
  const rank = (i: number) => { const m = moveOf(ex[i] as Slot); return m && MAIN_PATTERNS.has(m.pattern) ? 0 : 1 }
  const order = [...work].sort((a, b) => rank(a) - rank(b) || a - b)
  const keep = new Set(order.slice(0, max))
  return { keep: work.filter(i => keep.has(i)), dropped: work.filter(i => !keep.has(i)) }
}

/** Supersets: compatible exercises in pairs, the rest straight sets. */
export function toSupersets(ex: readonly Slot[], moveOf: MoveOf): Formatted {
  const { warm, work } = split(ex, moveOf)
  const used = new Set<number>()
  const out: Slot[] = warm.map(i => ({ ...(ex[i] as Slot) }))
  const from: number[] = [...warm]
  let n = 0
  for (const a of work) {
    if (used.has(a)) continue
    used.add(a)
    const ma = moveOf(ex[a] as Slot)
    let best = -1, bestScore = 0
    for (const b of work) {
      if (used.has(b)) continue
      const mb = moveOf(ex[b] as Slot)
      const sc = ma && mb ? pairScore(ma, mb) : 0
      if (sc > bestScore) { best = b; bestScore = sc }
    }
    const sa = ungrouped(ex[a] as Slot)
    if (best < 0) { out.push(sa); from.push(a); continue }
    used.add(best)
    const sb = ungrouped(ex[best] as Slot)
    n++
    const rounds = Math.max(num(sa.sets) || 1, num(sb.sets) || 1)
    // The rest after each pair: the longer of the two, 60 to 120 s (90 when neither says).
    const rest = Math.max(num(sa.restSec), num(sb.restSec)) || 90
    const meta = { sg: `pick-ss${n}`, sgName: `Superset ${n}`, sgRest: Math.max(60, Math.min(120, rest)), sets: rounds }
    out.push({ ...sa, ...meta }, { ...sb, ...meta })
    from.push(a, best)
  }
  return { ex: out, from, dropped: [] }
}

/** How many blocks a format makes for a time: 1 up to 20 min, 2 up to 40, else 3; never more than the stations allow. */
export function blockCount(minutes: number, stations: number, perBlockMin: number): number {
  const want = minutes <= 20 ? 1 : minutes <= 40 ? 2 : 3
  return Math.max(1, Math.min(want, Math.floor(stations / perBlockMin) || 1))
}

/** `list` in `k` runs of nearly the same size, in order. */
function chunk<T>(list: readonly T[], k: number): T[][] {
  const out: T[][] = []
  let at = 0
  for (let i = 0; i < k; i++) {
    const size = Math.floor(list.length / k) + (i < list.length % k ? 1 : 0)
    out.push(list.slice(at, at + size))
    at += size
  }
  return out.filter(c => c.length)
}

/** Minutes the warm-up takes (the time a format's blocks have is what is left). */
function warmMinutes(ex: readonly Slot[], warm: number[]): number {
  let sec = 0
  for (const i of warm) {
    const s = ex[i] as Slot
    if (s.mode === 'cardio') sec += num(s.min) * 60
    else if (s.mode === 'time') sec += (num(s.sets) || 1) * num(s.sec)
    else sec += (num(s.sets) || 1) * (num(s.reps) || 10) * 3 + (num(s.sets) || 1) * 30
  }
  return Math.round(sec / 60)
}

/** A station for a clock: a cardio piece becomes a timed one (`sec`), sets one row per round. */
function asStation(s: Slot, sec: number): Slot {
  const out = ungrouped(s)
  if (out.mode === 'cardio' || out.mode === 'distance') {
    delete out.min; delete out.m
    return { ...out, mode: 'time', sec }
  }
  return out
}

/** AMRAP: the work in 1 to 3 blocks of up to 5 stations, each with its share of the time as its cap. */
export function toAmrap(ex: readonly Slot[], minutes: number, moveOf: MoveOf): Formatted {
  const { warm, work } = split(ex, moveOf)
  const k = blockCount(minutes, work.length, 2)
  const { keep, dropped } = choose(work, ex, moveOf, k * 5)
  const avail = Math.max(4 * k, minutes - warmMinutes(ex, warm))
  const out: Slot[] = warm.map(i => ({ ...(ex[i] as Slot) }))
  const from: number[] = [...warm]
  chunk(keep, k).forEach((part, b) => {
    const cap = Math.max(4, Math.round(avail / k)) * 60
    for (const i of part) {
      const s = ex[i] as Slot
      // A timed station keeps its time; cardio becomes a minute of it.
      out.push({ ...asStation(s, 60), sets: 1, sg: `pick-amrap${b + 1}`, sgName: `AMRAP ${b + 1}`, sgCircuit: { mode: 'amrap', cap } })
      from.push(i)
    }
  })
  return { ex: out, from, dropped: dropped.map(i => String((ex[i] as Slot).id)) }
}

/** The seconds one rep takes: its tempo (eccentric-first digits) if it has one, else 3 (4 for a main lift). */
function repSec(s: Slot, m: Movement | null): number {
  const t = typeof s.tempo === 'string' ? s.tempo.split('-').map(Number).filter(Number.isFinite) : []
  const sum = t.reduce((a, b) => a + b, 0)
  if (sum > 0) return sum
  return m && MAIN_PATTERNS.has(m.pattern) ? 4 : 3
}

/** EMOM work: at most this many seconds of each minute, the rest is rest. */
export const EMOM_WORK_SEC = 40

/** The work one EMOM station asks for, sized to about 35 to 45 seconds. */
export function emomStation(s: Slot, m: Movement | null): Slot {
  const out = asStation(s, EMOM_WORK_SEC)
  if (out.mode === 'time') return { ...out, sec: Math.max(30, Math.min(45, num(out.sec) || EMOM_WORK_SEC)) }
  const per = repSec(out, m)
  const sides = out.side === true ? 2 : 1
  // The reps of both sides together fit the work; at least 3 a side.
  const perSide = Math.max(3, Math.floor(EMOM_WORK_SEC / per / sides))
  const reps = num(out.reps)
  if (reps) out.reps = Math.min(reps, perSide * sides)
  const v = out.vitruvian as { reps?: unknown } | undefined
  if (v && isMachineSlot(out) && num(v.reps)) out.vitruvian = { ...v, reps: Math.min(num(v.reps), perSide) }
  return out
}

/** The seconds of work an EMOM station asks for (for the test and the doc). */
export function emomWorkSec(s: Slot, m: Movement | null): number {
  if (s.mode === 'time') return num(s.sec)
  const machine = isMachineSlot(s) ? num((s.vitruvian as { reps?: unknown } | undefined)?.reps) : 0
  const reps = machine ? machine * (s.side === true ? 2 : 1) : num(s.reps) || 10
  return reps * repSec(s, m)
}

/** EMOM: the work in 1 to 3 blocks of 2 to 4 stations, one station a minute, whole rounds. */
export function toEmom(ex: readonly Slot[], minutes: number, moveOf: MoveOf): Formatted {
  const { warm, work } = split(ex, moveOf)
  const k = blockCount(minutes, work.length, 2)
  const { keep, dropped } = choose(work, ex, moveOf, k * 4)
  const avail = Math.max(4 * k, minutes - warmMinutes(ex, warm))
  const out: Slot[] = warm.map(i => ({ ...(ex[i] as Slot) }))
  const from: number[] = [...warm]
  chunk(keep, k).forEach((part, b) => {
    const n = part.length
    const rounds = Math.max(1, Math.round(avail / k / n))
    for (const i of part) {
      const s = ex[i] as Slot
      out.push({ ...emomStation(s, moveOf(s)), sets: rounds, sg: `pick-emom${b + 1}`, sgName: `EMOM ${b + 1}`, sgCircuit: { mode: 'emom', every: 60, count: rounds * n } })
      from.push(i)
    }
  })
  return { ex: out, from, dropped: dropped.map(i => String((ex[i] as Slot).id)) }
}

/** Timed circuits: work / rest seconds per station. */
export const TIMED_WORK = 40
export const TIMED_REST = 20
/** The break after a timed block, before the next one. */
export const TIMED_AFTER = 60

/** Timed: the work in 1 to 3 blocks of 2 to 5 stations, 40 s on and 20 s off, rounds sized to the time. */
export function toTimed(ex: readonly Slot[], minutes: number, moveOf: MoveOf): Formatted {
  const { warm, work } = split(ex, moveOf)
  const k = blockCount(minutes, work.length, 2)
  const { keep, dropped } = choose(work, ex, moveOf, k * 5)
  const avail = Math.max(4 * k, minutes - warmMinutes(ex, warm))
  const out: Slot[] = warm.map(i => ({ ...(ex[i] as Slot) }))
  const from: number[] = [...warm]
  const parts = chunk(keep, k)
  parts.forEach((part, b) => {
    const n = part.length
    const last = b === parts.length - 1
    const roundSec = n * (TIMED_WORK + TIMED_REST)
    const rounds = Math.max(1, Math.round(((avail / parts.length) * 60 - (last ? 0 : TIMED_AFTER)) / roundSec))
    const cfg = { mode: 'intervals', work: TIMED_WORK, rest: TIMED_REST, rounds, ...(last ? {} : { after: TIMED_AFTER }) }
    for (const i of part) {
      const s = asStation(ex[i] as Slot, TIMED_WORK)
      // Every station by the clock: its time is the work, reps are as many as fit.
      delete s.reps
      out.push({ ...s, mode: 'time', sec: TIMED_WORK, sets: rounds, sg: `pick-timed${b + 1}`, sgName: `Timed ${b + 1}`, sgCircuit: cfg })
      from.push(i)
    }
  })
  return { ex: out, from, dropped: dropped.map(i => String((ex[i] as Slot).id)) }
}

/** The workout in the format `how` (sets and free: as it is). */
export function formatWorkout(ex: readonly Slot[], how: How, minutes: number, moveOf: MoveOf): Formatted {
  if (how === 'superset') return toSupersets(ex, moveOf)
  if (how === 'amrap') return toAmrap(ex, minutes, moveOf)
  if (how === 'emom') return toEmom(ex, minutes, moveOf)
  if (how === 'timed') return toTimed(ex, minutes, moveOf)
  return { ex: ex.map(s => ({ ...s })), from: ex.map((_, i) => i), dropped: [] }
}

/** The format a saved routine is in: its own `continuity.how`, else read from its clock groups. */
export function formatOf(rt: { ex?: readonly unknown[], name?: unknown, continuity?: unknown } | null | undefined): How {
  const own = (rt?.continuity as { how?: unknown } | undefined)?.how
  if (typeof own === 'string') return cleanHow(own)
  const name = String(rt?.name ?? '')
  const modes = new Set((rt?.ex ?? []).map(s => (s as { sgCircuit?: { mode?: unknown } } | null)?.sgCircuit?.mode))
  if (modes.has('emom')) return 'emom'
  if (modes.has('amrap')) return 'amrap'
  if (/\btimed\b/i.test(name) && modes.has('intervals')) return 'timed'
  if (/\bsupersets?\b/i.test(name)) return 'superset'
  return 'sets'
}
