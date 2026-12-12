// @vitest-environment happy-dom
// The iPhone control link (capacitor-transport.ts) over a fake VitruvianBLE plugin
// (fake-ble-plugin.test-helper.js), through the control door the way the trainer screen uses it.
// The same rules as control-session.test.js: STOP first, stop on leaving, nothing resumes, and a
// refused frame never reaches the plugin.
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fakeBlePlugin } from './fake-ble-plugin.test-helper.js'
import {
  controlGate, openControlLink, createTrainerSession, trainerPlan, loadTrainerSettings, recordLoadedSet,
  bindControlLifecycle, bluetoothAvailable,
} from './control.ts'
import { CapacitorControlTransport, nativeVitruvianBle, toBase64, fromBase64 } from './capacitor-transport.ts'
import { ControlWriteRefusedError } from './control-transport.ts'
import { programFrame, echoFrame, officialStopFrame, testerStartFrame, toHex, COMMAND_CHAR_UUID, SAMPLE_CHAR_UUID, SERVICE_UUID, REPS_CHAR_UUID } from './protocol.ts'
import { PROPERTY_CHAR_UUID } from './transport.ts'

const RESET = '0a000000'
const ADMIN = { user: { id: 'u1', name: 'Michael', admin: true } }

const sampleBytes = (posA, posB = posA, status = 0, load = 2.5) => {
  const b = new Uint8Array(26); const v = new DataView(b.buffer)
  v.setInt16(4, Math.round(posA * 10), true); v.setUint16(8, Math.round(load * 100), true)
  v.setInt16(10, Math.round(posB * 10), true); v.setUint16(14, Math.round(load * 100), true)
  v.setUint16(16, status, true)
  return b
}
const memStorage = () => { const m = new Map(); return { getItem: k => m.get(k) ?? null, setItem: (k, v) => m.set(k, String(v)) } }

/** The iPhone app: a MOBILE build in the iOS shell, the plugin registered, no Web Bluetooth. */
const asIphone = () => {
  vi.stubEnv('VITE_MOBILE', '1')
  globalThis.Capacitor = { getPlatform: () => 'ios', isPluginAvailable: n => n === 'VitruvianBLE' }
}

async function trainer({ known = true, devices } = {}) {
  const box = { pos: 0, status: 0 }
  const ble = fakeBlePlugin({ ...(devices ? { devices } : {}), sample: () => sampleBytes(box.pos, box.pos, box.status) })
  const storage = memStorage()
  const pass = await controlGate(async () => ADMIN)
  if (known) recordLoadedSet('Vee_TEST1', 'u1', 1, storage)
  const settings = loadTrainerSettings(storage)
  const events = []
  const link = openControlLink(pass, { plugin: ble, onEvent: e => events.push(e) })
  await link.connect()
  const s = createTrainerSession(pass, link)
  const alarms = []; s.on('alarm', a => alarms.push(a))
  const finished = []; s.on('finished', r => finished.push(r))
  return { ble, box, settings, pass, link, s, alarms, finished, events, storage }
}

const choice = (over = {}) => ({ lifterId: 'u1', lifterName: 'Michael', mode: 'oldSchool', reps: 3, kgPerCable: 5, echoLevel: 'hard', eccentricPct: 75, ...over })

async function go(t, over = {}) {
  const r = trainerPlan(choice(over))
  if (r.errors) throw new Error(r.errors.join(','))
  const c = t.s.prepareSet(r.plan)
  t.s.confirm(c)
  await t.s.startSet(c)
  return c
}

beforeEach(() => {
  vi.stubEnv('VITE_VITRUVIAN', '1')
  asIphone()
  vi.useFakeTimers()
})
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllEnvs()
  delete globalThis.Capacitor
})

