// @vitest-environment happy-dom
//
// The door code card at the top of Check in (MJH Training fork): one card per gym the server says
// this account may see, above the membership cards; none when there is no code, when signed out
// or with trainers off. The code is never written into the profile. The code here is a fake.
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

globalThis.IS_REACT_ACT_ENVIRONMENT = true

const mocks = vi.hoisted(() => ({ S: null, user: null, config: null, api: null, update: null }))

vi.mock('../store/useStore.js', () => {
  const snap = () => ({ S: mocks.S, update: mocks.update, user: mocks.user, config: mocks.config })
  const useStore = selector => selector ? selector(snap()) : snap()
  useStore.getState = snap
  return { useStore }
})
vi.mock('../store/useUI.js', () => {
  const snap = () => ({ toast: () => {}, openSheet: () => ({ id: 's', close: () => {} }) })
  const useUI = selector => selector ? selector(snap()) : snap()
  useUI.getState = snap
  return { useUI }
})
vi.mock('../lib/api.js', () => ({ api: (...a) => mocks.api(...a) }))
vi.mock('react-router-dom', () => ({ useNavigate: () => () => {} }))
vi.mock('../sheets.jsx', () => ({ confirmSheet: () => {} }))
vi.mock('../lib/scan.js', () => ({ scanCode: async () => null, importCodeFromImage: async () => null, webScanner: async () => true, MODULE_MISSING: 'module-missing' }))
vi.mock('../components/CameraScan.jsx', () => ({ default: () => null }))
vi.mock('../components/QrCanvas.jsx', () => ({ default: ({ value }) => <i data-qr={value} /> }))

import CheckIn from './CheckIn.jsx'
import { forgetDoors } from '../lib/door-codes.js'

let host, root
beforeEach(() => {
  forgetDoors()
  mocks.S = { gymCards: [{ id: 'c1', label: 'FitZone', value: 'member-1', fmt: 'qrcode' }], lastGymCardId: 'c1' }
  mocks.user = { id: 'u_lea', name: 'Lea' }
  mocks.config = { trainers: { on: true, roles: { trainer: false, lead: false } } }
  mocks.update = vi.fn()
  mocks.api = vi.fn(async () => ({ doors: [] }))
  host = document.createElement('div'); document.body.appendChild(host); root = createRoot(host)
})
afterEach(() => { act(() => root.unmount()); host.remove() })

const mount = async () => {
  await act(async () => { root.render(<CheckIn />) })
  await act(async () => { await new Promise(r => setTimeout(r, 0)) })
}
const doors = () => [...host.querySelectorAll('.ci-door')]

describe('Check in: the door code card', () => {
  it('shows the gym, the code in big digits and the instruction, above the membership cards', async () => {
    mocks.api = vi.fn(async () => ({ doors: [{ gym: { id: 'g1', name: 'MJH Studio' }, code: '0000', note: 'then press Unlock', updated: 1 }] }))
    await mount()
    expect(mocks.api).toHaveBeenCalledWith('/api/sharing/doors')
    expect(doors()).toHaveLength(1)
    const d = doors()[0]
    expect(d.querySelector('.ci-door-t').textContent).toBe('Door code')
    expect(d.querySelector('.ci-door-g').textContent).toBe('MJH Studio')
    expect(d.querySelector('.ci-door-code').textContent).toBe('0000')
    expect(d.querySelector('.ci-door-note').textContent).toBe('then press Unlock')
    // Above the rail of saved cards.
    const all = [...host.querySelectorAll('.ci-doors, .ci-rail')]
    expect(all.map(el => el.className)).toEqual(['ci-doors', 'ci-rail'])
    expect(host.querySelector('[data-qr]').getAttribute('data-qr')).toBe('member-1')
    // Nothing of it reaches the profile that syncs and gets exported.
    expect(mocks.update).not.toHaveBeenCalled()
    expect(JSON.stringify(mocks.S)).not.toContain('0000')
    expect(JSON.stringify(mocks.S)).not.toContain('then press Unlock')
  })

  it('one card per gym, and none without an instruction line where there is none', async () => {
    mocks.api = vi.fn(async () => ({ doors: [
      { gym: { id: 'g1', name: 'MJH Studio' }, code: '0000', note: '' },
      { gym: { id: 'g2', name: 'Second' }, code: '000012345678', note: 'press #' },
    ] }))
    await mount()
    expect(doors().map(d => d.querySelector('.ci-door-g').textContent)).toEqual(['MJH Studio', 'Second'])
    expect(doors()[0].querySelector('.ci-door-note')).toBeNull()
    expect(doors()[1].querySelector('.ci-door-code').textContent).toBe('0000 1234 5678')
  })

  it('no card when no gym of theirs has a code', async () => {
    await mount()
    expect(mocks.api).toHaveBeenCalledTimes(1)
    expect(host.querySelector('.ci-doors')).toBeNull()
    expect(host.querySelectorAll('.ci-card')).toHaveLength(1)
  })

  it('no card, and no request, when signed out or with trainers off', async () => {
    mocks.user = null
    await mount()
    expect(mocks.api).not.toHaveBeenCalled()
    expect(host.querySelector('.ci-doors')).toBeNull()
    act(() => root.unmount()); root = createRoot(host)
    mocks.user = { id: 'u_lea' }; mocks.config = { trainers: { on: false } }
    await mount()
    expect(mocks.api).not.toHaveBeenCalled()
    expect(host.querySelector('.ci-doors')).toBeNull()
  })

  it('a refused fetch (unlinked since) shows nothing', async () => {
    mocks.api = vi.fn(async () => { throw Object.assign(new Error('gone'), { status: 404 }) })
    await mount()
    expect(host.querySelector('.ci-doors')).toBeNull()
  })
})
