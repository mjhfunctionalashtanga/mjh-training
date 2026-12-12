// The safety layer, rule by rule, over the fake transport. Nothing here touches a machine.
// @vitest-environment happy-dom
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { VitruvianSession, createVitruvianSession, bindPageLifecycle, COMPLETE_GRACE_MS } from './session.ts'
import { FakeTransport, webBluetoothTransport } from './transport.ts'
import { capacitorBleTransport } from './capacitor-transport.ts'
import { VitruvianDisabledError, vitruvianEnabled } from './flag.ts'
import { programFrame, echoFrame, toHex } from './protocol.ts'

const RESET = '0a000000'
const plan = (over = {}) => ({ lifterId: 'ana', lifterName: 'Ana', mode: 'oldSchool', reps: 3, kgPerCable: 10, ...over })
const reps24 = (rom, set) => { const b = new Uint8Array(24); b[16] = rom; b[20] = set; return b }
const sampleAt = (mm, status = 0) => {
  const b = new Uint8Array(18); const v = new DataView(b.buffer)
  v.setInt16(4, Math.round(mm * 10), true); v.setInt16(10, Math.round(mm * 10), true); v.setUint16(16, status, true)
  return b
}

async function ready(opts = {}) {
  const t = new FakeTransport('Vee_A1')
  // These cases were written for Cable's web-app sequence (reset, 50 ms, frame) and wider limits;
  // the workoutmachineappfree default (frame alone) and the trainer limits are in control-session.test.js.
  const s = createVitruvianSession(t, { pollMs: 100, resetBeforeStart: true, ...opts, limits: { maxKgPerCable: 40, telemetryTimeoutMs: 3000, ...opts.limits } })
  await s.connect()
  const alarms = []; s.on('alarm', a => alarms.push(a))
  const stops = []; s.on('stopped', r => stops.push(r))
  return { t, s, alarms, stops }
}

async function startSet(s, c) {
  const p = s.startSet(c)
  await vi.advanceTimersByTimeAsync(60)
  await p
}

async function running(over = {}, opts = {}) {
  const r = await ready(opts)
  const c = r.s.prepareSet(plan(over))
  r.s.confirm(c)
  await startSet(r.s, c)
  return { ...r, c }
}

beforeEach(() => {
  vi.stubEnv('VITE_VITRUVIAN', '1')
  vi.useFakeTimers()
})
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllEnvs()
})

describe('feature flag', () => {
  it('is off unless the build sets VITE_VITRUVIAN=1', () => {
    vi.unstubAllEnvs()
    vi.stubEnv('VITE_VITRUVIAN', '')
    expect(vitruvianEnabled()).toBe(false)
    vi.stubEnv('VITE_VITRUVIAN', 'true')
    expect(vitruvianEnabled()).toBe(false)
    vi.stubEnv('VITE_VITRUVIAN', '1')
    expect(vitruvianEnabled()).toBe(true)
  })

  it('with the flag off no session or real transport can be made, so nothing is sent', () => {
    vi.stubEnv('VITE_VITRUVIAN', '0')
    const t = new FakeTransport()
    expect(() => createVitruvianSession(t)).toThrow(VitruvianDisabledError)
    expect(() => new VitruvianSession(t)).toThrow(VitruvianDisabledError)
    expect(() => webBluetoothTransport()).toThrow(VitruvianDisabledError)
    expect(() => capacitorBleTransport({ maxKgPerCable: 15, plugin: {} })).toThrow(VitruvianDisabledError)
    expect(t.writes).toEqual([])
  })

  it('with the flag on, Web Bluetooth needs a browser that has it, and the Capacitor link the iPhone plugin', () => {
    vi.stubEnv('VITE_VITRUVIAN', '1')
    expect(() => webBluetoothTransport({ bluetooth: null })).toThrow(/not available/)
    expect(() => capacitorBleTransport({ maxKgPerCable: 15 })).toThrow(/not available/)
    expect(() => capacitorBleTransport({ maxKgPerCable: 15, plugin: null })).toThrow(/not available/)
  })
})

