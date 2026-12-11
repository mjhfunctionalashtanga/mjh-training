import { describe, it, expect } from 'vitest'
import { EXDB } from './exercises-data.js'
import {
  needsHighAnchor, hiddenWhy, attachmentOf, usesBench, areaOf, cableExercises, hiddenCableExercises, groupCable, azKey, MACHINE_MOVES,
  shortName, commonFirstWord, byShortName, cableChips, filterGroups, AREAS,
} from './cable-exercises.ts'

const ex = (n, tg = '', more = {}) => ({ id: n, n, tg, eq: 'cable', ...more })

describe('the floor anchor', () => {
  it('hides what pulls down from a high anchor', () => {
    for (const n of [
      'cable lat pulldown full range of motion', 'cable straight arm pulldown', 'cable triceps pushdown (v-bar)',
      'cable one arm tricep pushdown', 'cable standing face pull', 'cable kneeling high to low fly',
      'cable kneeling high low anti rotation chop', 'cable kneeling woodchop v. 3', 'cable standing crossover',
      'cable kneeling crunch', 'cable overhead curl', 'cable single arm high row', 'cable twist (up-down)',
      'cable seated pullover', 'cable standing high cross triceps extension', 'cable side crunch', 'cable thibaudeau kayak row',
    ]) expect(needsHighAnchor(n), n).toBe(true)
  })

  it('keeps the same movements done lying down, where the floor anchor works', () => {
    for (const n of ['lying lat pulldown', 'cable lying face pull', 'cable supine reverse fly', 'cable lying triceps extension'])
      expect(needsHighAnchor(n), n).toBe(false)
  })

  it('keeps overhead triceps extensions in every form, even when the name says high pulley', () => {
    for (const n of [
      'cable standing single arm overhead triceps extension v. 3', 'cable kneeling triceps extension',
      'cable high pulley overhead tricep extension', 'cable standing crossover overhead tricep extension',
      'cable overhead tricep extension straight bar',
    ]) expect(needsHighAnchor(n), n).toBe(false)
  })

  it('keeps presses, low-to-high moves and the like', () => {
    for (const n of [
      'cable shoulder press', 'cable seated row', 'cable reverse woodchop', 'cable twist (down up)',
      'cable upper chest crossovers', 'cable lateral raise', 'cable upright row', 'cable romanian deadlift',
    ]) expect(needsHighAnchor(n), n).toBe(false)
  })
})

describe('attachments', () => {
  it('hides what needs an attachment the gym does not have', () => {
    for (const n of [
      'cable hammer curl (with rope)', 'cable seated row with v bar', 'cable rear delt row (parallel bar)',
      'cable seated neck extension (with head harness)', 'cable incline y raise wrist straps with back support',
    ]) expect(hiddenWhy(ex(n)), n).toBe('attachment')
  })

  it('hides what needs other kit the gym does not have', () => {
    for (const n of ['cable press on exercise ball', 'cable hanging leg raise', 'cable side bend crunch (bosu ball)'])
      expect(hiddenWhy(ex(n)), n).toBe('equipment')
  })

  it('an SZ, straight or bent bar is the bar; no attachment named is the handles', () => {
    expect(attachmentOf(ex('cable biceps curl (sz bar)', 'biceps'))).toBe('bar')
    expect(attachmentOf(ex('cable standing reverse grip curl (straight bar)', 'forearms'))).toBe('bar')
    expect(attachmentOf(ex('cable seated row (bent bar)', 'upper back'))).toBe('bar')
    expect(attachmentOf(ex('cable seated row', 'upper back'))).toBe('handles')
    expect(attachmentOf(ex('cable lateral raise', 'side delts'))).toBe('handles')
  })

  it('lower-body moves take the ankle straps; a triceps kickback stays on the handles', () => {
    expect(attachmentOf(ex('cable donkey kickback', 'glutes'))).toBe('ankleStraps')
    expect(attachmentOf(ex('cable hip abduction (toe out)', 'abductors'))).toBe('ankleStraps')
    expect(attachmentOf(ex('cable standing leg curl', 'hamstrings'))).toBe('ankleStraps')
    expect(attachmentOf(ex('cable reverse crunch', 'abs'))).toBe('ankleStraps')
    expect(attachmentOf(ex('cable seated leg extension', 'quads'))).toBe('ankleStraps')
    expect(attachmentOf(ex('cable kickback', 'triceps'))).toBe('handles')
  })

  it('a bench exercise is marked as one', () => {
    expect(usesBench(ex('cable incline fly'))).toBe(true)
    expect(usesBench(ex('cable preacher curl'))).toBe(true)
    expect(usesBench(ex('cable fly with chest supported'))).toBe(true)
    expect(usesBench(ex('cable standing fly'))).toBe(false)
  })
})

