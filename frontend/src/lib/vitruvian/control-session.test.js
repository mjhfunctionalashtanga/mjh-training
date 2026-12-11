// @vitest-environment happy-dom
// Machine control end to end over the fake navigator.bluetooth (fake-bluetooth.test-helper.js):
// the control door (control.ts) -> the control link (control-transport.ts) -> the session.
// Every safety rule of the trainer brief has a case here. Nothing touches a machine.
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { fakeBluetooth } from './fake-bluetooth.test-helper.js'
import {
  controlGate, gateStillHolds, gateCheck, openControlLink, createTrainerSession, trainerPlan, loadTrainerSettings, saveCap, recordLoadedSet,
  setCapFor, deviceHasRun, lifterHasRun, bindControlLifecycle, passIsAdmin, effectiveSettings, coachTools, partnerTools,
  DEFAULT_CAP_KG, DEVICE_FIRST_SET_MAX_KG, SETTINGS_KEY,
} from './control.ts'
import { controlWriteProblem, ControlWriteRefusedError } from './control-transport.ts'
import { programFrame, echoFrame, initPresetFrame, officialStopFrame, testerStartFrame, toHex } from './protocol.ts'

const RESET = '0a000000'
const PRESET = toHex(initPresetFrame())
const ADMIN = { user: { id: 'u1', name: 'Michael', admin: true } }
const MEMBER = { user: { id: 'u9', name: 'Ana', admin: false, vitruvian: true } }

/** A 26-byte sample like Michael's machine sends: positions raw = value × 10, load u16 / 100, status @16. */
const sampleBytes = (posA, posB = posA, status = 0, load = 2.5) => {
  const b = new Uint8Array(26); const v = new DataView(b.buffer)
  v.setInt16(4, Math.round(posA * 10), true); v.setUint16(8, Math.round(load * 100), true)
  v.setInt16(10, Math.round(posB * 10), true); v.setUint16(14, Math.round(load * 100), true)
  v.setUint16(16, status, true)
  return b
}
const reps24 = (rom, set) => { const b = new Uint8Array(24); b[16] = rom; b[20] = set; return b }

const memStorage = () => { const m = new Map(); return { getItem: k => m.get(k) ?? null, setItem: (k, v) => m.set(k, String(v)) } }
const setBluetooth = bt => Object.defineProperty(navigator, 'bluetooth', { value: bt, configurable: true, writable: true })

/** A connected trainer session on a fake machine. `pos` drives the sample the machine returns. */
async function trainer({ strict = true, known = true, cap = DEFAULT_CAP_KG, name = 'Vee_TEST1', me = ADMIN, lifter = 'u1' } = {}) {
  const box = { pos: 0, posB: null, status: 0, load: 2.5 }
  const fake = fakeBluetooth({ name, strict, sample: () => sampleBytes(box.pos, box.posB ?? box.pos, box.status, box.load) })
  setBluetooth(fake.bluetooth)
  const storage = memStorage()
  const adminPass = await controlGate(async () => ADMIN)
  saveCap(adminPass, cap, storage)
  if (known) recordLoadedSet(name, lifter, 1, storage)
  const pass = await controlGate(async () => me)
  const settings = effectiveSettings(pass, loadTrainerSettings(storage))
  const link = openControlLink(pass, { capKg: loadTrainerSettings(storage).capKg, bluetooth: fake.bluetooth })
  await link.connect()
  const s = createTrainerSession(pass, link, loadTrainerSettings(storage), storage)
  const alarms = []; s.on('alarm', a => alarms.push(a))
  const stops = []; s.on('stopped', r => stops.push(r))
  const finished = []; s.on('finished', r => finished.push(r))
  return { fake, box, storage, settings, pass, link, s, alarms, stops, finished, landed: () => fake.command.landed }
}

const choice = (over = {}) => ({ lifterId: 'u1', lifterName: 'Michael', mode: 'oldSchool', reps: 3, kgPerCable: 5, echoLevel: 'hard', eccentricPct: 75, ...over })

