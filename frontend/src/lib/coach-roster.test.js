import { describe, it, expect } from 'vitest'
import {
  cleanRoster, newPerson, withPerson, withoutPerson, setDay, suggestedPeople, routinesOf, shortTitle, variantFor,
  entriesOn, weekRows, weekStartIso, canCoach, readMode, writeMode, shownMode, MODE_KEY, memberNames, memberNamed,
} from './coach-roster.js'
import { handToTrainer, takeHandoff } from './trainer-handoff.js'
import { catalogue, filterItems, chipRows, groupItems, ownOnly, narrowed, NO_PICK } from './routine-finder.js'
import { mergeStates, stampChange } from './sync-merge.js'

const routines = [
  { id: 'ja-s', name: 'Sam · Glutes A · With Michael · Studio', ex: [{ id: 'x', vitruvian: { v: 1, mode: 'tut', reps: 10, kgPerCable: 2.5 } }] },
  { id: 'ja-h', name: 'Sam · Glutes A · With Michael · Home', ex: [{ id: 'x' }] },
  { id: 'jb-s', name: 'Sam · Glutes B · Single leg · Studio', ex: [{ id: 'x' }] },
  { id: 'ri', name: 'Rina · Upper · Gym', ex: [{ id: 'y' }] },
  { id: 'ri2', name: 'Rina · Lower · Gym', ex: [{ id: 'y' }] },
  { id: 'me1', name: 'Michael · Day 1 · Squat', ex: [{ id: 'y' }] },
  { id: 'sg', name: 'Small group · A · Lower', ex: [{ id: 'y' }] },
]

describe('the roster', () => {
  it('cleans what it cannot use and keeps what it can', () => {
    expect(cleanRoster(null)).toEqual([])
    expect(cleanRoster([{ id: 'a', name: ' Sam ', days: { 4: 'ja-s', 9: 'x', 1: '' }, place: 'moon', kind: 'x', extra: 1 }, { id: 'a', name: 'dup' }, { name: 'no id' }]))
      .toEqual([{ id: 'a', name: 'Sam', kind: 'member', place: null, days: { 4: 'ja-s' } }])
  })
  it('adds, programs a day, clears it and removes', () => {
    let r = withPerson([], { ...newPerson('Sam', 'member', 'p1') })
    r = setDay(r, 'p1', 4, 'ja-s')
    r = setDay(r, 'p1', 1, 'jb-s')
    expect(r[0].days).toEqual({ 1: 'jb-s', 4: 'ja-s' })
    r = setDay(r, 'p1', 1, null)
    expect(r[0].days).toEqual({ 4: 'ja-s' })
    r = withPerson(r, { ...r[0], name: 'Samuel' })
    expect(r).toHaveLength(1)
    expect(withoutPerson(r, 'p1')).toEqual([])
  })
  it('suggests people from routine names (two routines or more), never you or someone already on it', () => {
    expect(suggestedPeople(routines, [], { ownName: 'Michael' })).toEqual([{ name: 'Rina', count: 2 }, { name: 'Sam', count: 3 }])
    expect(suggestedPeople(routines, [newPerson('sam', 'member', 'p')], { ownName: 'Michael' }).map(x => x.name)).toEqual(['Rina'])
  })
  it('a person\'s routines, the short title, and the version for another place', () => {
    expect(routinesOf(routines, 'Sam').map(r => r.id)).toEqual(['ja-s', 'ja-h', 'jb-s'])
    expect(shortTitle('Sam · Glutes A · With Michael · Studio', 'Sam')).toBe('Glutes A')
    expect(shortTitle('Small group · A · Lower')).toBe('Small group')
    expect(variantFor(routines, 'ja-s', 'home').id).toBe('ja-h')
    expect(variantFor(routines, 'jb-s', 'home').id).toBe('jb-s')
  })
})

