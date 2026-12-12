// @vitest-environment happy-dom
// The Vitruvian inside a workout (docs/dev/vitruvian.md, "In the workout"), over the fake
// navigator.bluetooth the control-session tests use: the panel shows only on a Vitruvian slot and
// only through the gate; Start needs the tap and the 3-2-1; a finished set fills THAT row and goes
// through the workout's own tick (the rest starts; an EMOM minute is split); STOP, space and Escape
// stop and tick nothing; a safety stop offers "Log these reps"; a hidden page stops and disconnects.
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { fakeBluetooth } from '../lib/vitruvian/fake-bluetooth.test-helper.js'
import { programFrame, toHex } from '../lib/vitruvian/protocol.ts'
import { SETTINGS_KEY } from '../lib/vitruvian/control.ts'

vi.mock('../lib/sound.js', () => ({ prepareAudio: vi.fn(), beep: vi.fn(), chime: vi.fn(), vibrate: vi.fn(), alertBuzz: vi.fn(), unlock: vi.fn() }))
vi.mock('../lib/speech.js', async orig => ({ ...(await orig()), speak: vi.fn(async () => true) }))
vi.mock('../lib/api.js', () => ({ api: vi.fn(), beacon: vi.fn(), appBase: () => '/' }))
// The panel exists only in a VITE_VITRUVIAN=1 build: decided when Workout.jsx loads.
vi.stubEnv('VITE_VITRUVIAN', '1')
const { api } = await import('../lib/api.js')
const { beep, unlock } = await import('../lib/sound.js')
const { speak } = await import('../lib/speech.js')
const { default: Workout, _resetHintQuiet } = await import('../views/Workout.jsx')
const { DEF, useStore } = await import('../store/useStore.js')
const { useUI } = await import('../store/useUI.js')
const { useCircuit } = await import('../store/useCircuit.js')
const { buildCompletedWorkout } = await import('../lib/finish-workout.js')
// Loaded once up front, so the workout's lazy panel resolves within a test's ticks.
await import('./VitruvianWorkoutPanel.jsx')

globalThis.IS_REACT_ACT_ENVIRONMENT = true
const RESET = '0a000000'
const ADMIN = { user: { id: 'u1', name: 'Michael', admin: true } }
const VIT = { v: 1, mode: 'oldSchool', kgPerCable: 5, reps: 4 }
const clone = v => JSON.parse(JSON.stringify(v))
const setBluetooth = bt => Object.defineProperty(navigator, 'bluetooth', { value: bt, configurable: true, writable: true })
const sampleBytes = (pos, status = 0) => { const b = new Uint8Array(26); const v = new DataView(b.buffer); v.setInt16(4, pos * 10, true); v.setInt16(10, pos * 10, true); v.setUint16(8, 250, true); v.setUint16(14, 250, true); v.setUint16(16, status, true); return b }

let root, container, fake, box
const tick = ms => act(async () => { await vi.advanceTimersByTimeAsync(ms) })
const $ = sel => document.querySelector(sel)
const click = async sel => { await act(async () => { $(sel).click() }); await tick(10) }
const key = async (k, target = document.body) => { await act(async () => { target.dispatchEvent(new KeyboardEvent('keydown', { key: k, code: k === ' ' ? 'Space' : k, bubbles: true, cancelable: true })) }); await tick(10) }
const entries = () => useStore.getState().S.active.entries
const rep = async () => { for (const p of [0, 35, 70, 105, 140, 105, 70, 35, 0]) { box.pos = p; await tick(110) } }
async function lift(n) { for (let r = 0; r < n; r++) await rep() }