/** prepare -> confirm -> start, the way the screen does at the end of the countdown. */
async function go(t, over = {}) {
  const r = trainerPlan(choice(over), t.settings, t.link.label)
  if (r.errors) throw new Error(r.errors.join(','))
  const c = t.s.prepareSet(r.plan)
  t.s.confirm(c)
  await t.s.startSet(c)
  return c
}

/** Moves the handles through one rep (100 ms per step, as the poll runs). */
async function oneRep(t, top = 140) {
  for (const p of [0, 35, 70, 105, top, 105, 70, 35, 0]) { t.box.pos = p; await vi.advanceTimersByTimeAsync(110) }
}

beforeEach(() => {
  vi.stubEnv('VITE_VITRUVIAN', '1')
  vi.useFakeTimers()
})
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllEnvs()
  setBluetooth(undefined)
})

describe('sequences (workoutmachineappfree, device.js)', () => {
  it('connect writes nothing; initialize sends 0A 00 00 00, 50 ms, the init preset (sendInit:252-267)', async () => {
    const t = await trainer()
    expect(t.landed()).toEqual([])
    const p = t.s.initialize()
    await vi.advanceTimersByTimeAsync(60)
    await p
    expect(t.landed()).toEqual([RESET, PRESET])
    // every write with response, as device.js:225 and his machine's command characteristic
    expect(t.fake.command.writeValueWithResponse).toHaveBeenCalledTimes(2)
    expect(t.fake.command.writeValueWithoutResponse).not.toHaveBeenCalled()
  })

  it('a set starts with its mode frame alone (startProgram:282-318) and STOP sends 0A 00 00 00', async () => {
    const t = await trainer()
    const c = await go(t, { kgPerCable: 5, reps: 8 })
    expect(t.landed()).toEqual([c.frameHex])
    expect(c.frameHex).toBe(toHex(programFrame({ mode: 'oldSchool', reps: 8, warmupReps: 3, kgPerCable: 5 })))
    expect(t.s.state).toBe('running')
    await t.s.stop()
    expect(t.landed()).toEqual([c.frameHex, RESET])
  })

  it('Echo sends its 32-byte frame (startEcho:327-340), warm-up 3', async () => {
    const t = await trainer()
    const c = await go(t, { mode: 'echo', reps: 8, eccentricPct: 75 })
    expect(t.landed()).toEqual([toHex(echoFrame({ level: 'hard', warmupReps: 3, reps: 8, eccentricPct: 75 }))])
    expect(c.kgPerCable).toBeNull()
  })

  // Owner, 2026-12-11: "I want 150", for everyone. The session takes 0..150 (the protocol's own top).
  for (const [who, me, lifter] of [['an admin', ADMIN, 'u1'], ['a member', MEMBER, 'u9']]) {
    it(`Echo eccentric up to 150 % for ${who}, 150 sent byte for byte; 155 refused, nothing sent`, async () => {
      const t = await trainer({ me, lifter })
      const ana = { lifterId: lifter, lifterName: 'Ana' }
      expect(() => t.s.prepareSet({ ...ana, mode: 'echo', reps: 8, warmupReps: 3, echoLevel: 'hard', eccentricPct: 155 })).toThrow(/155% is over the 150% limit/)
      expect(t.landed()).toEqual([])
      await go(t, { ...ana, mode: 'echo', reps: 10, eccentricPct: 150 })
      // workoutmachineappfree buildEchoControl, hard, warm-up 3, 10 reps, 150 % (protocol.test.js JS_ECHO)
      expect(t.landed()).toEqual(['4e000000030a000096003200cdcccc3d0000803f00004842000000000000c8c2'])
    })
  }

  it('polls the sample and the property characteristic (the 500 ms keep-alive, device.js:385)', async () => {
    const t = await trainer()
    await vi.advanceTimersByTimeAsync(1200)
    expect(t.fake.sample.readValue.mock.calls.length).toBeGreaterThanOrEqual(8)
    expect(t.fake.property.readValue.mock.calls.length).toBeGreaterThanOrEqual(2)
  })
})

