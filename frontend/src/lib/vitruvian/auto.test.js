// Auto: the chain (set end, rest, tap, "Lift to start", grab) and where each step's rest comes from (auto.ts).
import { describe, expect, it } from 'vitest'
import { AUTO_OFF, AUTO_MIN_GAP_MS, autoStep, classPartRest, endedNormally, fmtRest, readAuto, restLeft, soloStepRest, writeAuto, AUTO_KEY } from './auto.ts'
import { classOf } from '../trainer-classes.ts'

const ended = (next, normal = true, at = 1000) => autoStep(AUTO_OFF, { type: 'set-ended', at, normal, next })

describe('the chain', () => {
  it('a normal end with a next step: the rest, then "Lift to start", then a grab ends it (the set runs)', () => {
    let s = ended({ restSec: 45 })
    expect(s).toMatchObject({ phase: 'resting', endsAt: 1000 + 45_000, then: 'wait' })
    expect(restLeft(s, 1000)).toBe(45)
    s = autoStep(s, { type: 'tick', at: 30_000 })
    expect(s.phase).toBe('resting')
    s = autoStep(s, { type: 'tick', at: 46_000 })
    expect(s.phase).toBe('waiting')
    s = autoStep(s, { type: 'grab' })
    expect(s).toBe(AUTO_OFF)
  })

  it('a rest of 0 still waits the short gap (a late release must not meet the next frame)', () => {
    const s = ended({ restSec: 0 })
    expect(s.endsAt - 1000).toBe(AUTO_MIN_GAP_MS)
    expect(autoStep(s, { type: 'tick', at: 1000 + AUTO_MIN_GAP_MS - 1 }).phase).toBe('resting')
  })

  it('Skip rest goes straight to "Lift to start"', () => {
    expect(autoStep(ended({ restSec: 90 }), { type: 'skip-rest' }).phase).toBe('waiting')
  })

  it('STOP, a fault or the end of the routine: nothing follows', () => {
    expect(ended({ restSec: 30 }, false)).toBe(AUTO_OFF)
    expect(ended(null)).toBe(AUTO_OFF)
  })

  it('someone else is up next: a tap arms it, nothing before', () => {
    let s = ended({ restSec: 30, tap: true, who: 'Ann' })
    expect(s).toEqual({ phase: 'tap', who: 'Ann' })
    expect(autoStep(s, { type: 'tick', at: 10 ** 9 })).toBe(s)
    expect(autoStep(s, { type: 'grab' })).toBe(s)
    s = autoStep(s, { type: 'arm' })
    expect(s.phase).toBe('waiting')
  })

  it('cancel ends it from every phase, and a grab only counts while waiting', () => {
    for (const s of [ended({ restSec: 30 }), ended({ restSec: 0, tap: true, who: 'B' }), { phase: 'waiting' }]) {
      expect(autoStep(s, { type: 'cancel' })).toBe(AUTO_OFF)
    }
    const resting = ended({ restSec: 30 })
    expect(autoStep(resting, { type: 'grab' })).toBe(resting)
  })

  it('a delivered set that ended on its own ends normally (complete, or a stall with a working rep); never STOP or a fault', () => {
    expect(endedNormally({ reason: 'complete', delivered: true })).toBe(true)
    expect(endedNormally({ reason: 'stall', delivered: true, working: 4 })).toBe(true)
    for (const r of [{ reason: 'complete', delivered: false }, { reason: 'user', delivered: true }, { reason: 'stall', delivered: true, working: 0 }, { reason: 'telemetry-timeout', delivered: true }, { reason: 'status', delivered: true }, { reason: 'disconnect', delivered: false }, null]) {
      expect(endedNormally(r)).toBe(false)
    }
  })

  it('fmtRest', () => {
    expect(fmtRest(45)).toBe('0:45')
    expect(fmtRest(90)).toBe('1:30')
  })
})

