// @vitest-environment happy-dom
// Joining a partner session from one's own phone: a preview joins nothing; only the tap joins.
import { act } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createRoot } from 'react-dom/client'
import { MemoryRouter, Route, Routes } from 'react-router-dom'

vi.mock('../lib/api.js', () => ({ api: vi.fn() }))
const { api } = await import('../lib/api.js')
const { default: PartnerJoin } = await import('./PartnerJoin.jsx')

globalThis.IS_REACT_ACT_ENVIRONMENT = true
let host, root
async function mount(code) {
  host = document.createElement('div')
  document.body.appendChild(host)
  root = createRoot(host)
  await act(async () => {
    root.render(<MemoryRouter initialEntries={[`/partner/${code}`]}><Routes><Route path="/partner/:code" element={<PartnerJoin />} /></Routes></MemoryRouter>)
  })
  await act(async () => { await Promise.resolve() })
}
const bodies = () => api.mock.calls.map(([, o]) => JSON.parse(o.body))

beforeEach(() => { api.mockReset(); document.body.innerHTML = '' })
afterEach(async () => { await act(async () => root.unmount()) })

describe('joining a partner session', () => {
  it('shows whose session and what joining means; joins only on the tap', async () => {
    api.mockResolvedValueOnce({ ok: true, joined: false, host: 'Michael' }).mockResolvedValueOnce({ ok: true, joined: true, host: 'Michael' })
    await mount('k7m2qx')
    expect(bodies()).toEqual([{ code: 'K7M2QX' }])
    expect(host.querySelector('[data-consent]').textContent).toBe('Your sets on Michael’s screen will be saved to your history until this session ends.')
    await act(async () => { host.querySelector('[data-join]').click() })
    await act(async () => { await Promise.resolve() })
    expect(bodies()[1]).toEqual({ code: 'K7M2QX', confirm: true })
    expect(host.querySelector('[data-joined]')).not.toBeNull()
  })

  it('a wrong code, a full session or one\'s own: a plain line, no Join button', async () => {
    for (const [code, words] of [['no-session', 'That code did not work'], ['full', 'This session is full.'], ['self', 'This is your own session.']]) {
      api.mockRejectedValueOnce(Object.assign(new Error('x'), { status: 400, data: { code } }))
      await mount('ABCDEF')
      expect(host.querySelector('[data-join-error]').textContent).toContain(words)
      expect(host.querySelector('[data-join]')).toBeNull()
      await act(async () => root.unmount())
      root = createRoot(document.createElement('div'))
    }
  })
})
