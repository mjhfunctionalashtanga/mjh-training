import { describe, it, expect } from 'vitest'
import { DEFAULT_LIMITS, LIMIT_CEILINGS, resolveLimits, checkPlan, confirmationSummary, StallDetector } from './safety.ts'
import { programFrame, toHex } from './protocol.ts'

const plan = (over = {}) => ({ lifterId: 'ana', lifterName: 'Ana', mode: 'oldSchool', reps: 10, kgPerCable: 10, ...over })

describe('limits', () => {
  it('defaults are conservative and under the ceilings', () => {
    const l = resolveLimits()
    expect(l).toEqual(DEFAULT_LIMITS)
    // The trainer brief: 15 kg per cable, 1.5 s without telemetry, +2.5 kg per step during a set.
    expect([l.maxKgPerCable, l.telemetryTimeoutMs, l.maxLiveStepKg]).toEqual([15, 1500, 2.5])
    expect(l.maxKgPerCable).toBeLessThanOrEqual(100)
    expect(Object.isFrozen(l)).toBe(true)
  })

  it('cannot be raised past the hard ceilings', () => {
    expect(() => resolveLimits({ maxKgPerCable: 100.5 })).toThrow(RangeError)
    expect(() => resolveLimits({ maxEccentricPct: 151 })).toThrow(RangeError)
    expect(() => resolveLimits({ maxStepUpKg: LIMIT_CEILINGS.maxStepUpKg + 1 })).toThrow(RangeError)
    expect(() => resolveLimits({ maxKgPerCable: NaN })).toThrow(RangeError)
    expect(() => resolveLimits({ maxStepUpKg: 0 })).toThrow(RangeError)
    expect(() => resolveLimits({ firstSetMaxKg: 50, maxKgPerCable: 40 })).toThrow(RangeError)
    expect(resolveLimits({ maxKgPerCable: 100, firstSetMaxKg: 100 }).maxKgPerCable).toBe(100)
  })
})

describe('checkPlan', () => {
  // The older, wider limits these cases were written against; the defaults are checked below.
  const L = resolveLimits({ maxKgPerCable: 40, firstSetMaxKg: 20 })

  it('builds exactly the frame the protocol would', () => {
    const r = checkPlan(plan(), L, null)
    expect(r.ok).toBe(true)
    expect(toHex(r.frame)).toBe(toHex(programFrame({ mode: 'oldSchool', reps: 10, warmupReps: 3, kgPerCable: 10 })))
  })

  it('caps weight per cable', () => {
    expect(checkPlan(plan({ kgPerCable: 41 }), L, 38).ok).toBe(false)
    expect(checkPlan(plan({ kgPerCable: 40 }), L, 38).ok).toBe(true)
  })

  it("caps a lifter's first set", () => {
    expect(checkPlan(plan({ kgPerCable: 20 }), L, null).ok).toBe(true)
    expect(checkPlan(plan({ kgPerCable: 20.5 }), L, null).ok).toBe(false)
  })

  it('caps the step up from the previous set, never a step down', () => {
    expect(checkPlan(plan({ kgPerCable: 15 }), L, 10).ok).toBe(true)
    expect(checkPlan(plan({ kgPerCable: 15.5 }), L, 10).ok).toBe(false)
    expect(checkPlan(plan({ kgPerCable: 2 }), L, 30).ok).toBe(true)
  })

  it('refuses non-finite, zero or negative weight', () => {
    for (const kg of [NaN, Infinity, 0, -5, undefined, '10']) expect(checkPlan(plan({ kgPerCable: kg }), L, null).ok).toBe(false)
  })

  it('refuses progression (UNVERIFIED semantics) and unknown modes', () => {
    expect(checkPlan(plan({ progressionKg: -1 }), L, null).ok).toBe(false)
    expect(checkPlan(plan({ progressionKg: 0 }), L, null).ok).toBe(true)
    expect(checkPlan(plan({ mode: 'justLift' }), L, null).ok).toBe(false)
  })

  it('needs a lifter', () => {
    expect(checkPlan(plan({ lifterName: '  ' }), L, null).ok).toBe(false)
    expect(checkPlan(plan({ lifterId: '' }), L, null).ok).toBe(false)
  })

  it('passes protocol errors through (bad reps)', () => {
    const r = checkPlan(plan({ reps: 0 }), L, null)
    expect(r.ok).toBe(false)
  })

  it('Echo: no weight, eccentric capped by the session limit', () => {
    const echo = { lifterId: 'b', lifterName: 'Ben', mode: 'echo', reps: 8, echoLevel: 'hard', eccentricPct: 100 }
    expect(checkPlan(echo, L, null).ok).toBe(true)
    expect(checkPlan({ ...echo, eccentricPct: 120 }, L, null).ok).toBe(false)
    expect(checkPlan({ ...echo, eccentricPct: 120 }, resolveLimits({ maxEccentricPct: 150 }), null).ok).toBe(true)
    expect(checkPlan({ ...echo, kgPerCable: 10 }, L, null).ok).toBe(false)
    expect(checkPlan({ ...echo, echoLevel: undefined }, L, null).ok).toBe(false)
  })
})

