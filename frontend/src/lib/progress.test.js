// One person's progress (lib/progress.js): every number the Progress tab and its report draw.
import { describe, it, expect, vi } from 'vitest'
import {
  fromProjection, fromCoachLog, fromWorkouts, mergeSessions, rangeOf, liftsOf, liftLine, headlineOf, recordsOf,
  weeksOf, streakOf, daysTrained, progressModel, plannedDays,
} from './progress.js'

const TODAY = '2026-12-18'   // a Friday
const pw = (d, entries, extra = {}) => ({ id: 'w' + d, d, start: Date.parse(d + 'T17:00:00Z'), name: 'Lower', entries, prs: [], ...extra })
const bench = (w, reps = [8, 8, 8]) => ({ id: '0025', sets: [{ w: w / 2, r: 10, done: true, warmup: true }, ...reps.map(r => ({ w, r, done: true }))] })
const squat = (w, r = 5) => ({ id: '0043', sets: [{ w, r, done: true }, { w, r, done: true }] })

const memberList = [   // newest first, as the projection pages them
  pw('2026-12-16', [bench(64), squat(100)], { prs: ['0025'] }),
  pw('2026-12-09', [bench(62), squat(100)]),
  pw('2026-11-25', [bench(62, [8, 7]), squat(97.5)]),
  pw('2026-10-28', [bench(60), squat(95)]),
  pw('2026-09-02', [bench(55)]),
]

describe('the adapters', () => {
  it('reads a projection: work sets only, oldest first, recorded records kept', () => {
    const s = fromProjection(memberList)
    expect(s.map(x => x.d)).toEqual(['2026-09-02', '2026-10-28', '2026-11-25', '2026-12-09', '2026-12-16'])
    const b = s[4].entries.find(e => e.id === '0025')
    expect(b.sets).toEqual([{ w: 64, r: 8 }, { w: 64, r: 8 }, { w: 64, r: 8 }])
    expect(b.machine).toBe(false)
    expect(s[4].prs).toEqual(['0025'])
  })

  it('leaves out sets not ticked and reads a per-side set as its better side', () => {
    const s = fromProjection([pw('2026-12-01', [{ id: 'x', sets: [{ w: 20, r: 10, done: false }, { sides: { L: { w: 12, r: 10, done: true }, R: { w: 14, r: 9, done: true } }, done: true }] }])])
    expect(s[0].entries[0].sets).toEqual([{ w: 14, r: 10 }])
  })

  it('reads kept sets: per cable on the machine, in one unit, Echo without a weight', () => {
    const days = [
      { d: '2026-12-10', unit: 'lb', entries: [{ id: '0861', vitruvian: { mode: 'oldSchool', kgPerCable: 10 }, sets: [{ sid: 'a', w: 44, r: 10, done: true }] }] },
      { d: '2026-12-12', unit: 'kg', entries: [
        { id: '0861', vitruvian: { mode: 'oldSchool', kgPerCable: 11 }, sets: [{ sid: 'b', w: 22, r: 10, done: true }] },
        { id: '0861', vitruvian: { mode: 'echo' }, sets: [{ sid: 'c', w: 30, r: 8, done: true }] },
        { id: '1001', sets: [{ sid: 'd', w: 16, r: 12, done: true }] },
      ] },
    ]
    const s = fromCoachLog(days, 'kg')
    expect(s[0].entries[0]).toEqual({ id: '0861', machine: true, sets: [{ w: 10, r: 10 }] })    // 44 lb = 20 kg, both cables
    const m = s[1].entries.find(e => e.machine)
    expect(m.sets).toEqual([{ w: 11, r: 10 }, { w: null, r: 8 }])
    expect(s[1].entries.find(e => !e.machine)).toEqual({ id: '1001', machine: false, sets: [{ w: 16, r: 12 }] })
    expect(s[1].prs).toBe(null)
  })

  it('reads your own workouts: a Vitruvian row is a line of its own, per cable', () => {
    const s = fromWorkouts([pw('2026-12-01', [{ id: '0861', sets: [{ w: 40, r: 10, done: true, src: 'vitruvian', vit: { mode: 'pump' } }, { w: 50, r: 10, done: true }] }])])
    expect(s[0].entries).toEqual([
      { id: '0861', machine: true, sets: [{ w: 20, r: 10 }] },
      { id: '0861', machine: false, sets: [{ w: 50, r: 10 }] },
    ])
  })

  it('merges two sources of one person in date order', () => {
    const a = fromProjection([pw('2026-12-03', [squat(90)])])
    const b = fromCoachLog([{ d: '2026-12-01', unit: 'kg', entries: [{ id: '0043', sets: [{ sid: 'x', w: 85, r: 5, done: true }] }] }])
    expect(mergeSessions(a, b).map(s => s.d)).toEqual(['2026-12-01', '2026-12-03'])
  })
})