function session(ex, extra = {}) {
  const S = clone(DEF)
  S.hints = { swipeSets: true }
  S.restSec = 90
  S.active = { id: 'w-vit', d: '2026-12-09', start: Date.now(), name: 'Pull', cur: 0, entries: ex, ...extra }
  useStore.setState({ S, user: ADMIN.user })
}
const row = (w = 20, r = 10) => ({ w, r, done: false })
const plain = () => [
  { id: '0861', target: { sets: 2, reps: 10, weight: 20, vitruvian: VIT }, sets: [row(), row()] },
  { id: '0025', target: { sets: 2, reps: 8, weight: 60 }, sets: [row(60, 8), row(60, 8)] },
  { id: '0002', target: { sets: 1, reps: 10, weight: 20, vitruvian: { ...VIT, reps: 3 } }, sets: [row()] },
]
async function mount() {
  container = document.createElement('div'); document.body.appendChild(container); root = createRoot(container)
  await act(async () => root.render(<MemoryRouter><Workout /></MemoryRouter>))
  await tick(20)
}
async function connect() {
  await click('[data-vit-connect]')
  await tick(100)
  return fake.command.landed
}

beforeEach(() => {
  _resetHintQuiet()
  vi.useFakeTimers()
  localStorage.clear()
  // The one-time safety notes were accepted (their own tests clear this).
  localStorage.setItem('mjh_vitruvian_safety_v1', '1')
  useUI.getState().stopRest()
  useUI.setState({ sheets: [], toastMsg: '', timer: null, work: null, swipeHint: null })
  useCircuit.getState().reset()
  box = { pos: 0, status: 0 }
  fake = fakeBluetooth({ name: 'Vee_TEST1', strict: true, sample: () => sampleBytes(box.pos, box.status) })
  setBluetooth(fake.bluetooth)
  api.mockReset()
  api.mockImplementation(async path => (path === '/api/me' ? ADMIN : {}))
})
afterEach(async () => {
  if (root) await act(async () => root.unmount())
  root = null
  container?.remove()
  document.body.innerHTML = ''
  useUI.getState().stopRest()
  useCircuit.getState().reset()
  vi.clearAllTimers(); vi.useRealTimers()
  setBluetooth(undefined)
  Object.defineProperty(document, 'visibilityState', { value: 'visible', configurable: true })
})

describe('when the panel shows', () => {
  it('a workout with no Vitruvian slot: no panel, and the server is not even asked', async () => {
    session([{ id: '0025', target: { sets: 1, reps: 8, weight: 60 }, sets: [row(60, 8)] }])
    await mount()
    expect($('[data-vitruvian-workout]')).toBeNull()
    expect(api.mock.calls.some(([p]) => p === '/api/me')).toBe(false)
  })

  it('on the Vitruvian slot: its settings loaded; on another slot (not connected): nothing', async () => {
    session(plain())
    await mount()
    expect($('[data-vitruvian-workout]')).not.toBeNull()
    expect($('[data-vit-slot]').getAttribute('data-vit-slot')).toBe('0')
    expect($('[data-vit-kg]').textContent).toBe('5')
    expect($('[data-vit-start]').disabled).toBe(true) // not connected yet
    await act(async () => useStore.getState().update(s => { s.active.cur = 1 }))
    await tick(10)
    expect($('[data-vitruvian-workout]')).toBeNull()
    expect(fake.bluetooth.requestDevice).not.toHaveBeenCalled()
  })

  it('open to everyone (2026-12-12): no flag, no answer or no account at all still gets the panel; no Bluetooth: nothing', async () => {
    session(plain())
    api.mockImplementation(async path => (path === '/api/me' ? { user: { id: 'u2', admin: false } } : {}))
    await mount()
    expect($('[data-vitruvian-workout]')).not.toBeNull()
    await act(async () => root.unmount()); root = null
    api.mockImplementation(async path => { if (path === '/api/me') throw new Error('offline'); return {} })
    await mount()
    expect($('[data-vitruvian-workout]')).not.toBeNull()
    await act(async () => root.unmount()); root = null
    // an unpaired phone: the server is never asked
    api.mockClear()
    useStore.setState({ user: null })
    await mount()
    expect($('[data-vitruvian-workout]')).not.toBeNull()
    await connect()
    expect(fake.bluetooth.requestDevice).toHaveBeenCalled()
    await tick(31_000)
    expect(api.mock.calls.some(([p]) => p === '/api/me')).toBe(false)
    await act(async () => root.unmount()); root = null
    setBluetooth(undefined)
    await mount()
    expect($('[data-vitruvian-workout]')).toBeNull()
  })

  it('the one-time safety notes come first, as the panel\'s card: no Connect until "I understand"', async () => {
    localStorage.removeItem('mjh_vitruvian_safety_v1')
    useStore.getState().update(s => { delete s.vitSafetyAt })
    session(plain())
    await mount()
    expect($('[data-vit-panel-safety]')).not.toBeNull()
    expect($('[data-vit-connect]')).toBeNull()
    expect(document.body.textContent).toContain('Use at your own risk')
    expect(fake.bluetooth.requestDevice).not.toHaveBeenCalled()
    await click('[data-vitruvian-safety-ok]')
    expect($('[data-vit-panel-safety]')).toBeNull()
    expect(localStorage.getItem('mjh_vitruvian_safety_v1')).toBe('1')
    expect(typeof useStore.getState().S.vitSafetyAt).toBe('number')
    expect(await connect()).not.toHaveLength(0)
  })

  it('a signed-in member (an old vitruvian field or not) gets it; no cap line (no per-person caps since 2026-12-11)', async () => {
    localStorage.setItem(SETTINGS_KEY, JSON.stringify({ capKg: 40, devices: { Vee_TEST1: { sets: 3, lastAt: 1 } }, lifters: { 'Vee_TEST1\nu2': { sets: 3, lastAt: 1 } } }))
    api.mockImplementation(async path => (path === '/api/me' ? { user: { id: 'u2', vitruvian: true } } : {}))
    session(plain())
    useStore.setState({ user: { id: 'u2', name: 'Andrea' } })
    await mount()
    await connect()
    expect($('[data-vit-kg]')).not.toBeNull()
    expect(document.body.textContent).not.toMatch(/Limit: |First set on this machine/)
  })
})

