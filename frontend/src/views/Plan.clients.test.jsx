// @vitest-environment happy-dom
// MJH Training fork: a client's routines (named "Name · …" for someone on the roster) fold into
// Clients at the bottom of Plan's library, stay there in Edit, and delete by id with undo.
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useStore } from '../store/useStore.js'
import Plan from './Plan.jsx'

vi.mock('react-router-dom', () => ({ useNavigate: () => vi.fn() }))
vi.mock('../sheets.jsx', () => ({
  dayAssignSheet: vi.fn(), starterPlanSheet: vi.fn(), confirmSheet: vi.fn(), menuSheet: vi.fn(), workoutDetailSheet: vi.fn(), dayOverrideSheet: vi.fn(),
  planHasRoutines: () => true, exportPlanFile: vi.fn(), printWholePlan: vi.fn(), importPlanFile: vi.fn(),
}))

const routine = (id, name) => ({ id, name, emoji: null, ex: [{ id: '0025' }] })
let host, root
beforeEach(() => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true
  localStorage.clear()
  host = document.createElement('div'); document.body.appendChild(host); root = createRoot(host)
  useStore.setState(s => ({ S: { ...s.S, routines: [routine('a', 'Push'), routine('s1', 'Sam · Glutes A · Studio'), routine('b', 'Pull'), routine('s2', 'Sam · Glutes B · Studio')],
    coachPeople: [{ id: 'p1', name: 'Sam', kind: 'member', days: {} }], week: {}, dayPlan: {}, programmes: {}, programme: null, queue: null, rotation: null }, user: null }))
})
afterEach(() => { act(() => root.unmount()); host.remove() })

const mount = () => act(() => root.render(<Plan />))
const names = () => [...host.querySelectorAll('.plan-routines .tt')].map(e => e.textContent)
const click = el => act(() => { el.dispatchEvent(new MouseEvent('click', { bubbles: true })) })

describe('Clients in Plan\'s library', () => {
  it('folds a client\'s routines into Clients, closed to begin with', () => {
    mount()
    const head = host.querySelector('[data-clients-folder] .plan-folder')
    expect(head.textContent).toContain('Clients')
    expect(head.getAttribute('aria-expanded')).toBe('false')
    expect(names()).toEqual(['Push', 'Pull'])
    click(head)
    expect(names()).toEqual(['Push', 'Pull', 'Sam · Glutes A · Studio', 'Sam · Glutes B · Studio'])
  })

  it('keeps them in Edit, and deleting one takes that routine and no other', () => {
    mount()
    click([...host.querySelectorAll('button')].find(b => b.textContent.trim() === 'Edit'))
    expect(names()).toEqual(['Push', 'Pull', 'Sam · Glutes A · Studio', 'Sam · Glutes B · Studio'])
    click(host.querySelector('[aria-label="Delete Sam · Glutes B · Studio"]'))
    expect(useStore.getState().S.routines.map(r => r.id)).toEqual(['a', 's1', 'b'])
  })
})
