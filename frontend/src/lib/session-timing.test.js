// How long between sets, sides and rounds (owner, 2026-12-19): only what the workout screen times.
import { describe, expect, it } from 'vitest'
import { exerciseTiming, groupTiming, sessionSummary, routineEntries, isGroup } from './session-timing.js'
import { nameWithoutRounds, groupHead } from './circuit-copy.js'
import { supersetUnits } from './history.js'

const one = (target, sets) => [{ id: '0025', target: { sets: 3, reps: 10, ...target }, ...(sets ? { sets } : {}) }]

describe('one exercise', () => {
  it('rests its own rest, else the profile’s', () => {
    expect(exerciseTiming(one({}), 0, 90)).toBe('Rest 1:30 between sets')
    expect(exerciseTiming(one({ restSec: 120 }), 0, 90)).toBe('Rest 2:00 between sets')
    expect(exerciseTiming(one({ restOff: true }), 0, 90)).toBe('No rest timer between sets')
    expect(exerciseTiming(one({}), 0, 0)).toBe('No rest timer between sets')
  })
  it('one set has nothing between sets; cardio says nothing', () => {
    expect(exerciseTiming(one({ sets: 1 }), 0, 90)).toBe('')
    expect(exerciseTiming(one({ mode: 'cardio', min: 20 }), 0, 90)).toBe('')
  })
  it('counts a session’s work rows, not its warm-ups', () => {
    const rows = [{ r: 5, warmup: true, phase: 'warmup' }, { r: 10 }]
    expect(exerciseTiming(one({}, rows), 0, 90)).toBe('')
    expect(exerciseTiming(one({}, [{ r: 10 }, { r: 10 }]), 0, 90)).toBe('Rest 1:30 between sets')
  })
  it('a per-side exercise: each side, the switch the app times, then the rest', () => {
    expect(exerciseTiming(one({ side: true }), 0, 90)).toBe('Each side · switch sides, then rest 1:30')
    expect(exerciseTiming(one({ side: true, sideRestSec: 15 }), 0, 90)).toBe('Each side · 0:15 to switch sides, then rest 1:30')
    // A timed hold pauses 10 s between its sides (capped by its rest).
    expect(exerciseTiming(one({ side: true, mode: 'time', sec: 30 }), 0, 90)).toBe('Each side · 0:10 to switch sides, then rest 1:30')
    expect(exerciseTiming(one({ side: true, mode: 'time', sec: 30, sideRestOff: true }), 0, 90)).toBe('Each side · switch sides, then rest 1:30')
  })
  it('a pyramid with a rest per set says so instead of one number', () => {
    expect(exerciseTiming(one({ pyramid: [12, 8, 6], pyramidRest: [60, 90, 120] }), 0, 90)).toBe('Rest as planned for each set')
  })
  it('inside a group only the sides are said', () => {
    expect(exerciseTiming(one({}), 0, 90, { inGroup: true })).toBe('')
    expect(exerciseTiming(one({ side: true }), 0, 90, { inGroup: true })).toBe('Each side')
  })
})

describe('a superset or circuit', () => {
  const pair = (a = {}, b = {}) => [
    { id: '0025', sg: 'g', target: { sets: 3, reps: 10, sg: 'g', ...a } },
    { id: '0027', sg: 'g', target: { sets: 3, reps: 10, sg: 'g', ...b } },
  ]
  it('a superset: straight on, then the longest rest after the round, or its own', () => {
    expect(groupTiming(pair(), [0, 1], 90)).toBe('Go straight to the next exercise · rest 1:30 after each round')
    expect(groupTiming(pair({ restSec: 120 }), [0, 1], 90)).toBe('Go straight to the next exercise · rest 2:00 after each round')
    expect(groupTiming(pair({ sgRest: 60 }, { sgRest: 60 }), [0, 1], 90)).toBe('Go straight to the next exercise · rest 1:00 after each round')
    expect(groupTiming(pair(), [0], 90)).toBe('')
  })
  it('a circuit: what ticking its sets times, never the clock’s gap', () => {
    const c = { sgCircuit: { mode: 'circuit', rounds: 3, gap: 15 }, sgRest: 60 }
    expect(groupTiming(pair(c, c), [0, 1], 90)).toBe('Go straight to the next exercise · rest 1:00 after each round')
    // No rest of its own: none between rounds, as the player runs it and the ticks time it (never
    // the profile's straight-set default); no gap, no break after.
    const bare = { sgCircuit: { mode: 'circuit', rounds: 3, gap: 15, after: 120 } }
    expect(groupTiming(pair(bare, bare), [0, 1], 90)).toBe('Go straight to the next exercise · no rest between rounds')
    expect(groupTiming(pair(bare, bare).slice(0, 1), [0], 90)).toBe('No rest between rounds')
    // A member's own rest is still a rest it asked for.
    expect(groupTiming(pair({ ...bare, restSec: 45 }, bare), [0, 1], 90)).toBe('Go straight to the next exercise · rest 0:45 after each round')
    expect(isGroup(pair(c, c).slice(0, 1), [0])).toBe(true)
  })
  it('a circuit named "every 2 min × 6": a round every 2:00, rest what is left', () => {
    const c = { sgCircuit: { mode: 'circuit', rounds: 6, gap: 0 }, sgName: '2 · Strength/Output · every 2 min × 6' }
    expect(groupTiming(pair(c, c), [0, 1], 90)).toBe('A round every 2:00 · rest for what’s left')
    // A name whose count is not the circuit's rounds is not read as its interval.
    const off = { ...c, sgName: 'Strength · every 2 min × 5' }
    expect(groupTiming(pair(off, off), [0, 1], 90)).toBe('Go straight to the next exercise · no rest between rounds')
  })
  it('intervals: only a round rest of its own', () => {
    const i = { sgCircuit: { mode: 'intervals', work: 40, rest: 20, rounds: 4 } }
    expect(groupTiming(pair(i, i), [0, 1], 90)).toBe('')
    expect(groupTiming(pair({ ...i, sgRest: 60 }, { ...i, sgRest: 60 }), [0, 1], 90)).toBe('Rest 1:00 after each round')
  })
  it('EMOM rests what is left of the interval; AMRAP’s heading says it all', () => {
    const e = { sgCircuit: { mode: 'emom', every: 60, count: 10 } }
    expect(groupTiming(pair(e, e), [0, 1], 90)).toBe('Rest for what’s left of each interval')
    const a = { sgCircuit: { mode: 'amrap', cap: 600 } }
    expect(groupTiming(pair(a, a), [0, 1], 90)).toBe('')
  })
})

