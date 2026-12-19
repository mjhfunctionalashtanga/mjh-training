import { describe, it, expect } from 'vitest'
import { formatsOf, FORMATS } from './routine-format.ts'

const slot = (id, more = {}) => ({ id: String(id), sets: 3, reps: 10, ...more })
const sg = (g, more = {}) => ({ sg: g, ...more })
const clock = (g, sgCircuit) => ({ sg: g, sgCircuit })

describe('formatsOf', () => {
  it('lists the formats in a fixed order', () => {
    expect(FORMATS).toEqual(['straight', 'superset', 'circuit', 'intervals'])
  })

  it('reads nothing from an empty or missing routine', () => {
    expect(formatsOf(null)).toEqual([])
    expect(formatsOf({})).toEqual([])
    expect(formatsOf({ ex: [] })).toEqual([])
  })

  it('slots on their own are straight sets', () => {
    expect(formatsOf({ ex: [slot(1), slot(2), slot(3)] })).toEqual(['straight'])
  })

  it('a group of one without a clock is still straight sets', () => {
    expect(formatsOf({ ex: [slot(1, sg('a')), slot(2)] })).toEqual(['straight'])
  })

  it('two or more slots sharing a group without a clock are a superset', () => {
    expect(formatsOf({ ex: [slot(1, sg('a')), slot(2, sg('a'))] })).toEqual(['superset'])
    expect(formatsOf({ ex: [slot(1, sg('a')), slot(2, sg('a')), slot(3, sg('a'))] })).toEqual(['superset'])
  })

  it('a circuit-mode clock group is a circuit, even with one station', () => {
    const c = { mode: 'circuit', rounds: 3 }
    expect(formatsOf({ ex: [slot(1, clock('c', c)), slot(2, clock('c', c)), slot(3, clock('c', c))] })).toEqual(['circuit'])
    expect(formatsOf({ ex: [slot(1, clock('c', c))] })).toEqual(['circuit'])
  })

  it('a class of three circuits of four stations, stored as intervals, is a circuit', () => {
    const ex = []
    for (const g of ['c1', 'c2', 'c3']) {
      const cfg = { mode: 'intervals', work: 45, rest: 15, rounds: 3, after: 285 }
      for (let i = 0; i < 4; i++) ex.push(slot(`${g}-${i}`, { mode: 'time', sec: 45, ...clock(g, cfg) }))
    }
    expect(formatsOf({ ex })).toEqual(['circuit'])
  })

  it('a circuit named "every 2 min × 6" is an interval block, the rest of the circuits stay circuits', () => {
    const every = { mode: 'circuit', rounds: 6, gap: 0 }
    const named = (g, name, c) => ({ sg: g, sgName: name, sgCircuit: c })
    expect(formatsOf({ ex: [slot(1, named('e', '2 · Strength · every 2 min × 6', every)), slot(2, named('e', '2 · Strength · every 2 min × 6', every))] })).toEqual(['intervals'])
    const three = { mode: 'circuit', rounds: 3, gap: 0 }
    expect(formatsOf({ ex: [
      slot(1, named('a', '1 · Main · 3 rounds', three)), slot(2, named('a', '1 · Main · 3 rounds', three)),
      slot(3, named('e', '2 · Strength · every 2 min × 6', every)), slot(4, named('e', '2 · Strength · every 2 min × 6', every)),
    ] })).toEqual(['circuit', 'intervals'])
  })

  it('EMOM, AMRAP and work / rest on one station are intervals', () => {
    expect(formatsOf({ ex: [slot(1, clock('e', { mode: 'emom', every: 60, count: 10 })), slot(2, clock('e', { mode: 'emom', every: 60, count: 10 }))] })).toEqual(['intervals'])
    expect(formatsOf({ ex: [slot(1, clock('a', { mode: 'amrap', cap: 600 })), slot(2, clock('a', { mode: 'amrap', cap: 600 }))] })).toEqual(['intervals'])
    expect(formatsOf({ ex: [slot(1, clock('t', { mode: 'intervals', work: 20, rest: 10, rounds: 8 }))] })).toEqual(['intervals'])
  })

  it('a mixed routine has every format it holds', () => {
    const ex = [
      slot(1), // a main lift, straight
      slot(2, sg('s')), slot(3, sg('s')),
      slot(4, clock('c', { mode: 'circuit', rounds: 2 })), slot(5, clock('c', { mode: 'circuit', rounds: 2 })),
      slot(6, clock('e', { mode: 'emom', every: 60, count: 8 })),
    ]
    expect(formatsOf({ ex })).toEqual(['straight', 'superset', 'circuit', 'intervals'])
  })

  it('a warm-up at the start does not count as straight sets when other work follows', () => {
    const c = { mode: 'circuit', rounds: 3 }
    const circuit = [slot(10, clock('c', c)), slot(11, clock('c', c))]
    expect(formatsOf({ ex: [slot(1, { mode: 'cardio', min: 5 }), ...circuit] })).toEqual(['circuit'])
    expect(formatsOf({ ex: [slot(1, { mode: 'time', sec: 60 }), ...circuit] })).toEqual(['circuit'])
    expect(formatsOf({ ex: [slot(1, { sg: 'w', sgName: 'Warm-up' }), ...circuit] })).toEqual(['circuit'])
    // A lift first is real work: straight sets and a circuit.
    expect(formatsOf({ ex: [slot(1), ...circuit] })).toEqual(['straight', 'circuit'])
    // Timed pieces with nothing else after them are the workout itself.
    expect(formatsOf({ ex: [slot(1, { mode: 'time', sec: 60 }), slot(2, { mode: 'time', sec: 60 })] })).toEqual(['straight'])
  })

  it('a group split in two places reads as two blocks', () => {
    expect(formatsOf({ ex: [slot(1, sg('a')), slot(2), slot(3, sg('a'))] })).toEqual(['straight'])
  })

  it('ignores empty slots', () => {
    expect(formatsOf({ ex: [null, { sets: 3 }, slot(1, sg('a')), slot(2, sg('a'))] })).toEqual(['superset'])
  })
})
