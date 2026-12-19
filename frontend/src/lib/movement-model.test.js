import { describe, it, expect } from 'vitest'
import { EXDB } from './exercises-data.js'
import {
  EQ_OF_CATALOGUE, FAMILY_OF, PATTERNS, classifyEquipment, isMachineSlot, makeLibrary, movementOf, patternOf, slotEquipment, vitruvianIds,
} from './movement-model.ts'

const lib = makeLibrary(EXDB)
const mv = id => lib.movement(id)

describe('equipment classes', () => {
  it('every equipment word the catalogue uses has a class', () => {
    const missing = [...new Set(EXDB.map(e => e.eq))].filter(eq => !(eq in EQ_OF_CATALOGUE))
    expect(missing).toEqual([])
  })

  it('a cable exercise the machine runs is Vitruvian, one it cannot is a gym cable', () => {
    expect(mv('0861').eq).toBe('vitruvian') // cable seated row
    expect(mv('2950').eq).toBe('vitruvian') // lever belt squat, on the squat belt
    const pulldown = EXDB.find(e => e.eq === 'cable' && /pulldown/.test(e.n) && !/lying/.test(e.n))
    expect(mv(pulldown.id).eq).toBe('cable')
  })

  it('the rower is the rower, whatever its equipment says', () => {
    expect(mv('1161').eq).toBe('rower')
    expect(mv('1161').pattern).toBe('conditioning')
  })

  it('your own exercises: by the name, else unknown', () => {
    const ids = new Set()
    expect(classifyEquipment({ id: 'c1', n: 'Vitruvian hack squat', custom: true }, ids)).toBe('vitruvian')
    expect(classifyEquipment({ id: 'c2', n: 'KB halo', custom: true }, ids)).toBe('kettlebell')
    expect(classifyEquipment({ id: 'c3', n: 'Sun salutation A', custom: true }, ids)).toBe('unknown')
    expect(patternOf({ id: 'c3', n: 'Sun salutation A', custom: true }).pattern).toBe('unknown')
  })
})

describe('patterns', () => {
  const cases = {
    '6544': 'squat', '1760': 'squat', '3948': 'squat', '0514': 'squat',
    '2290': 'lunge', '0381': 'lunge', '0801': 'lunge',
    '1459': 'hinge', '0549': 'hinge', '6552': 'hinge', '1206': 'hinge',
    '1060': 'bridge', '2744': 'bridge', '2471': 'bridge',
    '4421': 'hipExt', '0228': 'hipExt',
    '0151': 'hpush', '0662': 'hpush', '0289': 'hpush',
    '0219': 'vpush', '2921': 'vpush', '1162': 'vpush',
    '0227': 'fly', '0308': 'fly',
    '0861': 'hpull', '0293': 'hpull', '0499': 'hpull',
    '4957': 'vpull', '0652': 'vpull', '1326': 'vpull',
    '0868': 'elbowFlex', '0313': 'elbowFlex', '0430': 'elbowExt', '0860': 'elbowExt', '0333': 'elbowExt',
    '0178': 'lateralRaise', '0246': 'lateralRaise', '0162': 'frontRaise', '7591': 'rearDelt', '0378': 'rearDelt',
    '1375': 'calf', '11266': 'hipAbd', '0168': 'hipAdd', '1547': 'kneeFlex', '5664': 'kneeExt',
    '0463': 'antiExt', '0276': 'antiExt', '1202': 'antiRot', '0243': 'rotation', '0687': 'rotation',
    '0872': 'flexion', '0715': 'lateralFlex', '0222': 'lateralFlex', '2917': 'carry',
    '1160': 'conditioning', '3094': 'conditioning', '4633': 'mobility',
  }
  for (const [id, p] of Object.entries(cases)) {
    it(`${id} ${mv(id)?.name} is ${p}`, () => expect(mv(id).pattern).toBe(p))
  }

  it('the first movement in the name wins', () => {
    expect(patternOf({ id: 'x', n: 'dumbbell lunge with bicep curl', tg: 'biceps' }).pattern).toBe('lunge')
    expect(patternOf({ id: 'x', n: 'kettlebell swing clean grip front squat', tg: 'quads' }).pattern).toBe('hinge')
    expect(patternOf({ id: 'x', n: 'cable one arm twisting seated row', tg: 'upper back' }).pattern).toBe('hpull')
    expect(patternOf({ id: 'x', n: 'dumbbell rear delt row', tg: 'rear delts' }).pattern).toBe('rearDelt')
  })

  it('a name with no movement word falls back on the target muscle', () => {
    expect(patternOf({ id: 'x', n: 'Mystery move', tg: 'lats' })).toEqual({ pattern: 'vpull', by: 'target' })
  })

  it('every pattern has a family', () => {
    for (const p of PATTERNS) expect(FAMILY_OF[p], p).toBeTruthy()
  })

  it('one side at a time, as the trainer counts it', () => {
    expect(mv('0189').oneSided).toBe(true) // cable one arm bent over row
    expect(mv('0861').oneSided).toBe(false)
    expect(mv('2290').oneSided).toBe(true) // bulgarian split squat
    expect(mv('0228').oneSided).toBe(true) // cable standing hip extension
  })

  it('remembers a movement per exercise object', () => {
    const ex = EXDB.find(e => e.id === '0861')
    const ids = vitruvianIds(EXDB)
    expect(movementOf(ex, ids)).toBe(movementOf(ex, ids))
  })
})

describe('slots', () => {
  it('a machine slot is one the trainer runs: a mode it runs, not Just Lift', () => {
    expect(isMachineSlot({ id: '0861', vitruvian: { v: 1, mode: 'echo', reps: 8 } })).toBe(true)
    expect(isMachineSlot({ id: '0861', vitruvian: { v: 1, mode: 'tutBeast', reps: 8 } })).toBe(false)
    expect(isMachineSlot({ id: '0861', vitruvian: { v: 1, mode: 'pump', justLift: true } })).toBe(false)
    expect(isMachineSlot({ id: '0861' })).toBe(false)
  })

  it('machine settings make a slot Vitruvian whatever its exercise', () => {
    expect(slotEquipment({ id: '0293', vitruvian: { mode: 'oldSchool' } }, mv('0293'))).toBe('vitruvian')
    expect(slotEquipment({ id: '0293' }, mv('0293'))).toBe('dumbbell')
  })
})
