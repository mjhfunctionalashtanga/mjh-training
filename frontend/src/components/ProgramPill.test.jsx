// @vitest-environment happy-dom
// On program or off (owner 2026-12-18): the pill on Home and Plan, the off-program mark in the
// calendar and its key.
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useStore } from '../store/useStore.js'
import { useUI } from '../store/useUI.js'
import { saveProgram, startProgram } from '../lib/step-programs.ts'
import { calendarRange } from '../lib/plan-calendar.ts'
import { todayISO } from '../lib/format.js'
import { MyProgramPill, ProgramPill } from './PlanSheets.jsx'
import TrainingCalendar from './TrainingCalendar.jsx'
import Plan from '../views/Plan.jsx'

vi.mock('react-router-dom', () => ({ useNavigate: () => vi.fn() }))
vi.mock('../sheets.jsx', () => ({
  dayAssignSheet: vi.fn(), starterPlanSheet: vi.fn(), confirmSheet: vi.fn(), menuSheet: vi.fn(), workoutDetailSheet: vi.fn(), dayOverrideSheet: vi.fn(),
  planHasRoutines: () => true, exportPlanFile: vi.fn(), printWholePlan: vi.fn(), importPlanFile: vi.fn(),
}))

const R = (id, name) => ({ id, name, emoji: null, ex: [{ id: '0025' }] })
const today = todayISO()
const base = () => ({ routines: [R('a', 'Day 1 · Bench'), R('b', 'Day 2 · Squat'), R('x', 'Hip opener')], workouts: [], week: {}, dayPlan: {},
  programmes: {}, programme: null, rotation: null, queue: null, scheduleMode: null, coachPeople: [] })
const prog = { id: 'pg', name: 'Coach 2-day', steps: [{ id: 's1', name: 'Day 1 · Bench', versions: [{ routineId: 'a', label: '' }] }, { id: 's2', name: 'Day 2 · Squat', versions: [{ routineId: 'b', label: '' }] }] }

let host, root
beforeEach(() => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true
  localStorage.clear()
  host = document.createElement('div'); document.body.appendChild(host); root = createRoot(host)
})
afterEach(() => { act(() => root.unmount()); host.remove() })
const setS = S => useStore.setState(s => ({ S: { ...s.S, ...S }, user: null }))
const pill = () => host.querySelector('[data-program-pill]')

describe('the program pill', () => {
  it('says Off program with none running, and a tap offers one', () => {
    setS(base())
    act(() => root.render(<MyProgramPill onOn={vi.fn()} />))
    expect(pill().textContent).toBe('Off program')
    expect(pill().dataset.on).toBe('0')
    const open = vi.spyOn(useUI.getState(), 'openSheet')
    act(() => pill().click())
    expect(open).toHaveBeenCalled()
    open.mockRestore()
  })

  it('says On program with the name and the step up next, and a tap goes to it', () => {
    const S = base(); saveProgram(S, prog); startProgram(S, 'pg', { today })
    setS(S)
    const onOn = vi.fn()
    act(() => root.render(<MyProgramPill onOn={onOn} />))
    expect(pill().textContent).toBe('On program · Coach 2-day · Day 1 of 2')
    act(() => pill().click())
    expect(onOn).toHaveBeenCalled()
  })

  it('is plain text where there is nowhere to go', () => {
    act(() => root.render(<ProgramPill status={{ on: false }} />))
    expect(pill().tagName).toBe('SPAN')
  })

  it('sits in Plan\'s header', () => {
    setS(base())
    act(() => root.render(<Plan />))
    expect(host.querySelector('.hdr [data-program-pill]').textContent).toBe('Off program')
  })
})

describe('off program in the calendar', () => {
  it('stripes a day trained outside the program and puts it in the key', () => {
    const S = base(); saveProgram(S, prog); startProgram(S, 'pg', { today })
    S.workouts.push({ id: 'w1', d: today, start: Date.now(), name: 'Hip opener', routineId: 'x', routineIds: ['x'], entries: [] })
    act(() => root.render(<TrainingCalendar rangeOf={(f, t) => calendarRange(S, f, t, today)} today={today} onOpenDay={vi.fn()} />))
    expect(host.querySelector(`[data-cal-day="${today}"] .tcal-pill`).className).toContain('is-off')
    expect(host.querySelector('.tcal-key').textContent).toContain('Off program')
    expect(host.querySelector(`[data-cal-day="${today}"]`).getAttribute('aria-label')).toContain('(Off program)')
  })

  it('has no off mark when the day was a step of the program', () => {
    const S = base(); saveProgram(S, prog); startProgram(S, 'pg', { today })
    S.workouts.push({ id: 'w1', d: today, start: Date.now(), name: 'Day 1 · Bench', routineId: 'a', routineIds: ['a'], entries: [] })
    act(() => root.render(<TrainingCalendar rangeOf={(f, t) => calendarRange(S, f, t, today)} today={today} onOpenDay={vi.fn()} />))
    expect(host.querySelector(`[data-cal-day="${today}"] .tcal-pill`).className).not.toContain('is-off')
    expect(host.querySelector('.tcal-key').textContent).not.toContain('Off program')
  })
})
