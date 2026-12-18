// The Vitruvian trainer's Classes (MJH Training fork, views/VitruvianTrainer.jsx): which routines
// are classes, their circuits in order, the search and the "next class" pointer. Pure.
//
// A class is a routine made only of clock groups (lib/circuit.js, circuit or intervals), one after
// the other, each with exactly ONE machine slot and at least one other station. The machine runs
// the machine slot; the group's other exercises are the Group circuit's stations, its rounds the
// rounds. A one-circuit class is the old single-circuit class; a 45-minute class is three of them
// (warm up, strength, conditioning). A client's routine with a plain warm-up exercise first is not
// a class, and neither is a version of a class with no machine (home, gym).
//
// A machine superset (owner, 2026-12-11, the "Vitruvian only" shelf): a clock group made ONLY of
// machine slots (A1, A2, ...), no other station. One machine, one lifter: its parts are its sets in
// the order they are done, A1 round 1, A2 round 1, A1 round 2, ..., each loaded with one tap of
// Next, each started with a tap as always. Such a part has no stations and one set (`rounds` 1).
// A one-sided move is the same exercise in two slots in a row: one exercise (A1), side 1 then
// side 2, each a full set (owner, 2026-12-11: "one side then the other").
// Read only on the Vitruvian only shelf, so no other routine of machine-only groups (his own
// "Michael · Vitruvian · Day n" plans) turns into a class by it.
//
// Shelves: a routine whose name starts "Vitruvian · " is on the Vitruvian only shelf, every other
// class on the classes shelf. The name, because a plan import keeps only a routine's id, name,
// emoji and exercises.
import { cleanCircuit } from './circuit.js'

/** `sets`: a plain slot's own sets, shown on a stations-only part ("2 × 10"). */
export interface ClassStation { id: string, reps: number, sec: number, sets?: number }
/** Where a handed routine's part is, counted by kind (routinePlanOf): a circuit among the routine's
 *  circuits, a plain machine exercise among its plain machine exercises; a plain stations-only
 *  group has no count ('warmup' when it has no name and comes before anything on the machine). */
export interface PartPos { kind: 'circuit' | 'exercise' | 'warmup' | 'stations', n: number, of: number }
export interface ClassPart {
  sg: string
  name: string
  /** The machine slot: its index in the routine's exercises. */
  slot: number
  exId: string
  rounds: number
  stations: ClassStation[]
  /** A machine superset's set: its tag (A1, B2: superset letter, place in it), its round, and for
   *  a one-sided move (the same exercise in two slots in a row) which side, 1 or 2. */
  superset?: { tag: string, round: number, rounds: number, side?: number }
  /** A plain slot of a routine handed over to train together (routinePlanOf): its sets, no stations. */
  plain?: boolean
  /** A part of a handed routine with nothing on the machine (routinePlanOf): its stations shown, then
   *  Next. No machine slot (`slot` -1, `exId` ''), so nothing can load from it. */
  stationsOnly?: boolean
  pos?: PartPos
}
/** `handed`: a routine run whole by train together (routinePlanOf), not a class. */
export interface TrainerClass { id: string, name: string, parts: ClassPart[], handed?: boolean }

interface Slot { id?: unknown, sg?: unknown, sgName?: unknown, sgCircuit?: unknown, reps?: unknown, repsMax?: unknown, repsMin?: unknown, sec?: unknown, sets?: unknown }
interface RoutineLike { id?: unknown, name?: unknown, ex?: unknown }

const CLOCK = new Set(['circuit', 'intervals'])
export const VITRUVIAN_SHELF_PREFIX = 'Vitruvian · '

