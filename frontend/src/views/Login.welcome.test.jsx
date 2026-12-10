// @vitest-environment happy-dom
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import Login from './Login.jsx'

globalThis.IS_REACT_ACT_ENVIRONMENT = true

/* A trainer's link (#/join?invite=CODE, lib/welcome.js): the sign-in screen opens sign-up at once
   with the code filled in, on the passkey and the password form alike; the code goes to the
   server even before the config says the instance needs one; a used link says so plainly. */
const mocks = vi.hoisted(() => {
  const state = { config: null, sheets: [], toasts: [], user: null }
  state.setUser = null
  state.snapshot = () => ({
    config: state.config, S: {}, user: state.user,
    setUser: state.setUser, adoptProfile: vi.fn(), setGuest: vi.fn(), loadConfig: vi.fn(async () => state.config),
    pushState: vi.fn(async () => {}), pullState: vi.fn(async () => {}), update: vi.fn(), refreshConfig: vi.fn(async () => state.config),
  })
  return state
})
vi.mock('../store/useStore.js', () => {
  const useStore = selector => selector ? selector(mocks.snapshot()) : mocks.snapshot()
  useStore.getState = mocks.snapshot
  return { useStore, hasData: () => false }
})
vi.mock('../store/useUI.js', () => {
  const snap = () => ({ toast: m => mocks.toasts.push(m), openSheet: render => { mocks.sheets.push(render); return {} } })
  const useUI = selector => selector ? selector(snap()) : snap()
  useUI.getState = snap
  return { useUI }
})
const api = vi.hoisted(() => ({
  passkeyRegister: vi.fn(), passwordRegister: vi.fn(), welcomeGet: vi.fn(), welcomeDone: vi.fn(),
}))
vi.mock('../lib/api.js', () => ({
  webauthnOK: () => true, passkeyLogin: vi.fn(), passkeyRegister: api.passkeyRegister, BIO: 'your fingerprint', bio: () => 'your fingerprint',
  passkeyError: (e, f) => f, api: vi.fn(), passkeyAssertion: vi.fn(), passwordLogin: vi.fn(), passwordRegister: api.passwordRegister, passwordResetRedeem: vi.fn(),
  welcomeGet: api.welcomeGet, welcomeDone: api.welcomeDone,
}))
vi.mock('../lib/demo.js', () => ({ DEMO: false, REPO: 'https://example.invalid' }))
vi.mock('../sheets.jsx', () => ({ askAddDeviceData: vi.fn(), confirmSheet: vi.fn() }))
const navs = vi.hoisted(() => [])
vi.mock('../lib/nav.js', () => ({ nav: (to, o) => navs.push(to), setNav: vi.fn() }))

const mounted = []
function mount(el) {
  const host = document.createElement('div')
  document.body.appendChild(host)
  const root = createRoot(host)
  mounted.push({ root, host })
  act(() => root.render(el))
  return host
}
const button = (host, text) => [...host.querySelectorAll('button')].find(b => b.textContent === text)
const setValue = (input, v) => {
  const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set
  act(() => { set.call(input, v); input.dispatchEvent(new Event('input', { bubbles: true })) })
}
const flush = () => act(async () => { for (let i = 0; i < 10; i++) await Promise.resolve() })

beforeEach(() => {
  mocks.config = { invite_only: true, password_login: true }
  mocks.sheets.length = 0; mocks.toasts.length = 0; navs.length = 0
  mocks.user = null
  mocks.setUser = vi.fn(u => { mocks.user = u })
  Object.values(api).forEach(f => f.mockReset())
  location.hash = ''
})
afterEach(() => { act(() => { mounted.splice(0).forEach(({ root, host }) => { root.unmount(); host.remove() }) }); location.hash = '' })

