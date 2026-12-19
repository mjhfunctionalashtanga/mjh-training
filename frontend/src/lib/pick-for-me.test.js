import { describe, it, expect } from 'vitest'
import { EXDB } from './exercises-data.js'
import { makeLibrary } from './movement-model.ts'
import { buildVariant, equipmentTags, lastStep, pickFor, programFromSequence, ROWER_ID, variantName, MINUTE_CHOICES } from './pick-for-me.ts'
import { routineTags } from './routine-tags.js'
import { minutesOf, toleranceOf } from './prescription.ts'
import { CLASS_DAY, GLUTE_DAY, PICKS, SAMPLES, STRENGTH_DAY, UPPER_DAY } from './pick-for-me-samples.test-helper.js'

const lib = makeLibrary(EXDB)
const mv = id => lib.movement(String(id))
const build = (w, equipment, minutes = 45, more = {}) => buildVariant(w, { equipment, minutes, exercises: EXDB, ...more })
const exInfo = id => EXDB.find(e => e.id === id) || null

describe('buildVariant', () => {
  for (const w of SAMPLES) {
    for (const pick of PICKS) {
      for (const minutes of MINUTE_CHOICES) {
        it(`${w.name} · ${pick.join('+')} · ${minutes}: only what the member has, no load carried, no repeats, fits`, () => {
          const v = build(w, pick, minutes)
          const allowed = new Set(pick)
          const ids = []
          for (const s of v.workout.ex) {
            const m = mv(s.id)
            const swapped = !w.ex.some(o => o.id === s.id && o.vitruvian === s.vitruvian)
            if (s.vitruvian) expect(allowed.has('vitruvian'), `${m.name} keeps machine settings`).toBe(true)
            if (swapped) {
              expect(s.weight, `${m.name} carries a weight`).toBeUndefined()
              expect(s.vitruvian).toBeUndefined()
            }
            const ok = ['bodyweight', 'unknown'].includes(m.eq) || m.pattern === 'mobility'
              || (m.eq === 'vitruvian' && allowed.has('vitruvian'))
              || (['dumbbell', 'kettlebell', 'barbell'].includes(m.eq) && allowed.has('weights'))
              || (m.eq === 'rower' && allowed.has('rowing'))
            expect(ok, `${m.name} (${m.eq}) with ${pick.join('+')}`).toBe(true)
            expect(m.needsBar, `${m.name} needs a pull-up bar`).toBe(false)
            ids.push(s.id)
          }
          // Each exercise once, the rower aside (it takes a station in each circuit).
          const dup = ids.filter((id, i) => ids.indexOf(id) !== i && id !== ROWER_ID)
          expect(dup).toEqual([])
          // A class: one Vitruvian station per circuit at most.
          if (v.continuity.group) {
            const perCircuit = {}
            for (const s of v.workout.ex) if (s.sg && (s.vitruvian || mv(s.id).eq === 'vitruvian')) perCircuit[s.sg] = (perCircuit[s.sg] ?? 0) + 1
            for (const n of Object.values(perCircuit)) expect(n).toBeLessThanOrEqual(1)
          }
          expect(v.minutes.fit).toBe('ok')
          // The estimate of what was built, not of its name, is within the tolerance.
          expect(Math.abs(minutesOf(v.workout.ex) - minutes)).toBeLessThanOrEqual(toleranceOf(minutes))
          // The tags read the name the way it was meant.
          expect(routineTags(v.workout, exInfo).minutes).toBe(minutes)
          expect(v.workout.name.endsWith(`${minutes} min`)).toBe(true)
        })
      }
    }
  }

  it('keeps the shape: circuits stay circuits with their stations, in order', () => {
    const v = build(CLASS_DAY, ['bodyweight'], 30)
    expect(v.workout.ex.map(s => s.sg)).toEqual(CLASS_DAY.ex.map(s => s.sg))
    expect(v.workout.ex.every(s => s.sgCircuit?.mode === 'circuit')).toBe(true)
  })

  it('keeps what the member can do as it is', () => {
    const v = build(STRENGTH_DAY, ['vitruvian'], 45)
    expect(v.swaps).toEqual([])
    expect(v.workout.ex.map(s => s.id)).toEqual(STRENGTH_DAY.ex.map(s => s.id))
  })

  it('explains each swap, with the sets after fitting', () => {
    const v = build(STRENGTH_DAY, ['bodyweight'], 45)
    const bench = v.swaps.find(s => s.fromId === '0151')
    expect(bench).toMatchObject({ toId: '0662', reason: 'equipment', text: 'cable bench press → push-up, 3 × 12, tempo 3-0-1-0' })
    expect(v.workout.ex[bench.index].id).toBe('0662')
    const short = build(STRENGTH_DAY, ['bodyweight'], 20)
    for (const s of short.swaps) expect(s.rx.sets).toBe(short.workout.ex[s.index].sets)
  })

  it('names it for the pick and the time, and links it to where it came from', () => {
    const v = build(STRENGTH_DAY, ['weights', 'rowing'], 30, { step: 'A', programId: 'p1' })
    expect(v.workout.name).toBe('Strength A · Weights + Rowing · 30 min')
    expect(v.continuity).toEqual({ sourceId: 'rt-strength-a', step: 'A', programId: 'p1', equipment: ['weights', 'rowing'], kit: [], group: false, minutes: 30 })
    expect(v.workout.continuity).toEqual(v.continuity)
    expect(v.workout.id).toBe(build(STRENGTH_DAY, ['weights', 'rowing'], 30, { step: 'A', programId: 'p1' }).workout.id)
    expect(v.workout.id).not.toBe(build(STRENGTH_DAY, ['weights'], 30).workout.id)
    expect(variantName('Vitruvian · Squat day · Studio · 45 min', ['bodyweight'], 20)).toBe('Squat day · Bodyweight · 20 min')
    expect(variantName('Squat day · Weights + Rowing · 45 min', ['bodyweight'], 30, ['pullupBar'])).toBe('Squat day · Bodyweight + Pull-up bar · 30 min')
  })

  it('does not inherit the source routine own tags, folder, sync stamp or origin', () => {
    const v = build({ ...STRENGTH_DAY, tags: { minutes: 45, where: ['studio'] }, folder: 'Block 1', _ts: 5, origin: { kind: 'library', id: 'x' }, emoji: '💪' }, ['bodyweight'], 20)
    expect(v.workout.tags).toBeUndefined()
    expect(v.workout.folder).toBeUndefined()
    expect(v.workout._ts).toBeUndefined()
    expect(v.workout.origin).toBeUndefined()
    expect(v.workout.emoji).toBe('💪')
  })

  it('Rowing: the rower takes the first conditioning station of each circuit', () => {
    const v = build(CLASS_DAY, ['rowing'], 45)
    const rows = v.workout.ex.map((s, i) => [s.sg, s.id, i]).filter(([, id]) => id === ROWER_ID)
    expect(rows.map(([sg]) => sg)).toEqual(['c1', 'c2', 'c3'])
    for (const [, , i] of rows) expect(v.workout.ex[i]).toMatchObject({ mode: 'time', sec: 40 })
  })

  it('Rowing with no conditioning in the workout: a 5-minute row opens it', () => {
    const v = build(UPPER_DAY, ['weights', 'rowing'], 45)
    expect(v.workout.ex[0]).toEqual({ id: ROWER_ID, sets: 1, mode: 'cardio', min: 5 })
    expect(v.swaps[0]).toMatchObject({ reason: 'added', index: 0 })
  })

  it('the opening row counts its 5 minutes in the time', () => {
    const ex = UPPER_DAY.ex.slice(0, 2)
    const withRow = [{ id: ROWER_ID, sets: 1, mode: 'cardio', min: 5 }, ...ex]
    expect(minutesOf(withRow) - minutesOf(ex)).toBeGreaterThanOrEqual(5)
    expect(minutesOf(withRow) - minutesOf(ex)).toBeLessThanOrEqual(6)
  })

  it('a timed station done per side stays per side', () => {
    const v = build(CLASS_DAY, ['bodyweight'], 45)
    const lunge = v.workout.ex.find(s => s.sg === 'c2' && mv(s.id).pattern === 'lunge')
    expect(lunge).toMatchObject({ mode: 'time', sec: 40, side: true })
  })

  it('Rowing alone never puts the rower in place of a lift', () => {
    const v = build(GLUTE_DAY, ['rowing'], 45)
    for (const s of v.swaps) if (s.toId === ROWER_ID) expect(['added', 'rowing']).toContain(s.reason)
  })

  it('an exercise of your own the model cannot read is kept, not swapped blind', () => {
    const own = { id: 'c-sun', n: 'Sun salutation A', custom: true }
    const v = buildVariant({ id: 'r', name: 'FA', ex: [{ id: 'c-sun', sets: 1, reps: 5 }, { id: '0151', sets: 3, reps: 8, vitruvian: { v: 1, mode: 'oldSchool', reps: 8, kgPerCable: 10 } }] },
      { equipment: ['bodyweight'], minutes: 20, exercises: [...EXDB, own] })
    expect(v.workout.ex[0].id).toBe('c-sun')
    expect(v.workout.ex[1].id).toBe('0662')
  })

  it('without body weight always at hand, a push-up is swapped too', () => {
    const v = buildVariant({ id: 'r', name: 'Push', ex: [{ id: '0662', sets: 3, reps: 12 }] }, { equipment: ['weights'], minutes: 20, exercises: EXDB, bodyweightAlways: false })
    expect(mv(v.workout.ex[0].id).eq).not.toBe('bodyweight')
  })
})

