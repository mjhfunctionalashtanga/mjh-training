// How a swapped exercise is prescribed, and how a workout is fitted to the time a member has
// ("Pick for me", MJH Training fork, docs/dev/pick-for-me.md). Pure.
//
// translateSlot: the routine slot rewritten for its new exercise. Its sets, rest, superset or
// circuit and note stay; everything that belonged to the old exercise goes (the machine settings,
// the weight and its pyramid, the increment, warm-up rows, planned substitutes, progression). No
// weight is ever carried across equipment: the member picks the load. Then:
//   - Vitruvian modes become plain sets with a tempo where it means something: TUT and Echo a
//     slow lowering (3-0-1-0), eccentric-only a slower one (4-0-1-0). Pump and Old School none.
//   - A loaded lift becomes body weight with more reps (a squat 10 → 15, capped), or fewer where
//     body weight is harder (a pull-up: at most 8, at least 3).
//   - A static hold (plank, side plank, wall sit) is prescribed in seconds (about 3 s a rep).
//   - The rower is timed: a circuit station keeps its time, other sets are 60 s pieces.
//   - One side at a time: the slot's reps on a "per side" slot are the total of both sides
//     (history.js), so a bilateral 10 becomes 20 on a one-arm row (10 each side), and back.
//
// fitMinutes: the workout scaled to a time budget with routine-tags.js estimateMinutes (sets ×
// (work + rest), a circuit by its rounds), keeping its structure: a circuit loses or gains
// rounds (every member's `sgCircuit.rounds` and sets together), a superset or a lift loses or gains
// sets. Accessories go first and the main lifts keep at least 2 sets; a warm-up (or an opening
// cardio piece) is touched only when nothing else is left: down to 1 set, the opening row never.
// Only when nothing is left to trim does a trailing accessory block go (named in `dropped`).
import { blocksOf, estimateMinutes } from './routine-tags.js'
import { MAIN_PATTERNS, isMachineSlot, type Movement } from './movement-model.ts'

export type Slot = Record<string, unknown> & { id: string }
export interface RoutineLike { id?: string, name?: string, ex: Slot[], [key: string]: unknown }

const num = (v: unknown): number => { const n = Number(v); return Number.isFinite(n) && n > 0 ? n : 0 }
const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v))

/** Fields that belong to the exercise and its load, dropped when the exercise changes. */
const LOAD_FIELDS = [
  'vitruvian', 'weight', 'pyramid', 'pyramidRest', 'pyramidWeight', 'inc', 'subs', 'subCfg', 'dbLoad',
  'warmupSets', 'warmup', 'warmupRows', 'warmupRestSec', 'warmupRestOff', 'intensifier', 'prog', 'bodyweight',
  'assisted', 'repsMin', 'repsMax', 'setsMax', 'restMin', 'min', 'speed', 'incline', 'level', 'm',
  'backoff', 'deloadFactor', 'sideRestSec', 'sideRestOff', 'tempo', 'mode', 'reps', 'sec', 'side',
] as const

/** The tempo a Vitruvian mode stands for, off the machine (eccentric first, docs: lib/tempo.js). */
export const MODE_TEMPO: Readonly<Record<string, string | null>> = Object.freeze({
  oldSchool: null, pump: null, tut: '3-0-1-0', tutBeast: '3-0-1-0', echo: '3-0-1-0', eccentricOnly: '4-0-1-0',
})

/** Reps on body weight for a loaded lift's reps: [factor, at least, at most], by pattern. */
const BODYWEIGHT_REPS: Readonly<Record<string, readonly [number, number, number]>> = Object.freeze({
  squat: [1.5, 12, 25], lunge: [1.25, 8, 20], hinge: [1.25, 8, 15], bridge: [1.5, 12, 25], kneeExt: [1.5, 12, 25],
  kneeFlex: [1, 6, 12], hipAbd: [1.5, 12, 20], hipAdd: [1.5, 12, 20], calf: [1.5, 15, 25],
  hpush: [1.5, 10, 20], vpush: [0.75, 5, 12], fly: [1.25, 10, 20], hpull: [1.25, 8, 15], vpull: [0.6, 3, 8],
  elbowFlex: [0.75, 5, 12], elbowExt: [1.25, 8, 15], lateralRaise: [1, 8, 15], frontRaise: [1, 8, 15],
  rearDelt: [1.25, 10, 15], shrug: [1.25, 10, 15], rotatorCuff: [1.25, 10, 15],
})