/** One routine as a class, or null when it is not one. `isMachine` says which slot the machine runs. */
export function classOf(rt: RoutineLike | null | undefined, isMachine: (e: Slot) => boolean): TrainerClass | null {
  const ex = Array.isArray(rt?.ex) ? (rt.ex as Slot[]) : []
  if (!rt || rt.id == null || ex.length < 2) return null
  const groups: Array<{ sg: string, idx: number[] }> = []
  for (let i = 0; i < ex.length; i++) {
    const e = ex[i]
    const c = cleanCircuit(e?.sgCircuit) as { mode: string } | null
    if (!e || typeof e.sg !== 'string' || !e.sg || !c || !CLOCK.has(c.mode)) return null
    const last = groups[groups.length - 1]
    if (last && last.sg === e.sg) last.idx.push(i)
    else if (groups.some(g => g.sg === e.sg)) return null // a group in two pieces
    else groups.push({ sg: e.sg, idx: [i] })
  }
  const parts: ClassPart[] = []
  const shelf = typeof rt.name === 'string' && rt.name.startsWith(VITRUVIAN_SHELF_PREFIX)
  let letter = 0
  for (const g of groups) {
    const machine = g.idx.filter(i => isMachine(ex[i] as Slot))
    const first = ex[g.idx[0] as number] as Slot
    const cfg = cleanCircuit(first.sgCircuit) as { rounds: number }
    const name = typeof first.sgName === 'string' ? first.sgName : ''
    if (shelf && machine.length >= 2 && machine.length === g.idx.length) {
      const L = String.fromCharCode(65 + (letter++ % 26))
      const idOf = (slot: number) => String((ex[slot] as Slot).id)
      // Each slot's place: the exercise number in the superset, and its side when it has two.
      const place: Array<{ n: number, side?: number }> = []
      machine.forEach((slot, k) => {
        const prev = k > 0 ? machine[k - 1] as number : -1
        const next = k + 1 < machine.length ? machine[k + 1] as number : -1
        const last = place[k - 1]
        if (last && idOf(prev) === idOf(slot) && last.side === 1) place.push({ n: last.n, side: 2 })
        else place.push({ n: (last?.n ?? 0) + 1, ...(next >= 0 && idOf(next) === idOf(slot) ? { side: 1 } : {}) })
      })
      for (let r = 1; r <= cfg.rounds; r++) {
        machine.forEach((slot, k) => {
          const pl = place[k] as { n: number, side?: number }
          parts.push({ sg: g.sg, name, slot, exId: idOf(slot), rounds: 1, stations: [], superset: { tag: `${L}${pl.n}`, round: r, rounds: cfg.rounds, ...(pl.side ? { side: pl.side } : {}) } })
        })
      }
      continue
    }
    if (machine.length !== 1 || g.idx.length < 2) return null
    const slot = machine[0] as number
    parts.push({
      sg: g.sg,
      name,
      slot,
      exId: String((ex[slot] as Slot).id),
      rounds: cfg.rounds,
      stations: g.idx.filter(i => i !== slot).map(i => {
        const e = ex[i] as Slot
        return { id: String(e.id), reps: Number(e.reps) || Number(e.repsMax) || Number(e.repsMin) || 0, sec: Number(e.sec) || 0 }
      }),
    })
  }
  return { id: String(rt.id), name: typeof rt.name === 'string' ? rt.name : '', parts }
}

const setCount = (v: unknown): number => {
  const n = Array.isArray(v) ? v.length : typeof v === 'number' ? v : typeof v === 'string' ? parseInt(v, 10) : NaN
  return Number.isFinite(n) && n > 0 ? Math.min(20, Math.floor(n)) : 1
}
const stationOf = (e: Slot): ClassStation => ({ id: String(e.id), reps: Number(e.reps) || Number(e.repsMax) || Number(e.repsMin) || 0, sec: Number(e.sec) || 0 })

/**
 * A routine that is not a class, run whole when it is handed over to train together (owner
 * 2026-12-18, "Train together with Sam": a client's routine, circuits with or without a plain
 * warm-up, or plain exercises), as a class's parts so the Group flow runs it as it runs a class:
 * one part after the other, Next circuit (or Auto) moving on with the same people.
 * In the routine's order: a clock group gives one part per slot the machine runs, with the group's
 * rounds; the group's other slots are the stations of its first such part (as a class circuit's).
 * A plain slot the machine runs is one part of its sets with no stations (`plain`: taking turns).
 * Nothing on the machine (owner 2026-12-18, "stations-only step"): a clock group with no slot the
 * machine runs is one `stationsOnly` part with its rounds, and plain slots the machine does not run,
 * one after the other (and in the same plain superset, whose name they keep), are one
 * `stationsOnly` part of one round, each station with its own sets. Such a part is only shown: its
 * stations, then Next; no machine slot, no load, nothing sent to the machine.
 * Null when nothing in it runs on the machine. `canRun` says which slot the machine runs; in a clock
 * group, the slots `prefer` picks (machine settings saved) when it has any, so a cable exercise with
 * none stays a station beside the group's machine slot, as in a class.
 */
