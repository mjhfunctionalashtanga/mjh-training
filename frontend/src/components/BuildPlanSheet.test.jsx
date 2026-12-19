// @vitest-environment happy-dom
// Build a plan (owner 2026-12-18): Plan's top with no program, three steps, Start plan, Undo.
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useStore } from '../store/useStore.js'
import { useUI } from '../store/useUI.js'
import { runningProgram } from '../lib/step-programs.ts'
import Plan from '../views/Plan.jsx'

vi.mock('react-router-dom', () => ({ useNavigate: () => vi.fn() }))
vi.mock('../sheets.jsx', () => ({
  dayAssignSheet: vi.fn(), starterPlanSheet: vi.fn(), confirmSheet: vi.fn(), menuSheet: vi.fn(), workoutDetailSheet: vi.fn(), dayOverrideSheet: vi.fn(),
  planHasRoutines: () => true, exportPlanFile: vi.fn(), printWholePlan: vi.fn(), importPlanFile: vi.fn(), startFlow: vi.fn(),
}))

const R = (id, name, eid = '0025') => ({ id, name, emoji: null, ex: [{ id: eid, sets: 3, reps: 8 }] })
const base = () => ({ routines: [R('a', 'Upper A'), R('b', 'Lower A', '0043'), R('c', 'Upper B')], workouts: [], week: {}, dayPlan: {},
  programmes: {}, programme: null, rotation: null, queue: null, scheduleMode: null, coachPeople: [], customEx: [] })

let host, root
beforeEach(() => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true
  localStorage.clear()
  host = document.createElement('div'); document.body.appendChild(host); root = createRoot(host)
  useStore.setState(s => ({ S: { ...s.S, ...base() }, user: null }))
})
afterEach(() => { act(() => root.unmount()); host.remove(); useUI.getState().closeAll() })
function Host() {
  const sheets = useUI(s => s.sheets)
  return <><Plan />{sheets.map(x => <div key={x.id}>{x.render(() => useUI.getState().closeSheet(x.id))}</div>)}</>
}
const $ = s => host.querySelector(s)

