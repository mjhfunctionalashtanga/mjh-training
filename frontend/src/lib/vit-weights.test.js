import { describe, it, expect } from 'vitest'
import { planWeight, setsFromWorkouts, setsFromCoachLog, setsFromLines, lastEcho, onGrid, stepPerCable, modeFamily, slotSavedAtOf } from './vit-weights.ts'
import { withSet } from './coach-log.js'

const EX = '0861' // cable seated row
const CAP = 100
const vit = (mode, reps, kg) => (mode === 'echo' ? { v: 1, mode, reps, echoLevel: 'harder', eccentricPct: 110 } : { v: 1, mode, reps, kgPerCable: kg })
/** Your own day: one workout of sets, `kg` per cable, logged as both cables in kg. */
const ownDay = (d, sets, mode = 'oldSchool', target = 10) => ({
  id: 'w' + d, d, start: Date.parse(d + 'T10:00:00Z'), end: Date.parse(d + 'T10:30:00Z'),
  entries: [{ id: EX, sets: sets.map(([kg, r]) => ({ w: kg * 2, r, done: true, src: 'vitruvian', vit: vit(mode, target, kg) })) }],
})
const plan = (sets, extra = {}) => planWeight({ exId: EX, mode: 'oldSchool', sets, unit: 'kg', cap: CAP, ...extra })

