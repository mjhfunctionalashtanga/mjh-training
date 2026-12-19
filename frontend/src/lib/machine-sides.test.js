import { describe, expect, it } from 'vitest'
import { newRotation, onMachine, setStarted, skip, finished, markStation } from './machine-rotation.ts'
import {
  isOneSided, splitsSides, sidesModeFor, cleanSidesMode, sideOf, sideNow, sidedFinish, sidedUpNext, sidedBoard, resetSide,
  ownSideAfter, classSide, repsPerSide, markSide, sidePhrase,
} from './machine-sides.ts'

const ch = (exId = '0861', kg = 10) => ({ exId, mode: 'oldSchool', reps: 10, kgPerCable: kg, echoLevel: 'hard', eccentricPct: 100 })
const person = (id, name, kg) => ({ id, name, kind: 'guest', choice: ch('lunge', kg) })
const two = (opts = {}) => newRotation({ pattern: 'partner', people: [person('a', 'Sam', 10), person('b', 'Alex', 20)], setsEach: 2, ...opts })
const three = () => newRotation({ pattern: 'partner', people: [person('a', 'Sam', 10), person('b', 'Alex', 20), person('c', 'Kim', 15)], setsEach: 1 })
const set = (r, mode, oneSided = true, reps = 8) => sidedFinish(setStarted(r), { reps, kgPerCable: onMachine(r).choice.kgPerCable }, { mode, oneSided })
/** The order of turns until everyone is done: "Sam L", "Sam R", ... */
function order(r, mode, max = 40) {
  const out = []
  while (!finished(r) && out.length < max) {
    const p = onMachine(r)
    if (!p) break
    out.push(`${p.name} ${sideOf(r, p.id)} ${p.choice.kgPerCable}`)
    r = set(r, mode)
  }
  return out
}

describe('which exercises are one-sided', () => {
  it('by the catalogue name: single arm, one leg, unilateral, lunges, split squats, step-ups, kickbacks', () => {
    for (const n of ['cable one arm bent over row', 'cable single arm low row (with rope)', 'single-leg romanian deadlift', 'cable lunge', 'cable lateral lunge v. 3',
      'cable split squat', 'bulgarian split squat', 'cable step up', 'cable donkey kickback', 'cable reverse woodchop', 'cable horizontal pallof press', 'cable standing hip abduction v. 3',
      'cable unilateral bicep curl']) expect(isOneSided({ n }), n).toBe(true)
  })
  it('not: two-sided moves, alternating moves, both-arm kickbacks, stretches', () => {
    for (const n of ['cable seated row', 'cable goblet squat', 'cable romanian deadlift', 'cable alternate shoulder press', 'cable two arm tricep kickback',
      'cable bent over neutral grip kickback with rope attachment', 'single leg hamstring stretch', 'cable reverse crunch', '']) expect(isOneSided({ n }), n).toBe(false)
    expect(isOneSided(null)).toBe(false)
  })
  it('a custom exercise by its name; the routine slot\'s "per side" switch or its sides order says yes whatever the name', () => {
    expect(isOneSided({ name: 'Cable single-arm row', custom: true })).toBe(true)
    expect(isOneSided({ n: 'cable seated row' }, { side: true })).toBe(true)
    expect(isOneSided({ n: 'cable seated row' }, { vitruvian: { sides: 'alternate' } })).toBe(true)
    expect(isOneSided({ n: 'cable seated row' }, { side: false, vitruvian: { sides: 'nonsense' } })).toBe(false)
  })
})

