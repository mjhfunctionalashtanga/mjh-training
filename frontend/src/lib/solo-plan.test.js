import { describe, it, expect } from 'vitest'
import { soloSteps, soloRoutines, startRun, afterSet, nextStep, runFinished } from './solo-plan.ts'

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
