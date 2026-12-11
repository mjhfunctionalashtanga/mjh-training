// A finished Vitruvian set into the normal workout history, through the app's own logging helpers
// (lib/log-workout.js buildLoggedWorkout + appendLoggedWorkout, as the typed-workout sheet uses them).
import { describe, it, expect } from 'vitest'
import { setLogInput, settingsOfResult, markLoggedWorkout, remoteWorkoutOf, logOutcome, echoLoadOf, markEchoLoad, DEFAULT_EXERCISE_ID } from './log-set.ts'
import { buildLoggedWorkout, appendLoggedWorkout } from '../log-workout.js'
import { EXIDX } from '../exercises.js'

const NOW = new Date('2026-12-09T18:30:00').getTime()
const result = (over = {}) => ({
  reason: 'complete', delivered: true, lifterId: 'u1', mode: 'oldSchool', kgPerCable: 5, warmup: 3, working: 8, target: 8,
  startedAt: NOW - 45_000, endedAt: NOW, peakKg: 6.1, repSource: 'position', ...over,
})
const S = (over = {}) => ({ unit: 'kg', workouts: [], customEx: [], ...over })

function file(state, r, exId = DEFAULT_EXERCISE_ID) {
  const input = setLogInput(r, exId, NOW)
  const built = buildLoggedWorkout(state, input, { now: NOW })
  if (built.problems) throw new Error(JSON.stringify(built.problems))
  markLoggedWorkout(built.workout, settingsOfResult(r))
  return appendLoggedWorkout(state, built, { now: NOW, allowDuplicate: true })
}

describe('setLogInput', () => {
  it('defaults to the library cable row', () => {
    expect(EXIDX[DEFAULT_EXERCISE_ID].n.toLowerCase()).toContain('cable')
    expect(EXIDX[DEFAULT_EXERCISE_ID].n.toLowerCase()).toContain('row')
  })

  it('one set: weight = kg per cable × 2, the working reps, in kg, ending now', () => {
    const input = setLogInput(result(), DEFAULT_EXERCISE_ID, NOW)
    expect(input).toMatchObject({ date: '2026-12-09', unit: 'kg', durationMin: 1, name: 'Vitruvian', exercises: [{ exercise: DEFAULT_EXERCISE_ID, sets: [{ reps: 8, weight: 10 }] }] })
    expect(input.note).toMatch(/^Vitruvian · Old School · 5 kg per cable · \d\d:\d\d:\d\d$/)
  })

  it('nothing to log without a working rep, or without an exercise', () => {
    expect(setLogInput(result({ working: 0 }), DEFAULT_EXERCISE_ID, NOW)).toBeNull()
    expect(setLogInput(result(), '', NOW)).toBeNull()
  })

  it('Echo logs no set weight and says Echo', () => {
    const input = setLogInput(result({ mode: 'echo', kgPerCable: null, echoLevel: 'hard', eccentricPct: 75 }), DEFAULT_EXERCISE_ID, NOW)
    expect(input.exercises[0].sets[0].weight).toBe(0)
    expect(input.note).toMatch(/^Vitruvian · Echo · /)
  })
})

describe('into the history', () => {
  it('files a normal workout with the set, marked src: vitruvian with the settings it ran', () => {
    const st = S()
    const r = file(st, result())
    expect(r.added).toBe(true)
    expect(st.workouts).toHaveLength(1)
    const e = st.workouts[0].entries[0]
    expect(e.id).toBe(DEFAULT_EXERCISE_ID)
    expect(e.sets[0]).toMatchObject({ w: 10, r: 8, done: true, src: 'vitruvian', vit: { v: 1, mode: 'oldSchool', kgPerCable: 5, reps: 8 } })
  })

  it('an lb profile gets the weight converted, from kg', () => {
    const st = S({ unit: 'lb' })
    file(st, result({ kgPerCable: 10 }))
    expect(st.workouts[0].entries[0].sets[0].w).toBeCloseTo(44.1, 1)
  })

  it('two identical sets in one day are two workouts, not one dropped as a repeat', () => {
    const st = S()
    file(st, result({ startedAt: NOW - 120_000, endedAt: NOW - 90_000 }))
    file(st, result())
    expect(st.workouts).toHaveLength(2)
  })

  it('a workout in progress in the app is left alone', () => {
    const active = { id: 'live', d: '2026-12-09', entries: [] }
    const st = S({ active })
    file(st, result())
    expect(st.active).toBe(active)
    expect(st.workouts).toHaveLength(1)
  })

  it('settingsOfResult: Echo keeps its level and percent', () => {
    expect(settingsOfResult(result({ mode: 'echo', kgPerCable: null, echoLevel: 'harder', eccentricPct: 50, target: 6 })))
      .toEqual({ v: 1, mode: 'echo', echoLevel: 'harder', eccentricPct: 50, reps: 6 })
  })
})