describe('a set inside the workout', () => {
  it('Start needs the tap and the 3-2-1; nothing loads before', async () => {
    session(plain())
    await mount()
    const landed = await connect()
    expect(landed).toHaveLength(2)
    await tick(10_000)
    expect(landed).toHaveLength(2) // never by itself
    await click('[data-vit-start]')
    expect($('[data-vit-countdown]').getAttribute('data-vit-countdown')).toBe('3')
    await tick(2000)
    expect(landed).toHaveLength(2)
    await tick(1100)
    expect(landed[2]).toBe(toHex(programFrame({ mode: 'oldSchool', reps: 4, warmupReps: 3, kgPerCable: 5 })))
    expect($('[data-vit-live]')).not.toBeNull()
  })

  it('the countdown can be cancelled: only a release goes', async () => {
    session(plain())
    await mount()
    const landed = await connect()
    await click('[data-vit-start]')
    await tick(1000)
    await click('[data-vit-cancel]')
    await tick(5000)
    expect(landed.slice(2).every(h => h === RESET)).toBe(true)
  })

  it('a finished set fills THAT row (kg per cable × 2, working reps, marked) and the rest timer starts; the next Vitruvian slot is one tap', async () => {
    session(plain())
    await mount()
    await connect()
    await click('[data-vit-start]')
    await tick(3100)
    await lift(3 + 4)
    await tick(50)
    expect($('[data-vit-live]')).toBeNull()
    expect(entries()[0].sets[0]).toMatchObject({ w: 10, r: 4, done: true, src: 'vitruvian', vit: { mode: 'oldSchool', kgPerCable: 5, reps: 4 } })
    expect(entries()[0].sets[1].done).toBe(false)
    expect(useUI.getState().timer).toBeTruthy() // the rest a tap would have started
    expect(useStore.getState().S.workouts).toHaveLength(0) // no separate "Vitruvian" workout

    // another exercise in between, then the next Vitruvian slot: still connected, one tap
    await act(async () => useStore.getState().update(s => { s.active.cur = 1 }))
    await tick(10)
    expect($('[data-vit-stop]')).not.toBeNull() // STOP stays while connected
    expect($('[data-vit-start]')).toBeNull()
    await act(async () => useStore.getState().update(s => { s.active.cur = 2 }))
    await tick(10)
    expect($('[data-vit-slot]').getAttribute('data-vit-slot')).toBe('2')
    await click('[data-vit-start]')
    await tick(3100)
    await lift(3 + 3)
    await tick(50)
    expect(entries()[2].sets[0]).toMatchObject({ w: 10, r: 3, done: true, src: 'vitruvian' })
    expect(entries()[1].sets.every(s => !s.done)).toBe(true)
  }, 30_000)

  it('a row already ticked by hand is not unticked: the set goes into the next open row', async () => {
    session(plain())
    await mount()
    await connect()
    await click('[data-vit-start]')
    await tick(3100)
    await act(async () => useStore.getState().update(s => { s.active.entries[0].sets[0].done = true }))
    await lift(3 + 4)
    await tick(50)
    expect(entries()[0].sets[0]).toMatchObject({ w: 20, r: 10, done: true })
    expect(entries()[0].sets[0].src).toBeUndefined()
    expect(entries()[0].sets[1]).toMatchObject({ w: 10, r: 4, done: true, src: 'vitruvian' })
  }, 20_000)

  it('the marker stays on the set when the workout is finished, and a copied row does not inherit it', async () => {
    session(plain())
    await mount()
    await connect()
    await click('[data-vit-start]')
    await tick(3100)
    await lift(3 + 4)
    await tick(50)
    const done = buildCompletedWorkout(useStore.getState().S.active)
    expect(done.entries[0].sets[0]).toMatchObject({ src: 'vitruvian', vit: { mode: 'oldSchool' } })
    const { copyRowAt } = await import('../lib/history.js')
    const copy = copyRowAt(entries()[0].sets, 0)[1]
    expect(copy.src).toBeUndefined()
    expect(copy.vit).toBeUndefined()
  }, 20_000)

  for (const [name, press] of [
    ['the STOP button', () => click('[data-vit-stop]')],
    ['the space bar', () => key(' ')],
    ['Escape', () => key('Escape')],
  ]) {
    it(`${name} stops a running set at once, and ticks nothing`, async () => {
      session(plain())
      await mount()
      const landed = await connect()
      await click('[data-vit-start]')
      await tick(3100)
      expect($('[data-vit-live]')).not.toBeNull()
      await press()
      expect(landed[landed.length - 1]).toBe(RESET)
      expect($('[data-vit-live]')).toBeNull()
      // no working rep: nothing to fill, and the key did not tick a set either
      expect(entries().every(e => e.sets.every(s => !s.done))).toBe(true)
    })
  }

  it('while connected, space only stops; not connected, space is the workout\'s again', async () => {
    session(plain())
    await mount()
    await key(' ')
    expect(entries()[0].sets[0].done).toBe(true) // the workout's own Space tick
    await act(async () => useStore.getState().update(s => { s.active.entries[0].sets[0].done = false }))
    const landed = await connect()
    const n = landed.length
    await key(' ')
    expect(landed.length).toBe(n + 1)
    expect(landed[n]).toBe(RESET)
    expect(entries().every(e => e.sets.every(s => !s.done))).toBe(true)
  })

  it('a safety stop does not fill the row; "Log these reps" does', async () => {
    session(plain())
    await mount()
    await connect()
    await click('[data-vit-start]')
    await tick(3100)
    await lift(3 + 2)
    box.status = 0x0040 // WARN
    await tick(300)
    expect($('[data-alarm]').getAttribute('data-alarm')).toBe('status-bit')
    expect(entries()[0].sets[0].done).toBe(false)
    expect($('[data-vit-log]')).not.toBeNull()
    await click('[data-vit-log]')
    expect(entries()[0].sets[0]).toMatchObject({ w: 10, r: 2, done: true, src: 'vitruvian' })
  }, 20_000)

  // Owner, 2026-12-12: the link stays until Disconnect (lib/vitruvian-kept.js); a set still stops.
  it('page hidden: the release at once, the link kept; back on the page nothing resumes', async () => {
    session(plain())
    await mount()
    const landed = await connect()
    await click('[data-vit-start]')
    await tick(3100)
    Object.defineProperty(document, 'visibilityState', { value: 'hidden', configurable: true })
    await act(async () => { document.dispatchEvent(new Event('visibilitychange')) })
    await tick(50)
    expect(landed[landed.length - 1]).toBe(RESET)
    expect(fake.device.gatt.disconnect).not.toHaveBeenCalled()
    Object.defineProperty(document, 'visibilityState', { value: 'visible', configurable: true })
    await act(async () => { document.dispatchEvent(new Event('visibilitychange')) })
    const n = landed.length
    await tick(2000)
    expect(landed.length).toBe(n)
    expect($('[data-vit-connect]')).toBeNull()
    expect($('[data-vit-live]')).toBeNull()
    expect(entries()[0].sets[0].done).toBe(false)
  })

  it('leaving the workout screen mid-set: the release, and the link kept', async () => {
    session(plain())
    await mount()
    const landed = await connect()
    await click('[data-vit-start]')
    await tick(3100)
    await act(async () => root.unmount()); root = null
    await tick(50)
    expect(landed[landed.length - 1]).toBe(RESET)
    expect(fake.device.gatt.disconnect).not.toHaveBeenCalled()
  })
})