describe('picking the iPhone link', () => {
  it('a MOBILE iOS build with the plugin counts as Bluetooth; the web, Android or a web build do not', () => {
    expect(nativeVitruvianBle()).toBe(true)
    expect(bluetoothAvailable()).toBe(true)
    globalThis.Capacitor = { getPlatform: () => 'ios', isPluginAvailable: () => false }
    expect(bluetoothAvailable()).toBe(false)
    globalThis.Capacitor = { getPlatform: () => 'android', isPluginAvailable: () => true }
    expect(bluetoothAvailable()).toBe(false)
    asIphone()
    vi.stubEnv('VITE_MOBILE', '0')
    expect(bluetoothAvailable()).toBe(false)
  })

  it('the gate passes on the iPhone and the door hands out the plugin link, touching nothing until connect', async () => {
    const pass = await controlGate(async () => ADMIN)
    expect(pass).not.toBeNull()
    const ble = fakeBlePlugin()
    const link = openControlLink(pass, { plugin: ble })
    expect(link).toBeInstanceOf(CapacitorControlTransport)
    expect(ble.scan).not.toHaveBeenCalled()
    // open to everyone (2026-12-12): no account needed, the server not asked
    expect(await controlGate(null)).not.toBeNull()
  })

  it('bytes cross the bridge as base64', () => {
    const b = programFrame({ mode: 'oldSchool', reps: 8, warmupReps: 3, kgPerCable: 5 })
    expect(toHex(fromBase64(toBase64(b)))).toBe(toHex(b))
    expect(toBase64(Uint8Array.of(0x0a, 0, 0, 0))).toBe('CgAAAA==')
  })

  it('the Swift plugin names the same service and characteristics as protocol.ts', () => {
    const swift = readFileSync(join(process.cwd(), 'ios/App/App/VitruvianBLEPlugin.swift'), 'utf8') // vitest runs in frontend/
    for (const [name, uuid] of [['serviceUUID', SERVICE_UUID], ['commandUUID', COMMAND_CHAR_UUID], ['sampleUUID', SAMPLE_CHAR_UUID], ['propertyUUID', PROPERTY_CHAR_UUID]]) {
      expect(swift, name).toMatch(new RegExp(`static let ${name} = CBUUID\\(string: "${uuid}"\\)`))
    }
    expect(swift).toMatch(/namePrefixes = \["Vee", "Vitruvian"\]/)
    // A byte pipe: no frame is built in Swift.
    expect(swift).not.toMatch(/0x0[aA]|0x4[eE]|programFrame|echoFrame/)
  })
})

describe('connecting', () => {
  it('scans, connects, subscribes reps first, writes nothing, polls the sample (100 ms) and property (500 ms)', async () => {
    const t = await trainer()
    expect(t.link.connected).toBe(true)
    expect(t.link.label).toBe('Vee_TEST1')
    expect(t.ble.connect).toHaveBeenCalledWith({ id: 'dev-1' })
    expect(t.ble.startNotifications.mock.calls.map(([o]) => o.uuid)[0]).toBe(REPS_CHAR_UUID)
    expect(t.ble.startNotifications.mock.calls.map(([o]) => o.uuid)).not.toContain(COMMAND_CHAR_UUID)
    expect(t.ble.write).not.toHaveBeenCalled()
    t.ble.read.mockClear()
    await vi.advanceTimersByTimeAsync(1200)
    const reads = t.ble.read.mock.calls.map(([o]) => o.uuid)
    expect(reads.filter(u => u === SAMPLE_CHAR_UUID).length).toBeGreaterThanOrEqual(8)
    expect(reads.filter(u => u === PROPERTY_CHAR_UUID).length).toBeGreaterThanOrEqual(2)
    expect(reads.filter(u => u === PROPERTY_CHAR_UUID).length).toBeLessThanOrEqual(3)
  })

  it('rep notifications reach the session; other notifications only the log', async () => {
    const t = await trainer()
    const got = []
    t.link.onReps(b => got.push(toHex(b)))
    t.ble.notify(REPS_CHAR_UUID, [1, 2, 3])
    t.ble.notify('67d0dae0-5bfc-4ea2-acc9-ac784dee7f29', [9])
    expect(got).toEqual(['010203'])
    expect(t.events.filter(e => e.kind === 'notify')).toHaveLength(2)
  })

  it('no machine, or several without a choice: refuses, names them, and stays disconnected', async () => {
    const pass = await controlGate(async () => ADMIN)
    const none = openControlLink(pass, { plugin: fakeBlePlugin({ devices: [] }) })
    await expect(none.connect()).rejects.toThrow(/no Vitruvian found/)
    const two = fakeBlePlugin({ devices: [{ id: 'a', name: 'Vee_A', rssi: -40 }, { id: 'b', name: 'Vee_B', rssi: -60 }] })
    const link = openControlLink(pass, { plugin: two })
    await expect(link.connect()).rejects.toThrow(/Vee_A, Vee_B/)
    expect(two.connect).not.toHaveBeenCalled()
    expect(link.connected).toBe(false)
    const chosen = new CapacitorControlTransport(two, { maxKgPerCable: 15, chooseDevice: ds => ds[1] })
    await chosen.connect()
    expect(two.connect).toHaveBeenCalledWith({ id: 'b' })
    await chosen.disconnect()
  })

  it('refuses a link that cannot carry a 96-byte frame in one write', async () => {
    const ble = fakeBlePlugin({ maxWrite: 20 })
    const link = new CapacitorControlTransport(ble, { maxKgPerCable: 15 })
    await expect(link.connect()).rejects.toThrow(/96/)
    expect(link.connected).toBe(false)
    expect(ble.disconnect).toHaveBeenCalled()
  })
})

