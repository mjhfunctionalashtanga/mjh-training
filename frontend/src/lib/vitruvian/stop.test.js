// @vitest-environment happy-dom
// STOP, after the field report of 2026-12-11 ("the stop button doesn't really work", "did nothing
// as far as I could tell"). The release is `0A 00 00 00` in both references (workoutmachineappfree
// device.js:270-279 sendStopCommand; Cable BleRepositoryImpl.kt:708-735 stopWorkout, "matches web
// app stop"). These cases: two releases at once never wedge a link (they froze the page), STOP goes
// ahead of a queued write on the iPhone link, a release that fails or gets no answer is sent again,
// and one the telemetry does not confirm is sent again too, but never into the next set.
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { fakeBluetooth } from './fake-bluetooth.test-helper.js'
import { fakeBlePlugin } from './fake-ble-plugin.test-helper.js'
import { controlGate, openControlLink, createTrainerSession, trainerPlan, loadTrainerSettings, saveCap, recordLoadedSet, DEFAULT_CAP_KG } from './control.ts'
import { createVitruvianSession, RELEASE_RETRY_MS, RELEASE_CONFIRM_TRIES } from './session.ts'
import { FakeTransport } from './transport.ts'
import { programFrame, releaseFrame, toHex } from './protocol.ts'

const RESET = '0a000000'
const SOFT_STOP = '5000'
const ADMIN = { user: { id: 'u1', name: 'Michael', admin: true } }
const sampleBytes = (pos, load) => {
  const b = new Uint8Array(26); const v = new DataView(b.buffer)
  v.setInt16(4, Math.round(pos * 10), true); v.setUint16(8, Math.round(load * 100), true)
  v.setInt16(10, Math.round(pos * 10), true); v.setUint16(14, Math.round(load * 100), true)
  return b
}
const memStorage = () => { const m = new Map(); return { getItem: k => m.get(k) ?? null, setItem: (k, v) => m.set(k, String(v)) } }
const setBluetooth = bt => Object.defineProperty(navigator, 'bluetooth', { value: bt, configurable: true, writable: true })

/** A connected trainer session over either link: 'web' (fake navigator.bluetooth) or 'iphone' (fake plugin). */
async function trainer(kind, { strict = false } = {}) {
  const box = { pos: 0, load: 2.5 }
  const sample = () => sampleBytes(box.pos, box.load)
  const storage = memStorage()
  const pass = await controlGate(async () => ADMIN)
  saveCap(pass, DEFAULT_CAP_KG, storage)
  recordLoadedSet('Vee_TEST1', 'u1', 1, storage)
  const settings = loadTrainerSettings(storage)
  let fake, ble
  if (kind === 'web') { fake = fakeBluetooth({ strict, sample }); setBluetooth(fake.bluetooth) } else ble = fakeBlePlugin({ sample })
  const link = openControlLink(pass, { capKg: settings.capKg, ...(fake ? { bluetooth: fake.bluetooth } : { plugin: ble }) })
  await link.connect()
  const s = createTrainerSession(pass, link, settings, storage)
  const alarms = []; s.on('alarm', a => alarms.push(a))
  const landed = () => (fake ? fake.command.landed : ble.landed)
  return { fake, ble, box, settings, link, s, alarms, landed, storage }
}
async function go(t, kg = 10) {
  const r = trainerPlan({ lifterId: 'u1', lifterName: 'Michael', mode: 'oldSchool', reps: 10, kgPerCable: kg, echoLevel: 'hard', eccentricPct: 75 }, t.settings, t.link.label)
  if (r.errors) throw new Error(r.errors.join(','))
  const c = t.s.prepareSet(r.plan)
  t.s.confirm(c)
  await t.s.startSet(c)
  return c
}

beforeEach(() => {
  vi.stubEnv('VITE_VITRUVIAN', '1')
  vi.stubEnv('VITE_MOBILE', '1')
  globalThis.Capacitor = { getPlatform: () => 'ios', isPluginAvailable: n => n === 'VitruvianBLE' }
  vi.useFakeTimers()
})
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllEnvs()
  delete globalThis.Capacitor
  setBluetooth(undefined)
})