describe('the order', () => {
  it('the board toggle, then the slot, then the coach setting, then "both"', () => {
    expect(sidesModeFor({})).toBe('both')
    expect(sidesModeFor({ setting: 'alternate' })).toBe('alternate')
    expect(sidesModeFor({ setting: 'alternate', slot: { vitruvian: { sides: 'both' } } })).toBe('both')
    expect(sidesModeFor({ setting: 'both', slot: { vitruvian: { sides: 'alternate' } }, session: 'both' })).toBe('both')
    expect(sidesModeFor({ setting: 'weird', session: 'nope' })).toBe('both')
    expect(cleanSidesMode(undefined)).toBe('both')
    expect(sidesModeFor({ setting: 'programmed' })).toBe('programmed')
    expect(sidesModeFor({ setting: 'programmed', session: 'alternate' })).toBe('alternate')
  })

  it('"As programmed": the routine lists each side, so only a slot marked per side splits', () => {
    expect(splitsSides('both', null)).toBe(true)
    expect(splitsSides('alternate', { side: false })).toBe(true)
    expect(splitsSides('programmed', null)).toBe(false)
    expect(splitsSides('programmed', {})).toBe(false)
    expect(splitsSides('programmed', { side: true })).toBe(true)
  })
})

describe('the turns, one machine', () => {
  it('both sides, then switch: Sam left, Sam right, Alex left, Alex right; each at their own weight', () => {
    expect(order(two(), 'both')).toEqual([
      'Sam L 10', 'Sam R 10', 'Alex L 20', 'Alex R 20',
      'Sam L 10', 'Sam R 10', 'Alex L 20', 'Alex R 20',
    ])
  })
  it('alternate by side: Sam left, Alex left, Sam right, Alex right (three people too)', () => {
    expect(order(two(), 'alternate')).toEqual([
      'Sam L 10', 'Alex L 20', 'Sam R 10', 'Alex R 20',
      'Sam L 10', 'Alex L 20', 'Sam R 10', 'Alex R 20',
    ])
    expect(order(three(), 'alternate')).toEqual(['Sam L 10', 'Alex L 20', 'Kim L 15', 'Sam R 10', 'Alex R 20', 'Kim R 15'])
  })
  it('a set counts only once the right side is in; the left shows its reps', () => {
    let r = set(two(), 'both', true, 7)
    expect(r.people[0]).toMatchObject({ sets: 0, lastReps: 7, lastKg: 10 })
    expect(r.running).toBe(false)
    r = set(r, 'both', true, 9)
    expect(r.people[0]).toMatchObject({ sets: 1, lastReps: 9 })
    expect(sideOf(r, 'a')).toBe('L')
  })
  it('two-sided: the rotation\'s own turns, no sides', () => {
    let r = two()
    r = set(r, 'both', false)
    expect(onMachine(r).name).toBe('Alex')
    expect(r.people[0].sets).toBe(1)
    expect(r.sideNext).toBeUndefined()
  })
  it('no working rep: nothing counts, the same side again', () => {
    const r = set(two(), 'alternate', true, 0)
    expect(onMachine(r).name).toBe('Sam')
    expect(sideNow(r)).toBe('L')
  })
  it('one person (single): left then right then the next set, in either order', () => {
    const one = newRotation({ pattern: 'single', people: [person('a', 'Sam', 10)], setsEach: 2 })
    expect(order(one, 'alternate')).toEqual(['Sam L 10', 'Sam R 10', 'Sam L 10', 'Sam R 10'])
  })
  it('Skip keeps a pending right side for when that person is back on', () => {
    let r = set(two(), 'alternate') // Sam L done, Alex on
    r = skip(r) // Alex sits this one out: Sam on, for the right
    expect(onMachine(r).name).toBe('Sam')
    expect(sideNow(r)).toBe('R')
    expect(sideNow(resetSide(r, 'a'))).toBe('L')
  })
  it('a group circuit: the round closes only after the right side', () => {
    let r = newRotation({ pattern: 'group', people: [person('a', 'Sam', 10), person('b', 'Alex', 20)], setsEach: 1, stations: [{ id: 's1', reps: 10, sec: 0 }] })
    r = set(r, 'both') // Sam L
    expect(onMachine(r).name).toBe('Sam')
    r = set(r, 'both') // Sam R: off to the station
    expect(onMachine(r).name).toBe('Alex')
    r = markStation(r, 'a', 0)
    expect(r.people[0].rounds).toBe(1)
  })
})

