// @vitest-environment happy-dom
// The admin Vitruvian trainer screen over the fake navigator.bluetooth: the gate, the countdown,
// STOP (button, space, Escape), page hidden, a lost admin answer, and a finished set in the history.
import { act } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createRoot } from 'react-dom/client'
import { fakeBluetooth } from '../lib/vitruvian/fake-bluetooth.test-helper.js'
import { programFrame, toHex } from '../lib/vitruvian/protocol.ts'
import { SETTINGS_KEY } from '../lib/vitruvian/control.ts'

vi.mock('../lib/api.js', () => ({ api: vi.fn() }))
const { api } = await import('../lib/api.js')
const { useStore } = await import('../store/useStore.js')
const { default: VitruvianTrainer } = await import('./VitruvianTrainer.jsx')

globalThis.IS_REACT_ACT_ENVIRONMENT = true
const RESET = '0a000000'
const ADMIN = { user: { id: 'u1', name: 'Michael', admin: true } }
const setBluetooth = bt => Object.defineProperty(navigator, 'bluetooth', { value: bt, configurable: true, writable: true })
const sampleBytes = pos => { const b = new Uint8Array(26); const v = new DataView(b.buffer); v.setInt16(4, pos * 10, true); v.setInt16(10, pos * 10, true); v.setUint16(8, 250, true); v.setUint16(14, 250, true); return b }

const roots = []
let host, fake, box
const tick = ms => act(async () => { await vi.advanceTimersByTimeAsync(ms) })
async function mount() {
  host = document.createElement('div')
  document.body.appendChild(host)
  const root = createRoot(host)
  roots.push(root)
  await act(async () => { root.render(<VitruvianTrainer />) })
  await tick(10)
  return host
}
const $ = sel => host.querySelector(sel)
const click = async sel => { await act(async () => { $(sel).click() }); await tick(10) }
const key = async (k, target = window) => { await act(async () => { target.dispatchEvent(new KeyboardEvent('keydown', { key: k, code: k === ' ' ? 'Space' : k, bubbles: true, cancelable: true })) }); await tick(10) }
async function connected() {
  await mount()
  await click('[data-connect]')
  await tick(100)
  return fake.command.landed
}

beforeEach(() => {
  vi.stubEnv('VITE_VITRUVIAN', '1')
  vi.useFakeTimers()
  box = { pos: 0 }
  fake = fakeBluetooth({ name: 'Vee_TEST1', strict: true, sample: () => sampleBytes(box.pos) })
  setBluetooth(fake.bluetooth)
  api.mockReset()
  api.mockResolvedValue(ADMIN)
  localStorage.clear()
  useStore.setState({ user: ADMIN.user })
  useStore.getState().update(s => { s.workouts = []; s.routines = [] })
  document.body.innerHTML = ''
})
afterEach(async () => {
  for (const r of roots.splice(0)) await act(async () => r.unmount())
  vi.useRealTimers()
  vi.unstubAllEnvs()
  setBluetooth(undefined)
})

describe('the gate', () => {
  it('flag off, a non-admin, or no Web Bluetooth: nothing, and no Bluetooth', async () => {
    vi.stubEnv('VITE_VITRUVIAN', '0')
    expect((await mount()).innerHTML).toBe('')
    vi.stubEnv('VITE_VITRUVIAN', '1')
    api.mockResolvedValue({ user: { id: 'u2', admin: false } })
    expect((await mount()).innerHTML).toBe('')
    api.mockResolvedValue(ADMIN)
    setBluetooth(undefined)
    expect((await mount()).innerHTML).toBe('')
    expect(fake.bluetooth.requestDevice).not.toHaveBeenCalled()
  })

  it('an admin sees the screen and STOP, and nothing is touched before Connect', async () => {
    await mount()
    expect($('[data-vitruvian-trainer]')).not.toBeNull()
    expect($('[data-stop]').textContent).toContain('STOP')
    expect(fake.bluetooth.requestDevice).not.toHaveBeenCalled()
  })
})