describe('nothing is sent without explicit confirmation', () => {
  it('connect and prepareSet send nothing', async () => {
    const { t, s } = await ready()
    s.prepareSet(plan())
    expect(t.writes).toEqual([])
  })

  it('startSet refuses an unconfirmed confirmation', async () => {
    const { t, s } = await ready()
    const c = s.prepareSet(plan())
    await expect(s.startSet(c)).rejects.toThrow(/not confirmed/)
    expect(t.writes).toEqual([])
  })

  it('startSet refuses a copy or a forged object', async () => {
    const { t, s } = await ready()
    const c = s.prepareSet(plan())
    s.confirm(c)
    await expect(s.startSet({ ...c })).rejects.toThrow(/not the current/)
    await expect(s.startSet({ ...c, frameHex: '00' })).rejects.toThrow(/not the current/)
    expect(s.confirm({ ...c })).toBe(false)
    expect(t.writes).toEqual([])
  })

  it('a newer prepareSet voids the older confirmation', async () => {
    const { t, s } = await ready()
    const a = s.prepareSet(plan())
    s.confirm(a)
    s.prepareSet(plan({ kgPerCable: 5 }))
    await expect(s.startSet(a)).rejects.toThrow()
    expect(t.writes).toEqual([])
  })

  it('a confirmation expires', async () => {
    const { t, s } = await ready()
    const c = s.prepareSet(plan())
    vi.advanceTimersByTime(s.limits.confirmTtlMs + 1)
    expect(s.confirm(c)).toBe(false)
    const d = s.prepareSet(plan())
    s.confirm(d)
    vi.advanceTimersByTime(s.limits.confirmTtlMs + 1)
    await expect(s.startSet(d)).rejects.toThrow(/expired/)
    expect(t.writes).toEqual([])
  })

  it('a confirmation is single use', async () => {
    const { t, s, c } = await running()
    await s.stop()
    const n = t.writes.length
    await expect(s.startSet(c)).rejects.toThrow()
    expect(t.writes.length).toBe(n)
  })

  it('sends exactly the confirmed frame, even if the caller changes its plan afterwards', async () => {
    const { t, s } = await ready()
    const p = plan({ kgPerCable: 10 })
    const c = s.prepareSet(p)
    p.kgPerCable = 90
    p.mode = 'eccentricOnly'
    s.confirm(c)
    await startSet(s, c)
    const expected = toHex(programFrame({ mode: 'oldSchool', reps: 3, warmupReps: 3, kgPerCable: 10 }))
    expect(c.frameHex).toBe(expected)
    expect(t.hexes).toEqual([RESET, expected])
    expect(Object.isFrozen(c)).toBe(true)
    expect(c.summary).toBe('Ana · 10 kg per cable · Old School · 3 reps · Vee_A1. Go?')
  })

  it('Echo sends the Echo frame and carries no weight', async () => {
    const { t, s } = await ready()
    const c = s.prepareSet({ lifterId: 'b', lifterName: 'Ben', mode: 'echo', reps: 5, warmupReps: 3, echoLevel: 'hard', eccentricPct: 75 })
    expect(c.kgPerCable).toBeNull()
    s.confirm(c)
    await startSet(s, c)
    expect(t.hexes).toEqual([RESET, toHex(echoFrame({ level: 'hard', warmupReps: 3, reps: 5, eccentricPct: 75 }))])
  })

  it('refuses to start when not connected or while a set runs', async () => {
    const { t, s } = await running()
    const c = s.prepareSet(plan())
    s.confirm(c)
    const n = t.writes.length
    await expect(s.startSet(c)).rejects.toThrow(/not ready/)
    expect(t.writes.length).toBe(n)
  })
})