describe('STOP is a priority path', () => {
  it('lands while the program frame is still in flight (Chrome: one operation per characteristic)', async () => {
    const t = await trainer({ strict: true })
    t.fake.command.holdNextWrite = true
    const start = go(t).catch(e => e)
    await vi.advanceTimersByTimeAsync(5)
    expect(t.landed()).toEqual([])
    const stop = t.s.stop()
    await vi.advanceTimersByTimeAsync(100)
    // the release was tried at once and is retrying against the busy characteristic
    expect(t.fake.command.writeValueWithResponse.mock.calls.length).toBeGreaterThanOrEqual(3)
    t.fake.command.releaseWrites()
    await vi.advanceTimersByTimeAsync(50)
    expect((await stop).delivered).toBe(true)
    await start
    await vi.advanceTimersByTimeAsync(50)
    // program, release, and a second release so the last word is "let go"
    expect(t.landed().map(h => h.slice(0, 2))).toEqual(['04', '0a', '0a'])
    expect(t.s.state).toBe('idle')
  })

  it('goes out first when the browser allows it, ahead of the frame in flight', async () => {
    const t = await trainer({ strict: false })
    t.fake.command.holdNextWrite = true
    const start = go(t).catch(e => e)
    await vi.advanceTimersByTimeAsync(5)
    expect((await t.s.stop()).delivered).toBe(true)
    expect(t.landed()).toEqual([RESET])
    t.fake.command.releaseWrites()
    await start
    await vi.advanceTimersByTimeAsync(20)
    expect(t.landed().map(h => h.slice(0, 2))).toEqual(['0a', '04', '0a'])
  })

  it('is not held up by a sample read that never answers', async () => {
    const t = await trainer()
    await go(t)
    t.fake.sample.holdReads = true
    await vi.advanceTimersByTimeAsync(300)
    const r = await t.s.stop()
    expect(r.delivered).toBe(true)
    expect(t.landed()[t.landed().length - 1]).toBe(RESET)
  })

  it('the urgent lane carries the release only', async () => {
    const t = await trainer()
    await expect(t.link.writeUrgent(programFrame({ mode: 'oldSchool', reps: 3, warmupReps: 3, kgPerCable: 5 }))).rejects.toThrow(ControlWriteRefusedError)
    expect(t.fake.command.writeValueWithResponse).not.toHaveBeenCalled()
  })
})

