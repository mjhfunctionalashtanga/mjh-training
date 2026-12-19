import { describe, expect, it } from 'vitest'
import { buildPlan, undoBuild, defaultDays, pickDays, ownRoutines, bringIn } from './build-plan.ts'
import { libraryRoutines } from './starter.js'
import { saveProgram, runningProgram } from './step-programs.ts'
import { queueOf } from './queue.js'
import { defaultChoice } from './version-picker.ts'

const TODAY = '2026-12-16'
const NOW = Date.parse('2026-12-16T08:00:00Z')
const R = (id, name, ex = [{ id: '0025', sets: 3, reps: 8 }]) => ({ id, name, ex })
const base = () => ({
  routines: [R('a', 'Upper A'), R('b', 'Lower A', [{ id: '0043', sets: 3, reps: 8 }]), R('c', 'Upper B'), R('k', 'Class 003 · Studio'),
    { ...R('p', 'Sam · Glutes'), people: ['p1'] }, { ...R('x', 'Built one'), built: { on: TODAY } }],
  workouts: [], week: {}, dayPlan: {}, programmes: {}, programme: null, rotation: null, queue: null, scheduleMode: null,
})
const way = { how: 'superset', with: 'none', minutes: 30, bar: true }

describe('build a plan', () => {
  it('offers the fixed week\'s days, else Mon Wed Fri', () => {
    expect(defaultDays(base())).toEqual([1, 3, 5])
    expect(defaultDays({ ...base(), week: { 2: ['a'], 4: ['b'], 6: [] } })).toEqual([2, 4])
  })
  it('uses only your own routines (no class, no one else\'s, nothing built for a day)', () => {
    expect(ownRoutines(base()).map(r => r.id)).toEqual(['a', 'b', 'c'])
    expect(pickDays(base(), 3).sort()).toEqual(['a', 'b', 'c'])
  })
  it('from your routines: one step a day, started, with the way every day opens on', () => {
    const S = base()
    const r = buildPlan(S, { source: { from: 'routines', routineIds: ['a', 'b'] }, days: [1, 4], way }, { today: TODAY, now: NOW, id: 'pl' })
    expect(r.id).toBe('pl')
    const run = runningProgram(S)
    expect(run.program.steps.map(s => s.versions[0].routineId)).toEqual(['a', 'b'])
    expect(run.program.trainDays).toEqual([1, 4])
    expect(run.program.how).toEqual({ how: 'superset', with: 'none', bar: true })
    expect(run.program.minutes).toBe(30)
    expect(queueOf(S).ids).toEqual(['a', 'b'])
    expect(defaultChoice(run.program, run.program.steps[0].versions[0], S.routines)).toMatchObject({ how: 'superset', with: 'none', bar: true, minutes: 30 })
  })
  it('from a program you have: it starts with your days and way', () => {
    const S = base()
    saveProgram(S, { id: 'pg', name: 'Coach 2-day', steps: [{ id: 's1', name: 'Day 1', versions: [{ routineId: 'a', label: '' }] }, { id: 's2', name: 'Day 2', versions: [{ routineId: 'b', label: '' }] }] })
    buildPlan(S, { source: { from: 'program', programId: 'pg' }, days: [2, 5], way: { how: 'sets', with: 'presets' } }, { today: TODAY, now: NOW })
    expect(runningProgram(S).program.id).toBe('pg')
    expect(runningProgram(S).program.trainDays).toEqual([2, 5])
  })
  it('Pick for me picks the days; fewer than two is no plan', () => {
    const S = base()
    expect(buildPlan(S, { source: { from: 'pick', count: 3 }, days: [1, 3, 5], way }, { today: TODAY, now: NOW }).id).toBeTruthy()
    expect(runningProgram(S).program.steps).toHaveLength(3)
    expect(buildPlan(base(), { source: { from: 'routines', routineIds: ['a'] }, days: [1], way }, { today: TODAY, now: NOW })).toBeNull()
  })
  it('replaces the fixed week (stopping the program brings it back); one version of a day', async () => {
    const { stopProgram } = await import('./step-programs.ts')
    const S = { ...base(), week: { 1: ['a'], 3: ['b'] }, routines: [...base().routines, R('s', 'Studio · Upper A')] }
    expect(pickDays(S, 6).filter(id => id === 'a' || id === 's')).toEqual(['a'])
    buildPlan(S, { source: { from: 'routines', routineIds: ['a', 'b'] }, days: [1, 4], way }, { today: TODAY, now: NOW })
    expect(S.week).toEqual({})
    stopProgram(S, TODAY, NOW)
    expect(S.week).toEqual({ 1: ['a'], 3: ['b'] })
  })
  it('Undo puts back what was there', () => {
    const S = { ...base(), week: { 2: ['c'] } }
    const { snap } = buildPlan(S, { source: { from: 'routines', routineIds: ['a', 'b'] }, days: [1, 4], way }, { today: TODAY, now: NOW })
    undoBuild(S, snap)
    expect(runningProgram(S)).toBeNull()
    expect(S.programmes).toEqual({})
    expect(S.week).toEqual({ 2: ['c'] })
  })

  it('bringIn copies picks from outside your list with fresh ids, in order, and leaves yours alone', () => {
    const S = base()
    const lib = [{ id: 'builtin-x-push', name: 'Push', ex: [{ id: '0025', sets: 3, reps: 8 }], builtin: true }]
    const { ids, added } = bringIn(S, ['a', 'builtin-x-push', 'gone'], lib)
    expect(ids[0]).toBe('a')
    expect(ids[1]).not.toBe('builtin-x-push')
    expect(ids[2]).toBe('gone')
    expect(added).toEqual([ids[1]])
    const copy = S.routines.find(r => r.id === ids[1])
    expect(copy).toMatchObject({ name: 'Push' })
    expect(copy.builtin).toBeUndefined()
    lib[0].ex[0].sets = 9
    expect(copy.ex[0].sets).toBe(3)
  })

  it('a plan from the library: copies come in, Undo takes them out, and a failed plan leaves none behind', () => {
    const S = base()
    const lib = libraryRoutines()
    expect(lib.length).toBeGreaterThan(2)
    expect(new Set(lib.map(r => r.id)).size).toBe(lib.length)
    expect(new Set(lib.map(r => r.name)).size).toBe(lib.length)
    const n = S.routines.length
    const made = buildPlan(S, { source: { from: 'routines', routineIds: ['a', lib[0].id] }, days: [1, 4], way: { how: 'sets', with: 'presets' }, library: lib }, { today: TODAY, now: NOW })
    expect(S.routines.length).toBe(n + 1)
    expect(runningProgram(S).program.steps[1].versions[0].routineId).toBe(made.snap.added[0])
    undoBuild(S, made.snap)
    expect(S.routines.length).toBe(n)
    const none = buildPlan(S, { source: { from: 'routines', routineIds: [lib[1].id] }, days: [1], way: { how: 'sets', with: 'presets' }, library: lib }, { today: TODAY, now: NOW })
    expect(none).toBeNull()
    expect(S.routines.length).toBe(n)
  })
})
