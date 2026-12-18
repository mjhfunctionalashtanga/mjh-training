import { describe, it, expect } from 'vitest'
import { EXDB } from './exercises-data.js'
import { makeLibrary } from './movement-model.ts'
import { fitMinutes, minutesOf, rxText, sourceReps, toleranceOf, translateReps, translateSlot } from './prescription.ts'
import { estimateMinutes } from './routine-tags.js'
import { CLASS_DAY, STRENGTH_DAY, UPPER_DAY } from './pick-for-me-samples.test-helper.js'

const lib = makeLibrary(EXDB)
const mv = id => lib.movement(id)
const moveOf = s => lib.movement(String(s.id))
const out = { inClock: false }

describe('translateSlot', () => {
  it('leaving the machine drops its settings and every load; a TUT set keeps a slow lowering', () => {
    const slot = { id: '0151', sets: 3, reps: 8, restSec: 90, weight: 30, inc: 2.5, subs: ['0289'], prog: { rule: 'linear' }, vitruvian: { v: 1, mode: 'tut', reps: 8, kgPerCable: 15 } }
    const { slot: s, rx } = translateSlot(slot, mv('0151'), mv('0662'), out)
    expect(s).toEqual({ id: '0662', sets: 3, reps: 12, restSec: 90, mode: 'reps', tempo: '3-0-1-0' })
    expect(rx).toMatchObject({ sets: 3, reps: 12, tempo: '3-0-1-0', load: 'bodyweight' })
  })

  it('eccentric-only is a slower lowering; Old School and Pump have no tempo', () => {
    const t = mode => translateSlot({ id: '0861', sets: 3, reps: 10, vitruvian: { v: 1, mode, reps: 10, kgPerCable: 10 } }, mv('0861'), mv('0293'), out).slot.tempo
    expect(t('eccentricOnly')).toBe('4-0-1-0')
    expect(t('echo')).toBe('3-0-1-0')
    expect(t('oldSchool')).toBeUndefined()
    expect(t('pump')).toBeUndefined()
  })

  it('a loaded lift on body weight: more reps where body weight is easier, fewer where it is harder', () => {
    expect(translateReps(10, mv('1760'), mv('3948'))).toBe(15) // goblet squat → air squat
    expect(translateReps(20, mv('1760'), mv('3948'))).toBe(25) // capped
    expect(translateReps(10, mv('4957'), mv('0652'))).toBe(6) // pulldown → pull-up
    expect(translateReps(10, mv('4957'), mv('3497'))).toBe(13) // pulldown → towel pulldown on the floor: a row's reps
    expect(translateReps(6, mv('0652'), mv('3497'))).toBe(12) // no bar: 6 pull-ups → 12 towel pulldowns
    expect(translateReps(15, mv('4957'), mv('0652'))).toBe(8) // never more than 8
    expect(translateReps(2, mv('4957'), mv('0652'))).toBe(3)
    expect(translateReps(10, mv('0289'), mv('0662'))).toBe(15) // bench → push-up: higher reps
    expect(translateReps(5, mv('0025'), mv('0662'))).toBe(10) // a heavy bench: at least 10 push-ups
  })

  it('machine reps count one side; a per-side slot reps count both', () => {
    expect(sourceReps({ id: '0189', side: true, reps: 20, vitruvian: { v: 1, mode: 'oldSchool', reps: 10, kgPerCable: 5 } })).toBe(10)
    expect(sourceReps({ id: '2290', side: true, reps: 20 })).toBe(10)
    expect(sourceReps({ id: '0293', reps: 12 })).toBe(12)
  })

  it('one arm to two: the total halves; two to one: it doubles (10 each side)', () => {
    const a = translateSlot({ id: '0189', sets: 3, reps: 20, side: true }, mv('0189'), mv('0293'), out)
    expect(a.slot).toMatchObject({ reps: 10, mode: 'reps' })
    expect(a.slot.side).toBeUndefined()
    const b = translateSlot({ id: '0861', sets: 3, reps: 10 }, mv('0861'), mv('4837'), out)
    expect(b.slot).toMatchObject({ reps: 20, side: true })
    expect(rxText(b.rx)).toBe('3 × 10 each side')
  })

  it('a hold is seconds; a circuit station keeps its time', () => {
    const plank = translateSlot({ id: '1202', sets: 3, reps: 12 }, mv('1202'), mv('0463'), out)
    expect(plank.slot).toMatchObject({ mode: 'time', sec: 35 })
    expect(plank.slot.reps).toBeUndefined()
    const st = translateSlot({ id: '0549', sets: 3, mode: 'time', sec: 40, sg: 'c', sgCircuit: { mode: 'circuit', rounds: 3 } }, mv('0549'), mv('2072'), { inClock: true })
    expect(st.slot).toMatchObject({ mode: 'time', sec: 40, sg: 'c' })
  })

  it('the rower is timed: a station keeps its time, a set elsewhere is a 60 s piece with a minute of rest', () => {
    const st = translateSlot({ id: '3094', sets: 3, mode: 'time', sec: 40, sg: 'c' }, mv('3094'), mv('1161'), { inClock: true })
    expect(st.slot).toMatchObject({ id: '1161', mode: 'time', sec: 40 })
    const set = translateSlot({ id: '1160', sets: 4, reps: 10, restSec: 30 }, mv('1160'), mv('1161'), out)
    expect(set.slot).toMatchObject({ mode: 'time', sec: 60, restSec: 60 })
  })

  it('a carry is metres', () => {
    const c = translateSlot({ id: '1202', sets: 3, reps: 10 }, mv('1202'), mv('2917'), out)
    expect(c.slot).toMatchObject({ mode: 'distance', m: 30 })
  })
})

