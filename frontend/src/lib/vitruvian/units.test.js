// The trainer's weights in the lifter's unit (units.ts): whole pounds for an lb lifter, kg inside,
// and never a pound over a cap.
import { describe, it, expect } from 'vitest'
import {
  KG_PER_LB, unitOf, kgToUnit, unitToKg, fmtWeight, capInUnit, snapToUnit, stepWeight, atCap, liveStep, liveAtCap,
} from './units.ts'
import { setLogInput, remoteWorkoutOf } from './log-set.ts'

const lbOf = kg => kg / KG_PER_LB

describe('the unit', () => {
  it('lb only when the profile says lb', () => {
    expect(unitOf('lb')).toBe('lb')
    expect(unitOf('kg')).toBe('kg')
    expect(unitOf(undefined)).toBe('kg')
  })
  it('shows kg in the unit to the tenth, and a whole pound comes back whole', () => {
    expect(fmtWeight(12.5, 'kg')).toBe('12.5')
    expect(fmtWeight(5, 'lb')).toBe('11')
    expect(fmtWeight(unitToKg(25, 'lb'), 'lb')).toBe('25')
    for (let lb = 2; lb <= 220; lb++) expect(kgToUnit(unitToKg(lb, 'lb'), 'lb')).toBe(lb)
  })
})

describe('the steppers: whole pounds', () => {
  it('step 1 lb at a time from any weight, onto the pound grid', () => {
    const cap = 40
    let kg = 5                      // 11.02 lb
    kg = stepWeight(kg, 1, 'lb', cap)
    expect(fmtWeight(kg, 'lb')).toBe('12')
    kg = stepWeight(kg, 1, 'lb', cap)
    expect(fmtWeight(kg, 'lb')).toBe('13')
    kg = stepWeight(kg, -1, 'lb', cap)
    expect(fmtWeight(kg, 'lb')).toBe('12')
    expect(kg).toBeCloseTo(12 * KG_PER_LB, 4)
  })
  it('kg lifters keep 0.5 kg steps', () => {
    expect(stepWeight(5, 1, 'kg', 40)).toBe(5.5)
    expect(stepWeight(5, -1, 'kg', 40)).toBe(4.5)
    expect(stepWeight(0.5, -1, 'kg', 40)).toBe(0.5)
  })
  it('never under the lightest weight (2 lb: 1 lb is under the machine\'s 0.5 kg)', () => {
    expect(fmtWeight(stepWeight(unitToKg(2, 'lb'), -1, 'lb', 40), 'lb')).toBe('2')
    expect(unitToKg(2, 'lb')).toBeGreaterThanOrEqual(0.5)
  })
})

describe('caps stay in kg and are never passed by rounding', () => {
  it('a cap shows floored: 15 kg is 33 lb (14.97 kg), the 5 kg first set is 11 lb', () => {
    expect(capInUnit(15, 'lb')).toBe(33)
    expect(capInUnit(5, 'lb')).toBe(11)
    expect(capInUnit(40, 'lb')).toBe(88)
    expect(unitToKg(capInUnit(15, 'lb'), 'lb')).toBeLessThanOrEqual(15)
  })
  it('stepping up stops at the cap, for every cap from 1 to 100 kg in 0.1 kg', () => {
    for (let c10 = 10; c10 <= 1000; c10++) {
      const cap = c10 / 10
      let kg = unitToKg(2, 'lb')
      for (let i = 0; i < 260; i++) {
        const next = stepWeight(kg, 1, 'lb', cap)
        expect(next).toBeLessThanOrEqual(cap + 1e-9)
        if (atCap(kg, 'lb', cap)) break
        kg = next
      }
      expect(kg).toBeLessThanOrEqual(cap + 1e-9)
      if (cap >= 1) expect(Math.round(lbOf(kg))).toBe(Math.max(2, capInUnit(cap, 'lb')))
    }
  })
  it('a weight from elsewhere (a plan, voice) snaps onto the pound grid at or under the cap', () => {
    expect(fmtWeight(snapToUnit(14.99, 'lb', 15), 'lb')).toBe('33')    // 33.05 lb, 33 is under 15 kg
    expect(fmtWeight(snapToUnit(20, 'lb', 15), 'lb')).toBe('33')       // over the cap: the cap's pound
    expect(snapToUnit(20, 'lb', 15)).toBeLessThanOrEqual(15)
    expect(fmtWeight(snapToUnit(10, 'lb', 40), 'lb')).toBe('22')
  })
  it('the + button goes off at the cap', () => {
    expect(atCap(unitToKg(33, 'lb'), 'lb', 15)).toBe(true)
    expect(atCap(unitToKg(32, 'lb'), 'lb', 15)).toBe(false)
    expect(atCap(15, 'kg', 15)).toBe(true)
    expect(atCap(14.5, 'kg', 15)).toBe(false)
  })
})

