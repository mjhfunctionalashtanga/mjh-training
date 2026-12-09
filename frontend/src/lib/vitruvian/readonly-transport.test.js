// The read-only Web Bluetooth transport over a fake navigator.bluetooth: it connects, subscribes,
// polls and parses, and it refuses every write that is not exactly on the allowlist, before any
// Bluetooth call, whoever asks (a VitruvianSession included).
import { describe, it, expect, afterEach, vi } from 'vitest'
import { fakeBluetooth, EXTRA_NOTIFY_UUID } from './fake-bluetooth.test-helper.js'
import {
  webBluetoothTransport, WebBluetoothReadOnlyTransport, WriteRefusedError, READONLY_WRITE_ALLOWLIST, READ_ONLY, isAllowedReadOnlyWrite,
} from './transport.ts'
import {
  programFrame, echoFrame, initPresetFrame, officialStopFrame, testerStartFrame, testerStopFrame, resetFrame,
  parseSample, parseReps, SERVICE_UUID, REPS_CHAR_UUID, SAMPLE_CHAR_UUID, fromHex, toHex,
} from './protocol.ts'
import { VitruvianDisabledError } from './flag.ts'
import { createVitruvianSession } from './session.ts'

afterEach(() => {
  vi.unstubAllEnvs()
  vi.restoreAllMocks()
})

const flagOn = () => vi.stubEnv('VITE_VITRUVIAN', '1')
const until = async (cond, ms = 1000) => {
  const end = Date.now() + ms
  while (!cond()) {
    if (Date.now() > end) throw new Error('timed out')
    await new Promise(r => setTimeout(r, 5))
  }
}

async function connected(opts = {}) {
  flagOn()
  const fake = fakeBluetooth(opts)
  const events = []
  const link = webBluetoothTransport({ bluetooth: fake.bluetooth, onEvent: e => events.push(e), sampleIntervalMs: 5, propertyIntervalMs: 20 })
  await link.connect()
  return { fake, link, events }
}

// A real sample: ticks 0x00010002, A at -12.3 mm / 1.50 kg, B at 456.7 mm / 0.25 kg, status 0x0040.
const SAMPLE = (() => {
  const b = new Uint8Array(28)
  const v = new DataView(b.buffer)
  v.setUint16(0, 2, true); v.setUint16(2, 1, true)
  v.setInt16(4, -123, true); v.setUint16(8, 150, true)
  v.setInt16(10, 4567, true); v.setUint16(14, 25, true)
  v.setUint16(16, 0x0040, true)
  return b
})()

describe('the build is read-only', () => {
  it('allows exactly one frame, the reset 0a000000, and the constant cannot be widened', () => {
    expect(READ_ONLY).toBe(true)
    expect(READONLY_WRITE_ALLOWLIST).toEqual(['0a000000'])
    expect(Object.isFrozen(READONLY_WRITE_ALLOWLIST)).toBe(true)
    expect(() => READONLY_WRITE_ALLOWLIST.push('04000000')).toThrow()
    expect(isAllowedReadOnlyWrite(resetFrame())).toBe(true)
    // Same start, different length: refused.
    expect(isAllowedReadOnlyWrite(Uint8Array.of(0x0a, 0, 0))).toBe(false)
    expect(isAllowedReadOnlyWrite(Uint8Array.of(0x0a, 0, 0, 0, 0))).toBe(false)
  })

  it('refuses every program, echo, LED and start/stop frame before any Bluetooth call', async () => {
    const { fake, link, events } = await connected()
    const err = vi.spyOn(console, 'error').mockImplementation(() => {})
    const frames = [
      programFrame({ mode: 'oldSchool', reps: 10, warmupReps: 3, kgPerCable: 5 }),
      programFrame({ mode: 'pump', reps: 1, warmupReps: 1, kgPerCable: 0 }),
      echoFrame({ level: 'hard', warmupReps: 3, reps: 10, eccentricPct: 75 }),
      initPresetFrame(),
      officialStopFrame(),
      testerStartFrame(),
      testerStopFrame(),
      Uint8Array.of(0, 0, 0, 0), // Cable's Android heartbeat fallback
      new Uint8Array(0),
    ]
    for (const f of frames) {
      await expect(link.write(f)).rejects.toBeInstanceOf(WriteRefusedError)
    }
    expect(fake.writes()).toEqual([])
    expect(fake.command.writeValueWithResponse).not.toHaveBeenCalled()
    expect(fake.command.writeValueWithoutResponse).not.toHaveBeenCalled()
    expect(link.refusedCount).toBe(frames.length)
    expect(events.filter(e => e.kind === 'refused').map(e => e.length)).toEqual(frames.map(f => f.length))
    expect(err).toHaveBeenCalledTimes(frames.length)
    await link.disconnect()
  })

  it('a caller cannot change the frame after the check (the copy is what is written)', async () => {
    const { fake, link } = await connected()
    const f = resetFrame()
    const p = link.write(f)
    f[0] = 0x04 // too late: the transport copied it before checking
    await p
    expect(fake.writes()).toEqual(['0a000000'])
    await link.disconnect()
  })

  it('a VitruvianSession driving this transport cannot start a set: the program frame is refused', async () => {
    const { fake, link } = await connected()
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const s = createVitruvianSession(link)
    await s.connect()
    const c = s.prepareSet({ lifterId: 'm', lifterName: 'Michael', kgPerCable: 5, mode: 'oldSchool', reps: 3, warmupReps: 1 })
    s.confirm(c)
    await s.startSet(c).catch(() => {})
    // Only the allowlisted reset may have gone out; never a 96-byte program frame.
    expect(fake.writes().every(h => h === '0a000000')).toBe(true)
    expect(fake.writes().some(h => h.length === 192)).toBe(false)
    expect(link.refusedCount).toBeGreaterThan(0)
    await link.disconnect()
  })

  it('the allowlisted reset goes out with response when the characteristic allows it', async () => {
    const { fake, link, events } = await connected()
    await link.write(resetFrame())
    expect(fake.command.writeValueWithResponse).toHaveBeenCalledTimes(1)
    expect(events.find(e => e.kind === 'write')).toMatchObject({ hex: '0a000000', mode: 'with-response' })
    await link.disconnect()
  })
})

