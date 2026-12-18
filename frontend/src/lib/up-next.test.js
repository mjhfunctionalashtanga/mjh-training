import { describe, it, expect } from 'vitest'
import { planLine, partSeconds, modeExplainer, formatExplainer, restClock, REST_COLORS, REST_UP_SEC, restStarted, restEnded, restLeftOf, restClockOf, readyLine, introText, speakUpNextOf, setsText } from './up-next.ts'
import { restView, QUICK_REST_COLORS, QUICK_REST_UP_SEC } from './vitruvian/quick-rest.ts'

describe('Up next: the plan line', () => {
  it('straight sets: the sets, the rest and about how long', () => {
    expect(planLine({ kind: 'straight', sets: 3, reps: 8, sec: 0, restSec: 90 })).toBe('Straight sets · 3 × 8 · Rest 1:30 · About 5 min')
    expect(planLine({ kind: 'straight', sets: 3, reps: 8, sec: 0, restSec: 90, people: 2 })).toBe('Straight sets · 3 × 8 · Rest 1:30 · About 6 min')
    expect(planLine({ kind: 'straight', sets: 1, reps: 10, sec: 0, restSec: 0 })).toBe('Straight sets · 10 reps · About 1 min')
    expect(planLine({ kind: 'straight', sets: 2, reps: 0, sec: 45, restSec: 30 })).toBe('Straight sets · 2 × 45 s · Rest 0:30 · About 2 min')
  })
  it('a superset, a circuit with rounds, AMRAP and EMOM read their own format', () => {
    expect(planLine({ kind: 'superset', sets: 1, reps: 10, sec: 0, restSec: 15 })).toMatch(/^Superset · 10 reps · Rest 0:15/)
    expect(planLine({ kind: 'circuit', sets: 3, reps: 10, sec: 0, restSec: 60, stations: 3, circuit: { mode: 'circuit', rounds: 3 } })).toBe('Circuit · 3 rounds · Rest 1:00 · About 11 min')
    expect(planLine({ kind: 'stations', sets: 1, reps: 0, sec: 0, restSec: 0, stations: 2, circuit: { mode: 'amrap', cap: 600 } })).toBe('AMRAP · 10:00 on the clock · About 10 min')
    expect(planLine({ kind: 'circuit', sets: 1, reps: 0, sec: 0, restSec: 0, circuit: { mode: 'emom', every: 60, count: 8 } })).toBe('EMOM · every 1:00, 8 times · About 8 min')
  })
  it('turns overlap a person\'s rest', () => {
    // One lifter: 3 sets of 39 s and two rests of 90 s. Two lifters: the other's set is inside the rest.
    expect(partSeconds({ kind: 'straight', sets: 3, reps: 8, sec: 0, restSec: 90 })).toBe(3 * 39 + 2 * 90)
    expect(partSeconds({ kind: 'straight', sets: 3, reps: 8, sec: 0, restSec: 90, people: 2 })).toBe(3 * 129 - (129 - 78))
    expect(partSeconds({ kind: 'straight', sets: 3, reps: 8, sec: 0, restSec: 0, people: 4 })).toBe(3 * 4 * 39)
  })
  it('sets text', () => {
    expect(setsText(3, 8, 0)).toBe('3 × 8')
    expect(setsText(1, 0, 30)).toBe('30 s')
    expect(setsText(1, 0, 0)).toBe('')
  })
})

describe('Up next: the modes', () => {
  it('one plain line for every mode, the owner\'s own words; no "up to" or "max" anywhere', () => {
    expect(modeExplainer('oldSchool')).toBe('Like a barbell. The same weight up and down.')
    expect(modeExplainer('tut')).toBe('The slower the better.')
    expect(modeExplainer('tutBeast')).toBe('The slower the better.')
    expect(modeExplainer('pump')).toBe('The faster the better.')
    expect(modeExplainer('eccentricOnly')).toBe('Control the descent. No weight on the way up.')
    expect(modeExplainer('echo')).toBe('Matches your effort, so you can only go so fast.')
    for (const m of ['oldSchool', 'tut', 'tutBeast', 'pump', 'eccentricOnly', 'echo']) expect(modeExplainer(m)).not.toMatch(/up to|max|—/i)
    expect(modeExplainer('nope')).toBe('')
  })
})