describe('hard weight cap per cable (admin setting, default 15 kg)', () => {
  it('defaults to 15 kg; the admin can change it within 1..100', async () => {
    setBluetooth(fakeBluetooth().bluetooth)
    const pass = await controlGate(async () => ADMIN)
    const st = memStorage()
    expect(loadTrainerSettings(st).capKg).toBe(15)
    expect(saveCap(pass, 20, st).capKg).toBe(20)
    expect(loadTrainerSettings(st).capKg).toBe(20)
    expect(() => saveCap(pass, 0, st)).toThrow(RangeError)
    expect(() => saveCap(pass, 100.5, st)).toThrow(RangeError)
    expect(() => saveCap(pass, NaN, st)).toThrow(RangeError)
    // unreadable or edited storage: defaults
    st.setItem(SETTINGS_KEY, '{"capKg":500}')
    expect(loadTrainerSettings(st).capKg).toBe(15)
    st.setItem(SETTINGS_KEY, 'not json')
    expect(loadTrainerSettings(st)).toEqual({ capKg: 15, devices: {}, lifters: {} })
  })

  it('over the cap is refused before any frame is encoded or written', async () => {
    const t = await trainer()
    expect(trainerPlan(choice({ kgPerCable: 15.5 }), t.settings, t.link.label)).toEqual({ errors: ['over-cap'] })
    // and the session refuses it on its own too (no trainerPlan in the way)
    expect(() => t.s.prepareSet({ lifterId: 'u1', lifterName: 'M', mode: 'oldSchool', reps: 3, warmupReps: 3, kgPerCable: 15.5 })).toThrow(/over the 15 kg/)
    expect(t.fake.command.writeValueWithResponse).not.toHaveBeenCalled()
  })

  it('the link refuses a frame over the cap, and anything that is not a trainer frame, before Bluetooth', async () => {
    const t = await trainer()
    for (const f of [
      programFrame({ mode: 'oldSchool', reps: 3, warmupReps: 3, kgPerCable: 15.5 }),
      programFrame({ mode: 'oldSchool', reps: 3, warmupReps: 3, kgPerCable: 10, progressionKg: 1 }),
      officialStopFrame(), testerStartFrame(), Uint8Array.of(0, 0, 0, 0), Uint8Array.of(0x11, 0, 0, 0),
    ]) await expect(t.link.write(f)).rejects.toThrow(ControlWriteRefusedError)
    expect(t.fake.command.writeValueWithResponse).not.toHaveBeenCalled()
    expect(controlWriteProblem(programFrame({ mode: 'oldSchool', reps: 3, warmupReps: 3, kgPerCable: 15 }), 15)).toBeNull()
  })

  it('the first set ever on a machine is capped at 5 kg per cable, and Echo may not be it', async () => {
    const t = await trainer({ known: false })
    expect(deviceHasRun(t.settings, 'Vee_TEST1')).toBe(false)
    expect(setCapFor(t.settings, 'Vee_TEST1', 'u1')).toBe(DEVICE_FIRST_SET_MAX_KG)
    expect(trainerPlan(choice({ kgPerCable: 5.5 }), t.settings, 'Vee_TEST1')).toEqual({ errors: ['over-cap'] })
    expect(trainerPlan(choice({ mode: 'echo' }), t.settings, 'Vee_TEST1')).toEqual({ errors: ['echo-first-set'] })
    expect(() => t.s.prepareSet({ lifterId: 'u1', lifterName: 'M', mode: 'oldSchool', reps: 3, warmupReps: 3, kgPerCable: 5.5 })).toThrow(/first-set limit of 5 kg/)
    await go(t, { kgPerCable: 5 })
    const after = recordLoadedSet('Vee_TEST1', 'u1', 2, t.storage)
    expect(setCapFor(after, 'Vee_TEST1', 'u1')).toBe(15)
    // a cap set below 5 wins over the first-set rule
    expect(setCapFor({ capKg: 3, devices: {} }, 'Vee_X', 'u1')).toBe(3)
  })

  it('the 5 kg first set is per PERSON per machine: a known machine, a new person, still 5 kg', async () => {
    // u1 has run sets on this machine; Andrea never has.
    const t = await trainer({ known: true })
    expect(lifterHasRun(t.settings, 'Vee_TEST1', 'u1')).toBe(true)
    expect(lifterHasRun(t.settings, 'Vee_TEST1', 'u_andrea')).toBe(false)
    const andrea = { lifterId: 'u_andrea', lifterName: 'Andrea' }
    expect(trainerPlan(choice({ ...andrea, kgPerCable: 6 }), t.settings, 'Vee_TEST1')).toEqual({ errors: ['over-cap'] })
    expect(trainerPlan(choice({ ...andrea, mode: 'echo' }), t.settings, 'Vee_TEST1')).toEqual({ errors: ['echo-first-set'] })
    // the session refuses it on its own, with no trainerPlan in the way
    expect(() => t.s.prepareSet({ ...andrea, mode: 'oldSchool', reps: 3, warmupReps: 3, kgPerCable: 6 })).toThrow(/first-set limit of 5 kg/)
    // u1 may go straight to 12 on the same connection
    await go(t, { kgPerCable: 12 })
    await t.s.stop('user')
    // Andrea at 5: then a live change above 5 is refused during her first set
    await go(t, { ...andrea, kgPerCable: 5, reps: 5 })
    await expect(t.s.changeWeight(7.5)).rejects.toThrow()
    await t.s.stop('user')
    // her second set may rise (5 kg a set at most)
    recordLoadedSet('Vee_TEST1', 'u_andrea', 3, t.storage)
    const after = effectiveSettings(t.pass, loadTrainerSettings(t.storage))
    expect(trainerPlan(choice({ ...andrea, kgPerCable: 10 }), after, 'Vee_TEST1').plan).toBeTruthy()
    await go({ ...t, settings: after }, { ...andrea, kgPerCable: 10 })
    // guests are never known
    recordLoadedSet('Vee_TEST1', 'guest:1', 4, t.storage)
    expect(lifterHasRun(loadTrainerSettings(t.storage), 'Vee_TEST1', 'guest:1')).toBe(false)
  })

  it('after the first set, the next one on the same connection may go up (5 kg a set at most), within the cap', async () => {
    const t = await trainer({ known: false })
    await go(t, { kgPerCable: 5 })
    await t.s.stop('user')
    const after = recordLoadedSet('Vee_TEST1', 'u1', 2, t.storage)
    // 15 is within the cap but 10 kg up from the last set: refused by the session's step rule
    expect(trainerPlan(choice({ kgPerCable: 15 }), after, 'Vee_TEST1').plan).toBeTruthy()
    expect(() => t.s.prepareSet(trainerPlan(choice({ kgPerCable: 15 }), after, 'Vee_TEST1').plan)).toThrow(/more than 5 kg up/)
    const n = t.landed().length
    await go({ ...t, settings: after }, { kgPerCable: 10 })
    expect(t.landed().slice(n)).toEqual([toHex(programFrame({ mode: 'oldSchool', reps: 3, warmupReps: 3, kgPerCable: 10 }))])
  })
})

