// The Format row of the routine finder (owner 2026-12-19): Straight sets · Supersets · Circuit ·
// Intervals, read from each routine's structure (lib/routine-format.ts).
import { describe, it, expect } from 'vitest'
import { catalogue, chipRows, filterItems, narrowed, NO_PICK } from './routine-finder.js'

const s = (id, more = {}) => ({ id: String(id), sets: 3, reps: 10, ...more })
const emom = { mode: 'emom', every: 60, count: 10 }
const circ = { mode: 'circuit', rounds: 3 }
const ROUTINES = [
  { id: 'a', name: 'Sam strength', ex: [s(1), s(2)] },
  { id: 'b', name: 'Sam pairs', ex: [s(3, { sg: 'x' }), s(4, { sg: 'x' })] },
  { id: 'c', name: 'Sam mixed', ex: [s(5), s(6, { sg: 'y', sgCircuit: circ }), s(7, { sg: 'y', sgCircuit: circ })] },
  { id: 'd', name: 'Sam minute', ex: [s(8, { sg: 'z', sgCircuit: emom })] },
]
const items = catalogue(ROUTINES, () => null)
const ids = list => list.map(it => it.id)

describe('routine finder: Format', () => {
  it('each item carries its formats', () => {
    expect(items.map(it => it.formats)).toEqual([['straight'], ['superset'], ['straight', 'circuit'], ['intervals']])
  })

  it('a chip row of the formats present, with counts; a mixed routine counts under each', () => {
    expect(chipRows(items, '', NO_PICK).format).toEqual([
      { key: 'all', count: 4 }, { key: 'straight', count: 2 }, { key: 'superset', count: 1 }, { key: 'circuit', count: 1 }, { key: 'intervals', count: 1 },
    ])
  })

  it('a pick narrows the list and counts as narrowed', () => {
    const pick = { ...NO_PICK, format: 'circuit' }
    expect(narrowed('', pick)).toBe(true)
    expect(ids(filterItems(items, '', pick))).toEqual(['c'])
    expect(ids(filterItems(items, '', { ...NO_PICK, format: 'straight' }))).toEqual(['a', 'c'])
  })

  it('a row of one format is left out, as the other rows are', () => {
    expect(chipRows(items.slice(0, 1), '', NO_PICK).format).toEqual([])
  })

  it('items made by hand without formats do not break the row or the filter', () => {
    const bare = [{ id: 'p', name: 'Alex circuit', group: 'own', tags: { focus: [], where: [] } }]
    expect(chipRows(bare, '', NO_PICK).format).toEqual([])
    expect(filterItems(bare, '', { ...NO_PICK, format: 'circuit' })).toEqual([])
    expect(ids(filterItems(bare, '', { time: 'all', focus: 'all', where: 'all', collection: 'all' }))).toEqual(['p'])
  })
})
