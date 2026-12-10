// @vitest-environment happy-dom
// Plan → Programmes, "Send to a client": only for a trainer; it picks one of their connected members
// and sends the programme through POST /api/trainer/assign-programme. Nothing changes on this side.
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

globalThis.IS_REACT_ACT_ENVIRONMENT = true

const mocks = vi.hoisted(() => ({ S: null, config: null, sheets: [], toasts: [], posts: [], calls: [], params: {} }))
vi.mock('../lib/api.js', () => ({
  api: (path, opts) => {
    const key = path.split('?')[0]
    mocks.calls.push(path)
    if (opts?.method === 'POST') { mocks.posts.push([key, JSON.parse(opts.body)]); return Promise.resolve({ ok: true, applied: 1, suggested: 0, skipped: 0, results: [] }) }
    if (key === '/api/trainer') return Promise.resolve({ gyms: [], codes: [], requests: [], members: [
      { grantId: 'g1', member: { id: 'u_lea', name: 'Lea Sommer' }, levels: { plans: 'apply' }, paused: null },
      { grantId: 'g2', member: { id: 'u_tim', name: 'Tim Roth' }, levels: { plans: 'suggest' }, paused: null },
      { grantId: 'g3', member: { id: 'u_jo', name: 'Jo Keller' }, levels: { plans: 'apply' }, paused: 'left-gym' },
    ] })
    return Promise.reject(new Error('nope'))
  },
  apiBlob: vi.fn(),
}))
vi.mock('../store/useStore.js', () => {
  const snap = () => ({ S: mocks.S, config: mocks.config, update: mut => { const next = structuredClone(mocks.S); mut(next); mocks.S = next } })
  const useStore = selector => (selector ? selector(snap()) : snap())
  useStore.getState = snap
  return { useStore }
})
vi.mock('../store/useUI.js', () => {
  const api = { openSheet: render => { mocks.sheets.push(render) }, toast: m => mocks.toasts.push(m) }
  const useUI = sel => (sel ? sel(api) : api)
  useUI.getState = () => api
  return { useUI }
})
vi.mock('react-router-dom', () => ({ useNavigate: () => () => {}, useParams: () => mocks.params }))
vi.mock('../sheets.jsx', () => ({ confirmSheet: vi.fn(), exportProgrammeFile: vi.fn() }))

const { ProgrammeEdit } = await import('./Programmes.jsx')

const mounted = []
function render(el) {
  const host = document.createElement('div')
  document.body.appendChild(host)
  const root = createRoot(host)
  mounted.push(root)
  act(() => root.render(el))
  return host
}
const settle = () => act(() => new Promise(r => setTimeout(r, 0)))
const button = (host, text) => [...host.querySelectorAll('button')].find(b => b.textContent.trim() === text)
const click = el => act(() => { el.click() })

beforeEach(() => {
  mocks.S = {
    unit: 'kg', weekStart: 1, workouts: [], programme: null, week: { 1: ['r1'] },
    routines: [{ id: 'r1', name: 'Push', ex: [{ id: '0025', sets: 3, reps: 5 }] }],
    programmes: { p1: { id: 'p1', name: 'Block', at: 1, weeks: [{}, {}], days: { 1: ['r1'] } } },
  }
  mocks.config = { trainers: { on: true, roles: { trainer: true, lead: false } } }
  mocks.params = { id: 'p1' }
  for (const k of ['sheets', 'toasts', 'posts', 'calls']) mocks[k].length = 0
})
afterEach(() => { for (const r of mounted.splice(0)) act(() => r.unmount()); document.body.innerHTML = '' })

describe('Send to a client', () => {
  it('is there for a trainer: picks a member and sends this programme, without starting anything here', async () => {
    const before = structuredClone(mocks.S)
    const host = render(<ProgrammeEdit />)
    await click(button(host, 'Send to a client'))
    expect(mocks.sheets.length).toBe(1)
    const sheet = render(mocks.sheets[0](() => {}))
    expect(sheet.textContent).toContain('Loading…')
    await settle()
    // The overview, not the member list: picking someone reads none of their data.
    expect(mocks.calls).toEqual(['/api/trainer'])
    // Paused connections are not offered; the first member is picked, and the sheet says how it lands.
    expect(sheet.textContent).toContain('Lea Sommer')
    expect(sheet.textContent).not.toContain('Jo Keller')
    expect(sheet.textContent).toContain('Block')
    expect(sheet.textContent).toContain('Added directly')
    await click(button(sheet, 'Send to 1'))
    await settle()
    expect(mocks.posts).toEqual([['/api/trainer/assign-programme', { memberIds: ['u_lea'], programmeId: 'p1' }]])
    expect(mocks.toasts.at(-1)).toContain('1 added directly')
    expect(mocks.S).toEqual(before)
  })

  it('is not there for someone who trains nobody', () => {
    mocks.config = { trainers: { on: true, roles: { trainer: false, lead: true } } }
    const host = render(<ProgrammeEdit />)
    expect(button(host, 'Share programme')).toBeTruthy()
    expect(button(host, 'Send to a client')).toBeUndefined()
    mocks.config = null
    const off = render(<ProgrammeEdit />)
    expect(button(off, 'Send to a client')).toBeUndefined()
  })
})
