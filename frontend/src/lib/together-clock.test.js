// lib/together-clock.ts: the shared circuit clock's math (the same walk as api/together.js
// clockPos), the server-time estimate, the plan's steps from a class circuit and the TV's part.
import { describe, expect, it } from 'vitest'
import { clockPos, clockNow, stepEndsAt, fmtClock, createOffset, clockSegments, tvClock } from './together-clock.ts'

const t = (s, ...a) => s.replace(/\{(\d)\}/g, (_, i) => String(a[i]))
const seg = (k, sec, m = 0, r = 0) => ({ k, sec, m, r, name: k === 'work' ? `Station ${m + 1}` : k, next: '' })
const clock = (o = {}) => ({ segs: [seg('prep', 10), seg('work', 45, 0), seg('rest', 15, 1), seg('work', 45, 1), seg('work', null, 2)], idx: 0, anchor: 1_000_000, paused: null, ...o })

describe('the clock math', () => {
  it('walks the steps from the anchor; each hands over exactly at its end', () => {
    const c = clock()
    expect(clockPos(c, 1_000_000)).toEqual({ i: 0, into: 0, done: false })
    expect(clockPos(c, 1_009_999)).toEqual({ i: 0, into: 9_999, done: false })
    expect(clockPos(c, 1_010_000)).toEqual({ i: 1, into: 0, done: false })
    expect(clockNow(c, 1_030_000)).toMatchObject({ i: 1, leftMs: 25_000, paused: false })
    // A device whose clock runs behind the start: the start, never a negative time.
    expect(clockPos(c, 0)).toEqual({ i: 0, into: 0, done: false })
  })
  it('an open step counts up until Skip; after the last fixed step it is done', () => {
    const c = clock()
    const n = clockNow(c, 1_000_000 + 115_000 + 60_000)
    expect(n).toMatchObject({ i: 4, leftMs: null, intoMs: 60_000 })
    expect(stepEndsAt(c, 1_000_000 + 200_000)).toBeNull()
    const fixed = clock({ segs: [seg('work', 5), seg('rest', 5)] })
    expect(clockNow(fixed, 1_010_000)).toMatchObject({ done: true, step: null })
  })
  it('paused: held where it was, whatever the time; the end time is not counted to', () => {
    const c = clock({ idx: 1, paused: 20_000 })
    for (const at of [0, 1_000_000, 9e12]) expect(clockNow(c, at)).toMatchObject({ i: 1, leftMs: 25_000, paused: true })
    expect(stepEndsAt(c, 5)).toBeNull()
    expect(stepEndsAt(clock(), 1_000_000)).toBe(1_010_000)
  })
  it('"0:45", "12:03", never negative', () => {
    expect([fmtClock(45_000), fmtClock(723_000), fmtClock(44_001), fmtClock(-5)]).toEqual(['0:45', '12:03', '0:45', '0:00'])
  })
})

describe('the server time on this device', () => {
  it('the largest of now − received over the last answers: a slow answer does not drag it back', () => {
    let local = 5_000
    const off = createOffset({ local: () => local, window: 3 })
    expect([off.offset, off.known]).toEqual([0, false])
    off.sample(10_000, 5_100) // took some time to arrive: 4 900
    off.sample(10_400, 5_400) // a quick one: 5 000
    off.sample(10_000, 9_000) // a long poll held 4 s on the server, arrived late: 1 000
    expect(off.offset).toBe(5_000)
    local = 6_000
    expect(off.now()).toBe(11_000)
    // Old samples leave the window.
    off.sample(20_000, 16_000); off.sample(20_000, 16_000); off.sample(20_000, 16_000)
    expect(off.offset).toBe(4_000)
    off.sample('x'); off.sample(NaN)
    expect(off.offset).toBe(4_000)
  })
})

describe('the plan: a class circuit as steps', () => {
  const names = [{ name: 'Bench' }, { name: 'Row' }, { name: 'Vitruvian' }]
  it('intervals: get ready, then work and rest by the clock, with the station and the next', () => {
    const segs = clockSegments({ mode: 'intervals', rounds: 2, work: 45, rest: 15 }, names, t)
    expect(segs[0]).toEqual({ k: 'prep', sec: 10, m: 0, r: 0, name: 'Get ready', next: 'Station 1 · Bench' })
    expect(segs[1]).toEqual({ k: 'work', sec: 45, m: 0, r: 0, name: 'Station 1 · Bench', next: 'Station 2 · Row' })
    expect(segs[2]).toMatchObject({ k: 'rest', sec: 15, name: 'Rest' })
    expect(segs.filter(s => s.k === 'work')).toHaveLength(6)
    expect(segs.at(-1)).toMatchObject({ k: 'work', m: 2, r: 1, next: '' })
  })
  it('a plain circuit of reps stations: steps with no length, counted up until Skip', () => {
    const segs = clockSegments({ mode: 'circuit', rounds: 1 }, [{ name: 'Bench' }, { name: 'Plank', sec: 30 }], t)
    expect(segs.filter(s => s.k === 'work').map(s => s.sec)).toEqual([null, 30])
  })
  it('no plan: no circuit, no stations, or an AMRAP with no end', () => {
    expect(clockSegments(null, names, t)).toEqual([])
    expect(clockSegments({ mode: 'intervals', rounds: 1, work: 20 }, [], t)).toEqual([])
    expect(clockSegments({ mode: 'amrap', cap: 600 }, names, t)).toEqual([])
  })
})

describe('the TV part', () => {
  it('the words and one end time on this device, to the second: a new offset estimate pushes nothing', () => {
    const c = clock()
    const a = tvClock(c, { offset: 2_000 }, 1_030_000, t)
    expect(a).toEqual({ line: 'Station 1', next: '', phase: 'work', big: '0:25', endsAt: 1_053_000, upFrom: 0, paused: false, round: 'Round 1 of 1' })
    // The same moment, the estimate moved by 300 ms: the same end time.
    expect(tvClock(c, { offset: 2_300 }, 1_030_300, t).endsAt).toBe(a.endsAt)
    // Paused: the time as words, nothing to count to.
    expect(tvClock(clock({ idx: 3, paused: 5_000 }), { offset: 0 }, 9, t)).toMatchObject({ big: '0:40', endsAt: 0, paused: true, line: 'Station 2' })
    // Open: counted up from its start.
    expect(tvClock(c, { offset: 0 }, 1_000_000 + 175_000, t)).toMatchObject({ endsAt: 0, upFrom: 1_115_000, big: '1:00' })
    expect(tvClock(clock({ segs: [seg('work', 5)] }), { offset: 0 }, 2e6, t)).toMatchObject({ phase: 'done', line: 'Circuit done' })
    expect(tvClock(null, { offset: 0 }, 0, t)).toBeNull()
  })
})
