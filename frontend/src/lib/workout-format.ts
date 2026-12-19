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


/** A machine station: Vitruvian settings, or an exercise the Vitruvian runs. */
const onMachine = (s: Slot, m: Movement | null) => isMachineSlot(s) || m?.eq === 'vitruvian'
/** The machine set-up a station needs, or null off the machine (an unknown attachment counts as handles). */
const rigOf = (s: Slot, m: Movement | null): string | null => (onMachine(s, m) ? m?.rig?.rig ?? 'handles' : null)
const benchOf = (m: Movement | null) => !!m?.rig?.bench

/**
 * Circuit blocks with the machine set up once a block (owner, 2026-12-18): every machine station of a
 * block on ONE attachment (two handles, one handle, the bar, ankle straps…), as in his own Vitruvian
 * versions, bench stations together, and the blocks ordered by attachment so it changes only between
 * blocks. Each set-up takes a block of its own; when there are more set-ups than blocks the least
 * important ones are left out: fewer stations, never mixed.
 * Off-machine stations fill the blocks after. Main lifts are kept before accessories.
 */
export function circuitBlocks(work: readonly number[], ex: readonly Slot[], moveOf: MoveOf, want: number, max: number, startRig: string | null = null): { parts: number[][], dropped: number[] } {
  const mv = (i: number) => moveOf(ex[i] as Slot)
  const isMain = (i: number) => { const m = mv(i); return !!m && MAIN_PATTERNS.has(m.pattern) }
  const rigs = new Map<string, number[]>()
  const free: number[] = []
  for (const i of work) {
    const r = rigOf(ex[i] as Slot, mv(i))
    if (r == null) { free.push(i); continue }
    const g = rigs.get(r); if (g) g.push(i); else rigs.set(r, [i])
  }
  // Each set-up's stations, bench ones together.
  let chunks = [...rigs.entries()].map(([rig, list]) => ({ rig, list: [...list].sort((a, b) => Number(benchOf(mv(b))) - Number(benchOf(mv(a))) || a - b) }))
  const k = Math.max(1, Math.min(3, want))
  const dropped: number[] = []
  // More set-ups than blocks: keep the ones with the most main lifts, then the most stations.
  chunks.sort((a, b) => b.list.filter(isMain).length - a.list.filter(isMain).length || b.list.length - a.list.length || (a.list[0] ?? 0) - (b.list[0] ?? 0))
  while (chunks.length > k) dropped.push(...(chunks.pop() as { list: number[] }).list)
  // Fewer set-ups than blocks: the biggest set-up splits (bench stations stay together).
  while (chunks.length && chunks.length < k) {
    const big = chunks.reduce((a, b) => (b.list.length > a.list.length ? b : a))
    if (big.list.length < 2 * 2) break
    const half = Math.ceil(big.list.length / 2)
    chunks.splice(chunks.indexOf(big) + 1, 0, { rig: big.rig, list: big.list.slice(half) })
    big.list = big.list.slice(0, half)
  }
  const blocks: number[][] = chunks.map(c => c.list.slice(0, max))
  for (const c of chunks) dropped.push(...c.list.slice(max))
  while (blocks.length < k) blocks.push([])
  // Off-machine stations into the smallest blocks, main lifts first, up to `max` a block.
  const order = [...free].sort((a, b) => Number(isMain(b)) - Number(isMain(a)) || a - b)
  for (const i of order) {
    const b = blocks.filter(x => x.length < max).sort((x, y) => x.length - y.length)[0]
    if (b) b.push(i); else dropped.push(i)
  }
  // Same set-ups next to each other (they were sorted by importance, now by where they first came).
  const parts = blocks.filter(b => b.length)
  const rigOfBlock = (b: number[]) => { const i = b.find(j => rigOf(ex[j] as Slot, mv(j)) != null); return i == null ? null : rigOf(ex[i] as Slot, mv(i)) }
  const firstOfRig = new Map<string, number>()
  for (const b of parts) { const r = rigOfBlock(b); if (r != null) firstOfRig.set(r, Math.min(firstOfRig.get(r) ?? Infinity, Math.min(...b))) }
  parts.sort((a, b) => {
    const ra = rigOfBlock(a), rb = rigOfBlock(b)
    // The set-up the warm-up ended on goes first: no change after it.
    const ka = ra == null ? Math.min(...a) : ra === startRig ? -1 : firstOfRig.get(ra) ?? 0
    const kb = rb == null ? Math.min(...b) : rb === startRig ? -1 : firstOfRig.get(rb) ?? 0
    return ka - kb || Math.min(...a) - Math.min(...b)
  })
  // Within a block: the machine's bench stations together, else the order they came in.
  for (const b of parts) b.sort((x, y) => {
    const bx = rigOf(ex[x] as Slot, mv(x)) != null && benchOf(mv(x)) ? 0 : 1, by = rigOf(ex[y] as Slot, mv(y)) != null && benchOf(mv(y)) ? 0 : 1
    return bx - by || x - y
  })
  return { parts, dropped: dropped.sort((a, b) => a - b) }
}