describe('STOP is a priority path', () => {
  it('goes out while the program frame is still in flight, and nothing queued goes before it', async () => {
    const t = await trainer()
    t.ble.holdNextWrite = true
    const start = go(t).catch(e => e)
    await vi.advanceTimersByTimeAsync(5)
    expect(t.ble.landed).toEqual([])
    const stop = t.s.stop()
    await vi.advanceTimersByTimeAsync(1)
    // the release went to the plugin at once, marked urgent, while the program frame waits
    expect(t.ble.calls.map(c => [c.hex.slice(0, 2), c.urgent])).toEqual([['04', false], ['0a', true]])
    expect(t.ble.landed).toEqual([RESET])
    t.ble.releaseWrites()
    await vi.advanceTimersByTimeAsync(50)
    expect((await stop).delivered).toBe(true)
    await start
    await vi.advanceTimersByTimeAsync(50)
    expect(t.ble.landed[t.ble.landed.length - 1]).toBe(RESET)
    expect(t.s.state).toBe('idle')
  })

  it('is not held up by a sample read that never answers; queued writes wait for it', async () => {
    const t = await trainer()
    await vi.advanceTimersByTimeAsync(150)
    t.ble.holdReads = true
    await vi.advanceTimersByTimeAsync(150)
    const init = t.s.initialize().catch(e => e)
    await vi.advanceTimersByTimeAsync(5)
    const r = await t.s.stop()
    expect(r.delivered).toBe(true)
    expect(t.ble.calls[0]).toEqual({ hex: RESET, urgent: true })
    t.ble.releaseReads()
    await vi.advanceTimersByTimeAsync(100)
    await init
  })

  it('the urgent lane carries the release and its soft-stop follow-up (50 00) only', async () => {
    const t = await trainer()
    await expect(t.link.writeUrgent(testerStartFrame())).rejects.toBeInstanceOf(ControlWriteRefusedError)
    await expect(t.link.writeUrgent(programFrame({ mode: 'oldSchool', reps: 3, warmupReps: 3, kgPerCable: 5 }))).rejects.toBeInstanceOf(ControlWriteRefusedError)
    expect(t.ble.write).not.toHaveBeenCalled()
    await t.link.writeUrgent(officialStopFrame())
    expect(t.ble.calls).toEqual([{ hex: '5000', urgent: true }])
    // never on the plain lane
    await expect(t.link.write(officialStopFrame())).rejects.toBeInstanceOf(ControlWriteRefusedError)
  })
})

describe('a refused frame never reaches the plugin', () => {
  it('over the protocol maximum, progression, or not a trainer frame: refused before the bridge', async () => {
    const t = await trainer()
    // 100 kg per cable is the most a frame may carry; the bytes of one at 100.5 kg are refused.
    const over = programFrame({ mode: 'oldSchool', reps: 8, warmupReps: 3, kgPerCable: 100 })
    const v = new DataView(over.buffer, over.byteOffset, over.byteLength)
    v.setFloat32(0x54, 110.5, true); v.setFloat32(0x58, 100.5, true)
    await expect(t.link.write(over)).rejects.toBeInstanceOf(ControlWriteRefusedError)
    await expect(t.link.write(programFrame({ mode: 'oldSchool', reps: 8, warmupReps: 3, kgPerCable: 5, progressionKg: 1 }))).rejects.toBeInstanceOf(ControlWriteRefusedError)
    await expect(t.link.write(testerStartFrame())).rejects.toBeInstanceOf(ControlWriteRefusedError)
    await expect(t.link.write(Uint8Array.of(0x50, 0))).rejects.toBeInstanceOf(ControlWriteRefusedError)
    expect(t.ble.write).not.toHaveBeenCalled()
    expect(t.ble.setStopOnBackground).not.toHaveBeenCalled()
    expect(t.events.filter(e => e.kind === 'refused')).toHaveLength(4)
  })
})