describe('the maximum', () => {
  it('refuses weight over the session maximum, before any write', async () => {
    const { t, s } = await ready()
    expect(() => s.prepareSet(plan({ kgPerCable: 40.5 }))).toThrow(/40 kg per cable limit/)
    expect(() => s.prepareSet(plan({ kgPerCable: 1e9 }))).toThrow(RangeError)
    expect(() => s.prepareSet(plan({ kgPerCable: NaN }))).toThrow(RangeError)
    expect(t.writes).toEqual([])
  })

  it('no first-set or step-up limit: a first set and a big jump up both go (owner, 2026-12-11)', async () => {
    const { s } = await running({ kgPerCable: 5 })
    await s.stop()
    expect(s.prepareSet(plan({ kgPerCable: 40 })).kgPerCable).toBe(40)
    expect(s.prepareSet(plan({ lifterId: 'ben', lifterName: 'Ben', kgPerCable: 40 })).kgPerCable).toBe(40)
  })

  it('the default maximum is the protocol maximum, 100 kg per cable', async () => {
    const t = new FakeTransport()
    const s = createVitruvianSession(t, {})
    expect(s.limits.maxKgPerCable).toBe(100)
    expect(() => createVitruvianSession(t, { limits: { maxKgPerCable: 100.5 } })).toThrow(RangeError)
  })

  it('custom limits cannot exceed the ceilings', async () => {
    const t = new FakeTransport()
    expect(() => createVitruvianSession(t, { limits: { maxKgPerCable: 150 } })).toThrow(RangeError)
  })
})

describe('stop / release is always available', () => {
  it('works with no set, no confirmation, and sends the release', async () => {
    const { t, s } = await ready()
    const r = await s.stop()
    expect(r).toEqual({ delivered: true, reason: 'user' })
    expect(t.hexes).toEqual([RESET])
    expect(s.state).toBe('idle')
  })

  it('voids a pending confirmation', async () => {
    const { s } = await ready()
    const c = s.prepareSet(plan())
    s.confirm(c)
    await s.stop()
    await expect(s.startSet(c)).rejects.toThrow()
  })

  it('never throws; raises an alarm when the release does not get through', async () => {
    const { t, s, alarms } = await ready()
    t.failAllWrites = true
    const tries = vi.spyOn(t, 'write')
    const p = s.stop()
    await vi.advanceTimersByTimeAsync(1600)   // tried again and again for the release timeout
    const r = await p
    expect(r.delivered).toBe(false)
    expect(tries.mock.calls.length).toBeGreaterThan(3)
    tries.mockRestore()
    expect(s.state).toBe('faulted')
    expect(alarms.map(a => a.kind)).toEqual(['release-not-delivered'])
    t.failAllWrites = false
    expect((await s.stop()).delivered).toBe(true)
    expect(s.state).toBe('idle')
  })

  it('raises an alarm when the link is down', async () => {
    const { t, s, alarms } = await ready()
    t.drop()
    alarms.length = 0
    const r = await s.stop()
    expect(r.delivered).toBe(false)
    expect(alarms[0].kind).toBe('release-not-delivered')
  })

  it('times out a hung release instead of hanging', async () => {
    const { t, s, alarms } = await ready({ releaseTimeoutMs: 500 })
    t.holdWrites = true
    const p = s.stop()
    await vi.advanceTimersByTimeAsync(600)
    expect((await p).delivered).toBe(false)
    expect(alarms[0].kind).toBe('release-not-delivered')
  })

  it('a stop during the reset gap means the program frame is never sent', async () => {
    const { t, s } = await ready()
    const c = s.prepareSet(plan())
    s.confirm(c)
    const p = s.startSet(c)
    await vi.advanceTimersByTimeAsync(10)
    await s.stop()
    await vi.advanceTimersByTimeAsync(100)
    await p
    expect(t.hexes).toEqual([RESET, RESET])
    expect(s.state).toBe('idle')
  })

  it('a stop while the program frame is in flight ends with a release after it', async () => {
    const { t, s } = await ready({ releaseTimeoutMs: 10_000 })
    const c = s.prepareSet(plan())
    s.confirm(c)
    const p = s.startSet(c)
    await vi.advanceTimersByTimeAsync(10)
    t.holdNextWrite = true // only the program frame is held; the stop's release goes straight out
    await vi.advanceTimersByTimeAsync(60)
    await s.stop()
    expect(t.hexes).toEqual([RESET, RESET])
    t.releaseHeld() // the program frame lands late, after the release
    await p
    await vi.advanceTimersByTimeAsync(10)
    expect(t.hexes.map(h => h.slice(0, 2))).toEqual(['0a', '0a', '04', '0a'])
    expect(t.hexes[3]).toBe(RESET)
    expect(s.state).toBe('idle')
  })
})

