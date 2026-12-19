import { describe, it, expect } from 'vitest'
import {
  newRotation, onMachine, upNext, setStarted, setFinished, setCancelled, skip, adjust, markStation, finished, board,
  removePerson, addPerson, startingKg, lastTopW, slotMatches, routinesWith, stationWorkout, cleanChoice, personDone, stationNow, whoIsWhere,
} from './machine-rotation.ts'

const choice = (kg = 5, over = {}) => ({ exId: '0861', mode: 'oldSchool', reps: 8, kgPerCable: kg, echoLevel: 'hard', eccentricPct: 75, ...over })
const person = (id, name, kg = 5, kind = 'member') => ({ id, name, kind, unit: 'kg', choice: choice(kg) })
const two = (over = {}) => newRotation({ pattern: 'partner', people: [person('a', 'Andrea', 12), person('m', 'Me', 20, 'me')], setsEach: 2, ...over })

describe('who may be in a session', () => {
  it('single is one person; partner is 2 to 6, group 1 to 6; no one twice', () => {
    expect(newRotation({ pattern: 'group', people: [person('a', 'A')], stations: [{ id: 'plank', reps: 0, sec: 30 }] }).people).toHaveLength(1)
    expect(() => newRotation({ pattern: 'group', people: [], stations: [{ id: 'plank', reps: 0, sec: 30 }] })).toThrow(/1 to 6/)
    expect(() => newRotation({ pattern: 'single', people: [] })).toThrow(RangeError)
    expect(newRotation({ pattern: 'single', people: [person('a', 'A')] }).people).toHaveLength(1)
    expect(() => newRotation({ pattern: 'partner', people: [person('a', 'A')] })).toThrow(/2 to 6/)
    const seven = Array.from({ length: 7 }, (_, i) => person('p' + i, 'P' + i))
    expect(() => newRotation({ pattern: 'partner', people: seven })).toThrow(/2 to 6/)
    expect(newRotation({ pattern: 'partner', people: seven.slice(0, 6) }).people).toHaveLength(6)
    expect(() => newRotation({ pattern: 'partner', people: [person('a', 'A'), person('a', 'B')] })).toThrow(/twice/)
    expect(() => newRotation({ pattern: 'partner', people: [person('a', 'A'), person('b', ' ')] })).toThrow(/name/)
    expect(() => newRotation({ pattern: 'group', people: [person('a', 'A'), person('b', 'B')], stations: [] })).toThrow(/station/)
    expect(() => newRotation({ pattern: 'circus', people: [person('a', 'A')] })).toThrow(/pattern/)
  })

  it('each person keeps their own settings, cleaned', () => {
    const r = two()
    expect(r.people.map(p => p.choice.kgPerCable)).toEqual([12, 20])
    expect(cleanChoice(choice(12.3, { reps: 99 }))).toMatchObject({ kgPerCable: 12.5, reps: 30 })
    expect(cleanChoice(choice(0))).toMatchObject({ kgPerCable: 0.5 })
  })
})

