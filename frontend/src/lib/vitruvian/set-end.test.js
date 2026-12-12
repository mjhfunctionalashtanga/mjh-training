// Where a set ends, and the counts on the way (owner field reports, 2026-12-11, build 7):
// "I felt like the weight went off from the wrong part. Like 'last one' gets said as the finished.
// I found myself always doing one more." And Just Lift with no limit: "Just lift should be able to
// not use any preset reps and just go on."
//
// The walk, for each way the reps are counted (the handles' positions, the machine's 24-byte
// counters, the legacy counters): calibration 1..3, working 1..N, the count after each rep, and the
// release only at the bottom of the last rep. Then the open set: no target, 0xFF in the frame, the
// end only with the handles at the bottom (or STOP, or a fault).
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { createVitruvianSession, COMPLETE_GRACE_MS, OPEN_HARD_LIMIT_FACTOR } from './session.ts'
import { FakeTransport } from './transport.ts'
import { BottomRest, REST, checkPlan, confirmationSummary, DEFAULT_LIMITS } from './safety.ts'
import { programFrame, echoFrame, toHex } from './protocol.ts'
import { repEvents, phraseFor } from './rep-cues.ts'

const RESET = '0a000000'
const sampleAt = mm => { const b = new Uint8Array(18); const v = new DataView(b.buffer); v.setInt16(4, Math.round(mm * 10), true); v.setInt16(10, Math.round(mm * 10), true); return b }
const reps24 = (rom, set) => { const b = new Uint8Array(24); b[16] = rom; b[20] = set; return b }
const legacy = (up, down) => Uint8Array.of(up & 0xff, up >> 8, 0, 0, down & 0xff, down >> 8)
const plan = (over = {}) => ({ lifterId: 'ana', lifterName: 'Ana', mode: 'oldSchool', reps: 10, kgPerCable: 5, ...over })

async function running(over = {}) {
  const t = new FakeTransport('Vee_A1')
  const s = createVitruvianSession(t, { pollMs: 100, limits: { maxKgPerCable: 20 } })
  await s.connect()
  const stops = []; s.on('stopped', r => stops.push(r))
  const finished = []; s.on('finished', r => finished.push(r))
  const counts = []; s.on('reps', r => counts.push(r))
  const c = s.prepareSet(plan(over))
  s.confirm(c)
  const p = s.startSet(c)
  await vi.advanceTimersByTimeAsync(10)
  await p
  const sent = t.hexes.length
  /** One sample at `mm`, then the poll's 100 ms. */
  const at = async mm => { t.samples.push(sampleAt(mm)); await vi.advanceTimersByTimeAsync(100) }
  const released = () => t.hexes.slice(sent)
  return { t, s, c, stops, finished, counts, at, released }
}

const UP = [0, 40, 80, 120, 160, 120, 80]
// 40 is under 30 % of the 0..160 range: the position counter counts the rep there, on the way
// down, before the handles are back at the bottom (0, inside the 5 % band).

beforeEach(() => { vi.stubEnv('VITE_VITRUVIAN', '1'); vi.useFakeTimers() })
afterEach(() => { vi.useRealTimers(); vi.unstubAllEnvs() })