describe('release at the end of every set', () => {
  it('after the target reps (no position known: after the grace, at the latest)', async () => {
    const { t, s, stops } = await running()
    const n = t.writes.length
    t.emitReps(reps24(1, 0))
    t.emitReps(reps24(1, 2))
    expect(s.state).toBe('running')
    t.emitReps(reps24(1, 3))
    await vi.advanceTimersByTimeAsync(0)
    // The release waits for the handles at the bottom; with no positions, the grace ends it.
    expect(s.state).toBe('running')
    await vi.advanceTimersByTimeAsync(COMPLETE_GRACE_MS + 300)
    expect(t.hexes.slice(n)).toEqual([RESET])
    expect(stops).toEqual([{ delivered: true, reason: 'complete' }])
    expect(s.state).toBe('idle')
  })

  it('legacy reps: counted on the bottom counter, warm-ups first, then working reps, then release', async () => {
    const { t, s, stops } = await running({ reps: 2 })
    // u16[0] top counter, u16[2] bottom (rep complete) counter, as workoutmachineappfree reads them.
    const legacy = (up, down) => Uint8Array.of(up, 0, 0, 0, down, 0)
    const counts = []; s.on('reps', r => counts.push(`${r.warmup}/${r.working}`))
    t.emitReps(legacy(0, 0))
    for (let r = 1; r <= 4; r++) { t.emitReps(legacy(r, r - 1)); t.emitReps(legacy(r, r)) }
    // Tops count nothing; each bottom is one rep.
    expect(counts.filter((c, i) => c !== counts[i - 1])).toEqual(['0/0', '1/0', '2/0', '3/0', '3/1'])
    t.emitReps(legacy(5, 4))
    expect(counts.at(-1)).toBe('3/1')
    t.emitReps(legacy(5, 5))
    expect(counts.at(-1)).toBe('3/2')
    await vi.advanceTimersByTimeAsync(COMPLETE_GRACE_MS + 300)
    expect(stops[0].reason).toBe('complete')
  })

  it('when a write fails mid-start (the throw path)', async () => {
    const { t, s, stops } = await ready()
    const c = s.prepareSet(plan())
    s.confirm(c)
    const p = s.startSet(c)
    t.failNextWrite = null
    await vi.advanceTimersByTimeAsync(10)
    t.failNextWrite = new Error('gatt error')
    const caught = p.catch(e => e)
    await vi.advanceTimersByTimeAsync(60)
    expect((await caught).message).toBe('gatt error')
    expect(t.hexes).toEqual([RESET, RESET])
    expect(stops[0].reason).toBe('start-failed')
  })

  it('on a stall after the warm-up', async () => {
    const { t, s, stops } = await running({ reps: 10 })
    t.emitReps(reps24(3, 0))
    for (let p = 0; p <= 40; p++) t.samples.push(sampleAt(p * 10))
    for (let i = 0; i < 70; i++) t.samples.push(sampleAt(400))
    // keep reps flowing so the telemetry timeout is not what fires
    await vi.advanceTimersByTimeAsync(12_000)
    expect(stops[0].reason).toBe('stall')
    expect(t.hexes[t.hexes.length - 1]).toBe(RESET)
  })

  it('a second set still gets samples, even if the first set left a read hanging', async () => {
    const { t, s, stops } = await running({ reps: 10 })
    // First set: a read that never settles, then stop.
    const realRead = t.readSample.bind(t)
    t.readSample = () => new Promise(() => {})
    await vi.advanceTimersByTimeAsync(200)
    await s.stop()
    t.readSample = realRead
    const c = s.prepareSet(plan({ reps: 10 }))
    s.confirm(c)
    await startSet(s, c)
    const seen = []
    s.on('sample', x => seen.push(x))
    t.samples.push(sampleAt(100), sampleAt(100, 0x8000))
    await vi.advanceTimersByTimeAsync(300)
    expect(seen.length).toBe(2)
    expect(stops.map(r => r.reason)).toEqual(['user', 'deload'])
  })

  it('on the deload flag (UNVERIFIED meaning)', async () => {
    const { t, stops } = await running()
    t.samples.push(sampleAt(100, 0x8000))
    await vi.advanceTimersByTimeAsync(200)
    expect(stops[0].reason).toBe('deload')
  })
})