describe('Login opened from a trainer\'s link', () => {
  it('without a link nothing opens by itself', () => {
    mount(<Login />)
    expect(mocks.sheets).toHaveLength(0)
  })

  it('opens sign-up when the link is pasted into a tab already on this screen (only the hash changes)', () => {
    mount(<Login />)
    expect(mocks.sheets).toHaveLength(0)
    act(() => { location.hash = '#/join?invite=CD34'; window.dispatchEvent(new HashChangeEvent('hashchange')) })
    expect(mocks.sheets).toHaveLength(1)
    const sheet = mount(mocks.sheets[0](() => {}))
    expect(sheet.querySelector('input[placeholder="Invite code"]').value).toBe('CD34')
  })

  it('Create new profile without a link opens an empty code field', () => {
    const host = mount(<Login />)
    act(() => { button(host, 'Create new profile').click() })
    const sheet = mount(mocks.sheets[0](() => {}))
    expect(sheet.querySelector('input[placeholder="Invite code"]').value).toBe('')
  })

  it('opens sign-up with the code filled in, and sends it with the passkey', async () => {
    location.hash = '#/join?invite=ab12cd34ef56ab78.'
    mount(<Login />)
    expect(mocks.sheets).toHaveLength(1)
    const sheet = mount(mocks.sheets[0](() => {}))
    expect(sheet.querySelector('input[placeholder="Invite code"]').value).toBe('AB12CD34EF56AB78')
    // The name field stays empty: the trainer's label for the client is never part of the link.
    expect(sheet.querySelector('input[placeholder="Your name"]').value).toBe('')
    setValue(sheet.querySelector('input[placeholder="Your name"]'), 'Sam')
    api.passkeyRegister.mockResolvedValue({ id: 'u1', name: 'Sam' })
    await act(async () => { button(sheet, 'Create passkey').click() })
    await flush()
    expect(api.passkeyRegister).toHaveBeenCalledWith('Sam', 'AB12CD34EF56AB78')
    // Signed up: the join address is left for Home.
    expect(navs).toContain('/home')
  })

  it('sends the code even before the config says invites are needed', async () => {
    mocks.config = null
    location.hash = '#/join?invite=AB12'
    mount(<Login />)
    const sheet = mount(mocks.sheets[0](() => {}))
    expect(sheet.querySelector('input[placeholder="Invite code"]')).toBeNull()
    setValue(sheet.querySelector('input[placeholder="Your name"]'), 'Sam')
    api.passkeyRegister.mockResolvedValue({ id: 'u1', name: 'Sam' })
    await act(async () => { button(sheet, 'Create passkey').click() })
    expect(api.passkeyRegister).toHaveBeenCalledWith('Sam', 'AB12')
  })

  it('the password form has the same code, and a used link says to sign in instead', async () => {
    location.hash = '#/join?invite=AB12CD'
    mount(<Login />)
    const sheet = mount(mocks.sheets[0](() => {}))
    act(() => button(sheet, 'Password').click())
    expect(sheet.querySelector('input[placeholder="Invite code"]').value).toBe('AB12CD')
    setValue(sheet.querySelector('input[placeholder="Your name"]'), 'Sam')
    setValue(sheet.querySelector('input[placeholder="Password"]'), 'correct horse battery staple')
    setValue(sheet.querySelector('input[placeholder="Repeat the password"]'), 'correct horse battery staple')
    api.passwordRegister.mockRejectedValue(Object.assign(new Error('x'), { status: 403, data: { code: 'invite' } }))
    await act(async () => { sheet.querySelector('form').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })) })
    await flush()
    expect(api.passwordRegister).toHaveBeenCalledWith('Sam', 'correct horse battery staple', 'AB12CD', '')
    expect(sheet.querySelector('[role="alert"]').textContent).toBe('This link was already used. If that was you, sign in instead.')
  })

  it('after sign-up the plan is imported once, then the trainer page opens with the code', async () => {
    location.hash = '#/join?invite=AB12CD'
    mount(<Login />)
    const sheet = mount(mocks.sheets[0](() => {}))
    setValue(sheet.querySelector('input[placeholder="Your name"]'), 'Sam')
    api.passkeyRegister.mockResolvedValue({ id: 'u9', name: 'Sam', welcome: true })
    api.welcomeGet.mockResolvedValue({ welcome: { kind: 'client', from: 'Coach', trainerCode: 'TR-ABCDE-FGHJK', plan: {
      opengym_plan: 1, unit: 'kg', week: {}, routines: [{ id: 'r1', name: 'Day A', ex: [{ id: 'squat', sets: 3, reps: 5 }] }], customEx: [] } } })
    api.welcomeDone.mockResolvedValue({ ok: true })
    await act(async () => { button(sheet, 'Create passkey').click() })
    await flush()
    expect(api.welcomeGet).toHaveBeenCalledTimes(1)
    expect(api.welcomeDone).toHaveBeenCalledTimes(1)
    expect(mocks.toasts).toContain('Your plan from Coach is in your Plan tab')
    expect(navs).toContain('/settings/trainer?code=TR-ABCDE-FGHJK')
  })
})
