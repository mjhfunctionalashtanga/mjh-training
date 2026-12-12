// @vitest-environment happy-dom
// Joining a live together session from home (#/together/<code>): a preview joins nothing and says
// what the others will see; only the tap joins, and then the trainer on this phone picks it up.
import { act } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createRoot } from 'react-dom/client'
import { MemoryRouter, Route, Routes } from 'react-router-dom'

vi.mock('../lib/api.js', () => ({ api: vi.fn() }))
const { api } = await import('../lib/api.js')
const { useStore } = await import('../store/useStore.js')
const { default: TogetherJoin } = await import('./TogetherJoin.jsx')

globalThis.IS_REACT_ACT_ENVIRONMENT = true
let host, root
async function mount(code, props = {}) {
  host = document.createElement('div')
  document.body.appendChild(host)
  root = createRoot(host)
  await act(async () => {
    root.render(<MemoryRouter initialEntries={[`/together/${code}`]}><Routes><Route path="/together/:code" element={<TogetherJoin {...props} />} /></Routes></MemoryRouter>)
  })
  await act(async () => { await Promise.resolve() })
}
const bodies = () => api.mock.calls.map(([p, o]) => [p, JSON.parse(o.body)])

beforeEach(() => { api.mockReset(); localStorage.clear(); document.body.innerHTML = ''; useStore.setState({ user: { id: 'u2', name: 'Lea' } }) })
afterEach(async () => { await act(async () => root.unmount()) })

describe('joining a live session from home', () => {
  it('says whose session and what everyone sees; joins only on the tap; the trainer picks it up', async () => {
    api.mockResolvedValueOnce({ ok: true, joined: false, host: 'Michael' }).mockResolvedValueOnce({ ok: true, joined: true, id: 'ts_AAAAAAAAAAAAAAAA', you: 'r1', host: 'Michael' })
    await mount('abc-234', { canTrain: true })
    expect(bodies()).toEqual([['/api/together/join', { code: 'ABC234' }]])
    expect(host.querySelector('[data-consent]').textContent).toBe('Your first name, your sets and your live count show to everyone in Michael’s session until it ends. Your own phone runs your own machine.')
    expect(localStorage.getItem('mjh_together_joined_v1:u2')).toBeNull()
    await act(async () => { host.querySelector('[data-join]').click() })
    await act(async () => { await Promise.resolve() })
    expect(bodies()[1]).toEqual(['/api/together/join', { code: 'ABC234', confirm: true }])
    expect(host.querySelector('[data-joined]')).not.toBeNull()
    expect(JSON.parse(localStorage.getItem('mjh_together_joined_v1:u2'))).toMatchObject({ id: 'ts_AAAAAAAAAAAAAAAA', role: 'remote' })
    expect(host.querySelector('[data-open-trainer]')).not.toBeNull()
  })

  it('the host has not let them in yet: it says so, and keeps the session for the trainer to wait on', async () => {
    api.mockResolvedValueOnce({ ok: true, joined: false, host: 'Michael' }).mockResolvedValueOnce({ ok: true, joined: false, waiting: true, id: 'ts_AAAAAAAAAAAAAAAA', host: 'Michael' })
    await mount('ABC234', { canTrain: true })
    await act(async () => { host.querySelector('[data-join]').click() })
    await act(async () => { await Promise.resolve() })
    expect(host.querySelector('[data-waiting]').textContent).toContain('Waiting for Michael to let you in.')
    expect(host.querySelector('[data-joined]')).toBeNull()
    expect(JSON.parse(localStorage.getItem('mjh_together_joined_v1:u2'))).toMatchObject({ id: 'ts_AAAAAAAAAAAAAAAA', role: 'remote', code: 'ABC234' })
  })

  it('a phone that cannot run the trainer says so instead of offering it', async () => {
    api.mockResolvedValueOnce({ ok: true, joined: true, id: 'ts_AAAAAAAAAAAAAAAA', host: 'Michael' })
    await mount('ABC234', { canTrain: false })
    expect(host.querySelector('[data-open-trainer]')).toBeNull()
    expect(host.querySelector('[data-no-trainer]').textContent).toContain('Ask Michael to switch on the Vitruvian')
  })

  it('a wrong code or a full session: a plain line, no Join button, nothing kept', async () => {
    for (const [code, words] of [['no-session', 'That code did not work'], ['full', 'This session is full.']]) {
      api.mockRejectedValueOnce(Object.assign(new Error('x'), { status: 404, data: { code } }))
      await mount('ABCDEF')
      expect(host.querySelector('[data-join-error]').textContent).toContain(words)
      expect(host.querySelector('[data-join]')).toBeNull()
      expect(localStorage.getItem('mjh_together_joined_v1:u2')).toBeNull()
      await act(async () => root.unmount())
      root = createRoot(document.createElement('div'))
    }
  })
})