describe('target areas', () => {
  it('reads the catalogue target, one area per muscle group; a custom exercise falls back to its body part', () => {
    expect(areaOf(ex('a', 'pectorals'))).toBe('chest')
    expect(areaOf(ex('a', 'lats'))).toBe('back')
    expect(areaOf(ex('a', 'rear delts'))).toBe('shoulders')
    expect(areaOf(ex('a', 'biceps'))).toBe('biceps')
    expect(areaOf(ex('a', 'triceps'))).toBe('triceps')
    expect(areaOf(ex('a', 'forearms'))).toBe('forearms')
    expect(areaOf(ex('a', 'obliques'))).toBe('core')
    expect(areaOf(ex('a', 'quads'))).toBe('legs')
    expect(areaOf(ex('a', 'adductors'))).toBe('legs')
    expect(areaOf(ex('a', 'hamstrings'))).toBe('hamstrings')
    expect(areaOf(ex('a', 'calves'))).toBe('calves')
    expect(areaOf(ex('a', 'glutes'))).toBe('glutes')
    expect(areaOf(ex('a', 'abductors'))).toBe('glutes')
    expect(areaOf(ex('a', '', { bp: 'chest' }))).toBe('chest')
    expect(areaOf(ex('a', '', { bp: 'upper arms' }))).toBe('other')
    expect(areaOf(ex('a'))).toBe('other')
  })

  it('reads a custom exercise target, saved as the muscle map slug (lib/muscles.js), not only its body part', () => {
    const custom = (tg, bp) => ({ id: 'c1', n: 'my move', tg, bp, eq: 'cable', custom: true, mv: 2 })
    expect(areaOf(custom('upper-back', 'chest'))).toBe('back')
    expect(areaOf(custom('front-delts', 'chest'))).toBe('shoulders')
    expect(areaOf(custom('trapezius', 'shoulders'))).toBe('back')
    expect(areaOf(custom('gluteal', 'upper legs'))).toBe('glutes')
    expect(areaOf(custom('quadriceps', 'upper legs'))).toBe('legs')
    expect(areaOf(custom('hamstring', 'upper legs'))).toBe('hamstrings')
    expect(areaOf(custom('forearm', 'lower arms'))).toBe('forearms')
    expect(areaOf(custom('lower-back', 'back'))).toBe('back')
    expect(areaOf(custom('deltoids', 'shoulders'))).toBe('shoulders')
    expect(areaOf(custom('triceps', 'upper arms'))).toBe('triceps')
  })
})

describe('short names', () => {
  it('drops a leading Cable or Vitruvian for display, keeps the name when nothing is left', () => {
    expect(shortName('Cable Bench Press')).toBe('Bench Press')
    expect(shortName('cable decline fly')).toBe('Decline fly')
    expect(shortName('Cable: incline fly')).toBe('Incline fly')
    expect(shortName('Vitruvian Squat')).toBe('Squat')
    expect(shortName('Cable')).toBe('Cable')
    expect(shortName('Cablecross row')).toBe('Cablecross row')
    expect(shortName('Lying Lat Pulldown')).toBe('Lying Lat Pulldown')
  })

  it('drops the first word most names share, for a name in another language', () => {
    const names = ['Kabelzug Bankdrücken', 'Kabelzug Fliegende', 'Liegender Latzug']
    const common = commonFirstWord(names)
    expect(common).toBe('kabelzug')
    expect(shortName('Kabelzug Bankdrücken', common)).toBe('Bankdrücken')
    expect(shortName('Liegender Latzug', common)).toBe('Liegender Latzug')
    expect(commonFirstWord(['Cable row', 'Lying fly', 'Lying pulldown'])).toBe('lying')
    expect(commonFirstWord(['Cable row', 'Lying fly'])).toBe('')
  })

  it('sorts on the short name, so "Cable" never decides the order', () => {
    const names = ['Cable Upright Row', 'Bench Squat', 'Cable bench press', 'Vitruvian Deadlift', 'Cable Bench Press v. 3', 'cable arm circle']
    expect([...names].sort(byShortName())).toEqual(['cable arm circle', 'Cable bench press', 'Cable Bench Press v. 3', 'Bench Squat', 'Vitruvian Deadlift', 'Cable Upright Row'])
  })
})