describe('a change during the calibration reps: 5 lb, never more than 2.5 kg up, never over the cap', () => {
  it('5 lb steps for lb, 2.5 kg for kg', () => {
    const k = liveStep(unitToKg(20, 'lb'), 1, 'lb', 40, 2.5)
    expect(fmtWeight(k, 'lb')).toBe('25')
    expect(k - unitToKg(20, 'lb')).toBeLessThanOrEqual(2.5)
    expect(liveStep(10, 1, 'kg', 40, 2.5)).toBe(12.5)
    expect(fmtWeight(liveStep(unitToKg(20, 'lb'), -1, 'lb', 40, 2.5), 'lb')).toBe('15')
  })
  it('stops at the cap', () => {
    expect(liveStep(unitToKg(31, 'lb'), 1, 'lb', 15, 2.5)).toBeLessThanOrEqual(15)
    expect(liveAtCap(unitToKg(31, 'lb'), 'lb', 15)).toBe(true)
    expect(liveAtCap(unitToKg(20, 'lb'), 'lb', 15)).toBe(false)
  })
})

describe('logged sets in the lifter\'s unit', () => {
  const res = kg => ({ reason: 'complete', delivered: true, lifterId: 'u1', mode: 'oldSchool', kgPerCable: kg, warmup: 3, working: 8, target: 8, startedAt: 1_700_000_000_000, endedAt: 1_700_000_060_000, peakKg: kg, repSource: 'position' })
  it('33 lb per cable logs 66 lb (not 65.9 from a rounded 29.9 kg), the note in lb', () => {
    const input = setLogInput(res(unitToKg(33, 'lb')), '0861', undefined, 'lb')
    expect(input.unit).toBe('lb')
    expect(input.exercises[0].sets[0]).toEqual({ reps: 8, weight: 66 })
    expect(input.note).toContain('33 lb per cable')
  })
  it('kg stays as it was', () => {
    const input = setLogInput(res(12.5), '0861')
    expect(input.unit).toBe('kg')
    expect(input.exercises[0].sets[0]).toEqual({ reps: 8, weight: 25 })
    expect(input.note).toContain('12.5 kg per cable')
  })
  it('a member in lb gets lb', () => {
    const w = remoteWorkoutOf(res(unitToKg(25, 'lb')), { id: 'x', exerciseId: '0861', unit: 'lb' })
    expect(w.entries[0].sets[0].w).toBe(50)
    expect(remoteWorkoutOf(res(10), { id: 'x', exerciseId: '0861', unit: 'lb' }).entries[0].sets[0].w).toBe(44.1)
  })
})

describe('a planned weight on an lb screen: the pound at or under it', () => {
  it('floors, never past the plan or the cap', async () => {
    const { floorToUnit } = await import('./units.ts')
    expect(fmtWeight(floorToUnit(12.5, 'lb', 40), 'lb')).toBe('27')
    expect(floorToUnit(12.5, 'lb', 40)).toBeLessThanOrEqual(12.5)
    expect(fmtWeight(floorToUnit(15, 'lb', 15), 'lb')).toBe('33')
    expect(fmtWeight(floorToUnit(20, 'lb', 15), 'lb')).toBe('33')
    // a whole pound already (the steppers, voice) stays that pound
    for (let lb = 2; lb <= 200; lb++) expect(fmtWeight(floorToUnit(unitToKg(lb, 'lb'), 'lb', 100), 'lb')).toBe(String(lb))
    // kg screens: the plan as it was, within the cap
    expect(floorToUnit(12.5, 'kg', 40)).toBe(12.5)
    expect(floorToUnit(20, 'kg', 15)).toBe(15)
  })
})
