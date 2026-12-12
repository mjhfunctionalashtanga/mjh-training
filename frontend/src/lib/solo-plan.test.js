import { describe, it, expect } from 'vitest'
import { soloSteps, soloRoutines, startRun, afterSet, nextStep, runFinished, soloSheetLists, shelfFocus, readSoloFilter, writeSoloFilter, SOLO_FILTER_KEY, shelfChips, filterShelf, shelfMinutes, searchShelf, shelfPicked, SHELF_ALL } from './solo-plan.ts'

const cable = new Set(['0861', '0868'])
const canRun = e => cable.has(String(e.id)) || !!e.vitruvian
const rt = { id: 'r1', name: 'Pull', ex: [
  { id: '0861', sets: 2, reps: 10 },
  { id: '0001', sets: 3, reps: 8 },                       // not a machine exercise
  { id: '0002', sets: '3', reps: '12', vitruvian: { v: 1, mode: 'pump', kgPerCable: 4, reps: 12 } },
  { id: '0868' },
] }

describe('solo plan', () => {
  it('the machine slots of a routine, with their sets and reps', () => {
    expect(soloSteps(rt, canRun)).toEqual([
      { slot: 0, exId: '0861', sets: 2, reps: 10, vitruvian: null },
      { slot: 2, exId: '0002', sets: 3, reps: 12, vitruvian: { v: 1, mode: 'pump', kgPerCable: 4, reps: 12 } },
      { slot: 3, exId: '0868', sets: 1, reps: null, vitruvian: null },
    ])
    expect(soloSteps(null, canRun)).toEqual([])
  })

  it('routines with a step, today\'s first', () => {
    const list = [{ id: 'a', name: 'A', ex: [{ id: '0001' }] }, rt, { id: 'r2', name: 'Legs', ex: [{ id: '0868' }] }]
    expect(soloRoutines(list, canRun).map(r => r.id)).toEqual(['r1', 'r2'])
    expect(soloRoutines(list, canRun, ['r2']).map(r => r.id)).toEqual(['r2', 'r1'])
  })

  it('set by set: each set, then the next step, then done', () => {
    const steps = soloSteps(rt, canRun)
    let run = startRun('r1')
    run = afterSet(run, steps)
    expect(run).toEqual({ routineId: 'r1', step: 0, done: 1 })
    run = afterSet(run, steps)
    expect(run).toEqual({ routineId: 'r1', step: 1, done: 0 })
    run = nextStep(run)
    expect(run.step).toBe(2)
    expect(runFinished(run, steps)).toBe(false)
    run = afterSet(run, steps)
    expect(runFinished(run, steps)).toBe(true)
    expect(afterSet(run, steps)).toBe(run)
  })
})

// Owner, 2026-12-11: "Run a Routine should offer a filter button: <Vitruvian Only> <My Routines>".
describe('the Run a routine chips', () => {
  const solo = [
    { id: 'r1', name: 'Pull day', today: true },
    { id: 'v1', name: 'Vitruvian · Lower · 20 min · 1' },
    { id: 'm1', name: 'Michael · Vitruvian · Day 1' },
  ]
  const shelf = [
    { id: 'v1', name: 'Vitruvian · Lower · 20 min · 1' },
    { id: 'v2', name: 'Vitruvian · Upper Pull · 20 min · 1' },
    { id: 'v3', name: 'Vitruvian · Lower · 30 min · 2' },
  ]

  it('Vitruvian only is the shelf by focus; My routines is the rest, never a shelf workout', () => {
    const l = soloSheetLists(solo, shelf)
    expect(l.vitruvian.map(g => [g.focus, g.items.map(i => i.rest)])).toEqual([['Lower', ['20 min · 1', '30 min · 2']], ['Upper Pull', ['20 min · 1']]])
    expect(l.mine.map(r => r.id)).toEqual(['r1', 'm1'])
    expect(l.counts).toEqual({ vitruvian: 3, mine: 2 })
    expect(soloSheetLists([], []).counts).toEqual({ vitruvian: 0, mine: 0 })
  })

  it('the focus of a shelf name', () => {
    expect(shelfFocus('Vitruvian · Glutes + Core · 45 min · 2')).toEqual({ focus: 'Glutes + Core', rest: '45 min · 2' })
  })

  it('the last chip is kept; My routines when none or the storage fails', () => {
    const m = new Map()
    const store = { getItem: k => m.get(k) ?? null, setItem: (k, v) => m.set(k, v) }
    expect(readSoloFilter(store)).toBe('mine')
    writeSoloFilter('vitruvian', store)
    expect(m.get(SOLO_FILTER_KEY)).toBe('vitruvian')
    expect(readSoloFilter(store)).toBe('vitruvian')
    m.set(SOLO_FILTER_KEY, 'junk')
    expect(readSoloFilter(store)).toBe('mine')
    expect(readSoloFilter({ getItem: () => { throw new Error('no') } })).toBe('mine')
  })
})