describe('weight changes during a set: +2.5 kg per step at most', () => {
  it('refuses a bigger step or one over the cap, sends nothing for it', async () => {
    const t = await trainer()
    await go(t, { kgPerCable: 10, reps: 5 })
    const n = t.landed().length
    await expect(t.s.changeWeight(13)).rejects.toThrow(/2.5 kg up/)
    await expect(t.s.changeWeight(NaN)).rejects.toThrow(RangeError)
    expect(t.landed().length).toBe(n)
  })

  it('a +2.5 kg step during the warm-up resends the set at the new weight (Cable web app: reset, 50 ms, frame)', async () => {
    const t = await trainer()
    await go(t, { kgPerCable: 10, reps: 5 })
    const p = t.s.changeWeight(12.5)
    await vi.advanceTimersByTimeAsync(60)
    await p
    const last = t.landed().slice(-2)
    expect(last).toEqual([RESET, toHex(programFrame({ mode: 'oldSchool', reps: 5, warmupReps: 3, kgPerCable: 12.5 }))])
    expect(t.s.loadedKg).toBe(12.5)
    // going down is always fine
    const q = t.s.changeWeight(5)
    await vi.advanceTimersByTimeAsync(60)
    await q
    expect(t.s.loadedKg).toBe(5)
  })

  it('on the first set ever the 5 kg cap holds mid-set too', async () => {
    const t = await trainer({ known: false })
    await go(t, { kgPerCable: 5 })
    await expect(t.s.changeWeight(7.5)).rejects.toThrow(/over the 5 kg/)
  })

  it('is refused after the warm-up and for Echo', async () => {
    const t = await trainer()
    await go(t, { kgPerCable: 10, reps: 10 })
    for (let i = 0; i < 3; i++) await oneRep(t)
    expect(t.s.inWarmup).toBe(false)
    await expect(t.s.changeWeight(10.5)).rejects.toThrow(/warm-up/)
    await t.s.stop()
    await go(t, { mode: 'echo' })
    await expect(t.s.changeWeight(5)).rejects.toThrow(/Echo/)
  })
})

describe('status bits and telemetry', () => {
  for (const [bit, name, reason] of [[0x0040, 'WARN', 'status'], [0x0020, 'SPOTTER', 'status'], [0x8000, 'DELOAD', 'deload']]) {
    it(`${name} stops the set and says which bit`, async () => {
      const t = await trainer()
      await go(t)
      t.box.status = bit
      await vi.advanceTimersByTimeAsync(250)
      expect(t.stops[0].reason).toBe(reason)
      expect(t.alarms.find(a => a.kind === 'status-bit').bits).toEqual([name])
      expect(t.landed()[t.landed().length - 1]).toBe(RESET)
    })
  }

  it('no telemetry for 1.5 s while loaded: alarm and stop', async () => {
    const t = await trainer()
    await go(t)
    t.fake.sample.holdReads = true
    await vi.advanceTimersByTimeAsync(1400)
    expect(t.stops).toEqual([])
    await vi.advanceTimersByTimeAsync(500)
    expect(t.alarms.map(a => a.kind)).toContain('telemetry-lost')
    expect(t.stops[0].reason).toBe('telemetry-timeout')
    expect(t.landed()[t.landed().length - 1]).toBe(RESET)
  })
})