describe('the week strip', () => {
  const roster = [
    { id: 'p1', name: 'Sam', kind: 'member', place: null, days: { 4: 'ja-s', 1: 'jb-s' } },
    { id: 'p2', name: 'Rina', kind: 'member', place: 'gym', days: { 4: 'ri' } },
    { id: 'p3', name: 'Ghost', kind: 'member', place: null, days: { 4: 'gone' } },
    { id: 'c1', name: 'Thursday circuit', kind: 'class', place: 'studio', days: { 4: 'sg' } },
  ]
  it('who trains on a day, with the place, members only; classes apart', () => {
    const thu = entriesOn(roster, routines, 4)
    expect(thu.map(e => `${e.person.name} · ${e.routine.id} · ${e.place}`)).toEqual(['Sam · ja-s · studio', 'Rina · ri · gym'])
    expect(entriesOn(roster, routines, 4, 'class').map(e => e.routine.id)).toEqual(['sg'])
  })
  it('a member kept at home gets the home version', () => {
    const r = [{ id: 'p1', name: 'Sam', kind: 'member', place: 'home', days: { 4: 'ja-s' } }]
    expect(entriesOn(r, routines, 4)[0].routine.id).toBe('ja-h')
  })
  it('seven days from the week\'s first, each with its people', () => {
    expect(weekStartIso('2026-12-17', 1)).toBe('2026-12-14')
    expect(weekStartIso('2026-12-17', 0)).toBe('2026-12-13')
    const rows = weekRows(roster, routines, '2026-12-14')
    expect(rows.map(r => r.day)).toEqual([1, 2, 3, 4, 5, 6, 0])
    expect(rows[3]).toMatchObject({ iso: '2026-12-17', day: 4 })
    expect(rows[3].entries).toHaveLength(2)
    expect(rows[0].entries.map(e => e.routine.id)).toEqual(['jb-s'])
  })
})

describe('Coach mode or Training mode', () => {
  const mem = () => { const m = new Map(); return { getItem: k => m.get(k) ?? null, setItem: (k, v) => m.set(k, v) } }
  it('only an admin or a trainer coaches', () => {
    expect(canCoach(null, null)).toBe(false)
    expect(canCoach({ id: 'u' }, null)).toBe(false)
    expect(canCoach({ id: 'u', admin: true }, null)).toBe(true)
    expect(canCoach({ id: 'u' }, { trainers: { on: true, roles: { trainer: true } } })).toBe(true)
    expect(canCoach({ id: 'u' }, { trainers: { on: false, roles: { trainer: true } } })).toBe(false)
  })
  it('kept per device; someone who does not coach is always in Training mode', () => {
    const st = mem()
    expect(readMode(st)).toBe('coach')
    writeMode('training', st)
    expect(st.getItem(MODE_KEY)).toBe('training')
    expect(readMode(st)).toBe('training')
    writeMode('nonsense', st)
    expect(readMode(st)).toBe('training')
    expect(shownMode('coach', false)).toBe('training')
    expect(shownMode('coach', true)).toBe('coach')
    expect(shownMode('training', true)).toBe('training')
  })
})

describe('handing a routine to the trainer', () => {
  it('is taken once, and goes stale', () => {
    handToTrainer({ routineId: 'ja-s', person: { name: 'Sam' } })
    expect(takeHandoff()).toMatchObject({ routineId: 'ja-s', person: { name: 'Sam' } })
    expect(takeHandoff()).toBeNull()
    handToTrainer({ routineId: 'x' })
    expect(takeHandoff(Date.now() + 11 * 60000)).toBeNull()
  })

  it('Train together: you are picked too, only with a person', () => {
    handToTrainer({ routineId: 'ja-s', person: { name: 'Sam', uid: 'm9' }, withMe: true })
    expect(takeHandoff()).toMatchObject({ routineId: 'ja-s', person: { name: 'Sam', uid: 'm9' }, withMe: true })
    handToTrainer({ routineId: 'ja-s', withMe: true })
    expect(takeHandoff().withMe).toBeUndefined()
  })
})