describe('leaving: backgrounded, hidden, a drop; no resume', () => {
  it('a loaded set arms the release in the plugin before the frame goes; STOP disarms it', async () => {
    const t = await trainer()
    await go(t)
    const armOrder = t.ble.setStopOnBackground.mock.invocationCallOrder[0]
    expect(t.ble.armed).toBe(RESET)
    expect(armOrder).toBeLessThan(t.ble.write.mock.invocationCallOrder[0])
    await t.s.stop()
    await vi.advanceTimersByTimeAsync(10)
    expect(t.ble.armed).toBeNull()
  })

  it('Echo arms it too', async () => {
    const t = await trainer()
    const c = await go(t, { mode: 'echo', reps: 8 })
    expect(t.ble.landed).toEqual([toHex(echoFrame({ level: 'hard', warmupReps: 3, reps: 8, eccentricPct: 75 }))])
    expect(c.kgPerCable).toBeNull()
    expect(t.ble.armed).toBe(RESET)
  })

  it('the app leaves the screen mid-set: the plugin sends the release, then drops; the set is over', async () => {
    const t = await trainer()
    await go(t)
    t.ble.background()
    expect(t.ble.landed[t.ble.landed.length - 1]).toBe(RESET)
    expect(t.link.connected).toBe(false)
    expect(t.s.state).toBe('disconnected')
    expect(t.finished[0].reason).toBe('disconnect')
    expect(t.events.find(e => e.kind === 'state' && e.state === 'disconnected').detail).toMatch(/left the screen/)
  })

  it('page hidden mid-set (the page still awake): stop first, then disconnect', async () => {
    const t = await trainer()
    await go(t)
    const gone = vi.fn()
    const unbind = bindControlLifecycle(t.s, gone)
    Object.defineProperty(document, 'visibilityState', { value: 'hidden', configurable: true })
    document.dispatchEvent(new Event('visibilitychange'))
    await vi.advanceTimersByTimeAsync(50)
    const lastWrite = Math.max(...t.ble.write.mock.invocationCallOrder)
    expect(t.ble.calls[t.ble.calls.length - 1]).toEqual({ hex: RESET, urgent: true })
    expect(t.ble.disconnect).toHaveBeenCalled()
    expect(t.ble.disconnect.mock.invocationCallOrder[0]).toBeGreaterThan(lastWrite)
    expect(t.link.connected).toBe(false)
    expect(gone).toHaveBeenCalled()
    unbind()
    Object.defineProperty(document, 'visibilityState', { value: 'visible', configurable: true })
  })

  it('a Bluetooth drop mid-set: alarm, set over; a reconnect starts idle, sends nothing and never resumes', async () => {
    const t = await trainer()
    await go(t)
    const n = t.ble.calls.length
    const drops = vi.fn(); t.link.onDisconnect(drops)
    t.ble.drop()
    expect(drops).toHaveBeenCalledTimes(1)
    expect(t.s.state).toBe('disconnected')
    expect(t.alarms.map(a => a.kind)).toContain('link-lost-during-set')
    expect(t.finished[0].reason).toBe('disconnect')
    // writes after the drop fail; no polling either
    await expect(t.link.write(Uint8Array.of(0x0a, 0, 0, 0))).rejects.toThrow(/not connected/)
    await t.link.connect()
    const again = createTrainerSession(t.pass, t.link)
    expect(again.state).toBe('idle')
    t.box.pos = 100
    await vi.advanceTimersByTimeAsync(5000)
    expect(t.ble.calls.length).toBe(n)
    expect(again.loadedKg).toBeNull()
    expect(t.ble.armed).toBeNull()
  })

  it('a link an earlier page left up (a reload mid-set): released and dropped before the new connect', async () => {
    const ble = fakeBlePlugin()
    ble.connected = true
    ble.armed = RESET
    const pass = await controlGate(async () => ADMIN)
    const link = openControlLink(pass, { plugin: ble })
    await link.connect()
    expect(ble.landed).toEqual([RESET])
    expect(link.connected).toBe(true)
    expect(ble.connect).toHaveBeenCalledTimes(1)
  })

  it('a drop the page slept through: the next failed read ends the link and the set', async () => {
    const t = await trainer()
    await go(t)
    t.ble.vanish()
    await vi.advanceTimersByTimeAsync(300)
    expect(t.link.connected).toBe(false)
    expect(t.s.state).toBe('disconnected')
    expect(t.finished[0].reason).toBe('disconnect')
  })

  it("an old connection's late events are ignored", async () => {
    const t = await trainer()
    const old = [...t.ble.addListener.mock.calls]
    t.ble.drop()
    await t.link.connect()
    const drops = vi.fn(); t.link.onDisconnect(drops)
    const oldDisconnect = old.find(([ev]) => ev === 'disconnected')[1]
    oldDisconnect({ reason: 'peripheral' })
    expect(drops).not.toHaveBeenCalled()
    expect(t.link.connected).toBe(true)
  })
})

