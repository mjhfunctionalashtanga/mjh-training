// @vitest-environment happy-dom
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { checkPlanFile, matchRoutines, clientMessage, ClientResult, StudioResult, PLAN_FILE_MAX } from './AdminNewClient.jsx'

globalThis.IS_REACT_ACT_ENVIRONMENT = true
vi.mock('../lib/qr.js', () => ({ renderQrToCanvas: vi.fn(async () => 21) }))
vi.mock('../store/useStore.js', () => {
  const snap = () => ({ user: { name: 'Coach' }, S: {} })
  const useStore = sel => (sel ? sel(snap()) : snap())
  useStore.getState = snap
  return { useStore }
})

const mounted = []
function mount(el) {
  const host = document.createElement('div')
  document.body.appendChild(host)
  const root = createRoot(host)
  mounted.push({ root, host })
  act(() => root.render(el))
  return host
}
afterEach(() => { act(() => { mounted.splice(0).forEach(({ root, host }) => { root.unmount(); host.remove() }) }) })
const labels = host => [...host.querySelectorAll('button')].map(b => b.textContent)

const PLAN = { opengym_plan: 1, unit: 'kg', week: {}, routines: [{ id: 'r1', name: 'A', ex: [{ id: 'squat', sets: 3, reps: 5 }] }], customEx: [] }

describe('New client', () => {
  it('checks a plan file: shape, routines, size', () => {
    expect(checkPlanFile(JSON.stringify(PLAN))).toEqual({ plan: PLAN, routines: 1 })
    expect(checkPlanFile('not json').error).toBe('That is not a plan file.')
    expect(checkPlanFile(JSON.stringify({ routines: [] })).error).toBe('That is not a plan file.')
    expect(checkPlanFile(JSON.stringify({ ...PLAN, routines: [] })).error).toBe('That plan has no routines.')
    expect(checkPlanFile('{}', PLAN_FILE_MAX + 1).error).toBe('That file is too big. A plan file is at most 1 MB.')
  })

  it('typing a client\'s name finds all of their routines', () => {
    const rs = [{ id: 1, name: 'Sam Day A' }, { id: 2, name: 'Push' }, { id: 3, name: 'sam day b' }, { id: 4, name: 'Samantha legs' }]
    expect(matchRoutines(rs, 'sam').map(r => r.id)).toEqual([1, 3, 4])
    expect(matchRoutines(rs, 'sam day').map(r => r.id)).toEqual([1, 3])
    expect(matchRoutines(rs, '').map(r => r.id)).toEqual([1, 2, 3, 4])
  })

  it('the ready-to-text message carries the name and the link', () => {
    expect(clientMessage('Sam', 'https://x.test/#/join?invite=AB')).toBe('Hi Sam! Your training plan is ready. Tap to get started: https://x.test/#/join?invite=AB. Pick a name and save with Face ID, no password. Tip: in Safari tap Share → Add to Home Screen.')
  })

  it('a client link is text first: Copy link on top, then Share and Copy message, the QR and print below', () => {
    const host = mount(<ClientResult name="Sam" link="https://x.test/#/join?invite=AB" code="AB" trainer close={() => {}} />)
    expect(labels(host)).toEqual(['Copy link', 'Share', 'Copy message', 'Print card', 'Done'])
    expect(host.querySelector('canvas')).toBeTruthy()
    expect(host.textContent).toContain('AB')
  })

  it('says so when there is no trainer step', () => {
    const host = mount(<ClientResult name="Sam" link="l" code="AB" trainer={false} close={() => {}} />)
    expect(host.textContent).toContain('You do not take private clients in this app yet')
  })

  it('a studio code: the QR and the print card first, "Train with" the trainer, the count', () => {
    const host = mount(<StudioResult link="https://x.test/#/join?invite=CD" code="CD" uses={3} maxUses={20} trainer close={() => {}} />)
    expect(host.textContent).toContain('Train with Coach')
    expect(host.textContent).toContain('Scan with your phone camera')
    expect(host.textContent).toContain('3 of 20 used')
    expect(labels(host)).toEqual(['Print card', 'Copy link', 'Done'])
  })
})