describe('the board', () => {
  const oneSided = () => true
  it('up next is the same person on the right (both), or the next person on the left (alternate)', () => {
    const r = two()
    expect(sidedUpNext(r, { mode: 'both', oneSided })).toMatchObject({ person: { name: 'Sam' }, side: 'R' })
    expect(sidedUpNext(r, { mode: 'alternate', oneSided })).toMatchObject({ person: { name: 'Alex' }, side: 'L' })
    const r2 = set(r, 'alternate')
    expect(sidedUpNext(r2, { mode: 'alternate', oneSided })).toMatchObject({ person: { name: 'Sam' }, side: 'R' })
  })
  it('two-sided: the rotation\'s own up next, no side; nobody else waiting is no "next"', () => {
    expect(sidedUpNext(two(), { mode: 'both', oneSided: () => false })).toMatchObject({ person: { name: 'Alex' }, side: null })
    const one = newRotation({ pattern: 'single', people: [person('a', 'Sam', 10)], setsEach: 2 })
    expect(sidedUpNext(one, { mode: 'both', oneSided: () => false })).toBeNull()
  })
  it('rows: the next row follows the sides, on and next carry their side', () => {
    const rows = sidedBoard(two(), { mode: 'both', oneSided })
    expect(rows.map(x => [x.name, x.status, x.side])).toEqual([['Sam', 'on', 'L'], ['Alex', 'rest', null]])
    const alt = sidedBoard(two(), { mode: 'alternate', oneSided })
    expect(alt.map(x => [x.name, x.status, x.side])).toEqual([['Sam', 'on', 'L'], ['Alex', 'next', 'L']])
  })
})

describe('on your own, a class, logging and the voice', () => {
  it('left, right, then the next set; no reps, the same side', () => {
    expect(ownSideAfter('L', 8)).toBe('R')
    expect(ownSideAfter('R', 8)).toBe('L')
    expect(ownSideAfter('L', 0)).toBe('L')
  })
  it('a class\'s one-sided move is already its two slots', () => {
    expect(classSide({ superset: { side: 1 } })).toBe('L')
    expect(classSide({ superset: { side: 2 } })).toBe('R')
    expect(classSide({ superset: {} })).toBeNull()
    expect(classSide(null)).toBeNull()
  })
  it('a "per side" slot\'s reps are both sides together: one side is half', () => {
    expect(repsPerSide(16, { side: true })).toBe(8)
    expect(repsPerSide(9, { side: true })).toBe(5)
    expect(repsPerSide(10, null)).toBe(10)
  })
  it('a logged side: each row tagged, the note says it once; no side changes nothing', () => {
    const w = { note: 'Vitruvian · Old School · 10 kg per cable · 10:02', entries: [{ id: '1', sets: [{ w: 20, r: 8, done: true }] }] }
    markSide(w, 'L')
    expect(w.entries[0].sets[0]).toEqual({ w: 20, r: 8, done: true, side: 'L' })
    expect(w.note).toBe('Vitruvian · Old School · 10 kg per cable · 10:02 · Left side')
    markSide(w, 'L')
    expect(w.note.match(/Left side/g)).toHaveLength(1)
    const plain = { entries: [{ sets: [{ r: 1 }] }] }
    expect(markSide(plain, null)).toEqual({ entries: [{ sets: [{ r: 1 }] }] })
  })
  it('what is said: "{name}, left side" in a rotation, "Right side" on your own', () => {
    expect(sidePhrase('L', 'Sam')).toEqual({ text: '{0}, left side', args: ['Sam'] })
    expect(sidePhrase('R', '')).toEqual({ text: 'Right side' })
  })
})