describe('the walk: calibration 1..3, working 1..N, the count and the cue after each rep, the release at the bottom', () => {
  const sources = {
    position: async (r, n) => { for (const p of UP) await r.at(p); await r.at(40) },
    'machine 24-byte': async (r, n) => { for (const p of UP) await r.at(p); await r.at(40); r.t.emitReps(reps24(Math.min(n, 3), Math.max(0, n - 3))) },
    // Legacy: the top counter steps at the top, the bottom counter when the rep is done.
    legacy: async (r, n) => {
      for (const p of UP.slice(0, 5)) await r.at(p)
      r.t.emitReps(legacy(n, n - 1))
      for (const p of UP.slice(5)) await r.at(p)
      await r.at(40)
      r.t.emitReps(legacy(n, n))
    },
  }
  for (const [name, doRep] of Object.entries(sources)) {
    it(`${name}: 3 calibration, then 10 working; Two more after 8, Last one after 9, the release only at the bottom after 10`, async () => {
      const r = await running({ reps: 10 })
      if (name === 'legacy') r.t.emitReps(legacy(0, 0)) // the first notification is the baseline
      const said = []
      let prev = { warmup: 0, working: 0, target: 10 }
      const cues = () => { const last = r.counts.at(-1); if (!last || last === prev) return; for (const e of repEvents(prev, last, 3)) { const p = phraseFor(e, 10); if (p) said.push('text' in p ? p.text : p.n) } prev = last }
      const seen = []
      for (let n = 1; n <= 13; n++) {
        await doRep(r, n)
        cues()
        const last = r.counts.at(-1)
        seen.push(`${last.warmup}/${last.working}`)
        if (n < 13) {
          expect(r.released(), `no release after rep ${n}`).toEqual([])
          await r.at(0)
        }
      }
      expect(seen).toEqual(['1/0', '2/0', '3/0', '3/1', '3/2', '3/3', '3/4', '3/5', '3/6', '3/7', '3/8', '3/9', '3/10'])
      // (the start phrase "Form check, 3" is the machine hook's, at the start; here the reps' cues)
      expect(said).toEqual([2, 1, 'Go!', 1, 2, 3, 4, 5, 6, 7, 'Two more', 'Last one'])
      // The 10th is counted with the handles on the way down: still loaded.
      expect(r.s.state).toBe('running')
      expect(r.released()).toEqual([])
      // At the bottom: released.
      await r.at(0)
      expect(r.released()).toEqual([RESET])
      expect(r.finished[0]).toMatchObject({ reason: 'complete', warmup: 3, working: 10, target: 10 })
    })
  }

  it('legacy: never at the top of the last rep (the old top-counter count released there)', async () => {
    const r = await running({ reps: 1 })
    r.t.emitReps(legacy(0, 0))
    for (let n = 1; n <= 3; n++) { r.t.emitReps(legacy(n, n - 1)); r.t.emitReps(legacy(n, n)) }
    for (const p of UP.slice(0, 5)) await r.at(p)
    r.t.emitReps(legacy(4, 3)) // the top of the last rep
    await r.at(160)
    expect(r.counts.at(-1)).toMatchObject({ warmup: 3, working: 0 })
    expect(r.released()).toEqual([])
    r.t.emitReps(legacy(4, 4)) // the bottom
    await r.at(0)
    expect(r.released()).toEqual([RESET])
    expect(r.finished[0]).toMatchObject({ reason: 'complete', working: 1 })
  })

  it('a last rep that never reaches the bottom band is released after the grace', async () => {
    const r = await running({ reps: 1 })
    for (let n = 1; n <= 4; n++) { for (const p of UP) await r.at(p); await r.at(40); if (n < 4) await r.at(0) }
    expect(r.counts.at(-1)).toMatchObject({ working: 1 })
    for (let i = 0; i < (COMPLETE_GRACE_MS / 100) - 3; i++) await r.at(30)
    expect(r.released()).toEqual([])
    for (let i = 0; i < 6; i++) await r.at(30)
    // The release, then (no telemetry here after it) the confirming resends: only ever the release.
    expect(r.released()[0]).toBe(RESET)
    expect(new Set(r.released())).toEqual(new Set([RESET]))
    expect(r.finished[0].reason).toBe('complete')
  })
})