describe('finding a routine', () => {
  const info = { x: { bp: 'upper legs', tg: 'glutes', eq: 'cable' }, y: { bp: 'chest', tg: 'pectorals', eq: 'barbell' } }
  const items = catalogue(routines, id => info[id] || null, { coach: true, people: ['Rina', 'Sam'] }, id => (id === 'x' ? 'Hip thrust' : 'Bench press'))
  it('search by name or an exercise\'s name; chips narrow', () => {
    expect(filterItems(items, 'glutes a', NO_PICK).map(i => i.id)).toEqual(['ja-s', 'ja-h'])
    expect(filterItems(items, 'thrust', NO_PICK).map(i => i.id)).toEqual(['ja-s', 'ja-h', 'jb-s'])
    expect(filterItems(items, '', { ...NO_PICK, where: 'home' }).map(i => i.id)).toEqual(['ja-h'])
    expect(filterItems(items, '', { ...NO_PICK, collection: 'classes' }).map(i => i.id)).toEqual(['sg'])
    expect(narrowed('', NO_PICK)).toBe(false)
    expect(narrowed('', { ...NO_PICK, focus: 'lower' })).toBe(true)
  })
  it('chip counts follow the other picks', () => {
    const rows = chipRows(items, '', { ...NO_PICK, collection: 'members' })
    expect(rows.where.find(c => c.key === 'gym').count).toBe(2)
    expect(rows.where.find(c => c.key === 'all').count).toBe(5)
    expect(chipRows(items, '', NO_PICK, { collections: false }).collection).toEqual([])
  })
  it('groups by person and collection; the people picked first', () => {
    expect(groupItems(items).map(g => g.person || g.key)).toEqual(['Rina', 'Sam', 'own', 'classes'])
    expect(groupItems(items, { first: ['Sam'] }).map(g => g.person || g.key)).toEqual(['Sam', 'Rina', 'own', 'classes'])
  })
  it('Training mode: no members, no classes', () => {
    expect(ownOnly(items).map(i => i.id)).toEqual(['me1'])
  })
  it('before the roster has anyone, nothing is a member\'s: names are only suggested', () => {
    const bare = catalogue(routines, id => info[id] || null, { coach: true, people: [] })
    expect(bare.filter(i => i.collection === 'members')).toEqual([])
    expect(suggestedPeople(routines, []).map(x => x.name)).toEqual(['Rina', 'Sam'])
  })
  it('memberNames: the members only, not the classes', () => {
    expect(memberNames([{ id: 'a', name: 'Sam', kind: 'member' }, { id: 'c', name: 'Thursday circuit', kind: 'class' }])).toEqual(['Sam'])
    expect(memberNamed([{ id: 'a', name: 'Sam', kind: 'member' }], 'sam')?.id).toBe('a')
    expect(memberNamed([{ id: 'c', name: 'Sam', kind: 'class' }], 'Sam')).toBeNull()
  })
})

describe('the roster syncs as one plain setting', () => {
  it('an older copy without the key or its stamp keeps the newer roster', () => {
    const roster = [{ id: 'p1', name: 'Sam', kind: 'member', place: null, days: { 4: 'ja-s' } }]
    const mine = { _ts: 200, routines: [], workouts: [], coachPeople: roster, edited: { coachPeople: 200 } }
    const old = { _ts: 300, routines: [], workouts: [], restSec: 60, edited: { restSec: 300 } }
    const merged = mergeStates(mine, old)
    expect(merged.coachPeople).toEqual(roster)
    expect(merged.restSec).toBe(60)
    expect(mergeStates(old, mine).coachPeople).toEqual(roster)
  })
})

describe('a routine\'s own tags sync like any edit of the routine', () => {
  it('setting only `tags` stamps the routine, and the newer copy wins the merge', () => {
    const base = { id: 'r1', name: 'Day 1', ex: [{ id: 'x', sets: 3, reps: 5 }], _ts: 100 }
    const prev = { _ts: 100, routines: [base], workouts: [] }
    const next = { _ts: 100, routines: [{ ...base, tags: { focus: ['upper'] } }], workouts: [] }
    stampChange(prev, next, 500)
    expect(next.routines[0]._ts).toBeGreaterThan(100)
    const merged = mergeStates(next, { ...prev, _ts: 120 })
    expect(merged.routines[0].tags).toEqual({ focus: ['upper'] })
  })
})
