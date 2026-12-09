// Rep counting from positions: the range is learned in the first rep, then top/bottom with
// hysteresis, a rep counted on the way back down, never at the top.
import { describe, it, expect } from 'vitest'
import { PositionRepCounter } from './reps.ts'

/** Feeds a list of positions (both handles together), 100 ms apart; returns the times reps landed. */
function feed(c, positions, start = 0, posB = null) {
  const reps = []
  positions.forEach((p, i) => {
    const at = start + i * 100
    const u = c.update(p, posB === null ? p : posB, at)
    if (u.rep) reps.push({ at, i, tempo: u.tempo })
  })
  return reps
}
const rep = (lo, hi, steps = 5) => {
  const up = Array.from({ length: steps }, (_, i) => lo + ((hi - lo) * (i + 1)) / steps)
  const down = Array.from({ length: steps }, (_, i) => hi - ((hi - lo) * (i + 1)) / steps)
  return [...up, ...down]
}

describe('PositionRepCounter', () => {
  it('learns the range from the first rep and counts it on the way back down', () => {
    const c = new PositionRepCounter()
    const got = feed(c, [0, 0, ...rep(0, 140)])
    expect(got).toHaveLength(1)
    expect(c.learned).toEqual({ bottom: 0, top: 140 })
    // counted below 30 % of the range on the way down, not at the top
    expect(got[0].i).toBeGreaterThan(2 + 5)
  })

  it('counts the next reps against that range, with hysteresis', () => {
    const c = new PositionRepCounter()
    const got = feed(c, [0, ...rep(0, 140), ...rep(0, 140), ...rep(0, 140)])
    expect(got).toHaveLength(3)
    expect(c.reps).toBe(3)
  })

  it('jitter around one threshold does not count reps', () => {
    const c = new PositionRepCounter()
    feed(c, [0, ...rep(0, 140)])
    // wobble around the top threshold (65 % of 140 = 91) and never come back down
    const got = feed(c, [80, 92, 89, 93, 88, 95, 90, 96], 5000)
    expect(got).toHaveLength(0)
    // wobble around the bottom threshold (30 % = 42) without reaching the top
    const d = new PositionRepCounter()
    feed(d, [0, ...rep(0, 140)])
    expect(feed(d, [10, 45, 40, 44, 41, 46, 38, 47], 9000)).toHaveLength(0)
  })

  it('a half rep (top not reached) is not a rep', () => {
    const c = new PositionRepCounter()
    feed(c, [0, ...rep(0, 140)])
    expect(feed(c, rep(0, 70), 5000)).toHaveLength(0)
  })

  it('small movements never teach a range', () => {
    const c = new PositionRepCounter({ minRange: 10 })
    expect(feed(c, [0, 2, 5, 8, 5, 2, 0, 3, 7, 1])).toHaveLength(0)
    expect(c.learned).toBeNull()
  })

  it('follows the further-out handle (one arm at a time still counts)', () => {
    const c = new PositionRepCounter()
    const got = feed(c, [0, ...rep(0, 140), ...rep(0, 140)], 0, 0)
    expect(got).toHaveLength(2)
  })

  it('reports a tempo per rep and each handle as a fraction of its own travel', () => {
    const c = new PositionRepCounter()
    const got = feed(c, [0, ...rep(0, 140, 10), ...rep(0, 140, 10)])
    const { upMs, downMs } = got[1].tempo
    expect(upMs).toBeGreaterThan(0)
    expect(downMs).toBeGreaterThan(0)
    expect(c.fractions(70, 140)).toEqual({ a: 0.5, b: 1 })
    expect(new PositionRepCounter().fractions(5, 5)).toEqual({ a: null, b: null })
  })

  it('ignores readings that are not numbers', () => {
    const c = new PositionRepCounter()
    expect(c.update(NaN, 0, 0)).toEqual({ rep: false, tempo: null })
  })
})