describe('auto-stop: timeout, disconnect, background', () => {
  it('stops when telemetry goes quiet', async () => {
    const { t, s, stops } = await running()
    await vi.advanceTimersByTimeAsync(s.limits.telemetryTimeoutMs + 500)
    expect(stops[0].reason).toBe('telemetry-timeout')
    expect(t.hexes[t.hexes.length - 1]).toBe(RESET)
  })

  it('stops a set that runs too long even with telemetry flowing', async () => {
    const { t, s, stops } = await running({}, { limits: { maxSetMs: 2_000 } })
    for (let i = 0; i < 40; i++) t.samples.push(sampleAt(10))
    await vi.advanceTimersByTimeAsync(2_500)
    expect(stops[0].reason).toBe('set-timeout')
    expect(s.state).toBe('idle')
  })

  it('disconnect during a set: alarm, no set, confirmation void, nothing more sent', async () => {
    const { t, s, alarms, stops } = await running()
    const c = s.prepareSet(plan())
    const n = t.writes.length
    t.drop()
    expect(s.state).toBe('disconnected')
    expect(alarms.map(a => a.kind)).toEqual(['link-lost-during-set'])
    expect(stops).toEqual([{ delivered: false, reason: 'disconnect' }])
    await t.connect()
    await s.connect()
    expect(s.confirm(c)).toBe(false)
    await expect(s.startSet(c)).rejects.toThrow()
    expect(t.writes.length).toBe(n)
    // the poll loop and the watchdog are gone
    await vi.advanceTimersByTimeAsync(10_000)
    expect(t.writes.length).toBe(n)
  })

  it('disconnect while idle is still an alarm', async () => {
    const { t, alarms } = await ready()
    t.drop()
    expect(alarms.map(a => a.kind)).toEqual(['link-lost'])
  })

  it('appBackgrounded stops a running set and voids the confirmation', async () => {
    const { t, s, stops } = await running()
    const c = s.prepareSet(plan())
    s.confirm(c)
    await s.appBackgrounded()
    expect(stops[0].reason).toBe('backgrounded')
    expect(t.hexes[t.hexes.length - 1]).toBe(RESET)
    await expect(s.startSet(c)).rejects.toThrow()
  })

  it('appBackgrounded while idle sends nothing', async () => {
    const { t, s } = await ready()
    expect(s.appBackgrounded()).toBeNull()
    expect(t.writes).toEqual([])
  })

  it('bindPageLifecycle stops the set when the page is hidden or unloaded', async () => {
    for (const fire of [
      () => { Object.defineProperty(document, 'visibilityState', { value: 'hidden', configurable: true }); document.dispatchEvent(new Event('visibilitychange')) },
      () => window.dispatchEvent(new Event('pagehide')),
      () => document.dispatchEvent(new Event('freeze')),
    ]) {
      const { s, stops } = await running()
      const unbind = bindPageLifecycle(s, document, window)
      fire()
      await vi.advanceTimersByTimeAsync(0)
      expect(stops[0]?.reason).toBe('backgrounded')
      unbind()
      Object.defineProperty(document, 'visibilityState', { value: 'visible', configurable: true })
    }
  })
})