// Owner, 2026-12-10, on the iPhone: after a set, "I selected done and nothing happened". The
// panel sat on document.body above the sheets (z 150 over 100) and the circuit player (95) and
// stayed up while connected, so the buttons that leave were under it. Now a sheet or the player
// on top, with no set loading or running, folds the panel to STOP alone, and both stand on the
// panel (--vwp-h), never under it.
describe('the way out after a set', () => {
  const finishedSet = async () => {
    session(plain())
    await mount()
    const landed = await connect()
    await click('[data-vit-start]')
    await tick(3100)
    await lift(3 + 4)
    await tick(50)
    expect($('[data-vit-live]')).toBeNull()
    return landed
  }

  it('Finish: the sheet comes up over a folded panel (STOP only), and the workout can be saved and left', async () => {
    const landed = await finishedSet()
    expect($('[data-vit-start]')).not.toBeNull()
    expect(document.documentElement.style.getPropertyValue('--vwp-h')).toMatch(/px$/)
    expect(document.querySelector('[data-vitruvian-workout] style').textContent).toContain('#modal-root, .cp-screen { bottom: var(--vwp-h, 0px); }')
    await act(async () => { document.querySelector('.whdr-finish').click() })
    await tick(10)
    expect(useUI.getState().sheets.length).toBe(1)
    expect($('[data-compact]')).not.toBeNull()
    expect($('[data-vit-start]')).toBeNull()
    expect($('[data-vit-last]')).toBeNull()
    expect($('[data-vit-stop]')).not.toBeNull() // still connected: STOP stays on top
    // "Finish and save": the workout is saved and the panel goes; the link stays until Disconnect
    const { finishWorkoutNow } = await import('../sheets.jsx')
    await act(async () => { useUI.setState({ sheets: [] }); finishWorkoutNow() })
    await tick(50)
    expect(useStore.getState().S.active).toBeFalsy()
    expect(useStore.getState().S.workouts).toHaveLength(1)
    expect($('[data-vitruvian-workout]')).toBeNull()
    expect(landed[landed.length - 1]).toBe(RESET)
    expect(fake.device.gatt.disconnect).not.toHaveBeenCalled()
    expect(document.documentElement.style.getPropertyValue('--vwp-h')).toBe('')
  }, 30_000)

  it('the circuit player stands on the panel, never under it, and keeps the whole panel to start a station', async () => {
    session([
      { id: '0861', sg: 'g1', target: { sets: 2, reps: 10, weight: 20, vitruvian: VIT, sgCircuit: { mode: 'emom', rounds: 2, sec: 60 } }, sets: [row(), row()] },
      { id: '0025', sg: 'g1', target: { sets: 2, reps: 8, weight: 60 }, sets: [row(60, 8), row(60, 8)] },
    ])
    await mount()
    await act(async () => { useCircuit.getState().openAt(0) })
    await tick(10)
    expect($('[data-compact]')).toBeNull()
    expect($('[data-vit-connect]')).not.toBeNull()
    expect(document.documentElement.style.getPropertyValue('--vwp-h')).toMatch(/px$/)
    expect(document.querySelector('[data-vitruvian-workout] style').textContent).toContain('.cp-screen { bottom: var(--vwp-h, 0px); }')
  })

  it('a sheet opened mid-set does not fold the panel: the live count and STOP stay in front', async () => {
    session(plain())
    await mount()
    await connect()
    await click('[data-vit-start]')
    await tick(3100)
    await act(async () => { document.querySelector('.whdr-finish').click() })
    await tick(10)
    expect(useUI.getState().sheets.length).toBe(1)
    expect($('[data-compact]')).toBeNull()
    expect($('[data-vit-live]')).not.toBeNull()
    expect($('[data-vit-stop]')).not.toBeNull()
  }, 30_000)
})