describe('connect, subscribe, poll, parse', () => {
  it('needs the flag and a browser with Web Bluetooth', () => {
    expect(() => webBluetoothTransport({ bluetooth: fakeBluetooth().bluetooth })).toThrow(VitruvianDisabledError)
    flagOn()
    expect(() => webBluetoothTransport({ bluetooth: null })).toThrow(/not available/)
  })

  it('creating the transport touches no Bluetooth; connect asks for Vee/Vitruvian and the service only', async () => {
    flagOn()
    const fake = fakeBluetooth()
    const link = webBluetoothTransport({ bluetooth: fake.bluetooth })
    expect(link).toBeInstanceOf(WebBluetoothReadOnlyTransport)
    expect(fake.bluetooth.requestDevice).not.toHaveBeenCalled()
    await link.connect()
    expect(fake.bluetooth.requestDevice).toHaveBeenCalledWith({
      filters: [{ namePrefix: 'Vee' }, { namePrefix: 'Vitruvian' }],
      optionalServices: [SERVICE_UUID],
    })
    expect(link.connected).toBe(true)
    expect(link.label).toBe('Vee_TEST1')
    await link.disconnect()
  })

  it('connecting writes nothing, subscribes to reps and the other notifiers, never the command characteristic', async () => {
    const { fake, link, events } = await connected()
    expect(fake.writes()).toEqual([])
    expect(fake.reps.startNotifications).toHaveBeenCalledTimes(1)
    expect(fake.extra.startNotifications).toHaveBeenCalledTimes(1)
    expect(fake.command.startNotifications).not.toHaveBeenCalled()
    const subs = events.filter(e => e.kind === 'subscribed').map(e => e.uuid)
    expect(subs[0]).toBe(REPS_CHAR_UUID)
    expect(subs).toContain(EXTRA_NOTIFY_UUID)
    expect(events.filter(e => e.kind === 'char')).toHaveLength(5)
    expect(events.find(e => e.kind === 'char' && e.uuid === SAMPLE_CHAR_UUID).props).toEqual(['read'])
    await link.disconnect()
  })

  it('one notify characteristic refusing does not stop the rest', async () => {
    flagOn()
    const fake = fakeBluetooth()
    fake.extra.startNotifications.mockRejectedValueOnce(new Error('GATT error'))
    const events = []
    const link = webBluetoothTransport({ bluetooth: fake.bluetooth, onEvent: e => events.push(e), sampleIntervalMs: 5 })
    await link.connect()
    expect(link.connected).toBe(true)
    expect(events.some(e => e.kind === 'error' && /subscribe/.test(e.message))).toBe(true)
    await link.disconnect()
  })

  it('polls the sample and the property characteristic, and the bytes parse', async () => {
    const { fake, link, events } = await connected({ sample: () => SAMPLE })
    await until(() => events.filter(e => e.kind === 'read' && e.uuid === SAMPLE_CHAR_UUID).length >= 3)
    await until(() => fake.property.readValue.mock.calls.length >= 1)
    const read = events.find(e => e.kind === 'read' && e.uuid === SAMPLE_CHAR_UUID)
    expect(toHex(read.bytes)).toBe(toHex(SAMPLE))
    const s = parseSample(read.bytes)
    expect(s.ticks).toBe(0x10002)
    expect(s.positionA).toBeCloseTo(-12.3, 4)
    expect(s.loadA).toBeCloseTo(1.5, 4)
    expect(s.positionB).toBeCloseTo(456.7, 4)
    expect(s.loadB).toBeCloseTo(0.25, 4)
    expect(s.deloadWarn).toBe(true)
    expect(s.deloadOccurred).toBe(false)
    await link.disconnect()
  })

  it('hands rep notifications to onReps and to the event stream', async () => {
    const { fake, link, events } = await connected()
    const got = []
    link.onReps(b => got.push(parseReps(b)))
    const reps = new Uint8Array(24)
    const v = new DataView(reps.buffer)
    v.setInt32(0, 7, true); v.setInt32(4, 6, true); v.setUint16(16, 3, true); v.setUint16(20, 4, true)
    fake.reps.notify(reps)
    fake.extra.notify(fromHex('01020304'))
    expect(got).toEqual([expect.objectContaining({ up: 7, down: 6, romCount: 3, setCount: 4, isLegacy: false })])
    expect(events.filter(e => e.kind === 'notify').map(e => e.uuid)).toEqual([REPS_CHAR_UUID, EXTRA_NOTIFY_UUID])
    await link.disconnect()
  })

  it('a cancelled picker leaves it disconnected and throws', async () => {
    flagOn()
    const fake = fakeBluetooth({ cancel: true })
    const link = webBluetoothTransport({ bluetooth: fake.bluetooth })
    await expect(link.connect()).rejects.toThrow(/cancelled/)
    expect(link.connected).toBe(false)
  })
})

