import { describe, it, expect } from 'vitest'
import { classOf, classesOf, routinePlanOf, nextClass, findClasses, shelvesOf, shelfOf, supersetCount } from './trainer-classes.ts'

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
    // two machine slots and a station off the machine: neither a circuit nor a machine superset
    const two = grp('b', '', IV(), '0861', ['3', '4']); two[1].vitruvian = { v: 1, mode: 'pump', reps: 10, kgPerCable: 5 }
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

  // The "Vitruvian only" shelf (owner, 2026-12-11): supersets of machine slots only.
  const SS = after => ({ mode: 'intervals', work: 50, rest: 15, rounds: 3, ...(after ? { after } : {}) })
  const pair = (sg, name, cfg, a, b) => [a, b].map(id => ({ id, reps: 10, sg, sgName: name, sgCircuit: cfg, vitruvian: { v: 1, mode: 'oldSchool', reps: 10, kgPerCable: 7.5 } }))
  it('a group of machine slots only is a superset: its parts are its sets in order, A1 A2 each round, one set each, no stations', () => {
    const rt = { id: 'v1', name: 'Vitruvian · Lower · 20 min · 1', ex: [...pair('a', 'Squat and hinge', SS(45), '6544', '6552'), ...pair('b', 'Glutes', SS(20), '0228', '2756')] }
    const c = classOf(rt, machine)
    expect(c.parts).toHaveLength(12)
    expect(c.parts.slice(0, 6).map(p => [p.superset.tag, p.superset.round, p.exId, p.slot])).toEqual([
      ['A1', 1, '6544', 0], ['A2', 1, '6552', 1], ['A1', 2, '6544', 0], ['A2', 2, '6552', 1], ['A1', 3, '6544', 0], ['A2', 3, '6552', 1],
    ])
    expect(c.parts[6]).toEqual({ sg: 'b', name: 'Glutes', slot: 2, exId: '0228', rounds: 1, stations: [], superset: { tag: 'B1', round: 1, rounds: 3 } })
    expect(supersetCount(c)).toBe(2)
    // a class of circuits has none, and its parts no superset field
    const k = classOf({ id: 'k', name: 'Class 1', ex: grp('g', '', IV(), '0861', ['1']) }, machine)
    expect(supersetCount(k)).toBe(0)
    expect(k.parts[0].superset).toBeUndefined()
  })
  it('a one-sided move is the same exercise in two slots in a row: one tag, side 1 then side 2, each round', () => {
    const one = (sg, ids) => ids.map(id => ({ id, reps: 12, sg, sgName: 'Glutes', sgCircuit: SS(), vitruvian: { v: 1, mode: 'oldSchool', reps: 12, kgPerCable: 3 } }))
    const c = classOf({ id: 'v', name: 'Vitruvian · Glutes + Core · 20 min · 1', ex: one('a', ['4421', '4421', '0873']) }, machine)
    expect(c.parts.slice(0, 4).map(p => [p.superset.tag, p.superset.side ?? null, p.superset.round, p.slot])).toEqual([
      ['A1', 1, 1, 0], ['A1', 2, 1, 1], ['A2', null, 1, 2], ['A1', 1, 2, 0],
    ])
    const two = classOf({ id: 'v', name: 'Vitruvian · x', ex: one('a', ['1202', '1202', '8193', '8193']) }, machine)
    expect(two.parts.slice(0, 4).map(p => `${p.superset.tag}/${p.superset.side}`)).toEqual(['A1/1', 'A1/2', 'A2/1', 'A2/2'])
  })
  it('a lone machine slot is still not a class (a superset needs two); machine-only groups count only on the shelf', () => {
    expect(classOf({ id: 'x', name: 'Vitruvian · x', ex: [pair('a', '', SS(), '6544', '6552')[0]] }, machine)).toBe(null)
    expect(classOf({ id: 'm', name: 'Michael · Vitruvian · Day 1', ex: pair('a', '', SS(), '6544', '6552') }, machine)).toBe(null)
  })
  it('shelves: names starting "Vitruvian · " are on the Vitruvian only shelf, after the classes; empty shelves left out', () => {
    const v = n => ({ id: `v${n}`, name: `Vitruvian · Upper Pull · 30 min · ${n}`, ex: pair('a', '', SS(), '0861', '3859') })
    const k = n => ({ id: `k${n}`, name: `Class 00${n} · Lower · Studio`, ex: grp('g', '', IV(), '0861', ['1']) })
    const cs = classesOf([v(1), k(1), v(2), k(2)], machine)
    expect(shelvesOf(cs).map(s => [s.key, s.items.map(c => c.id)])).toEqual([['classes', ['k1', 'k2']], ['vitruvian', ['v1', 'v2']]])
    expect(shelvesOf(classesOf([v(1)], machine)).map(s => s.key)).toEqual(['vitruvian'])
    expect(shelvesOf([])).toEqual([])
    expect(shelfOf({ id: 'x', name: 'Vitruvian trainer test', parts: [] })).toBe('classes')
  })

  it('a routine handed over to train together runs whole: circuits with their stations, plain machine slots taking turns', () => {
    const cfg = { mode: 'circuit', rounds: 3, gap: 15 }
    const rt = { id: 'p1', name: 'Sam · 45 min', ex: [
      { id: 'bw', sets: 1, reps: 10 },
      ...grp('a', 'Warm up', cfg, '0861', ['1', '2', '3']),
      { id: '0861', sets: 4, reps: 8, vitruvian: { v: 1, mode: 'oldSchool', reps: 8, kgPerCable: 10 } },
      ...grp('b', 'Strength', cfg, '0862', ['4', '5']),
      { id: 'x', sg: 'c', sgName: 'Core', sgCircuit: cfg },
      { id: 'y', sg: 'c', sgName: 'Core', sgCircuit: cfg },
    ] }
    expect(classOf(rt, machine)).toBeNull()
    const plan = routinePlanOf(rt, machine)
    // In the routine's order, nothing left out: the plain warm-up and the circuit with no machine
    // slot are stations-only parts (no machine slot, nothing to load).
    expect(plan.handed).toBe(true)
    expect(plan.parts.map(p => [p.name, p.slot, p.exId, p.rounds, p.stations.length, !!p.plain, !!p.stationsOnly])).toEqual([
      ['', -1, '', 1, 1, false, true], ['Warm up', 1, '0861', 3, 3, false, false], ['', 5, '0861', 4, 0, true, false],
      ['Strength', 6, '0862', 3, 2, false, false], ['Core', -1, '', 3, 2, false, true],
    ])
    expect(plan.parts[0].stations).toEqual([{ id: 'bw', reps: 10, sec: 0, sets: 1 }])
    expect(plan.parts[3].stations[1]).toEqual({ id: '5', reps: 0, sec: 45 })
    // Counted by kind: the circuits among the circuits (the one with no machine too), the plain
    // machine exercise among those; the plain group before anything on the machine is the warm-up.
    expect(plan.parts.map(p => [p.pos.kind, p.pos.n, p.pos.of])).toEqual([
      ['warmup', 0, 0], ['circuit', 1, 3], ['exercise', 1, 1], ['circuit', 2, 3], ['circuit', 3, 3],
    ])
    // Two machine slots in one circuit: a part each, the stations with the first.
    const two = { id: 'p2', name: 'Two', ex: [...grp('a', 'A', cfg, '0861', ['1']), { id: '0862', sg: 'a', sgCircuit: cfg, vitruvian: { v: 1 } }] }
    expect(routinePlanOf(two, machine).parts.map(p => [p.exId, p.stations.length])).toEqual([['0861', 1], ['0862', 0]])
    expect(routinePlanOf({ id: 'n', ex: [{ id: 'bw', sets: 3 }] }, machine)).toBeNull()
    // Nothing on the machine at all: not a plan.
    expect(routinePlanOf({ id: 'n2', ex: [{ id: 'bw', reps: 10 }, { id: 'x', sg: 'c', sgName: 'Core', sgCircuit: cfg }, { id: 'y', sg: 'c', sgName: 'Core', sgCircuit: cfg }] }, machine)).toBeNull()
    // A cable exercise with no settings beside the circuit's machine slot stays a station.
    const cable = e => machine(e) || e.id === '1'
    expect(routinePlanOf(rt, cable, machine).parts[1].stations.map(s => s.id)).toEqual(['1', '2', '3'])
  })

  it('a client routine shaped as the real ones: plain warm-up slots, a circuit with no machine, circuits with it, a plain finish', () => {
    const cfg = { mode: 'circuit', rounds: 3, gap: 15 }
    const v = { v: 1, mode: 'oldSchool', reps: 12, kgPerCable: 10 }
    const rt = { id: 'c1', name: 'Client · Day 1', ex: [
      { id: 'w1', sets: 1, sec: 180, mode: 'time' }, { id: 'w2', sets: 1, reps: 10 }, { id: 'w3', sets: 2, sec: 15, mode: 'time' },
      { id: 'a1', sets: 3, reps: 10, sg: 'a', sgName: 'A · Glutes', sgCircuit: cfg }, { id: 'a2', sets: 3, reps: 12, sg: 'a', sgName: 'A · Glutes', sgCircuit: cfg },
      { id: '0861', sets: 3, reps: 12, vitruvian: v, sg: 'b', sgName: 'B · Back', sgCircuit: cfg }, { id: 'b2', sets: 3, reps: 6, sg: 'b', sgName: 'B · Back', sgCircuit: cfg },
      { id: 'p1', sets: 2, reps: 5, sg: 's', sgName: 'Strength pair' }, { id: 'p2', sets: 2, reps: 1, sg: 's', sgName: 'Strength pair' },
      { id: '0862', sets: 3, reps: 8, vitruvian: v },
      { id: 'cd', sets: 1, sec: 180, mode: 'time' },
    ] }
    const plan = routinePlanOf(rt, machine)
    expect(plan.parts.map(p => [p.pos.kind, p.name, p.stationsOnly ? p.stations.map(s => s.id).join('+') : p.exId, p.rounds])).toEqual([
      ['warmup', '', 'w1+w2+w3', 1],
      ['circuit', 'A · Glutes', 'a1+a2', 3],
      ['circuit', 'B · Back', '0861', 3],
      // A plain superset with nothing on the machine keeps its name.
      ['stations', 'Strength pair', 'p1+p2', 1],
      ['exercise', '', '0862', 3],
      ['stations', '', 'cd', 1],
    ])
    expect(plan.parts[0].stations[2]).toEqual({ id: 'w3', reps: 0, sec: 15, sets: 2 })
    expect(plan.parts.filter(p => p.stationsOnly).every(p => p.slot === -1 && p.exId === '')).toBe(true)
  })
})