describe('partner: A, B, A, B', () => {
  it('rotates, counts each person\'s sets and last reps, and ends after setsEach each', () => {
    let r = two()
    expect(onMachine(r).name).toBe('Andrea')
    expect(upNext(r).name).toBe('Me')
    r = setFinished(setStarted(r), { reps: 8, kgPerCable: 12 })
    expect(onMachine(r).name).toBe('Me')
    expect(upNext(r).name).toBe('Andrea')
    r = setFinished(setStarted(r), { reps: 7, kgPerCable: 20 })
    r = setFinished(setStarted(r), { reps: 8, kgPerCable: 12 })
    expect(onMachine(r).name).toBe('Me')
    expect(upNext(r)).toBeNull()
    expect(finished(r)).toBe(false)
    r = setFinished(setStarted(r), { reps: 6, kgPerCable: 20 })
    expect(finished(r)).toBe(true)
    expect(onMachine(r)).toBeNull()
    expect(board(r).map(b => [b.name, b.sets, b.lastReps, b.status])).toEqual([['Andrea', 2, 8, 'done'], ['Me', 2, 6, 'done']])
  })

  it('a set with no working rep does not count, and the same person stays on', () => {
    let r = setFinished(setStarted(two()), { reps: 0, kgPerCable: 12 })
    expect(onMachine(r).name).toBe('Andrea')
    expect(r.people[0].sets).toBe(0)
    expect(r.running).toBe(false)
    r = setCancelled(setStarted(r))
    expect(onMachine(r).name).toBe('Andrea')
  })

  it('the coach adjusts anyone before Start, but not the person on while their set runs', () => {
    let r = adjust(two(), 'm', { kgPerCable: 22.5, reps: 10 })
    expect(r.people[1].choice).toMatchObject({ kgPerCable: 22.5, reps: 10 })
    r = setStarted(r)
    expect(adjust(r, 'a', { kgPerCable: 30 })).toBe(r)
    expect(adjust(r, 'm', { kgPerCable: 25 }).people[1].choice.kgPerCable).toBe(25)
    expect(adjust(r, 'nobody', { kgPerCable: 25 })).toBe(r)
  })

  it('skip passes the turn; not while a set runs', () => {
    const r = two()
    expect(onMachine(skip(r)).name).toBe('Me')
    expect(skip(setStarted(r))).toEqual(setStarted(r))
  })

  it('the board says who is on and who is next', () => {
    const three = newRotation({ pattern: 'partner', people: [person('a', 'A'), person('b', 'B'), person('c', 'C')] })
    expect(board(three).map(b => b.status)).toEqual(['on', 'next', 'rest'])
  })

  it('removing the person on passes the turn; removing another keeps it', () => {
    const three = newRotation({ pattern: 'partner', people: [person('a', 'A'), person('b', 'B'), person('c', 'C')] })
    expect(onMachine(removePerson(three, 'a')).name).toBe('B')
    const r = skip(three) // B on
    expect(onMachine(removePerson(r, 'a')).name).toBe('B')
    expect(onMachine(removePerson(r, 'c')).name).toBe('B')
  })
})

describe('someone added mid-session', () => {
  const stations = [{ id: 'pushup', reps: 10, sec: 0 }]
  it('goes last in the turn order with nothing done; a single session becomes partner', () => {
    let r = newRotation({ pattern: 'single', people: [person('s', 'Sam')], setsEach: 2 })
    r = setFinished(setStarted(r), { reps: 8, kgPerCable: 5 })
    r = addPerson(r, person('g', 'Guest'))
    expect(r.pattern).toBe('partner')
    expect(r.people.map(p => p.name)).toEqual(['Sam', 'Guest'])
    expect(r.people[1]).toMatchObject({ sets: 0, rounds: 0, lastReps: null })
    expect(onMachine(r).name).toBe('Sam')
    r = setFinished(setStarted(r), { reps: 8, kgPerCable: 5 })
    expect(onMachine(r).name).toBe('Guest')
  })
  it('a running set stays on; a waiting machine gets the new person', () => {
    const run = setStarted(two())
    const after = addPerson(run, person('g', 'Guest'))
    expect(after.running).toBe(true)
    expect(onMachine(after).name).toBe('Andrea')
    let g = newRotation({ pattern: 'group', people: [person('s', 'Sam')], setsEach: 2, stations })
    g = setFinished(setStarted(g), { reps: 8, kgPerCable: 5 })
    expect(onMachine(g)).toBeNull()
    g = addPerson(g, person('g', 'Guest'))
    expect(g.pattern).toBe('group')
    expect(onMachine(g).name).toBe('Guest')
  })
  it('refused when full, for someone already in, or with no name; a sides record is kept', () => {
    const six = newRotation({ pattern: 'partner', people: Array.from({ length: 6 }, (_, i) => person('p' + i, 'P' + i)) })
    expect(addPerson(six, person('x', 'X'))).toBe(six)
    const r = { ...two(), sideNext: { a: 'R' } }
    expect(addPerson(r, person('a', 'Again'))).toBe(r)
    expect(addPerson(r, person('b', ' '))).toBe(r)
    expect(addPerson(r, person('b', 'Bo')).sideNext).toEqual({ a: 'R' })
  })
  it('one person in a group circuit: machine set, their stations, then the machine again', () => {
    let g = newRotation({ pattern: 'group', people: [person('s', 'Sam')], setsEach: 2, stations })
    g = setFinished(setStarted(g), { reps: 8, kgPerCable: 5 })
    expect(onMachine(g)).toBeNull()
    g = markStation(g, 's', 0)
    expect(onMachine(g).name).toBe('Sam')
    expect(g.people[0].rounds).toBe(1)
  })
})

