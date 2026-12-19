import { describe, it, expect } from 'vitest'
import {
  checkRoutine, machineSets, repsOf, analyseSet, workingCable, checkRowOf, markCheck, checksOf, lrDiff, compareCheck, nextSetup,
  suggestBaseline, dismissBaseline, DEFAULT_MOVES, CURVE_POINTS, BASELINE_DISMISS_KEY, TEST_REPS,
} from './strength-check.ts'

/**
 * A synthetic set: 3 calibration reps, then `reps` test reps. Each rep is 20 samples 100 ms apart:
 * 10 going up (position 0 to `rom`) and 10 coming down. Force on the way up is `force(x)` with x
 * the fraction of the lift (0 to 1); the idle cable stays at 0.
 */
function setTrace({ reps = 3, rom = 400, force = x => 40 + 20 * x, cable = 'a', other = null, scale = [1, 1, 1] } = {}) {
  const out = []
  let t = 1000
  const push = (wu, w, x, f, down) => {
    const p = x * rom
    const o = other ? other(x, down) : { p: 0, f: 0 }
    out.push(cable === 'a' ? { t, a: p, b: o.p, la: f, lb: o.f, wu, w } : { t, a: o.p, b: p, la: o.f, lb: f, wu, w })
    t += 100
  }
  const rep = (wu, w, k) => {
    for (let i = 0; i <= 9; i++) { const x = i / 9; push(wu, w, x, force(x) * k, false) }
    for (let i = 8; i >= 0; i--) { const x = i / 9; push(wu, w, x, 15, true) }
  }
  for (let c = 0; c < 3; c++) rep(c, 0, 0.5)
  for (let r = 0; r < reps; r++) rep(3, r, scale[r] ?? 1)
  // The release, waiting at the bottom after the last rep: counted 3, not read.
  push(3, reps, 0, 5)
  return out
}

describe('strength check: the protocol', () => {
  it('per move: 2 warm-up sets of 5 at the easiest level, then 3 test reps at the fixed level; one-sided runs each side', () => {
    const rt = checkRoutine(DEFAULT_MOVES, { level: 'hardest', ecc: 100 })
    expect(rt.ex).toHaveLength(6)
    const [warm, test] = rt.ex
    expect(warm).toMatchObject({ id: '2611', sets: 2, reps: 5, side: true, vitruvian: { mode: 'echo', reps: 5, echoLevel: 'hard', eccentricPct: 100 }, sc: { i: 0, role: 'w' } })
    expect(test).toMatchObject({ id: '2611', sets: 1, reps: 3, side: true, vitruvian: { mode: 'echo', reps: 3, echoLevel: 'hardest', eccentricPct: 100 }, sc: { i: 0, role: 't' } })
    expect(rt.ex.filter(s => s.sc.role === 't').every(s => s.vitruvian.echoLevel === 'hardest')).toBe(true)
    // 3 one-sided moves: (2 warm-ups + 1 test) x 2 sides each
    expect(machineSets(DEFAULT_MOVES)).toBe(18)
    expect(machineSets([{ exId: '0861', oneSided: false }])).toBe(3)
  })

  it('an unknown level or eccentric % falls back to the defaults; at most 3 moves', () => {
    const rt = checkRoutine([...DEFAULT_MOVES, { exId: 'x', oneSided: false }], { level: 'turbo', ecc: 999 })
    expect(rt.ex).toHaveLength(6)
    expect(rt.ex[1].vitruvian).toMatchObject({ echoLevel: 'harder', eccentricPct: 100 })
  })
})