describe('the catalogue', () => {
  const shown = cableExercises(EXDB)
  const hidden = hiddenCableExercises(EXDB)

  it('offers cable exercises (each offered or hidden for a reason) and the machine moves', () => {
    const cable = EXDB.filter(e => e.eq === 'cable')
    const moves = Object.keys(MACHINE_MOVES)
    expect(shown.length + hidden.length).toBe(cable.length + moves.filter(id => EXDB.find(e => e.id === id).eq !== 'cable').length)
    expect(shown.every(x => x.ex.eq === 'cable' || moves.includes(x.ex.id))).toBe(true)
  })

  it('the squat belt and the strap couplers: the two machine moves, by catalogue id (owner, 2026-12-11)', () => {
    expect(EXDB.find(e => e.id === '2950').n).toBe('lever belt squat')
    expect(EXDB.find(e => e.id === '2661').n).toBe('cable seated row with v bar')
    expect(shown.find(x => x.ex.id === '2950')).toMatchObject({ attachment: 'squatBelt', area: 'legs', bench: false })
    expect(shown.find(x => x.ex.id === '2661')).toMatchObject({ attachment: 'strapCouplers', area: 'back', bench: false })
    expect(hidden.some(x => x.ex.id === '2661')).toBe(false)
    // The other V-bar rows still need a V-bar, and the belt squat is the only non-cable exercise offered.
    expect(hidden.some(x => x.ex.id === '6032')).toBe(true)
    expect(shown.filter(x => x.ex.eq !== 'cable').map(x => x.ex.id)).toEqual(['2950'])
    const g = groupCable(shown, 'equipment', e => e.n)
    expect(g.map(x => x.key)).toEqual(['bar', 'ankleStraps', 'strapCouplers', 'squatBelt', 'bench', 'handles'])
    expect(g.find(x => x.key === 'squatBelt').items.map(x => x.ex.id)).toEqual(['2950'])
    expect(g.find(x => x.key === 'strapCouplers').items.map(x => x.ex.id)).toEqual(['2661'])
  })

  it('puts every exercise in its primary target area, and Chest holds only chest moves', () => {
    const count = Object.fromEntries(AREAS.map(a => [a, shown.filter(x => x.area === a).length]))
    for (const a of ['chest', 'back', 'shoulders', 'biceps', 'triceps', 'forearms', 'core', 'glutes', 'legs', 'hamstrings', 'calves']) expect(count[a], a).toBeGreaterThan(0)
    expect(count.other).toBe(0)
    // No area swallows the list: the biggest is well under a quarter of it.
    expect(Math.max(...Object.values(count))).toBeLessThan(shown.length / 4)
    expect(shown.filter(x => x.area === 'chest').every(x => x.ex.tg === 'pectorals')).toBe(true)
    expect(shown.filter(x => x.ex.tg === 'pectorals').every(x => x.area === 'chest')).toBe(true)
    expect(shown.find(x => x.ex.n === 'cable seated row').area).toBe('back')
    expect(shown.find(x => x.ex.n === 'cable standing leg curl').area).toBe('hamstrings')
    expect(shown.find(x => x.ex.n === 'cable standing calf raise').area).toBe('calves')
  })

  it('keeps the default exercise (cable seated row, 0861) on the handles', () => {
    const row = shown.find(x => x.ex.id === '0861')
    expect(row).toMatchObject({ attachment: 'handles', bench: false, area: 'back' })
  })

  it('pins what it hides (owner review, 2026-12-10)', () => {
    const ids = why => hidden.filter(x => x.why === why).map(x => x.ex.id).sort()
    expect(ids('high-anchor')).toHaveLength(98)
    expect(ids('attachment')).toHaveLength(42)
    expect(ids('equipment')).toHaveLength(11)
    for (const id of ['2330', '0238', '0241', '5609', '6542', '0175', '1636']) expect(ids('high-anchor')).toContain(id)
    // Overhead triceps extensions all stay (the rope ones go for the rope).
    for (const id of ['1722', '3040', '11279', '5528']) expect(shown.some(x => x.ex.id === id), id).toBe(true)
  })
})