describe('confirmation words', () => {
  it('reads Name · weight · mode · reps · machine. Go?', () => {
    expect(confirmationSummary(plan({ kgPerCable: 12.5 }), 'Vee_A1')).toBe('Ana · 12.5 kg per cable · Old School · 10 reps · Vee_A1. Go?')
    expect(confirmationSummary({ lifterId: 'b', lifterName: 'Ben', mode: 'echo', reps: 8, echoLevel: 'harder', eccentricPct: 100 }, 'Vee_B2'))
      .toBe('Ben · Echo Harder, eccentric 100% · 8 reps · Vee_B2. Go?')
  })
  it('has no em dash (CONTRIBUTING)', () => {
    expect(confirmationSummary(plan(), 'x')).not.toMatch(/—/)
  })
})

describe('StallDetector (Cable FailureDetector, every-set rule)', () => {
  it('never stops before a full range of motion was seen', () => {
    const d = new StallDetector()
    let t = 0
    for (let i = 0; i < 100; i++) { d.update(30, t); t += 100 }
    expect(d.shouldStop).toBe(false)
  })

  it('stops after 5 s still, once armed', () => {
    const d = new StallDetector()
    let t = 0
    for (let p = 0; p <= 40; p++) { d.update(p * 10, t); t += 50 }
    for (let p = 40; p >= 20; p--) { d.update(p * 10, t); t += 50 }
    for (let i = 0; i < 45; i++) { d.update(200, t); t += 100 }
    expect(d.shouldStop).toBe(false)
    for (let i = 0; i < 10; i++) { d.update(200, t); t += 100 }
    expect(d.shouldStop).toBe(true)
  })

  it('clear movement resets the countdown', () => {
    const d = new StallDetector()
    let t = 0
    for (let p = 0; p <= 40; p++) { d.update(p * 10, t); t += 50 }
    for (let i = 0; i < 40; i++) { d.update(400, t); t += 100 }
    d.update(300, t); t += 100 // 1000 mm/s
    for (let i = 0; i < 40; i++) { d.update(300, t); t += 100 }
    expect(d.shouldStop).toBe(false)
  })
})

// Calibration reps (`warmupReps` in the protocol) are always 3: the machine does 3 whatever the
// frame says (owner, TestFlight build 5: with 1 in the frame a 10-rep set let go after the 8th rep).
describe('checkPlan: calibration reps are always 3', () => {
  const L = resolveLimits({ maxKgPerCable: 40, firstSetMaxKg: 20 })
  const frame3 = toHex(programFrame({ mode: 'oldSchool', reps: 10, warmupReps: 3, kgPerCable: 10 }))
  it('whatever the plan carries, the frame and the count get 3 (reps + 3 at 0x04)', () => {
    for (const w of [1, 2, 3, 0, -4, 9, 2.4, NaN, '2', undefined]) {
      const r = checkPlan(plan({ warmupReps: w }), L, null)
      expect(r.ok, String(w)).toBe(true)
      expect(r.warmupReps, String(w)).toBe(3)
      expect(toHex(r.frame), String(w)).toBe(frame3)
      expect(r.frame[4], String(w)).toBe(13)
    }
  })
  it('Echo too: 3 at 0x04 whatever the plan carries', () => {
    for (const w of [1, 2, undefined]) {
      const r = checkPlan(plan({ mode: 'echo', kgPerCable: undefined, echoLevel: 'hard', eccentricPct: 75, warmupReps: w }), L, null)
      expect(r.ok).toBe(true)
      expect(r.frame[4]).toBe(3)
    }
  })
})
