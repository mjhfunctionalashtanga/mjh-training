// The cable bars: each cable's travel as a bar, the form check's range as a band (cable-bars.ts).
import { describe, it, expect } from 'vitest'
import { createCableTracker, cablesForTv, BAR_COLORS, BAR_FLOOR } from './cable-bars.ts'

const reps = (t, n, top = 100, a = 1, b = 1) => {
  let v
  for (let i = 0; i < n; i++) for (const p of [0, 50, top, 50, 0]) v = t.sample(p * a, p * b)
  return v
}

describe('the cable bars', () => {
  it('before anything: empty bars on the floor scale, no band', () => {
    const t = createCableTracker()
    const v = t.sample(0, 0)
    expect(v.a).toMatchObject({ f: 0, tone: 'neutral' })
    expect(t.sample(BAR_FLOOR / 2, 0).a.f).toBeCloseTo(0.5, 5)
    expect(v.calibrated).toBe(false)
  })

  it('during the form check the band builds up and the fill stays neutral; after it the band is frozen', () => {
    const t = createCableTracker()
    let v = t.sample(0, 0)
    v = t.sample(60, 50)
    expect(v.a.hi).toBeCloseTo(60 / 72, 3)   // scale: 60 × 1.2
    reps(t, 3, 100)
    t.formCheckDone()
    v = t.sample(50, 50)
    expect(v.calibrated).toBe(true)
    expect(v.source).toBe('trainer')
    expect(v.a.lo).toBe(0)
    expect(v.a.hi).toBeCloseTo(100 / 120, 5)
    // a deeper pull after the form check does not move the band
    v = t.sample(115, 50)
    expect(v.a.hi).toBeCloseTo(100 / 138, 5)  // the scale grew; the band's top is still 100
  })

  it('neutral inside the band, green at the top, amber past it or below the bottom', () => {
    const t = createCableTracker()
    t.sample(10, 10)
    reps(t, 3, 100)
    t.sample(10, 10)
    t.formCheckDone()
    expect(t.sample(50, 50).a.tone).toBe('neutral')
    expect(t.sample(99, 50).a.tone).toBe('top')
    expect(t.sample(112, 50).a.tone).toBe('out')
    expect(t.sample(2, 50).a.tone).toBe('neutral')   // the form check started at 0 (rest)
  })

  it('left and right are their own: each its own band and tone', () => {
    const t = createCableTracker()
    reps(t, 3, 100, 1, 0.6)   // the right cable travels 60
    t.formCheckDone()
    const v = t.sample(100, 100)
    expect(v.a.tone).toBe('top')
    expect(v.b.tone).toBe('out')
    expect(v.a.hi).toBeGreaterThan(v.b.hi)
    expect(v.b.f).toBe(v.a.f)
  })

  it('the machine\'s own range wins when it fits the travel; one that does not fit is not trusted', () => {
    const t = createCableTracker()
    reps(t, 3, 100)
    t.machineRange(95, 5)
    t.formCheckDone()
    let v = t.sample(50, 50)
    expect(v.source).toBe('machine')
    expect(v.a.lo).toBeCloseTo(5 / 120, 5)
    expect(v.a.hi).toBeCloseTo(95 / 120, 5)
    t.machineRange(950, 50)   // a unit that does not match the positions
    v = t.sample(50, 50)
    expect(v.source).toBe('trainer')
    expect(v.a.hi).toBeCloseTo(100 / 120, 5)
  })

  it('a new set starts over; the TV gets plain numbers and the colours', () => {
    const t = createCableTracker()
    reps(t, 3, 100)
    t.formCheckDone()
    const tv = cablesForTv(t.sample(99, 10))
    expect(tv.a).toEqual({ f: 0.825, lo: 0, hi: 0.833, color: BAR_COLORS.top })
    expect(tv.calibrated).toBe(true)
    t.reset()
    expect(cablesForTv(t.view()).a).toEqual({ f: 0, lo: -1, hi: -1, color: BAR_COLORS.neutral })
    expect(cablesForTv(null)).toBe(null)
  })
})