describe('ranges', () => {
  it('counts both ends, and all time starts at the first session', () => {
    expect(rangeOf('4w', TODAY)).toMatchObject({ from: '2026-11-21', to: TODAY, days: 28 })
    expect(rangeOf('12w', TODAY).days).toBe(84)
    expect(rangeOf('all', TODAY, fromProjection(memberList))).toMatchObject({ from: '2026-09-02', key: 'all' })
    expect(rangeOf('nonsense', TODAY).key).toBe('12w')
  })
})

describe('lifts', () => {
  const sessions = fromProjection(memberList)
  it('puts the most trained first and follows the heaviest set and its reps', () => {
    const lifts = liftsOf(sessions, rangeOf('12w', TODAY))
    expect(lifts[0].id).toBe('0025')
    expect(lifts[0].n).toBe(4)
    expect(lifts[0].inRange.map(p => p.top)).toEqual([60, 62, 62, 64])
    expect(lifts[0].change).toBe(4)
    expect(lifts[0].inRange[1].topReps).toBe(8)
    expect(lifts[0].last.e1rm).toBeCloseTo(81.1, 1)   // 64 × (1 + 8/30), Epley
  })

  it('draws the top set or the estimate, each point with its reps', () => {
    const [b] = liftsOf(sessions, rangeOf('4w', TODAY))
    expect(liftLine(b, 'top').map(p => [p.y, p.r])).toEqual([[62, 8], [62, 8], [64, 8]])
    expect(liftLine(b, 'e1rm')[0].y).toBeCloseTo(78.5, 1)
  })

  it('heads with the lift that rose most for where it started', () => {
    const h = headlineOf(liftsOf(sessions, rangeOf('12w', TODAY)))
    expect(h).toMatchObject({ id: '0025', change: 4, from: '2026-10-28', top: 64 })   // +6.7 % beats squat's +5.3 %
  })

  it('has no headline when nothing went up', () => {
    expect(headlineOf(liftsOf(fromProjection([pw('2026-12-01', [squat(100)]), pw('2026-12-08', [squat(100)])]), rangeOf('4w', TODAY)))).toBe(null)
  })
})

describe('records', () => {
  it('takes a member’s records as they were recorded', () => {
    const r = recordsOf(fromProjection(memberList), rangeOf('4w', TODAY))
    expect(r).toEqual([{ d: '2026-12-16', key: '0025', id: '0025', machine: false, w: 64, r: 8, e1rm: expect.any(Number) }])
  })

  it('works them out for kept sets, never on a first session', () => {
    const days = [
      { d: '2026-11-01', unit: 'kg', entries: [{ id: '0043', sets: [{ sid: 'a', w: 80, r: 5, done: true }] }] },
      { d: '2026-11-08', unit: 'kg', entries: [{ id: '0043', sets: [{ sid: 'b', w: 85, r: 5, done: true }] }, { id: '0025', sets: [{ sid: 'c', w: 50, r: 8, done: true }] }] },
      { d: '2026-11-15', unit: 'kg', entries: [{ id: '0043', sets: [{ sid: 'd', w: 82.5, r: 5, done: true }] }] },
      { d: '2026-12-01', unit: 'kg', entries: [{ id: '0043', sets: [{ sid: 'e', w: 85, r: 6, done: true }] }] },
    ]
    const r = recordsOf(fromCoachLog(days), rangeOf('12w', TODAY))
    expect(r.map(x => [x.d, x.id, x.w, x.r])).toEqual([['2026-12-01', '0043', 85, 6], ['2026-11-08', '0043', 85, 5]])
  })
})