describe('reps', () => {
  it('counts from positions when the machine is silent: 3 warm-ups, then the target, then release', async () => {
    const t = await trainer()
    const reps = []; t.s.on('reps', r => reps.push(r))
    const live = []; t.s.on('live', l => live.push(l))
    await go(t, { reps: 2 })
    for (let i = 0; i < 4; i++) await oneRep(t)
    expect(t.s.state).toBe('running')
    expect(reps[reps.length - 1]).toMatchObject({ warmup: 3, working: 1, source: 'position' })
    await oneRep(t)
    expect(t.stops[0].reason).toBe('complete')
    expect(t.finished[0]).toMatchObject({ reason: 'complete', working: 2, warmup: 3, kgPerCable: 5, repSource: 'position', mode: 'oldSchool' })
    // range as a fraction, never a length; a tempo after a rep; the peak load field
    expect(live.some(l => l.rangeA === 1)).toBe(true)
    expect(live[live.length - 1].tempo.upMs).toBeGreaterThan(0)
    expect(live[live.length - 1].peakKg).toBe(2.5)
  })

  it("uses the machine's rep notifications when a program sends them", async () => {
    const t = await trainer()
    const reps = []; t.s.on('reps', r => reps.push(r))
    await go(t, { reps: 2 })
    t.fake.reps.notify(reps24(3, 1))
    await oneRep(t)
    expect(reps[reps.length - 1]).toMatchObject({ warmup: 3, working: 1, source: 'machine' })
    t.fake.reps.notify(reps24(3, 2))
    await vi.advanceTimersByTimeAsync(10)
    expect(t.finished[0]).toMatchObject({ reason: 'complete', working: 2, repSource: 'machine' })
  })
})

