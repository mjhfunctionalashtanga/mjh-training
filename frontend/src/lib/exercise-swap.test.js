import { describe, it, expect } from 'vitest'
import { EXDB } from './exercises-data.js'
import { FAMILY_OF, makeLibrary } from './movement-model.ts'
import { CLASSES_OF_CHOICE, CROSS, CURATED, bestSubstitute, choiceOfClass, nameOverlap, rankSubstitutes } from './exercise-swap.ts'

const lib = makeLibrary(EXDB)
const mv = id => lib.movement(id)
const allow = (...choices) => new Set(choices.flatMap(c => CLASSES_OF_CHOICE[c]))
const BW = new Set(['bodyweight'])
const best = (id, choices, more = {}) => bestSubstitute(mv(id), lib, { allowed: allow(...choices), fallback: BW, ...more })?.m

describe('the curated lists', () => {
  for (const [pattern, byEq] of Object.entries(CURATED)) {
    for (const [eq, ids] of Object.entries(byEq)) {
      it(`${pattern} · ${eq}: real exercises, in that equipment, moving that way`, () => {
        for (const id of ids) {
          const m = mv(id)
          expect(m, `${id} exists`).toBeTruthy()
          expect(m.eq, `${id} ${m.name}`).toBe(eq)
          const ok = m.pattern === pattern || FAMILY_OF[m.pattern] === FAMILY_OF[pattern] || (CROSS[pattern] ?? []).includes(m.pattern)
          expect(ok, `${id} ${m.name} is ${m.pattern}, listed under ${pattern}`).toBe(true)
        }
        expect(new Set(ids).size).toBe(ids.length)
      })
    }
  }
})