export interface Prescription {
  sets: number
  reps?: number
  /** Reps on each side (one-sided exercises). */
  perSide?: boolean
  sec?: number
  min?: number
  /** Metres (carries). */
  m?: number
  tempo?: string
  /** 'choose': a weight to pick; 'machine': set on the trainer; 'bodyweight': none. */
  load: 'choose' | 'machine' | 'bodyweight' | 'none'
}

export interface TranslateContext {
  /** The slot runs inside a clock group (circuit, intervals, AMRAP, EMOM). */
  inClock: boolean
}

const isTimed = (slot: Slot) => slot.mode === 'time' || (num(slot.sec) > 0 && !num(slot.reps))

/** The source's reps for one set on one side, from the machine settings or the slot. */
export function sourceReps(slot: Slot): number {
  // Machine settings count one side (machine-sides.ts repsPerSide); the slot's own reps on a
  // "per side" slot are both sides together.
  const v = slot.vitruvian as { reps?: unknown } | null | undefined
  const machine = isMachineSlot(slot) ? num(v?.reps) : 0
  if (machine) return machine
  const raw = num(slot.reps) || num(slot.repsMax) || num(slot.repsMin) || 10
  return slot.side === true ? Math.max(1, Math.ceil(raw / 2)) : raw
}

/** The reps on the new exercise for `r` reps on the old one (both per side). */
export function translateReps(r: number, src: Movement, dst: Movement): number {
  // No bar: a pull-up or chin-up becomes a bar-free pull, which is easier: twice the reps, 8 to 15
  // (6 pull-ups → 12 towel pulldowns).
  if (src.needsBar && !dst.needsBar && dst.eq === 'bodyweight' && (src.pattern === 'vpull' || src.pattern === 'elbowFlex')) {
    return clamp(Math.round(r * 2), 8, 15)
  }
  const loadedSrc = src.eq !== 'bodyweight' && src.eq !== 'unknown'
  if (loadedSrc && dst.eq === 'bodyweight') {
    // By the new exercise's rule and the old one's, the lower: a triceps extension becomes 15
    // close-grip push-ups, not 18; a lateral raise 9 pike push-ups, not 12.
    const by = (rule: readonly [number, number, number] | undefined) => (rule ? Math.round(clamp(Math.round(r * rule[0]), Math.min(rule[1], rule[2]), rule[2])) : null)
    // The low pull rules are for hanging from a bar (pull-ups, chin-ups); a bar-free pull, like a
    // towel pulldown on the floor, goes by the row's.
    const key = (p: string) => (!dst.needsBar && (p === 'vpull' || p === 'elbowFlex') ? 'hpull' : p)
    const a = by(BODYWEIGHT_REPS[key(dst.pattern)]), b = by(BODYWEIGHT_REPS[key(src.pattern)])
    return a != null && b != null ? Math.min(a, b) : a ?? b ?? r
  }
  if (src.eq === 'bodyweight' && dst.eq !== 'bodyweight' && r > 15) return clamp(Math.round(r * 0.6), 8, 15)
  return r
}

/**
 * The slot rewritten for `dst`. Returns the new slot and its prescription. `src` is the old
 * exercise's movement (the slot's own machine settings say which mode it ran).
 */