describe('group circuit: the Vitruvian is one station', () => {
  const stations = [{ id: 'pushup', reps: 10, sec: 0 }, { id: 'plank', reps: 0, sec: 30 }]
  const group = () => newRotation({ pattern: 'group', people: [person('a', 'A'), person('b', 'B'), person('c', 'C')], setsEach: 2, stations })

  it('one machine set per round each; the others work their stations meanwhile', () => {
    let r = group()
    r = setFinished(setStarted(r), { reps: 8, kgPerCable: 5 }) // A done with the machine for round 1
    expect(onMachine(r).name).toBe('B')
    expect(board(r).find(b => b.id === 'a').status).toBe('stations')
    r = setFinished(setStarted(r), { reps: 8, kgPerCable: 5 })
    r = setFinished(setStarted(r), { reps: 8, kgPerCable: 5 })
    // everyone has had round 1's machine set: the machine waits until someone finishes their stations
    expect(onMachine(r)).toBeNull()
    expect(upNext(r)).toBeNull()
    r = markStation(r, 'b', 0)
    expect(onMachine(r)).toBeNull()
    r = markStation(r, 'b', 1)
    expect(r.people[1].rounds).toBe(1)
    expect(r.people[1].stationsDone).toEqual([])
    expect(onMachine(r).name).toBe('B')
  })

  it('a station ticked twice is unticked; stations before the machine set wait for it', () => {
    let r = group()
    r = markStation(r, 'b', 0)
    r = markStation(r, 'b', 0)
    expect(r.people[1].stationsDone).toEqual([])
    r = markStation(markStation(r, 'c', 0), 'c', 1)
    // C did the stations first: the round is not theirs until the machine set is in
    expect(r.people[2].rounds).toBe(0)
    expect(r.people[2].stationsDone).toEqual([0, 1])
    r = setFinished(setStarted(r), { reps: 8, kgPerCable: 5 }) // A
    r = setFinished(setStarted(r), { reps: 8, kgPerCable: 5 }) // B
    r = setFinished(setStarted(r), { reps: 8, kgPerCable: 5 }) // C: machine set in, stations already ticked
    expect(r.people[2].sets).toBe(1)
    // the machine set closes the round
    expect(r.people[2].rounds).toBe(1)
    expect(r.people[2].stationsDone).toEqual([])
    expect(onMachine(r).name).toBe('C')
    expect(markStation(r, 'a', 9)).toBe(r)
  })

  it('ends after setsEach rounds each', () => {
    let r = newRotation({ pattern: 'group', people: [person('a', 'A'), person('b', 'B')], setsEach: 1, stations: [{ id: 'pushup', reps: 10, sec: 0 }] })
    r = setFinished(setStarted(r), { reps: 8, kgPerCable: 5 })
    r = setFinished(setStarted(r), { reps: 8, kgPerCable: 5 })
    r = markStation(markStation(r, 'a', 0), 'b', 0)
    expect(personDone(r, r.people[0])).toBe(true)
    expect(finished(r)).toBe(true)
  })
})

describe('starting weights', () => {
  it('the slot first, then the last top weight halved (lb converted), then 5 kg; never over the cap', () => {
    expect(startingKg({ slotKg: 12, lastTopW: 40, unit: 'kg', cap: 15 })).toBe(12)
    expect(startingKg({ slotKg: 12, unit: 'kg', cap: 5 })).toBe(5)
    expect(startingKg({ lastTopW: 25, unit: 'kg', cap: 15 })).toBe(12.5)
    expect(startingKg({ lastTopW: 44, unit: 'lb', cap: 15 })).toBe(9.5)
    expect(startingKg({ lastTopW: 100, unit: 'kg', cap: 15 })).toBe(15)
    expect(startingKg({ unit: 'kg', cap: 15 })).toBe(5)
    expect(startingKg({ unit: 'kg', cap: 3 })).toBe(3)
  })

  it('with no per-person cap (2026-12-11) a heavy history row becomes kg PER CABLE, halved, and never passes 100', () => {
    // A 160 kg row logged (both cables, or a gym stack) starts at 80 per cable, not 160.
    expect(startingKg({ lastTopW: 160, unit: 'kg', cap: 100 })).toBe(80)
    // 300 lb is 136 kg in all, 68 per cable.
    expect(startingKg({ lastTopW: 300, unit: 'lb', cap: 100 })).toBe(68)
    // Even an absurd row stops at the protocol's 100 kg per cable.
    expect(startingKg({ lastTopW: 900, unit: 'kg', cap: 100 })).toBe(100)
    expect(startingKg({ slotKg: 250, unit: 'kg', cap: 100 })).toBe(100)
  })

  it('reads the newest top weight of an exercise from the picker\'s workout lines', () => {
    const lines = [{ exercises: [{ id: 'x', topW: 9 }] }, { exercises: [{ id: '0861', topW: 24 }] }, { exercises: [{ id: '0861', topW: 30 }] }]
    expect(lastTopW(lines, '0861')).toBe(24)
    expect(lastTopW(lines, 'nope')).toBeNull()
    expect(lastTopW(undefined, '0861')).toBeNull()
  })
})

