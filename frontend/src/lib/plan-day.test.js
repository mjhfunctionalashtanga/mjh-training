import { describe, expect, it } from 'vitest'
import { planOn, clearDay, canMove, moveItem, swapDay } from './plan-day.ts'
import { calendarRange, loopAhead } from './plan-calendar.ts'
import { saveProgram, startProgram } from './step-programs.ts'
import { saveRotation } from './rotation.js'
import { queueOf } from './queue.js'

const TODAY = '2026-12-16'
const NOW = Date.parse('2026-12-16T08:00:00Z')
const R = id => ({ id, name: id.toUpperCase(), ex: [{ id: '0025' }] })
const base = () => ({ routines: ['a', 'b', 'c', 'x', 'av'].map(R), workouts: [], week: { 5: ['x'] }, dayPlan: {}, programmes: {}, programme: null, rotation: null, queue: null })
const day = (S, iso) => calendarRange(S, iso, iso, TODAY)[iso]

describe('a day of the plan', () => {
  it('plans, rests and clears a date', () => {
    const S = base()
    planOn(S, '2026-12-17', 'x')
    expect(day(S, '2026-12-17').planned.map(p => [p.routineId, p.from])).toEqual([['x', 'day']])
    planOn(S, '2026-12-17', 'rest')
    expect(day(S, '2026-12-17').state).toBe('rest')
    clearDay(S, '2026-12-17')
    expect(S.dayPlan).toEqual({})
  })
  it('a loop session moves to another day and the loop keeps its order around it', () => {
    const S = base()
    saveRotation(S, ['a', 'b', 'c'], '', TODAY, NOW)
    const b = day(S, '2026-12-17').planned[0]
    expect(b.routineId).toBe('b')
    expect(canMove(S, b, TODAY)).toBe(true)
    expect(moveItem(S, '2026-12-17', '2026-12-20', b, TODAY)).toBe(true)
    expect(loopAhead(S, TODAY, '2026-12-21')).toEqual({ '2026-12-17': 'c', '2026-12-20': 'b' })
  })
  it('today\'s session moved: today offers the next one', () => {
    const S = base()
    saveRotation(S, ['a', 'b'], '', TODAY, NOW)
    const a = day(S, TODAY).planned[0]
    moveItem(S, TODAY, '2026-12-18', a, TODAY)
    expect(day(S, TODAY).planned.map(p => p.routineId)).toEqual(['b'])
  })
  it('a weekday routine leaves its day for the new one', () => {
    const S = base()
    const x = day(S, '2026-12-18').planned[0]
    moveItem(S, '2026-12-18', '2026-12-19', x, TODAY)
    expect(day(S, '2026-12-18').state).toBe('rest')
    expect(day(S, '2026-12-19').planned[0].routineId).toBe('x')
  })
  it('swap: another version changes the step; anything else is the day\'s own', () => {
    const S = base()
    saveProgram(S, { id: 'pg', name: 'P', steps: [
      { id: 's1', name: 'Day 1', versions: [{ routineId: 'a', label: '' }, { routineId: 'av', label: 'Vitruvian' }] },
      { id: 's2', name: 'Day 2', versions: [{ routineId: 'b', label: '' }] },
    ] })
    startProgram(S, 'pg', { version: '', today: TODAY, now: NOW })
    const a = day(S, TODAY).planned[0]
    expect(swapDay(S, TODAY, a, 'av', TODAY, NOW + 1)).toBe('version')
    expect(queueOf(S).ids).toEqual(['av', 'b'])
    expect(day(S, TODAY).planned[0].routineId).toBe('av')
    const b = day(S, '2026-12-17').planned[0]
    expect(swapDay(S, '2026-12-17', b, 'x', TODAY)).toBe('day')
    expect(S.dayPlan['2026-12-17']).toBe('x')
    // the step moves on to the next day
    expect(loopAhead(S, TODAY, '2026-12-19')['2026-12-18']).toBe('b')
  })
})
