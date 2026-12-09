// A fake VitruvianBLE plugin (ios/App/App/VitruvianBLEPlugin.swift) for the iPhone link's tests,
// the counterpart of fake-bluetooth.test-helper.js: one Vitruvian-shaped machine with the command,
// sample, reps, property and one extra notify characteristic. Records every call. Bytes come and go
// as base64, as over the real bridge.
//
// Like the plugin: a write with `urgent` goes out at once, ahead of anything held; a plain write or
// read can be held in flight (holdNextWrite, holdReads) until releaseWrites() / releaseReads().
import { vi } from 'vitest'
import { COMMAND_CHAR_UUID, REPS_CHAR_UUID, SAMPLE_CHAR_UUID } from './protocol.ts'
import { PROPERTY_CHAR_UUID } from './transport.ts'

export const EXTRA_NOTIFY_UUID = '67d0dae0-5bfc-4ea2-acc9-ac784dee7f29'

const hexOf = b64 => [...atob(b64)].map(c => c.charCodeAt(0).toString(16).padStart(2, '0')).join('')
const b64Of = bytes => btoa(String.fromCharCode(...bytes))

export function fakeBlePlugin({
  devices = [{ id: 'dev-1', name: 'Vee_TEST1', rssi: -50 }],
  sample = () => new Uint8Array(28),
  maxWrite = 182,
} = {}) {
  const listeners = { notify: new Set(), disconnected: new Set(), log: new Set() }
  const heldWrites = []
  const heldReads = []
  const p = {
    connected: false,
    holdNextWrite: false,
    holdReads: false,
    /** Hex of the writes that reached the machine, in the order they landed. */
    landed: [],
    /** Every write call as { hex, urgent }, in call order. */
    calls: [],
    /** What the plugin would write by itself if the app left the screen (hex), or null. */
    armed: null,
    // Like the plugin: a link an earlier page left up is released (if armed) and dropped first.
    scan: vi.fn(async () => { if (p.connected) p.background('stale'); return { devices } }),
    connect: vi.fn(async ({ id }) => {
      const d = devices.find(x => x.id === id)
      if (!d) throw new Error('that machine is no longer in range')
      p.connected = true
      return {
        id, name: d.name, maxWriteWithResponse: maxWrite, maxWriteWithoutResponse: maxWrite,
        characteristics: [
          { uuid: COMMAND_CHAR_UUID, properties: ['write', 'writeWithoutResponse'] },
          { uuid: SAMPLE_CHAR_UUID, properties: ['read'] },
          { uuid: REPS_CHAR_UUID, properties: ['notify'] },
          { uuid: PROPERTY_CHAR_UUID, properties: ['read'] },
          { uuid: EXTRA_NOTIFY_UUID, properties: ['notify'] },
        ],
      }
    }),
    disconnect: vi.fn(async () => { p.drop('app') }),
    startNotifications: vi.fn(async () => {}),
    setStopOnBackground: vi.fn(async ({ value }) => { p.armed = value ? hexOf(value) : null }),
    write: vi.fn(async ({ value, urgent }) => {
      if (!p.connected) throw new Error('not connected')
      const hex = hexOf(value)
      p.calls.push({ hex, urgent: !!urgent })
      if (!urgent && p.holdNextWrite) {
        p.holdNextWrite = false
        await new Promise(r => heldWrites.push(r))
        if (!p.connected) throw new Error('disconnected')
      }
      p.landed.push(hex)
    }),
    read: vi.fn(async ({ uuid }) => {
      if (!p.connected) throw new Error('not connected')
      if (p.holdReads) await new Promise(r => heldReads.push(r))
      if (uuid === SAMPLE_CHAR_UUID) return { value: b64Of(sample()) }
      if (uuid === PROPERTY_CHAR_UUID) return { value: b64Of([1, 2, 3, 4]) }
      throw new Error('only the sample and property characteristics are read')
    }),
    addListener: vi.fn((event, cb) => {
      listeners[event].add(cb)
      return Promise.resolve({ remove: async () => { listeners[event].delete(cb) } })
    }),
    releaseWrites() { for (const r of heldWrites.splice(0)) r() },
    releaseReads() { p.holdReads = false; for (const r of heldReads.splice(0)) r() },
    /** Test helper: the machine notifies. */
    notify(uuid, bytes) { for (const cb of [...listeners.notify]) cb({ uuid, value: b64Of(bytes) }) },
    /** Test helper: the link drops ('peripheral': the machine; 'backgrounded': the app left the screen). */
    drop(reason = 'peripheral', stopSent = false) {
      if (!p.connected) return
      p.connected = false
      p.armed = null
      for (const cb of [...listeners.disconnected]) cb({ reason, stopSent })
    },
    /** Test helper: what VitruvianBLEPlugin.leave() does when the app leaves the screen. */
    background(reason = 'backgrounded') {
      if (!p.connected) return
      const stop = p.armed
      if (stop) p.landed.push(stop)
      p.drop(reason, !!stop)
    },
    /** Test helper: the link is gone and the page missed the event (it was suspended). */
    vanish() { p.connected = false; p.armed = null },
    listenerCount: event => listeners[event].size,
  }
  return p
}