describe('two releases at once never wedge the link (a double tap, Space held, a stop during a start)', () => {
  // The bug: each urgent write kept "the gate before me" and put it back when done. Two that
  // finished in order left the first one's settled gate behind, and the queue's
  // `while (gate) await gate` spun in microtasks forever: the page froze, STOP included.
  it('Web Bluetooth: the second finishing last leaves nothing behind; reads go on', async () => {
    const t = await trainer('web')
    const a = t.link.writeUrgent(releaseFrame())
    t.fake.command.holdNextWrite = true
    const b = t.link.writeUrgent(releaseFrame())
    await a
    await vi.advanceTimersByTimeAsync(5)
    t.fake.command.releaseWrites()
    await b
    expect(t.link.urgents.size).toBe(0)
    const reads = t.fake.sample.readValue.mock.calls.length
    await vi.advanceTimersByTimeAsync(500)
    expect(t.fake.sample.readValue.mock.calls.length).toBeGreaterThan(reads)
  })

  it('iPhone: the same', async () => {
    const t = await trainer('iphone')
    let release
    const real = t.ble.write.getMockImplementation()
    t.ble.write.mockImplementationOnce(async o => real(o))
    t.ble.write.mockImplementationOnce(async o => { await new Promise(r => { release = r }); return real(o) })
    const a = t.link.writeUrgent(releaseFrame())
    const b = t.link.writeUrgent(releaseFrame())
    await a
    await vi.advanceTimersByTimeAsync(5)
    release()
    await b
    expect(t.link.urgents.size).toBe(0)
    const reads = t.ble.read.mock.calls.length
    await vi.advanceTimersByTimeAsync(500)
    expect(t.ble.read.mock.calls.length).toBeGreaterThan(reads)
  })

  it('STOP twice in a running set: both releases go out, and the next set starts and stops', async () => {
    for (const kind of ['web', 'iphone']) {
      const t = await trainer(kind)
      await go(t)
      const p1 = t.s.stop('user'); const p2 = t.s.stop('user')
      expect((await p1).delivered).toBe(true)
      expect((await p2).delivered).toBe(true)
      await vi.advanceTimersByTimeAsync(4000)
      await go(t, 10)
      expect(t.s.state).toBe('running')
      const sent = t.landed().length
      expect((await t.s.stop('user')).delivered).toBe(true)
      expect(t.landed().slice(sent)[0]).toBe(RESET)
    }
  })
})

describe('STOP preempts a queued write on the iPhone link', () => {
  it('a frame in flight and one queued behind it: the release is handed over at once with urgent, and lands first', async () => {
    const t = await trainer('iphone')
    t.ble.holdNextWrite = true
    const first = t.link.write(programFrame({ mode: 'oldSchool', reps: 3, warmupReps: 3, kgPerCable: 5 })).catch(e => e)
    const queued = t.link.write(Uint8Array.of(0x0a, 0, 0, 0)).catch(e => e)
    await vi.advanceTimersByTimeAsync(5)
    expect(t.ble.calls.map(c => c.urgent)).toEqual([false])   // the queued one waits in JS
    const r = await t.s.stop('user')
    expect(r.delivered).toBe(true)
    expect(t.ble.calls[1]).toEqual({ hex: RESET, urgent: true })
    expect(t.ble.landed).toEqual([RESET])
    t.ble.releaseWrites()
    await first; await queued
  })
})