describe('the session line', () => {
  it('says the rest when every straight-set exercise rests the same, and the minutes', () => {
    const entries = routineEntries([{ id: '0025', sets: 3, reps: 8 }, { id: '0027', sets: 3, reps: 10 }, { id: '0043', sets: 3, reps: 10 }])
    expect(sessionSummary(entries, supersetUnits(entries), 90, 45)).toBe('3 exercises · rest 1:30 between sets · about 45 min')
    const mixed = routineEntries([{ id: '0025', sets: 3, reps: 8, restSec: 180 }, { id: '0027', sets: 3, reps: 10 }])
    expect(sessionSummary(mixed, supersetUnits(mixed), 90)).toBe('2 exercises')
  })
})

describe('a group’s name next to its circuit line', () => {
  it('drops the rounds the circuit line says anyway', () => {
    expect(nameWithoutRounds('1 · Warm Up/Movement Prep · 3 rounds', { mode: 'circuit', rounds: 3 })).toBe('1 · Warm Up/Movement Prep')
    expect(nameWithoutRounds('Finisher · 3x rounds', { mode: 'circuit', rounds: 3 })).toBe('Finisher')
  })
  it('keeps everything else', () => {
    expect(nameWithoutRounds('Warm Up · 4 rounds', { mode: 'circuit', rounds: 3 })).toBe('Warm Up · 4 rounds')
    expect(nameWithoutRounds('3 rounds', { mode: 'circuit', rounds: 3 })).toBe('3 rounds')
    expect(nameWithoutRounds('Finisher · 3 rounds', { mode: 'amrap', cap: 600 })).toBe('Finisher · 3 rounds')
    expect(nameWithoutRounds('', { mode: 'circuit', rounds: 3 })).toBe('')
  })
})

describe('an every-N circuit’s name and heading', () => {
  const cfg = rounds => ({ mode: 'circuit', rounds, gap: 0 })
  it('drops the "every 2 min × 6" the heading says, and says it once as Every 2:00', () => {
    expect(nameWithoutRounds('2 · Strength/Output · every 2 min × 6', cfg(6))).toBe('2 · Strength/Output')
    expect(groupHead('2 · Strength/Output · every 2 min × 6', cfg(6))).toEqual({ name: '2 · Strength/Output', meta: 'Every 2:00 · 6 rounds' })
    expect(groupHead('Finisher · E2MOM', cfg(5))).toEqual({ name: 'Finisher', meta: 'Every 2:00 · 5 rounds' })
  })
  it('a plain circuit: its name without the rounds, then Circuit · 3 rounds', () => {
    expect(groupHead('1 · Warm Up/Movement Prep · 3 rounds', cfg(3))).toEqual({ name: '1 · Warm Up/Movement Prep', meta: 'Circuit · 3 rounds' })
    expect(groupHead('3 · Accessory · 5 rounds', cfg(5))).toEqual({ name: '3 · Accessory', meta: 'Circuit · 5 rounds' })
    expect(groupHead('', cfg(3))).toEqual({ name: '', meta: 'Circuit · 3 rounds' })
  })
  it('a count that disagrees keeps the name and the plain circuit line', () => {
    expect(groupHead('Strength · every 2 min × 5', cfg(6))).toEqual({ name: 'Strength · every 2 min × 5', meta: 'Circuit · 6 rounds' })
  })
})
