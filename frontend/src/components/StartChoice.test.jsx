// @vitest-environment happy-dom
// The Start button's two ways in (owner, 2026-12-19): Just Lift or Continue Program. A running
// workout still resumes, a long press and "Lets you pick" still open the picker.
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { DEF, useStore } from '../store/useStore.js'
import { useUI } from '../store/useUI.js'
import { bindUI } from './ui.jsx'
import { todayISO } from '../lib/format.js'
import { setNav } from '../lib/nav.js'
import { WAY_KEY } from '../lib/vitruvian-way.js'
import { handToTrainer, takeHandoff } from '../lib/trainer-handoff.js'

const started = vi.hoisted(() => [])
vi.mock('../sheets.jsx', () => ({ startFlow: ids => started.push(ids), menuSheet: () => {}, workoutDetailSheet: () => {}, dayOverrideSheet: () => {}, confirmSheet: () => {} }))
vi.mock('react-router-dom', () => ({ useNavigate: () => () => {}, useLocation: () => ({ pathname: '/home' }) }))
import { startChoiceSheet, justLift } from './StartChoice.jsx'
import TabBar, { START_HOLD_MS } from './TabBar.jsx'

bindUI(useUI)
globalThis.IS_REACT_ACT_ENVIRONMENT = true
let host, root, navTo
const wd = new Date(todayISO() + 'T12:00:00').getDay()
beforeEach(() => {
  started.length = 0
  navTo = vi.fn(); setNav(navTo)
  localStorage.removeItem(WAY_KEY)
  const S = structuredClone(DEF)
  S.routines = [
    { id: 'push', name: 'Push Day', emoji: null, ex: [{ id: '0025', sets: 3, reps: 8, w: 60 }] },
    { id: 'legs', name: 'Leg Day', emoji: null, ex: [{ id: '0043', sets: 3, reps: 10 }] },
  ]
  S.week = { [wd]: ['push'] }
  S.weighIn = false
  useStore.setState({ S, user: { id: 1, name: 'Robin' } })
  useUI.setState({ sheets: [], toastMsg: '' })
  host = document.createElement('div'); document.body.append(host); root = createRoot(host)
})
afterEach(() => { act(() => root.unmount()); host.remove(); vi.unstubAllEnvs(); vi.unstubAllGlobals() })
const renderTop = () => { const sh = useUI.getState().sheets.at(-1); act(() => root.render(sh.render(() => useUI.getState().closeSheet(sh.id)))) }
const rowSub = attr => host.querySelector(`[data-tour="${attr}"] .lrow-s`)?.textContent
const withVitruvian = () => { vi.stubEnv('VITE_VITRUVIAN', '1'); vi.stubGlobal('navigator', { ...globalThis.navigator, bluetooth: {} }) }