describe('disconnect', () => {
  it('disconnects cleanly: stops polling, drops the listeners, reports once, never throws, writes nothing', async () => {
    const { fake, link, events } = await connected()
    const drops = vi.fn()
    link.onDisconnect(drops)
    await until(() => fake.sample.readValue.mock.calls.length >= 2)
    await link.disconnect()
    expect(fake.device.gatt.disconnect).toHaveBeenCalled()
    expect(link.connected).toBe(false)
    expect(drops).toHaveBeenCalledTimes(1)
    expect(fake.reps.listenerCount).toBe(0)
    const reads = fake.sample.readValue.mock.calls.length
    await new Promise(r => setTimeout(r, 40))
    expect(fake.sample.readValue.mock.calls.length).toBe(reads)
    expect(events.filter(e => e.kind === 'state' && e.state === 'disconnected')).toHaveLength(1)
    await expect(link.disconnect()).resolves.toBeUndefined()
    expect(fake.writes()).toEqual([])
    await expect(link.write(resetFrame())).rejects.toThrow(/not connected/)
  })

  it('a drop from the machine side is reported once and stops the polling', async () => {
    const { fake, link } = await connected()
    const drops = vi.fn()
    link.onDisconnect(drops)
    fake.device.drop()
    expect(drops).toHaveBeenCalledTimes(1)
    expect(link.connected).toBe(false)
  })

  it('connects again after a STOP: polling and rep notifications work on the new link', async () => {
    const { fake, link, events } = await connected()
    await link.disconnect()
    await link.connect()
    expect(link.connected).toBe(true)
    expect(fake.bluetooth.requestDevice).toHaveBeenCalledTimes(2)
    const before = fake.sample.readValue.mock.calls.length
    await until(() => fake.sample.readValue.mock.calls.length >= before + 2)
    const got = vi.fn()
    link.onReps(got)
    fake.reps.notify(new Uint8Array(24))
    expect(got).toHaveBeenCalledTimes(1)
    // One listener per characteristic: the old link's listener was dropped.
    expect(fake.reps.listenerCount).toBe(1)
    expect(events.filter(e => e.kind === 'state').map(e => e.state)).toEqual(['connecting', 'connected', 'disconnected', 'connecting', 'connected'])
    await link.disconnect()
    expect(fake.writes()).toEqual([])
  })

  it('STOP while the link is still connecting wins: it ends disconnected and never polls', async () => {
    flagOn()
    const fake = fakeBluetooth()
    let open
    fake.device.gatt.connect.mockImplementationOnce(() => new Promise(r => { open = () => r(fake.server) }))
    const link = webBluetoothTransport({ bluetooth: fake.bluetooth, sampleIntervalMs: 5 })
    const p = link.connect()
    await until(() => !!open)
    await link.disconnect()
    open()
    await expect(p).rejects.toThrow(/cancelled/)
    expect(link.connected).toBe(false)
    await new Promise(r => setTimeout(r, 20))
    expect(fake.sample.readValue).not.toHaveBeenCalled()
    expect(fake.writes()).toEqual([])
  })
})