describe('Build a plan', () => {
  it('sits at Plan\'s top with no program, and goes away once one runs', () => {
    act(() => root.render(<Host />))
    // Plan's Program tile (owner 2026-12-19) is the way in now, above the calendar.
    expect($('[data-plan-word="program"][data-build-plan-open]')).not.toBeNull()
    expect($('[data-build-plan-open]').compareDocumentPosition($('.tcal, [data-cal-day]')) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  })

  it('three steps: my routines, the days, how I train; Start plan starts it and Undo takes it back', () => {
    act(() => root.render(<Host />))
    act(() => $('[data-build-plan-open]').click())
    expect($('[data-build-plan="1"]')).not.toBeNull()
    const order = [...host.querySelectorAll('[data-plan-source]')].map(b => b.dataset.planSource)
    expect(order).toEqual(['mine', 'all', 'pick'])
    expect($('[data-plan-source="mine"]').getAttribute('aria-pressed')).toBe('true')
    expect($('[data-plan-next]').disabled).toBe(true)
    const boxes = [...host.querySelectorAll('[data-plan-routines] input')]
    act(() => { boxes[0].click(); boxes[1].click() })
    act(() => $('[data-plan-next]').click())
    act(() => $('[data-way="n-2"]').click())
    act(() => $('[data-plan-next]').click())
    act(() => $('[data-build-plan="3"] [data-way="superset"]').click())
    act(() => $('[data-build-plan="3"] [data-way="min-30"]').click())
    const toast = vi.spyOn(useUI.getState(), 'toast')
    act(() => $('[data-plan-start]').click())
    const run = runningProgram(useStore.getState().S)
    expect(run.program.steps.map(s => s.versions[0].routineId)).toEqual(['a', 'b'])
    expect(run.program.trainDays).toEqual([1, 4])
    expect(run.program.how).toEqual({ how: 'superset', with: 'presets' })
    expect(run.program.minutes).toBe(30)
    expect($('[data-build-plan-open]')).toBeNull()
    expect($('[data-plan-word="program"][data-plan-running]')).not.toBeNull()
    const [, opts] = toast.mock.calls.at(-1)
    act(() => opts.onAction())
    expect(runningProgram(useStore.getState().S)).toBeNull()
    toast.mockRestore()
  })

  it('Pick for me picks the days', () => {
    act(() => root.render(<Host />))
    act(() => $('[data-build-plan-open]').click())
    act(() => $('[data-plan-source="pick"]').click())
    act(() => $('[data-plan-next]').click())
    act(() => $('[data-way="n-3"]').click())
    act(() => $('[data-plan-next]').click())
    act(() => $('[data-plan-start]').click())
    expect(runningProgram(useStore.getState().S).program.steps).toHaveLength(3)
  })

  it('My routines lists your programs first; picking one uses its days', () => {
    useStore.setState(s => ({ S: { ...s.S, programmes: { p1: { id: 'p1', name: 'Strength block', version: '', steps: [
      { id: 's1', name: 'Day 1', versions: [{ routineId: 'a', label: '' }] }, { id: 's2', name: 'Day 2', versions: [{ routineId: 'b', label: '' }] }] } } } }))
    act(() => root.render(<Host />))
    act(() => $('[data-build-plan-open]').click())
    expect($('[data-plan-programs]').compareDocumentPosition($('[data-plan-routines]')) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect($('[data-plan-source="program-p1"]').getAttribute('aria-pressed')).toBe('true')
    // A routine ticked lets go of the program; the program tapped again takes it back.
    act(() => host.querySelector('[data-plan-routines] input').click())
    expect($('[data-plan-source="program-p1"]').getAttribute('aria-pressed')).toBe('false')
    act(() => $('[data-plan-source="program-p1"]').click())
    act(() => $('[data-plan-next]').click())
    act(() => $('[data-plan-next]').click())
    act(() => $('[data-plan-start]').click())
    expect(runningProgram(useStore.getState().S).program.id).toBe('p1')
  })

  it('All routines: the library and the app\'s own, searchable; an app routine is copied in when used', () => {
    act(() => root.render(<Host />))
    act(() => $('[data-build-plan-open]').click())
    act(() => $('[data-plan-source="all"]').click())
    expect($('[data-plan-all] input[type="search"], [data-plan-all] input:not([type="checkbox"])')).not.toBeNull()
    // Its groups (Your own, Built into the app) open from their headers.
    expect($('[data-finder-head="app"]')).not.toBeNull()
    act(() => { $('[data-finder-head="own"]').click(); $('[data-finder-head="app"]').click() })
    const own = $('[data-plan-all-routine="a"]')
    const app = host.querySelector('[data-plan-all-routine^="builtin-"]')
    expect(own).not.toBeNull()
    expect(app).not.toBeNull()
    const appId = app.dataset.planAllRoutine
    act(() => { own.click(); app.click() })
    expect($('[data-plan-picked]').textContent).toContain('2')
    const before = useStore.getState().S.routines.length
    act(() => $('[data-plan-next]').click())
    act(() => $('[data-way="n-2"]').click())
    act(() => $('[data-plan-next]').click())
    const toast = vi.spyOn(useUI.getState(), 'toast')
    act(() => $('[data-plan-start]').click())
    const S = useStore.getState().S
    expect(S.routines.length).toBe(before + 1)
    const ids = runningProgram(S).program.steps.map(s => s.versions[0].routineId)
    expect(ids[0]).toBe('a')
    expect(ids[1]).not.toBe(appId)
    expect(S.routines.find(r => r.id === ids[1])?.builtin).toBeUndefined()
    // Undo takes the copy back out too.
    act(() => toast.mock.calls.at(-1)[1].onAction())
    expect(useStore.getState().S.routines.length).toBe(before)
    toast.mockRestore()
  })
})
