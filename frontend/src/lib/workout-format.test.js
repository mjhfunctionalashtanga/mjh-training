import { describe, it, expect } from 'vitest'
import { EXDB } from './exercises-data.js'
import { makeLibrary } from './movement-model.ts'
import { buildVariant, pickFor, WITHS, MINUTE_CHOICES } from './pick-for-me.ts'
import { HOWS, competes, pairScore, emomWorkSec, formatOf, blockCount, TIMED_WORK, TIMED_REST } from './workout-format.ts'
import { cleanCircuit } from './circuit.js'
import { minutesOf, toleranceOf } from './prescription.ts'
import { CLASS_DAY, GLUTE_DAY, SAMPLES, STRENGTH_DAY, UPPER_DAY } from './pick-for-me-samples.test-helper.js'

const lib = makeLibrary(EXDB)
const mv = id => lib.movement(String(id))
const build = (w, how, wi, minutes = 45, more = {}) => buildVariant(w, { how, with: wi, minutes, exercises: EXDB, ...more })
const groupsOf = ex => {
  const out = new Map()
  ex.forEach((s, i) => { if (s.sg) { if (!out.has(s.sg)) out.set(s.sg, []); out.get(s.sg).push(i) } })
  return out
}

describe('every How × With × Duration builds', () => {
  for (const w of SAMPLES) {
    for (const how of HOWS.filter(h => h !== 'free')) {
      for (const wi of WITHS) {
        for (const minutes of MINUTE_CHOICES) {
          it(`${w.name} · ${how} · ${wi} · ${minutes}`, () => {
            const v = build(w, how, wi, minutes)
            expect(v).not.toBeNull()
            const ex = v.workout.ex
            expect(ex.length).toBeGreaterThan(0)
            // Groups are runs next to each other, one clock each.
            for (const [sg, idx] of groupsOf(ex)) {
              expect(idx[idx.length - 1] - idx[0], `${sg} in one piece`).toBe(idx.length - 1)
              const cfgs = new Set(idx.map(i => JSON.stringify(cleanCircuit(ex[i].sgCircuit))))
              expect(cfgs.size, `${sg} one clock`).toBe(1)
            }
            // The time fits, by the estimate of what was built.
            expect(v.minutes.fit).toBe('ok')
            expect(Math.abs(minutesOf(ex) - minutes), `${minutesOf(ex)} for ${minutes}`).toBeLessThanOrEqual(toleranceOf(minutes))
            // The main lifts stay while accessories go.
            if (v.dropped.length) {
              const mainsLeft = ex.some(s => ['squat', 'hinge', 'hpush', 'hpull', 'vpush', 'vpull', 'lunge', 'bridge'].includes(mv(s.id)?.pattern))
              expect(mainsLeft).toBe(true)
            }
            // With: what is used.
            for (const s of ex) {
              const m = mv(s.id)
              const free = !m || ['mobility', 'neck', 'unknown'].includes(m.pattern) || m.eq === 'unknown'
              if (free) continue
              if (wi === 'none') {
                expect(m.eq, `${m.name} with no equipment`).toBe('bodyweight')
                expect(s.vitruvian).toBeUndefined()
                expect(m.needsBar, m.name).toBe(false)
              }
              if (wi === 'vitruvian') expect(['vitruvian', 'bodyweight'], `${m.name} on Vitruvian only`).toContain(m.eq)
            }
            expect(v.continuity).toMatchObject({ how, with: wi, minutes })
            expect(v.workout.name.endsWith(`${minutes} min`)).toBe(true)
            // The format.
            const clocks = ex.filter(s => s.sgCircuit).map(s => s.sgCircuit.mode)
            if (how === 'amrap') expect(clocks.length > 0 && clocks.every(c => c === 'amrap')).toBe(true)
            if (how === 'emom') expect(clocks.length > 0 && clocks.every(c => c === 'emom')).toBe(true)
            if (how === 'timed') expect(clocks.length > 0 && clocks.every(c => c === 'intervals')).toBe(true)
            if (how === 'superset') {
              expect(clocks).toEqual([])
              for (const [, idx] of groupsOf(ex)) {
                if (idx.length !== 2 || ex[idx[0]].sgName === 'Warm-up') continue
                const [a, b] = idx.map(i => mv(ex[i].id))
                expect(competes(a, b), `${a.name} + ${b.name}`).toBe(false)
                expect(ex[idx[0]].sets).toBe(ex[idx[1]].sets)
              }
            }
            // The machine set up once a block: its stations share one attachment (and a superset pair
            // its bench too), and blocks on the same attachment come in a row.
            if (how !== 'sets') {
              const rigs = []
              for (const [, idx] of groupsOf(ex)) {
                const on = idx.map(i => ex[i]).filter(s => s.vitruvian || mv(s.id)?.eq === 'vitruvian')
                const set = new Set(on.map(s => mv(s.id)?.rig?.rig ?? 'handles'))
                expect(set.size, `${on.map(s => mv(s.id).name).join(', ')}`).toBeLessThanOrEqual(1)
                if (how === 'superset' && on.length === 2) expect(!!mv(on[0].id).rig?.bench).toBe(!!mv(on[1].id).rig?.bench)
                if (set.size) rigs.push([...set][0])
              }
              const seen = new Set()
              rigs.forEach((r, i) => { if (i && rigs[i - 1] !== r) expect(seen.has(r), `attachment ${r} comes back: ${rigs.join(' ')}`).toBe(false); seen.add(r) })
            }
            if (how === 'emom') for (const s of ex.filter(e => e.sgCircuit)) {
              const sec = emomWorkSec(s, mv(s.id))
              expect(sec, `${mv(s.id)?.name}: ${sec} s of each minute`).toBeLessThanOrEqual(45)
              expect(sec).toBeGreaterThanOrEqual(9)
            }
          })
        }
      }
    }
  }

  it('Free reign builds nothing; pickFor says free', () => {
    expect(build(STRENGTH_DAY, 'free', 'presets')).toBeNull()
    const program = { id: 'p', steps: [{ key: 'A', workoutId: 'rt-strength-a' }] }
    expect(pickFor({ program, routines: [STRENGTH_DAY], history: [], how: 'free', minutes: 45, exercises: EXDB }).kind).toBe('free')
  })
})

