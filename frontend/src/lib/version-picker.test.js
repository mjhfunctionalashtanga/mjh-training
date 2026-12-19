import { describe, expect, it } from 'vitest'
import { durationOf, nearestDuration, kindOf, withOf, classify, resolve, savedChips, baseOf, choiceOf, defaultChoice, rememberChoice, versionForToday, dueRestores, settleProgram, detailOf } from './version-picker.ts'
import { saveProgram, startProgram, runningProgram } from './step-programs.ts'
import { queueOf } from './queue.js'

const TODAY = '2026-12-16'
const NOW = Date.parse('2026-12-16T08:00:00Z')
const slot = id => ({ id, sets: 3, reps: 8 })
const machine = id => ({ id, vitruvian: { mode: 'oldschool' } })
const clocked = (sg, mode, ids) => ids.map(id => ({ id, sg, sgCircuit: { mode } }))
const R = (id, name, ex) => ({ id, name, ex })
const routines = [
  R('g1', 'Coach · Day 1 · Bench', [slot('0025'), slot('0405')]),
  R('s1', 'Coach · Studio · Day 1 · Bench', [slot('0025'), { id: '0405', sg: 'a' }, { id: '0662', sg: 'a' }]),
  R('v1', 'Coach · Vitruvian · Day 1 · Bench', [machine('0025'), machine('0405')]),
  R('c1', 'Coach · Circuit · Day 1 · Bench', clocked('b', 'amrap', ['0025', '0662', '0549'])),
  R('e1', 'Coach · Circuit 2 · Day 1 · Bench', clocked('c', 'intervals', ['0025', '0662'])),
  R('g2', 'Coach · Day 2 · Squat', [slot('0043')]),
  R('h2', 'Coach · Home · Day 2 · Squat', [slot('1760')]),
]
const step1 = { id: 'a', name: 'Day 1 · Bench', versions: [
  { routineId: 'g1', label: '' }, { routineId: 's1', label: 'Studio' }, { routineId: 'v1', label: 'Vitruvian' }, { routineId: 'c1', label: 'Circuit' }, { routineId: 'e1', label: 'Circuit 2' }] }
const step2 = { id: 'b', name: 'Day 2 · Squat', versions: [{ routineId: 'g2', label: '' }, { routineId: 'h2', label: 'Home' }] }

const bw = R('b1', 'Coach · Body weight · Day 1 · Bench', [slot('0662'), slot('0652')])
const P = { with: 'presets' }

describe('what a version is', () => {
  it('reads how from the blocks and with what from the kit', () => {
    expect(routines.map(r => kindOf(r))).toEqual(['sets', 'superset', 'sets', 'amrap', 'timed', 'sets', 'sets'])
    expect(routines.map(r => withOf(r))).toEqual(['presets', 'presets', 'vitruvian', 'presets', 'presets', 'presets', 'presets'])
    expect(withOf(bw, () => ({ eq: 'body weight', n: 'push-up' }))).toBe('none')
    expect(choiceOf(step1.versions[3], routines)).toEqual({ how: 'circuit', circuit: 'amrap', with: 'presets', preset: 'c1' })
    expect(choiceOf(step1.versions[2], routines)).toEqual({ how: 'sets', with: 'vitruvian' })
  })
  it('builds from the studio version, else the plain one', () => {
    expect(baseOf(step1, routines)).toEqual(step1.versions[1])
    expect(baseOf(step2, routines)).toEqual(step2.versions[0])
  })
})