export function routinePlanOf(rt: RoutineLike | null | undefined, canRun: (e: Slot) => boolean, prefer: (e: Slot) => boolean = canRun): TrainerClass | null {
  const ex = Array.isArray(rt?.ex) ? (rt.ex as Slot[]) : []
  if (!rt || rt.id == null) return null
  const runs = (e: Slot | undefined) => !!e && e.id != null && canRun(e)
  const clockOf = (e: Slot | undefined) => {
    const c = e && typeof e.sg === 'string' && e.sg ? cleanCircuit(e.sgCircuit) as { mode: string, rounds: number } | null : null
    return c && CLOCK.has(c.mode) ? c : null
  }
  const keyOf = (e: Slot | undefined) => (e && typeof e.sg === 'string' ? e.sg : '')
  const parts: ClassPart[] = []
  let circuits = 0
  for (let i = 0; i < ex.length;) {
    const e = ex[i] as Slot
    const c = clockOf(e)
    if (!c) {
      if (runs(e)) { parts.push({ sg: '', name: '', slot: i, exId: String(e.id), rounds: setCount(e.sets), stations: [], plain: true, pos: { kind: 'exercise', n: 0, of: 0 } }); i++; continue }
      const idx: number[] = []
      const key = keyOf(e)
      while (i < ex.length && !clockOf(ex[i]) && !runs(ex[i]) && keyOf(ex[i]) === key) idx.push(i++)
      if (!idx.length) { i++; continue }
      const stations = idx.filter(k => (ex[k] as Slot | undefined)?.id != null).map(k => ({ ...stationOf(ex[k] as Slot), sets: setCount((ex[k] as Slot).sets) }))
      const name = key && typeof e?.sgName === 'string' ? e.sgName : ''
      if (stations.length) parts.push({ sg: '', name, slot: -1, exId: '', rounds: 1, stations, stationsOnly: true, pos: { kind: 'stations', n: 0, of: 0 } })
      continue
    }
    const idx: number[] = []
    while (i < ex.length && (ex[i] as Slot | undefined)?.sg === e.sg) idx.push(i++)
    const strong = idx.filter(k => runs(ex[k]) && prefer(ex[k] as Slot))
    const machine = strong.length ? strong : idx.filter(k => runs(ex[k]))
    const stations = idx.filter(k => !machine.includes(k) && (ex[k] as Slot | undefined)?.id != null).map(k => stationOf(ex[k] as Slot))
    const name = typeof e.sgName === 'string' ? e.sgName : ''
    const rounds = Math.max(1, Math.min(20, c.rounds || 1))
    const pos: PartPos = { kind: 'circuit', n: ++circuits, of: 0 }
    if (!machine.length) {
      if (stations.length) parts.push({ sg: e.sg as string, name, slot: -1, exId: '', rounds, stations, stationsOnly: true, pos })
      continue
    }
    machine.forEach((slot, m) => parts.push({ sg: e.sg as string, name, slot, exId: String((ex[slot] as Slot).id), rounds, stations: m === 0 ? stations : [], pos: { ...pos } }))
  }
  if (!parts.some(p => !p.stationsOnly)) return null
  // Counted by kind: "Circuit 2 of 3" among the circuits, "Exercise 1 of 2" among the plain machine
  // exercises; an unnamed plain group before anything on the machine is the warm-up (a plain
  // superset keeps its own name).
  const plainCount = parts.filter(p => p.plain).length
  let plainNo = 0
  let machineYet = false
  for (const p of parts) {
    const pos = p.pos as PartPos
    if (pos.kind === 'circuit') pos.of = circuits
    else if (pos.kind === 'exercise') { pos.n = ++plainNo; pos.of = plainCount }
    else if (!machineYet && !p.name) pos.kind = 'warmup'
    if (!p.stationsOnly) machineYet = true
  }
  return { id: String(rt.id), name: typeof rt.name === 'string' ? rt.name : '', parts, handed: true }
}

/** Every class among the routines, in the routines' order. */
export function classesOf(routines: unknown, isMachine: (e: Slot) => boolean): TrainerClass[] {
  return (Array.isArray(routines) ? routines : []).map(rt => classOf(rt as RoutineLike, isMachine)).filter((c): c is TrainerClass => !!c)
}

/** The class after the one run last (round to the first after the last one), or the first. */
export function nextClass(classes: TrainerClass[], lastId: string | null | undefined): TrainerClass | null {
  if (!classes.length) return null
  const at = lastId == null ? -1 : classes.findIndex(c => c.id === lastId)
  return classes[(at + 1) % classes.length] ?? null
}

/**
 * The classes a search finds: every word must be in the class's name or one of its circuits' names;
 * a number finds the class with that number ("7" and "007" both find Class 007).
 */
export function findClasses(classes: TrainerClass[], query: string): TrainerClass[] {
  const words = String(query || '').toLowerCase().split(/\s+/).filter(Boolean)
  if (!words.length) return classes
  return classes.filter(c => {
    const text = [c.name, ...c.parts.map(p => p.name)].join(' ').toLowerCase()
    return words.every(w => (/^\d+$/.test(w) ? new RegExp(`(^|\\D)0*${Number(w)}(\\D|$)`).test(c.name) : text.includes(w)))
  })
}

/** How many supersets a class has (0 for a class of circuits). */
export function supersetCount(c: TrainerClass): number {
  return new Set(c.parts.filter(p => p.superset).map(p => p.sg)).size
}

export type Shelf = 'classes' | 'vitruvian'
export const shelfOf = (c: TrainerClass): Shelf => (c.name.startsWith(VITRUVIAN_SHELF_PREFIX) ? 'vitruvian' : 'classes')

/** The classes on their shelves, each in the routines' order: classes first, then Vitruvian only; empty shelves left out. */
export function shelvesOf(classes: TrainerClass[]): Array<{ key: Shelf, items: TrainerClass[] }> {
  return (['classes', 'vitruvian'] as Shelf[]).map(key => ({ key, items: classes.filter(c => shelfOf(c) === key) })).filter(s => s.items.length > 0)
}

export const LAST_CLASS_KEY = 'vt_last_class_v1'
