// @vitest-environment happy-dom
// "Set your baseline" on Home (owner, 2026-12-18; lib/strength-check.ts suggestBaseline): someone new
// with the trainer here is offered a first Strength check; Not now hides it on this device; it is
// never there without the trainer, after a few workouts, or once a check is in. Made-up data.
import React, { act } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createRoot } from 'react-dom/client'
import { useStore } from '../store/useStore.js'
import Home from './Home.jsx'
import { takeHandoff } from '../lib/trainer-handoff.js'
import { setNav } from '../lib/nav.js'

vi.mock('react-router-dom', () => ({ useNavigate: () => vi.fn() }))
vi.mock('../sheets.jsx', () => ({
  starterPlanSheet: vi.fn(), bwSheet: vi.fn(), goalSheet: vi.fn(), dayOverrideSheet: vi.fn(),
  calendarSheet: vi.fn(), startFlow: vi.fn(), bwDeltaColor: () => '', weighInsSheet: vi.fn(),
}))

let host, root
const went = []
beforeEach(() => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true
  vi.stubEnv('VITE_VITRUVIAN', '1')
  Object.defineProperty(navigator, 'bluetooth', { value: { requestDevice: vi.fn() }, configurable: true, writable: true })
  localStorage.clear()
  went.length = 0
  setNav(p => went.push(p))
  host = document.createElement('div')
  document.body.appendChild(host)
  root = createRoot(host)
})
afterEach(() => {
  act(() => root.unmount()); host.remove()
  vi.unstubAllEnvs()
  Object.defineProperty(navigator, 'bluetooth', { value: undefined, configurable: true, writable: true })
})

const today = new Date().toISOString().slice(0, 10)
const mountWith = (workouts = []) => {
  useStore.setState(s => ({ S: { ...s.S, routines: [{ id: 'r1', name: 'Push', ex: [] }], workouts, bodyweight: [], dayPlan: {}, week: {}, active: null }, user: null }))
  act(() => root.render(<Home />))
}
const card = () => host.querySelector('[data-sc-suggest]')
const w = (id, extra = []) => ({ id, d: today, start: 1, entries: [{ id: '0189', sets: [{ w: 40, r: 8, done: true }, ...extra] }] })

describe('Set your baseline', () => {
  it('someone new: offered, and Start opens the trainer on the check; nothing connects', () => {
    mountWith([])
    expect(card().textContent).toContain('Set your baseline: a strength check of about 15 minutes')
    act(() => host.querySelector('[data-sc-suggest-start]').click())
    expect(went).toEqual(['/vitruvian'])
    expect(takeHandoff()).toMatchObject({ strengthCheck: true })
    expect(navigator.bluetooth.requestDevice).not.toHaveBeenCalled()
  })

  it('Not now hides it, and it stays hidden on this device', () => {
    mountWith([w('a')])
    act(() => host.querySelector('[data-sc-suggest-dismiss]').click())
    expect(card()).toBeNull()
    act(() => root.unmount())
    root = createRoot(host)
    mountWith([w('a')])
    expect(card()).toBeNull()
  })

  it('not with more than 2 workouts, not after a check, not without the trainer', () => {
    mountWith([w('a'), w('b'), w('c')])
    expect(card()).toBeNull()
    mountWith([w('a', [{ w: 0, r: 3, done: true, sc: { id: 'c1', i: 0, role: 't', lvl: 'harder', ecc: 100, sd: 'L', m: { peak: 30, mean: 25, rom: 300, spd: 300, curve: [], reps: 3 } } }])])
    expect(card()).toBeNull()
    vi.stubEnv('VITE_VITRUVIAN', '0')
    mountWith([])
    expect(card()).toBeNull()
  })
})
