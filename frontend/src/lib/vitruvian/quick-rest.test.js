// The rest timer between Quick sets (quick-rest.ts): countdown green, amber at the end, red when too long.
import { describe, expect, it } from 'vitest'
import {
  restView, cleanRestSec, restChipText, quickEndedNormally, readQuickRest, writeQuickRest,
  QUICK_REST_CHOICES, QUICK_REST_DEFAULT, QUICK_REST_KEY, QUICK_REST_UP_SEC, QUICK_REST_COLORS,
} from './quick-rest.ts'

const mem = () => { const m = new Map(); return { getItem: k => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), m } }

describe('the timer', () => {
  it('counts down in green from the picked length, rounding up', () => {
    expect(restView(0, 90, 0)).toMatchObject({ stage: 'rest', text: '1:30', label: 'Rest', color: QUICK_REST_COLORS.rest, sec: 90 })
    expect(restView(0, 90, 400).text).toBe('1:30')
    expect(restView(0, 90, 1000).text).toBe('1:29')
    expect(restView(0, 90, 89_001)).toMatchObject({ stage: 'rest', text: '0:01' })
  })
  it('at zero: amber, "Rest’s up", 0:00', () => {
    expect(restView(0, 60, 60_000)).toMatchObject({ stage: 'up', text: '0:00', label: 'Rest’s up', color: QUICK_REST_COLORS.up, sec: 0 })
  })
  it('then counts up with a "+", amber for the first seconds, then red "Too long"', () => {
    expect(restView(0, 60, 75_000 - 1)).toMatchObject({ stage: 'up', text: '+0:14' })
    expect(restView(0, 60, 60_000 + QUICK_REST_UP_SEC * 1000)).toMatchObject({ stage: 'over', text: '+0:15', label: 'Too long', color: QUICK_REST_COLORS.over, sec: -15 })
    expect(restView(0, 60, 60_000 + 125_000).text).toBe('+2:05')
  })
  it('three different colours and words (never colour alone)', () => {
    expect(new Set(Object.values(QUICK_REST_COLORS)).size).toBe(3)
    const labels = [restView(0, 60, 0), restView(0, 60, 60_000), restView(0, 60, 200_000)].map(v => v.label)
    expect(new Set(labels).size).toBe(3)
  })
  it('a wall clock: a late tick shows the true time, never a stretched rest', () => {
    expect(restView(1_000, 90, 1_000 + 120_000)).toMatchObject({ stage: 'over', text: '+0:30' })
  })
})

describe('the lengths', () => {
  it('60 · 90 · 2:00 · 3:00, 90 by default; anything else is the default', () => {
    expect(QUICK_REST_CHOICES).toEqual([60, 90, 120, 180])
    expect(QUICK_REST_DEFAULT).toBe(90)
    expect(QUICK_REST_CHOICES.map(restChipText)).toEqual(['60 s', '90 s', '2:00', '3:00'])
    expect(cleanRestSec('120')).toBe(120)
    for (const v of [null, undefined, '', 'x', 45, -1, 600]) expect(cleanRestSec(v)).toBe(90)
    expect(restView(0, 45, 0).text).toBe('1:30')
  })
  it('the pick is remembered on this device', () => {
    const s = mem()
    expect(readQuickRest(s)).toBe(90)
    writeQuickRest(180, s)
    expect(s.m.get(QUICK_REST_KEY)).toBe('180')
    expect(readQuickRest(s)).toBe(180)
    writeQuickRest(7, s)
    expect(readQuickRest(s)).toBe(90)
    const broken = { getItem: () => { throw new Error('no') }, setItem: () => { throw new Error('no') } }
    expect(readQuickRest(broken)).toBe(90)
    expect(() => writeQuickRest(60, broken)).not.toThrow()
  })
})

describe('which Quick set ends move Auto on', () => {
  it('the target reached, an open set rested at the bottom, a stall with reps; delivered only', () => {
    expect(quickEndedNormally({ reason: 'complete', delivered: true, working: 0 })).toBe(true)
    expect(quickEndedNormally({ reason: 'rest', delivered: true, working: 4 })).toBe(true)
    expect(quickEndedNormally({ reason: 'stall', delivered: true, working: 1 })).toBe(true)
    expect(quickEndedNormally({ reason: 'rest', delivered: true, working: 0 })).toBe(false)
    expect(quickEndedNormally({ reason: 'rest', delivered: false, working: 4 })).toBe(false)
    for (const reason of ['user', 'disconnect', 'fault', 'timeout']) expect(quickEndedNormally({ reason, delivered: true, working: 5 })).toBe(false)
    expect(quickEndedNormally(null)).toBe(false)
  })
})