describe('strength check: reading the trace', () => {
  it('skips the 3 calibration reps and the wait at the bottom: only the test reps are read', () => {
    const reps = repsOf(setTrace())
    expect(reps).toHaveLength(TEST_REPS)
    expect(reps.every(r => r.length === 19)).toBe(true)
    expect(reps.every(r => r.every(s => s.wu === 3))).toBe(true)
  })

  it('one-sided: the working cable is the one that travelled, peak and mean over the lift, the curve rising', () => {
    const tr = setTrace({ cable: 'b' })
    expect(workingCable(repsOf(tr))).toBe('b')
    const { m, cab } = analyseSet(tr, { oneSided: true })
    expect(cab).toBeUndefined()
    expect(m.peak).toBe(60)
    expect(m.mean).toBe(50)
    expect(m.rom).toBe(400)
    expect(m.reps).toBe(3)
    expect(m.curve).toHaveLength(CURVE_POINTS)
    expect(m.curve[0]).toBe(40)
    expect(m.curve[10]).toBe(50)
    expect(m.curve[20]).toBe(60)
    // 400 units over 9 samples of 100 ms: 444 a second, read over two-sample spans
    expect(m.spd).toBe(444)
  })

  it('peak is the best rep; mean and the curve average the 3 reps', () => {
    const { m } = analyseSet(setTrace({ force: () => 50, scale: [1, 1.2, 0.8] }), { oneSided: true })
    expect(m.peak).toBe(60)
    expect(m.mean).toBe(50)
    expect(m.curve.every(v => v === 50)).toBe(true)
  })

  it('a hump-shaped curve keeps its shape on the 0-100 % grid', () => {
    const { m } = analyseSet(setTrace({ force: x => 30 + 40 * Math.sin(Math.PI * x) }), { oneSided: true })
    const top = m.curve.indexOf(Math.max(...m.curve))
    expect(top).toBeGreaterThanOrEqual(9)
    expect(top).toBeLessThanOrEqual(11)
    expect(m.curve[10]).toBeGreaterThan(m.curve[4])
    expect(m.curve[0]).toBeCloseTo(30, 0)
    expect(m.curve[20]).toBeCloseTo(30, 0)
  })

  it('two-sided: both cables added, and each cable on its own for left against right', () => {
    const tr = setTrace({ force: () => 30, other: (x, down) => ({ p: x * 400, f: down ? 15 : 24 }) })
    const { m, cab } = analyseSet(tr, { oneSided: false })
    expect(m.peak).toBe(54)
    expect(cab.L.peak).toBe(30)
    expect(cab.R.peak).toBe(24)
    expect(lrDiff(cab.L, cab.R)).toEqual({ pct: 20, weaker: 'R', flag: true })
  })

  it('nothing readable: no numbers (a set stopped in the calibration reps)', () => {
    const tr = setTrace().filter(s => s.wu < 3)
    expect(analyseSet(tr, { oneSided: true })).toBe(null)
    expect(analyseSet([], { oneSided: true })).toBe(null)
    expect(analyseSet([{ t: 1, a: NaN }], { oneSided: false })).toBe(null)
  })
})

describe('strength check: left against right', () => {
  const side = peak => ({ peak, mean: peak - 5, rom: 400, spd: 400, curve: [], reps: 3 })
  it('the gap as a % of the stronger side; 10 % or more is flagged', () => {
    expect(lrDiff(side(50), side(45))).toEqual({ pct: 10, weaker: 'R', flag: true })
    expect(lrDiff(side(46), side(50))).toEqual({ pct: 8, weaker: 'L', flag: false })
    expect(lrDiff(side(50), side(50))).toEqual({ pct: 0, weaker: null, flag: false })
    expect(lrDiff(side(50), null)).toBe(null)
  })
})