describe('Up next: the format, explained', () => {
  it('one plain line each, with the part\'s own numbers', () => {
    expect(formatExplainer({ kind: 'straight', sets: 3, reps: 8, sec: 0, restSec: 90 })).toBe('All sets of one exercise, resting between sets.')
    expect(formatExplainer({ kind: 'superset', sets: 3, reps: 8, sec: 0, restSec: 60, members: 2 })).toBe('Two exercises back to back, then rest. Repeat for 3 rounds.')
    expect(formatExplainer({ kind: 'superset', sets: 3, reps: 8, sec: 0, restSec: 60, members: 3 })).toBe('Three or more exercises back to back, then rest.')
    const c = circuit => formatExplainer({ kind: 'circuit', sets: 1, reps: 0, sec: 0, restSec: 0, circuit })
    expect(c({ mode: 'circuit', rounds: 3 })).toBe('Move through every station once, rest, then repeat for 3 rounds.')
    expect(c({ mode: 'amrap', cap: 600 })).toBe('As many rounds as you can in 10 minutes.')
    expect(c({ mode: 'emom', every: 60, count: 12 })).toBe('Every minute on the minute: do the work, rest for what’s left of the minute, for 12 minutes.')
    expect(c({ mode: 'emom', every: 90, count: 8 })).toBe('Every 1:30: do the work, rest for what’s left, 8 times.')
    expect(c({ mode: 'intervals', work: 20, rest: 10, rounds: 8 })).toBe('0:20 on, 0:10 off, for 8 rounds.')
    expect(c({ mode: 'intervals', program: 'runwalk', level: 1 })).toMatch(/^Run a bit, walk a bit/)
    expect(formatExplainer({ kind: 'stations', sets: 1, reps: 0, sec: 0, restSec: 0 })).toBe('')
  })
})

describe('Up next: the rest clock', () => {
  it('green counting down, amber at 0:00 for 15 s, then red, as Quick\'s rest timer', () => {
    expect(REST_COLORS).toEqual(QUICK_REST_COLORS)
    expect(REST_UP_SEC).toBe(QUICK_REST_UP_SEC)
    for (const at of [0, 1, 59_500, 60_000, 60_999, 74_000, 75_000, 200_000]) {
      const a = restClock(1000, 60, 1000 + at)
      const b = restView(1000, 60, 1000 + at)
      expect([a.stage, a.text, a.color, a.sec]).toEqual([b.stage, b.text, b.color, b.sec])
    }
    expect(restClock(0, 45, 0).text).toBe('0:45')
    expect(restClock(0, 45, 0).label).toBe('Rest')
    expect(restClock(0, 45, 45_000).label).toBe('Rest’s up')
    expect(restClock(0, 45, 61_000).label).toBe('Too long')
  })
  it('each person rests on their own clock, from when they got off the machine', () => {
    let r = {}
    r = restStarted(r, 'sam', 0, 60)
    r = restStarted(r, 'alex', 40_000, 60)
    expect(restLeftOf(r, 'sam', 40_000)).toBe(20)
    expect(restLeftOf(r, 'alex', 40_000)).toBe(60)
    expect(restLeftOf(r, 'sam', 60_000)).toBe(0)
    expect(restLeftOf(r, 'nobody', 0)).toBe(0)
    expect(restClockOf(r, 'alex', 100_000).stage).toBe('up')
    expect(restClockOf(r, 'nobody', 0)).toBeNull()
    r = restEnded(r, 'sam')
    expect(Object.keys(r)).toEqual(['alex'])
    expect(restEnded(r, 'sam')).toBe(r)
    expect(readyLine('Sam', 20)).toBe('Sam · ready in 0:20')
    expect(readyLine('Sam', 0)).toBe('Sam · ready')
  })
})

describe('Up next: said aloud', () => {
  it('the name, the mode and plan, the rest, a few cues', () => {
    expect(introText({ name: 'Goblet squat', mode: 'TUT', sets: 3, reps: 8, restSec: 90, cues: ['Back foot on the bench', 'Drop straight down.', 'Drive through the front heel', 'Fourth'] }))
      .toBe('Next: Goblet squat. 3 sets of 8, 90 seconds rest. Vitruvian TUT. Back foot on the bench. Drop straight down. Drive through the front heel.')
    expect(introText({ name: 'Goblet squat', mode: 'TUT', sets: 3, reps: 8, restSec: 90, format: 'All sets of one exercise, resting between sets.', explain: 'The slower the better.', cues: ['Sit down and back'] }))
      .toBe('Next: Goblet squat. 3 sets of 8, 90 seconds rest. All sets of one exercise, resting between sets. Vitruvian TUT. The slower the better. Sit down and back.')
    // Off the machine: the format, never a mode or its line.
    expect(introText({ name: 'Kettlebell swing', sets: 3, reps: 15, explain: 'The slower the better.', format: 'Move through every station once, rest, then repeat for 3 rounds.' }))
      .toBe('Next: Kettlebell swing. 3 sets of 15. Move through every station once, rest, then repeat for 3 rounds.')
    expect(introText({ name: 'Plank', sets: 2, sec: 45, restSec: 180 })).toBe('Next: Plank. 2 sets of 45 seconds, 3 minutes rest.')
    expect(introText({ name: 'Row' })).toBe('Next: Row.')
  })
  it('on when set, else with Voice rep sounds', () => {
    expect(speakUpNextOf({})).toBe(false)
    expect(speakUpNextOf({ vitRepSounds: 'voice' })).toBe(true)
    expect(speakUpNextOf({ vitRepSounds: 'voice', vitSpeakUpNext: false })).toBe(false)
    expect(speakUpNextOf({ vitRepSounds: 'tones', vitSpeakUpNext: true })).toBe(true)
    expect(speakUpNextOf(null)).toBe(false)
  })
})