describe('time', () => {
  it('counts a per-side slot once (its reps are both sides already)', () => {
    const ex = [{ id: '2290', sets: 3, reps: 20, side: true, restSec: 90 }]
    expect(minutesOf(ex)).toBeLessThan(estimateMinutes({ name: '', ex }).minutes)
    expect(minutesOf(ex)).toBe(estimateMinutes({ name: '', ex: [{ ...ex[0], reps: 10 }] }).minutes)
    const machine = [{ id: '4421', sets: 3, reps: 24, side: true, vitruvian: { v: 1, mode: 'oldSchool', reps: 12, kgPerCable: 5 } }]
    expect(minutesOf(machine)).toBe(estimateMinutes({ name: '', ex: [{ ...machine[0], reps: 12 }] }).minutes)
  })

  for (const target of [20, 30, 45, 60]) {
    it(`a class of three circuits fits ${target} min by rounds, every station kept`, () => {
      const r = fitMinutes(CLASS_DAY.ex, target, moveOf)
      expect(r.fit).toBe('ok')
      expect(Math.abs(r.after - target)).toBeLessThanOrEqual(toleranceOf(target))
      expect(r.ex.map(s => s.id)).toEqual(CLASS_DAY.ex.map(s => s.id))
      for (const s of r.ex) expect(s.sets).toBe(s.sgCircuit.rounds) // a station's sets are its circuit's rounds
      const byCircuit = new Map(r.ex.map(s => [s.sg, s.sgCircuit.rounds]))
      for (const s of r.ex) expect(s.sgCircuit.rounds).toBe(byCircuit.get(s.sg))
    })
  }

  it('a lifting day loses accessory sets first, keeps 2 on the main lifts, never touches the warm-up', () => {
    const r = fitMinutes(STRENGTH_DAY.ex, 30, moveOf)
    expect(r.fit).toBe('ok')
    const sets = Object.fromEntries(r.ex.map(s => [s.id, s.sets]))
    expect(sets['4633']).toBe(1)
    expect(sets['3094']).toBe(1)
    for (const id of ['6544', '0151', '0861', '6552']) expect(sets[id]).toBeGreaterThanOrEqual(2)
  })

  it('a long day cut to 20 min leaves trailing blocks out and says which', () => {
    const r = fitMinutes(UPPER_DAY.ex, 20, moveOf)
    expect(r.dropped.length).toBeGreaterThan(0)
    expect(r.ex[0].id).toBe('0025')
    expect(r.ex[1].id).toBe('4957')
    r.ex.forEach((s, i) => expect(s.id).toBe(UPPER_DAY.ex[r.from[i]].id))
    expect([...r.from].sort((a, b) => a - b)).toEqual(r.from)
  })

  it('a longer session adds a set to each main lift before a second to any', () => {
    const r = fitMinutes(STRENGTH_DAY.ex, 60, moveOf)
    const sets = r.ex.map(s => s.sets)
    const orig = STRENGTH_DAY.ex.map(s => s.sets)
    const added = sets.map((n, i) => n - orig[i])
    expect(Math.max(...added) - Math.min(...added.slice(2))).toBeLessThanOrEqual(2)
    expect(Math.max(...sets)).toBeLessThanOrEqual(6)
  })

  it('never changes the workout it was given', () => {
    const copy = JSON.stringify(CLASS_DAY.ex)
    fitMinutes(CLASS_DAY.ex, 20, moveOf)
    expect(JSON.stringify(CLASS_DAY.ex)).toBe(copy)
  })
})
