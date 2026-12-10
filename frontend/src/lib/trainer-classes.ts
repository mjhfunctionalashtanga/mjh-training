// The Vitruvian trainer's Classes (MJH Training fork, views/VitruvianTrainer.jsx): which routines
// are classes, their circuits in order, the search and the "next class" pointer. Pure.
//
// A class is a routine made only of clock groups (lib/circuit.js, circuit or intervals), one after
// the other, each with exactly ONE machine slot and at least one other station. The machine runs
// the machine slot; the group's other exercises are the Group circuit's stations, its rounds the
// rounds. A one-circuit class is the old single-circuit class; a 45-minute class is three of them
// (warm up, strength, conditioning). A client's routine with a plain warm-up exercise first is not
// a class, and neither is a version of a class with no machine (home, gym).
import { cleanCircuit } from './circuit.js'

export interface ClassStation { id: string, reps: number, sec: number }
export interface ClassPart {
  sg: string
  name: string
  /** The machine slot: its index in the routine's exercises. */
  slot: number
  exId: string
  rounds: number
  stations: ClassStation[]
}
export interface TrainerClass { id: string, name: string, parts: ClassPart[] }

interface Slot { id?: unknown, sg?: unknown, sgName?: unknown, sgCircuit?: unknown, reps?: unknown, repsMax?: unknown, repsMin?: unknown, sec?: unknown }
interface RoutineLike { id?: unknown, name?: unknown, ex?: unknown }

const CLOCK = new Set(['circuit', 'intervals'])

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
  for (const g of groups) {
    const machine = g.idx.filter(i => isMachine(ex[i] as Slot))
    if (machine.length !== 1 || g.idx.length < 2) return null
    const slot = machine[0] as number
    const first = ex[g.idx[0] as number] as Slot
    const cfg = cleanCircuit(first.sgCircuit) as { rounds: number }
    parts.push({
      sg: g.sg,
      name: typeof first.sgName === 'string' ? first.sgName : '',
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

export const LAST_CLASS_KEY = 'vt_last_class_v1'