describe('a set', () => {
  it('Connect sends the init sequence; Start counts down 3-2-1 and only then sends the frame', async () => {
    const landed = await connected()
    expect(landed).toEqual([RESET, landed[1]])
    expect(landed[1].slice(0, 2)).toBe('11')
    await click('[data-start]')
    expect($('[data-countdown]').getAttribute('data-countdown')).toBe('3')
    await tick(1000)
    expect($('[data-countdown]').getAttribute('data-countdown')).toBe('2')
    expect(landed).toHaveLength(2)
    await tick(2100)
    expect($('[data-countdown]')).toBeNull()
    expect(landed[2]).toBe(toHex(programFrame({ mode: 'oldSchool', reps: 10, warmupReps: 3, kgPerCable: 5 })))
    expect($('[data-live]')).not.toBeNull()
  })

  it('the countdown can be cancelled; nothing is sent but a release', async () => {
    const landed = await connected()
    await click('[data-start]')
    await tick(1000)
    await click('[data-cancel]')
    await tick(5000)
    expect(landed.slice(2).every(h => h === RESET)).toBe(true)
    expect($('[data-live]')).toBeNull()
  })

  it('a first set ever cannot go over 5 kg per cable: + stops there', async () => {
    await connected()
    expect($('[data-kg]').textContent).toBe('5')
    const plus = [...host.querySelectorAll('.vt-kg-b')].find(b => b.textContent === '+')
    expect(plus.disabled).toBe(true)
  })

  for (const [name, press] of [
    ['the STOP button', () => click('[data-stop]')],
    ['the space bar', () => key(' ')],
    ['Escape', () => key('Escape')],
  ]) {
    it(`${name} stops a running set at once`, async () => {
      const landed = await connected()
      await click('[data-start]')
      await tick(3100)
      expect($('[data-live]')).not.toBeNull()
      await press()
      expect(landed[landed.length - 1]).toBe(RESET)
      expect($('[data-live]')).toBeNull()
    })
  }

  it('space on the focused Start button during a set does not click it', async () => {
    await connected()
    await click('[data-start]')
    await tick(3100)
    const ev = new KeyboardEvent('keydown', { key: ' ', code: 'Space', bubbles: true, cancelable: true })
    await act(async () => { window.dispatchEvent(ev) })
    expect(ev.defaultPrevented).toBe(true)
  })

  it('a completed set lands in the history: kg per cable × 2, the working reps, marked as Vitruvian', async () => {
    localStorage.setItem(SETTINGS_KEY, JSON.stringify({ capKg: 15, devices: { Vee_TEST1: { sets: 1, lastAt: 1 } } }))
    await connected()
    await click('[data-start]')
    await tick(3100)
    const target = Number($('.vt-reps-of').textContent.replace(/\D/g, ''))
    for (let r = 0; r < 3 + target; r++) {
      for (const p of [0, 35, 70, 105, 140, 105, 70, 35, 0]) { box.pos = p; await tick(110) }
    }
    expect($('[data-live]')).toBeNull()
    const w = useStore.getState().S.workouts
    expect(w).toHaveLength(1)
    expect(w[0].entries[0].id).toBe('0861')
    expect(w[0].entries[0].sets[0]).toMatchObject({ w: 10, r: target, src: 'vitruvian' })
    expect($('[data-last]').textContent).toContain(String(target))
  }, 20_000)
})

describe('settings on a routine slot', () => {
  it('a slot with saved settings loads them; saving writes the shared shape and stamps the routine for sync', async () => {
    useStore.getState().update(s => {
      s.routines = [
        { id: 'r1', name: 'Pull day', ex: [{ id: '0861', sets: 3, reps: 10, vitruvian: { v: 1, mode: 'pump', kgPerCable: 4, reps: 6 } }] },
        { id: 'r2', name: 'Other', ex: [{ id: '0861', sets: 3, reps: 10 }] },
      ]
    })
    const ts0 = useStore.getState().S.routines.find(r => r.id === 'r2')._ts || 0
    await mount()
    const slot = [...host.querySelectorAll('.lrow')].find(r => r.textContent.includes('Pull day'))
    await act(async () => slot.click())
    expect($('[data-kg]').textContent).toBe('4')
    expect([...host.querySelectorAll('.seg button')].find(b => b.getAttribute('aria-pressed') === 'true').textContent).toBe('Pump')
    await tick(5)
    const save = [...host.querySelectorAll('.lrow')].find(r => r.textContent.includes('Save these settings'))
    await act(async () => save.click())
    const r2 = useStore.getState().S.routines.find(r => r.id === 'r2')
    expect(r2.ex[0].vitruvian).toEqual({ v: 1, mode: 'pump', kgPerCable: 4, reps: 6 })
    expect(r2._ts).toBeGreaterThan(ts0)
  })
})

describe('leaving', () => {
  it('page hidden: stop sent, then disconnected; back on the page it is not connected and nothing resumes', async () => {
    const landed = await connected()
    await click('[data-start]')
    await tick(3100)
    Object.defineProperty(document, 'visibilityState', { value: 'hidden', configurable: true })
    await act(async () => { document.dispatchEvent(new Event('visibilitychange')) })
    await tick(50)
    expect(landed[landed.length - 1]).toBe(RESET)
    expect(fake.device.gatt.disconnect).toHaveBeenCalled()
    Object.defineProperty(document, 'visibilityState', { value: 'visible', configurable: true })
    const n = landed.length
    await tick(2000)
    expect(landed.length).toBe(n)
    expect($('[data-connect]')).not.toBeNull()
    expect($('[data-live]')).toBeNull()
  })

  it('losing the admin answer stops, disconnects and empties the screen', async () => {
    const landed = await connected()
    await click('[data-start]')
    await tick(3100)
    api.mockResolvedValue({ user: { id: 'u1', admin: false } })
    await tick(30_100)
    expect(landed[landed.length - 1]).toBe(RESET)
    expect(fake.device.gatt.disconnect).toHaveBeenCalled()
    expect(host.innerHTML).toBe('')
  })

  for (const [name, leave] of [
    ['losing the admin answer', async () => { api.mockResolvedValue({ user: { id: 'u1', admin: false } }); await act(async () => { document.dispatchEvent(new Event('visibilitychange')) }); await tick(50); expect(host.innerHTML).toBe('') }],
    ['leaving the screen', async () => { await act(async () => roots.pop().unmount()) }],
  ]) {
    it(`${name} during the countdown: the countdown never fires`, async () => {
      const landed = await connected()
      await click('[data-start]')
      await tick(1000)
      await leave()
      await tick(5000)
      expect(landed.slice(2).every(h => h === RESET)).toBe(true)
    })
  }

  it('leaving the screen stops and disconnects', async () => {
    const landed = await connected()
    await act(async () => roots.pop().unmount())
    await tick(50)
    expect(landed[landed.length - 1]).toBe(RESET)
    expect(fake.device.gatt.disconnect).toHaveBeenCalled()
  })
})
