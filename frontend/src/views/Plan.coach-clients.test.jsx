// @vitest-environment happy-dom
// A server that keeps its AI Coach to the coach's clients (COACH_AI_SCOPE=clients) answers
// `coach: null, coach_clients_only: true` to everyone else. In a browser there is no own-key
// Coach, so Plan's Coach button stays and says why instead of opening the chat.
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import Plan from './Plan.jsx'
import { useUI } from '../store/useUI.js'

globalThis.IS_REACT_ACT_ENVIRONMENT = true

const mocks = vi.hoisted(() => {
  const state = { S: null, nav: null, config: null, user: null }
  state.snapshot = () => ({
    S: state.S, user: state.user, config: state.config,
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

let host, root
beforeEach(() => {
  mocks.nav = vi.fn()
  mocks.S = { unit: 'kg', workouts: [], exWeights: {}, week: {}, dayPlan: {}, routines: [] }
  mocks.user = { id: 'u1', name: 'Sam' }
  host = document.createElement('div')
  document.body.appendChild(host)
  root = createRoot(host)
})
afterEach(() => { act(() => root.unmount()); host.remove() })

describe('Plan: the Coach for the coach’s clients only', () => {
  it('outside the scope: the button explains, and the chat does not open', () => {
    mocks.config = { coach: null, coach_clients_only: true }
    act(() => root.render(<Plan />))
    const btn = host.querySelector('[data-coach-clients-only]')
    expect(btn).toBeTruthy()
    act(() => btn.click())
    expect(useUI.getState().toastMsg).toBe('The AI Coach on this server is for the coach’s clients. In the phone app you can use it with your own API key.')
    expect(mocks.nav).not.toHaveBeenCalled()
  })

  it('a server with no Coach at all shows no button, as before', () => {
    mocks.config = { coach: null }
    act(() => root.render(<Plan />))
    expect(host.querySelector('[data-coach-clients-only]')).toBe(null)
  })

  it('inside the scope: the ordinary Coach button opens the chat', () => {
    mocks.config = { coach: { enabled: true, provider: 'fixture' } }
    act(() => root.render(<Plan />))
    expect(host.querySelector('[data-coach-clients-only]')).toBe(null)
    const coach = [...host.querySelectorAll('.hdr-actions button')].find(b => b.textContent.trim() === 'Coach')
    act(() => coach.click())
    expect(mocks.nav).toHaveBeenCalledWith('/coach')
  })
})