describe('weeks', () => {
  it('has every week of the range, a training day counted once', () => {
    const s = fromProjection([...memberList, pw('2026-12-16', [squat(60)], { id: 'second' })])
    const w = weeksOf(s, rangeOf('4w', TODAY), 1)
    expect(w.unit).toBe('week')
    expect(w.buckets.map(b => b.key)).toEqual(['2026-11-16', '2026-11-23', '2026-11-30', '2026-12-07', '2026-12-14'])
    expect(w.buckets.map(b => b.sessions)).toEqual([0, 1, 0, 1, 1])
    expect(w.buckets[4].volume).toBe(64 * 8 * 3 + 100 * 5 * 2 + 60 * 5 * 2)
  })

  it('counts a machine set at its logged weight', () => {
    const s = fromCoachLog([{ d: '2026-12-15', unit: 'kg', entries: [{ id: '0861', vitruvian: { mode: 'oldSchool' }, sets: [{ sid: 'a', w: 20, r: 10, done: true }] }] }])
    expect(weeksOf(s, rangeOf('4w', TODAY)).buckets.at(-1).volume).toBe(200)
  })

  it('goes by month past half a year', () => {
    const s = fromProjection([pw('2025-01-10', [squat(60)]), ...memberList])
    const w = weeksOf(s, rangeOf('all', TODAY, s), 1)
    expect(w.unit).toBe('month')
    expect(w.buckets[0].key).toBe('2025-01-01')
    expect(w.buckets.at(-1).key).toBe('2026-12-01')
  })
})

describe('summary', () => {
  const s = fromProjection(memberList)
  it('counts training days and the weeks in a row', () => {
    expect(daysTrained(s, TODAY, 28)).toBe(3)
    expect(streakOf(s, TODAY, 1)).toBe(2)                  // this week and last; the week of Nov 30 was empty
    expect(streakOf(s, '2026-12-21', 1)).toBe(2)           // a new week with nothing yet does not break it
  })

  it('puts it together, with the streak from the source when it has one or none at all', () => {
    const m = progressModel({ sessions: s, range: '12w', today: TODAY, planned: 2, streak: 5, bodyweight: [{ d: '2026-11-01', w: 82 }, { d: '2026-12-15', w: 80.4 }, { d: '2026-01-01', w: 90 }] })
    expect(m).toMatchObject({ sessions: 4, last4: 3, last12: 4, planned: 2, streak: 5, lastDay: '2026-12-16' })
    expect(m.headline.id).toBe('0025')
    expect(m.bodyweight.points.map(p => p.y)).toEqual([82, 80.4])
    expect(m.bodyweight.change).toBe(-1.6)
    expect(progressModel({ sessions: s, today: TODAY, streak: false }).streak).toBe(null)
    expect(progressModel({ sessions: s, today: TODAY }).streak).toBe(2)
  })

  it('is empty, not broken, with nothing logged', () => {
    const m = progressModel({ sessions: [], today: TODAY })
    expect(m).toMatchObject({ sessions: 0, lifts: [], headline: null, records: [], bodyweight: null, lastDay: null })
    expect(m.weeks.buckets.length).toBeGreaterThan(10)
  })

  it('reads the planned days off a week plan', () => {
    expect(plannedDays({ 1: ['a'], 3: [], 4: 'b' })).toBe(2)
    expect(plannedDays({})).toBe(null)
    expect(plannedDays(null)).toBe(null)
  })
})

describe('paging older workouts in for a range', async () => {
  const { reachesPast, pageUntil } = await import('./progress.js')
  const T = '2026-12-18'
  it('knows when a page stops inside the range', () => {
    expect(reachesPast([{ d: '2026-12-01' }], '12w', T)).toBe(true)
    expect(reachesPast([{ d: '2026-09-01' }, { d: '2026-12-01' }], '12w', T)).toBe(false)
    expect(reachesPast([{ d: '2020-01-01' }], 'all', T)).toBe(true)
    expect(reachesPast([], '12w', T)).toBe(false)
  })
  it('fetches until covered, the end, or the cap', async () => {
    const pages = { a: { list: [{ d: '2026-11-01' }], next: 'b' }, b: { list: [{ d: '2026-09-01' }], next: 'c' }, c: { list: [{ d: '2026-01-01' }], next: null } }
    const fetchPage = vi.fn(k => Promise.resolve(pages[k]))
    let r = await pageUntil({ list: [{ d: '2026-12-10' }], next: 'a', key: '12w', today: T, fetchPage })
    expect(r).toMatchObject({ pages: 2, next: 'c' })
    r = await pageUntil({ list: [{ d: '2026-12-10' }], next: 'a', key: 'all', today: T, fetchPage })
    expect(r).toMatchObject({ pages: 3, next: null })
    expect(r.list).toHaveLength(4)
    r = await pageUntil({ list: [{ d: '2026-12-10' }], next: 'a', key: 'all', today: T, fetchPage, cap: 1 })
    expect(r.pages).toBe(1)
  })
})