// SAFETY regression (owner, TestFlight build 5, 2026-12-11): the warm-up setting at 1, Old School
// 10 reps, and the weight let go after the 8th rep; Echo did not run. The machine does 3
// calibration reps whatever the frame says, so 10 + 1 = 11 at 0x04 left it 8 working reps. Below, a
// simulated machine that behaves that way: 3 calibration reps always, then working reps until the
// frame's rep byte, counted on its own reps characteristic (24-byte romCount / setCount) and moving
// the handles for the position counter. A stale 1 from a caller (build 5's stored setting) must not
// end the set before the 10th working rep, by the machine's count or by the app's.
describe('calibration reps: a machine that always does 3 (build 5 let go after 8 of 10)', () => {
  const rep = async t => { for (const p of [0, 35, 70, 105, 140, 105, 70, 35, 0]) { t.box.pos = p; await vi.advanceTimersByTimeAsync(110) } }
  const reps24 = (rom, set) => { const b = new Uint8Array(24); b[16] = rom; b[20] = set; return [...b] }
  const MACHINE_CALIBRATION = 3

  for (const counters of [true, false]) {
    it(`${counters ? 'machine counters' : 'handle positions only'}: a stale 1 still sends 3, and no release before the 10th working rep`, async () => {
      const t = await trainer()
      const finishedAt = []
      const c = await go(t, { reps: 10, warmupReps: 1 })
      const programHex = t.ble.landed.at(-1)
      const sent = t.ble.landed.length
      // The machine reads its total from 0x04, does its 3 calibration reps first, and lets go of
      // the weight on its own after its last working rep (total - 3).
      const total = parseInt(programHex.slice(8, 10), 16)
      const machineLetGoAfterWorkingRep = total - MACHINE_CALIBRATION
      for (let n = 1; n <= total; n++) {
        await rep(t)
        if (counters) t.ble.notify(REPS_CHAR_UUID, reps24(Math.min(n, MACHINE_CALIBRATION), Math.max(0, n - MACHINE_CALIBRATION)))
        // The release after the last rep waits for the next sample with the handles at the bottom.
        await vi.advanceTimersByTimeAsync(n === total ? 300 : 20)
        if (t.finished.length && !finishedAt.length) finishedAt.push(n - MACHINE_CALIBRATION)
        if (n < total) {
          expect(t.ble.landed.slice(sent), `no release during working rep ${n - MACHINE_CALIBRATION}`).toEqual([])
          expect(t.finished, `still running at machine rep ${n}`).toEqual([])
        }
      }
      // Build 5: 11 at 0x04, the machine let go after working rep 8. Now: after the 10th, and the
      // app's own release comes at that same rep, never before.
      expect(machineLetGoAfterWorkingRep).toBe(10)
      expect(finishedAt).toEqual([10])
      expect(t.finished[0]).toMatchObject({ reason: 'complete', working: 10, warmup: 3 })
      expect(c.warmupReps).toBe(3)
      expect(programHex).toBe(toHex(programFrame({ mode: 'oldSchool', reps: 10, warmupReps: 3, kgPerCable: 5 })))
      expect(t.ble.landed.slice(sent)).toContain(RESET)
    })
  }

  it("Echo sends build 3's exact bytes (warm-up 3), even with a stale 1", async () => {
    const t = await trainer()
    await go(t, { mode: 'echo', echoLevel: 'hard', reps: 10, eccentricPct: 75, kgPerCable: undefined, warmupReps: 1 })
    // Build 3 (beb94b119), hard, 10 reps, eccentric 75 %: workoutmachineappfree's own bytes
    // (protocol.test.js JS_ECHO; Cable TrainerProtocolTest.kt:46).
    expect(t.ble.landed.at(-1)).toBe('4e000000030a00004b003200cdcccc3d0000803f00004842000000000000c8c2')
  })
})
