// @vitest-environment happy-dom
// The hidden "Vitruvian · read-only test" screen and its gate. The server image is built with
// VITE_VITRUVIAN=1, so the runtime admin check is what keeps clients out: a non-admin who types the
// address gets nothing, and no Bluetooth call is ever made for them.
import { act } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createRoot } from 'react-dom/client'
import { fakeBluetooth } from './fake-bluetooth.test-helper.js'

vi.mock('../api.js', () => ({ api: vi.fn() }))
const { api } = await import('../api.js')
const { default: VitruvianTest } = await import('../../views/VitruvianTest.jsx')
const { readOnlyGate, openReadOnlyLink, ReadOnlyLog } = await import('./readonly.ts')

globalThis.IS_REACT_ACT_ENVIRONMENT = true
const roots = []
async function mount() {
  const host = document.createElement('div')
  document.body.appendChild(host)
  const root = createRoot(host)
  roots.push(root)
  await act(async () => { root.render(<VitruvianTest />) })
  await act(async () => { await new Promise(r => setTimeout(r, 0)) })
  return host
}
const settle = () => act(async () => { await new Promise(r => setTimeout(r, 20)) })
const setBluetooth = bt => Object.defineProperty(navigator, 'bluetooth', { value: bt, configurable: true, writable: true })
const ADMIN = { user: { id: 'u1', name: 'Michael', admin: true } }
const CLIENT = { user: { id: 'u2', name: 'Ana', admin: false } }

let fake
beforeEach(() => {
  fake = fakeBluetooth()
  setBluetooth(fake.bluetooth)
  api.mockReset()
  document.body.innerHTML = ''
})
afterEach(async () => {
  for (const r of roots.splice(0)) await act(async () => r.unmount())
  vi.unstubAllEnvs()
  setBluetooth(undefined)
})

describe('the gate: flag AND Web Bluetooth AND a fresh admin answer, or nothing', () => {
  it('flag off: renders nothing, asks nothing, touches no Bluetooth', async () => {
    api.mockResolvedValue(ADMIN)
    const host = await mount()
    expect(host.innerHTML).toBe('')
    expect(api).not.toHaveBeenCalled()
    expect(fake.bluetooth.requestDevice).not.toHaveBeenCalled()
  })

  it('flag on, not an admin (the URL typed by hand): nothing, and no Bluetooth', async () => {
    vi.stubEnv('VITE_VITRUVIAN', '1')
    api.mockResolvedValue(CLIENT)
    const host = await mount()
    expect(api).toHaveBeenCalledWith('/api/me')
    expect(host.innerHTML).toBe('')
    expect(fake.bluetooth.requestDevice).not.toHaveBeenCalled()
    expect(fake.server.getPrimaryService).not.toHaveBeenCalled()
  })

  it('flag on, /api/me fails, never answers, or answers oddly: nothing', async () => {
    vi.stubEnv('VITE_VITRUVIAN', '1')
    for (const answer of [Promise.reject(new Error('401')), new Promise(() => {}), Promise.resolve(null),
      Promise.resolve({ user: { admin: 'true' } }), Promise.resolve({ admin: true }), Promise.resolve({ user: { admin: 1 } })]) {
      answer.catch?.(() => {})
      api.mockReturnValueOnce(answer)
      const host = await mount()
      expect(host.innerHTML).toBe('')
    }
    expect(fake.bluetooth.requestDevice).not.toHaveBeenCalled()
  })

  it('flag on, admin, but no Web Bluetooth in this browser: nothing, and /api/me is not even asked', async () => {
    vi.stubEnv('VITE_VITRUVIAN', '1')
    setBluetooth(undefined)
    api.mockResolvedValue(ADMIN)
    const host = await mount()
    expect(host.innerHTML).toBe('')
    expect(api).not.toHaveBeenCalled()
  })

  it('a pass the gate did not make is refused, so no link can be opened around it', async () => {
    vi.stubEnv('VITE_VITRUVIAN', '1')
    expect(() => openReadOnlyLink({ admin: true })).toThrow(/admins/)
    expect(() => openReadOnlyLink(null)).toThrow(/admins/)
    api.mockResolvedValue(CLIENT)
    expect(await readOnlyGate(() => api('/api/me'))).toBeNull()
    api.mockResolvedValue(ADMIN)
    const pass = await readOnlyGate(() => api('/api/me'))
    expect(pass).toBeTruthy()
    expect(() => openReadOnlyLink({ ...pass })).toThrow(/admins/)
    expect(fake.bluetooth.requestDevice).not.toHaveBeenCalled()
  })
})