describe('pull-up bar', () => {
  // A back day at home: a pulldown, a pull-up, a row, curls.
  const BACK_DAY = {
    id: 'rt-back', name: 'Back B · 45 min',
    ex: [
      { id: '4957', sets: 3, reps: 10, restSec: 90, vitruvian: { v: 1, mode: 'oldSchool', reps: 10, kgPerCable: 20 } },
      { id: '0652', sets: 3, reps: 6, restSec: 120 },
      { id: '0861', sets: 3, reps: 12, restSec: 90 },
      { id: '0868', sets: 3, reps: 12, restSec: 60 },
    ],
  }
  const names = v => v.workout.ex.map(s => mv(s.id).name)

  it('without one: nothing that hangs from or rows under a bar, the pull-up included', () => {
    const v = build(BACK_DAY, ['bodyweight'])
    for (const s of v.workout.ex) expect(mv(s.id).needsBar, mv(s.id).name).toBe(false)
    expect(names(v)).not.toContain('pull-up')
    expect(v.swaps.find(sw => sw.fromId === '0652')?.to).toBeTruthy()
    expect(v.continuity.kit).toEqual([])
    expect(v.workout.name).toBe('Back B · Bodyweight · 45 min')
  })

  it('with one: pull-ups and inverted rows, and it says so', () => {
    const v = build(BACK_DAY, ['bodyweight'], 45, { kit: ['pullupBar'] })
    expect(names(v)).toContain('pull-up')
    expect(names(v)).toContain('inverted row')
    expect(v.swaps.some(sw => sw.fromId === '0652')).toBe(false) // kept as it is
    expect(v.continuity.kit).toEqual(['pullupBar'])
    expect(v.workout.continuity.kit).toEqual(['pullupBar'])
    expect(v.workout.name).toBe('Back B · Bodyweight + Pull-up bar · 45 min')
    expect(v.workout.id).not.toBe(build(BACK_DAY, ['bodyweight']).workout.id)
  })

  it('a workout with a pull-up needs the bar; pickFor uses it only with the bar', () => {
    expect(equipmentTags(BACK_DAY, EXDB).kit).toEqual(['pullupBar'])
    expect(equipmentTags(STRENGTH_DAY, EXDB).kit).toEqual([])
    const saved = { ...build(BACK_DAY, ['bodyweight'], 45, { kit: ['pullupBar'], step: 'A' }).workout, id: 'rt-back-bar' }
    const program = { id: 'p2', name: 'Back', steps: [{ key: 'A', workoutId: 'rt-back' }] }
    const base = { program, routines: [BACK_DAY, saved], history: [], exercises: EXDB, equipment: ['bodyweight'], minutes: 45 }
    const withBar = pickFor({ ...base, kit: ['pullupBar'] })
    expect(withBar.workout.id).toBe('rt-back-bar')
    const without = pickFor(base)
    expect(without.kind).toBe('built')
    for (const s of without.workout.ex) expect(mv(s.id).needsBar).toBe(false)
  })
})

