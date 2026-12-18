import { describe, expect, it } from 'vitest'
import { inferType, typeOf, inferEquipment, equipmentOf, peopleOf, ownPeople, routinesFor, shortName, isClients } from './routine-meta.ts'

const EX = {
  '0001': { eq: 'body weight', n: 'sit-up' },
  '0002': { eq: 'kettlebell', n: 'swing' },
  '0003': { eq: 'dumbbell', n: 'curl' },
  '0004': { eq: 'barbell', n: 'squat' },
  '1161': { eq: 'leverage machine', n: 'rowing (with rowing machine)' },
}
const exInfo = id => EX[id] || null
const vit = { vitruvian: { mode: 'oldSchool' } }
const roster = [{ id: 'p1', name: 'Sam', kind: 'member' }, { id: 'p2', name: 'Alex', kind: 'member' }, { id: 'c1', name: 'Thursday circuit', kind: 'class' }]

describe('type', () => {
  it('is worked out from the name and the slots', () => {
    expect(inferType({ name: 'Hip opener · FRC prep (short)', ex: [{ id: '0001' }] }, exInfo)).toBe('fa')
    expect(inferType({ name: 'Small group · Push', ex: [{ id: '0001' }] }, exInfo)).toBe('group')
    expect(inferType({ name: 'Vitruvian · Lower · 20 min · 1', ex: [{ id: '0004' }] }, exInfo)).toBe('vitruvian')
    expect(inferType({ name: 'Coach · Vitruvian · Day 1 · Bench', ex: [{ id: '0004' }] }, exInfo)).toBe('vitruvian')
    expect(inferType({ name: 'Legs', ex: [{ id: '0004', ...vit }] }, exInfo)).toBe('vitruvian')
    expect(inferType({ name: 'Coach · Circuit · Day 1', ex: [{ id: '0002' }] }, exInfo)).toBe('circuit')
    expect(inferType({ name: 'Finisher', ex: [{ id: '0002', sg: 'g', sgCircuit: { mode: 'amrap' } }, { id: '0001', sg: 'g', sgCircuit: { mode: 'amrap' } }] }, exInfo)).toBe('circuit')
    expect(inferType({ name: 'Squat day', ex: [{ id: '0004' }] }, exInfo)).toBe('strength')
    expect(inferType({ name: 'Empty', ex: [] }, exInfo)).toBe('other')
  })
  it('a type set by hand wins; an unknown one does not', () => {
    expect(typeOf({ name: 'Squat day', ex: [{ id: '0004' }], type: 'circuit' }, exInfo)).toBe('circuit')
    expect(typeOf({ name: 'Squat day', ex: [{ id: '0004' }], type: 'nonsense' }, exInfo)).toBe('strength')
  })
})

describe('equipment', () => {
  it('names the one kind of kit needed; body weight needs none', () => {
    expect(inferEquipment({ ex: [{ id: '0004', ...vit }, { id: '0001' }] }, exInfo)).toBe('vitruvian')
    expect(inferEquipment({ ex: [{ id: '1161' }, { id: '0001' }] }, exInfo)).toBe('row')
    expect(inferEquipment({ ex: [{ id: '0002' }, { id: '0003' }, { id: '0001' }] }, exInfo)).toBe('kbdb')
    expect(inferEquipment({ ex: [{ id: '0001' }] }, exInfo)).toBe('bodyweight')
    expect(inferEquipment({ ex: [{ id: '0004' }, { id: '0002' }] }, exInfo)).toBe('mix')
    expect(inferEquipment({ ex: [{ id: '0002' }, { id: 'gone' }] }, exInfo)).toBe('kbdb')
    expect(inferEquipment({ ex: [{ id: 'gone' }] }, exInfo)).toBe('mix')
    expect(inferEquipment({ name: 'Vitruvian · Glutes + Core · 30 min · 2', ex: [{ id: '0004' }] }, exInfo)).toBe('vitruvian')
  })
  it('set by hand wins', () => {
    expect(equipmentOf({ ex: [{ id: '0004' }], equipment: 'kbdb' }, exInfo)).toBe('kbdb')
  })
})

describe('people', () => {
  it('reads the tags, else a member on the roster from the name', () => {
    expect(peopleOf({ name: 'Sam · Glutes A · Studio' }, roster).map(p => p.id)).toEqual(['p1'])
    expect(peopleOf({ name: 'Jordan · Glutes A · Studio' }, roster)).toEqual([])
    expect(peopleOf({ name: 'Thursday circuit · Week 1' }, roster)).toEqual([])
    expect(peopleOf({ name: 'Glutes A', people: ['p2', 'gone', 'p2'] }, roster).map(p => p.id)).toEqual(['p2'])
    // tags present but emptied by hand: the prefix no longer decides
    expect(peopleOf({ name: 'Sam · Glutes A', people: [] }, roster)).toEqual([])
    expect(ownPeople({ people: ['a', 3, ' b '] })).toEqual(['a', 'b'])
    expect(isClients({ name: 'Sam · A' }, roster)).toBe(true)
  })
  it('lists one person\'s routines', () => {
    const rs = [{ id: 1, name: 'Sam · A' }, { id: 2, name: 'B', people: ['p1'] }, { id: 3, name: 'Alex · A' }]
    expect(routinesFor(rs, roster[0], roster).map(r => r.id)).toEqual([1, 2])
  })
})

describe('shortName', () => {
  it('leaves out the person, the folder and the place', () => {
    expect(shortName('Sam · Glutes A · Hip focus · Studio', { person: 'Sam', dropPlace: true })).toBe('Glutes A · Hip focus')
    expect(shortName('Hip opener · FRC prep (short)', { folder: 'FRC prep (short)' })).toBe('Hip opener')
    expect(shortName('Vitruvian · Lower · 20 min · 1', { folder: 'Vitruvian' })).toBe('Lower · 20 min · 1')
    expect(shortName('Coach · Studio · Day 1 · Bench', { person: 'Coach', drop: ['Studio'] })).toBe('Day 1 · Bench')
    expect(shortName('FRC focus', { folder: 'FRC focus' })).toBe('FRC focus')
  })
})
