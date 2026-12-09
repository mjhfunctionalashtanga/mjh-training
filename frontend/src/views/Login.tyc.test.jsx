// @vitest-environment happy-dom
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import Login from './Login.jsx'

globalThis.IS_REACT_ACT_ENVIRONMENT = true

/* "Sign in with The Yoga Club" (TYC_SIGNIN): there only when the server offers it, first on the
   screen, and the passkey path (the admin's way in) stays exactly where it was. */
const mocks = vi.hoisted(() => {
  const state = { config: null }
  state.snapshot = () => ({
    config: state.config, S: {},
    setUser: vi.fn(), adoptProfile: vi.fn(), setGuest: vi.fn(), loadConfig: vi.fn(async () => state.config),
    pushState: vi.fn(), pullState: vi.fn(),
  })
  return state
})
vi.mock('../store/useStore.js', () => {
  const useStore = selector => selector ? selector(mocks.snapshot()) : mocks.snapshot()
  useStore.getState = mocks.snapshot
  return { useStore, hasData: () => false }
})
vi.mock('../store/useUI.js', () => {
  const snap = () => ({ toast: vi.fn(), openSheet: () => ({}) })
  const useUI = selector => selector ? selector(snap()) : snap()
  useUI.getState = snap
  return { useUI }
})
vi.mock('../lib/api.js', () => ({
  webauthnOK: () => true, passkeyLogin: vi.fn(), passkeyRegister: vi.fn(), BIO: 'your fingerprint', bio: () => 'your fingerprint',
  api: vi.fn(), passkeyAssertion: vi.fn(), passwordLogin: vi.fn(), passwordRegister: vi.fn(), passwordResetRedeem: vi.fn(),
}))
vi.mock('../lib/tyc.ts', async orig => ({ ...(await orig()), startTycSignIn: vi.fn() }))
vi.mock('../lib/demo.js', () => ({ DEMO: false, REPO: 'https://example.invalid' }))
vi.mock('../sheets.jsx', () => ({ askAddDeviceData: vi.fn(), confirmSheet: vi.fn() }))

const mounted = []
function mount(el) {
  const host = document.createElement('div')
  document.body.appendChild(host)
  const root = createRoot(host)
  mounted.push({ root, host })
  act(() => root.render(el))
  return host
}
const buttons = host => [...host.querySelectorAll('button:not(.lang-chip)')].map(b => b.textContent)
const button = (host, text) => [...host.querySelectorAll('button')].find(b => b.textContent === text)

beforeEach(() => { mocks.config = null })
afterEach(() => { act(() => { mounted.splice(0).forEach(({ root, host }) => { root.unmount(); host.remove() }) }) })

import { startTycSignIn, takeTycReturn } from '../lib/tyc.ts'

describe('Login with The Yoga Club', () => {
  it('off: no button, the screen as upstream', () => {
    const page = mount(<Login />)
    expect(buttons(page).some(b => /Yoga Club/.test(b))).toBe(false)
    expect(buttons(page)[0]).toBe('Sign in with passkey')
  })

  it('on: the button comes first, the passkey path is untouched, and a tap leaves for it', () => {
    mocks.config = { tyc: { label: 'The Yoga Club' } }
    const page = mount(<Login />)
    const all = buttons(page)
    expect(all[0]).toBe('Sign in with The Yoga Club')
    expect(all).toContain('Sign in with passkey')
    expect(all).toContain('Create new profile')
    act(() => button(page, 'Sign in with The Yoga Club').click())
    expect(startTycSignIn).toHaveBeenCalled()
    expect(buttons(page)[0]).toBe('Off to The Yoga Club…')
    expect(buttons(page)).toContain('Sign in with passkey')
  })

  it('says why a sign-in was refused: no Training Pass', () => {
    mocks.config = { tyc: { label: 'The Yoga Club' } }
    takeTycReturn({ search: '?tyc-error=no-pass', pathname: '/', hash: '#/' }, { state: null, replaceState: () => {} })
    const page = mount(<Login />)
    expect(page.querySelector('[role="alert"]').textContent).toMatch(/Training Pass members of The Yoga Club/)
  })
})
