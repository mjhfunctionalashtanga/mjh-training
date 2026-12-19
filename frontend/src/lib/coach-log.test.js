import { describe, it, expect } from 'vitest'
import { cleanCoachLog, withSet, withoutSets, keptCount, convertW, recentRows, setsText, movePlan, KEEP_DAYS, MAX_DAYS } from './coach-log.js'
import { mergeStates, stampChange } from './sync-merge.js'

// One set as the trainer builds it for someone else (lib/vitruvian remoteWorkoutOf's shape).
const vit = { v: 1, mode: 'oldSchool', reps: 10, kgPerCable: 20 }
const set = (id, d, exId, w, r, start = 1000) => ({ id, d, start, end: start + 30000, name: 'Vitruvian', note: '', routineIds: ['sa'],
  entries: [{ id: exId, vitruvian: vit, sets: [{ w, r, done: true, src: 'vitruvian', vitruvian: vit }] }] })
const add = (log, ...ws) => ws.reduce((l, w) => withSet(l, 'p1', w, 'kg'), log)

describe('the sets kept for a member with no account', () => {
  it('cleans what it cannot use', () => {
    expect(cleanCoachLog(null)).toEqual({})
    const ok = add({}, set('a', '2026-12-17', 'sq', 40, 10))
    expect(cleanCoachLog({ ...ok, p2: 'nope', p3: [], p4: [{ d: 'x', entries: [] }] })).toEqual(ok)
  })
  it('one day per person: sets of the same exercise together, the machine settings once, a set filed twice kept once', () => {
    const log = add({}, set('a', '2026-12-17', 'sq', 40, 10), set('b', '2026-12-17', 'sq', 40, 9), set('b', '2026-12-17', 'sq', 40, 9), set('c', '2026-12-17', 'rdl', 30, 8))
    expect(log.p1).toHaveLength(1)
    expect(log.p1[0].entries.map(e => [e.id, e.sets.length])).toEqual([['sq', 2], ['rdl', 1]])
    expect(log.p1[0].entries[0].vitruvian).toEqual(vit)
    expect(log.p1[0].entries[0].sets[0].vitruvian).toBeUndefined()
    expect(keptCount(log, 'p1')).toBe(3)
  })
  it('a long run of circuit sessions is kept: nothing goes until a day is months old', () => {
    let log = {}
    // 30 sessions of 60 sets each, three a week.
    for (let s = 0; s < 30; s++) {
      const d = new Date(Date.UTC(2026, 8, 1) + s * 2.3 * 86400000).toISOString().slice(0, 10)
      for (let i = 0; i < 60; i++) log = withSet(log, 'p1', set(`s${s}x${i}`, d, `ex${i % 12}`, 20, 10, s * 1e6 + i), 'kg')
    }
    expect(keptCount(log, 'p1')).toBe(1800)
    expect(JSON.stringify(log).length).toBeLessThan(250000)
    // A day older than KEEP_DAYS before the newest goes; never more than MAX_DAYS days.
    log = withSet(log, 'p1', set('late', '2027-06-01', 'sq', 40, 10), 'kg')
    const first = log.p1[0].d
    expect(Date.parse('2027-06-01') - Date.parse(first)).toBeLessThanOrEqual(KEEP_DAYS * 86400000)
    expect(log.p1.length).toBeLessThanOrEqual(MAX_DAYS)
  })
  it('a short list: one row per day and exercise, newest day first, "sets × reps × load"', () => {
    const log = add({}, set('a', '2026-12-15', 'sq', 40, 10, 1), set('b', '2026-12-17', 'sq', 40, 10, 2), set('c', '2026-12-17', 'sq', 40, 10, 3),
      set('d', '2026-12-17', 'sq', 40, 10, 4), set('e', '2026-12-17', 'rdl', 30, 8, 5), set('f', '2026-12-17', 'rdl', 32.5, 6, 6))
    expect(recentRows(log, 'p1').map(r => `${r.d} ${r.exId} ${setsText(r)}`)).toEqual([
      '2026-12-17 sq 3 × 10 × 40 kg',
      '2026-12-17 rdl 8 × 30 kg, 6 × 32.5 kg',
      '2026-12-15 sq 1 × 10 × 40 kg',
    ])
    expect(recentRows(log, 'nobody')).toEqual([])
  })
  it('a station (no machine): reps or seconds, no load', () => {
    const st = { id: 'st1', d: '2026-12-17', start: 5, end: 5, name: 'Circuit', routineIds: [], entries: [{ id: 'plank', sets: [{ w: 0, sec: 40, done: true }] }] }
    const log = withSet({}, 'p1', st, 'kg')
    expect(setsText(recentRows(log, 'p1')[0])).toBe('1 × 40 s')
  })
  it('moving: one workout a day, in the member\'s unit, the same id on a retry, the moved sets taken out', () => {
    const log = add({}, set('a', '2026-12-17', 'sq', 40, 10, 2), set('b', '2026-12-17', 'sq', 40, 9, 3), set('c', '2026-12-15', 'rdl', 20, 8, 1))
    const plan = movePlan(log, 'p1', 'lb')
    expect(plan.map(p => p.workout.d)).toEqual(['2026-12-15', '2026-12-17'])
    const day = plan[1]
    expect(day.sids).toEqual(['a', 'b'])
    expect(day.workout.entries[0].sets.map(s => [s.w, s.r])).toEqual([[88.2, 10], [88.2, 9]])
    expect(day.workout.entries[0].sets[0].sid).toBeUndefined()
    expect(day.workout.entries[0].vitruvian).toEqual(vit)
    expect(day.workout.routineIds).toEqual(['sa'])
    expect(movePlan(log, 'p1', 'lb')[1].workout.id).toBe(day.workout.id)
    // More sets that day after a move that did not get through: another id, never mistaken for the first.
    expect(movePlan(add(log, set('z', '2026-12-17', 'sq', 40, 8, 9)), 'p1', 'lb')[1].workout.id).not.toBe(day.workout.id)
    expect(withoutSets(log, 'p1', day.sids).p1.map(x => x.d)).toEqual(['2026-12-15'])
    expect(withoutSets(log, 'p1', ['a', 'b', 'c'])).toEqual({})
    expect(convertW(100, 'lb', 'kg')).toBe(45.4)
  })
  it('a big day stays within the server\'s bounds: 40 exercises a workout, 50 sets an exercise, no set left out', () => {
    let log = {}
    for (let i = 0; i < 45; i++) log = add(log, set(`x${i}`, '2026-12-17', `ex${i}`, 10, 5, i))
    for (let i = 0; i < 55; i++) log = add(log, set(`y${i}`, '2026-12-17', 'ex0', 10, 5, 100 + i))
    const plan = movePlan(log, 'p1', 'kg')
    expect(plan.every(p => p.workout.entries.length <= 40 && p.workout.entries.every(e => e.sets.length <= 50))).toBe(true)
    expect(new Set(plan.map(p => p.workout.id)).size).toBe(plan.length)
    expect(plan.flatMap(p => p.workout.entries.flatMap(e => e.sets)).length).toBe(100)
    expect(plan.flatMap(p => p.sids).length).toBe(100)
  })
})

describe('the kept sets sync as one plain setting, never into your own workouts', () => {
  const log = add({}, set('a', '2026-12-17', 'sq', 40, 10))
  it('an older copy without the key keeps the newer log, both ways', () => {
    const mine = { _ts: 200, routines: [], workouts: [], coachLog: log, edited: { coachLog: 200 } }
    const old = { _ts: 300, routines: [], workouts: [], restSec: 60, edited: { restSec: 300 } }
    expect(mergeStates(mine, old).coachLog).toEqual(log)
    expect(mergeStates(old, mine).coachLog).toEqual(log)
    expect(mergeStates(mine, old).workouts).toEqual([])
  })
  it('a change is stamped like any setting, and the newer log wins', () => {
    const prev = { _ts: 100, routines: [], workouts: [], coachLog: {} }
    const next = { _ts: 100, routines: [], workouts: [], coachLog: log }
    stampChange(prev, next, 500)
    expect(next.edited.coachLog).toBe(500)
    expect(mergeStates({ ...prev, _ts: 120 }, next).coachLog).toEqual(log)
    expect(mergeStates(next, { ...prev, _ts: 120 }).coachLog).toEqual(log)
  })
})