export function translateSlot(slot: Slot, src: Movement, dst: Movement, ctx: TranslateContext): { slot: Slot, rx: Prescription } {
  const out: Slot = { ...slot, id: dst.id }
  for (const k of LOAD_FIELDS) delete out[k]
  const sets = num(slot.sets) || 1
  const srcTimed = isTimed(slot) || slot.mode === 'cardio'
  const srcSec = num(slot.sec) || (slot.mode === 'cardio' ? num(slot.min) * 60 : 0)
  const r = sourceReps(slot)
  const load: Prescription['load'] = dst.eq === 'bodyweight' ? 'bodyweight' : dst.eq === 'vitruvian' ? 'machine' : dst.eq === 'rower' ? 'none' : 'choose'
  // The rower: timed pieces.
  if (dst.eq === 'rower') {
    const sec = srcTimed && srcSec ? Math.round(srcSec) : ctx.inClock ? clamp(r * 3, 30, 60) : 60
    out.mode = 'time'
    out.sec = sec
    if (!ctx.inClock && num(out.restSec) < 60) out.restSec = 60
    return { slot: out, rx: { sets, sec, load } }
  }
  // A hold: seconds, per side when it is one-sided.
  if (dst.hold) {
    const sec = srcTimed && srcSec ? Math.round(srcSec) : clamp(Math.round(r * 3 / 5) * 5, 20, 60)
    out.mode = 'time'
    out.sec = sec
    if (dst.oneSided) out.side = true
    return { slot: out, rx: { sets, sec, perSide: dst.oneSided || undefined, load } }
  }
  // A carry: metres (a timed station keeps its time).
  if (dst.distance && !(srcTimed && ctx.inClock)) {
    const m = num(slot.m) || 30
    out.mode = 'distance'
    out.m = m
    return { slot: out, rx: { sets, m, load } }
  }
  // A timed station stays timed in a circuit; elsewhere it becomes reps.
  if (srcTimed && srcSec && (ctx.inClock || dst.pattern === 'conditioning')) {
    out.mode = 'time'
    out.sec = Math.round(srcSec)
    // A timed station per side stays per side when the new one is one-sided too.
    const perSide = slot.side === true && dst.oneSided
    if (perSide) out.side = true
    return { slot: out, rx: { sets, sec: Math.round(srcSec), perSide: perSide || undefined, load } }
  }
  const base = srcTimed && srcSec ? clamp(Math.round(srcSec / 3), 8, 15) : r
  const reps = translateReps(base, src, dst)
  out.mode = 'reps'
  out.reps = dst.oneSided ? reps * 2 : reps
  if (dst.oneSided) out.side = true
  const v = slot.vitruvian as { mode?: unknown } | null | undefined
  const fromMachine = isMachineSlot(slot) && dst.eq !== 'vitruvian'
  const tempo = fromMachine ? MODE_TEMPO[String(v?.mode)] ?? null : (typeof slot.tempo === 'string' ? slot.tempo : null)
  if (tempo) out.tempo = tempo
  return { slot: out, rx: { sets, reps, perSide: dst.oneSided || undefined, tempo: tempo ?? undefined, load } }
}

/** "3 × 12", "3 × 10 each side", "3 × 40 s", with a tempo. Plain English for logs and the doc; the UI words its own. */
export function rxText(rx: Prescription): string {
  const what = rx.sec ? `${rx.sec} s` : rx.min ? `${rx.min} min` : rx.m ? `${rx.m} m` : `${rx.reps ?? ''}`
  const each = rx.perSide ? ' each side' : ''
  const tempo = rx.tempo ? `, tempo ${rx.tempo}` : ''
  return `${rx.sets} × ${what}${each}${tempo}`
}

// ---------------------------------------------------------------------------------------------
// Time

/**
 * The workout's estimated minutes: routine-tags.js estimateMinutes, without the name's own
 * minutes. That estimate counts a "per side" slot's reps twice (its reps are already both sides,
 * history.js), so such a slot is handed over with one side's reps; and it reads no cardio minutes,
 * so a cardio slot is handed over as that many seconds.
 */
export function minutesOf(ex: readonly Slot[]): number {
  const fair = ex.map(s => {
    // Cardio by its minutes (the estimate reads only seconds): the opening row is 5 minutes.
    if (s.mode === 'cardio' && num(s.min)) return { ...s, mode: 'time', sec: num(s.min) * 60, restOff: true }
    return s.side === true && num(s.reps) && s.mode !== 'time' ? { ...s, reps: Math.max(1, Math.ceil(num(s.reps) / 2)) } : s
  })
  return estimateMinutes({ name: '', ex: fair }).minutes
}

interface Block { sg: string | null, name: string, clock: { mode: string } | null, slots: Slot[], idx: number[] }

const WARM = /\b(warm[- ]?up|warmup|prep|primer|mobility|activation)\b/i

