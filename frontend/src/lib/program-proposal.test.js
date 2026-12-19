import { describe, expect, it } from 'vitest'
import { proposePrograms, proposalKeys, applyProposal, undoProposal, parseStep, shelfOf, isEmptyProposal } from './program-proposal.ts'
import { stepPrograms, startProgram, runningProgram } from './step-programs.ts'

// A plan shaped like a coach's real one (made-up names): his own six days in four versions, the
// Functional Ashtanga shelves, the Vitruvian library, small groups and two clients' phases.
const DAYS = ['Bench + conditioning', 'Squat', 'Pull + core', 'Hinge', 'Press', 'Long conditioning']
export function bigPlan() {
  const rs = []
  const add = name => rs.push({ id: 'r' + rs.length, name, ex: [{ id: '0025' }] })
  DAYS.forEach((d, i) => {
    add(`Coach · Day ${i + 1} · ${d}`)
    add(`Coach · Studio · Day ${i + 1} · ${d}`)
    add(`Coach · Vitruvian · Day ${i + 1} · ${d}`)
    add(`Coach · Circuit · Day ${i + 1} · ${d}`)
  })
  for (const p of ['Hip opener', 'Shoulder flow', 'Spine waves']) {
    add(`${p} · FRC prep (short)`); add(`${p} · FRC prep (full)`); add(`${p} · FRC focus`)
  }
  for (const f of ['Lower', 'Upper Push', 'Upper Pull', 'Full Body', 'Glutes + Core']) for (const m of [20, 30, 45]) for (const n of [1, 2]) add(`Vitruvian · ${f} · ${m} min · ${n}`)
  add('Small group · Push A'); add('Small group · Pull B')
  for (const step of ['Glutes A · Hip focus', 'Glutes B · Hinge focus']) for (const place of ['Studio', 'Home', 'Gym']) add(`Sam · ${step} · ${place}`)
  for (const step of ['A · Squat day', 'B · Pull day']) for (const place of ['Studio', 'Home', 'Gym']) add(`Alex · Phase 2 · ${step} · ${place}`)
  add('Morning mobility')
  return rs
}
const state = () => {
  const routines = bigPlan()
  const studio = routines.filter(r => r.name.startsWith('Coach · Studio'))
  const week = Object.fromEntries(studio.map((r, i) => [String(i + 1), [r.id]]))
  return { routines, week, coachPeople: [{ id: 'cpS', name: 'Sam', kind: 'member', days: {} }], programmes: {}, programme: null, workouts: [], dayPlan: {}, rotation: null, queue: null }
}

describe('reading a name', () => {
  const me = s => ['coach', 'sam', 'alex'].includes(s.toLowerCase())
  it('finds the step, the version and the program\'s words', () => {
    expect(parseStep('Coach · Studio · Day 2 · Squat', me)).toEqual({ person: 'Coach', group: '', token: 'Day 2', title: 'Squat', version: 'Studio' })
    expect(parseStep('Coach · Day 2 · Squat', me)).toMatchObject({ token: 'Day 2', version: '' })
    expect(parseStep('Sam · Glutes A · Hip focus · Home', me)).toEqual({ person: 'Sam', group: 'Glutes', token: 'A', title: 'Hip focus', version: 'Home' })
    expect(parseStep('Alex · Phase 2 · B · Pull day · Gym', me)).toEqual({ person: 'Alex', group: 'Phase 2', token: 'B', title: 'Pull day', version: 'Gym' })
    expect(parseStep('Vitruvian · Lower · 20 min · 1', me)).toBe(null)
    expect(parseStep('Hip opener · FRC prep (short)', me)).toBe(null)
    expect(parseStep('Morning mobility', me)).toBe(null)
  })
  it('knows the shelves', () => {
    expect(shelfOf('Vitruvian · Lower · 20 min · 1')).toBe('Vitruvian')
    expect(shelfOf('Coach · Vitruvian · Day 1 · Bench')).toBe(null)
    expect(shelfOf('Hip opener · FRC focus')).toBe('FRC focus')
    expect(shelfOf('Small group · Push A')).toBe('Small group')
  })
})