describe('groups', () => {
  const items = cableExercises([
    ex('cable incline fly', 'pectorals'), ex('cable seated row', 'upper back'), ex('cable biceps curl (sz bar)', 'biceps'),
    ex('cable donkey kickback', 'glutes'), ex('cable incline bench row', 'upper back'), ex('cable lat pulldown', 'lats'),
  ])
  const label = e => e.n

  it('by target area, head to toe, names in order', () => {
    const g = groupCable(items, 'area', label)
    expect(g.map(x => x.key)).toEqual(['chest', 'back', 'biceps', 'glutes'])
    expect(g[1].items.map(x => x.ex.n)).toEqual(['cable incline bench row', 'cable seated row'])
  })

  it('in a section, sorts on the name without "Cable": "Bench press" before "Decline fly"', () => {
    const chest = cableExercises([
      ex('Cable Standing Fly', 'pectorals'), ex('Cable Decline Fly', 'pectorals'), ex('Bench Fly', 'pectorals'), ex('Cable Bench Press', 'pectorals'),
      ex('Cable Upright Row', 'side delts'),
    ])
    const g = groupCable(chest, 'area', label)
    expect(g.map(x => x.key)).toEqual(['chest', 'shoulders'])
    expect(g[0].items.map(x => x.ex.n)).toEqual(['Bench Fly', 'Cable Bench Press', 'Cable Decline Fly', 'Cable Standing Fly'])
  })

  it('A to Z by the shown name, skipping the first word most names share ("Cable ...")', () => {
    const g = groupCable(items, 'az', e => ({ 'cable seated row': 'Rudern' })[e.n] || e.n)
    expect(g.map(x => x.key)).toEqual(['B', 'D', 'I', 'R'])
    expect(g[2].items.map(x => x.ex.n)).toEqual(['cable incline bench row', 'cable incline fly'])
    expect(g[3].items.map(x => x.ex.n)).toEqual(['cable seated row'])
  })

  it('azKey keeps a first word that only some names share', () => {
    expect(azKey(['Cable row', 'Cable fly', 'Lying pulldown'])('Cable row')).toBe('row')
    expect(azKey(['Cable row', 'Lying fly', 'Lying pulldown'])('Cable row')).toBe('Cable row')
    expect(azKey(['Cable', 'Cable fly'])('Cable')).toBe('Cable')
  })

  it('by equipment: the small groups first, Handles last (a bench exercise is in both)', () => {
    const g = groupCable(items, 'equipment', label)
    expect(g.map(x => x.key)).toEqual(['bar', 'ankleStraps', 'bench', 'handles'])
    expect(g.find(x => x.key === 'bench').items.map(x => x.ex.n)).toEqual(['cable incline bench row', 'cable incline fly'])
    expect(g.find(x => x.key === 'handles').items.map(x => x.ex.n)).toContain('cable incline fly')
  })
})

describe('the filter chips', () => {
  const items = cableExercises([
    ex('cable incline fly', 'pectorals'), ex('cable seated row', 'upper back'), ex('cable biceps curl (sz bar)', 'biceps'),
    ex('cable donkey kickback', 'glutes'), ex('cable incline bench row', 'upper back'),
  ])

  it('All first, then one chip per area there is, head to toe, each with its count', () => {
    expect(cableChips(items, items, 'area')).toEqual([
      { key: 'all', count: 5 }, { key: 'chest', count: 1 }, { key: 'back', count: 2 }, { key: 'biceps', count: 1 }, { key: 'glutes', count: 1 },
    ])
  })

  it('counts the search hits, keeping a chip the search empties at 0', () => {
    const hits = items.filter(x => /row/.test(x.ex.n))
    expect(cableChips(items, hits, 'area')).toEqual([
      { key: 'all', count: 2 }, { key: 'chest', count: 0 }, { key: 'back', count: 2 }, { key: 'biceps', count: 0 }, { key: 'glutes', count: 0 },
    ])
  })

  it('by equipment: All counts exercises, though a bench one sits in two groups', () => {
    expect(cableChips(items, items, 'equipment')).toEqual([
      { key: 'all', count: 5 }, { key: 'bar', count: 1 }, { key: 'ankleStraps', count: 1 }, { key: 'bench', count: 2 }, { key: 'handles', count: 3 },
    ])
  })

  it('a chip shows its group only; All shows them all', () => {
    const g = groupCable(items, 'area', e => e.n)
    expect(filterGroups(g, 'back').map(x => x.key)).toEqual(['back'])
    expect(filterGroups(g, 'all')).toEqual(g)
    expect(filterGroups(g, 'calves')).toEqual([])
  })
})