/** A warm-up block: named so, all mobility, or a lone cardio piece that opens the session (the opening row). */
export function isWarmBlock(b: { sg: string | null, name: string, slots: Slot[] }, index: number, moveOf: (slot: Slot) => Movement | null): boolean {
  return WARM.test(b.name) || b.slots.every(s => moveOf(s)?.pattern === 'mobility')
    || (index === 0 && !b.sg && b.slots.every(s => s.mode === 'cardio' && moveOf(s)?.pattern === 'conditioning'))
}

export interface FitResult {
  ex: Slot[]
  before: number
  after: number
  target: number
  /** 'ok' within the tolerance; 'over' or 'under' when the structure allowed no more. */
  fit: 'ok' | 'over' | 'under'
  /** Exercise ids of accessory blocks left out to fit. */
  dropped: string[]
  /** For each slot of `ex`, its index in the slots given. */
  from: number[]
}

/** Within this many minutes of the target counts as a fit. */
export const toleranceOf = (target: number) => Math.max(2, Math.round(target * 0.1))

/**
 * The workout's slots scaled to `target` minutes. `moveOf(slot)` tells the main lifts from the
 * accessories (MAIN_PATTERNS). Never mutates `ex`.
 */
/** One step longer rest on the work blocks of sets; false when none can rest longer. */
function longerRest(slots: Slot[], blocks: Block[], units: ReadonlyArray<{ block: number, warm: boolean, kind: string }>): boolean {
  let moved = false
  for (const u of units) {
    if (u.warm || u.kind !== 'sets') continue
    const b = blocks[u.block]
    if (!b) continue
    if (b.sg && b.idx.length > 1) {
      const now = num((slots[b.idx[0] as number] as Slot).sgRest) || 90
      if (now >= 150) continue
      for (const i of b.idx) (slots[i] as Slot).sgRest = now + 15
      moved = true
    } else {
      const s = slots[b.idx[0] as number] as Slot
      const now = num(s.restSec) || 90
      if (now >= 180 || s.mode === 'cardio') continue
      s.restSec = now + 15
      moved = true
    }
  }
  return moved
}