describe('remoteWorkoutOf: the set for someone else\'s history over the API', () => {
  it('the same set: kg per cable × 2, the working reps, src vitruvian, settings as the set\'s vitruvian object, the id given', () => {
    const w = remoteWorkoutOf(result({ kgPerCable: 12 }), { id: 'vt_1', exerciseId: '0861', unit: 'kg', routineId: 'r1', now: NOW })
    expect(w).toMatchObject({ id: 'vt_1', d: '2026-12-09', name: 'Vitruvian', routineIds: ['r1'], start: NOW - 45_000, end: NOW })
    expect(w.entries).toEqual([{ id: '0861', vitruvian: { v: 1, mode: 'oldSchool', reps: 8, kgPerCable: 12 },
      sets: [{ w: 24, r: 8, done: true, src: 'vitruvian', vitruvian: { v: 1, mode: 'oldSchool', reps: 8, kgPerCable: 12 } }] }])
    expect(JSON.stringify(w)).not.toContain('"vit"')
  })
  it('in the receiving profile\'s unit', () => {
    expect(remoteWorkoutOf(result({ kgPerCable: 10 }), { id: 'x', exerciseId: '0861', unit: 'lb', now: NOW }).entries[0].sets[0].w).toBe(44.1)
  })
  it('nothing for a set without a working rep, or without an id', () => {
    expect(remoteWorkoutOf(result({ working: 0 }), { id: 'x', exerciseId: '0861', unit: 'kg' })).toBeNull()
    expect(remoteWorkoutOf(result(), { id: '', exerciseId: '0861', unit: 'kg' })).toBeNull()
  })
})

describe('logOutcome: what the screen does after a save', () => {
  const err = (status, code, extra = {}) => Object.assign(new Error('x'), { status, data: { code, ...extra } })
  it('saved, the switch off (into your own history), retry, or not saved', () => {
    expect(logOutcome(null).kind).toBe('saved')
    expect(logOutcome(err(403, 'level'))).toEqual({ kind: 'own', code: 'level' })
    expect(logOutcome(err(403, 'self')).kind).toBe('own')
    expect(logOutcome(err(403, 'not-shared')).kind).toBe('fail')
    expect(logOutcome(err(429, 'rate-limited', { retryAfter: 120 }))).toEqual({ kind: 'retry', code: 'rate-limited', retryAfterSec: 120 })
    expect(logOutcome(err(503, 'state-unreadable')).kind).toBe('retry')
    expect(logOutcome(err(401)).kind).toBe('retry')
    // a redeploy: the proxy's 502/504, a 500, a page that is not openGym's: kept and sent again
    for (const s of [500, 502, 504]) expect(logOutcome(err(s)).kind).toBe('retry')
    expect(logOutcome(Object.assign(new Error('b'), { status: 200, code: 'bad-response' })).kind).toBe('retry')
    expect(logOutcome(new TypeError('Failed to fetch')).kind).toBe('retry')
    expect(logOutcome(Object.assign(new Error('t'), { code: 'timeout' })).kind).toBe('retry')
    for (const [s, c] of [[400, 'bad-op'], [413, 'too-big'], [404, 'not-found'], [409, 'deleted'], [409, 'not-synced'], [403, 'not-joined'], [403, 'ended']]) {
      expect(logOutcome(err(s, c))).toEqual({ kind: 'fail', code: c })
    }
  })
})

describe('Echo: the measured load is logged with the set', () => {
  const echo = (over = {}) => result({ mode: 'echo', kgPerCable: null, echoLevel: 'hard', eccentricPct: 75, peakKg: 40, avgKg: 31.25, ...over })
  it('peak and average per cable in the note, in the lifter\'s unit', () => {
    expect(setLogInput(echo(), DEFAULT_EXERCISE_ID, NOW).note).toMatch(/^Vitruvian · Echo · peak 40 kg, average 31\.3 kg per cable · /)
    expect(setLogInput(echo(), DEFAULT_EXERCISE_ID, NOW, 'lb').note).toMatch(/^Vitruvian · Echo · peak 88\.2 lb, average 68\.9 lb per cable · /)
    // no loaded sample: the note as before
    expect(setLogInput(echo({ peakKg: 0, avgKg: 0 }), DEFAULT_EXERCISE_ID, NOW).note).toMatch(/^Vitruvian · Echo · \d\d:/)
  })
  it('echoLoadOf: Echo only; markEchoLoad stamps each row', () => {
    expect(echoLoadOf(result())).toBe(null)
    expect(echoLoadOf(echo(), 'lb')).toMatchObject({ peak: 88.2, avg: 68.9, unit: 'lb' })
    const w = markEchoLoad({ entries: [{ sets: [{ w: 0, r: 8 }] }] }, echoLoadOf(echo()))
    expect(w.entries[0].sets[0].vitLoad).toEqual({ peak: 40, avg: 31.3, unit: 'kg' })
    expect(markEchoLoad({ entries: [{ sets: [{ r: 1 }] }] }, null).entries[0].sets[0]).toEqual({ r: 1 })
  })
  it('a member\'s or a friend\'s Echo set carries it in the note', () => {
    const w = remoteWorkoutOf(echo(), { id: 'x1', exerciseId: DEFAULT_EXERCISE_ID, unit: 'kg', now: NOW })
    expect(w.note).toContain('peak 40 kg, average 31.3 kg per cable')
  })
})
