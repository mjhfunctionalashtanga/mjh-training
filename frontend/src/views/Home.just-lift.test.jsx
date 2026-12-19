// @vitest-environment happy-dom
// Just Lift on Home (owner, 2026-12-19): under "Choose a different workout" on the Today card,
// lifting with no plan; the Vitruvian trainer's card right under Today.
import React, { act } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createRoot } from 'react-dom/client'
import { useStore } from '../store/useStore.js'
import { startFlow } from '../sheets.jsx'
import { setNav } from '../lib/nav.js'
import { WAY_KEY } from '../lib/vitruvian-way.js'
import Home from './Home.jsx'

const nav = vi.fn()
vi.mock('react-router-dom', () => ({ useNavigate: () => nav }))
vi.mock('../sheets.jsx', () => ({
  starterPlanSheet: vi.fn(), bwSheet: vi.fn(), goalSheet: vi.fn(), dayOverrideSheet: vi.fn(),
  calendarSheet: vi.fn(), startFlow: vi.fn(), bwDeltaColor: () => '', weighInsSheet: vi.fn(),
}))

const routines = [{ id: 'r1', name: 'Push', emoji: null, ex: [{ id: '0025' }] }]

let host, root, navTo
beforeEach(() => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true
  nav.mockClear(); startFlow.mockClear()
  navTo = vi.fn(); setNav(navTo)
  localStorage.removeItem(WAY_KEY)
  host = document.createElement('div')
  document.body.appendChild(host)
  root = createRoot(host)
})
afterEach(() => { act(() => root.unmount()); host.remove(); vi.unstubAllEnvs(); vi.unstubAllGlobals() })

const setS = (over = {}) => useStore.setState(s => ({
  S: {
    ...s.S, routines, dayPlan: {}, workouts: [], active: null, weighIn: false,
    week: { 0: ['r1'], 1: ['r1'], 2: ['r1'], 3: ['r1'], 4: ['r1'], 5: ['r1'], 6: ['r1'] }, ...over,
  },
  user: null,
}))
const mount = () => act(() => root.render(<Home />))
const justLiftBtn = () => host.querySelector('[data-just-lift]')

describe('Home — Just Lift', () => {
  it('sits under "Choose a different workout" on the Today card', () => {
    setS(); mount()
    const btn = justLiftBtn()
    expect(btn?.textContent).toBe('Just Lift')
    const choose = host.querySelector('[data-choose-workout]')
    expect(choose.closest('.card')).toBe(btn.closest('.card'))
    expect(choose.compareDocumentPosition(btn) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  })

  it('with no Vitruvian: starts an empty session to log whatever you lift', () => {
    setS(); mount()
    act(() => { justLiftBtn().click() })
    expect(startFlow).toHaveBeenCalledWith([])
    expect(navTo).not.toHaveBeenCalled()
  })

  it('where the Vitruvian runs: the trainer in its quick way, its card right under Today', () => {
    vi.stubEnv('VITE_VITRUVIAN', '1'); vi.stubGlobal('navigator', { ...globalThis.navigator, bluetooth: {} })
    setS(); mount()
    const today = host.querySelector('[data-choose-workout]').closest('.card')
    expect(today.nextElementSibling.textContent).toContain('Vitruvian trainer')
    act(() => { justLiftBtn().click() })
    expect(localStorage.getItem(WAY_KEY)).toBe('quick')
    expect(navTo).toHaveBeenCalledWith('/vitruvian')
    expect(startFlow).not.toHaveBeenCalled()
  })

  it('goes away while a session runs', () => {
    setS({ active: { id: 'w1', name: 'Push', start: Date.now(), entries: [] } }); mount()
    expect(justLiftBtn()).toBeNull()
  })
})