describe('leaving: page hidden or closed, Bluetooth drop, lost admin gate; no resume', () => {
  const hide = () => { Object.defineProperty(document, 'visibilityState', { value: 'hidden', configurable: true }); document.dispatchEvent(new Event('visibilitychange')) }
  afterEach(() => { Object.defineProperty(document, 'visibilityState', { value: 'visible', configurable: true }) })

  for (const [name, fire] of [
    ['tab switch / screen lock (hidden)', hide],
    ['page closed (pagehide)', () => window.dispatchEvent(new Event('pagehide'))],
    ['page frozen', () => document.dispatchEvent(new Event('freeze'))],
  ]) {
    it(`${name}: stop first, then disconnect`, async () => {
      const t = await trainer()
      await go(t)
      const gone = vi.fn()
      const unbind = bindControlLifecycle(t.s, gone)
      fire()
      await vi.advanceTimersByTimeAsync(50)
      expect(t.landed()[t.landed().length - 1]).toBe(RESET)
      const writeOrder = Math.max(...t.fake.command.writeValueWithResponse.mock.invocationCallOrder)
      expect(t.fake.device.gatt.disconnect).toHaveBeenCalled()
      expect(t.fake.device.gatt.disconnect.mock.invocationCallOrder[0]).toBeGreaterThan(writeOrder)
      expect(t.link.connected).toBe(false)
      expect(gone).toHaveBeenCalled()
      unbind()
    })
  }

  it('hidden while idle still sends the stop when the link is up', async () => {
    const t = await trainer()
    const unbind = bindControlLifecycle(t.s)
    hide()
    await vi.advanceTimersByTimeAsync(50)
    expect(t.landed()).toEqual([RESET])
    expect(t.link.connected).toBe(false)
    unbind()
  })

  it('a Bluetooth drop mid-set: alarm, set over; a reconnect starts idle and never resumes', async () => {
    const t = await trainer()
    await go(t)
    const n = t.landed().length
    t.fake.device.drop()
    expect(t.s.state).toBe('disconnected')
    expect(t.alarms.map(a => a.kind)).toContain('link-lost-during-set')
    expect(t.finished[0].reason).toBe('disconnect')
    await t.link.connect()
    const again = createTrainerSession(t.pass, t.link, t.settings, t.storage)
    expect(again.state).toBe('idle')
    t.box.pos = 100
    await vi.advanceTimersByTimeAsync(5000)
    expect(t.landed().length).toBe(n)
    expect(again.loadedKg).toBeNull()
  })

  it('the admin gate is asked again: a non-admin, an error or a forged pass all count as lost', async () => {
    const t = await trainer()
    expect(await gateStillHolds(t.pass, async () => ADMIN)).toBe(true)
    expect(await gateStillHolds(t.pass, async () => ({ user: { admin: false } }))).toBe(false)
    expect(await gateStillHolds(t.pass, async () => { throw new Error('offline') })).toBe(false)
    expect(await gateStillHolds({ control: true }, async () => ADMIN)).toBe(false)
    // Only a server that ANSWERS no loses it; no answer (a redeploy, no signal) is unknown and changes nothing.
    expect(await gateCheck(t.pass, async () => ADMIN)).toBe('holds')
    expect(await gateCheck(t.pass, async () => ({ user: { admin: false } }))).toBe('lost')
    expect(await gateCheck(t.pass, async () => { throw Object.assign(new Error('x'), { status: 401 }) })).toBe('lost')
    expect(await gateCheck(t.pass, async () => { throw Object.assign(new Error('x'), { status: 403 }) })).toBe('lost')
    expect(await gateCheck({ control: true }, async () => ADMIN)).toBe('lost')
    for (const e of [new TypeError('Load failed'), { status: 502 }, { status: 503 }, { status: 504 }, { status: 500 }, { code: 'timeout' }, { status: 200, code: 'bad-response' }, { status: 401, code: 'cf-access' }]) {
      expect(await gateCheck(t.pass, async () => { throw Object.assign(new Error('x'), e) }), JSON.stringify(e)).toBe('unknown')
    }
    // what the screen then does: shutdown('gate-lost') = stop, then disconnect
    await go(t)
    const r = await t.s.shutdown('gate-lost')
    expect(r).toEqual({ delivered: true, reason: 'gate-lost' })
    expect(t.landed()[t.landed().length - 1]).toBe(RESET)
    expect(t.link.connected).toBe(false)
  })
})

describe('the door', () => {
  it('needs the flag, Web Bluetooth and a fresh admin answer; no pass, no link, no session', async () => {
    const fake = fakeBluetooth()
    setBluetooth(fake.bluetooth)
    expect(await controlGate(async () => ({ user: { admin: false } }))).toBeNull()
    expect(await controlGate(async () => { throw new Error('x') })).toBeNull()
    expect(() => openControlLink(null, { capKg: 15 })).toThrow(/admins/)
    expect(() => openControlLink({ control: true }, { capKg: 15 })).toThrow(/admins/)
    vi.stubEnv('VITE_VITRUVIAN', '0')
    expect(await controlGate(async () => ADMIN)).toBeNull()
    vi.stubEnv('VITE_VITRUVIAN', '1')
    setBluetooth(undefined)
    expect(await controlGate(async () => ADMIN)).toBeNull()
    expect(fake.bluetooth.requestDevice).not.toHaveBeenCalled()
  })

  it('a session needs a connected link', async () => {
    const fake = fakeBluetooth()
    setBluetooth(fake.bluetooth)
    const pass = await controlGate(async () => ADMIN)
    const link = openControlLink(pass, { capKg: 15, bluetooth: fake.bluetooth })
    expect(() => createTrainerSession(pass, link, loadTrainerSettings(memStorage()))).toThrow(/connect first/)
  })
})

