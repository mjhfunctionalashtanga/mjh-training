// How a routine runs (MJH Training fork, owner 2026-12-19: "I see routines and workouts but I don't
// see a filter for superset / straight / circuit"). Read from the routine's own structure, the blocks
// of lib/routine-tags.js blocksOf (a run of slots with the same `sg`, or one slot), each one format:
//
//   straight   a slot on its own (no `sg`, or a group of one without a clock): set after set of it
//   superset   a group (`sg`) of 2 or more slots without a clock: the exercises taken in turns
//              (lib/supersetFlow.js, lib/superset-meta.js)
//   circuit    a clock group (`sgCircuit`, lib/circuit.js) in 'circuit' mode, or in 'intervals' mode
//              over 2 or more stations: rounds through the stations. A class of three circuits of
//              four stations is stored as intervals 45/15 over four stations (lib/circuit.js), and
//              it is a circuit to the person who runs it.
//   intervals  the other clock groups: EMOM, AMRAP, a circuit named "every 2 min × 6", and work / rest on a single station (Tabata,
//              the run/walk ladder)
//
// A mixed routine has every format it holds, in the order of FORMATS. A warm-up at the start does
// not make a circuit "straight sets too": leading straight blocks that are a warm-up (a cardio piece,
// a timed hold, or a group named Warm-up / Prep / Mobility) are left out when something else follows.
//
// Not the same as lib/workout-format.ts formatOf: that one names the single format a Pick for me
// variant was built in (its `continuity.how`, else the name); this one only reads the structure.
import { blocksOf } from './routine-tags.js'
import { circuitEvery } from './circuit.js'

export const FORMATS = ['straight', 'superset', 'circuit', 'intervals'] as const
export type Format = typeof FORMATS[number]

interface Block { sg: string | null, name: string, clock: { mode: string } | null, slots: Record<string, unknown>[] }

const WARM = /\b(warm[- ]?up|warmup|prep|primer|mobility|activation)\b/i

/** The one format of a block. */
function blockFormat(b: Block): Format {
  const mode = b.clock?.mode
  // A circuit named "every 2 min × 6" is an interval block written as rounds (lib/circuit.js everyOf).
  if (mode === 'circuit') return circuitEvery(b.name, b.clock) ? 'intervals' : 'circuit'
  if (mode === 'intervals') return b.slots.length >= 2 ? 'circuit' : 'intervals'
  if (mode === 'emom' || mode === 'amrap') return 'intervals'
  return b.sg && b.slots.length >= 2 ? 'superset' : 'straight'
}

/** A straight block that reads as a warm-up: named so, or a cardio piece or a timed hold. */
function warmish(b: Block): boolean {
  if (WARM.test(b.name)) return true
  return b.slots.every(s => s.mode === 'cardio' || s.mode === 'time' || s.mode === 'distance')
}

/** The formats `rt` holds, in FORMATS order; none for a routine without exercises. */
export function formatsOf(rt: { ex?: unknown } | null | undefined): Format[] {
  const blocks = (blocksOf(rt) as Block[]).filter(b => b.slots.some(s => s && s.id != null))
  const kinds = blocks.map(blockFormat)
  // The warm-up blocks at the start, when work of another format comes after them.
  let start = 0
  while (start < blocks.length && kinds[start] === 'straight' && warmish(blocks[start] as Block)) start++
  const rest = kinds.slice(start)
  const counted = rest.some(k => k !== 'straight') ? rest : kinds
  const has = new Set(counted)
  return FORMATS.filter(f => has.has(f))
}