describe('saving settings onto ONE routine slot', () => {
  // Two clients' routines on one account, sharing the cable RDL.
  const routines = [
    { id: 'r_andrea', name: 'Andrea A', ex: [{ id: 'squat' }, { id: 'rdl' }] },
    { id: 'r_james', name: 'James B', ex: [{ id: 'rdl' }] },
  ]
  it('only the slot the set was started from matches', () => {
    expect(slotMatches(routines, 'r_andrea', 1, 'rdl')).toBe(true)
    expect(slotMatches(routines, 'r_andrea', 0, 'rdl')).toBe(false)
    expect(slotMatches(routines, 'r_james', 1, 'rdl')).toBe(false)
    expect(slotMatches(routines, null, 0, 'rdl')).toBe(false)
    expect(slotMatches(routines, 'r_andrea', null, 'rdl')).toBe(false)
  })
  it('without a slot, it offers the routines that hold the exercise, one at a time', () => {
    expect(routinesWith(routines, 'rdl')).toEqual([{ routineId: 'r_andrea', name: 'Andrea A', slot: 1 }, { routineId: 'r_james', name: 'James B', slot: 0 }])
    expect(routinesWith(routines, 'bench')).toEqual([])
  })
})

describe('an off-machine station, logged', () => {
  it('one set of the station\'s reps or seconds, the id it was given', () => {
    const at = new Date(2026, 11, 9, 18, 0).getTime()
    expect(stationWorkout({ id: 'vt_1', station: { id: 'pushup', reps: 10, sec: 0 }, w: 0, name: 'Circuit', routineId: 'r1', at }))
      .toEqual({ id: 'vt_1', d: '2026-12-09', start: at, end: at, name: 'Circuit', routineIds: ['r1'], entries: [{ id: 'pushup', sets: [{ w: 0, r: 10, done: true }] }] })
    expect(stationWorkout({ id: 'vt_2', station: { id: 'plank', reps: 0, sec: 30 }, name: 'C', at }).entries[0].sets[0]).toEqual({ w: 0, sec: 30, done: true })
    expect(stationWorkout({ id: 'vt_3', station: { id: 'x', reps: 0, sec: 0 }, name: 'C', at })).toBeNull()
    expect(stationWorkout({ id: '', station: { id: 'x', reps: 5, sec: 0 }, name: 'C', at })).toBeNull()
  })
})

describe("who's where in a group circuit (owner, 2026-12-11)", () => {
  const stations = [{ id: 'pushup', reps: 10, sec: 0 }, { id: 'plank', reps: 0, sec: 30 }]
  const group = () => newRotation({ pattern: 'group', people: [person('a', 'A'), person('b', 'B'), person('c', 'C')], setsEach: 2, stations })

  it('the one on the machine, the others at their first station not ticked this round', () => {
    let r = group()
    expect(whoIsWhere(r).map(w => [w.name, w.at, w.station])).toEqual([['A', 'machine', null], ['B', 'station', 0], ['C', 'station', 0]])
    r = markStation(r, 'b', 0)
    expect(whoIsWhere(r)[1]).toMatchObject({ at: 'station', station: 1 })
    expect(board(r).find(b => b.id === 'b').station).toBe(1)
    r = markStation(r, 'b', 1)
    // B's stations are done this round: waiting for the machine
    expect(whoIsWhere(r)[1]).toMatchObject({ at: 'waiting', station: null })
    r = setFinished(setStarted(r), { reps: 8, kgPerCable: 5 })
    expect(stationNow(r, r.people[0])).toBe(0) // A off the machine, to station 1
  })

  it('nothing outside a group circuit', () => {
    expect(whoIsWhere(two())).toEqual([])
    expect(whoIsWhere(null)).toEqual([])
    expect(board(two()).every(b => b.station === null)).toBe(true)
  })
})
