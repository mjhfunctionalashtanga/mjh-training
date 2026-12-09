// A fake navigator.bluetooth for the read-only transport tests: one Vitruvian-shaped device with
// the command, sample, reps, property and one extra notify characteristic. Records every call.
import { vi } from 'vitest'
import { COMMAND_CHAR_UUID, REPS_CHAR_UUID, SAMPLE_CHAR_UUID } from './protocol.ts'
import { PROPERTY_CHAR_UUID } from './transport.ts'

export const EXTRA_NOTIFY_UUID = '67d0dae0-5bfc-4ea2-acc9-ac784dee7f29'

const dv = bytes => { const b = Uint8Array.from(bytes); return new DataView(b.buffer) }

// Like Chrome: one operation at a time per characteristic when `strict` (a second one while the
// first is pending rejects "GATT operation already in progress"). `holdNextWrite` / `holdReads`
// make operations hang until releaseWrites() / releaseReads(), to test STOP while one is in flight.
function fakeChar(uuid, properties, reads = () => new Uint8Array(0), strict = false) {
  const listeners = new Set()
  let pending = 0
  const heldWrites = []
  const heldReads = []
  const busy = () => Object.assign(new Error('GATT operation already in progress.'), { name: 'NetworkError' })
  const op = async (hold, held, fn) => {
    if (strict && pending > 0) throw busy()
    pending++
    try {
      if (hold) await new Promise(r => held.push(r))
      return fn()
    } finally { pending-- }
  }
  const write = vi.fn(bytes => {
    const hold = c.holdNextWrite
    c.holdNextWrite = false
    return op(hold, heldWrites, () => { c.landed.push([...bytes].map(x => x.toString(16).padStart(2, '0')).join('')) })
  })
  const c = {
    uuid: uuid.toUpperCase(), // browsers may hand back any case; the transport lowercases
    properties,
    value: null,
    holdNextWrite: false,
    holdReads: false,
    /** Hex of the writes that completed, in the order they landed. */
    landed: [],
    readValue: vi.fn(() => op(c.holdReads, heldReads, () => dv(reads()))),
    startNotifications: vi.fn(async () => c),
    writeValueWithResponse: write,
    writeValueWithoutResponse: vi.fn(async () => {}),
    releaseWrites() { for (const r of heldWrites.splice(0)) r() },
    releaseReads() { c.holdReads = false; for (const r of heldReads.splice(0)) r() },
    addEventListener: (type, cb) => { if (type === 'characteristicvaluechanged') listeners.add(cb) },
    removeEventListener: (type, cb) => { listeners.delete(cb) },
    /** Test helper: the machine notifies. */
    notify(bytes) { c.value = dv(bytes); for (const cb of [...listeners]) cb({ target: c }) },
    get listenerCount() { return listeners.size },
  }
  return c
}

export function fakeBluetooth({ name = 'Vee_TEST1', sample = () => new Uint8Array(28), cancel = false, strict = false } = {}) {
  const command = fakeChar(COMMAND_CHAR_UUID, { write: true, writeWithoutResponse: true }, undefined, strict)
  const sampleC = fakeChar(SAMPLE_CHAR_UUID, { read: true }, sample, strict)
  const reps = fakeChar(REPS_CHAR_UUID, { notify: true })
  const property = fakeChar(PROPERTY_CHAR_UUID, { read: true }, () => Uint8Array.of(1, 2, 3, 4))
  const extra = fakeChar(EXTRA_NOTIFY_UUID, { notify: true })
  const chars = [command, sampleC, reps, property, extra]
  const devListeners = new Set()
  const server = {
    connected: true,
    getPrimaryService: vi.fn(async () => ({ getCharacteristics: async () => chars })),
  }
  const device = {
    id: 'dev1',
    name,
    gatt: {
      get connected() { return server.connected },
      connect: vi.fn(async () => { server.connected = true; return server }),
      disconnect: vi.fn(() => { if (!server.connected) return; server.connected = false; for (const cb of [...devListeners]) cb() }),
    },
    addEventListener: (type, cb) => { if (type === 'gattserverdisconnected') devListeners.add(cb) },
    removeEventListener: (type, cb) => { devListeners.delete(cb) },
    /** Test helper: the link drops on the machine's side. */
    drop() { server.connected = false; for (const cb of [...devListeners]) cb() },
  }
  const bluetooth = {
    requestDevice: vi.fn(async () => {
      if (cancel) throw Object.assign(new Error('User cancelled the requestDevice() chooser.'), { name: 'NotFoundError' })
      return device
    }),
  }
  /** Every write call on any characteristic, as hex. */
  const writes = () => chars.flatMap(c => [...c.writeValueWithResponse.mock.calls, ...c.writeValueWithoutResponse.mock.calls])
    .map(([b]) => [...b].map(x => x.toString(16).padStart(2, '0')).join(''))
  return { bluetooth, device, server, command, sample: sampleC, reps, property, extra, chars, writes }
}
