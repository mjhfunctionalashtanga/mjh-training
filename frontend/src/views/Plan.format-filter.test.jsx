// @vitest-environment happy-dom
// "I see routines and workouts but I don't see a filter for superset / straight / circuit" (owner,
// 2026-12-19): Plan's library gets a Format row (lib/routine-format.ts), shown from three routines
// on, and each row's line says how the routine runs.
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import Plan from './Plan.jsx'

globalThis.IS_REACT_ACT_ENVIRONMENT = true

const mocks = vi.hoisted(() => {
  const state = { S: null, nav: null }
  state.snapshot = () => ({
    S: state.S, user: { id: 'u1', name: 'Robin' }, config: null,
    update: mut => { const next = structuredClone(state.S); mut(next); state.S = next },
  })
  return state
})
vi.mock('../store/useStore.js', () => {
  const useStore = selector => (selector ? selector(mocks.snapshot()) : mocks.snapshot())
  useStore.getState = mocks.snapshot
  return { useStore, DEF: { reminder: { time: '17:30' } }, hasData: () => false }
})
vi.mock('react-router-dom', () => ({ useNavigate: () => (...a) => mocks.nav(...a) }))
vi.mock('../lib/mobile.js', () => ({ MOBILE: false, isAndroid: () => Promise.resolve(false), shareExport: vi.fn(), syncReminder: vi.fn() }))
vi.mock('../sheets.jsx', () => ({ starterPlanSheet: vi.fn(), dayAssignSheet: vi.fn() }))

const s = (id, more = {}) => ({ id: String(id), sets: 3, reps: 10, ...more })
const circ = { mode: 'circuit', rounds: 3 }
const ROUTINES = [
  { id: 'r1', name: 'Heavy day', ex: [s(1), s(2), s(3)] },
  { id: 'r2', name: 'Pairs', ex: [s(4, { sg: 'a' }), s(5, { sg: 'a' }), s(6, { sg: 'b' }), s(7, { sg: 'b' })] },
  { id: 'r3', name: 'Rounds', ex: [s(8, { sg: 'c', sgCircuit: circ }), s(9, { sg: 'c', sgCircuit: circ }), s(10, { sg: 'c', sgCircuit: circ })] },
  { id: 'r4', name: 'Both', ex: [s(11), s(12, { sg: 'd', sgCircuit: circ }), s(13, { sg: 'd', sgCircuit: circ })] },
]

let host, root
beforeEach(() => {
  mocks.nav = vi.fn()
  mocks.S = { unit: 'kg', workouts: [], exWeights: {}, week: {}, dayPlan: {}, routines: structuredClone(ROUTINES) }
  host = document.createElement('div')
  document.body.appendChild(host)
  root = createRoot(host)
})
afterEach(() => { act(() => root.unmount()); host.remove() })

const chips = () => [...host.querySelectorAll('[data-lib-format-chip]')].map(b => b.getAttribute('data-lib-format-chip'))
const results = () => [...host.querySelectorAll('[data-lib-results] .tt')].map(el => el.textContent)
const pick = key => act(() => host.querySelector(`[data-lib-format-chip="${key}"]`).click())

describe('Plan library: the Format filter', () => {
  it('shows only the formats the routines have, with Any format first', () => {
    act(() => root.render(<Plan />))
    expect(chips()).toEqual(['all', 'straight', 'superset', 'circuit'])
    const labels = [...host.querySelectorAll('[data-lib-format-chip]')].map(b => b.firstChild.textContent.trim())
    expect(labels).toEqual(['Any format', 'Straight sets', 'Supersets', 'Circuit'])
  })

  it('narrows to the routines of that format; a mixed routine is under each of its formats', () => {
    act(() => root.render(<Plan />))
    pick('superset')
    expect(results()).toEqual(['Pairs'])
    pick('circuit')
    expect(results()).toEqual(['Rounds', 'Both'])
    pick('straight')
    expect(results()).toEqual(['Heavy day', 'Both'])
    pick('all')
    expect(host.querySelector('[data-lib-results]')).toBe(null)
  })

  it('the result line starts with how the routine runs', () => {
    act(() => root.render(<Plan />))
    pick('circuit')
    const lines = [...host.querySelectorAll('[data-lib-results] .ss')].map(el => el.textContent)
    expect(lines[0]).toMatch(/^Circuit · \d+ min/)
    expect(lines[1]).toMatch(/^Straight sets \+ Circuit · /)
  })

  it('the folder list says the format too', () => {
    act(() => root.render(<Plan />))
    const subs = [...host.querySelectorAll('.plan-routine .ss')].map(el => el.textContent)
    expect(subs.some(x => x.startsWith('Supersets · '))).toBe(true)
  })

  it('the search and filters show from three routines on', () => {
    mocks.S.routines = mocks.S.routines.slice(0, 3)
    act(() => root.render(<Plan />))
    expect(host.querySelector('[data-lib-search]')).toBeTruthy()
    act(() => root.unmount())
    root = createRoot(host)
    mocks.S.routines = mocks.S.routines.slice(0, 2)
    act(() => root.render(<Plan />))
    expect(host.querySelector('[data-lib-search]')).toBe(null)
  })
})
