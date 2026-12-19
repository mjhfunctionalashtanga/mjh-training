// @vitest-environment happy-dom
// Joining a live session (#/together/<code>, and the old #/partner/<code> links): a preview joins
// nothing; they say where they are ("I'm here in the studio" or "I'm at home"), the screen says what
// that means, and only the tap asks to join. The host lets them in; this screen waits for it on the
// session's long poll. From home the trainer on this phone picks it up.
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
async function mount(code, props = {}, base = 'together', query = '') {
  host = document.createElement('div')
  document.body.appendChild(host)
  root = createRoot(host)
  await act(async () => {
    root.render(<MemoryRouter initialEntries={[`/${base}/${code}${query}`]}><Routes>
      <Route path="/together/:code" element={<TogetherJoin {...props} />} />
      <Route path="/partner/:code" element={<TogetherJoin defaultWhere="studio" {...props} />} />
    </Routes></MemoryRouter>)
  })
  await act(async () => { await Promise.resolve() })
}
const settle = () => act(async () => { for (let i = 0; i < 5; i++) await Promise.resolve() })
const click = async sel => { await act(async () => { host.querySelector(sel).click() }); await settle() }
const bodies = () => api.mock.calls.filter(([, o]) => o?.body).map(([p, o]) => [p, JSON.parse(o.body)])

beforeEach(() => { api.mockReset(); localStorage.clear(); document.body.innerHTML = ''; useStore.setState({ user: { id: 'u2', name: 'Lea' } }) })
afterEach(async () => { await act(async () => root.unmount()) })