// Rep sounds (lib/vitruvian/rep-cues.ts): Off, Tones (the default) or Voice, from the profile.
describe('rep sounds', () => {
  // The workout's own set tick (1040 Hz) is not a rep sound.
  const ours = () => beep.mock.calls.map(c => c[1]).filter(f => f !== 1040)
  const runSet = async sounds => {
    session(plain())
    if (sounds) useStore.getState().update(s => { s.vitRepSounds = sounds })
    await mount()
    await connect()
    beep.mockClear(); unlock.mockClear(); speak.mockClear()
    await click('[data-vit-start]')
    await tick(3100)
    await lift(3 + 4)
    await tick(50)
    expect($('[data-vit-live]')).toBeNull()
  }

  it('Tones by default: started in the Start tap; 2 soft calibration beeps, the start tone where Voice says Go, 2 rep beeps, the two-note last-rep sound as rep 4 begins, the finish at the release; never a word', async () => {
    await runSet(null)
    expect(unlock).toHaveBeenCalled()
    const freqs = ours()
    // a tap: no start beep (its 3-2-1 said it); calibration 1 and 2 soft, the 3rd gives way to the start tone
    expect(freqs.slice(0, 4)).toEqual([523, 523, 784, 1047])
    expect(freqs.filter(f => f === 523)).toHaveLength(2)
    expect(freqs.filter(f => f === 784)).toHaveLength(1)
    expect(freqs.filter(f => f === 1047)).toHaveLength(3) // the start tone's second note, 2 rep beeps
    expect(freqs.filter(f => f === 1319 || f === 1760)).toHaveLength(2)
    expect(freqs.slice(-3)).toEqual([880, 1175, 1568])
    expect(speak).not.toHaveBeenCalled()
  }, 30_000)

  it('Voice: Form check 3, 2, 1, Go, the count, Two more, Last one, Done; never a tone', async () => {
    await runSet('voice')
    expect(speak.mock.calls.map(c => c[0])).toEqual(['Form check, 3', '2', '1', 'Go!', '1', 'Two more', 'Last one', 'Done'])
    expect(speak.mock.calls.every(c => c[1].queue === false)).toBe(true)
    expect(ours()).toEqual([])
  }, 30_000)

  // SAFETY (build 5 let a 10-rep set go after 8): a stored warm-up of 1 or 2 from build 5 is ignored.
  // The frame carries 3 calibration reps. And the walk the owner asked for (build 7, "'last one'
  // gets said as the finished"): calibration 1..3 then working 1..4, the counter (completed reps,
  // from 0) and what Voice says after each rep, and the release only at the end.
  it('a stored warm-up of 1 is ignored; the exact walk: the counter and the cue after every rep', async () => {
    session(plain())
    useStore.getState().update(s => { s.vitRepSounds = 'voice'; s.vitWarmupReps = 1 })
    await mount()
    const landed = await connect()
    speak.mockClear()
    await click('[data-vit-start]')
    await tick(3100)
    expect(landed[landed.length - 1]).toBe(toHex(programFrame({ mode: 'oldSchool', reps: 4, warmupReps: 3, kgPerCable: 5 })))
    const sent = landed.length
    const counter = () => [$('[data-form-check]')?.textContent ?? '', $('[data-rep-count]')?.textContent ?? '', $('[data-vit-reps]').textContent]
    const said = () => speak.mock.calls.map(c => c[0])
    expect(counter()).toEqual(['Form check 0/3', '', '0'])
    // the set went out: "Form check, 3" (owner, 2026-12-12, build 19)
    expect(said()).toEqual(['Form check, 3'])
    const F = 'Form check, 3'
    const walk = [
      // after rep:  form check, reps, big number, said so far
      ['Form check 1/3', '', '1', [F, '2']],
      ['Form check 2/3', '', '2', [F, '2', '1']],
      // The 3rd calibration rep is calibration, not working rep 1.
      ['', 'Reps 0/4', '0', [F, '2', '1', 'Go!']],
      ['', 'Reps 1/4', '1', [F, '2', '1', 'Go!', '1']],
      ['', 'Reps 2/4', '2', [F, '2', '1', 'Go!', '1', 'Two more']],
      // "Last one" as rep 4 begins, not after it.
      ['', 'Reps 3/4', '3', [F, '2', '1', 'Go!', '1', 'Two more', 'Last one']],
    ]
    for (const [fc, rc, big, cues] of walk) {
      await lift(1)
      await tick(50)
      expect(counter()).toEqual([fc, rc, big])
      expect(said()).toEqual(cues)
      expect(landed.slice(sent), 'no release before the last rep').toEqual([])
    }
    await lift(1)
    await tick(50)
    // Rep 4 says nothing itself; "Done" comes with the release.
    expect($('[data-vit-live]')).toBeNull()
    expect(landed.slice(sent)).toEqual(['0a000000'])
    expect(said()).toEqual([F, '2', '1', 'Go!', '1', 'Two more', 'Last one', 'Done'])
    expect(entries()[0].sets[0]).toMatchObject({ r: 4, done: true })
  }, 30_000)

  it('Off: nothing', async () => {
    await runSet('off')
    expect(ours()).toEqual([])
    expect(speak).not.toHaveBeenCalled()
  }, 30_000)
})