describe('open sets (Just Lift with no limit)', () => {
  it('the frame: 0xFF at the rep byte, as the references send Just Lift', () => {
    const ok = checkPlan({ ...plan({ reps: null, kgPerCable: 7 }), open: true }, DEFAULT_LIMITS)
    // Cable-4-Vitruvian TrainerProtocolTest.kt:21 (OLD_SCHOOL, unlimited, 7.0 kg, progression 0).
    expect(toHex(ok.frame)).toBe('04000000ff0303000000a0400000a04000000000fa00fa00c8001e000000a04000000000fa00fa00c8001e00fa00500000001400000040404b00580200004842ecfa50fb0000c842fcfe92ff0000000000000000000088410000e04000000000')
    expect(toHex(ok.frame)).toBe(toHex(programFrame({ mode: 'oldSchool', reps: 0, warmupReps: 3, unlimited: true, kgPerCable: 7 })))
    // Echo: 0xFF at 0x05 (workoutmachineappfree protocol.js:133-135; TrainerProtocol.kt:89).
    const echo = checkPlan({ ...plan({ mode: 'echo', reps: null, kgPerCable: undefined, echoLevel: 'hard', eccentricPct: 75 }), open: true }, DEFAULT_LIMITS)
    expect(toHex(echo.frame).slice(8, 12)).toBe('03ff')
    // Cable TrainerProtocolTest.kt:47, echoControl(HARD, 3, 8, unlimited = true, 0).
    const echo0 = checkPlan({ ...plan({ mode: 'echo', reps: null, kgPerCable: undefined, echoLevel: 'hard', eccentricPct: 0 }), open: true }, DEFAULT_LIMITS)
    expect(toHex(echo0.frame)).toBe('4e00000003ff000000003200cdcccc3d0000803f00004842000000000000c8c2')
    expect(toHex(echo.frame)).toBe(toHex(echoFrame({ level: 'hard', warmupReps: 3, reps: 0, unlimited: true, eccentricPct: 75 })))
    // Without `open`, a missing rep count is refused, never turned into "no limit".
    expect(checkPlan(plan({ reps: null }), DEFAULT_LIMITS).ok).toBe(false)
    expect(checkPlan(plan({ reps: 0 }), DEFAULT_LIMITS).ok).toBe(false)
    // The maximum still applies.
    expect(checkPlan({ ...plan({ reps: null, kgPerCable: 100.5 }), open: true }, DEFAULT_LIMITS).ok).toBe(false)
    expect(confirmationSummary({ ...plan({ reps: null }), open: true }, 'Vee_A1')).toBe('Ana · 5 kg per cable · Old School · No limit · Vee_A1. Go?')
  })

  it('3 calibration + 23 working, then the handles at rest: ends with 23', async () => {
    const r = await running({ reps: null, open: true })
    expect(r.c.reps).toBeNull()
    expect(r.t.hexes[0].slice(8, 10)).toBe('ff')
    for (let n = 1; n <= 26; n++) { for (const p of UP) await r.at(p); await r.at(40); await r.at(0) }
    expect(r.counts.at(-1)).toMatchObject({ warmup: 3, working: 23, target: null })
    expect(r.released()).toEqual([])
    for (let i = 0; i < REST.seconds * 10 - 3; i++) await r.at(0)
    expect(r.released()).toEqual([])
    for (let i = 0; i < 5; i++) await r.at(0)
    expect(r.released()).toEqual([RESET])
    expect(r.finished[0]).toMatchObject({ reason: 'rest', working: 23, warmup: 3, target: null })
  })

  it('a machine that counts working reps but never shows calibration: the rest still ends it', async () => {
    const r = await running({ reps: null, open: true })
    for (let n = 1; n <= 5; n++) { for (const p of UP) await r.at(p); await r.at(40); r.t.emitReps(reps24(0, n)); await r.at(0) }
    // A working rep ends the calibration (build 15): the count says so, not "Form check 0/3".
    expect(r.counts.at(-1)).toMatchObject({ warmup: 3, working: 5 })
    for (let i = 0; i < REST.seconds * 10 + 5; i++) await r.at(0)
    expect(r.released()[0]).toBe(RESET)
    expect(new Set(r.released())).toEqual(new Set([RESET]))
    expect(r.finished[0]).toMatchObject({ reason: 'rest', working: 5 })
  })

  it('resting at the bottom during the calibration reps does not end it', async () => {
    const r = await running({ reps: null, open: true })
    for (const p of UP) await r.at(p); await r.at(40)
    for (let i = 0; i < 80; i++) await r.at(0)
    expect(r.released()).toEqual([])
    expect(r.s.state).toBe('running')
  })

  it('STOP mid-rep releases at once', async () => {
    const r = await running({ reps: null, open: true })
    for (let n = 1; n <= 5; n++) { for (const p of UP) await r.at(p); await r.at(40); await r.at(0) }
    await r.at(120)
    await r.s.stop('user')
    expect(r.released()).toEqual([RESET])
    expect(r.finished[0]).toMatchObject({ reason: 'user', working: 2 })
  })

  it('no release mid-rep: no stall stop, the time limit waits for the bottom; the hard backstop and lost telemetry still release', async () => {
    const r = await running({ reps: null, open: true })
    for (let n = 1; n <= 4; n++) { for (const p of UP) await r.at(p); await r.at(40); await r.at(0) }
    // Held at 75 % far past the 5 s stall rule and the 3-minute limit.
    for (let i = 0; i < DEFAULT_LIMITS.maxSetMs / 100 + 50; i++) await r.at(120)
    expect(r.released()).toEqual([])
    // The backstop: OPEN_HARD_LIMIT_FACTOR × the limit, wherever the handles are.
    const left = DEFAULT_LIMITS.maxSetMs * OPEN_HARD_LIMIT_FACTOR / 100
    for (let i = 0; i < left; i++) { await r.at(120); if (r.released().length) break }
    expect(r.released()).toEqual([RESET])
    expect(r.finished[0].reason).toBe('set-timeout')

    const q = await running({ reps: null, open: true })
    for (const p of UP) await q.at(p)
    await vi.advanceTimersByTimeAsync(DEFAULT_LIMITS.telemetryTimeoutMs + 300)
    expect(q.released()).toEqual([RESET])
    expect(q.finished[0].reason).toBe('telemetry-timeout')
  })

  it('past the time limit, it ends at the next bottom', async () => {
    const r = await running({ reps: null, open: true })
    for (let n = 1; n <= 4; n++) { for (const p of UP) await r.at(p); await r.at(40); await r.at(0) }
    for (let i = 0; i < DEFAULT_LIMITS.maxSetMs / 100; i++) await r.at(120)
    expect(r.released()).toEqual([])
    await r.at(0)
    await r.at(0)
    expect(r.released()).toEqual([RESET])
    // The hold at 75 % and the way down were one more rep; a normal end (cued, logged).
    expect(r.finished[0]).toMatchObject({ reason: 'rest', working: 2 })
  })
})

describe('BottomRest', () => {
  it('5 s in the bottom band; leaving it starts over', () => {
    const b = new BottomRest()
    expect(b.update(true, 0)).toBe(5)
    expect(b.update(true, 4000)).toBe(1)
    expect(b.update(false, 4500)).toBeNull()
    expect(b.update(true, 5000)).toBe(5)
    expect(b.update(true, 10_000)).toBe(0)
    expect(b.shouldStop).toBe(true)
  })
})
