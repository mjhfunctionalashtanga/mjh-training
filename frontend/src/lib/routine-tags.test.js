import { describe, it, expect } from 'vitest'
import {
  routineTags, estimateMinutes, bucketOf, nameFocus, voteFocus, wherePlaces, namePlace, cleanOwnTags,
  collectionOf, personPrefixes, personLike, blocksOf,
} from './routine-tags.js'

// A small made-up catalogue: what the app's exercise lookup hands in.
const CAT = {
  sq: { bp: 'upper legs', tg: 'quads', eq: 'barbell' },
  rdl: { bp: 'upper legs', tg: 'hamstrings', eq: 'cable' },
  thrust: { bp: 'upper legs', tg: 'glutes', eq: 'body weight' },
  bench: { bp: 'chest', tg: 'pectorals', eq: 'barbell' },
  ohp: { bp: 'shoulders', tg: 'front delts', eq: 'dumbbell' },
  row: { bp: 'back', tg: 'upper back', eq: 'cable' },
  pullup: { bp: 'back', tg: 'lats', eq: 'body weight' },
  curl: { bp: 'upper arms', tg: 'biceps', eq: 'dumbbell' },
  bike: { bp: 'cardio', tg: 'cardiovascular system', eq: 'stationary bike' },
  plank: { bp: 'waist', tg: 'abs', eq: 'body weight' },
}
const exInfo = id => CAT[id] || null
const slot = (id, extra = {}) => ({ id, sets: 3, reps: 10, restSec: 60, ...extra })
const vit = { v: 1, mode: 'oldSchool', reps: 8, kgPerCable: 10 }

describe('time', () => {
  it('reads minutes from the name first', () => {
    expect(estimateMinutes({ name: 'Vitruvian · Lower · 20 min · 1', ex: [slot('sq')] })).toEqual({ minutes: 20, sure: true })
  })
  it('a clock group counts its rounds, work, rest and the rest after it, not its slots\' sets again', () => {
    const cfg = { mode: 'intervals', work: 40, rest: 20, rounds: 2, after: 60 }
    const rt = { name: 'X', ex: ['sq', 'bike', 'thrust', 'plank'].map(id => ({ id, sets: 2, reps: 10, sg: 'g1', sgCircuit: cfg })) }
    expect(blocksOf(rt)).toHaveLength(1)
    // 2 rounds × 4 stations × 60 s + 60 s after = 540 s = 9 min
    expect(estimateMinutes(rt).minutes).toBe(9)
  })
  it('a plain slot: sets × work, rest between, a minute to change over', () => {
    // 3 × 40 s + 2 × 60 s + 60 s = 300 s
    expect(estimateMinutes({ name: 'X', ex: [slot('sq')] }).minutes).toBe(5)
  })
  it('buckets into the chips', () => {
    expect([10, 24, 25, 37, 38, 52, 53, 90].map(bucketOf)).toEqual([20, 20, 30, 30, 45, 45, 60, 60])
    expect(bucketOf(0)).toBeNull()
  })
})

describe('focus', () => {
  it('a word in the name wins', () => {
    expect(nameFocus('Vitruvian · Upper Push · 20 min')).toEqual(expect.arrayContaining(['upper', 'push']))
    expect(nameFocus('Sam · Glutes A · Studio')).toEqual(expect.arrayContaining(['lower', 'legs']))
    expect(nameFocus('Day 1 · Squat')).toEqual([])
  })
  it('else the exercises vote; cardio stations do not', () => {
    expect(voteFocus({ ex: [slot('sq'), slot('rdl'), slot('thrust'), slot('bike')] }, exInfo).focus).toEqual(['lower', 'legs'])
    expect(voteFocus({ ex: [slot('bench'), slot('ohp'), slot('bench')] }, exInfo).focus).toEqual(['upper', 'push'])
    expect(voteFocus({ ex: [slot('row'), slot('pullup'), slot('curl')] }, exInfo).focus).toEqual(['upper', 'pull'])
    expect(voteFocus({ ex: [slot('sq'), slot('bench'), slot('row')] }, exInfo).focus).toEqual(['full'])
  })
  it('flags a guess: too many unknown exercises, or a close call', () => {
    const t1 = routineTags({ name: 'Day 1', ex: [slot('sq'), slot('mystery1'), slot('mystery2')] }, exInfo)
    expect(t1.low).toContain('focus')
    const t2 = routineTags({ name: 'Day 1', ex: [slot('sq'), slot('rdl'), slot('thrust')] }, exInfo)
    expect(t2.low).not.toContain('focus')
  })
})

describe('where', () => {
  it('a place in the name', () => {
    expect(namePlace('Sam · Glutes A · With Michael · Home')).toBe('home')
    expect(wherePlaces({ name: 'A · Gym', ex: [slot('thrust')] }, exInfo)).toEqual({ where: ['gym'], sure: true })
  })
  it('machine slots: Studio; only machine slots (cardio aside): also Vitruvian only', () => {
    expect(wherePlaces({ name: 'A', ex: [slot('rdl', { vitruvian: vit }), slot('thrust')] }, exInfo).where).toEqual(['studio'])
    expect(wherePlaces({ name: 'A', ex: [slot('rdl', { vitruvian: vit }), slot('bike')] }, exInfo).where).toEqual(['vitruvian', 'studio'])
    expect(wherePlaces({ name: 'Vitruvian · Lower · 20 min · 1', ex: [slot('rdl')] }, exInfo).where).toContain('vitruvian')
  })
  it('else the equipment, as a guess', () => {
    expect(wherePlaces({ name: 'A', ex: [slot('thrust'), slot('ohp')] }, exInfo)).toEqual({ where: ['home'], sure: false })
    expect(wherePlaces({ name: 'A', ex: [slot('sq'), slot('thrust')] }, exInfo)).toEqual({ where: ['gym'], sure: false })
  })
})