// Build 15 (owner, 2026-12-12: "It says form check the whole time, even after 3/3"): the machine's
// counters move from the calibration into the working reps, and the phase follows them.
describe('the calibration ends with the machine\'s working reps', () => {
  it('3/3 warm-up, then working reps: no longer in the warm-up, and a weight change is refused', async () => {
    const { s } = await running({ kgPerCable: 12 })
    const seen = []; s.on('reps', r => seen.push([r.warmup, r.working]))
    for (let w = 1; w <= 3; w++) { s.handleReps(reps24(w, 0)); expect(s.inWarmup).toBe(w < 3) }
    s.handleReps(reps24(3, 1))
    s.handleReps(reps24(3, 2))
    expect(seen).toEqual([[1, 0], [2, 0], [3, 0], [3, 1], [3, 2]])
    expect(s.inWarmup).toBe(false)
    await expect(s.changeWeight(13)).rejects.toThrow(/only during the warm-up/)
    await s.stop('user')
  })
  it('a romCount that stops short of 3 still ends the calibration at the first working rep', async () => {
    const { s } = await running({ kgPerCable: 12 })
    const seen = []; s.on('reps', r => seen.push([r.warmup, r.working]))
    s.handleReps(reps24(1, 0))
    s.handleReps(reps24(2, 0))
    s.handleReps(reps24(2, 1))
    expect(seen.at(-1)).toEqual([3, 1])
    expect(s.inWarmup).toBe(false)
    await s.stop('user')
  })
})

describe('command log', () => {
  it('records every command with lifter and weight, delivered or not', async () => {
    const { t, s } = await running({ kgPerCable: 12 })
    t.failAllWrites = true
    const p = s.stop()
    await vi.advanceTimersByTimeAsync(1600)
    await p
    expect(s.log.map(e => [e.kind, e.lifterId, e.kgPerCable, e.delivered])).toEqual([
      ['reset', 'ana', null, true],
      ['program', 'ana', 12, true],
      ['release', null, null, false],
    ])
  })
})

describe('the measured load (Echo shows it; every set carries it)', () => {
  const loaded = (mm, la, lb) => { const b = sampleAt(mm); const v = new DataView(b.buffer); v.setUint16(8, Math.round(la * 100), true); v.setUint16(14, Math.round(lb * 100), true); return b }
  it('load now (the cable carrying more), the last rep\'s peak, the best peak, and the mean while loaded', async () => {
    const { s } = await running()
    const live = []; s.on('live', l => live.push(l))
    const done = []; s.on('finished', r => done.push(r))
    s.handleSample(loaded(10, 12, 9))
    expect(live.at(-1)).toMatchObject({ loadKg: 12, repPeakKg: 12, peakKg: 12 })
    s.handleSample(loaded(50, 30, 31))
    expect(live.at(-1)).toMatchObject({ loadKg: 31, repPeakKg: 31, peakKg: 31 })
    // the machine counts a rep: its peak stays on screen while the next one starts
    s.handleReps(reps24(1, 0))
    s.handleSample(loaded(10, 8, 8))
    expect(live.at(-1)).toMatchObject({ loadKg: 8, repPeakKg: 31, peakKg: 31 })
    s.handleSample(loaded(40, 20, 19))
    s.handleReps(reps24(2, 0))
    s.handleSample(loaded(5, 0.2, 0.1))
    expect(live.at(-1)).toMatchObject({ repPeakKg: 20, peakKg: 31 })
    expect(live.at(-1).loadKg).toBeCloseTo(0.2, 5)
    await s.stop('user')
    // the slack sample (0.2 kg) is left out of the mean: (12 + 31 + 8 + 20) / 4
    expect(done.at(-1).avgKg).toBeCloseTo(17.75, 5)
    expect(done.at(-1).peakKg).toBe(31)
  })
})