export function fitMinutes(ex: readonly Slot[], target: number, moveOf: (slot: Slot) => Movement | null): FitResult {
  let slots: Slot[] = ex.map(s => ({ ...s, ...(s.sgCircuit && typeof s.sgCircuit === 'object' ? { sgCircuit: { ...(s.sgCircuit as object) } } : {}) }))
  const before = minutesOf(slots)
  const tol = toleranceOf(target)
  const dropped: string[] = []
  let from = slots.map((_, i) => i)
  type Unit = { block: number, warm: boolean, main: boolean, orig: number, cur: number, floor: number, cap: number, kind: 'rounds' | 'count' | 'cap' | 'sets' }
  const unitsOf = (list: Slot[]): Unit[] => (blocksOf({ ex: list }) as Block[]).map((b, i) => {
    // A warm-up: named so, all mobility, or a lone cardio piece that opens the session (the opening row).
    const warm = isWarmBlock(b, i, moveOf)
    const main = b.slots.some(s => { const m = moveOf(s); return !!m && MAIN_PATTERNS.has(m.pattern) })
    const c = (b.slots[0]?.sgCircuit ?? null) as Record<string, unknown> | null
    const mode = b.clock?.mode
    if (mode === 'circuit' || mode === 'intervals') {
      const n = num(c?.rounds) || (mode === 'circuit' ? 3 : 8)
      return { block: i, warm, main, orig: n, cur: n, floor: mode === 'circuit' ? 1 : 2, cap: mode === 'circuit' ? Math.min(6, n + 2) : n + 4, kind: 'rounds' }
    }
    if (mode === 'emom') { const n = num(c?.count) || 10; return { block: i, warm, main, orig: n, cur: n, floor: 4, cap: n + 5, kind: 'count' } }
    if (mode === 'amrap') { const n = Math.round((num(c?.cap) || 600) / 60); return { block: i, warm, main, orig: n, cur: n, floor: 4, cap: n + 5, kind: 'cap' } }
    const n = Math.max(...b.slots.map(s => num(s.sets) || 1))
    return { block: i, warm, main, orig: n, cur: n, floor: main ? Math.min(2, n) : 1, cap: Math.max(n, Math.min(5, n + 2)), kind: 'sets' }
  })
  let units = unitsOf(slots)
  const blocks = () => blocksOf({ ex: slots }) as Block[]
  /** Moves one unit of a block by `d` (+1 or -1), on every member. */
  const step = (u: Unit, d: number) => {
    const b = blocks()[u.block]
    if (!b) return
    u.cur += d
    for (const i of b.idx) {
      const s = slots[i]
      if (!s) continue
      if (u.kind === 'sets') { s.sets = Math.max(1, (num(s.sets) || 1) + d); continue }
      const c = { ...(s.sgCircuit as Record<string, unknown>) }
      if (u.kind === 'rounds') { c.rounds = u.cur; if (b.clock?.mode === 'circuit') s.sets = u.cur }
      else if (u.kind === 'count') c.count = u.cur
      else c.cap = u.cur * 60
      s.sgCircuit = c
    }
  }
  const err = () => minutesOf(slots) - target
  for (let guard = 0; guard < 300 && Math.abs(err()) > tol; guard++) {
    const e0 = err()
    const live = units.filter(u => !u.warm)
    let u: Unit | undefined
    if (e0 > 0) {
      u = live.filter(x => x.cur > x.floor).sort((a, b) => Number(a.main) - Number(b.main) || b.cur / b.orig - a.cur / a.orig || b.block - a.block)[0]
      if (!u) {
        // Nothing left to trim: the last accessory block goes, then the last main one; the first
        // two blocks of work always stay.
        const order = [...live].sort((a, b) => Number(a.main) - Number(b.main) || b.block - a.block)
        const acc = live.length > 2 ? order.find(x => x !== live[0] && x !== live[1]) : undefined
        if (!acc) {
          // Then a main lift goes to one set (a 15-minute session)…
          const one = live.find(x => x.kind === 'sets' && x.cur > 1)
          if (one) { step(one, -1); continue }
          // Last of all, a warm-up of sets is shortened (never the opening row, never below 1 set).
          const w = units.find(x => x.warm && x.kind === 'sets' && x.cur > 1 && !blocks()[x.block]?.slots.every(sl => sl.mode === 'cardio'))
          if (!w) break
          step(w, -1)
          continue
        }
        const b = blocks()[acc.block]
        if (!b) break
        const gone = new Set(b.idx)
        for (const i of b.idx) { const s = slots[i]; if (s) dropped.push(s.id) }
        slots = slots.filter((_, i) => !gone.has(i))
        from = from.filter((_, i) => !gone.has(i))
        units = unitsOf(slots).map(x => { const old = units.find(o => o.block === x.block + (x.block >= acc.block ? 1 : 0)); return old ? { ...x, orig: old.orig, floor: old.floor, cap: old.cap } : x })
        continue
      }
      step(u, -1)
    } else {
      u = live.filter(x => x.cur < x.cap).sort((a, b) => Number(b.main) - Number(a.main) || (a.cur - a.orig) - (b.cur - b.orig) || a.cur / a.orig - b.cur / b.orig || a.block - b.block)[0]
      if (!u) {
        // Every block at its most sets: longer rests, 15 s at a time (a superset's rest after each
        // pair up to 150 s, a lift's own up to 180 s), keeping whichever side of the target is closer.
        const keep = slots.map(sl => ({ ...sl }))
        if (!longerRest(slots, blocks(), units)) break
        const e1 = err()
        if (Math.sign(e1) !== Math.sign(e0) && e1 !== 0) { if (Math.abs(e1) > Math.abs(e0)) slots = keep; break }
        continue
      }
      step(u, +1)
    }
    const e1 = err()
    // Crossed the target: keep whichever side is closer, and stop.
    if (Math.sign(e1) !== Math.sign(e0) && e1 !== 0) {
      if (Math.abs(e1) > Math.abs(e0)) step(u, e0 > 0 ? +1 : -1)
      break
    }
  }
  const after = minutesOf(slots)
  const off = after - target
  return { ex: slots, before, after, target, fit: Math.abs(off) <= tol ? 'ok' : off > 0 ? 'over' : 'under', dropped, from }
}
