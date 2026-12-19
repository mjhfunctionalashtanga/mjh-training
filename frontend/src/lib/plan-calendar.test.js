import { describe, expect, it } from 'vitest'
import { calendarRange, memberRange, loopAhead, nextPlanned, monthGrid, weekStartFor, addDays } from './plan-calendar.ts'
import { saveProgram, startProgram } from './step-programs.ts'
import { saveRotation } from './rotation.js'
import { effectiveRoutineIds } from './history.js'

const TODAY = '2026-12-16' // a Wednesday
const NOW = Date.parse('2026-12-16T08:00:00Z')
const R = (id, name) => ({ id, name, ex: [{ id: '0025' }] })
const base = (over = {}) => ({
  routines: ['a', 'b', 'c', 'x', 'y'].map(id => R(id, id.toUpperCase())),
  workouts: [], week: {}, dayPlan: {}, dayNotes: {}, programmes: {}, programme: null, rotation: null, queue: null, scheduleMode: null, ...over,
})
const loop = (S, ids) => { saveRotation(S, ids, '', TODAY, NOW); return S }

describe('today is Home\'s answer', () => {
  it('whatever the plan, today is effectiveRoutineIds', () => {
    for (const S of [base({ week: { 3: ['x'] } }), loop(base({ week: { 3: ['x'] } }), ['a', 'b']), base({ dayPlan: { [TODAY]: 'y' } })]) {
      const d = calendarRange(S, TODAY, TODAY, TODAY)[TODAY]
      expect(d.planned.map(p => p.routineId)).toEqual(effectiveRoutineIds(S, TODAY, TODAY))
      expect(d.today).toBe(true)
    }
  })
  it('a workout done today makes the day done', () => {
    const S = base({ week: { 3: ['x'] }, workouts: [{ id: 'w', d: TODAY, name: 'X', routineIds: ['x'] }] })
    expect(calendarRange(S, TODAY, TODAY, TODAY)[TODAY]).toMatchObject({ state: 'done', done: [{ id: 'w', name: 'X' }] })
  })
})

describe('looking ahead', () => {
  it('a loop of your own: the rest of its round, one a day, then nothing', () => {
    const S = loop(base(), ['a', 'b', 'c'])
    expect(loopAhead(S, TODAY, addDays(TODAY, 10))).toEqual({ '2026-12-17': 'b', '2026-12-18': 'c' })
  })
  it('a day off or a day of its own takes the day; a pinned session sits on its day', () => {
    const S = loop(base({ dayPlan: { '2026-12-17': 'rest', '2026-12-18': 'x', '2026-12-20': 'b' } }), ['a', 'b', 'c'])
    expect(loopAhead(S, TODAY, '2026-12-22')).toEqual({ '2026-12-19': 'c', '2026-12-20': 'b' })
    const cal = calendarRange(S, TODAY, '2026-12-20', TODAY)
    expect(cal['2026-12-17'].state).toBe('rest')
    expect(cal['2026-12-18'].planned.map(p => [p.routineId, p.from])).toEqual([['x', 'day']])
  })
  it('a program runs on its train days, round after round, with its steps', () => {
    const S = base()
    saveProgram(S, { id: 'pg', name: 'P', trainDays: [1, 3, 5], steps: [
      { id: 's1', name: 'Day 1', versions: [{ routineId: 'a', label: '' }, { routineId: 'x', label: 'Studio' }] },
      { id: 's2', name: 'Day 2', versions: [{ routineId: 'b', label: '' }] },
    ] })
    startProgram(S, 'pg', { version: '', today: TODAY, now: NOW })
    const ahead = loopAhead(S, TODAY, '2026-12-28')
    // Wed today (a), then Fri b, Mon a, Wed b, Fri a, Mon b
    expect(ahead).toEqual({ '2026-12-18': 'b', '2026-12-21': 'a', '2026-12-23': 'b', '2026-12-25': 'a', '2026-12-28': 'b' })
    const fri = calendarRange(S, '2026-12-18', '2026-12-18', TODAY)['2026-12-18']
    expect(fri.planned[0]).toMatchObject({ routineId: 'b', from: 'loop', step: { programId: 'pg', stepId: 's2', index: 1, label: '' } })
  })
  it('weekday routines ride along beside the loop', () => {
    const S = loop(base({ week: { 4: ['y'] } }), ['a', 'b'])
    expect(calendarRange(S, '2026-12-17', '2026-12-17', TODAY)['2026-12-17'].planned.map(p => p.routineId)).toEqual(['b', 'y'])
  })
  it('names the next day with something to do', () => {
    const S = loop(base({ workouts: [{ id: 'w', d: TODAY, start: NOW + 5, routineIds: ['a'], name: 'A' }] }), ['a', 'b'])
    expect(nextPlanned(S, TODAY)).toMatchObject({ iso: TODAY, items: [{ routineId: 'b' }] })
    const T = base({ week: { 5: ['x'] } })
    expect(nextPlanned(T, TODAY)).toMatchObject({ iso: '2026-12-18', items: [{ routineId: 'x', from: 'week' }] })
  })
})

describe('missed is soft', () => {
  it('a standing weekday never paints the weeks behind you; a day planned on its date does, unless noted', () => {
    const S = base({ week: { 1: ['x'], 2: ['x'] }, dayPlan: { '2026-12-14': 'y', '2026-12-15': 'y' }, dayNotes: { '2026-12-15': { tag: 'sick', _ts: 1 } } })
    const cal = calendarRange(S, '2026-12-07', '2026-12-15', TODAY)
    expect(cal['2026-12-07'].state).toBe('none')
    expect(cal['2026-12-14'].state).toBe('missed')
    expect(cal['2026-12-15'].state).toBe('none')
  })
})

describe('ranges', () => {
  it('weeks and month grids follow the week start', () => {
    expect(weekStartFor(TODAY, 1)).toBe('2026-12-14')
    expect(weekStartFor(TODAY, 0)).toBe('2026-12-13')
    const g = monthGrid(2026, 11, 1)
    expect(g[0]).toBe('2026-11-30')
    expect(g.length % 7).toBe(0)
    expect(g.at(-1)).toBe('2027-01-03')
  })
})

describe('a client\'s calendar', () => {
  it('their days trained, and their weekdays from today on', () => {
    const cal = memberRange({ done: [{ d: '2026-12-14', name: 'Glutes A' }], days: { 1: 'a', 4: 'b' }, routines: [R('a', 'Glutes A'), R('b', 'Glutes B')] }, '2026-12-14', '2026-12-21', TODAY)
    expect(cal['2026-12-14']).toMatchObject({ state: 'done', done: [{ name: 'Glutes A' }] })
    expect(cal['2026-12-17']).toMatchObject({ state: 'planned', planned: [{ routineId: 'b' }] })
    expect(cal['2026-12-21'].planned[0].routineId).toBe('a')
    expect(cal['2026-12-15'].state).toBe('none')
  })
})