describe('supersets', () => {
  it('pairs push with pull and keeps the warm-up first', () => {
    const v = build(UPPER_DAY, 'superset', 'presets', 60)
    const pairs = [...groupsOf(v.workout.ex).values()].filter(i => i.length === 2).map(i => i.map(j => mv(v.workout.ex[j].id).family).sort().join('+'))
    expect(pairs).toContain('pull+push')
    const s = build(STRENGTH_DAY, 'superset', 'presets')
    expect(s.workout.ex[0].sgName).toBe('Warm-up')
  })

  it('never a push with a push, a squat with a deadlift', () => {
    expect(competes(mv('0025'), mv('0314'))).toBe(true) // bench + incline
    expect(competes(mv('6544'), mv('6552'))).toBe(true) // squat + Romanian deadlift
    expect(pairScore(mv('0025'), mv('0861'))).toBeGreaterThan(pairScore(mv('0025'), mv('6544'))) // push + pull first
  })

  it('a rest after each pair', () => {
    const v = build(STRENGTH_DAY, 'superset', 'presets')
    for (const s of v.workout.ex.filter(e => e.sgName?.startsWith('Superset'))) expect(s.sgRest).toBeGreaterThanOrEqual(60)
  })
})

describe('circuits', () => {
  it('AMRAP: 1 block up to 20 min, more for longer, one cap a block, one row a station', () => {
    expect(blockCount(20, 8, 2)).toBe(1)
    expect(blockCount(45, 8, 2)).toBe(3)
    const v = build(STRENGTH_DAY, 'amrap', 'presets', 20)
    const caps = new Set(v.workout.ex.filter(s => s.sgCircuit).map(s => s.sgCircuit.cap))
    expect(caps.size).toBe(1)
    for (const s of v.workout.ex.filter(e => e.sgCircuit)) expect(s.sets).toBe(1)
  })

  it('EMOM: one station a minute, its rows follow the count', () => {
    const v = build(GLUTE_DAY, 'emom', 'presets', 30)
    for (const [, idx] of groupsOf(v.workout.ex)) {
      const s = v.workout.ex[idx[0]]
      if (s.sgCircuit?.mode !== 'emom') continue
      expect(s.sgCircuit.every).toBe(60)
      expect(s.sets).toBe(Math.ceil(s.sgCircuit.count / idx.length))
    }
  })

  it('Timed: 40 on, 20 off, every station by the clock, a break between blocks', () => {
    const v = build(CLASS_DAY, 'timed', 'none', 45)
    const timed = v.workout.ex.filter(s => s.sgCircuit)
    for (const s of timed) {
      expect(s.sgCircuit).toMatchObject({ mode: 'intervals', work: TIMED_WORK, rest: TIMED_REST })
      expect(s.mode).toBe('time')
      expect(s.reps).toBeUndefined()
    }
    const blocks = [...new Set(timed.map(s => s.sg))]
    expect(blocks.length).toBeGreaterThan(1)
    expect(timed.filter(s => s.sg === blocks[0]).every(s => s.sgCircuit.after > 0)).toBe(true)
  })

  it('a saved version tells its format', () => {
    expect(formatOf(build(STRENGTH_DAY, 'emom', 'presets').workout)).toBe('emom')
    expect(formatOf(STRENGTH_DAY)).toBe('sets')
    expect(formatOf(build(STRENGTH_DAY, 'timed', 'none').workout)).toBe('timed')
  })
})

