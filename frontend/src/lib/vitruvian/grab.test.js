// "Lift to start": the grab detector (grab.ts). Fixtures at the link's 100 ms poll, in parseSample units.
import { describe, expect, it } from 'vitest'
import { createGrabDetector, GRAB } from './grab.ts'

const STEP = 100
/** Feeds `positions` ([a, b] or one number for both) 100 ms apart from `t0`; returns the states. */
function run(d, positions, t0 = 0) {
  return positions.map((p, i) => {
    const [a, b] = Array.isArray(p) ? p : [p, p]
    return d.update(a, b, t0 + i * STEP)
  })
}
const flat = (pos, n) => Array.from({ length: n }, () => pos)
const range = { bottom: 0, top: 60 }

describe('the grab detector', () => {
  it('rest, then a real lift: rest is seen first, then a grab once the speed held 200 ms above the band', () => {
    const d = createGrabDetector(range)
    const states = run(d, [...flat(0.5, 8), 2, 5, 9, 14, 20, 27])
    expect(states.slice(0, 5)).toEqual(Array(5).fill('waiting-rest'))
    expect(states[7]).toBe('rest')
    expect(states).toContain('grab')
    expect(d.state).toBe('grab')
    expect(d.by).toBe('a')
    // band top 3 (5 % of 60), grab at 3 + 6 (10 % of 60)
    expect(d.band).toEqual({ top: 3, grabAt: 9 })
  })

  it('one cable is enough: the right handle alone', () => {
    const d = createGrabDetector(range)
    run(d, [...flat([0, 0], 8), [0, 3], [0, 7], [0, 12], [0, 18], [0, 25]])
    expect(d.state).toBe('grab')
    expect(d.by).toBe('b')
  })

  it('jitter at the bottom never triggers', () => {
    const d = createGrabDetector(range)
    // Settled first, then readings jumping about: big, fast, but never held upward 200 ms.
    run(d, flat(0, 8))
    expect(d.state).toBe('rest')
    const jitter = Array.from({ length: 200 }, (_, i) => (i % 2 ? 2.5 : 0) + (i % 7 === 0 ? 1 : 0) + (i % 13 === 0 ? 10 : 0))
    expect(run(d, jitter, 800)).not.toContain('grab')
    expect(d.state).toBe('rest')
  })

  it('a slow drift out of the band never triggers, however far it goes', () => {
    const d = createGrabDetector(range)
    // 0.5 units a sample is 5 units a second: under the grab speed.
    const drift = [...flat(0, 8), ...Array.from({ length: 120 }, (_, i) => i * 0.5)]
    expect(run(d, drift)).not.toContain('grab')
    expect(d.state).toBe('rest')
  })

  it('handles already held up when the wait begins: no grab, ever, until they were down', () => {
    const d = createGrabDetector(range)
    // Held at 30 (out of the band), then a fast pull from there.
    expect(run(d, [...flat(30, 10), 35, 41, 48, 55])).not.toContain('grab')
    expect(d.state).toBe('waiting-rest')
    // Down to rest, then a lift: now it counts.
    run(d, [...flat(0, 8), 4, 9, 15, 22, 30], 2000)
    expect(d.state).toBe('grab')
  })

  it('a learned band from a set started with the handles in hand (60..140) does not hide a lift from rest at 0', () => {
    const d = createGrabDetector({ bottom: 60, top: 140 })
    run(d, flat(0, 8))
    expect(d.state).toBe('rest')
    // capped by where the handles settled: 0 + 3, grab at 3 + 8 (10 % of 80)
    expect(d.band).toEqual({ top: 3, grabAt: 11 })
    run(d, [4, 10, 18, 28, 40, 52, 64], 800)
    expect(d.state).toBe('grab')
  })

  it('a quick twitch shorter than 200 ms is not a grab', () => {
    const d = createGrabDetector(range)
    const s = run(d, [...flat(0, 8), 12, 1, 0, 0, 0])
    expect(s).not.toContain('grab')
  })

  it('no learned range: the band is learned from where the handles settle', () => {
    const d = createGrabDetector(null)
    run(d, flat(4, 8))
    expect(d.state).toBe('rest')
    expect(d.band.top).toBe(4 + GRAB.defaultBandUnits)
    expect(d.band.grabAt).toBe(4 + GRAB.defaultBandUnits + GRAB.riseUnits)
    run(d, [6, 9, 13, 18, 24], 800)
    expect(d.state).toBe('grab')
  })

  it('a gap in the readings starts the speed over (no grab from two readings a second apart)', () => {
    const d = createGrabDetector(range)
    run(d, flat(0, 8))
    expect(d.update(30, 30, 3000)).toBe('rest')
    expect(d.update(31, 31, 3100)).toBe('rest')
  })

  it('bad readings are ignored, and a grab is final', () => {
    const d = createGrabDetector(range)
    expect(d.update(NaN, 0, 0)).toBe('waiting-rest')
    run(d, [...flat(0, 8), 4, 9, 15, 22, 30])
    expect(d.state).toBe('grab')
    expect(d.update(0, 0, 99999)).toBe('grab')
  })

  it('the thresholds are named and conservative', () => {
    expect(GRAB.holdMs).toBe(200)
    expect(GRAB.speedUnitsPerS).toBeGreaterThan(GRAB.restSpeedUnitsPerS)
    expect(Object.isFrozen(GRAB)).toBe(true)
  })
})