// Owner, 2026-12-11: "a small filter on the top of the Vitruvian routines for the grouping, like you did
// for the body parts for exercise".
describe('the shelf chips (focus and length)', () => {
  const n = (focus, min, k) => ({ id: `${focus}-${min}-${k}`, name: `Vitruvian · ${focus} · ${min} min · ${k}` })
  const shelf = [n('Upper Pull', 20, 1), n('Lower', 20, 1), n('Lower', 30, 2), n('Glutes + Core', 45, 1), n('Full Body', 30, 1), n('Upper Push', 20, 1), n('Lower', 45, 3)]
  const keys = row => row.map(c => `${c.key}:${c.count}`)

  it('the length of a shelf name', () => {
    expect(shelfMinutes('Vitruvian · Lower · 20 min · 1')).toBe(20)
    expect(shelfMinutes('Vitruvian · Lower · 45min · v2')).toBe(45)
    expect(shelfMinutes('Vitruvian · Lower')).toBeNull()
  })

  it('All first, then the foci in the fixed order with their counts, then the lengths ascending', () => {
    const c = shelfChips(shelf, shelf)
    expect(keys(c.focus)).toEqual(['all:7', 'Lower:3', 'Upper Push:1', 'Upper Pull:1', 'Full Body:1', 'Glutes + Core:1'])
    expect(keys(c.minutes)).toEqual(['all:7', '20:3', '30:2', '45:2'])
  })

  it('a row follows the other row\'s pick and the search; chips stay even at 0', () => {
    const c = shelfChips(shelf, shelf, { focus: 'Lower', minutes: 'all' })
    expect(keys(c.minutes)).toEqual(['all:3', '20:1', '30:1', '45:1'])
    expect(keys(c.focus)).toEqual(['all:7', 'Lower:3', 'Upper Push:1', 'Upper Pull:1', 'Full Body:1', 'Glutes + Core:1'])
    const c2 = shelfChips(shelf, shelf, { focus: 'all', minutes: '20' })
    expect(keys(c2.focus)).toEqual(['all:3', 'Lower:1', 'Upper Push:1', 'Upper Pull:1', 'Full Body:0', 'Glutes + Core:0'])
    const found = searchShelf(shelf, 'lower')
    expect(keys(shelfChips(shelf, found).focus)[1]).toBe('Lower:3')
    expect(keys(shelfChips(shelf, found).focus)[2]).toBe('Upper Push:0')
  })

  it('an unknown focus comes after the known ones; one value only leaves the row out', () => {
    const c = shelfChips([n('Mobility', 20, 1), n('Lower', 20, 1)], [n('Mobility', 20, 1), n('Lower', 20, 1)])
    expect(c.focus.map(x => x.key)).toEqual(['all', 'Lower', 'Mobility'])
    expect(c.minutes).toEqual([])
    expect(shelfChips([], []).focus).toEqual([])
  })

  it('filters by both picks; the search narrows within them; a number is a whole number', () => {
    expect(filterShelf(shelf, { focus: 'Lower', minutes: '45' }).map(c => c.id)).toEqual(['Lower-45-3'])
    expect(filterShelf(shelf, SHELF_ALL)).toHaveLength(7)
    expect(filterShelf(searchShelf(shelf, 'pull'), { focus: 'Lower', minutes: 'all' })).toEqual([])
    expect(searchShelf(shelf, '2').map(c => c.id)).toEqual(['Lower-30-2'])
    expect(shelfPicked(SHELF_ALL)).toBe(false)
    expect(shelfPicked({ focus: 'all', minutes: '20' })).toBe(true)
  })
})