describe('swaps a coach would make', () => {
  const cases = [
    ['0151', ['bodyweight'], 'push-up'],
    ['0151', ['weights'], 'dumbbell bench press'],
    ['0861', ['weights'], 'dumbbell bent over row'],
    ['0861', ['bodyweight'], 'bodyweight row in doorway'], // no bar: a door frame row
    ['0189', ['weights'], 'dumbbell single arm bent over row'], // one arm stays one arm
    ['6544', ['weights'], 'dumbbell goblet squat'],
    ['6544', ['bodyweight'], 'air squat'],
    ['6552', ['weights'], 'dumbbell romanian deadlift'],
    ['0219', ['bodyweight'], 'pike push up'],
    ['4957', ['bodyweight'], 'sliding floor pulldown on towel'], // no bar: a floor pulldown
    ['0025', ['vitruvian'], 'cable bench press'],
    ['0314', ['vitruvian'], 'cable incline bench press'],
    ['0314', ['bodyweight'], 'decline push-up'], // an incline press is a feet-up push-up
    ['2290', ['bodyweight'], 'bulgarian split squat with chair'],
    ['1202', ['weights'], 'dead bug'], // anti-rotation stays core work, not a carry
    ['3893', ['rowing'], 'rowing (with rowing machine)'],
    ['0313', ['vitruvian'], 'cable hammer curl'],
  ]
  for (const [id, choices, want] of cases) {
    it(`${mv(id).name} with ${choices.join('+')}: ${want}`, () => expect(best(id, choices)?.name).toBe(want))
  }

  it('with a pull-up bar: pull-ups and inverted rows; without: nothing that needs one', () => {
    const BAR = new Set(['pullupBar'])
    expect(best('4957', ['bodyweight'], { kit: BAR })?.name).toBe('pull-up')
    expect(best('0861', ['bodyweight'], { kit: BAR })?.name).toBe('inverted row')
    expect(best('0868', ['bodyweight'], { kit: BAR })?.name).toBe('inverted row')
    expect(best('0868', ['bodyweight'])?.name).toBe('lying biceps curl with towel')
    for (const id of ['4957', '0861', '0189', '0868', '0244', '0180', '5553']) {
      for (const c of rankSubstitutes(mv(id), lib, { allowed: BW })) expect(c.m.needsBar, `${mv(id).name} → ${c.m.name}`).toBe(false)
    }
  })

  it('knows what needs a bar', () => {
    const bar = ['0652', '1326', '0499', '0688'].map(id => mv(id))
    for (const m of bar) expect(m.needsBar, m.name).toBe(true)
    for (const id of ['3506', '3497', '1773', '3558', '0662', '5822', '0151']) expect(mv(id).needsBar, mv(id).name).toBe(false)
    // Only body-weight moves: a cable "pull-up"-style exercise needs the machine, not a bar.
    for (const id of lib.vitIds) expect(mv(id)?.needsBar).toBe(false)
  })

  it('never the same exercise twice while anything else will do', () => {
    expect(best('0151', ['bodyweight'], { avoid: new Set(['0662']) })?.name).not.toBe('push-up')
  })

  it('a hip thrust on the machine becomes a hinge, not a kickback', () => {
    const m = best('1060', ['vitruvian'], { avoid: new Set(['2744', '1206']) })
    expect(['hinge', 'bridge']).toContain(m.pattern)
  })

  it('is the same every time; a seed varies it among the equally good', () => {
    const a = rankSubstitutes(mv('0861'), lib, { allowed: allow('weights'), fallback: BW }).map(c => c.m.id)
    const b = rankSubstitutes(mv('0861'), lib, { allowed: allow('weights'), fallback: BW }).map(c => c.m.id)
    expect(a).toEqual(b)
    const seeded = new Set(['s1', 's2', 's3', 's4', 's5', 's6'].map(seed => best('0861', ['weights'], { seed }).id))
    expect(seeded.size).toBeGreaterThan(1)
    for (const id of seeded) expect(mv(id).pattern).toBe('hpull')
  })

  it('nothing for an unknown exercise: the caller keeps it', () => {
    const lib2 = makeLibrary([...EXDB, { id: 'c-x', n: 'Sun salutation A', custom: true }])
    expect(rankSubstitutes(lib2.movement('c-x'), lib2, { allowed: allow('weights'), fallback: BW })).toEqual([])
  })

  it('counts the words two names share, not the equipment or posture', () => {
    expect(nameOverlap(mv('2290'), mv('3743'))).toBe(3) // bulgarian split squat
    expect(nameOverlap(mv('7591'), mv('10045'))).toBe(0) // face pull, snow angel face to floor
  })
})

describe('over the whole catalogue', () => {
  const JUNKY = /form check|\bpov\b|stability ball|bosu|under table|bed sheet/i
  for (const choice of ['vitruvian', 'weights', 'bodyweight']) {
    it(`every lift that needs a swap for ${choice} gets one in equipment it may use, never itself, never junk`, () => {
      const allowed = allow(choice)
      const bad = []
      let n = 0
      for (const ex of EXDB) {
        const m = mv(ex.id)
        if (allowed.has(m.eq) || m.eq === 'bodyweight' || ['mobility', 'neck', 'unknown'].includes(m.pattern)) continue
        if (m.eq !== 'vitruvian' && m.eq !== 'dumbbell' && m.eq !== 'barbell' && m.eq !== 'kettlebell' && m.eq !== 'cable') continue
        n++
        const s = bestSubstitute(m, lib, { allowed, fallback: BW })?.m
        if (!s) continue
        if (s.id === m.id || !(allowed.has(s.eq) || s.eq === 'bodyweight') || JUNKY.test(s.name)) bad.push(`${m.name} → ${s.name}`)
      }
      expect(n).toBeGreaterThan(300)
      expect(bad).toEqual([])
    })
  }

  it('choices cover the classes a member can pick', () => {
    expect(choiceOfClass('kettlebell')).toBe('weights')
    expect(choiceOfClass('rower')).toBe('rowing')
    expect(choiceOfClass('cable')).toBe(null)
  })
})
