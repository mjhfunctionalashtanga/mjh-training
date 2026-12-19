// @vitest-environment happy-dom
// How?, With? and Duration on a program's day (owner 2026-12-18): a tap runs the matching saved
// version for the day only, a choice with none saved is marked and noted, Free reign greys With.
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useStore } from '../store/useStore.js'
import { useUI } from '../store/useUI.js'
import { saveProgram, startProgram, runningProgram } from '../lib/step-programs.ts'
import { queueOf } from '../lib/queue.js'
import { todayISO } from '../lib/format.js'
import WayPicker from './WayPicker.jsx'
import { swapSheet, versionName } from './PlanSheets.jsx'

vi.mock('react-router-dom', () => ({ useNavigate: () => vi.fn() }))
vi.mock('../sheets.jsx', () => ({
  dayAssignSheet: vi.fn(), starterPlanSheet: vi.fn(), confirmSheet: vi.fn(), menuSheet: vi.fn(), workoutDetailSheet: vi.fn(), dayOverrideSheet: vi.fn(),
  planHasRoutines: () => true, exportPlanFile: vi.fn(), printWholePlan: vi.fn(), importPlanFile: vi.fn(), startFlow: vi.fn(),
}))

const today = todayISO()
const slot = id => ({ id, sets: 3, reps: 8 })
const R = (id, name, ex) => ({ id, name, emoji: null, ex })
const base = () => ({
  routines: [
    R('g1', 'Day 1 · Bench', [slot('0025'), slot('0405')]),
    R('s1', 'Studio · Day 1 · Bench', [slot('0025'), { id: '0405', sg: 'a' }, { id: '0662', sg: 'a' }]),
    R('v1', 'Vitruvian · Day 1 · Bench', [{ id: '0025', vitruvian: { mode: 'oldschool' } }]),
    R('c1', 'Circuit · Day 1 · Bench', [{ id: '0025', sg: 'b', sgCircuit: { mode: 'amrap' } }, { id: '0662', sg: 'b', sgCircuit: { mode: 'amrap' } }]),
    R('g2', 'Day 2 · Squat', [slot('0043')]),
  ],
  workouts: [], week: {}, dayPlan: {}, programmes: {}, programme: null, rotation: null, queue: null, scheduleMode: null, coachPeople: [], customEx: [],
})
const step1 = { id: 'a', name: 'Day 1 · Bench', versions: [{ routineId: 'g1', label: '' }, { routineId: 's1', label: 'Studio' }, { routineId: 'v1', label: 'Vitruvian' }, { routineId: 'c1', label: 'Circuit' }] }
const prog = { id: 'pg', name: 'Coach 2-day', version: '', steps: [step1, { id: 'b', name: 'Day 2 · Squat', versions: [{ routineId: 'g2', label: '' }] }] }

let host, root
beforeEach(() => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true
  localStorage.clear()
  host = document.createElement('div'); document.body.appendChild(host); root = createRoot(host)
  const S = base(); saveProgram(S, prog); startProgram(S, 'pg', { today })
  useStore.setState(s => ({ S: { ...s.S, ...S }, user: null }))
})
afterEach(() => { act(() => root.unmount()); host.remove(); useUI.getState().closeAll() })
const way = k => host.querySelector(`[data-way="${k}"]`)
const render = () => act(() => root.render(<WayPicker programId="pg" step={runningProgram(useStore.getState().S).program.steps[0]} current={queueOf(useStore.getState().S).ids[0]} />))

describe('the way picker', () => {
  it('opens on the day as written: Sets, My presets, its own length', () => {
    render()
    expect(way('sets').getAttribute('aria-pressed')).toBe('true')
    expect(way('presets').getAttribute('aria-pressed')).toBe('true')
    expect(host.querySelectorAll('[data-way^="min-"][aria-pressed="true"]').length).toBe(1)
    expect(host.querySelector('[data-way-detail]').textContent).toMatch(/2 exercises · about \d+ min/)
    // Plain shows as Gym among the presets.
    expect(way('preset-gym').textContent).toBe('Gym')
    expect(versionName('Plain')).toBe('Gym')
  })

  it('Vitruvian only runs that version today only, and can be kept', () => {
    render()
    act(() => way('vitruvian').click())
    const S = useStore.getState().S
    expect(queueOf(S).ids[0]).toBe('v1')
    expect(runningProgram(S).program.restore).toEqual([{ stepId: 'a', pick: null, on: today }])
    act(() => root.render(<WayPicker programId="pg" step={runningProgram(S).program.steps[0]} current="v1" />))
    act(() => host.querySelector('[data-way-keep]').click())
    expect(runningProgram(useStore.getState().S).program.restore).toBeUndefined()
  })

  it('Circuits opens AMRAP, EMOM and Timed; one with none saved is marked and noted', () => {
    render()
    act(() => way('circuit').click())
    expect(way('amrap').getAttribute('aria-pressed')).toBe('true')
    expect(queueOf(useStore.getState().S).ids[0]).toBe('c1')
    expect(way('emom').classList.contains('built')).toBe(true)
    act(() => way('emom').click())
    expect(host.querySelector('[data-way-built]').textContent).toContain('Built for you soon')
  })

  it('Free reign greys With and offers an open session', () => {
    render()
    act(() => way('free').click())
    expect(way('none').disabled).toBe(true)
    expect(host.querySelector('[data-way-free-start]')).not.toBeNull()
    expect(host.querySelector('[data-way-detail]').textContent).toContain('An open session')
  })

  it('remembers How and With on the program, never the Duration', () => {
    render()
    act(() => way('superset').click())
    act(() => way('min-60').click())
    expect(runningProgram(useStore.getState().S).program.how).toEqual({ how: 'superset', with: 'presets' })
  })

  it('Swap shows the picker and names the library below it', () => {
    const S = useStore.getState().S
    act(() => root.render(<Host />))
    act(() => swapSheet(today, { routineId: queueOf(S).ids[0], name: 'Day 1 · Bench', step: { programId: 'pg', stepId: 'a', index: 0 } }))
    expect(host.querySelector('[data-swap-sheet] [data-way-picker="a"]')).not.toBeNull()
    expect(host.querySelector('[data-swap-sheet]').textContent).toContain('Something else from your library')
  })
})

function Host() {
  const sheets = useUI(s => s.sheets)
  return <div>{sheets.map(x => <div key={x.id}>{x.render(() => {})}</div>)}</div>
}