describe('a routine\'s own tags', () => {
  it('each one set wins, and is never a guess', () => {
    const rt = { name: 'Day 1', ex: [slot('sq'), slot('mystery')], tags: { minutes: 30, focus: ['upper', 'nonsense'] } }
    const tg = routineTags(rt, exInfo)
    expect(tg.minutes).toBe(30)
    expect(tg.bucket).toBe(30)
    expect(tg.focus).toEqual(['upper'])
    expect(tg.low).not.toContain('focus')
    expect(tg.own).toEqual({ minutes: 30, focus: ['upper'] })
  })
  it('cleans what it cannot use', () => {
    expect(cleanOwnTags(null)).toBeNull()
    expect(cleanOwnTags({ minutes: -3, focus: ['x'], where: [] })).toBeNull()
    expect(cleanOwnTags({ where: ['home', 'home', 'moon'] })).toEqual({ where: ['home'] })
  })
})

describe('collections', () => {
  const routines = [
    { name: 'Sam · Glutes A · Studio' }, { name: 'Sam · Glutes B · Home' },
    { name: 'Rina · Upper · Gym' },
    { name: 'Michael · Day 1 · Squat' }, { name: 'Michael · Day 2 · Bench' },
    { name: 'Small group · A · Lower' }, { name: 'Small group · B · Upper' },
    { name: 'Class 001 · Lower · Gym' },
    { name: 'Vitruvian · Lower · 20 min · 1' },
    { name: 'Padangusthasana · FRC prep (short)' }, { name: 'Padahastasana · FRC prep (short)' },
    { name: 'Arms · 90 s' }, { name: 'Arms · 60 s' },
    { name: 'Push day' },
  ]
  const prefixes = personPrefixes(routines, { ownName: 'Michael Hall' })
  const ctx = { coach: true, people: ['Rina', 'Sam'] }
  const of = name => collectionOf(routines.find(r => r.name === name), ctx)
  it('people are found by their name before the dot, never your own name or a known word', () => {
    expect([...prefixes.keys()].sort()).toEqual(['Rina', 'Sam'])
    expect(personLike('Alex K')).toBe(true)
    expect(personLike('Class 001')).toBe(false)
    expect(personLike('Small group')).toBe(false)
  })
  it('sorts each routine', () => {
    expect(of('Sam · Glutes A · Studio')).toEqual({ collection: 'members', group: 'Sam', person: 'Sam' })
    // On the roster: a member even with only one routine.
    expect(of('Rina · Upper · Gym')).toMatchObject({ collection: 'members', person: 'Rina' })
    // Not on the roster: your own, whatever the account is called.
    expect(of('Michael · Day 1 · Squat').collection).toBe('own')
    expect(of('Small group · A · Lower').collection).toBe('classes')
    expect(of('Class 001 · Lower · Gym').collection).toBe('classes')
    expect(of('Vitruvian · Lower · 20 min · 1')).toMatchObject({ collection: 'own', group: 'vitruvian' })
    expect(of('Padangusthasana · FRC prep (short)').collection).toBe('fa')
    expect(of('Arms · 90 s').collection).toBe('own')
    expect(of('Push day').collection).toBe('own')
  })
  it('only the roster makes a routine someone else\'s: not the account\'s name, not a name that looks like one', () => {
    const none = { coach: true, people: [] }
    expect(collectionOf({ name: 'Sam · Glutes A · Studio' }, none).collection).toBe('own')
    expect(collectionOf({ name: 'Michael · Day 1 · Squat' }, none).collection).toBe('own')
    // The coach put themself on the roster by mistake: then those are a member's, as the roster says.
    expect(collectionOf({ name: 'Michael · Day 1 · Squat' }, { coach: true, people: ['Michael'] }).collection).toBe('members')
    // An account named anything at all sorts the same.
    expect(collectionOf({ name: 'Michael · Day 1 · Squat' }, { coach: true, people: ['Sam'], ownName: 'mjh' }).collection).toBe('own')
  })
  it('someone who does not coach: all of it is their own (Functional Ashtanga aside)', () => {
    const c = { coach: false, prefixes }
    expect(collectionOf({ name: 'Sam · Glutes A · Studio' }, c).collection).toBe('own')
    expect(collectionOf({ name: 'Small group · A · Lower' }, c).collection).toBe('own')
    expect(collectionOf({ name: 'Padangusthasana · FRC prep (short)' }, c).collection).toBe('fa')
  })
  it('a class\'s home version with a few Functional Ashtanga moves stays a class', () => {
    const rt = { name: 'Class 001 · Lower · Home', ex: [{ id: 'fa-x' }, { id: 'sq' }, { id: 'rdl' }] }
    expect(collectionOf(rt, ctx).collection).toBe('classes')
    expect(collectionOf({ name: 'Hips', ex: [{ id: 'fa-a' }, { id: 'fa-b' }] }, ctx).collection).toBe('fa')
  })
})