describe('a release that does not get through is sent again', () => {
  const plan = { lifterId: 'ana', lifterName: 'Ana', mode: 'oldSchool', reps: 10, warmupReps: 3, kgPerCable: 10 }
  async function session() {
    const t = new FakeTransport('Vee_A1')
    const s = createVitruvianSession(t, { pollMs: 100, limits: { maxKgPerCable: 40, firstSetMaxKg: 20 } })
    await s.connect()
    return { t, s }
  }

  it('a failed write is tried again at once, and the first that lands counts', async () => {
    const { t, s } = await session()
    const real = t.write.bind(t)
    let n = 0
    t.write = vi.fn(f => (++n <= 2 ? Promise.reject(new Error('write failed')) : real(f)))
    const p = s.stop('user')
    await vi.advanceTimersByTimeAsync(200)
    const r = await p
    expect(r.delivered).toBe(true)
    expect(t.write).toHaveBeenCalledTimes(3)
    expect(s.state).toBe('idle')
  })

  it(`no answer within ${RELEASE_RETRY_MS} ms: another release goes out beside it`, async () => {
    const { t, s } = await session()
    t.holdWrites = true
    const spy = vi.spyOn(t, 'write')
    const p = s.stop('user')
    await vi.advanceTimersByTimeAsync(RELEASE_RETRY_MS - 20)
    expect(spy).toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(40)
    expect(spy).toHaveBeenCalledTimes(2)
    t.holdWrites = false
    t.releaseHeld()
    expect((await p).delivered).toBe(true)
  })

  it('a set: prepare, confirm, start, and the release still goes when the first write hangs', async () => {
    const { t, s } = await session()
    const c = s.prepareSet(plan); s.confirm(c)
    await s.startSet(c)
    expect(s.state).toBe('running')
    t.holdNextWrite = true
    const p = s.stop('user')
    await vi.advanceTimersByTimeAsync(RELEASE_RETRY_MS + 20)
    const r = await p
    expect(r.delivered).toBe(true)
    expect(t.writes.map(w => w.hex).filter(h => h === RESET).length).toBeGreaterThanOrEqual(1)
    t.releaseHeld()
  })
})

describe('the telemetry after a release', () => {
  for (const kind of ['web', 'iphone']) {
    it(`${kind}: the cables read let go: nothing more is sent, no soft stop`, async () => {
      const t = await trainer(kind)
      t.box.load = 10
      await go(t, 10)
      const sent = t.landed().length
      await t.s.stop('user')
      t.box.load = 0.2
      await vi.advanceTimersByTimeAsync(RELEASE_RETRY_MS * 4)
      expect(t.landed().slice(sent)).toEqual([RESET])
    })

    it(`${kind}: the cables still read loaded: the release is sent again, ${RELEASE_CONFIRM_TRIES} times at most`, async () => {
      const t = await trainer(kind)
      t.box.load = 10
      await go(t, 10)
      const sent = t.landed().length
      await t.s.stop('user')
      await vi.advanceTimersByTimeAsync(RELEASE_RETRY_MS * 6)
      // the release; then, each time the telemetry still reads loaded: the release again, and the
      // soft stop 50 00 after it (SOFT STOP FOLLOW-UP, never instead of 0A)
      expect(t.landed().slice(sent)).toEqual([RESET, ...Array(RELEASE_CONFIRM_TRIES).fill([RESET, SOFT_STOP]).flat()])
      expect(t.s.log.filter(e => e.kind === 'release').length).toBe(1 + RELEASE_CONFIRM_TRIES)
      expect(t.s.log.filter(e => e.kind === 'soft-stop').map(e => [e.hex, e.delivered])).toEqual(Array(RELEASE_CONFIRM_TRIES).fill([SOFT_STOP, true]))
    })
  }

  it('never into the next set: once Start is tapped, no more resends', async () => {
    const t = await trainer('web')
    t.box.load = 10
    await go(t, 10)
    await t.s.stop('user')
    const sent = t.landed().length
    const r = trainerPlan({ lifterId: 'u1', lifterName: 'Michael', mode: 'oldSchool', reps: 10, kgPerCable: 10, echoLevel: 'hard', eccentricPct: 75 }, t.settings, t.link.label)
    t.s.prepareSet(r.plan)   // the Start tap: the 3-2-1 begins
    await vi.advanceTimersByTimeAsync(RELEASE_RETRY_MS * 6)
    expect(t.landed().slice(sent)).toEqual([])   // no release, no soft stop
    expect(toHex(releaseFrame())).toBe(RESET)
  })
})

describe('the soft stop follow-up never goes alone and never on a link without a STOP lane', () => {
  it('a FakeTransport (no writeUrgent): the release is resent, no 50 00', async () => {
    const t = new FakeTransport('Vee_A1')
    const s = createVitruvianSession(t, { pollMs: 100, limits: { maxKgPerCable: 40, firstSetMaxKg: 20 } })
    await s.connect()
    await s.stop('user')
    await vi.advanceTimersByTimeAsync(RELEASE_RETRY_MS * 6)
    expect(t.writes.map(w => w.hex).every(h => h === RESET)).toBe(true)
    expect(s.log.some(e => e.kind === 'soft-stop')).toBe(false)
  })
})
