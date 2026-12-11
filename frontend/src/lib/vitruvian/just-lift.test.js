// Just Lift: a set with no exercise, filed under the profile's own "Vitruvian lift" (just-lift.ts).
import { describe, it, expect } from 'vitest'
import { JUST_LIFT_ID, JUST_LIFT_NAME, justLiftExercise, withJustLift, isJustLift } from './just-lift.ts'
import { setLogInput, settingsOfResult, markLoggedWorkout } from './log-set.ts'
import { importId } from '../import-csv.js'
import { buildLoggedWorkout, appendLoggedWorkout, resolveExercise } from '../log-workout.js'
import { registerCustom, EXIDX } from '../exercises.js'
import { loadOfWorkouts, muscleGroupsOf } from '../muscles.js'
import { cableExercises } from '../cable-exercises.ts'

const NOW = new Date('2026-12-11T18:30:00').getTime()
const result = (over = {}) => ({
  reason: 'complete', delivered: true, lifterId: 'u1', mode: 'oldSchool', kgPerCable: 7.5, warmup: 3, working: 10, target: 10,
  startedAt: NOW - 40_000, endedAt: NOW, peakKg: 8, repSource: 'position', ...over,
})

/** What the trainer screen does with a finished Just Lift set (VitruvianTrainer.jsx logOwn). */
function fileJustLift(S0, r = result()) {
  const S = { ...S0, customEx: withJustLift(S0.customEx) }
  const built = buildLoggedWorkout(S, setLogInput(r, JUST_LIFT_ID, NOW), { now: NOW })
  if (built.problems) throw new Error(JSON.stringify(built.problems))
  built.customEx = [...(built.customEx || []), justLiftExercise()]
  markLoggedWorkout(built.workout, settingsOfResult(r))
  appendLoggedWorkout(S0, built, { now: NOW, allowDuplicate: true })
  registerCustom(S0.customEx)
  return S0
}

describe('Just Lift', () => {
  it('its id is the one the app gives a new exercise called "Vitruvian lift", on every device', () => {
    expect(JUST_LIFT_ID).toBe(importId('mc', 'vitruvian lift'))
    expect(justLiftExercise()).toMatchObject({ id: JUST_LIFT_ID, n: 'Vitruvian lift', custom: true })
    expect(isJustLift(JUST_LIFT_ID)).toBe(true)
    expect(isJustLift('0861')).toBe(false)
  })

  it('withJustLift adds it once, and leaves a list that has it alone', () => {
    const a = withJustLift([{ id: 'c1', n: 'Mine' }])
    expect(a.map(c => c.id)).toEqual(['c1', JUST_LIFT_ID])
    expect(withJustLift(a)).toBe(a)
    expect(withJustLift(null).map(c => c.id)).toEqual([JUST_LIFT_ID])
  })

  it('a set is filed as "Vitruvian lift": weight × 2, the working reps, marked Vitruvian, the exercise added once', () => {
    const S = { unit: 'kg', workouts: [], customEx: [] }
    fileJustLift(S)
    fileJustLift(S, result({ startedAt: NOW - 10_000, working: 8 }))
    expect(S.customEx.filter(c => c.id === JUST_LIFT_ID)).toHaveLength(1)
    expect(S.workouts).toHaveLength(2)
    const e = S.workouts[0].entries[0]
    expect(e.id).toBe(JUST_LIFT_ID)
    expect(e.sets[0]).toMatchObject({ w: 15, r: 10, src: 'vitruvian' })
    expect(EXIDX[JUST_LIFT_ID].n).toBe(JUST_LIFT_NAME)
    // The same exercise by name for the MCP tool's log_workout.
    expect(resolveExercise(S, 'Vitruvian lift')).toMatchObject({ id: JUST_LIFT_ID })
  })

  it('adds nothing to the muscle map or recovery, and is not offered in the cable picker', () => {
    const S = fileJustLift({ unit: 'kg', workouts: [], customEx: [] })
    expect(muscleGroupsOf(justLiftExercise())).toEqual([])
    expect(loadOfWorkouts(S.workouts)).toEqual({})
    expect(cableExercises([justLiftExercise()])).toEqual([])
  })
})