describe('one attachment a block', () => {
  it('Vitruvian only: AMRAP blocks each on one set-up, the warm-up set-up first', () => {
    const v = build(GLUTE_DAY, 'amrap', 'vitruvian', 45)
    const ex = v.workout.ex
    const blocks = [...groupsOf(ex).values()].filter(idx => ex[idx[0]].sgCircuit).map(idx => new Set(idx.map(i => mv(ex[i].id)).filter(m => m.eq === 'vitruvian').map(m => m.rig?.rig)))
    for (const b of blocks) expect(b.size).toBeLessThanOrEqual(1)
    expect(new Set(blocks.flatMap(b => [...b])).size).toBeGreaterThan(1) // more than one set-up, one a block
    // The first block goes on with what the warm-up ended on.
    expect([...blocks[0]][0]).toBe(mv(ex[0].id).rig?.rig)
  })
})

describe('With', () => {
  it('Supersets + Vitruvian only: one person on the machine', () => {
    const v = build(GLUTE_DAY, 'superset', 'vitruvian')
    expect(v.continuity.group).toBe(false)
    expect(v.workout.name).toBe('Sam · Glutes A · Vitruvian only · Supersets · 45 min')
  })

  it('EMOM + No equipment: body weight, a pull-up bar only with the flag', () => {
    const v = build(UPPER_DAY, 'emom', 'none', 30)
    expect(v.workout.name).toBe('Upper Push Pull B · No equipment · EMOM · 30 min')
    const bar = build(UPPER_DAY, 'sets', 'none', 45, { kit: ['pullupBar'] })
    expect(bar.workout.ex.some(s => mv(s.id).needsBar)).toBe(true)
    expect(bar.workout.name).toBe('Upper Push Pull B · No equipment + Pull-up bar · 45 min')
  })

  it('My presets: the coach own saved version of the step, else the routine', () => {
    const own = build(STRENGTH_DAY, 'sets', 'presets')
    expect(own.swaps).toEqual([])
    const home = { ...build(STRENGTH_DAY, 'sets', undefined, 45, { equipment: ['weights'] }).workout, id: 'rt-strength-home', name: 'Strength A · Home · 45 min' }
    delete home.continuity
    const v = build(STRENGTH_DAY, 'superset', 'presets', 45, { saved: [STRENGTH_DAY, home] })
    for (const s of v.workout.ex) { const m = mv(s.id); if (m.pattern !== 'mobility' && m.eq !== 'unknown') expect(['dumbbell', 'kettlebell', 'barbell', 'bodyweight']).toContain(m.eq) }
  })
})

describe('pickFor with How and With', () => {
  const program = { id: 'p', steps: [{ key: 'A', workoutId: 'rt-strength-a' }] }
  const base = { program, history: [], exercises: EXDB, minutes: 30 }

  it('uses a saved version in the format asked for, and only that format', () => {
    const emom = { ...build(STRENGTH_DAY, 'emom', 'presets', 30, { step: 'A' }).workout, id: 'rt-strength-emom' }
    const routines = [STRENGTH_DAY, emom]
    expect(pickFor({ ...base, routines, how: 'emom' })).toMatchObject({ kind: 'saved', workout: { id: 'rt-strength-emom' } })
    const sets = pickFor({ ...base, routines, how: 'sets' })
    expect(sets.workout.id).not.toBe('rt-strength-emom')
    const timed = pickFor({ ...base, routines, how: 'timed', with: 'none' })
    expect(timed.kind).toBe('built')
    expect(timed.variant.continuity).toMatchObject({ how: 'timed', with: 'none', step: 'A', sourceId: 'rt-strength-a' })
  })

  it('a saved version in the format, another length: fitted to the time, still that format', () => {
    const emom = { ...build(STRENGTH_DAY, 'emom', 'presets', 45, { step: 'A' }).workout, id: 'rt-strength-emom' }
    const p = pickFor({ ...base, routines: [STRENGTH_DAY, emom], how: 'emom', minutes: 20 })
    expect(p.kind).toBe('scaled')
    expect(p.variant.continuity.how).toBe('emom')
    expect(p.workout.ex.some(s => s.sgCircuit?.mode === 'emom')).toBe(true)
    expect(Math.abs(minutesOf(p.workout.ex) - 20)).toBeLessThanOrEqual(toleranceOf(20))
  })
})