describe('resolving a choice', () => {
  it('takes the saved version that is both', () => {
    expect(resolve(step1, { how: 'sets', with: 'vitruvian' }, routines)).toEqual({ kind: 'saved', version: step1.versions[2] })
    expect(resolve(step1, { how: 'sets', ...P }, routines)).toEqual({ kind: 'saved', version: step1.versions[0] })
    expect(resolve(step1, { how: 'superset', ...P }, routines)).toEqual({ kind: 'saved', version: step1.versions[1] })
    expect(resolve(step1, { how: 'circuit', circuit: 'timed', ...P }, routines)).toEqual({ kind: 'saved', version: step1.versions[4] })
  })
  it('asks for one to be built when none is saved, with the closest meanwhile', () => {
    const r = resolve(step1, { how: 'circuit', circuit: 'emom', ...P }, routines)
    expect(r.kind).toBe('build')
    expect(r.request).toEqual({ how: 'emom', with: 'presets', step: step1, base: step1.versions[1] })
    const n = resolve(step1, { how: 'superset', with: 'vitruvian' }, routines)
    expect(n.request.with).toBe('vitruvian')
    expect(n.closest).toEqual(step1.versions[2])
    // Nothing with no kit: the same way with other kit.
    expect(resolve(step1, { how: 'sets', with: 'none' }, routines).closest).toEqual(step1.versions[0])
  })
  it('free reign is no version at all', () => {
    expect(resolve(step1, { how: 'free', ...P }, routines)).toEqual({ kind: 'free' })
  })
  it('marks which chips have a saved version behind them', () => {
    const c = savedChips(step1, { how: 'sets', ...P }, routines)
    expect(c.how).toEqual({ sets: true, superset: true, amrap: true, emom: false, timed: true })
    expect(c.with).toEqual({ none: false, vitruvian: true, presets: true })
  })
  it('opens on the last choice for the program, else what the version running is', () => {
    const m = durationOf(routines[2])
    expect(defaultChoice({}, step1.versions[2], routines)).toEqual({ how: 'sets', with: 'vitruvian', minutes: m })
    expect(defaultChoice({ how: { how: 'circuit', circuit: 'emom', with: 'presets' } }, step1.versions[0], routines)).toEqual({ how: 'circuit', circuit: 'emom', with: 'presets', preset: 'g1', minutes: durationOf(routines[0]) })
    expect(defaultChoice({}, null, routines)).toEqual({ how: 'sets', with: 'presets' })
  })
  it('Duration: the day as written matches, another length asks for a build of that length', () => {
    expect([10, 17, 25, 40, 52, 90].map(nearestDuration)).toEqual([15, 15, 20, 45, 45, 60])
    const own = durationOf(routines[0])
    expect(resolve(step1, { how: 'sets', with: 'presets', minutes: own }, routines)).toEqual({ kind: 'saved', version: step1.versions[0] })
    const other = own === 60 ? 15 : 60
    const r = resolve(step1, { how: 'sets', with: 'presets', minutes: other }, routines)
    expect(r.kind).toBe('build')
    expect(r.request.minutes).toBe(other)
    expect(savedChips(step1, { how: 'sets', with: 'presets', minutes: own }, routines).minutes[other]).toBe(false)
    expect(savedChips(step1, { how: 'sets', with: 'presets', minutes: own }, routines).minutes[own]).toBe(true)
    expect(resolve(step1, { how: 'free', with: 'presets', minutes: 30 }, routines)).toEqual({ kind: 'free', minutes: 30 })
  })
  it('says what a version is in a line', () => {
    const words = { exercises: n => `${n} exercises`, about: m => `about ${m} min` }
    expect(detailOf(routines[0], 'Kettlebells', words)).toMatch(/^Kettlebells · 2 exercises · about \d+ min$/)
  })
})

describe('a version for today only', () => {
  const running = () => {
    const S = { routines, workouts: [], week: {}, dayPlan: {}, programmes: {}, programme: null, rotation: null, queue: null, scheduleMode: null }
    saveProgram(S, { id: 'pg', name: 'Coach 2-day', version: '', steps: [step1, step2] })
    startProgram(S, 'pg', { today: TODAY, now: NOW })
    return S
  }
  it('remembers the last choice on the program', () => {
    const S = running()
    expect(rememberChoice(S, 'pg', { how: 'circuit', circuit: 'emom', with: 'none' })).toBe(true)
    expect(runningProgram(S).program.how).toEqual({ how: 'circuit', circuit: 'emom', with: 'none' })
    expect(rememberChoice(S, 'pg', { how: 'circuit', circuit: 'emom', with: 'none' })).toBe(false)
  })
  it('runs it today, then puts the version back the next day when it was not trained', () => {
    const S = running()
    expect(queueOf(S).ids[0]).toBe('g1')
    versionForToday(S, 'pg', 'a', 'v1', TODAY, NOW)
    expect(queueOf(S).ids[0]).toBe('v1')
    expect(dueRestores(S, TODAY)).toEqual([])
    expect(dueRestores(S, '2026-12-17')).toEqual([{ stepId: 'a', pick: null }])
    expect(settleProgram(S, '2026-12-17', NOW + 864e5)).toBe(1)
    expect(queueOf(S).ids[0]).toBe('g1')
    expect(runningProgram(S).program.steps[0].pick).toBeUndefined()
    expect(runningProgram(S).program.restore).toBeUndefined()
  })
  it('trained today, it counts for the step, and stays until the next round', () => {
    const S = running()
    versionForToday(S, 'pg', 'a', 'v1', TODAY, NOW)
    S.workouts.push({ id: 'w', d: TODAY, start: NOW + 3600e3, end: NOW + 7200e3, routineId: 'v1', routineIds: ['v1'], entries: [] })
    expect(dueRestores(S, '2026-12-17')).toEqual([])
  })
})

describe('keeping it from now on', () => {
  it('forgets the version it would go back to', async () => {
    const { keepVersion, forTodayOnly } = await import('./version-picker.ts')
    const S = { routines, workouts: [], week: {}, dayPlan: {}, programmes: {}, programme: null, rotation: null, queue: null, scheduleMode: null }
    saveProgram(S, { id: 'pg', name: 'Coach 2-day', version: '', steps: [step1, step2] })
    startProgram(S, 'pg', { today: TODAY, now: NOW })
    versionForToday(S, 'pg', 'a', 'v1', TODAY, NOW)
    expect(forTodayOnly(runningProgram(S).program, 'a')).toBe(true)
    expect(keepVersion(S, 'pg', 'a')).toBe(true)
    expect(forTodayOnly(runningProgram(S).program, 'a')).toBe(false)
    expect(settleProgram(S, '2026-12-17', NOW + 864e5)).toBe(0)
    expect(queueOf(S).ids[0]).toBe('v1')
  })
})