/** The set-up the warm-up ends on (its last machine station), or null. */
const lastRig = (ex: readonly Slot[], warm: readonly number[], moveOf: MoveOf): string | null => {
  for (let j = warm.length - 1; j >= 0; j--) { const s = ex[warm[j] as number] as Slot; const r = rigOf(s, moveOf(s)); if (r != null) return r }
  return null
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
      // Two machine stations in a pair share the set-up (one attachment, same bench).
      const ra = rigOf(ex[a] as Slot, ma), rb = rigOf(ex[b] as Slot, mb)
      const sameRig = ra == null || rb == null || (ra === rb && benchOf(ma) === benchOf(mb))
      const sc = ma && mb && sameRig ? pairScore(ma, mb) : 0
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
  return byRig(out, from, warm.length, moveOf, lastRig(ex, warm, moveOf))
}

/**
 * The superset blocks after the warm-up, those on the machine moved so the same set-up comes in a
 * row (the attachment changes only between them); blocks off the machine keep their places.
 */
function byRig(out: Slot[], from: number[], start: number, moveOf: MoveOf, startRig: string | null): Formatted {
  type B = { slots: Slot[], from: number[], rig: string | null }
  const blocks: B[] = []
  for (let i = start; i < out.length; i++) {
    const s = out[i] as Slot
    const last = blocks[blocks.length - 1]
    if (s.sg && last && last.slots[0]?.sg === s.sg) { last.slots.push(s); last.from.push(from[i] as number); continue }
    blocks.push({ slots: [s], from: [from[i] as number], rig: null })
  }
  for (const b of blocks) b.rig = b.slots.map(s => rigOf(s, moveOf(s))).find(r => r != null) ?? null
  const machine = blocks.filter(b => b.rig != null)
  const first = new Map<string, number>()
  if (startRig != null) first.set(startRig, -1)
  machine.forEach((b, i) => { if (!first.has(b.rig as string)) first.set(b.rig as string, i) })
  const sorted = machine.map((b, i) => ({ b, i })).sort((x, y) => (first.get(x.b.rig as string) ?? 0) - (first.get(y.b.rig as string) ?? 0) || x.i - y.i).map(x => x.b)
  let mi = 0
  const order = blocks.map(b => (b.rig != null ? sorted[mi++] as B : b))
  return {
    ex: [...out.slice(0, start), ...order.flatMap(b => b.slots)],
    from: [...from.slice(0, start), ...order.flatMap(b => b.from)],
    dropped: [],
  }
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
  const { parts, dropped } = circuitBlocks(work, ex, moveOf, blockCount(minutes, work.length, 2), 5, lastRig(ex, warm, moveOf))
  const k = parts.length
  const avail = Math.max(4 * k, minutes - warmMinutes(ex, warm))
  const out: Slot[] = warm.map(i => ({ ...(ex[i] as Slot) }))
  const from: number[] = [...warm]
  parts.forEach((part, b) => {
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
  const { parts, dropped } = circuitBlocks(work, ex, moveOf, blockCount(minutes, work.length, 2), 4, lastRig(ex, warm, moveOf))
  const k = parts.length
  const avail = Math.max(4 * k, minutes - warmMinutes(ex, warm))
  const out: Slot[] = warm.map(i => ({ ...(ex[i] as Slot) }))
  const from: number[] = [...warm]
  parts.forEach((part, b) => {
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
  const { parts, dropped } = circuitBlocks(work, ex, moveOf, blockCount(minutes, work.length, 2), Math.max(2, Math.min(5, Math.floor((minutes - warmMinutes(ex, warm)) / blockCount(minutes, work.length, 2) / 2))), lastRig(ex, warm, moveOf))
  const k = parts.length
  const avail = Math.max(4 * k, minutes - warmMinutes(ex, warm))
  const out: Slot[] = warm.map(i => ({ ...(ex[i] as Slot) }))
  const from: number[] = [...warm]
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
