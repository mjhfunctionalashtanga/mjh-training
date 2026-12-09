// @vitest-environment happy-dom
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

globalThis.IS_REACT_ACT_ENVIRONMENT = true

/* Settings → The Yoga Club: the consent screen after a first sign-in (prefilled with the gym's
   defaults, the member's own changes are what is sent), a paused connection said plainly, and
   Disconnect theyoga.club behind a confirm. */
const mocks = vi.hoisted(() => ({ status: null, toasts: [], navs: [], confirms: [], S: { lang: 'en' }, updates: [] }))
vi.mock('../store/useStore.js', () => {
  const snap = () => ({ S: mocks.S, config: { tyc: { label: 'The Yoga Club', messages: true } },
    update: fn => { const S = { ...mocks.S }; fn(S); mocks.updates.push(S); mocks.S = S } })
  const useStore = selector => selector ? selector(snap()) : snap()
  useStore.getState = snap
  return { useStore }
})
vi.mock('../store/useUI.js', () => {
  const snap = () => ({ toast: m => mocks.toasts.push(m), openSheet: () => ({}) })
  const useUI = selector => selector ? selector(snap()) : snap()
  useUI.getState = snap
  return { useUI }
})
vi.mock('react-router-dom', () => ({ useNavigate: () => to => mocks.navs.push(to), useLocation: () => ({ search: '' }) }))
vi.mock('../sheets.jsx', () => ({ confirmSheet: o => mocks.confirms.push(o) }))
vi.mock('../lib/api.js', () => ({ api: vi.fn() }))
vi.mock('../lib/tyc.ts', async orig => ({
  ...(await orig()),
  tycStatus: vi.fn(async () => mocks.status),
  tycConnect: vi.fn(async () => ({ ok: true, status: 'active' })),
  tycDecline: vi.fn(async () => ({ ok: true })),
  tycDisconnect: vi.fn(async () => ({ ok: true, revoked: true })),
  startTycSignIn: vi.fn(),
}))

import TycPage from './TycPage.jsx'
import { tycConnect, tycDisconnect } from '../lib/tyc.ts'

const DEFAULTS = { metrics: 'view', workouts: 'view', plans: 'suggest', bodyweight: 'view', measurements: 'off', photos: 'off', notes: 'off', nutrition: 'off' }
const CONSENT = { kind: 'trainer', v: 1, hash: 'h', text: 'The words.' }
const linked = over => ({ linked: true, label: 'The Yoga Club', pass: true, reconnect: false, messages: true, connection: null, connect: null, ...over })

const mounted = []
async function mount(el) {
  const host = document.createElement('div')
  document.body.appendChild(host)
  const root = createRoot(host)
  mounted.push({ root, host })
  await act(async () => { root.render(el) })
  await act(async () => {})
  return host
}
const button = (host, text) => [...host.querySelectorAll('button')].find(b => b.textContent.includes(text))

beforeEach(() => { mocks.toasts.length = 0; mocks.navs.length = 0; mocks.confirms.length = 0; mocks.updates.length = 0; mocks.S = { lang: 'en' }; vi.clearAllMocks() })
afterEach(() => { act(() => { mounted.splice(0).forEach(({ root, host }) => { root.unmount(); host.remove() }) }) })

describe('TycPage', () => {
  it('first sign-in: the consent screen, prefilled, and Connect sends what the member picked', async () => {
    mocks.status = linked({ connect: {
      trainer: { id: 'u_m', name: 'Michael' }, gym: { id: 'g', name: 'The Yoga Club', contact: 'hello@theyoga.club', leads: [] },
      leadMode: 'none', defaults: DEFAULTS, leadDefaults: null, consent: CONSENT
    } })
    const page = await mount(<TycPage />)
    expect(page.textContent).toContain('Connect with Michael?')
    expect(page.textContent).toContain('Your Training Pass connects you with Michael.')
    expect(page.textContent).toContain('Responsible: hello@theyoga.club')
    expect(page.textContent).toContain('The words.')
    await act(async () => { button(page, 'Connect').click() })
    expect(tycConnect).toHaveBeenCalledWith({ scopes: DEFAULTS, leadScopes: null, consent: CONSENT, lang: 'en' })
    expect(mocks.toasts[0]).toBe('Connected. Michael sees what you picked.')
  })

  it('a paused connection says so, and Messages and Disconnect are there', async () => {
    mocks.status = linked({ pass: false, connection: { id: 'gr', status: 'active', paused: 'pass-ended', trainer: { id: 'u_m', name: 'Michael' } } })
    const page = await mount(<TycPage />)
    expect(page.textContent).toContain('Paused: your Training Pass could not be confirmed.')
    expect(page.textContent).toContain('Not active')
    act(() => button(page, 'Messages').click())
    expect(mocks.navs).toContain('/settings/tyc-messages')
    act(() => button(page, 'Disconnect theyoga.club').click())
    expect(mocks.confirms[0].title).toBe('Disconnect theyoga.club?')
    expect(mocks.confirms[0].message).toContain('Users, Profile, Application Passwords')
    await act(async () => { await mocks.confirms[0].onConfirm() })
    expect(tycDisconnect).toHaveBeenCalled()
  })

  it('not linked: says so, nothing else', async () => {
    mocks.status = { linked: false, label: 'The Yoga Club' }
    const page = await mount(<TycPage />)
    expect(page.textContent).toContain('This profile is not linked to The Yoga Club.')
    expect(button(page, 'Disconnect')).toBeUndefined()
  })

  it('a reconnect: the sign-in button, no Messages', async () => {
    mocks.status = linked({ reconnect: true, messages: false, connection: { id: 'gr', status: 'active', paused: 'pass-ended', trainer: { id: 'u_m', name: 'Michael' } } })
    const page = await mount(<TycPage />)
    expect(button(page, 'Sign in with The Yoga Club')).toBeTruthy()
    expect(button(page, 'Messages')).toBeUndefined()
  })

  it('practice calendar: no switch unless the server offers it', async () => {
    mocks.status = linked({})
    const host = await mount(<TycPage />)
    expect(host.textContent).not.toContain('practice calendar')
  })

  it('practice calendar: off by default, and the switch saves tycPractice in the profile', async () => {
    mocks.status = linked({ practice: true })
    const host = await mount(<TycPage />)
    expect(host.textContent).toContain('Show my training on my practice calendar at The Yoga Club')
    const sw = host.querySelector('button[role="switch"]')
    expect(sw.getAttribute('aria-checked')).toBe('false')
    await act(async () => { sw.click() })
    expect(mocks.updates.at(-1).tycPractice).toBe(true)
  })
})