describe('on a circuit clock', () => {
  it('an EMOM minute: the machine set is the station\'s Done (the minute is split), and its row carries the machine\'s numbers', async () => {
    session([
      { id: '0861', sg: 'g1', target: { sets: 2, reps: 10, weight: 20, vitruvian: VIT, sgCircuit: { mode: 'emom', rounds: 2, sec: 60 } }, sets: [row(), row()] },
      { id: '0025', sg: 'g1', target: { sets: 2, reps: 8, weight: 60 }, sets: [row(60, 8), row(60, 8)] },
    ])
    await mount()
    await connect()
    await act(async () => { useCircuit.getState().openAt(0); useCircuit.getState().start() })
    await act(async () => useCircuit.getState().close())
    // past the get ready
    await tick(10_500)
    const run0 = useCircuit.getState().run
    expect(run0.split ?? null).toBe(null)
    await click('[data-vit-start]')
    await tick(3100)
    await lift(3 + 4)
    await tick(50)
    const run = useCircuit.getState().run
    expect(run.split).toBeTruthy() // "Done" on the minute, as the player's button does it
    expect(entries()[0].sets[0]).toMatchObject({ w: 10, r: 4, done: true, src: 'vitruvian' })
  }, 30_000)
})

// Pounds (owner, 2026-12-11): an lb profile sees lb in the panel, steps whole pounds, and the row
// fills in lb, exactly (no 0.1 kg rounding on the way).
describe('an lb profile', () => {
  function lbSession() {
    session(plain())
    useStore.getState().update(s => { s.unit = 'lb' })
    // not the first set on this machine (that one is 5 kg, 11 lb, at most)
    localStorage.setItem(SETTINGS_KEY, JSON.stringify({ capKg: 15, devices: { Vee_TEST1: { sets: 1, lastAt: 1 } }, lifters: { 'Vee_TEST1\nu1': { sets: 1, lastAt: 1 } } }))
  }
  const plus = () => [...document.querySelectorAll('.vwp .vt-kg-b')].find(b => b.textContent === '+')

  it('the plan\'s 5 kg shows as 11 lb, + is 12 lb, the frame carries 12 lb in kg, the row fills 24 lb', async () => {
    lbSession()
    await mount()
    expect($('[data-vit-kg]').textContent).toBe('11')
    expect($('.vwp .vt-kg-v .sub').textContent).toBe('lb per cable · 22 lb total')
    const landed = await connect()
    await act(async () => plus().click())
    expect($('[data-vit-kg]').textContent).toBe('12')
    await click('[data-vit-start]')
    await tick(3100)
    expect(landed.find(h => h.startsWith('04'))).toBe(toHex(programFrame({ mode: 'oldSchool', reps: 4, warmupReps: 3, kgPerCable: Math.round(12 * 0.45359237 * 1e4) / 1e4 })))
    expect($('[data-vit-live-kg]').textContent).toBe('12')
    await lift(3 + 4)
    await tick(50)
    expect(entries()[0].sets[0]).toMatchObject({ w: 24, r: 4, done: true, src: 'vitruvian' })
  }, 20_000)
})