describe('a class: one Vitruvian station per circuit', () => {
  const machineByCircuit = v => {
    const n = {}
    for (const s of v.workout.ex) if (s.sg && (s.vitruvian || mv(s.id).eq === 'vitruvian')) n[s.sg] = (n[s.sg] ?? 0) + 1
    return n
  }

  it('a class by its name; a member\'s own circuits are not', () => {
    expect(build(CLASS_DAY, ['vitruvian']).continuity.group).toBe(true)
    expect(build(STRENGTH_DAY, ['vitruvian']).continuity.group).toBe(false)
  })

  it('Vitruvian only in a class: the machine station stays, the other loaded stations go to body weight', () => {
    const v = build(CLASS_DAY, ['vitruvian'])
    expect(machineByCircuit(v)).toEqual({ c1: 1, c2: 1, c3: 1 })
    for (const sw of v.swaps) if (sw.toId) expect(mv(sw.toId).eq, sw.text).toBe('bodyweight')
  })

  it('Vitruvian + Rowing in a class: the rower takes the conditioning, still one machine station', () => {
    const v = build(CLASS_DAY, ['vitruvian', 'rowing'])
    expect(machineByCircuit(v)).toEqual({ c1: 1, c2: 1, c3: 1 })
    expect(v.workout.ex.some(s => String(s.id) === ROWER_ID)).toBe(true)
  })

  it('one person alone: anything loaded may go on the machine', () => {
    const v = build(CLASS_DAY, ['vitruvian'], 45, { group: false })
    expect(v.continuity.group).toBe(false)
    expect(Object.values(machineByCircuit(v)).some(n => n > 1)).toBe(true)
  })

  it('pickFor a class: a saved one-person version with two machine stations in a circuit is not used as it is', () => {
    const solo = { ...build(CLASS_DAY, ['vitruvian'], 45, { group: false, step: 'A' }).workout, id: 'rt-class-solo' }
    const program = { id: 'p3', name: 'Classes', steps: [{ key: 'A', workoutId: 'rt-class-003' }] }
    const base = { program, routines: [CLASS_DAY, solo], history: [], exercises: EXDB, equipment: ['vitruvian'], minutes: 45 }
    const p = pickFor(base)
    expect(p.workout.id).not.toBe('rt-class-solo')
    expect(Object.values(machineByCircuit({ workout: p.workout })).every(n => n <= 1)).toBe(true)
    expect(pickFor({ ...base, group: false }).workout.id).toBe('rt-class-solo')
  })

  it('a circuit with no machine station gets one at most', () => {
    const noMachine = { ...CLASS_DAY, ex: CLASS_DAY.ex.map(s => { const { vitruvian: _v, ...rest } = s; return rest }) }
    const v = build(noMachine, ['vitruvian'], 45, { group: true })
    for (const n of Object.values(machineByCircuit(v))) expect(n).toBeLessThanOrEqual(1)
  })
})