describe('the screen, for an admin in a flagged build with Web Bluetooth', () => {
  async function ready() {
    vi.stubEnv('VITE_VITRUVIAN', '1')
    api.mockResolvedValue(ADMIN)
    const host = await mount()
    expect(host.querySelector('[data-vitruvian-readonly]')).not.toBeNull()
    return host
  }
  const button = (host, text) => [...host.querySelectorAll('button')].find(b => b.textContent.includes(text))
  const click = el => act(async () => { el.click() })

  it('shows itself, but touches no Bluetooth until Connect is tapped', async () => {
    const host = await ready()
    expect(host.textContent).toContain('Vitruvian · read-only test')
    expect(host.textContent).toContain('Not connected')
    expect(fake.bluetooth.requestDevice).not.toHaveBeenCalled()
  })

  it('connects, shows the name and raw + parsed values, and STOP disconnects without writing', async () => {
    const host = await ready()
    await click(button(host, 'Connect'))
    await settle()
    expect(host.textContent).toContain('Connected')
    expect(host.textContent).toContain('Vee_TEST1')
    expect(host.textContent).toMatch(/ticks \d+/)
    const reps = new Uint8Array(24); reps[16] = 2; reps[20] = 5
    await act(async () => { fake.reps.notify(reps) })
    expect(host.textContent).toContain('romCount 2 · setCount 5')
    await click(host.querySelector('[data-stop]'))
    expect(fake.device.gatt.disconnect).toHaveBeenCalled()
    expect(host.textContent).toContain('Not connected')
    expect(fake.writes()).toEqual([])
  })

  it('with "send release on stop" ticked, STOP writes 0a000000 and nothing else, then disconnects', async () => {
    const host = await ready()
    await click(button(host, 'Connect'))
    await settle()
    await click(host.querySelector('[data-release]'))
    await click(host.querySelector('[data-stop]'))
    expect(fake.writes()).toEqual(['0a000000'])
    expect(fake.device.gatt.disconnect).toHaveBeenCalled()
  })

  it('send init is off until its box is ticked, and then sends only 0a000000', async () => {
    const host = await ready()
    await click(button(host, 'Connect'))
    await settle()
    const init = host.querySelector('[data-init]')
    expect(init.disabled).toBe(true)
    await click(init)
    expect(fake.writes()).toEqual([])
    await click(host.querySelector('[data-allow-init]'))
    expect(host.querySelector('[data-init]').disabled).toBe(false)
    await click(host.querySelector('[data-init]'))
    expect(fake.writes()).toEqual(['0a000000'])
  })

  it('copy log puts a time-stamped JSON log of everything received on the clipboard', async () => {
    const writeText = vi.fn(async () => {})
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true })
    const host = await ready()
    await click(button(host, 'Connect'))
    await settle()
    await click(host.querySelector('[data-stop]'))
    await click(host.querySelector('[data-copy]'))
    expect(writeText).toHaveBeenCalledTimes(1)
    const log = JSON.parse(writeText.mock.calls[0][0])
    expect(log.allowlist).toEqual(['0a000000'])
    expect(log.device).toBe('Vee_TEST1')
    const kinds = new Set(log.entries.map(e => e.kind))
    for (const k of ['state', 'device', 'char', 'subscribed', 'read', 'note']) expect(kinds).toContain(k)
    expect(log.entries.every(e => typeof e.t === 'string' && typeof e.ms === 'number')).toBe(true)
    expect(host.textContent).toContain('Log copied')
  })

  it('leaving the screen disconnects, and sends nothing on the way out', async () => {
    const host = await ready()
    await click(button(host, 'Connect'))
    await settle()
    for (const r of roots.splice(0)) await act(async () => r.unmount())
    expect(fake.device.gatt.disconnect).toHaveBeenCalled()
    expect(fake.writes()).toEqual([])
    expect(host.innerHTML).toBe('')
  })
})

describe('the log', () => {
  it('folds identical consecutive reads and stops at its cap', () => {
    let now = 1000
    const log = new ReadOnlyLog(3, () => now)
    const uuid = '90e991a6-c548-44ed-969b-eb541014eae3'
    log.add({ kind: 'read', uuid, bytes: Uint8Array.of(1) }); now += 10
    log.add({ kind: 'read', uuid, bytes: Uint8Array.of(1) }); now += 10
    log.add({ kind: 'read', uuid, bytes: Uint8Array.of(2) })
    expect(log.entries).toHaveLength(2)
    expect(log.entries[0]).toMatchObject({ kind: 'read', uuid: '90e991a6', hex: '01', len: 1, n: 2, lastMs: 10, ms: 0 })
    log.add({ kind: 'error', message: 'x' })
    log.add({ kind: 'error', message: 'y' })
    expect(log.entries).toHaveLength(3)
    expect(log.dropped).toBe(1)
  })

  it('folds still samples (only the tick counter moving), so ten minutes stays small enough to paste', () => {
    const log = new ReadOnlyLog()
    const sample = '90e991a6-c548-44ed-969b-eb541014eae3'
    const property = '5fa538ec-d041-42f6-bbd6-c30d475387b7'
    const at = (tick, pos) => {
      const b = new Uint8Array(28); const v = new DataView(b.buffer)
      v.setUint32(0, tick, true); v.setInt16(4, pos, true); v.setInt16(10, pos, true)
      return b
    }
    // 10 minutes at 10 reads a second, a property read every 500 ms, handles still most of the
    // time with a slow pull every 30 s.
    for (let i = 0; i < 6000; i++) {
      const moving = i % 300 < 20
      log.add({ kind: 'read', uuid: sample, bytes: at(i * 10, moving ? (i % 300) * 25 : 0) })
      if (i % 5 === 0) log.add({ kind: 'read', uuid: property, bytes: Uint8Array.of(1, 2, 3, 4) })
    }
    const json = log.toJSON()
    expect(json.length).toBeLessThan(150000)
    const still = JSON.parse(json).entries.filter(e => e.uuid === '90e991a6' && e.n > 100)
    expect(still.length).toBeGreaterThan(0)
    expect(still[0].lastHex).toMatch(/^[0-9a-f]{56}$/)
    expect(still[0].lastHex.slice(8)).toBe(still[0].hex.slice(8))
  })
})
