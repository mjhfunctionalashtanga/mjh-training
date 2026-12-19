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
vi.mock('./StartSheets.jsx', () => ({ startOrPreview: vi.fn(), previewSheet: vi.fn(), startPickerSheet: vi.fn() }))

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

  it('Circuits opens AMRAP, EMOM and Timed; one with none saved is built as a preview, saved only on Start', async () => {
    const { startOrPreview } = await import('./StartSheets.jsx')
    render()
    act(() => way('circuit').click())
    expect(way('amrap').getAttribute('aria-pressed')).toBe('true')
    expect(queueOf(useStore.getState().S).ids[0]).toBe('c1')
    expect(way('emom').classList.contains('built')).toBe(true)
    const before = useStore.getState().S.routines.length
    act(() => way('emom').click())
    act(() => way('timed').click())
    act(() => way('emom').click())
    // Looked at three times, saved never: the library and the step are as they were.
    let S = useStore.getState().S
    expect(S.routines.length).toBe(before)
    expect(queueOf(S).ids[0]).toBe('c1')
    expect(host.querySelectorAll('[data-way-preview] li').length).toBeGreaterThan(0)
    act(() => host.querySelector('[data-way-start]').click())
    S = useStore.getState().S
    expect(S.routines.length).toBe(before + 1)
    const id = queueOf(S).ids[0]
    expect(id).toMatch(/^pick-/)
    const rt = S.routines.find(r => r.id === id)
    expect(rt.built).toEqual({ on: today })
    expect(rt.continuity).toMatchObject({ how: 'emom', with: 'presets', step: 'a', programId: 'pg' })
    expect(startOrPreview).toHaveBeenCalledWith([id], { preview: false })
  })

  it('Use this from now on saves a preview kept', () => {
    render()
    act(() => way('superset').click())
    act(() => way('min-60').click())
    act(() => host.querySelector('[data-way-keep]').click())
    const S = useStore.getState().S
    const rt = S.routines.find(r => r.id === queueOf(S).ids[0])
    expect(rt.built.kept).toBe(true)
    expect(runningProgram(S).program.restore).toBeUndefined()
  })

  it('Supersets with No equipment previews a body-weight superset day; the bar is a remembered toggle', () => {
    render()
    act(() => way('none').click())
    expect(host.querySelector('[data-way-bar]')).not.toBeNull()
    act(() => host.querySelector('[data-way-bar] input').click())
    expect(runningProgram(useStore.getState().S).program.how).toMatchObject({ with: 'none', bar: true })
    act(() => way('superset').click())
    act(() => host.querySelector('[data-way-start]').click())
    const S = useStore.getState().S
    const rt = S.routines.find(r => r.id === queueOf(S).ids[0])
    expect(rt.continuity).toMatchObject({ how: 'superset', with: 'none', kit: ['pullupBar'] })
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

  it('Choose a workout: Quick change on top, then something else entirely', () => {
    const S = useStore.getState().S
    act(() => root.render(<Host />))
    act(() => swapSheet(today, { routineId: queueOf(S).ids[0], name: 'Day 1 · Bench', step: { programId: 'pg', stepId: 'a', index: 0 } }))
    const sheet = host.querySelector('[data-choose-sheet]')
    expect(sheet.querySelector('h3').textContent).toBe('Choose a workout')
    expect(sheet.querySelector('[data-way-picker="a"]')).not.toBeNull()
    expect(sheet.textContent).toContain('Quick change')
    expect(sheet.textContent).toContain('Something else entirely')
    expect(sheet.querySelector('[data-pick-for-me]')).not.toBeNull()
  })
})

describe('Pick for me, wired', () => {
  it('with nothing said, runs the step with its last choice, building it when none is saved, and opens its preview', async () => {
    const { rememberChoice } = await import('../lib/version-picker.ts')
    const { pickForMe, pickerWired } = await import('./PlanSheets.jsx')
    expect(pickerWired()).toBe(true)
    useStore.getState().update(s => { rememberChoice(s, 'pg', { how: 'circuit', circuit: 'emom', with: 'none' }) })
    const { previewSheet } = await import('./StartSheets.jsx')
    let id
    act(() => { id = pickForMe({ iso: today }) })
    const S = useStore.getState().S
    expect(id).toMatch(/^pick-/)
    expect(queueOf(S).ids[0]).toBe(id)
    expect(S.routines.find(r => r.id === id).continuity).toMatchObject({ how: 'emom', with: 'none' })
    expect(previewSheet).toHaveBeenCalledWith([id])
  })
  it('with a saved version that fits, runs that one', async () => {
    const { pickForMe } = await import('./PlanSheets.jsx')
    let id
    act(() => { id = pickForMe({ iso: today }) })
    expect(id).toBe('g1')
  })
})

function Host() {
  const sheets = useUI(s => s.sheets)
  return <div>{sheets.map(x => <div key={x.id}>{x.render(() => {})}</div>)}</div>
}