describe('equipment tags', () => {
  it('what a workout needs, body weight and warm-ups left out', () => {
    expect(equipmentTags(STRENGTH_DAY, EXDB)).toEqual({ needs: ['vitruvian'], kit: [], other: false })
    expect(equipmentTags(GLUTE_DAY, EXDB)).toEqual({ needs: ['vitruvian', 'weights'], kit: [], other: true }) // the band
    expect(equipmentTags(UPPER_DAY, EXDB).needs).toEqual(['vitruvian', 'weights'])
    expect(equipmentTags(CLASS_DAY, EXDB).other).toBe(true) // the assault bike
    expect(equipmentTags({ ex: [], equipment: ['weights', 'bodyweight'] }, EXDB)).toEqual({ needs: ['weights'], kit: [], other: false })
    expect(equipmentTags({ ex: [], equipment: ['bodyweight'], kit: ['pullupBar'] }, EXDB).kit).toEqual(['pullupBar'])
  })
})

describe('pickFor', () => {
  const program = { id: 'p1', name: 'Alternating', steps: [{ key: 'A', workoutId: 'rt-strength-a', label: 'Day A' }, { key: 'B', workoutId: 'rt-upper-b', label: 'Day B' }] }
  const routines = [STRENGTH_DAY, UPPER_DAY]
  const base = { program, routines, exercises: EXDB }

  it('no history: the first step', () => {
    const p = pickFor({ ...base, history: [], equipment: ['vitruvian'], minutes: 45 })
    expect(p).toMatchObject({ stepIndex: 0, lastStepIndex: null, kind: 'saved' })
    expect(p.workout).toBe(STRENGTH_DAY)
  })

  it('the step after the newest one done, around again at the end, whatever order the log is in', () => {
    const history = [{ d: '2026-12-10', routineIds: ['rt-upper-b'] }, { d: '2026-12-14', routineIds: ['rt-strength-a'] }, { d: '2026-12-01', routineIds: ['rt-strength-a'] }]
    expect(lastStep(program, routines, history)).toBe(0)
    expect(pickFor({ ...base, history, equipment: ['weights', 'vitruvian'], minutes: 60 }).step.key).toBe('B')
    const after = [...history, { d: '2026-12-16', start: Date.parse('2026-12-16T18:00:00Z'), routineIds: ['rt-upper-b'] }]
    expect(pickFor({ ...base, history: after, equipment: ['vitruvian'], minutes: 45 }).step.key).toBe('A')
  })

  it('a built or saved version counts as its step', () => {
    const built = build(UPPER_DAY, ['bodyweight'], 30, { step: 'B', programId: 'p1' }).workout
    expect(lastStep(program, routines, [{ d: '2026-12-16', continuity: built.continuity }])).toBe(1)
    expect(lastStep(program, [...routines, built], [{ d: '2026-12-16', routineIds: [built.id] }])).toBe(1)
  })

  it('builds one when nothing saved fits the equipment', () => {
    const p = pickFor({ ...base, history: [], equipment: ['bodyweight'], minutes: 30 })
    expect(p.kind).toBe('built')
    expect(p.workout.name).toBe('Strength A · Bodyweight · 30 min')
    expect(p.variant.continuity).toMatchObject({ sourceId: 'rt-strength-a', step: 'A', programId: 'p1' })
  })

  it('uses a saved version that fits; fits one to the time when only the equipment fits', () => {
    const saved = { ...build(STRENGTH_DAY, ['weights'], 30, { step: 'A', programId: 'p1' }).workout, id: 'rt-strength-a-db' }
    const withSaved = { ...base, routines: [...routines, saved], history: [] }
    const p = pickFor({ ...withSaved, equipment: ['weights'], minutes: 30 })
    expect(p).toMatchObject({ kind: 'saved' })
    expect(p.workout.id).toBe('rt-strength-a-db')
    const q = pickFor({ ...withSaved, equipment: ['weights'], minutes: 60 })
    expect(q.kind).toBe('scaled')
    expect(q.variant.swaps).toEqual([])
    expect(q.workout.continuity.sourceId).toBe('rt-strength-a')
    expect(q.workout.name).toBe('Strength A · Weights · 60 min')
  })

  it('prefers the version that uses what was picked: Vitruvian + Weights gets the machine day', () => {
    const saved = { ...build(STRENGTH_DAY, ['weights'], 45, { step: 'A' }).workout, id: 'rt-strength-a-db' }
    const p = pickFor({ ...base, routines: [...routines, saved], history: [], equipment: ['vitruvian', 'weights'], minutes: 45 })
    expect(p.workout.id).toBe('rt-strength-a')
  })

  it('an app programme run as a loop is a program, rest days left out, each place its own step', () => {
    const p = programFromSequence({ id: 'pg1', name: 'Block', sequence: ['rt-strength-a', 'rest', 'rt-upper-b', 'rt-strength-a'] })
    expect(p.steps).toEqual([{ key: '0', workoutId: 'rt-strength-a' }, { key: '2', workoutId: 'rt-upper-b' }, { key: '3', workoutId: 'rt-strength-a' }])
    expect(programFromSequence({ id: 'x', days: {} })).toBe(null)
  })

  it('a step whose workout is gone says so', () => {
    const p = pickFor({ ...base, routines: [UPPER_DAY], history: [], equipment: ['weights'], minutes: 30 })
    expect(p.kind).toBe('missing')
  })
})
