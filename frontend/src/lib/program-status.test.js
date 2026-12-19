import { describe, expect, it } from 'vitest'
import { saveProgram, startProgram } from './step-programs.ts'
import { programStatus, offProgram, personStatus } from './program-status.ts'
import { calendarRange } from './plan-calendar.ts'

const TODAY = '2026-12-16'
const NOW = Date.parse('2026-12-16T08:00:00Z')
const R = (id, name) => ({ id, name, ex: [{ id: '0025' }] })
const W = (d, rid) => ({ id: 'w' + d + rid, d, start: Date.parse(d + 'T07:00:00Z'), name: rid, routineId: rid, routineIds: [rid], entries: [] })
const base = () => ({
  routines: [R('p1', 'Coach · Day 1 · Bench'), R('s1', 'Coach · Studio · Day 1 · Bench'), R('p2', 'Coach · Day 2 · Squat'), R('own', 'Hip opener'),
    R('g1', 'Sam · Glutes A'), R('g2', 'Sam · Glutes B')],
  workouts: [], week: {}, dayPlan: {}, programmes: {}, programme: null, rotation: null, queue: null, scheduleMode: null,
})
const prog = { id: 'pg', name: 'Coach 2-day', version: '', steps: [
  { id: 'a', name: 'Day 1 · Bench', versions: [{ routineId: 'p1', label: '' }, { routineId: 's1', label: 'Studio' }] },
  { id: 'b', name: 'Day 2 · Squat', versions: [{ routineId: 'p2', label: '' }] },
] }
const running = () => { const S = base(); saveProgram(S, prog); startProgram(S, 'pg', { today: TODAY, now: NOW }); return S }

describe('on program or off', () => {
  it('is off with no program, on with one, naming the step up next', () => {
    expect(programStatus(base(), TODAY)).toEqual({ on: false })
    const S = running()
    expect(programStatus(S, TODAY)).toMatchObject({ on: true, name: 'Coach 2-day', day: 1, of: 2, stepName: 'Day 1 · Bench' })
    S.workouts.push({ ...W(TODAY, 'p1'), start: NOW + 3600000, end: NOW + 7200000 })
    expect(programStatus(S, TODAY)).toMatchObject({ on: true, day: 2, stepName: 'Day 2 · Squat' })
  })

  it('counts any version of a step as on program; anything else done while it runs is off', () => {
    const S = running()
    expect(offProgram(S, W(TODAY, 's1'))).toBe(false)
    expect(offProgram(S, W(TODAY, 'p2'))).toBe(false)
    expect(offProgram(S, W(TODAY, 'own'))).toBe(true)
    expect(offProgram(S, { d: TODAY, entries: [] })).toBe(true)
    // Before the program started, or with none running, nothing is off.
    expect(offProgram(S, W('2026-12-01', 'own'))).toBe(false)
    expect(offProgram(base(), W(TODAY, 'own'))).toBe(false)
  })

  it('marks the calendar\'s done workouts that were off program', () => {
    const S = running()
    S.workouts.push(W(TODAY, 'own'), W('2026-12-17', 's1'))
    const cal = calendarRange(S, TODAY, '2026-12-17', TODAY)
    expect(cal[TODAY].done[0].off).toBe(true)
    expect(cal['2026-12-17'].done[0].off).toBeUndefined()
  })

  it('reads a person\'s program from their people tags, without their name in front', () => {
    const S = base()
    expect(personStatus(S, 'cpS', 'Sam')).toEqual({ on: false })
    saveProgram(S, { id: 'sg', name: 'Sam · Glutes', people: ['cpS'], steps: [
      { id: 'a', name: 'Glutes A', versions: [{ routineId: 'g1', label: '' }] }, { id: 'b', name: 'Glutes B', versions: [{ routineId: 'g2', label: '' }] }] })
    expect(personStatus(S, 'cpS', 'Sam')).toMatchObject({ on: true, name: 'Glutes', of: 2 })
    expect(personStatus(S, 'cpX', 'Alex')).toEqual({ on: false })
  })
})