describe('the Start button', () => {
  it('a tap opens Just Lift and Continue Program; Continue starts today’s session through onStart', () => {
    const onStart = vi.fn(), onPick = vi.fn()
    act(() => root.render(<TabBar onStart={onStart} onPick={onPick} onChoose={startChoiceSheet} />))
    act(() => host.querySelector('[data-tour="start"]').click())
    expect(onStart).not.toHaveBeenCalled()
    renderTop()
    expect([...host.querySelectorAll('[data-start-choice] .lrow-t')].map(e => e.textContent)).toEqual(['Just Lift', 'Continue Program'])
    expect(rowSub('start-continue')).toBe('Push Day · today')
    expect(rowSub('start-just-lift')).toBe('No plan. Log whatever you lift.')
    expect(host.querySelector('[data-start-choose]')).toBeNull()
    act(() => host.querySelector('[data-tour="start-continue"]').click())
    expect(onStart).toHaveBeenCalledWith(['push'])
    expect(useUI.getState().sheets).toHaveLength(0)
  })

  it('nothing planned today: Continue Program says so, and Choose a workout opens the Choose a workout sheet', () => {
    useStore.getState().update(s => { s.week = {} })
    const onStart = vi.fn()
    act(() => root.render(<TabBar onStart={onStart} onPick={() => {}} onChoose={startChoiceSheet} />))
    act(() => host.querySelector('[data-tour="start"]').click())
    renderTop()
    expect(rowSub('start-continue')).toBe('Nothing planned today')
    expect(host.querySelector('[data-tour="start-continue"]').tagName).toBe('DIV')
    act(() => host.querySelector('[data-start-choose]').click())
    expect(useUI.getState().sheets).toHaveLength(1)
    renderTop()
    expect(host.textContent).toContain('Choose a workout')
    expect(onStart).not.toHaveBeenCalled()
  })

  it('a running workout resumes, a long press and “Lets you pick” still open the picker', () => {
    vi.useFakeTimers()
    try {
      const onStart = vi.fn(), onPick = vi.fn(), onChoose = vi.fn()
      const btn = () => host.querySelector('[data-tour="start"]')
      act(() => root.render(<TabBar onStart={onStart} onPick={onPick} onChoose={onChoose} />))
      act(() => btn().dispatchEvent(new PointerEvent('pointerdown', { bubbles: true })))
      act(() => vi.advanceTimersByTime(START_HOLD_MS + 10))
      act(() => btn().dispatchEvent(new PointerEvent('pointerup', { bubbles: true })))
      act(() => btn().click())
      expect(onPick).toHaveBeenCalledTimes(1)
      expect(onChoose).not.toHaveBeenCalled()
      act(() => useStore.getState().update(s => { s.startPick = 'ask' }))
      act(() => btn().click())
      expect(onPick).toHaveBeenCalledTimes(2)
      expect(onChoose).not.toHaveBeenCalled()
      act(() => useStore.getState().update(s => { s.startPick = 'today'; s.active = { id: 'w1', start: Date.now(), entries: [], name: 'Push Day' } }))
      act(() => btn().click())
      expect(onChoose).not.toHaveBeenCalled()
      expect(onStart).not.toHaveBeenCalled()
    } finally { vi.useRealTimers() }
  })

  it('a day trained in separate sessions: the one up next is named Next', () => {
    useStore.getState().update(s => {
      s.week = { [wd]: ['push', 'legs'] }
      s.weekApart = { [wd]: true }
      s.workouts = [{ id: 'w0', d: todayISO(), routineId: 'push', routineIds: ['push'], start: 1, entries: [] }]
    })
    startChoiceSheet(['legs'], () => {}); renderTop()
    expect(rowSub('start-continue')).toBe('Next: Leg Day')
  })
})

describe('Just Lift', () => {
  it('with no Vitruvian: an empty session, to log whatever you lift', () => {
    startChoiceSheet(['push'], () => {}); renderTop()
    act(() => host.querySelector('[data-tour="start-just-lift"]').click())
    expect(started).toEqual([[]])
    expect(navTo).not.toHaveBeenCalled()
    expect(useUI.getState().sheets).toHaveLength(0)
  })
  it('where the Vitruvian trainer runs: the trainer, in its quick way, nothing handed over', () => {
    withVitruvian()
    localStorage.setItem(WAY_KEY, 'group')
    handToTrainer({ routineId: 'push' })
    startChoiceSheet(['push'], () => {}); renderTop()
    expect(rowSub('start-just-lift')).toBe('Straight to the Vitruvian, no plan')
    act(() => host.querySelector('[data-tour="start-just-lift"]').click())
    expect(localStorage.getItem(WAY_KEY)).toBe('quick')
    expect(navTo.mock.calls.at(-1)[0]).toBe('/vitruvian')
    expect(takeHandoff()).toBeNull()
    expect(started).toEqual([])
  })
  it('works without a sheet too (Home’s button)', () => {
    justLift()
    expect(started).toEqual([[]])
  })
})