describe('the proposal for a coach\'s plan', () => {
  it('one program of six days in four versions, one per client phase, the shelves as folders', () => {
    const S = state()
    const p = proposePrograms(S, { ownName: 'Coach Example' })
    const mine = p.programs.find(x => !x.person)
    expect(mine.name).toBe('Coach 6-day')
    expect(mine.steps.map(s => s.name)).toEqual(DAYS.map((d, i) => `Day ${i + 1} · ${d}`))
    expect(mine.labels).toEqual(['', 'Studio', 'Vitruvian', 'Circuit'])
    expect(mine.steps[0].versions.map(v => v.label)).toEqual(['', 'Studio', 'Vitruvian', 'Circuit'])
    expect(mine.trainDays).toEqual([1, 2, 3, 4, 5, 6])
    const sam = p.programs.find(x => x.person === 'Sam')
    expect(sam).toMatchObject({ name: 'Sam · Glutes', personId: 'cpS', labels: ['Studio', 'Home', 'Gym'] })
    expect(sam.steps.map(s => s.name)).toEqual(['A · Hip focus', 'B · Hinge focus'])
    const alex = p.programs.find(x => x.person === 'Alex')
    expect(alex).toMatchObject({ name: 'Alex · Phase 2', personId: null })
    const folders = Object.fromEntries(p.folders.map(f => [f.folder, f.items.length]))
    expect(folders).toEqual({ 'FRC prep (short)': 3, 'FRC prep (full)': 3, 'FRC focus': 3, Vitruvian: 30, 'Small group': 2, 'Coach 6-day': 24 })
    expect(p.folders.find(f => f.folder === 'Vitruvian').items[0].short).toBe('Lower · 20 min · 1')
    expect(p.folders.find(f => f.folder === 'FRC focus').items[0].short).toBe('Hip opener')
    expect(p.folders.find(f => f.folder === 'Coach 6-day').items[1].short).toBe('Day 1 · Bench + conditioning · Studio')
    expect(p.people.map(x => [x.person, x.personId, x.routineIds.length])).toEqual([['Sam', 'cpS', 6], ['Alex', null, 6]])
  })

  it('Apply changes no name, adds Alex to the roster, and a second run proposes nothing', () => {
    const S = state()
    const names = S.routines.map(r => r.name)
    const p = proposePrograms(S, { ownName: 'Coach' })
    const snap = applyProposal(S, p, proposalKeys(p))
    expect(S.routines.map(r => r.name)).toEqual(names)
    expect(stepPrograms(S).length).toBe(3)
    expect(S.coachPeople.map(x => x.name)).toEqual(['Sam', 'Alex'])
    const alexId = S.coachPeople[1].id
    expect(S.routines.filter(r => r.name.startsWith('Alex')).every(r => r.people?.[0] === alexId)).toBe(true)
    expect(stepPrograms(S).find(x => x.name === 'Alex · Phase 2').people).toEqual([alexId])
    expect(S.routines.find(r => r.name === 'Hip opener · FRC focus').folder).toBe('FRC focus')
    expect(isEmptyProposal(proposePrograms(S, { ownName: 'Coach' }))).toBe(true)
    // nothing runs by itself
    expect(runningProgram(S)).toBe(null)
    expect(snap.programs.length).toBe(3)
  })

  it('applies only what is ticked, and Undo puts everything back exactly', () => {
    const S = state()
    S.routines[0].folder = 'Archive'
    const before = JSON.parse(JSON.stringify(S))
    const p = proposePrograms(S, { ownName: 'Coach' })
    const snap = applyProposal(S, p, [p.folders.find(f => f.folder === 'Vitruvian').key, p.programs.find(x => !x.person).key, p.people[1].key])
    expect(S.routines.filter(r => r.folder === 'FRC focus')).toEqual([])
    expect(S.routines[0].folder).toBe('Archive')
    const own = stepPrograms(S)[0]
    startProgram(S, own.id, { version: 'Studio', today: '2026-12-16', now: 1 })
    undoProposal(S, snap)
    expect(runningProgram(S)).toBe(null)
    expect(S.routines).toEqual(before.routines)
    expect(S.coachPeople).toEqual(before.coachPeople)
    expect(S.programmes).toEqual({})
  })
})
