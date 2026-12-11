import { describe, it, expect } from 'vitest'
import { nameLift, findLift, workoutOf, stillUnnamed } from './name-lift.ts'
import { JUST_LIFT_ID } from './just-lift.ts'

const row = (at, w = 40, r = 10) => ({ w, r, done: true, at, vit: { v: 1, mode: 'oldSchool', reps: 10, kgPerCable: 10 } })
const session = () => ({
  id: 's1',
  entries: [
    { id: '0861', vtr: true, target: { reps: 10 }, sets: [row(1)] },
    { id: JUST_LIFT_ID, vtr: true, target: null, sets: [row(2, 40), row(3, 50, 8)] },
  ],
})

describe('naming a Quick set afterwards', () => {
  it('moves the one row to the exercise, weight, reps and the Vitruvian fields as they were, nothing added', () => {
    const w = session()
    expect(nameLift(w, { workoutId: 's1', at: 3 }, '0001')).toBe(true)
    expect(w.entries.map(e => [e.id, e.sets.map(s => s.at)])).toEqual([['0861', [1]], [JUST_LIFT_ID, [2]], ['0001', [3]]])
    expect(w.entries[2].sets[0]).toEqual(row(3, 50, 8))
    expect(w.entries[2].vtr).toBe(true)
    expect(w.entries.flatMap(e => e.sets)).toHaveLength(3)
  })

  it('an entry holding only that row takes the new id where it stands', () => {
    const w = session()
    nameLift(w, { workoutId: 's1', at: 3 }, '0001')
    expect(nameLift(w, { workoutId: 's1', at: 2 }, '0002')).toBe(true)
    expect(w.entries.map(e => e.id)).toEqual(['0861', '0002', '0001'])
    expect(w.entries[1].target).toBeNull()
  })

  it('twice is once: a set already named is not found again, and nothing is duplicated', () => {
    const w = session()
    expect(nameLift(w, { workoutId: 's1', at: 2 }, '0001')).toBe(true)
    expect(nameLift(w, { workoutId: 's1', at: 2 }, '0001')).toBe(false)
    expect(w.entries.flatMap(e => e.sets)).toHaveLength(3)
  })

  it('a workout of its own (no tick): its one Quick row; with two it does not guess', () => {
    const one = { id: 'w1', entries: [{ id: JUST_LIFT_ID, sets: [{ w: 40, r: 10, done: true }] }] }
    expect(nameLift(one, { workoutId: 'w1', at: null }, '0001')).toBe(true)
    expect(one.entries[0].id).toBe('0001')
    const two = { id: 'w2', entries: [{ id: JUST_LIFT_ID, sets: [{ r: 1 }, { r: 2 }] }] }
    expect(findLift(two, { workoutId: 'w2', at: null })).toBeNull()
    expect(nameLift(two, { workoutId: 'w2', at: null }, '0001')).toBe(false)
  })

  it('never to the Vitruvian lift itself, nor without an exercise', () => {
    expect(nameLift(session(), { workoutId: 's1', at: 2 }, JUST_LIFT_ID)).toBe(false)
    expect(nameLift(session(), { workoutId: 's1', at: 2 }, '')).toBe(false)
  })

  it('finds the workout in progress, else the saved one with that id (the session once finished)', () => {
    const s = session()
    expect(workoutOf({ active: s, workouts: [] }, { workoutId: 's1', at: 2 })).toBe(s)
    expect(workoutOf({ active: null, workouts: [s] }, { workoutId: 's1', at: 2 })).toBe(s)
    expect(stillUnnamed({ active: null, workouts: [s] }, { workoutId: 's1', at: 2 })).toBe(true)
    expect(stillUnnamed({ active: null, workouts: [] }, { workoutId: 's1', at: 2 })).toBe(false)
  })
})