describe('the panel\'s STOP by touch', () => {
  it('a touch on the real button mid-set sends the release at once, and a 12.5 kg slot shows 27 lb on an lb screen', async () => {
    session([{ id: '0861', target: { sets: 2, reps: 10, weight: 20, vitruvian: { v: 1, mode: 'oldSchool', kgPerCable: 12.5, reps: 4 } }, sets: [row(), row()] }])
    useStore.getState().update(s => { s.unit = 'lb' })
    localStorage.setItem(SETTINGS_KEY, JSON.stringify({ capKg: 15, devices: { Vee_TEST1: { sets: 1, lastAt: 1 } }, lifters: { 'Vee_TEST1\nu1': { sets: 1, lastAt: 1 } } }))
    await mount()
    const landed = await connect()
    expect($('[data-vit-kg]').textContent).toBe('27')
    await click('[data-vit-start]')
    await tick(3100)
    await rep(); box.pos = 105; await tick(110)
    expect($('[data-vit-live]')).not.toBeNull()
    const sent = landed.length
    await act(async () => { $('[data-vit-stop]').dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, cancelable: true, pointerType: 'touch', button: 0 })) })
    await tick(10)
    expect(landed.slice(sent)).toEqual([RESET])
    expect($('[data-vit-live]')).toBeNull()
  })

  it('after Disconnect, Escape raises no "did not reach the machine" alarm (nothing is loaded)', async () => {
    session(plain())
    await mount()
    await connect()
    await click('[data-vit-start]')
    await tick(3100)
    await act(async () => { $('[data-vit-stop]').dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, cancelable: true, pointerType: 'touch', button: 0 })) })
    await tick(1000)
    const off = [...document.querySelectorAll('.vwp button')].find(b => b.textContent === 'Disconnect')
    await act(async () => off.click()); await tick(100)
    const before = $('[data-alarm]')?.getAttribute('data-alarm') ?? null
    await key('Escape')
    // whatever Disconnect itself said stays; STOP adds no "did not reach the machine"
    expect($('[data-alarm]')?.getAttribute('data-alarm') ?? null).toBe(before)
    expect(before).not.toBe('release-not-delivered')
  })
})