describe('Auto: the idle handle watch ("Lift to start")', () => {
  it('while idle it reads the samples and sends nothing; it ends on stop, a disconnect, a set, hidden', async () => {
    const { t, s } = await ready()
    const seen = []
    const ends = []
    const off = s.watchHandles({ sample: smp => seen.push(smp.positionA), end: w => ends.push(w) })
    expect(s.watching).toBe(true)
    t.samples.push(sampleAt(0), sampleAt(3), sampleAt(7))
    await vi.advanceTimersByTimeAsync(400)
    expect(seen).toEqual([0, 3, 7])
    expect(t.writes).toHaveLength(0)
    off()
    expect(s.watching).toBe(false)

    s.watchHandles({ sample: () => {}, end: w => ends.push(w) })
    await s.stop('user')
    expect(ends).toEqual(['stop'])
    expect(s.watching).toBe(false)

    await vi.advanceTimersByTimeAsync(2000)
    s.watchHandles({ sample: () => {}, end: w => ends.push(w) })
    const c = s.prepareSet(plan()); s.confirm(c)
    await startSet(s, c)
    expect(ends).toEqual(['stop', 'set'])
    await s.stop('user')
    await vi.advanceTimersByTimeAsync(2000)

    s.watchHandles({ sample: () => {}, end: w => ends.push(w) })
    s.appBackgrounded()
    expect(ends).toEqual(['stop', 'set', 'hidden'])

    s.watchHandles({ sample: () => {}, end: w => ends.push(w) })
    t.drop()
    expect(ends).toEqual(['stop', 'set', 'hidden', 'disconnect'])
    // Not idle: it refuses at once and says why.
    s.watchHandles({ sample: () => {}, end: w => ends.push(w) })
    expect(ends.at(-1)).toBe('disconnect')
    expect(s.watching).toBe(false)
  })

  it('nothing reaches the watch while a release may still land after a set', async () => {
    const { t, s } = await running({ reps: 3, kgPerCable: 10 })
    await s.stop('complete')
    // The release watch waits for samples showing the cables let go: still loaded here.
    expect(s.releaseBusy).toBe(true)
    const seen = []
    s.watchHandles({ sample: smp => seen.push(smp) })
    // A sample still carrying load (8 kg a cable): the release may not have taken yet.
    const loaded = sampleAt(5); new DataView(loaded.buffer).setUint16(8, 800, true); new DataView(loaded.buffer).setUint16(14, 800, true)
    s.handleSample(loaded)
    expect(seen).toHaveLength(0)
    // Once the samples show the cables let go, the watch reads them.
    s.handleSample(sampleAt(5))
    expect(s.releaseBusy).toBe(false)
    expect(seen).toHaveLength(1)
    // And nothing but releases (and the soft stop's follow-up) was ever written after the set.
    expect(t.hexes.slice(2).every(h => h === RESET || h.startsWith('50'))).toBe(true)
  })

  it('the page hidden (the kept link) ends the watch, and coming back does not start it again', async () => {
    const { bindKeptLifecycle } = await import('./session.ts')
    const { s } = await ready()
    const ends = []
    s.watchHandles({ sample: () => {}, end: w => ends.push(w) })
    const off = bindKeptLifecycle(s, () => {})
    Object.defineProperty(document, 'visibilityState', { value: 'hidden', configurable: true })
    document.dispatchEvent(new Event('visibilitychange'))
    expect(ends).toEqual(['hidden'])
    Object.defineProperty(document, 'visibilityState', { value: 'visible', configurable: true })
    document.dispatchEvent(new Event('visibilitychange'))
    expect(s.watching).toBe(false)
    off()
  })

  it('a finished set leaves its learned range for the next "Lift to start"', async () => {
    const { s } = await running({ reps: 3, kgPerCable: 10 })
    expect(s.lastRange).toBeNull()
    for (let i = 0; i < 2; i++) for (const mm of [0, 30, 60, 30, 0]) { s.handleSample(sampleAt(mm)); await vi.advanceTimersByTimeAsync(100) }
    await s.stop('user')
    expect(s.lastRange).toEqual({ bottom: 0, top: 60 })
  })
})
