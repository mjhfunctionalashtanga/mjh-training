import { describe, it, expect } from 'vitest'
import { classOf, classesOf, nextClass, findClasses } from './trainer-classes.ts'

const machine = e => !!e?.vitruvian
const IV = after => ({ mode: 'intervals', work: 45, rest: 15, rounds: 3, ...(after ? { after } : {}) })
const grp = (sg, name, cfg, machineId, ids) => [
  { id: machineId, reps: 8, sg, sgName: name, sgCircuit: cfg, vitruvian: { v: 1, mode: 'oldSchool', reps: 8, kgPerCable: 10 } },
  ...ids.map((id, k) => ({ id, ...(k === 1 ? { mode: 'time', sec: 45 } : { reps: 12 }), sg, sgName: name, sgCircuit: cfg })),
]

describe('trainer classes', () => {
  it('a routine of three circuits is a class of three parts, each with its machine slot and its own stations', () => {
    const rt = { id: 'r1', name: 'Class 001 · Lower · Studio', ex: [...grp('a', 'Warm up', IV(285), '0861', ['1', '2', '3']), ...grp('b', 'Strength', IV(285), '0861', ['4', '5', '6']), ...grp('c', 'Conditioning', IV(15), '9999', ['7', '8', '9'])] }
    const c = classOf(rt, machine)
    expect(c.parts.map(p => [p.name, p.slot, p.exId, p.rounds])).toEqual([['Warm up', 0, '0861', 3], ['Strength', 4, '0861', 3], ['Conditioning', 8, '9999', 3]])
    expect(c.parts[1].stations).toEqual([{ id: '4', reps: 12, sec: 0 }, { id: '5', reps: 0, sec: 45 }, { id: '6', reps: 12, sec: 0 }])
  })
  it('the old one-circuit class still is one', () => {
    const rt = { id: 'k1', name: 'Class 1', ex: grp('g1', '', { mode: 'circuit', rounds: 4, gap: 0 }, '0861', ['0001']) }
    expect(classOf(rt, machine).parts).toHaveLength(1)
  })
  it('is not a class: a plain exercise first, a circuit without its machine or with two, a group in two pieces, a plain superset', () => {
    const ok = grp('a', '', IV(), '0861', ['1', '2'])
    expect(classOf({ id: 'x', ex: [{ id: '0002', reps: 10 }, ...ok] }, machine)).toBe(null)
    expect(classOf({ id: 'x', ex: [...ok, ...grp('b', '', IV(), '0861', ['3']).slice(1)] }, machine)).toBe(null)
    const two = grp('b', '', IV(), '0861', ['3']); two[1].vitruvian = { v: 1, mode: 'pump', reps: 10, kgPerCable: 5 }
    expect(classOf({ id: 'x', ex: [...ok, ...two] }, machine)).toBe(null)
    expect(classOf({ id: 'x', ex: [ok[0], ...grp('b', '', IV(), '0861', ['3']), ok[1], ok[2]] }, machine)).toBe(null)
    expect(classOf({ id: 'x', ex: [{ id: '1', sg: 's', vitruvian: {} }, { id: '2', sg: 's' }] }, machine)).toBe(null)
    expect(classOf({ id: 'x', ex: [{ id: '1', sg: 's', sgCircuit: { mode: 'emom', every: 60, count: 4 }, vitruvian: {} }, { id: '2', sg: 's', sgCircuit: { mode: 'emom', every: 60, count: 4 } }] }, machine)).toBe(null)
  })
  it('the next class follows the last one run, and comes round to the first', () => {
    const cs = classesOf([1, 2, 3].map(n => ({ id: `k${n}`, name: `Class 00${n}`, ex: grp('g', '', IV(), '0861', ['1']) })), machine)
    expect(nextClass(cs, null).id).toBe('k1')
    expect(nextClass(cs, 'k1').id).toBe('k2')
    expect(nextClass(cs, 'k3').id).toBe('k1')
    expect(nextClass(cs, 'gone').id).toBe('k1')
    expect(nextClass([], 'k1')).toBe(null)
  })
  it('search: every word, in the name or a circuit\'s name; a number is the class number', () => {
    const mk = (n, focus, level) => ({ id: `k${n}`, name: `Class ${String(n).padStart(3, '0')} · ${focus} · Studio`, ex: grp('g', `Strength · ${level}`, IV(), '0861', ['1']) })
    const cs = classesOf([mk(7, 'Lower', 'Build'), mk(17, 'Upper', 'Push'), mk(70, 'Lower', 'Foundation')], machine)
    expect(findClasses(cs, '7').map(c => c.id)).toEqual(['k7'])
    expect(findClasses(cs, '007').map(c => c.id)).toEqual(['k7'])
    expect(findClasses(cs, 'lower').map(c => c.id)).toEqual(['k7', 'k70'])
    expect(findClasses(cs, 'Lower foundation').map(c => c.id)).toEqual(['k70'])
    expect(findClasses(cs, '  ')).toHaveLength(3)
  })
})
