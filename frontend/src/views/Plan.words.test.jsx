// @vitest-environment happy-dom
// Plan's top (owner 2026-12-19, "explain it right at the top"): three tiles, Program, Workout,
// Routine, biggest to smallest, each with what the word means and a tap to where it lives.
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useStore } from '../store/useStore.js'
import { useUI } from '../store/useUI.js'
import { startProgram } from '../lib/step-programs.ts'
import Plan from './Plan.jsx'

const nav = vi.fn()
vi.mock('react-router-dom', () => ({ useNavigate: () => nav }))
vi.mock('../sheets.jsx', () => ({
  dayAssignSheet: vi.fn(), starterPlanSheet: vi.fn(), confirmSheet: vi.fn(), menuSheet: vi.fn(), workoutDetailSheet: vi.fn(), dayOverrideSheet: vi.fn(),
  planHasRoutines: () => true, exportPlanFile: vi.fn(), printWholePlan: vi.fn(), importPlanFile: vi.fn(), startFlow: vi.fn(),
}))

const R = (id, name, eid = '0025') => ({ id, name, emoji: null, ex: [{ id: eid, sets: 3, reps: 8 }] })
const base = () => ({ routines: [R('a', 'Upper A'), R('b', 'Lower A', '0043')], workouts: [], week: {}, dayPlan: {},
  programmes: {}, programme: null, rotation: null, queue: null, scheduleMode: null, coachPeople: [], customEx: [] })
const programmes = () => ({ p1: { id: 'p1', name: 'Strength block', version: '', steps: [
  { id: 's1', name: 'Day 1', versions: [{ routineId: 'a', label: '' }] }, { id: 's2', name: 'Day 2', versions: [{ routineId: 'b', label: '' }] }] } })

let host, root
beforeEach(() => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true
  localStorage.clear()
  nav.mockClear()
  host = document.createElement('div'); document.body.appendChild(host); root = createRoot(host)
  useStore.setState(s => ({ S: { ...s.S, ...base() }, user: null }))
})
afterEach(() => { act(() => root.unmount()); host.remove(); useUI.getState().closeAll() })
function Host() {
  const sheets = useUI(s => s.sheets)
  return <><Plan />{sheets.map(x => <div key={x.id}>{x.render(() => useUI.getState().closeSheet(x.id))}</div>)}</>
}
const $ = s => host.querySelector(s)

describe('Plan: the three words at the top', () => {
  it('Program, Workout, Routine in that order, each with its meaning, above the calendar', () => {
    act(() => root.render(<Host />))
    const tiles = [...host.querySelectorAll('[data-plan-words] [data-plan-word]')]
    expect(tiles.map(b => b.dataset.planWord)).toEqual(['program', 'workout', 'routine'])
    expect(tiles.map(b => b.querySelector('.plan-word-t').textContent)).toEqual(['Program', 'Workout', 'Routine'])
    expect(tiles[0].textContent).toContain('Routines run over a few weeks')
    expect(tiles[1].textContent).toContain('One day’s session, made of one or more routines')
    expect(tiles[2].textContent).toContain('A set of exercises you can reuse and mix')
    expect($('[data-plan-words]').compareDocumentPosition($('.tcal, [data-cal-day]')) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    // The old "No plan yet" card is gone: Program is the way to Build a plan now.
    expect($('[data-build-plan-card]')).toBeNull()
  })

  it('Program opens Build a plan with no program running', () => {
    act(() => root.render(<Host />))
    expect($('[data-plan-word="program"]').textContent).toContain('Build a plan')
    act(() => $('[data-plan-word="program"]').click())
    expect($('[data-build-plan="1"]')).not.toBeNull()
  })

  it('Program opens the running program, named on the tile', () => {
    useStore.setState(s => ({ S: { ...s.S, programmes: programmes() } }))
    useStore.getState().update(s => { expect(startProgram(s, 'p1')).toBe(true) })
    act(() => root.render(<Host />))
    const tile = $('[data-plan-word="program"]')
    expect(tile.hasAttribute('data-plan-running')).toBe(true)
    expect(tile.hasAttribute('data-build-plan-open')).toBe(false)
    expect(tile.textContent).toContain('Strength block')
    act(() => tile.click())
    expect(nav).toHaveBeenCalledWith('/plan/programmes')
  })

  it('Workout opens the Choose a workout sheet for today', () => {
    act(() => root.render(<Host />))
    act(() => $('[data-plan-word="workout"]').click())
    expect($('[data-choose-sheet]')).not.toBeNull()
    expect($('[data-choose-sheet]').textContent).toContain('Choose a workout')
  })

  it('Routine goes to the library', () => {
    act(() => root.render(<Host />))
    const lib = $('[data-plan-library]')
    lib.scrollIntoView = vi.fn()
    act(() => $('[data-plan-word="routine"]').click())
    expect(lib.scrollIntoView).toHaveBeenCalled()
  })
})