describe('vit-weights: preload and build on', () => {
  it('every set at its target: up one step per cable (half the exercise step, on the 0.5 grid)', () => {
    const sets = setsFromWorkouts([ownDay('2026-12-10', [[18, 10], [18, 10], [18, 10]])], EX, 'kg')
    const p = plan(sets)
    expect(p.last).toEqual({ d: '2026-12-10', kgPerCable: 18, reps: 10 })
    expect(p.kind).toBe('up')
    expect(p.source).toBe('lifted')
    expect(p.todayKg).toBe(18 + stepPerCable(EX, 'kg'))
    // A back exercise: the app's 5 kg step, 2.5 kg per cable.
    expect(stepPerCable(EX, 'kg')).toBe(2.5)
    expect(stepPerCable('none', 'kg')).toBe(1)
    expect(stepPerCable(EX, 'kg', 2)).toBe(1)
  })

  it('a missed set: the same weight', () => {
    const sets = setsFromWorkouts([ownDay('2026-12-10', [[18, 10], [18, 10], [18, 7]])], EX, 'kg')
    const p = plan(sets)
    expect(p.kind).toBe('hold')
    expect(p.todayKg).toBe(18)
  })

  it('three misses in a row at one weight: a deload below it (linear)', () => {
    const days = ['2026-12-01', '2026-12-04', '2026-12-08'].map(d => ownDay(d, [[20, 10], [20, 8], [20, 6]]))
    const p = plan(setsFromWorkouts(days, EX, 'kg'))
    expect(p.kind).toBe('deload')
    expect(p.todayKg).toBeLessThan(20)
    expect(p.todayKg * 2 % 1).toBe(0)
  })

  it('the routine slot\'s rule is used: double progression holds the weight until the top of the range', () => {
    const sets = setsFromWorkouts([ownDay('2026-12-10', [[18, 10], [18, 10]], 'oldSchool', 10)], EX, 'kg')
    const p = plan(sets, { slot: { reps: 12, repsMin: 8, prog: 'double' } })
    expect(p.kind).toBe('hold')
    expect(p.todayKg).toBe(18)
  })

  it('Off: the weight as last lifted', () => {
    const sets = setsFromWorkouts([ownDay('2026-12-10', [[18, 10], [18, 10]])], EX, 'kg')
    expect(plan(sets, { progDefault: 'off' })).toMatchObject({ kind: 'hold', todayKg: 18 })
  })

  it('reads only the mode family: TUT sets do not move an Old School weight, TUT Beast is TUT', () => {
    const days = [ownDay('2026-12-08', [[20, 10], [20, 10]], 'oldSchool'), ownDay('2026-12-10', [[12, 10], [12, 10]], 'tutBeast')]
    const sets = setsFromWorkouts(days, EX, 'kg')
    expect(plan(sets).last.kgPerCable).toBe(20)
    expect(planWeight({ exId: EX, mode: 'tut', sets, unit: 'kg', cap: CAP }).last.kgPerCable).toBe(12)
    expect(modeFamily('echo')).toBe(null)
  })

  it('Echo is never a weight: nothing planned from it, its level and eccentric % kept', () => {
    const sets = setsFromWorkouts([ownDay('2026-12-10', [[0, 10]], 'echo')], EX, 'kg')
    expect(sets).toHaveLength(1)
    expect(sets[0].kgPerCable).toBe(null)
    expect(plan(sets)).toMatchObject({ kind: 'first', source: 'default', todayKg: 5 })
    expect(planWeight({ exId: EX, mode: 'echo', sets, unit: 'kg', cap: CAP }).last).toBe(null)
    expect(lastEcho(sets)).toEqual({ echoLevel: 'harder', eccentricPct: 110 })
  })

  it('precedence: slot saved after the last session with another weight wins; before it, the lifted weight is built on', () => {
    const sets = setsFromWorkouts([ownDay('2026-12-10', [[18, 10], [18, 10]])], EX, 'kg')
    const after = Date.parse('2026-12-11T09:00:00Z')
    const before = Date.parse('2026-12-01T09:00:00Z')
    expect(plan(sets, { slotKg: 15, slotSavedAt: after })).toMatchObject({ kind: 'slot', source: 'slot', todayKg: 15 })
    expect(plan(sets, { slotKg: 15, slotSavedAt: before })).toMatchObject({ kind: 'up', todayKg: 20.5 })
    // No save time known (a member's routine): the lifted weight.
    expect(plan(sets, { slotKg: 15 })).toMatchObject({ kind: 'up', todayKg: 20.5 })
    // The slot holds what was lifted (a Save after the session): still built on.
    expect(plan(sets, { slotKg: 18, slotSavedAt: after })).toMatchObject({ kind: 'up', todayKg: 20.5 })
  })

  it('nothing lifted: the slot\'s weight, else 5 kg', () => {
    expect(plan([], { slotKg: 12.5 })).toMatchObject({ kind: 'slot', todayKg: 12.5, last: null })
    expect(plan([])).toMatchObject({ kind: 'first', source: 'default', todayKg: 5 })
  })

  it('the cap clamps it and says so', () => {
    const sets = setsFromWorkouts([ownDay('2026-12-10', [[18, 10]])], EX, 'kg')
    expect(plan(sets, { cap: 15 })).toMatchObject({ todayKg: 15, capped: true })
    expect(plan(sets).capped).toBe(false)
  })

  it('lb: whole pounds per cable, a step of whole pounds', () => {
    // Sam lifts in lb: 30 lb per cable logged as 60 lb.
    const d = '2026-12-10'
    const w = { id: 'w', d, start: 1, end: 2, entries: [{ id: EX, sets: [1, 2].map(() => ({ w: 60, r: 10, done: true, src: 'vitruvian', vit: vit('pump', 10, 13.5) })) }] }
    const sets = setsFromWorkouts([w], EX, 'lb')
    const p = planWeight({ exId: EX, mode: 'pump', sets, unit: 'lb', cap: CAP })
    expect(stepPerCable(EX, 'lb')).toBe(5)
    const lb = p.todayKg / 0.45359237
    expect(Math.abs(lb - Math.round(lb))).toBeLessThan(1e-3)
    expect(Math.round(lb)).toBe(35)
    // Saved after the session as the shape keeps it (30 lb is 13.6 kg, saved as 13.5): still built on.
    const p2 = planWeight({ exId: EX, mode: 'pump', sets, unit: 'lb', cap: CAP, slotKg: 13.5, slotSavedAt: Date.now() })
    expect(Math.round(p2.todayKg / 0.45359237)).toBe(35)
  })

  it('a roster member\'s kept sets (coach log, one set per filed workout) are one session per day', () => {
    let log = {}
    for (let i = 0; i < 3; i++) {
      log = withSet(log, 'cp1', { id: 'vt_' + i, d: '2026-12-10', start: 1000 + i, end: 2000 + i, name: 'Vitruvian', routineIds: [],
        entries: [{ id: EX, vitruvian: vit('tut', 10, 16), sets: [{ w: 32, r: 10, done: true, src: 'vitruvian', vitruvian: vit('tut', 10, 16) }] }] }, 'kg')
    }
    const sets = setsFromCoachLog(log.cp1, EX)
    expect(sets).toHaveLength(3)
    expect(sets.every(s => s.mode === 'tut' && s.kgPerCable === 16 && s.target === 10)).toBe(true)
    expect(planWeight({ exId: EX, mode: 'tut', sets, unit: 'kg', cap: CAP })).toMatchObject({ kind: 'up', todayKg: 18.5, last: { kgPerCable: 16, reps: 10 } })
  })

  it('a linked member\'s lines (top weight only): held, reps unknown', () => {
    const lines = [{ d: '2026-12-10', start: 5, exercises: [{ id: EX, sets: 3, topW: 44 }] }]
    const p = planWeight({ exId: EX, mode: 'oldSchool', sets: setsFromLines(lines, EX, 'kg'), unit: 'kg', cap: CAP })
    expect(p).toMatchObject({ kind: 'hold', todayKg: 22, last: { kgPerCable: 22, reps: null } })
    // With a slot of their own: the slot first (the line may be a gym's cable stack).
    const q = planWeight({ exId: EX, mode: 'oldSchool', sets: setsFromLines(lines, EX, 'kg'), unit: 'kg', cap: CAP, slotKg: 15 })
    expect(q).toMatchObject({ kind: 'slot', todayKg: 15, last: { kgPerCable: 22 } })
  })

  it('rows from other kit (not the machine) are left out', () => {
    const w = { id: 'x', d: '2026-12-10', entries: [{ id: EX, sets: [{ w: 80, r: 10, done: true }] }] }
    expect(setsFromWorkouts([w], EX, 'kg')).toEqual([])
  })

  it('grid and stamps', () => {
    expect(onGrid(18.74, 'kg')).toBe(18.5)
    expect(onGrid(0, 'kg')).toBe(0.5)
    expect(slotSavedAtOf({ _ts: 5, _f: { ex: 9 } })).toBe(9)
    expect(slotSavedAtOf({ _ts: 5 })).toBe(5)
    expect(slotSavedAtOf({})).toBe(null)
  })
})
