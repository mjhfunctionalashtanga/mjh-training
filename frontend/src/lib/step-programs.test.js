import { describe, expect, it } from 'vitest'
import { cleanProgram, saveProgram, startProgram, stopProgram, runningProgram, chooseVersion, stepOf, stepStates, versionLabels, stepPrograms, programsFor } from './step-programs.ts'
import { programmeChip, programmeStatus, programmesOf } from './programmes.js'
import { queueOf } from './queue.js'
import { effectiveRoutineIds } from './history.js'
import { saveRotation } from './rotation.js'

const TODAY = '2026-12-16'
const NOW = Date.parse('2026-12-16T08:00:00Z')
const R = (id, name) => ({ id, name, ex: [{ id: '0025' }] })
const base = () => ({
  routines: [R('p1', 'Coach · Day 1 · Bench'), R('s1', 'Coach · Studio · Day 1 · Bench'), R('v1', 'Coach · Vitruvian · Day 1 · Bench'),
    R('p2', 'Coach · Day 2 · Squat'), R('s2', 'Coach · Studio · Day 2 · Squat'), R('own', 'Hip opener')],
  workouts: [], week: { 3: ['own'] }, dayPlan: {}, programmes: {}, programme: null, rotation: null, queue: null, scheduleMode: null,
})
const prog = {
  id: 'pg', name: 'Coach 2-day', version: '',
  steps: [
    { id: 'a', name: 'Day 1 · Bench', versions: [{ routineId: 'p1', label: '' }, { routineId: 's1', label: 'Studio' }, { routineId: 'v1', label: 'Vitruvian' }] },
    { id: 'b', name: 'Day 2 · Squat', versions: [{ routineId: 'p2', label: '' }, { routineId: 's2', label: 'Studio' }] },
  ],
}

describe('a program as stored', () => {
  it('works out its loop from the version, falls back to the plain one, keeps one week', () => {
    const S = base()
    const p = cleanProgram(S, { ...prog, version: 'Vitruvian', trainDays: [2, 1, 9, 1] })
    expect(p.sequence).toEqual(['v1', 'p2'])
    expect(p.weeks).toEqual([{}])
    expect(p.trainDays).toEqual([1, 2])
    expect(versionLabels(p)).toEqual(['', 'Studio', 'Vitruvian'])
    expect(cleanProgram(S, { id: 'x', steps: [{ versions: [] }] })).toBe(null)
  })
  it('sits among the programmes, but the Programmes list and chip leave it alone', () => {
    const S = base()
    saveProgram(S, prog)
    expect(stepPrograms(S).map(p => p.id)).toEqual(['pg'])
    expect(programsFor(S).map(p => p.id)).toEqual(['pg'])
    expect(programsFor(S, 'cp1')).toEqual([])
    expect(programmesOf(S).length).toBe(1)
  })
})

describe('running a program', () => {
  it('writes its loop into the rotation, keeps your plan and puts it back', () => {
    const S = base()
    S.rotation = { id: 'mine', sequence: ['own'], label: '' }
    saveRotation(S, ['own'], '', TODAY, NOW - 1000)
    saveProgram(S, prog)
    expect(startProgram(S, 'pg', { version: 'Studio', today: TODAY, now: NOW })).toBe(true)
    expect(queueOf(S).ids).toEqual(['s1', 's2'])
    expect(effectiveRoutineIds(S, TODAY, TODAY)[0]).toBe('s1')
    expect(runningProgram(S).program.id).toBe('pg')
    // open-ended: no "Week 1 of 1", never done
    expect(programmeChip(S, TODAY)).toBe(null)
    expect(programmeStatus(S, '2027-03-01').done).toBe(false)
    stopProgram(S, TODAY, NOW)
    expect(S.programme).toBe(null)
    expect(S.rotation.id).toBe('mine')
    expect(queueOf(S).ids).toEqual(['own'])
  })
  it('a version picked for a step changes the loop in place, and what was done stays done', () => {
    const S = base()
    saveProgram(S, prog)
    startProgram(S, 'pg', { version: '', today: TODAY, now: NOW })
    S.workouts.push({ id: 'w', d: TODAY, start: NOW + 1000, routineIds: ['p1'], name: 'Coach · Day 1 · Bench', entries: [] })
    expect(chooseVersion(S, 'pg', 'b', 's2', TODAY, NOW + 2000)).toBe(true)
    expect(queueOf(S).ids).toEqual(['p1', 's2'])
    expect(stepStates(S, TODAY).map(x => x.state)).toEqual(['done', 'next'])
    expect(stepOf(S, 's2')).toMatchObject({ index: 1, version: { label: 'Studio' } })
    expect(chooseVersion(S, 'pg', 'b', 'v1')).toBe(false)
  })
  it('a new start runs the version asked for, not last time\'s picks', () => {
    const S = base()
    saveProgram(S, { ...prog, steps: prog.steps.map(s => ({ ...s, pick: s.versions[1].routineId })) })
    startProgram(S, 'pg', { version: 'Vitruvian', today: TODAY, now: NOW })
    expect(queueOf(S).ids).toEqual(['v1', 'p2'])
  })
})

describe('the whole program in another version', () => {
  it('drops each step\'s pick and changes the running loop', async () => {
    const { chooseProgramVersion } = await import('./step-programs.ts')
    const S = base()
    saveProgram(S, prog)
    startProgram(S, 'pg', { version: '', today: TODAY, now: NOW })
    chooseVersion(S, 'pg', 'a', 'v1', TODAY, NOW)
    expect(chooseProgramVersion(S, 'pg', 'Studio', TODAY, NOW)).toBe(true)
    expect(queueOf(S).ids).toEqual(['s1', 's2'])
    expect(runningProgram(S).program.version).toBe('Studio')
  })
})