describe('who may do what: admin, "May use the Vitruvian", neither', () => {
  it('a member with the flag gets a pass; without it, or with anything but true, nothing', async () => {
    setBluetooth(fakeBluetooth().bluetooth)
    const pass = await controlGate(async () => MEMBER)
    expect(pass).not.toBeNull()
    expect(passIsAdmin(pass)).toBe(false)
    expect(await controlGate(async () => ({ user: { id: 'u9', admin: false } }))).toBeNull()
    expect(await controlGate(async () => ({ user: { id: 'u9', vitruvian: 'true' } }))).toBeNull()
    expect(await controlGate(async () => ({ user: { id: 'u9', vitruvian: 1 } }))).toBeNull()
    expect(await controlGate(async () => ({ vitruvian: true }))).toBeNull()
  })

  it('the flag taken away, or an admin demoted to flag-only, counts as lost', async () => {
    setBluetooth(fakeBluetooth().bluetooth)
    const member = await controlGate(async () => MEMBER)
    expect(await gateStillHolds(member, async () => MEMBER)).toBe(true)
    expect(await gateStillHolds(member, async () => ({ user: { id: 'u9', admin: false } }))).toBe(false)
    const admin = await controlGate(async () => ADMIN)
    expect(await gateStillHolds(admin, async () => MEMBER)).toBe(false)
  })

  it('a non-admin cannot reach coach mode or the cap, and their cap is 15 kg whatever this browser stored', async () => {
    const t = await trainer({ me: MEMBER, lifter: 'u9', cap: 40 })
    expect(coachTools(t.pass, async () => ({}))).toBeNull()
    expect(() => saveCap(t.pass, 20, t.storage)).toThrow(/admins only/)
    expect(t.settings.capKg).toBe(15)
    expect(t.s.limits.maxKgPerCable).toBe(15)
    const own = { lifterId: 'u9', lifterName: 'Ana' }
    expect(trainerPlan(choice({ ...own, kgPerCable: 15.5 }), t.settings, 'Vee_TEST1')).toEqual({ errors: ['over-cap'] })
    expect(() => t.s.prepareSet({ ...own, mode: 'oldSchool', reps: 3, warmupReps: 3, kgPerCable: 16 })).toThrow(/over the 15 kg/)
    // the link refuses over 15 too, though the stored admin cap is 40
    await expect(t.link.write(programFrame({ mode: 'oldSchool', reps: 3, warmupReps: 3, kgPerCable: 20 }))).rejects.toThrow(ControlWriteRefusedError)
    // partner sessions are theirs to host
    expect(partnerTools(t.pass, async () => ({}))).not.toBeNull()
    // an admin's pass reaches both
    const admin = await controlGate(async () => ADMIN)
    expect(coachTools(admin, async () => ({}))).not.toBeNull()
    expect(coachTools({ control: true }, async () => ({}))).toBeNull()
    expect(partnerTools({ control: true }, async () => ({}))).toBeNull()
  })

  it('a non-admin still gets the 5 kg first set on each machine', async () => {
    const t = await trainer({ me: MEMBER, lifter: 'someone-else', known: true })
    expect(trainerPlan(choice({ lifterId: 'u9', lifterName: 'Ana', kgPerCable: 5.5 }), t.settings, 'Vee_TEST1')).toEqual({ errors: ['over-cap'] })
    expect(() => t.s.prepareSet({ lifterId: 'u9', lifterName: 'Ana', mode: 'oldSchool', reps: 3, warmupReps: 3, kgPerCable: 5.5 })).toThrow(/first-set limit of 5 kg/)
  })
})

describe('Echo eccentric default (owner, 2026-12-11: 100, not 75)', () => {
  it('a new set starts at 100 %, within the 150 % maximum and not above the warning', async () => {
    const c = await import('./control.ts')
    expect(c.ECHO_ECC_DEFAULT).toBe(100)
    expect(c.ECHO_ECC_MAX).toBe(150)
    expect(c.ECHO_ECC_WARN_ABOVE).toBe(100)
    expect(c.ECHO_ECC_DEFAULT > c.ECHO_ECC_WARN_ABOVE).toBe(false)
  })
})