describe('joining a live session from home', () => {
  it('says whose session and what everyone sees; joins only on the tap; the trainer picks it up', async () => {
    api.mockResolvedValueOnce({ ok: true, joined: false, host: 'Michael' }).mockResolvedValueOnce({ ok: true, joined: true, id: 'ts_AAAAAAAAAAAAAAAA', you: 'r1', host: 'Michael' })
    await mount('abc-234', { canTrain: true })
    expect(bodies()).toEqual([['/api/together/join', { code: 'ABC234' }]])
    // Where first: no consent line and no Join until they say.
    expect(host.querySelector('[data-consent]')).toBeNull()
    expect(host.querySelector('[data-join]').disabled).toBe(true)
    await click('[data-join-where-pick="home"]')
    expect(host.querySelector('[data-consent]').textContent).toBe('Your first name, your set stats, your live count and your heart rate show to everyone in Michael’s session until it ends. Your own phone runs your own machine.')
    expect(localStorage.getItem('mjh_together_joined_v1:u2')).toBeNull()
    await click('[data-join]')
    expect(bodies()[1]).toEqual(['/api/together/join', { code: 'ABC234', confirm: true, where: 'home' }])
    expect(host.querySelector('[data-joined]')).not.toBeNull()
    expect(JSON.parse(localStorage.getItem('mjh_together_joined_v1:u2'))).toMatchObject({ id: 'ts_AAAAAAAAAAAAAAAA', role: 'remote' })
    expect(host.querySelector('[data-open-trainer]')).not.toBeNull()
  })

  it('the host has not let them in yet: it says so, and keeps the session for the trainer to wait on', async () => {
    api.mockResolvedValueOnce({ ok: true, joined: false, host: 'Michael' }).mockResolvedValueOnce({ ok: true, joined: false, waiting: true, id: 'ts_AAAAAAAAAAAAAAAA', host: 'Michael' })
    api.mockReturnValue(new Promise(() => {})) // the long poll waits
    await mount('ABC234', { canTrain: true })
    await click('[data-join-where-pick="home"]')
    await click('[data-join]')
    expect(host.querySelector('[data-waiting]').textContent).toContain('Waiting for Michael to let you in.')
    expect(host.querySelector('[data-joined]')).toBeNull()
    expect(JSON.parse(localStorage.getItem('mjh_together_joined_v1:u2'))).toMatchObject({ id: 'ts_AAAAAAAAAAAAAAAA', role: 'remote', code: 'ABC234' })
  })

  it('here in the studio: what it means, then it waits for Let in on the session itself, and needs no trainer', async () => {
    const SID = 'ts_AAAAAAAAAAAAAAAA'
    let held = null
    api.mockImplementation(async (p, o) => {
      if (p === '/api/together/join') return JSON.parse(o.body).confirm ? { ok: true, joined: false, waiting: true, where: 'studio', id: SID, host: 'Michael' } : { ok: true, joined: false, host: 'Michael' }
      if (p.startsWith(`/api/together/sessions/${SID}`)) {
        if (p.includes('since=')) return new Promise(res => { held = res })
        return { id: SID, rev: 1, role: 'waiting', where: 'studio', host: 'Michael', people: [], order: [], live: {}, board: [] }
      }
      throw new Error('unexpected ' + p)
    })
    await mount('ABC234', { canTrain: false })
    await click('[data-join-where-pick="studio"]')
    expect(host.querySelector('[data-consent]').textContent).toBe('Your sets on Michael’s screen will be saved to your history until this session ends.')
    await click('[data-join]')
    expect(bodies()[1]).toEqual(['/api/together/join', { code: 'ABC234', confirm: true, where: 'studio' }])
    expect(host.querySelector('[data-waiting="studio"]').textContent).toBe('Waiting for Michael to let you in.')
    expect(JSON.parse(localStorage.getItem('mjh_together_joined_v1:u2'))).toMatchObject({ id: SID, where: 'studio' })
    // It waits on the session's long poll, not by asking to join again.
    await settle()
    expect(api.mock.calls.filter(([p]) => p === '/api/together/join')).toHaveLength(2)
    expect(api.mock.calls.some(([p]) => p.includes('since=1'))).toBe(true)
    // "Let in": the same screen says so. A studio joiner needs no trainer on this phone.
    await act(async () => { held({ id: SID, rev: 2, role: 'studio', you: null, host: 'Michael', people: [], order: [], live: {}, board: [] }) })
    await settle()
    expect(host.querySelector('[data-joined="studio"]').textContent).toBe('You are in. Train on Michael’s screen; your sets land in your history.')
    expect(host.querySelector('[data-no-trainer]')).toBeNull()
    expect(host.querySelector('[data-open-trainer]')).toBeNull()
  })

  it('"Not now" while waiting: it says so, and Ask again asks with the same place', async () => {
    const SID = 'ts_AAAAAAAAAAAAAAAA'
    let held = null
    api.mockImplementation(async (p, o) => {
      if (p === '/api/together/join') return JSON.parse(o.body).confirm ? { ok: true, joined: false, waiting: true, where: 'studio', id: SID, host: 'Michael' } : { ok: true, joined: false, host: 'Michael' }
      if (p.includes('since=')) return new Promise(res => { held = res })
      return { id: SID, rev: 1, role: 'waiting', host: 'Michael', people: [], order: [], live: {}, board: [] }
    })
    await mount('ABC234')
    await click('[data-join-where-pick="studio"]')
    await click('[data-join]')
    await settle()
    await act(async () => { held({ id: SID, rev: 2, role: 'declined', host: 'Michael', people: [], order: [], live: {}, board: [] }) })
    await settle()
    expect(host.querySelector('[data-declined]').textContent).toBe('Michael said not now.')
    await click('[data-ask-again]')
    expect(bodies().at(-1)).toEqual(['/api/together/join', { code: 'ABC234', confirm: true, where: 'studio' }])
  })

  it('the trainer\'s join QR (?where=studio, owner 2026-12-18): "here in the studio" picked; then it waits for the host to let them in', async () => {
    const SID = 'ts_AAAAAAAAAAAAAAAA'
    let held = null
    api.mockImplementation(async (p, o) => {
      if (p === '/api/together/join') return JSON.parse(o.body).confirm ? { ok: true, joined: false, waiting: true, where: 'studio', id: SID, host: 'Michael' } : { ok: true, joined: false, host: 'Michael' }
      if (p.startsWith(`/api/together/sessions/${SID}`)) {
        if (p.includes('since=')) return new Promise(res => { held = res })
        return { id: SID, rev: 1, role: 'waiting', where: 'studio', host: 'Michael', people: [], order: [], live: {}, board: [] }
      }
      throw new Error('unexpected ' + p)
    })
    await mount('ABC234', { canTrain: false }, 'together', '?where=studio')
    expect(host.querySelector('[data-join-where]').dataset.joinWhere).toBe('studio')
    await click('[data-join]')
    expect(bodies()[1]).toEqual(['/api/together/join', { code: 'ABC234', confirm: true, where: 'studio' }])
    expect(host.querySelector('[data-waiting="studio"]').textContent).toBe('Waiting for Michael to let you in.')
    await settle()
    await act(async () => { held({ id: SID, rev: 2, role: 'studio', you: null, host: 'Michael', people: [], order: [], live: {}, board: [] }) })
    await settle()
    expect(host.querySelector('[data-joined="studio"]')).not.toBeNull()
  })

  it('the old partner link (#/partner/<code>) is the same join, with "here in the studio" picked', async () => {
    api.mockResolvedValueOnce({ ok: true, joined: false, host: 'Michael' }).mockResolvedValueOnce({ ok: true, joined: true, where: 'studio', id: 'ts_AAAAAAAAAAAAAAAA', host: 'Michael' })
    await mount('k7m2qx', {}, 'partner')
    expect(bodies()).toEqual([['/api/together/join', { code: 'K7M2QX' }]])
    expect(host.querySelector('[data-join-where]').dataset.joinWhere).toBe('studio')
    expect(host.querySelector('[data-consent]').textContent).toContain('saved to your history')
    await click('[data-join]')
    expect(bodies()[1]).toEqual(['/api/together/join', { code: 'K7M2QX', confirm: true, where: 'studio' }])
    expect(host.querySelector('[data-joined="studio"]')).not.toBeNull()
    expect(api.mock.calls.some(([p]) => p.includes('/api/partner/'))).toBe(false)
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
