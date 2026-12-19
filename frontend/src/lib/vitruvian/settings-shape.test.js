// The shared Vitruvian settings shape: cleaned strictly, carried on a routine slot through plan
// export/import and sync, and on a logged set row as `src: 'vitruvian'` + `vit`.
import { describe, it, expect } from 'vitest'
import { cleanVitruvianSettings, markVitruvianRow, isVitruvianRow, VITRUVIAN_SRC } from './settings-shape.ts'
import { buildPlanBundle, parsePlan } from '../plan-share.js'
import { mergeStates } from '../sync-merge.js'

const OS = { v: 1, mode: 'oldSchool', kgPerCable: 5, reps: 10 }
const ECHO = { v: 1, mode: 'echo', echoLevel: 'hard', eccentricPct: 75, reps: 8 }

describe('cleanVitruvianSettings', () => {
  it('keeps the documented examples as they are', () => {
    expect(cleanVitruvianSettings(OS)).toEqual(OS)
    expect(cleanVitruvianSettings(ECHO)).toEqual(ECHO)
    expect(cleanVitruvianSettings({ v: 1, mode: 'pump', kgPerCable: 7.5, justLift: true })).toEqual({ v: 1, mode: 'pump', kgPerCable: 7.5, justLift: true })
    // v may be left out; a zero progression is dropped
    expect(cleanVitruvianSettings({ mode: 'tut', kgPerCable: 10, reps: 6, progressionKg: 0 })).toEqual({ v: 1, mode: 'tut', kgPerCable: 10, reps: 6 })
    expect(cleanVitruvianSettings({ ...OS, progressionKg: -1.5 }).progressionKg).toBe(-1.5)
  })

  it('drops unknown fields and refuses what it cannot describe', () => {
    expect(cleanVitruvianSettings({ ...OS, colour: 'pink' })).toEqual(OS)
    for (const bad of [
      null, 'x', [], { ...OS, v: 2 }, { ...OS, mode: 'bogus' }, { ...OS, reps: 0 }, { ...OS, reps: 31 }, { ...OS, reps: 2.5 },
      { ...OS, kgPerCable: 0 }, { ...OS, kgPerCable: 100.5 }, { ...OS, kgPerCable: 5.3 }, { ...OS, kgPerCable: '5' },
      { ...OS, progressionKg: 4 }, { ...ECHO, echoLevel: 'max' }, { ...ECHO, eccentricPct: 151 }, { ...ECHO, eccentricPct: 7.5 },
      { mode: 'oldSchool', kgPerCable: 5 },
    ]) expect(cleanVitruvianSettings(bad), JSON.stringify(bad)).toBeNull()
  })

  it('Echo carries no weight in the shape', () => {
    expect(cleanVitruvianSettings({ ...ECHO, kgPerCable: 20 })).toEqual(ECHO)
  })
})

describe('on a routine slot', () => {
  const state = vit => ({
    unit: 'kg', week: {}, customEx: [],
    routines: [{ id: 'r1', name: 'Pull', ex: [{ id: '0861', sets: 3, reps: 10, weight: 10, vitruvian: vit }] }],
  })

  it('travels through plan export and import, cleaned, and stays in kg in an lb plan', () => {
    const bundle = buildPlanBundle(state({ ...OS, junk: 1 }), 'Pull')
    expect(bundle.routines[0].ex[0].vitruvian).toEqual(OS)
    const back = parsePlan(JSON.stringify(bundle), 'lb')
    expect(back.routines[0].ex[0].vitruvian).toEqual(OS)
  })

  it('a broken one is dropped on export and on import', () => {
    expect(buildPlanBundle(state({ mode: 'bogus' }), 'Pull').routines[0].ex[0]).not.toHaveProperty('vitruvian')
    const bundle = buildPlanBundle(state(undefined), 'Pull')
    bundle.routines[0].ex[0].vitruvian = { mode: 'oldSchool', kgPerCable: 999, reps: 5 }
    expect(parsePlan(JSON.stringify(bundle), 'kg').routines[0].ex[0]).not.toHaveProperty('vitruvian')
  })

  it('survives a sync merge (the routine edited last wins, with its slot field)', () => {
    const older = { _ts: 100, ...state(undefined) }
    older.routines[0]._ts = 100
    const newer = { _ts: 200, ...state(OS) }
    newer.routines[0]._ts = 200
    expect(mergeStates(newer, older).routines[0].ex[0].vitruvian).toEqual(OS)
    expect(mergeStates(older, newer).routines[0].ex[0].vitruvian).toEqual(OS)
  })
})

describe('on a logged set', () => {
  it('marks the row and keeps a copy of the settings', () => {
    const row = { w: 10, r: 8, done: true }
    const m = markVitruvianRow(row, OS)
    expect(m).toEqual({ w: 10, r: 8, done: true, src: VITRUVIAN_SRC, vit: OS })
    expect(row).not.toHaveProperty('src')
    expect(isVitruvianRow(m)).toBe(true)
    expect(isVitruvianRow(row)).toBe(false)
    expect(isVitruvianRow(null)).toBe(false)
  })

  it('the marker survives a sync merge of the workout', () => {
    const w = { id: 'w1', d: '2026-12-09', start: 1, end: 2, _ts: 5, entries: [{ id: '0861', sets: [markVitruvianRow({ w: 10, r: 8, done: true }, OS)] }] }
    const a = { _ts: 200, workouts: [w], routines: [] }
    const b = { _ts: 100, workouts: [], routines: [] }
    const row = mergeStates(b, a).workouts[0].entries[0].sets[0]
    expect(row.src).toBe('vitruvian')
    expect(row.vit).toEqual(OS)
  })
})

describe('the coaching cues switch on a slot (2026-12-17, additive)', () => {
  it('keeps on, up and off; drops anything else; absent stays absent', () => {
    for (const c of ['on', 'up', 'off']) expect(cleanVitruvianSettings({ ...OS, cues: c })).toEqual({ ...OS, cues: c })
    expect(cleanVitruvianSettings({ ...OS, cues: 'loud' })).toEqual(OS)
    expect(cleanVitruvianSettings(OS)).not.toHaveProperty('cues')
  })
})