describe('strength check: stored on the rows and read back', () => {
  const tag = (id, i, sd, extra = {}) => ({ id, i, role: 't', lvl: 'harder', ecc: 100, sd, ...extra })
  const workout = (id, d, start, rows) => ({ id, d, start, entries: rows.map(([exId, sc]) => ({ id: exId, sets: [{ w: 0, r: 3, done: true, at: start, sc }] })) })

  it('a warm-up row is marked as a warm-up; a test row keeps its numbers and setup', () => {
    const warm = markCheck({ entries: [{ id: '2611', sets: [{ w: 0, r: 5, done: true }] }] }, checkRowOf({ id: 'c1', i: 0, role: 'w', lvl: 'harder', ecc: 100, sd: 'L' }, setTrace(), true))
    expect(warm.entries[0].sets[0]).toMatchObject({ phase: 'warmup', sc: { id: 'c1', role: 'w', lvl: 'hard', sd: 'L' } })
    expect(warm.entries[0].sets[0].sc.m).toBeUndefined()
    const row = checkRowOf(tag('c1', 0, 'R', { setup: '  seat 4,   strap on ankle ' }), setTrace(), true)
    expect(row).toMatchObject({ id: 'c1', i: 0, role: 't', lvl: 'harder', ecc: 100, sd: 'R', setup: 'seat 4, strap on ankle', m: { peak: 60 } })
    // JSON round trip (sync, the coach log, the projection): nothing lost
    expect(JSON.parse(JSON.stringify(row))).toEqual(row)
  })

  it('checksOf groups the test rows by check: sides, moves, two-sided cables; warm-ups and other sets ignored', () => {
    const L = checkRowOf(tag('c1', 0, 'L'), setTrace({ force: () => 50 }), true)
    const R = checkRowOf(tag('c1', 0, 'R'), setTrace({ force: () => 45 }), true)
    const two = checkRowOf(tag('c1', 1, null), setTrace({ force: () => 30, other: (x, d) => ({ p: x * 400, f: d ? 15 : 28 }) }), false)
    const warm = checkRowOf({ id: 'c1', i: 0, role: 'w', lvl: 'hard', ecc: 100, sd: 'L' }, null, true)
    const w = workout('w1', '2026-12-01', 100, [['2611', L], ['2611', R], ['0861', two], ['2611', warm]])
    w.entries.push({ id: '0189', sets: [{ w: 40, r: 8, done: true }] })
    const [c] = checksOf([w])
    expect(c).toMatchObject({ id: 'c1', d: '2026-12-01' })
    expect(c.moves).toHaveLength(2)
    expect(c.moves[0]).toMatchObject({ exId: '2611', oneSided: true, lvl: 'harder', L: { peak: 50 }, R: { peak: 45 }, both: null })
    expect(c.moves[1]).toMatchObject({ exId: '0861', oneSided: false, both: { peak: 58 }, L: { peak: 30 }, R: { peak: 28 } })
  })

  it('compares with the last check of the same move, level and eccentric %; another setup gives no percentage', () => {
    const mk = (id, d, at, peak, lvl = 'harder') => workout(id, d, at, [
      ['2611', checkRowOf(tag(id, 0, 'L', { lvl }), setTrace({ force: () => peak }), true)],
      ['2611', checkRowOf(tag(id, 0, 'R', { lvl }), setTrace({ force: () => peak }), true)],
    ])
    const checks = checksOf([mk('a', '2026-11-01', 1, 40), mk('b', '2026-12-01', 2, 44)])
    const [ch] = compareCheck(checks[1], checks)
    expect(ch).toMatchObject({ from: { id: 'a' }, differentSetup: false, L: { peak: 10, mean: 10 }, R: { peak: 10 } })
    expect(compareCheck(checks[0], checks)).toEqual([null])
    const other = checksOf([mk('a', '2026-11-01', 1, 40), mk('c', '2026-12-02', 3, 44, 'epic')])
    expect(compareCheck(other[1], other)[0]).toMatchObject({ differentSetup: true, L: null })
  })

  it('the next check starts from the last one: moves, level, notes; else the defaults', () => {
    expect(nextSetup([])).toMatchObject({ moves: DEFAULT_MOVES, level: 'harder', ecc: 100, notes: {} })
    const checks = checksOf([workout('w', '2026-12-01', 1, [['0189', checkRowOf(tag('x', 0, 'L', { lvl: 'epic', ecc: 80, setup: 'bench flat' }), setTrace(), true)]])])
    expect(nextSetup(checks)).toEqual({ moves: [{ exId: '0189', oneSided: true }], level: 'epic', ecc: 80, notes: { '0189': 'bench flat' } })
  })
})

describe('strength check: the baseline for someone new', () => {
  const store = () => { const m = new Map(); return { getItem: k => m.get(k) ?? null, setItem: (k, v) => m.set(k, v) } }
  it('suggested with 2 workouts or fewer and no check; gone once dismissed, with more history or after a check', () => {
    const s = store()
    expect(suggestBaseline({ workouts: [] }, s)).toBe(true)
    expect(suggestBaseline({ workouts: [{}, {}, {}] }, s)).toBe(false)
    const row = checkRowOf({ id: 'c', i: 0, role: 't', lvl: 'harder', ecc: 100, sd: 'L' }, setTrace(), true)
    expect(suggestBaseline({ workouts: [{ d: '2026-12-01', entries: [{ id: '2611', sets: [{ sc: row }] }] }] }, s)).toBe(false)
    dismissBaseline(s)
    expect(s.getItem(BASELINE_DISMISS_KEY)).toBeTruthy()
    expect(suggestBaseline({ workouts: [] }, s)).toBe(false)
  })
})

describe('strength check: dates', () => {
  it('a row without a usable tick time goes by its workout start', () => {
    const row = (id, peak) => ({ w: 0, r: 3, done: true, at: 0, side: 'L', sc: { id, i: 0, role: 't', lvl: 'harder', ecc: 100, sd: 'L', m: { peak, mean: peak - 5, rom: 300, spd: 300, curve: [], reps: 3 } } })
    const checks = checksOf([{ id: 'b', d: '2026-12-01', start: 200, entries: [{ id: '0189', sets: [row('y', 44)] }] }, { id: 'a', d: '2026-11-01', start: 100, entries: [{ id: '0189', sets: [row('x', 40)] }] }])
    expect(checks.map(c => c.id)).toEqual(['x', 'y'])
    expect(compareCheck(checks[1], checks)[0].L.peak).toBe(10)
  })
})
