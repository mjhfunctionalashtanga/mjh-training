import { describe, expect, it } from 'vitest'
import { EXDB } from './exercises-data.js'
import { CLASS_DAY, GLUTE_DAY, UPPER_DAY } from './pick-for-me-samples.test-helper.js'
import { saveProgram, startProgram, runningProgram } from './step-programs.ts'
import { queueOf } from './queue.js'
import { kindOf, settleProgram, withOf } from './version-picker.ts'
import { buildForStep, runBuilt, keepBuilt, dropUnusedBuilt, defaultAsk, builtLabel, isPassingBuilt } from './pick-apply.ts'

const TODAY = '2026-12-16'
const NOW = Date.parse('2026-12-16T08:00:00Z')
const glute = { ...GLUTE_DAY, id: 'g1', name: 'Coach · Glutes · Studio' }
const upper = { ...UPPER_DAY, id: 'u1', name: 'Coach · Upper' }
const running = () => {
  const S = { routines: [glute, upper], workouts: [], week: {}, dayPlan: {}, programmes: {}, programme: null, rotation: null, queue: null, scheduleMode: null }
  saveProgram(S, { id: 'pg', name: 'Coach 2-day', steps: [{ id: 'a', name: 'Glutes', versions: [{ routineId: 'g1', label: 'Studio' }] }, { id: 'b', name: 'Upper', versions: [{ routineId: 'u1', label: '' }] }] })
  startProgram(S, 'pg', { today: TODAY, now: NOW })
  return S
}
const ask = more => ({ programId: 'pg', stepId: 'a', how: 'superset', with: 'presets', minutes: 30, exercises: EXDB, seed: 1, ...more })

describe('building a day', () => {
  it('builds Supersets from the step, which reads as supersets', () => {
    const v = buildForStep(running(), ask())
    expect(v).not.toBeNull()
    expect(kindOf(v.workout)).toBe('superset')
    expect(v.continuity).toMatchObject({ sourceId: 'g1', step: 'a', programId: 'pg', minutes: 30 })
  })
  it('builds an EMOM, and No equipment is body weight', () => {
    const v = buildForStep(running(), ask({ how: 'emom', with: 'none', minutes: 20 }))
    expect(kindOf(v.workout)).toBe('emom')
    expect(v.continuity.equipment).toEqual(['bodyweight'])
  })
  it('Vitruvian only puts the day on the machine', () => {
    const v = buildForStep(running(), ask({ how: 'sets', with: 'vitruvian', minutes: 45 }))
    expect(withOf(v.workout)).toBe('vitruvian')
    expect(v.workout.ex.some(e => e.vitruvian)).toBe(true)
  })
})

describe('what the build is told', () => {
  it('a class is built for a group; the pull-up bar goes in as kit', () => {
    const S = { routines: [{ ...CLASS_DAY, id: 'k1' }], workouts: [], week: {}, dayPlan: {}, programmes: {}, programme: null, rotation: null, queue: null, scheduleMode: null }
    saveProgram(S, { id: 'pk', name: 'Classes', steps: [{ id: 'a', name: 'Class 003', versions: [{ routineId: 'k1', label: 'Studio' }] }] })
    startProgram(S, 'pk', { today: TODAY, now: NOW })
    expect(buildForStep(S, { programId: 'pk', stepId: 'a', how: 'sets', with: 'presets', minutes: 45, exercises: EXDB, seed: 1 }).continuity.group).toBe(true)
    const solo = running()
    expect(buildForStep(solo, ask({ how: 'sets', with: 'none', kit: ['pullupBar'] })).continuity.kit).toEqual(['pullupBar'])
    expect(buildForStep(solo, ask({ how: 'sets', with: 'none' })).continuity.group).toBe(false)
  })
})

describe('running it for the day only', () => {
  it('runs a built day today, counts it for the step, and takes it away after an untrained day', () => {
    const S = running()
    const v = buildForStep(S, ask())
    expect(runBuilt(S, 'pg', 'a', v, builtLabel('superset', 30), 'pick-1', TODAY, NOW)).toBe('pick-1')
    expect(queueOf(S).ids[0]).toBe('pick-1')
    expect(runningProgram(S).program.steps[0].versions.map(x => x.label)).toEqual(['Studio', 'Supersets · 30 min'])
    expect(isPassingBuilt(S.routines.find(r => r.id === 'pick-1'))).toBe(true)
    settleProgram(S, '2026-12-17', NOW + 864e5)
    expect(dropUnusedBuilt(S, '2026-12-17')).toBe(1)
    expect(S.routines.some(r => r.id === 'pick-1')).toBe(false)
    expect(runningProgram(S).program.steps[0].versions).toEqual([{ routineId: 'g1', label: 'Studio' }])
    expect(queueOf(S).ids[0]).toBe('g1')
  })
  it('kept from now on, it stays in the library and on the step', () => {
    const S = running()
    runBuilt(S, 'pg', 'a', buildForStep(S, ask()), builtLabel('superset', 30), 'pick-1', TODAY, NOW)
    expect(keepBuilt(S, 'pg', 'a', 'pick-1')).toBe(true)
    expect(S.routines.find(r => r.id === 'pick-1').built).toEqual({ on: TODAY, kept: true })
    settleProgram(S, '2026-12-17', NOW + 864e5)
    expect(dropUnusedBuilt(S, '2026-12-17')).toBe(0)
    expect(queueOf(S).ids[0]).toBe('pick-1')
  })
  it('trained, it stays (the log keeps its step)', () => {
    const S = running()
    runBuilt(S, 'pg', 'a', buildForStep(S, ask()), builtLabel('superset', 30), 'pick-1', TODAY, NOW)
    S.workouts.push({ id: 'w', d: TODAY, start: NOW + 3600e3, routineId: 'pick-1', routineIds: ['pick-1'], entries: [] })
    settleProgram(S, '2026-12-17', NOW + 864e5)
    expect(dropUnusedBuilt(S, '2026-12-17')).toBe(0)
  })
  it('with nothing said, asks for the next step with the day as written', () => {
    const a = defaultAsk(running())
    expect(a.step.id).toBe('a')
    expect(a.choice).toMatchObject({ how: 'superset', with: 'presets' })
    expect(a.resolved).toEqual({ kind: 'saved', version: { routineId: 'g1', label: 'Studio' } })
    expect(defaultAsk({ routines: [], programmes: {}, programme: null })).toBeNull()
  })
})
