// @vitest-environment happy-dom
//
// The door code sheet (TrainerSheets.jsx DoorCodeSheet), the one place the code gets in: it loads
// what is set, saves the digits as typed, and removes after a confirm. The code here is a fake.
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

globalThis.IS_REACT_ACT_ENVIRONMENT = true

const mocks = vi.hoisted(() => ({ get: null, set: null, remove: null, toast: null, confirm: null }))
vi.mock('../lib/trainer-api.js', async orig => ({
  ...(await orig()),
  getGymDoor: (...a) => mocks.get(...a),
  setGymDoor: (...a) => mocks.set(...a),
  removeGymDoor: (...a) => mocks.remove(...a),
}))
vi.mock('../sheets.jsx', () => ({ confirmSheet: o => mocks.confirm(o) }))
vi.mock('../store/useUI.js', () => {
  const snap = () => ({ toast: (...a) => mocks.toast(...a), openSheet: () => ({}) })
  const useUI = selector => selector ? selector(snap()) : snap()
  useUI.getState = snap
  return { useUI }
})

import { DoorCodeSheet } from './TrainerSheets.jsx'

let host, root, close, done
beforeEach(() => {
  mocks.get = vi.fn(async () => ({ door: null, canSet: true }))
  mocks.set = vi.fn(async () => ({ ok: true }))
  mocks.remove = vi.fn(async () => ({ ok: true, door: null }))
  mocks.toast = vi.fn()
  mocks.confirm = vi.fn(o => o.onConfirm())
  close = vi.fn(); done = vi.fn()
  host = document.createElement('div'); document.body.appendChild(host); root = createRoot(host)
})
afterEach(() => { act(() => root.unmount()); host.remove() })

const mount = async () => {
  await act(async () => { root.render(<DoorCodeSheet gym={{ id: 'g1', name: 'MJH Studio' }} close={close} done={done} />) })
  await act(async () => { await new Promise(r => setTimeout(r, 0)) })
}
const type = (el, v) => act(() => {
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(el, v)
  el.dispatchEvent(new Event('input', { bubbles: true }))
})
const button = label => [...host.querySelectorAll('button')].find(b => b.textContent === label)
const flush = () => act(async () => { await new Promise(r => setTimeout(r, 0)) })

describe('DoorCodeSheet', () => {
  it('saves the digits typed and the instruction', async () => {
    await mount()
    expect(mocks.get).toHaveBeenCalledWith('g1')
    expect(host.textContent).toContain('Members connected to this gym see it on Check in.')
    expect(button('Remove door code')).toBeUndefined()
    expect(button('Save').disabled).toBe(true)
    await type(host.querySelector('#door-code-in'), '00a00')
    expect(host.querySelector('#door-code-in').value).toBe('0000')
    await type(host.querySelector('#door-note-in'), 'then press Unlock ')
    await act(async () => { button('Save').click() })
    await flush()
    expect(mocks.set).toHaveBeenCalledWith('g1', '0000', 'then press Unlock')
    expect(close).toHaveBeenCalled()
    expect(done).toHaveBeenCalled()
  })

  it('shows what is set and removes it after a confirm', async () => {
    mocks.get = vi.fn(async () => ({ door: { code: '0000', note: 'then press Unlock' }, canSet: true }))
    await mount()
    expect(host.querySelector('#door-code-in').value).toBe('0000')
    expect(host.querySelector('#door-note-in').value).toBe('then press Unlock')
    await act(async () => { button('Remove door code').click() })
    await flush()
    expect(mocks.confirm).toHaveBeenCalled()
    expect(mocks.remove).toHaveBeenCalledWith('g1')
    expect(close).toHaveBeenCalled()
  })
})