describe("the plan's rest", () => {
  const vit = { v: 1, mode: 'oldSchool', reps: 10, kgPerCable: 10 }
  it('a shelf superset: the interval rest inside a round, the round rest at its end, `after` at the group end', () => {
    const cfg = { mode: 'intervals', work: 50, rest: 15, rounds: 2, after: 120 }
    const rt = {
      id: 's', name: 'Vitruvian · Upper · 20 min · 1',
      ex: [{ id: '0861', reps: 10, sg: 'a', sgCircuit: cfg, sgRest: 40, vitruvian: vit }, { id: '0001', reps: 10, sg: 'a', sgCircuit: cfg, sgRest: 40, vitruvian: vit }],
    }
    const cls = classOf(rt, e => !!e.vitruvian)
    expect(cls.parts.map(p => p.superset.tag + ':' + p.superset.round)).toEqual(['A1:1', 'A2:1', 'A1:2', 'A2:2'])
    expect(cls.parts.map(p => classPartRest(rt, p))).toEqual([15, 40, 15, 120])
  })

  it('no round rest: the interval rest; a circuit part with stations: the rest after its last round', () => {
    const cfg = { mode: 'intervals', work: 45, rest: 15, rounds: 3 }
    const rt = { id: 's2', name: 'Vitruvian · Lower · 20 min · 2', ex: [{ id: '0861', sg: 'a', sgCircuit: cfg, vitruvian: vit }, { id: '0001', sg: 'a', sgCircuit: cfg, vitruvian: vit }] }
    const cls = classOf(rt, e => !!e.vitruvian)
    expect(classPartRest(rt, cls.parts[1])).toBe(15)
    expect(classPartRest(rt, cls.parts[5])).toBe(0)
    const ccfg = { mode: 'circuit', rounds: 3, gap: 0, after: 90 }
    const crt = { id: 'c', name: 'Class', ex: [{ id: '0861', sg: 'g', sgCircuit: ccfg, vitruvian: vit }, { id: '0001', reps: 12, sg: 'g', sgCircuit: ccfg }] }
    const ccls = classOf(crt, e => !!e.vitruvian)
    expect(classPartRest(crt, ccls.parts[0])).toBe(90)
  })

  it('a Solo slot: its own rest, "No timer", a superset rest, else the default', () => {
    const rt = { ex: [{ id: 'a', restSec: 120 }, { id: 'b', restOff: true, restSec: 60 }, { id: 'c' }, { id: 'd', sg: 'x', sgRest: 75 }, { id: 'e', sg: 'x' }] }
    expect(soloStepRest(rt, 0, 90)).toBe(120)
    expect(soloStepRest(rt, 1, 90)).toBe(0)
    expect(soloStepRest(rt, 2, 90)).toBe(90)
    expect(soloStepRest(rt, 4, 90)).toBe(75)
    expect(soloStepRest(null, 0, 60)).toBe(60)
  })
})

describe('the switch', () => {
  it('on unless switched off, kept', () => {
    const m = new Map()
    const s = { getItem: k => m.get(k) ?? null, setItem: (k, v) => m.set(k, v) }
    expect(readAuto(s)).toBe(true)
    writeAuto(false, s)
    expect(m.get(AUTO_KEY)).toBe('0')
    expect(readAuto(s)).toBe(false)
    writeAuto(true, s)
    expect(readAuto(s)).toBe(true)
  })
})

describe("Quick's first set: 'lift-to-start' (owner, 2026-12-17)", () => {
  it('from nothing armed: the short gap, then "Lift to start"; a grab ends it', () => {
    const r = autoStep(AUTO_OFF, { type: 'lift-to-start', at: 1000 })
    expect(r).toEqual({ phase: 'resting', endsAt: 1000 + AUTO_MIN_GAP_MS, then: 'wait', who: null })
    const w = autoStep(r, { type: 'tick', at: 1000 + AUTO_MIN_GAP_MS })
    expect(w.phase).toBe('waiting')
    expect(autoStep(w, { type: 'grab' })).toBe(AUTO_OFF)
  })
  it('never replaces a chain already running', () => {
    const resting = { phase: 'resting', endsAt: 99_000, then: 'wait', who: null }
    expect(autoStep(resting, { type: 'lift-to-start', at: 1 })).toBe(resting)
    const waiting = { phase: 'waiting', who: null }
    expect(autoStep(waiting, { type: 'lift-to-start', at: 1 })).toBe(waiting)
  })
})
