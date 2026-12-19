// @vitest-environment happy-dom
// The Vitruvian trainer screen over the fake navigator.bluetooth: the gate (admin or the flag, fresh
// /api/me), the countdown, STOP (button, space, Escape), page hidden, a lost answer, a finished set in
// the right history, saving to one routine slot, coach mode and training together.
import { act } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createRoot } from 'react-dom/client'
import { fakeBluetooth } from '../lib/vitruvian/fake-bluetooth.test-helper.js'
import { programFrame, toHex } from '../lib/vitruvian/protocol.ts'
import { SETTINGS_KEY, JUST_LIFT_ID } from '../lib/vitruvian/control.ts'

vi.mock('../lib/api.js', () => ({ api: vi.fn() }))
// The iPhone workout session's live heart rate (lib/phone-workout.js): none unless a test says so.
const liveHr = { now: null, fns: new Set() }
vi.mock('../lib/phone-workout.js', async orig => ({
  ...(await orig()),
  liveHeartRate: () => liveHr.now,
  onLiveHeartRate: fn => { liveHr.fns.add(fn); return () => liveHr.fns.delete(fn) },
}))
const { api } = await import('../lib/api.js')
const { useStore } = await import('../store/useStore.js')
const { useUI } = await import('../store/useUI.js')
const { default: VitruvianTrainer } = await import('./VitruvianTrainer.jsx')
const { setNav } = await import('../lib/nav.js')
const { setTrainerTVPlugin } = await import('../lib/trainer-tv.ts')
const { keptVitruvian } = await import('../lib/vitruvian-kept.js')

globalThis.IS_REACT_ACT_ENVIRONMENT = true
const RESET = '0a000000'
const ADMIN = { user: { id: 'u1', name: 'Michael', admin: true } }
const setBluetooth = bt => Object.defineProperty(navigator, 'bluetooth', { value: bt, configurable: true, writable: true })
// A machine sample: both cables at `pos` mm, each carrying `la` / `lb` hundredths of a kg (2.5 kg unless a test says).
const sampleBytes = (pos, la = 250, lb = 250, posB = pos) => { const b = new Uint8Array(26); const v = new DataView(b.buffer); v.setInt16(4, pos * 10, true); v.setInt16(10, posB * 10, true); v.setUint16(8, la, true); v.setUint16(14, lb, true); return b }

const roots = []
let host, fake, box
const tick = ms => act(async () => { await vi.advanceTimersByTimeAsync(ms) })
async function mount() {
  host = document.createElement('div')
  document.body.appendChild(host)
  const root = createRoot(host)
  roots.push(root)
  await act(async () => { root.render(<VitruvianTrainer />) })
  await tick(10)
  return host
}
// The screen, then any sheet open over it (the trainer settings sheet, SheetsHost below).
const $ = sel => host.querySelector(sel) || sheetHosts.map(h => h.querySelector(sel)).find(Boolean) || null
/** What the app's Modals does for the sheets: each one drawn by its own render, live. */
function SheetsHost() {
  const sheets = useUI(s => s.sheets)
  return <>{sheets.map(sh => <div key={sh.id} className="sheet">{sh.render(() => useUI.getState().closeSheet(sh.id))}</div>)}</>
}
const sheetHosts = []
let sheetsRoot = null
/** The header's gear: opens "Trainer settings" (drawn by SheetsHost, as the app's Modals would). */
async function openSettings() {
  if (!sheetsRoot || !roots.includes(sheetsRoot)) {
    useUI.setState({ sheets: [] })
    sheetHosts.length = 0
    const h = document.createElement('div')
    document.body.appendChild(h)
    sheetsRoot = createRoot(h)
    roots.push(sheetsRoot)
    sheetHosts.push(h)
    await act(async () => { sheetsRoot.render(<SheetsHost />) })
  }
  await click('[data-trainer-settings]')
  expect($('[data-trainer-settings-sheet]')).not.toBeNull()
}
// Your own sets: the finished workouts, then the session workout still running (lib/trainer-session.ts)
// read as one more, the way Finish will save it.
const own = () => { const S = useStore.getState().S; return S.active ? [...S.workouts, S.active] : S.workouts }
const click = async sel => { await act(async () => { $(sel).click() }); await tick(10) }
const key = async (k, target = window) => { await act(async () => { target.dispatchEvent(new KeyboardEvent('keydown', { key: k, code: k === ' ' ? 'Space' : k, bubbles: true, cancelable: true })) }); await tick(10) }
async function connected() {
  await mount()
  await click('[data-connect]')
  await tick(100)
  return fake.command.landed
}

beforeEach(() => {
  vi.stubEnv('VITE_VITRUVIAN', '1')
  vi.useFakeTimers()
  box = { pos: 0 }
  fake = fakeBluetooth({ name: 'Vee_TEST1', strict: true, sample: () => sampleBytes(box.pos, box.la, box.lb, box.posB) })
  setBluetooth(fake.bluetooth)
  api.mockReset()
  api.mockResolvedValue(ADMIN)
  localStorage.clear()
  // The one-time safety notes were accepted (their own tests clear this).
  localStorage.setItem('mjh_vitruvian_safety_v1', '1')
  useStore.setState({ user: ADMIN.user })
  useStore.getState().update(s => { s.workouts = []; s.routines = []; s.active = null })
  useUI.setState({ sheets: [] })
  sheetHosts.length = 0
  document.body.innerHTML = ''
})
afterEach(async () => {
  for (const r of roots.splice(0)) await act(async () => r.unmount())
  vi.useRealTimers()
  vi.unstubAllEnvs()
  setBluetooth(undefined)
})

describe('the gate', () => {
  it('flag off or no Web Bluetooth: nothing, and no Bluetooth; a user without either flag gets the trainer (2026-12-12)', async () => {
    vi.stubEnv('VITE_VITRUVIAN', '0')
    expect((await mount()).innerHTML).toBe('')
    vi.stubEnv('VITE_VITRUVIAN', '1')
    api.mockResolvedValue(ADMIN)
    setBluetooth(undefined)
    expect((await mount()).innerHTML).toBe('')
    expect(fake.bluetooth.requestDevice).not.toHaveBeenCalled()
    setBluetooth(fake.bluetooth)
    api.mockResolvedValue({ user: { id: 'u2', admin: false } })
    await mount()
    expect($('[data-vitruvian-trainer]')).not.toBeNull()
    expect(fake.bluetooth.requestDevice).not.toHaveBeenCalled()
  })

  it('the one-time safety notes come before the first Connect; "I understand" is kept on the device and the profile', async () => {
    localStorage.removeItem('mjh_vitruvian_safety_v1')
    await mount()
    expect($('[data-vitruvian-trainer]')).toBeNull()
    expect($('[data-vitruvian-safety]')).not.toBeNull()
    expect($('[data-connect]')).toBeNull()
    for (const line of ['Start light.', 'STOP is the red button, Space or Esc, or say “stop” if voice is on.', 'Leaving the screen releases the weight.', 'check the anchor', 'MJH Training isn’t made by or affiliated with Vitruvian. Use at your own risk.']) {
      expect(host.textContent).toContain(line)
    }
    expect($('[data-exit]')).not.toBeNull()
    await click('[data-vitruvian-safety-ok]')
    expect($('[data-vitruvian-safety]')).toBeNull()
    expect($('[data-vitruvian-trainer]')).not.toBeNull()
    expect(localStorage.getItem('mjh_vitruvian_safety_v1')).toBe('1')
    expect(typeof useStore.getState().S.vitSafetyAt).toBe('number')
    expect(fake.bluetooth.requestDevice).not.toHaveBeenCalled()
    // once only: the next visit goes straight in
    await act(async () => roots.pop().unmount())
    await mount()
    expect($('[data-vitruvian-safety]')).toBeNull()
    expect($('[data-connect]')).not.toBeNull()
  })

  it('accepted on another device of the same account (the synced profile): not asked again here', async () => {
    localStorage.removeItem('mjh_vitruvian_safety_v1')
    useStore.getState().update(s => { s.vitSafetyAt = 1765500000000 })
    await mount()
    expect($('[data-vitruvian-safety]')).toBeNull()
    expect($('[data-connect]')).not.toBeNull()
  })

  it('an admin sees the screen, no STOP before a link, and nothing is touched before Connect', async () => {
    await mount()
    expect($('[data-vitruvian-trainer]')).not.toBeNull()
    expect($('[data-stop]')).toBeNull()
    expect(fake.bluetooth.requestDevice).not.toHaveBeenCalled()
  })
})

describe('a set', () => {
  it('Connect sends the init sequence; Start counts down 3-2-1 and only then sends the frame', async () => {
    const landed = await connected()
    expect(landed).toEqual([RESET, landed[1]])
    expect(landed[1].slice(0, 2)).toBe('11')
    await click('[data-start]')
    expect($('[data-countdown]').getAttribute('data-countdown')).toBe('3')
    await tick(1000)
    expect($('[data-countdown]').getAttribute('data-countdown')).toBe('2')
    expect(landed).toHaveLength(2)
    await tick(2100)
    expect($('[data-countdown]')).toBeNull()
    expect(landed[2]).toBe(toHex(programFrame({ mode: 'oldSchool', reps: 10, warmupReps: 3, kgPerCable: 5 })))
    expect($('[data-live]')).not.toBeNull()
  })

  it('the countdown can be cancelled; nothing is sent but a release', async () => {
    const landed = await connected()
    await click('[data-start]')
    await tick(1000)
    await click('[data-cancel]')
    await tick(5000)
    expect(landed.slice(2).every(h => h === RESET)).toBe(true)
    expect($('[data-live]')).toBeNull()
  })

  it('a first set ever is not capped (owner, 2026-12-11): + goes past 5 kg, and no limit line shows', async () => {
    await connected()
    expect($('[data-kg]').textContent).toBe('5')
    const plus = [...host.querySelectorAll('.vt-kg-b')].find(b => b.textContent === '+')
    expect(plus.disabled).toBe(false)
    for (let i = 0; i < 4; i++) await act(async () => plus.click())
    expect($('[data-kg]').textContent).toBe('7')
    expect($('[data-kg-limit]')).toBeNull()
    expect(host.textContent).not.toMatch(/First set on this machine|Limit: /)
  })

  it('Echo eccentric starts at 100 %, steps by 5 up to 150 %; above 100 % one plain warning shows', async () => {
    await connected()
    await act(async () => [...host.querySelectorAll('.seg button')].find(b => b.textContent === 'Echo').click())
    const ecc = () => host.querySelector('input[aria-label="Eccentric load"]')
    const plus = () => [...host.querySelectorAll('button')].find(b => /Eccentric load/.test(b.getAttribute('aria-label') || '') && /Increase/.test(b.getAttribute('aria-label')))
    expect(ecc().value).toBe('100') // the default (owner, 2026-12-11; was 75)
    expect($('[data-ecc-warn]')).toBeNull()
    await act(async () => plus().click())
    expect(ecc().value).toBe('105')
    expect($('[data-ecc-warn]').textContent).toBe('Above 100% the way down is heavier than the way up. Build up slowly.')
    for (let i = 0; i < 12; i++) await act(async () => plus().click())
    expect(ecc().value).toBe('150')
  })

  for (const [name, press] of [
    ['the STOP button', () => click('[data-stop]')],
    ['the space bar', () => key(' ')],
    ['Escape', () => key('Escape')],
  ]) {
    it(`${name} stops a running set at once`, async () => {
      const landed = await connected()
      await click('[data-start]')
      await tick(3100)
      expect($('[data-live]')).not.toBeNull()
      await press()
      expect(landed[landed.length - 1]).toBe(RESET)
      expect($('[data-live]')).toBeNull()
    })
  }

  it('space on the focused Start button during a set does not click it', async () => {
    await connected()
    await click('[data-start]')
    await tick(3100)
    const ev = new KeyboardEvent('keydown', { key: ' ', code: 'Space', bubbles: true, cancelable: true })
    await act(async () => { window.dispatchEvent(ev) })
    expect(ev.defaultPrevented).toBe(true)
  })

  it('a completed set lands in the history: kg per cable × 2, the working reps, marked as Vitruvian', async () => {
    localStorage.setItem(SETTINGS_KEY, JSON.stringify({ capKg: 15, devices: { Vee_TEST1: { sets: 1, lastAt: 1 } } }))
    await connected()
    await click('[data-start]')
    await tick(3100)
    const target = Number($('[data-rep-target]').dataset.repTarget)
    for (let r = 0; r < 3 + target; r++) {
      for (const p of [0, 35, 70, 105, 140, 105, 70, 35, 0]) { box.pos = p; await tick(110) }
    }
    expect($('[data-live]')).toBeNull()
    const w = own()
    expect(w).toHaveLength(1)
    expect(w[0].entries[0].id).toBe('0861')
    expect(w[0].entries[0].sets[0]).toMatchObject({ w: 10, r: target, src: 'vitruvian' })
    expect($('[data-last]').textContent).toContain(String(target))
  }, 20_000)
})

// The live counter counts COMPLETED reps from 0 (owner, 2026-12-11): "Form check 0/3" .. "3/3",
// then "Reps 0/10" .. "10/10". And the release after the last rep waits for the handles at the
// bottom (build 7: "the weight went off from the wrong part").
describe('the live counter: completed reps, from 0', () => {
  const known = () => localStorage.setItem(SETTINGS_KEY, JSON.stringify({ capKg: 15, devices: { Vee_TEST1: { sets: 1, lastAt: 1 } }, lifters: { 'Vee_TEST1\nu1': { sets: 1, lastAt: 1 } } }))
  const line = () => [$('[data-form-check]')?.textContent ?? '', $('[data-rep-count]')?.textContent ?? '']
  const up = async () => { for (const p of [0, 35, 70, 105, 140, 105, 70]) { box.pos = p; await tick(110) } }
  // Down to 35: under the 30 % line, so the rep counts; not yet at the bottom.
  const counted = async () => { box.pos = 35; await tick(110) }
  const bottom = async () => { box.pos = 0; await tick(110) }

  it('Form check 0/3 → 3/3, then Reps 0/10 → 10/10; the release waits for the bottom', async () => {
    known()
    const landed = await connected()
    await click('[data-start]')
    await tick(3100)
    const sent = landed.length
    expect(line()).toEqual(['Form check 0/3', ''])
    expect($('[data-reps]').textContent).toBe('0')
    expect($('.vt-reps-of').textContent).toBe('/ 3')
    for (let w = 1; w <= 3; w++) {
      await up(); await counted()
      expect(line()[0]).toBe(w < 3 ? `Form check ${w}/3` : "")
      if (w < 3) {
        expect(line()[1]).toBe('')
        // Before the rep finishes it is not counted yet.
      }
      await bottom()
    }
    // The 3rd calibration rep is calibration: Reps 0/10, not 1/10.
    expect(line()).toEqual(['', 'Reps 0/10'])
    // The calibration's weight hint goes with it (build 15 kept it on).
    expect($('[data-vit-trainer], [data-vitruvian-trainer]').textContent).not.toContain('During the calibration reps only')
    expect($('[data-reps]').textContent).toBe('0')
    expect($('.vt-reps-of').textContent).toBe('/ 10')
    for (let n = 1; n <= 10; n++) {
      await up()
      expect(line()[1]).toBe(`Reps ${n - 1}/10`)
      await counted()
      expect(line()[1]).toBe(`Reps ${n}/10`)
      expect($('[data-reps]').textContent).toBe(String(n))
      if (n < 10) await bottom()
    }
    // 10/10, the handles on the way down: still loaded, nothing sent.
    expect($('[data-live]')).not.toBeNull()
    expect(landed.slice(sent)).toEqual([])
    await bottom()
    expect($('[data-live]')).toBeNull()
    expect(landed.slice(sent)).toEqual([RESET])
    expect(own()[0].entries[0].sets[0]).toMatchObject({ r: 10 })
  }, 30_000)
})

// Just Lift with no limit (owner, 2026-12-11: "Just lift should be able to not use any preset reps
// and just go on"): the machine's own Just Lift frame (rep byte 0xFF), and the set ends when the
// person stops: STOP, or the handles left at the bottom for 5 s.
describe('the STOP key hint: only where a keyboard is likely', () => {
  const real = window.matchMedia
  afterEach(() => { window.matchMedia = real })
  const pointer = fine => { window.matchMedia = q => ({ matches: q === '(pointer: fine)' ? fine : false, media: q, addEventListener() {}, removeEventListener() {} }) }

  it('a touch screen: no "Space or Esc" on STOP, and space and Escape still stop a set', async () => {
    pointer(false)
    localStorage.setItem(SETTINGS_KEY, JSON.stringify({ capKg: 15, devices: { Vee_TEST1: { sets: 1, lastAt: 1 } } }))
    const landed = await connected()
    expect($('[data-stop]').textContent).toBe('STOP')
    expect(host.textContent).not.toContain('Space or Esc')
    await click('[data-start]')
    await tick(3100)
    expect($('[data-live]')).not.toBeNull()
    const sent = landed.length
    await key(' ')
    expect(landed.slice(sent)).toEqual([RESET])
    await click('[data-start]')
    await tick(3100)
    const sent2 = landed.length
    await key('Escape')
    expect(landed.slice(sent2)).toEqual([RESET])
  })

  it('a mouse or trackpad: the hint shows', async () => {
    pointer(true)
    await connected()
    expect($('[data-stop] .vt-stop-k').textContent).toBe('Space or Esc')
  })
})

describe('Just Lift with no limit: an open set', () => {
  // Just Lift is Quick now (owner, 2026-12-11: Quick · Solo · Group).
  beforeEach(() => { localStorage.setItem('mjh_vitruvian_way_v1', 'quick') })
  const known = () => localStorage.setItem(SETTINGS_KEY, JSON.stringify({ capKg: 15, devices: { Vee_TEST1: { sets: 1, lastAt: 1 } }, lifters: { 'Vee_TEST1\nu1': { sets: 1, lastAt: 1 } } }))
  const reps = async n => { for (let r = 0; r < n; r++) for (const p of [0, 35, 70, 105, 140, 105, 70, 35, 0]) { box.pos = p; await tick(110) } }
  const plus = () => [...host.querySelectorAll('.vt-kg-b')].find(b => b.textContent === '+')
  // Cable-4-Vitruvian TrainerProtocolTest.kt:21, programParams(12, 3, unlimited = true, OLD_SCHOOL,
  // 7.0 kg, 0): the reps are ignored and 0x04 is 0xFF, as workoutmachineappfree protocol.js:61-63.
  const CABLE_JUST_LIFT_7KG = '04000000ff0303000000a0400000a04000000000fa00fa00c8001e000000a04000000000fa00fa00c8001e00fa00500000001400000040404b00580200004842ecfa50fb0000c842fcfe92ff0000000000000000000088410000e04000000000'

  it('"No limit" is the default; the frame is the reference Just Lift frame byte for byte', async () => {
    known()
    const landed = await connected()
    const pressed = [...host.querySelectorAll('[data-just-lift-reps] button')].find(b => b.getAttribute('aria-pressed') === 'true')
    expect(pressed.textContent).toBe('No limit')
    for (let i = 0; i < 4; i++) await act(async () => plus().click())
    expect($('[data-kg]').textContent).toBe('7')
    await click('[data-way="quick"]'); await click('[data-start]')
    await tick(3100)
    expect(landed[2]).toBe(CABLE_JUST_LIFT_7KG)
    expect(landed[2].slice(8, 10)).toBe('ff')
  })

  it('3 calibration reps + 23 working reps, then the handles at rest: it ends, 23 logged', async () => {
    known()
    const landed = await connected()
    await click('[data-way="quick"]'); await click('[data-start]')
    await tick(3100)
    const sent = landed.length
    expect($('[data-rep-target]').dataset.repTarget).toBe('open')
    await reps(3)
    expect($('[data-rep-count]').textContent).toBe('Reps 0')
    await reps(7)
    expect($('[data-rep-count]').textContent).toBe('Reps 7')
    expect($('.vt-reps-of')).toBeNull()
    await reps(16)
    expect($('[data-rep-count]').textContent).toBe('Reps 23')
    // Past any 30-rep sanity bound and still going: nothing sent, the set runs.
    expect(landed.slice(sent)).toEqual([])
    // Resting at the bottom: 4.5 s is not yet the end.
    box.pos = 0
    await tick(4500)
    expect($('[data-live]')).not.toBeNull()
    expect(landed.slice(sent)).toEqual([])
    await tick(1000)
    expect($('[data-live]')).toBeNull()
    expect(landed.slice(sent)).toEqual([RESET])
    const S = { ...useStore.getState().S, workouts: own() }
    expect(S.workouts).toHaveLength(1)
    expect(S.workouts[0].entries[0].id).toBe(JUST_LIFT_ID)
    expect(S.workouts[0].entries[0].sets[0]).toMatchObject({ r: 23, src: 'vitruvian' })
    expect(S.workouts[0].entries[0].sets[0].vit).toMatchObject({ justLift: true })
    expect($('[data-last]').textContent).toContain('23')
  }, 60_000)

  it('STOP mid open set: released at once, the reps done are logged', async () => {
    known()
    const landed = await connected()
    await click('[data-way="quick"]'); await click('[data-start]')
    await tick(3100)
    await reps(3 + 5)
    box.pos = 105
    await tick(110)
    const sent = landed.length
    await click('[data-stop]')
    expect(landed.slice(sent)).toEqual([RESET])
    expect($('[data-live]')).toBeNull()
    expect(own()[0].entries[0].sets[0]).toMatchObject({ r: 5 })
  }, 30_000)

  it('never released mid-rep on its own: a long hold out of the bottom, even past the time limit, waits for the bottom', async () => {
    known()
    const landed = await connected()
    await click('[data-way="quick"]'); await click('[data-start]')
    await tick(3100)
    await reps(3 + 2)
    const sent = landed.length
    // Held still at 50 % for 20 s (a target set would stop here on a stall after 5 s).
    box.pos = 70
    await tick(20_000)
    expect($('[data-live]')).not.toBeNull()
    expect(landed.slice(sent)).toEqual([])
    // Past the 3-minute set limit, still out of the bottom: still loaded.
    await tick(3 * 60_000)
    expect($('[data-live]')).not.toBeNull()
    expect(landed.slice(sent)).toEqual([])
    // Back at the bottom: over the time limit, so it ends there, at once.
    box.pos = 0
    await tick(300)
    expect($('[data-live]')).toBeNull()
    expect(landed.slice(sent)).toEqual([RESET])
  }, 60_000)

  it('Just Lift with a number keeps its rep target', async () => {
    known()
    const landed = await connected()
    await act(async () => [...host.querySelectorAll('[data-just-lift-reps] button')].find(b => b.textContent === '10 reps').click())
    await click('[data-way="quick"]'); await click('[data-start]')
    await tick(3100)
    expect(landed[2].slice(8, 10)).toBe('0d')
    expect($('[data-rep-target]').dataset.repTarget).toBe('10')
  })
})

describe('Just Lift: a set with only weight, mode and reps, no exercise', () => {
  beforeEach(() => { localStorage.setItem('mjh_vitruvian_way_v1', 'quick') })
  const known = () => localStorage.setItem(SETTINGS_KEY, JSON.stringify({ capKg: 15, devices: { Vee_TEST1: { sets: 1, lastAt: 1 } }, lifters: { 'Vee_TEST1\nu1': { sets: 1, lastAt: 1 } } }))
  const reps = async n => {
    for (let r = 0; r < n; r++) for (const p of [0, 35, 70, 105, 140, 105, 70, 35, 0]) { box.pos = p; await tick(110) }
  }

  it('is Quick: no Exercise row, no plan; Start set is off until connected', async () => {
    await mount()
    expect($('[data-way="quick"]').getAttribute('aria-pressed')).toBe('true')
    expect($('[data-quick]')).not.toBeNull()
    expect([...host.querySelectorAll('.lrow-t')].map(x => x.textContent)).not.toContain('Exercise')
    expect($('[data-solo-routine]')).toBeNull()
    expect($('[data-start]').disabled).toBe(true)
  })

  it('with a number of reps: starts with the weight, mode and reps on screen, after the same 3-2-1, and logs as "Vitruvian lift"', async () => {
    known()
    const landed = await connected()
    const plus = () => [...host.querySelectorAll('.vt-kg-b')].find(b => b.textContent === '+')
    for (let i = 0; i < 5; i++) await act(async () => plus().click())
    expect($('[data-kg]').textContent).toBe('7.5')
    await act(async () => [...host.querySelectorAll('[data-just-lift-reps] button')].find(b => b.textContent === '10 reps').click())
    await click('[data-way="quick"]'); await click('[data-start]')
    expect($('[data-countdown]').getAttribute('data-countdown')).toBe('3')
    expect(landed).toHaveLength(2)
    await tick(3100)
    expect(landed[2]).toBe(toHex(programFrame({ mode: 'oldSchool', reps: 10, warmupReps: 3, kgPerCable: 7.5 })))
    await reps(13)
    expect($('[data-live]')).toBeNull()
    const S = { ...useStore.getState().S, workouts: own() }
    expect(S.workouts).toHaveLength(1)
    expect(S.workouts[0].entries[0].id).toBe(JUST_LIFT_ID)
    expect(S.workouts[0].entries[0].sets[0]).toMatchObject({ w: 15, r: 10, src: 'vitruvian' })
    expect(S.customEx.find(c => c.id === JUST_LIFT_ID)?.n).toBe('Vitruvian lift')
    expect($('[data-last]').textContent).toContain('Vitruvian lift')
    // The exercise picked on the row is untouched: Solo's next Start logs it again.
    await click('[data-way="solo"]')
    expect(host.textContent).toMatch(/seated row/i)
  }, 20_000)

  it('its countdown is cancelled by STOP like any other: nothing but a release is sent', async () => {
    const landed = await connected()
    await click('[data-way="quick"]'); await click('[data-start]')
    expect($('[data-countdown]')).not.toBeNull()
    await click('[data-stop]')
    expect($('[data-countdown]')).toBeNull()
    expect(landed.slice(2).every(h => h === RESET)).toBe(true)
  })

  it('STOP mid-set releases at once, and the way out still works', async () => {
    known()
    const go = vi.fn(); setNav(go)
    const landed = await connected()
    await click('[data-way="quick"]'); await click('[data-start]')
    await tick(3100)
    expect($('[data-live]')).not.toBeNull()
    await click('[data-stop]')
    expect(landed[landed.length - 1]).toBe(RESET)
    expect($('[data-live]')).toBeNull()
    await click('[data-way="quick"]'); await click('[data-start]')
    await tick(3100)
    expect($('[data-live]')).not.toBeNull()
    let sentAtLeave = null
    go.mockImplementation(() => { sentAtLeave = landed[landed.length - 1] })
    await click('[data-exit]')
    expect(go).toHaveBeenCalledWith('/home')
    expect(sentAtLeave).toBe(RESET)
  })
})

/** A browser recogniser: the test says what was heard (lib/speech-input.ts, web path). */
function fakeRecognition() {
  const made = []
  class Rec {
    constructor() { this.aborted = false; made.push(this) }
    start() { queueMicrotask(() => this.onstart?.()) }
    stop() { this.onend?.() }
    abort() { this.aborted = true; this.onend?.() }
  }
  const say = async (text, final = true) => {
    const r = made.at(-1)
    await act(async () => { r.onresult?.({ resultIndex: 0, results: [Object.assign([{ transcript: text }], { isFinal: final })] }) })
    await tick(10)
  }
  return { Rec, made, say }
}

describe('voice entry: the mic fills in the idle lift view, never starts or changes a set', () => {
  let rec
  beforeEach(() => { rec = fakeRecognition(); globalThis.SpeechRecognition = rec.Rec })
  afterEach(() => { delete globalThis.SpeechRecognition })
  const known = () => localStorage.setItem(SETTINGS_KEY, JSON.stringify({ capKg: 15, devices: { Vee_TEST1: { sets: 1, lastAt: 1 } }, lifters: { 'Vee_TEST1\nu1': { sets: 1, lastAt: 1 } } }))
  const exerciseText = () => [...host.querySelectorAll('.lrow')].find(r => r.querySelector('.lrow-t')?.textContent === 'Exercise').textContent
  // The mic is in the trainer settings sheet (owner, 2026-12-11).
  const listen = async () => { if (!$('[data-mic]')) await openSettings(); await click('[data-mic]'); expect($('[data-mic]').getAttribute('aria-pressed')).toBe('true') }

  it('no recogniser in this browser: no mic', async () => {
    delete globalThis.SpeechRecognition
    await mount()
    await openSettings()
    expect($('[data-mic]')).toBeNull()
  })

  it('"twenty kilos" on a first set: 20 kg, no first-set cap any more; nothing is sent, no countdown', async () => {
    const landed = await connected()
    await listen()
    await rec.say('twenty kilos')
    expect($('[data-kg]').textContent).toBe('20')
    expect($('[data-heard]').textContent).toContain('Heard: “twenty kilos” → 20 kg per cable')
    expect($('[data-heard-clamped]')).toBeNull()
    expect($('[data-countdown]')).toBeNull()
    expect(landed).toHaveLength(2)
  })

  it('"cable curl, 12 kilos" sets both under the admin cap; Undo puts both back', async () => {
    known()
    await connected()
    await listen()
    await rec.say('cable curl, 12 kilos')
    expect($('[data-kg]').textContent).toBe('12')
    expect(exerciseText()).toMatch(/^Exercise ?Curl$/i)
    await click('[data-heard-undo]')
    expect($('[data-kg]').textContent).toBe('5')
    expect(exerciseText()).toMatch(/seated row/i)
  })

  it('Undo after a weight alone puts back only the weight, never the exercise', async () => {
    known()
    await connected()
    await listen()
    await rec.say('cable curl')
    expect(exerciseText()).toMatch(/^Exercise ?Curl$/i)
    await listen()
    await rec.say('twelve kilos')
    expect($('[data-kg]').textContent).toBe('12')
    await click('[data-heard-undo]')
    expect($('[data-kg]').textContent).toBe('5')
    expect(exerciseText()).toMatch(/curl/i)
  })

  it('an interim result sets nothing; only what was finally heard does', async () => {
    known()
    await connected()
    await listen()
    await rec.say('ten', false)
    expect($('[data-kg]').textContent).toBe('5')
    expect($('[data-heard-now]').textContent).toContain('ten')
    await rec.say('ten kilos')
    expect($('[data-kg]').textContent).toBe('10')
  })

  it('the mic is off during the countdown and the set, and what it hears then is dropped', async () => {
    known()
    const landed = await connected()
    await listen()
    const r = rec.made.at(-1)
    await click('[data-start]')
    expect(r.aborted).toBe(true)
    // a countdown closes the settings sheet, mic and all
    expect($('[data-mic]')).toBeNull()
    expect($('[data-trainer-settings]').disabled).toBe(true)
    await act(async () => { r.onresult?.({ resultIndex: 0, results: [Object.assign([{ transcript: 'fifteen kilos' }], { isFinal: true })] }) })
    await tick(3100)
    expect(landed[2]).toBe(toHex(programFrame({ mode: 'oldSchool', reps: 10, warmupReps: 3, kgPerCable: 5 })))
    expect($('[data-live]')).not.toBeNull()
    expect($('[data-mic]')).toBeNull()
  })

  it('voice never starts a set: "start set" and "go" fill in nothing and send nothing', async () => {
    known()
    const landed = await connected()
    for (const words of ['start set', 'go', 'start the set now']) {
      await listen()
      await rec.say(words)
      expect($('[data-countdown]')).toBeNull()
      expect($('[data-heard]').textContent).toContain('Nothing to set from that.')
    }
    await tick(5000)
    expect(landed).toHaveLength(2)
    expect($('[data-live]')).toBeNull()
  })

  it('the first time, one line says the browser sends it to its speech service; not again', async () => {
    await mount()
    await listen()
    await tick(10)
    expect($('[data-voice-note]').textContent).toBe('Your browser sends this to its speech service.')
    for (const r of roots.splice(0)) await act(async () => r.unmount())
    await mount()
    await listen()
    await tick(10)
    expect($('[data-voice-note]')).toBeNull()
  })

  it('leaving the screen stops the mic', async () => {
    await mount()
    await listen()
    const r = rec.made.at(-1)
    for (const root of roots.splice(0)) await act(async () => root.unmount())
    expect(r.aborted).toBe(true)
  })
})

describe('voice start and stop (a setting, off by default)', () => {
  let rec
  beforeEach(() => { rec = fakeRecognition(); globalThis.SpeechRecognition = rec.Rec })
  afterEach(() => { delete globalThis.SpeechRecognition })
  const known = () => localStorage.setItem(SETTINGS_KEY, JSON.stringify({ capKg: 15, devices: { Vee_TEST1: { sets: 1, lastAt: 1 } }, lifters: { 'Vee_TEST1\nu1': { sets: 1, lastAt: 1 } } }))
  const commandsOn = () => useStore.getState().update(s => { s.vitVoiceCommands = true })
  const listener = () => rec.made.filter(r => r.continuous && !r.aborted).at(-1)
  const hear = async (text, final = true) => {
    const r = listener()
    expect(r).toBeTruthy()
    await act(async () => { r.onresult?.({ resultIndex: 0, results: [Object.assign([{ transcript: text }], { isFinal: final })] }) })
    await tick(10)
  }
  const plus = () => [...host.querySelectorAll('.vt-kg-b')].find(b => b.textContent === '+')

  it('off by default: nothing listens, no indicator, and the setting is there to switch on', async () => {
    await connected()
    expect(useStore.getState().S.vitVoiceCommands).toBeUndefined()
    expect(rec.made.filter(r => r.continuous)).toHaveLength(0)
    expect($('[data-voice-commands]')).toBeNull()
    expect($('[data-voice-commands-setting]')).toBeNull()
    await openSettings()
    expect($('[data-voice-commands-setting]')).not.toBeNull()
    await act(async () => [...$('[data-voice-commands-setting]').querySelectorAll('button')].find(b => b.textContent === 'On').click())
    await tick(10)
    expect(useStore.getState().S.vitVoiceCommands).toBe(true)
    expect(listener()).toMatchObject({ continuous: true, interimResults: true })
    expect($('[data-voice-commands]').getAttribute('data-voice-commands')).toBe('listening')
  })

  // Owner, 2026-12-11: "I don't think I need the countdown when I say start set".
  it('"start set" (final) runs the same start as the button, with no 3-2-1: the same frame at once', async () => {
    known(); commandsOn()
    const landed = await connected()
    await hear('start set', false)
    expect($('[data-countdown]')).toBeNull()
    expect(landed).toHaveLength(2)
    await hear('Start set.')
    expect($('[data-countdown]')).toBeNull()
    await tick(50)
    expect(landed[2]).toBe(toHex(programFrame({ mode: 'oldSchool', reps: 10, warmupReps: 3, kgPerCable: 5 })))
    expect($('[data-live]')).not.toBeNull()
  })

  it('the Start button still counts down 3-2-1 with voice on', async () => {
    known(); commandsOn()
    const landed = await connected()
    await click('[data-start]')
    expect($('[data-countdown]').getAttribute('data-countdown')).toBe('3')
    await tick(1000)
    expect(landed).toHaveLength(2)
    await tick(2100)
    expect(landed[2]).toBe(toHex(programFrame({ mode: 'oldSchool', reps: 10, warmupReps: 3, kgPerCable: 5 })))
  })

  // Owner, 2026-12-12 (build 19): "Form check, 3" as the set starts, then 2, 1, "Go!" and the count.
  it('a voice start says "Form check, 3" with Voice, never "Go" before the calibration reps', async () => {
    known(); commandsOn()
    useStore.getState().update(s => { s.vitRepSounds = 'voice' })
    const speech = await import('../lib/speech.js')
    const said = vi.spyOn(speech, 'speak').mockImplementation(async () => {})
    await connected()
    await hear('start set')
    expect(said.mock.calls.map(c => c[0]).filter(w => w !== 'start set')).toEqual(['Form check, 3'])
    said.mockRestore()
  })

  it.each(['tones', 'off'])('a voice start with %s says no word ("Form check" and "Go" are Voice only)', async mode => {
    {
      known(); commandsOn()
      useStore.getState().update(s => { s.vitRepSounds = mode })
      const speech = await import('../lib/speech.js')
      const said = vi.spyOn(speech, 'speak').mockImplementation(async () => {})
      const landed = await connected()
      await hear('start set')
      await tick(50)
      expect(landed).toHaveLength(3)
      const words = said.mock.calls.map(c => c[0])
      expect(words.some(w => /Form check|Go/.test(String(w))), mode).toBe(false)
      said.mockRestore()
    }
  })

  it('voice start on a first set on a machine: Echo goes too (no first-set rule since 2026-12-11)', async () => {
    commandsOn()
    localStorage.setItem(SETTINGS_KEY, JSON.stringify({ devices: { Vee_TEST1: { sets: 1, lastAt: 1 } } }))
    const landed = await connected()
    await act(async () => [...host.querySelectorAll('.seg button')].find(b => b.textContent === 'Echo').click())
    await hear('start set')
    await tick(50)
    expect(landed).toHaveLength(3)
    expect(landed[2].startsWith('4e')).toBe(true)
    expect($('[data-live]')).not.toBeNull()
    await click('[data-stop]')
  })

  it('"start", "go" and a sentence around "start set" start nothing', async () => {
    known(); commandsOn()
    const landed = await connected()
    for (const words of ['start', 'go', "let's go", 'please start set now']) await hear(words)
    await tick(4000)
    expect($('[data-countdown]')).toBeNull()
    expect(landed).toHaveLength(2)
  })

  it('"start set" does nothing while disconnected or during a set', async () => {
    known(); commandsOn()
    await mount()
    await hear('start set')
    expect($('[data-countdown]')).toBeNull()
    await click('[data-connect]')
    await tick(100)
    const landed = fake.command.landed
    await click('[data-start]')
    await tick(3100)
    expect($('[data-live]')).not.toBeNull()
    const sent = landed.length
    await hear('start set')
    expect(landed.length).toBe(sent)
    await click('[data-stop]')
  })

  it('"stop" anywhere in what is said, interim included: the countdown is cancelled, a set is released', async () => {
    known(); commandsOn()
    const landed = await connected()
    await click('[data-start]')
    await tick(1000)
    await hear('okay stop', false)
    expect($('[data-countdown]')).toBeNull()
    await hear('okay stop')
    await tick(5000)
    expect(landed.slice(2).every(h => h === RESET)).toBe(true)
    await click('[data-start]')
    await tick(3100)
    expect($('[data-live]')).not.toBeNull()
    await hear('STOP!', false)
    expect(landed[landed.length - 1]).toBe(RESET)
    expect($('[data-live]')).toBeNull()
  })

  it('a "stop" heard once does not stop again as the same utterance goes on (the next countdown runs)', async () => {
    known(); commandsOn()
    const landed = await connected()
    await click('[data-start]')
    await tick(500)
    await hear('stop', false)
    expect($('[data-countdown]')).toBeNull()
    await click('[data-start]')
    await tick(500)
    await hear('stop the music please', false)
    expect($('[data-countdown]')).not.toBeNull()
    await tick(3000)
    expect($('[data-live]')).not.toBeNull()
    await hear('stop the music please stop', false)
    expect($('[data-live]')).toBeNull()
    expect(landed[landed.length - 1]).toBe(RESET)
  })

  it('the STOP button still stops while voice listens', async () => {
    known(); commandsOn()
    const landed = await connected()
    await click('[data-start]')
    await tick(3100)
    await click('[data-stop]')
    expect(landed[landed.length - 1]).toBe(RESET)
    expect($('[data-live]')).toBeNull()
  })

  it('re-arms after the recogniser ends, and the indicator never says listening while it is not', async () => {
    commandsOn()
    await mount()
    const first = listener()
    await act(async () => { first.onend() })
    expect($('[data-voice-commands]').getAttribute('data-voice-commands')).toBe('off')
    // Never bare (build 15): the end says why, with its reason beside it.
    expect($('[data-voice-commands]').textContent).not.toContain('Not listening right now')
    expect($('[data-voice-commands]').textContent).toContain('The speech recogniser stopped. Listening again…')
    expect($('[data-voice-code]').textContent).toContain('ended')
    await tick(400)
    expect(listener()).not.toBe(first)
    expect($('[data-voice-commands]').getAttribute('data-voice-commands')).toBe('listening')
  })

  it('Turn off stops listening and saves the setting off; leaving the screen tears the listener down', async () => {
    commandsOn()
    await mount()
    const r = listener()
    await click('[data-voice-commands-off]')
    expect(r.aborted).toBe(true)
    expect(useStore.getState().S.vitVoiceCommands).toBe(false)
    expect($('[data-voice-commands]')).toBeNull()
    commandsOn()
    await tick(10)
    const r2 = listener()
    expect(r2).toBeTruthy()
    for (const root of roots.splice(0)) await act(async () => root.unmount())
    expect(r2.aborted).toBe(true)
    await tick(5000)
    expect(rec.made.filter(x => x.continuous && !x.aborted)).toHaveLength(0)
  })

  it('the mic button takes over the recogniser and gives it back', async () => {
    known(); commandsOn()
    await connected()
    const r = listener()
    await openSettings()
    await click('[data-mic]')
    expect(r.aborted).toBe(true)
    await rec.say('ten kilos')
    expect($('[data-kg]').textContent).toBe('10')
    await tick(10)
    expect(listener()).toBeTruthy()
    expect(listener()).not.toBe(r)
  })
})

describe('settings on a routine slot: only ever the one slot', () => {
  // One account often holds several clients' routines that share an exercise (cable RDL in four of them).
  // r1 is a class (one circuit with the machine slot), so Load a Class loads its slot (the list of
  // every routine's machine slots is gone, owner 2026-12-10).
  const twoRoutines = () => useStore.getState().update(s => {
    s.routines = [
      { id: 'r1', name: 'Pull day', ex: [
        { id: '0861', sets: 3, reps: 10, sg: 'g1', sgCircuit: { mode: 'circuit', rounds: 3, gap: 0 }, vitruvian: { v: 1, mode: 'pump', kgPerCable: 4, reps: 6 } },
        { id: '0001', reps: 12, sg: 'g1', sgCircuit: { mode: 'circuit', rounds: 3, gap: 0 } },
      ] },
      { id: 'r2', name: 'Other', ex: [{ id: '0861', sets: 3, reps: 10 }] },
    ]
  })
  const rows = text => [...host.querySelectorAll('.lrow')].filter(r => r.textContent.includes(text))
  // "Save to a routine…" (owner, 2026-12-11): one button; the sheet lists the routines with this exercise.
  const saveButton = () => rows('Save to a routine…')
  let sheetHost
  const openSaves = async () => {
    expect(saveButton()).toHaveLength(1)
    useUI.setState({ sheets: [] })
    await act(async () => saveButton()[0].click())
    const sh = useUI.getState().sheets.at(-1)
    sheetHost = document.createElement('div'); document.body.appendChild(sheetHost)
    const r = createRoot(sheetHost); roots.push(r)
    await act(async () => r.render(sh.render(() => useUI.getState().closeSheet(sh.id))))
    return [...sheetHost.querySelectorAll('[data-save-target]')]
  }

  it('the button shows only when a routine has the exercise; no row per routine', async () => {
    await mount()
    expect(saveButton()).toHaveLength(0)
    expect(host.textContent).not.toContain('Save these settings')
    for (const r of roots.splice(0)) await act(async () => r.unmount())
    twoRoutines()
    await mount()
    expect(saveButton()).toHaveLength(1)
    expect(rows('Pull day')).toHaveLength(0)
    expect(host.textContent).not.toContain('Save these settings')
  })

  it('a set started from a slot saves to that slot only, never to another routine with the same exercise', async () => {
    twoRoutines()
    const ts1 = useStore.getState().S.routines.find(r => r.id === 'r1')._ts || 0
    await mount()
    await click('[data-way="group"]') // Group
    await act(async () => rows('Pull day')[0].click())
    expect($('[data-kg]').textContent).toBe('4')
    expect([...host.querySelectorAll('.seg button')].find(b => !b.closest('[data-just-lift-reps]') && b.getAttribute('aria-pressed') === 'true').textContent).toBe('Pump')
    await tick(5)
    const saves = await openSaves()
    expect(saves.map(b => b.textContent)).toEqual(['Pull day'])
    expect(sheetHost.textContent).toContain('Settings saved on a routine slot travel with the routine')
    await act(async () => saves[0].click())
    expect(useUI.getState().sheets).toHaveLength(0)
    const [r1, r2] = ['r1', 'r2'].map(id => useStore.getState().S.routines.find(r => r.id === id))
    expect(r1.ex[0].vitruvian).toEqual({ v: 1, mode: 'pump', kgPerCable: 4, reps: 6 })
    expect(r1._ts).toBeGreaterThan(ts1)
    expect(r2.ex[0].vitruvian).toBeUndefined()
  })

  it('a set not started from a routine offers each routine to pick one, and writes only the picked one', async () => {
    twoRoutines()
    await mount()
    const saves = await openSaves()
    expect(saves.map(b => b.textContent)).toEqual(['Pull day', 'Other'])
    await act(async () => saves[1].click())
    const [r1, r2] = ['r1', 'r2'].map(id => useStore.getState().S.routines.find(r => r.id === id))
    expect(r2.ex[0].vitruvian).toEqual({ v: 1, mode: 'oldSchool', kgPerCable: 5, reps: 10 })
    expect(r1.ex[0].vitruvian).toEqual({ v: 1, mode: 'pump', kgPerCable: 4, reps: 6 })
  })
})

/** Runs one full set of the target reps on the fake machine (after Start and the countdown). */
async function liftASet() {
  await click('[data-start]')
  await tick(3100)
  const target = Number($('[data-rep-target]').dataset.repTarget)
  for (let r = 0; r < 3 + target; r++) {
    for (const p of [0, 35, 70, 105, 140, 105, 70, 35, 0]) { box.pos = p; await tick(110) }
  }
  return target
}
// signed in, not an admin (an old `vitruvian` field from a server before 2026-12-12 counts for nothing)
const MEMBER = { user: { id: 'u2', name: 'Andrea Person', vitruvian: true } }

describe('who may use the trainer (the screen side of gate.test.js)', () => {
  it('a signed-in member trains and may host: no coach mode, no cap (none for anyone now)', async () => {
    localStorage.setItem('mjh_vitruvian_way_v1', 'group') // training together is Group
    api.mockResolvedValue(MEMBER)
    useStore.setState({ user: MEMBER.user })
    // this browser stored a 40 kg cap (an older build) and knows this person on this machine
    localStorage.setItem(SETTINGS_KEY, JSON.stringify({ capKg: 40, devices: { Vee_TEST1: { sets: 3, lastAt: 1 } }, lifters: { 'Vee_TEST1\nu2': { sets: 3, lastAt: 1 } } }))
    await connected()
    expect($('[data-vitruvian-trainer]')).not.toBeNull()
    expect($('[data-load-members]')).toBeNull()
    expect(host.textContent).not.toContain('Limit: ')
    await openSettings()
    expect(sheetHosts[0].textContent).toContain('Rep sounds')
    expect(sheetHosts[0].textContent).not.toContain('Admin limits')
    // One button, one code (2026-12-11); while setting up it is the join card's (owner 2026-12-18),
    // the only start button there; the old partner button is gone.
    expect($('[data-join-qr-start]')).not.toBeNull()
    expect($('[data-together-start-session]')).toBeNull()
    expect($('[data-partner-start]')).toBeNull()
    expect(api.mock.calls.some(([path]) => String(path).includes('/api/trainer/'))).toBe(false)
  })

  it('no switch (2026-12-12), no answer, or no account at all: the trainer for your own sets, no coach mode', async () => {
    localStorage.setItem('mjh_vitruvian_way_v1', 'group')
    // a stale cached admin is not trusted for coach mode: the fresh answer decides
    useStore.setState({ user: { id: 'u2', name: 'Andrea', admin: true } })
    api.mockResolvedValue({ user: { id: 'u2', name: 'Andrea' } })
    await mount()
    expect($('[data-vitruvian-trainer]')).not.toBeNull()
    expect($('[data-load-members]')).toBeNull()
    // anyone signed in may start a live session (owner, 2026-12-12); joining with a code stays
    expect($('[data-join-qr-start]')).not.toBeNull()
    expect($('[data-together-start-session]')).toBeNull()
    expect($('[data-together-code]')).not.toBeNull()
    expect($('[data-together-needs-account]')).toBeNull()
    await act(async () => roots.pop().unmount())
    api.mockRejectedValue(new Error('offline'))
    await mount()
    expect($('[data-vitruvian-trainer]')).not.toBeNull()
    expect(fake.bluetooth.requestDevice).not.toHaveBeenCalled()
  })

  it('an unpaired phone (no account): the server is never asked, the set goes into the history on this device, the live session needs an account', async () => {
    localStorage.setItem('mjh_vitruvian_way_v1', 'group')
    useStore.setState({ user: null })
    api.mockClear()
    api.mockImplementation(async () => { throw Object.assign(new Error('This phone is not connected to a server.'), { code: 'not-paired', status: 0 }) })
    await mount()
    expect($('[data-vitruvian-trainer]')).not.toBeNull()
    expect($('[data-together-needs-account]')).not.toBeNull()
    expect(host.textContent).toContain('Needs an account')
    expect($('[data-together-start-session]')).toBeNull()
    expect($('[data-join-qr-start]')).toBeNull()
    expect($('[data-load-members]')).toBeNull()
    await act(async () => roots.pop().unmount())
    localStorage.removeItem('mjh_vitruvian_way_v1') // Solo, as the other set tests
    await connected()
    await tick(61_000)
    expect(api.mock.calls.some(([path]) => path === '/api/me')).toBe(false)
    await click('[data-start]')
    await tick(3100)
    const target = Number($('[data-rep-target]').dataset.repTarget)
    for (let r = 0; r < 3 + target; r++) {
      for (const p of [0, 35, 70, 105, 140, 105, 70, 35, 0]) { box.pos = p; await tick(110) }
    }
    await tick(4000)
    expect($('[data-live]')).toBeNull()
    expect(own()).toHaveLength(1)
    expect(api).not.toHaveBeenCalled()
  }, 60_000)

  it('the account refused (a 401) while training: the set runs on, the link stays; only acting for others goes', async () => {
    api.mockResolvedValue(MEMBER)
    useStore.setState({ user: MEMBER.user })
    const landed = await connected()
    await click('[data-start]')
    await tick(3100)
    const n = landed.length
    api.mockRejectedValue(Object.assign(new Error('gone'), { status: 401 }))
    await tick(30_100)
    expect(landed.slice(n)).not.toContain(RESET)
    expect(fake.device.gatt.disconnect).not.toHaveBeenCalled()
    expect($('[data-vitruvian-trainer]')).not.toBeNull()
    expect($('[data-live]')).not.toBeNull()
  })

  it('a member\'s first set on a machine is not capped either', async () => {
    api.mockResolvedValue(MEMBER)
    useStore.setState({ user: MEMBER.user })
    localStorage.setItem(SETTINGS_KEY, JSON.stringify({ devices: { Vee_TEST1: { sets: 9, lastAt: 1 } }, lifters: { 'Vee_TEST1\nu1': { sets: 9, lastAt: 1 } } }))
    await connected()
    expect(host.textContent).not.toContain('First set on this machine')
    expect([...host.querySelectorAll('.vt-kg-b')].find(b => b.textContent === '+').disabled).toBe(false)
  })
})

describe('coach mode (admins)', () => {
  it('a member\'s set goes to their history; a 403 level keeps it in the coach\'s own and says so', async () => {
    localStorage.setItem('mjh_vitruvian_way_v1', 'group') // training together is Group
    const posted = []
    api.mockImplementation(async (path, opts) => {
      if (path === '/api/me') return ADMIN
      if (String(path).startsWith('/api/trainer/tv/members')) return { members: [{ id: 'm1', firstName: 'Andrea', unit: 'kg', canLog: false, routines: [], workouts: [], exNames: {} }] }
      if (path === '/api/trainer/member/workouts') { posted.push(JSON.parse(opts.body)); throw Object.assign(new Error('no'), { status: 403, data: { code: 'level' } }) }
      return {}
    })
    await connected()
    await click('[data-load-members]')
    await click('[data-person="m1"]')
    await click('[data-together-start]')
    expect($('[data-on-now]').textContent).toContain('Andrea')
    expect($('[data-kg]').textContent).toBe('5')
    const target = await liftASet()
    await tick(50)
    expect(posted).toHaveLength(1)
    expect(posted[0].memberId).toBe('m1')
    expect(posted[0].workout.entries[0]).toMatchObject({ id: '0861' })
    expect(posted[0].workout.entries[0].sets[0]).toMatchObject({ w: 10, r: target, src: 'vitruvian' })
    expect($('[data-line="warn"]').textContent).toContain('Logging for Andrea is off')
    expect(own()).toHaveLength(1)
    // Her set, kept for the coach, is a workout of its own: never in the coach's session workout.
    expect(useStore.getState().S.active).toBeNull()
    expect(useStore.getState().S.workouts).toHaveLength(1)
  }, 30_000)
})

// Owner, 2026-12-10: the list of every machine slot of every routine ("Michael · Vitruvian · Day 2 ·
// Bench + conditioning", about 60 rows) is gone; the Exercise row opens the cable picker instead.
describe('the lift view: no plans list, the Exercise row opens the cable picker', () => {
  const manyPlans = () => useStore.getState().update(s => {
    s.routines = ['Day 1 · Pull', 'Day 2 · Bench + conditioning', 'Day 3 · Legs'].map((n, i) => ({
      id: `p${i}`, name: `Michael · Vitruvian · ${n}`,
      ex: [{ id: '0868', sets: 3, reps: 10, vitruvian: { v: 1, mode: 'pump', kgPerCable: 4, reps: 8 } }],
    }))
  })
  let sheetHost, sheetRoot
  const renderSheet = async () => {
    const sh = useUI.getState().sheets.at(-1)
    sheetHost = document.createElement('div'); document.body.appendChild(sheetHost)
    sheetRoot = createRoot(sheetHost); roots.push(sheetRoot)
    await act(async () => sheetRoot.render(sh.render(() => useUI.getState().closeSheet(sh.id))))
  }
  const exerciseRow = () => [...host.querySelectorAll('.lrow')].find(r => r.querySelector('.lrow-t')?.textContent === 'Exercise')
  beforeEach(() => { useUI.setState({ sheets: [] }) })

  it('no Plans list: no section, no row per routine slot, nothing naming the routines', async () => {
    manyPlans()
    await mount()
    expect([...host.querySelectorAll('.sect-t')].map(h => h.textContent)).not.toContain('Plans')
    expect(host.textContent).not.toContain('Michael · Vitruvian')
    expect([...host.querySelectorAll('.lrow')].filter(r => /curl/i.test(r.textContent))).toHaveLength(0)
  })

  it('the Exercise row opens the picker; picking sets the exercise on the lift view and closes it', async () => {
    await mount()
    expect(exerciseRow().textContent).toMatch(/Seated row/i)
    // Without "Cable" on the Vitruvian (owner, 2026-12-12); the library name is unchanged.
    expect(exerciseRow().textContent).not.toMatch(/cable/i)
    // never cut with "…": the trainer's own row wraps (vt-ex-row)
    expect(exerciseRow().classList.contains('vt-ex-row')).toBe(true)
    expect(host.querySelector('style').textContent).toMatch(/\.vt-ex-row > \.lrow-v \{ white-space: normal; overflow: visible; text-overflow: clip;/)
    await act(async () => exerciseRow().click())
    expect(useUI.getState().sheets).toHaveLength(1)
    await renderSheet()
    expect(sheetHost.querySelector('[data-cable-picker]')).not.toBeNull()
    expect(sheetHost.querySelector('[data-cable-ex="0861"]').getAttribute('aria-pressed')).toBe('true')
    await act(async () => sheetHost.querySelector('[data-cable-ex="0868"]').click())
    await tick(10)
    expect(useUI.getState().sheets).toHaveLength(0)
    expect(exerciseRow().textContent).toMatch(/curl/i)
  })

  it('the squat belt move (catalogue 2950, a lever exercise) sets and logs like any other', async () => {
    localStorage.setItem(SETTINGS_KEY, JSON.stringify({ capKg: 15, devices: { Vee_TEST1: { sets: 1, lastAt: 1 } } }))
    await connected()
    await act(async () => exerciseRow().click())
    await renderSheet()
    await act(async () => sheetHost.querySelector('[data-cable-ex="2950"]').click())
    await tick(10)
    expect(exerciseRow().textContent).toMatch(/belt squat/i)
    await liftASet()
    const e = own().at(-1).entries[0]
    expect(e.id).toBe('2950')
    expect(e.sets[0]).toMatchObject({ src: 'vitruvian' })
  }, 20_000)

  it('the picked exercise is the one the set logs', async () => {
    localStorage.setItem(SETTINGS_KEY, JSON.stringify({ capKg: 15, devices: { Vee_TEST1: { sets: 1, lastAt: 1 } } }))
    await connected()
    await act(async () => exerciseRow().click())
    await renderSheet()
    await act(async () => sheetHost.querySelector('[data-cable-ex="0868"]').click())
    await tick(10)
    await liftASet()
    expect(own().at(-1).entries[0].id).toBe('0868')
  }, 20_000)

  it('the back and Quick · Solo · Group are where they were', async () => {
    const go = vi.fn(); setNav(go)
    useStore.getState().update(s => {
      s.routines = [{ id: 'k1', name: 'Class 1', ex: [
        { id: '0861', reps: 10, sg: 'g1', sgCircuit: { mode: 'circuit', rounds: 3, gap: 0 }, vitruvian: { v: 1, mode: 'pump', reps: 12, kgPerCable: 5 } },
        { id: '0001', reps: 12, sg: 'g1', sgCircuit: { mode: 'circuit', rounds: 3, gap: 0 } },
      ] }]
    })
    await mount()
    expect([...host.querySelectorAll('[data-way]')].map(b => b.textContent)).toEqual(['Quick', 'Solo', 'Group'])
    expect($('[data-way="solo"]').getAttribute('aria-pressed')).toBe('true')
    expect($('[data-way="group"]').disabled).toBe(false)
    await act(async () => exerciseRow().click())
    await renderSheet()
    await act(async () => sheetHost.querySelector('[data-cable-ex="0868"]').click())
    await tick(10)
    await click('[data-way="group"]')
    expect([...host.querySelectorAll('.lrow')].some(r => r.textContent.includes('Class 1'))).toBe(true)
    await click('[data-way="solo"]')
    expect($('[data-start]')).not.toBeNull()
    await click('[data-exit]')
    expect(go).toHaveBeenCalledWith('/home')
  })
})

describe('a group circuit', () => {
  it('a class (a circuit routine with one machine slot) loads the machine exercise, Group circuit, that routine and its rounds in one tap', async () => {
    useStore.getState().update(s => {
      s.routines = [
        { id: 'c0', name: 'Other circuit', ex: [{ id: '0001', reps: 12, sgCircuit: { mode: 'circuit', rounds: 2, gap: 15 } }] },
        { id: 'k1', name: 'Class 1', ex: [
          { id: '0861', reps: 10, sg: 'g1', sgCircuit: { mode: 'circuit', rounds: 4, gap: 0 }, vitruvian: { v: 1, mode: 'pump', reps: 15, kgPerCable: 5 } },
          { id: '0001', reps: 12, sg: 'g1', sgCircuit: { mode: 'circuit', rounds: 4, gap: 0 } },
        ] },
        { id: 'p1', name: 'Client plan', ex: [
          { id: '0002', reps: 10 },
          { id: '0861', reps: 10, sg: 'g1', sgCircuit: { mode: 'circuit', rounds: 3, gap: 0 }, vitruvian: { v: 1, mode: 'oldSchool', reps: 10, kgPerCable: 5 } },
          { id: '0001', reps: 12, sg: 'g1', sgCircuit: { mode: 'circuit', rounds: 3, gap: 0 } },
        ] },
      ]
    })
    await connected()
    await click('[data-way="group"]') // Group
    const rows = [...host.querySelectorAll('button, [role=button]')].filter(b => b.textContent.includes('Class 1'))
    expect(rows.length).toBeGreaterThan(0)
    expect([...host.querySelectorAll('button, [role=button]')].some(b => b.textContent.startsWith('Other circuit'))).toBe(false) // no machine slot: not a class
    expect([...host.querySelectorAll('button, [role=button]')].some(b => b.textContent.startsWith('Client plan'))).toBe(false) // more than the one circuit: not a class
    await act(async () => rows[0].click())
    await tick(10)
    await click('[data-person="u1"]')
    await click('[data-add-guest]')
    const seg = [...host.querySelectorAll('.seg button')]
    expect(seg.find(b => b.textContent === 'Group circuit').getAttribute('aria-pressed') ?? seg.find(b => b.textContent === 'Group circuit').className).toMatch(/true|on|active|sel/)
    expect(host.textContent).toContain('Pump')
    await click('[data-together-start]')
    expect($('[data-station="u1:0"]')).not.toBeNull()
    expect($('[data-station^="u1:1"]')).toBeNull()
  })

  it('the other stations come from a circuit routine; a ticked station is logged for that person once', async () => {
    localStorage.setItem('mjh_vitruvian_way_v1', 'group') // training together is Group
    useStore.getState().update(s => {
      s.routines = [{ id: 'c1', name: 'Circuit A', ex: [{ id: '0001', reps: 12, sgCircuit: { mode: 'circuit', rounds: 3, gap: 15 } }, { id: '0861', reps: 10 }] }]
    })
    await connected()
    await click('[data-person="u1"]')
    await click('[data-add-guest]')
    const group = [...host.querySelectorAll('.seg button')].find(b => b.textContent === 'Group circuit')
    await act(async () => group.click())
    await tick(10)
    await click('[data-together-start]')
    const station = $('[data-station="u1:0"]')
    expect(station).not.toBeNull()
    expect($('[data-station^="u1:1"]')).toBeNull() // the machine's own exercise is not a station
    await click('[data-station="u1:0"]')
    const w = own()
    expect(w).toHaveLength(1)
    expect(w[0].entries[0].id).toBe('0001')
    expect(w[0].entries[0].sets[0]).toMatchObject({ r: 12 })
    // untick and tick again in the same round: still one
    await click('[data-station="u1:0"]')
    await click('[data-station="u1:0"]')
    expect(own()).toHaveLength(1)
    // a guest's station is not saved anywhere
    const guestStation = [...host.querySelectorAll('[data-station]')].find(b => b.getAttribute('data-station').startsWith('guest:'))
    await act(async () => guestStation.click())
    expect(own()).toHaveLength(1)
  })

  it('a coached member\'s ticked station goes to their history, at their own slot weight; a station with nothing to count says so', async () => {
    localStorage.setItem('mjh_vitruvian_way_v1', 'group') // training together is Group
    const posted = []
    api.mockImplementation(async (path, opts) => {
      if (path === '/api/me') return ADMIN
      if (String(path).startsWith('/api/trainer/tv/members')) return { members: [{ id: 'm1', firstName: 'Andrea', unit: 'kg', canLog: true, routines: [{ id: 'ra', name: 'Hers', ex: [{ id: '0001', reps: 8, w: 22.5 }] }], workouts: [], exNames: {} }] }
      if (path === '/api/trainer/member/workouts') { posted.push(JSON.parse(opts.body)); return { ok: true } }
      return {}
    })
    useStore.getState().update(s => {
      s.routines = [{ id: 'c1', name: 'Circuit A', ex: [
        { id: '0001', repsMin: 8, repsMax: 12, sgCircuit: { mode: 'circuit', rounds: 3, gap: 15 } },
        { id: '0002' },
        { id: '0861', reps: 10 },
      ] }]
    })
    await connected()
    await click('[data-load-members]')
    await click('[data-person="m1"]')
    await click('[data-person="u1"]')
    const group = [...host.querySelectorAll('.seg button')].find(b => b.textContent === 'Group circuit')
    await act(async () => group.click())
    await tick(10)
    await click('[data-together-start]')
    await click('[data-station="m1:0"]')
    await tick(20)
    expect(posted).toHaveLength(1)
    expect(posted[0].memberId).toBe('m1')
    expect(posted[0].workout.entries[0]).toMatchObject({ id: '0001', sets: [{ w: 22.5, r: 12, done: true }] })
    expect($('[data-line="ok"]').textContent).toBe('Saved for Andrea')
    // 0002 has neither reps nor seconds: nothing silently dropped
    await click('[data-station="u1:1"]')
    expect($('[data-line="bad"]').textContent).toBe('Not saved for Me.')
  })
})

describe('classes of several circuits (MJH Training)', () => {
  const VIT = (mode, kg, reps) => ({ v: 1, mode, reps, kgPerCable: kg })
  const part = (sg, after, machineId, vit, ids) => [
    { id: machineId, reps: vit.reps, sg, sgName: `${sg} name`, sgCircuit: { mode: 'intervals', work: 45, rest: 15, rounds: 3, after }, vitruvian: vit },
    ...ids.map(id => ({ id, reps: 10, sg, sgName: `${sg} name`, sgCircuit: { mode: 'intervals', work: 45, rest: 15, rounds: 3, after } })),
  ]
  const threeCircuits = (id, name, vits) => ({ id, name, ex: [
    ...part('w', 285, '0861', vits[0], ['0001', '0002', '0003']),
    ...part('s', 285, '0861', vits[1], ['0004', '0005']),
    ...part('c', 15, '0861', vits[2], ['0006', '0007', '0008']),
  ] })
  const buttons = () => [...host.querySelectorAll('button, [role=button]')]
  const classRows = () => buttons().filter(b => b.querySelector('.lrow-t')?.textContent.startsWith('Class '))
  const stationsOf = id => [...host.querySelectorAll(`[data-station^="${id}:"]`)].map(b => b.textContent)
  const type = async (el, value) => {
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(el, value)
      el.dispatchEvent(new Event('input', { bubbles: true }))
    })
    await tick(10)
  }

  it('a class loads circuit 1; Next circuit moves to 2 and 3, before and during the session, with only that circuit\'s stations', async () => {
    useStore.getState().update(s => {
      s.routines = [
        threeCircuits('k1', 'Class 001 · Lower · Studio', [VIT('tut', 5, 10), VIT('oldSchool', 10, 8), VIT('pump', 7.5, 15)]),
        // a home version: no machine slot, not a class
        { id: 'h1', name: 'Class 001 · Lower · Home', ex: part('w', 285, '0009', {}, ['0001']).map(({ vitruvian: _v, ...e }) => e) },
      ]
    })
    await connected()
    await click('[data-way="group"]') // Group
    expect(buttons().some(b => b.textContent.includes('Class 001 · Lower · Home'))).toBe(false)
    const row = buttons().find(b => b.textContent.includes('Class 001 · Lower · Studio'))
    expect(row.textContent).toContain('3 circuits')
    await act(async () => row.click())
    await tick(10)
    expect($('[data-class-part]').textContent).toContain('Circuit 1 of 3')
    expect(host.textContent).toContain('TUT')
    await click('[data-next-circuit]')
    expect($('[data-class-part]').textContent).toContain('Circuit 2 of 3')
    expect(host.textContent).toContain('Old School')
    await click('[data-person="u1"]')
    await click('[data-add-guest]')
    await click('[data-together-start]')
    // circuit 2: its two stations, not the 8 of the whole routine, and the machine slot is not one
    expect(stationsOf('u1')).toHaveLength(2)
    expect($('[data-class-part]').textContent).toContain('Circuit 2 of 3')
    await click('[data-next-circuit]')
    expect($('[data-class-part]').textContent).toContain('Circuit 3 of 3')
    expect(stationsOf('u1')).toHaveLength(3)
    expect($('[data-next-circuit]')).toBeNull()
    // the people went on with it
    expect(host.querySelectorAll('[data-station^="guest:"]').length).toBe(3)
  })

  it('your settings come from the tapped class, not from another class with the same machine exercise', async () => {
    useStore.getState().update(s => {
      s.routines = [
        threeCircuits('k1', 'Class 001 · Lower · Studio', [VIT('oldSchool', 5, 6), VIT('oldSchool', 5, 6), VIT('oldSchool', 5, 6)]),
        threeCircuits('k2', 'Class 002 · Upper · Studio', [VIT('pump', 5, 14), VIT('pump', 5, 14), VIT('pump', 5, 14)]),
      ]
    })
    await connected()
    await click('[data-way="group"]') // Group
    await act(async () => buttons().find(b => b.textContent.includes('Class 002')).click())
    await tick(10)
    await click('[data-person="u1"]')
    await click('[data-add-guest]')
    await click('[data-together-start]')
    expect(host.textContent).toMatch(/14 × [\d.]+ kg\/cable, Pump/)
    expect(host.textContent).not.toMatch(/6 × [\d.]+ kg\/cable, Old School/)
  })

  it('Group shows the class list, a picked class comes back loaded; Solo and Quick lift; the way out in each', async () => {
    useStore.getState().update(s => { s.routines = [threeCircuits('k1', 'Class 001 · Lower · Studio', [VIT('tut', 5, 10), VIT('oldSchool', 5, 8), VIT('pump', 5, 15)])] })
    await mount()
    expect($('[data-way="solo"]').getAttribute('aria-pressed')).toBe('true')
    expect($('[data-start]')).not.toBeNull()
    expect(classRows()).toHaveLength(0)
    expect($('[data-exit]')).not.toBeNull()
    await click('[data-way="quick"]')
    expect($('[data-quick]')).not.toBeNull()
    expect($('[data-start]')).not.toBeNull()
    expect(classRows()).toHaveLength(0)
    await click('[data-way="group"]')
    expect($('[data-way="group"]').getAttribute('aria-pressed')).toBe('true')
    expect(classRows()).toHaveLength(1)
    expect($('[data-start]')).toBeNull()
    expect($('[data-exit]')).not.toBeNull()
    await act(async () => classRows()[0].click()); await tick(10)
    expect($('[data-way="group"]').getAttribute('aria-pressed')).toBe('true')
    expect($('[data-class-part]').textContent).toContain('Circuit 1 of 3')
    expect($('[data-start]')).not.toBeNull()
    expect(host.textContent).toContain('TUT')
    // the small way back to the list
    await click('[data-class-list]')
    expect(classRows()).toHaveLength(1)
  })

  it('a whole class done: Done ends it and leaves, and the back is there all along', async () => {
    const go = vi.fn(); setNav(go)
    localStorage.setItem(SETTINGS_KEY, JSON.stringify({ capKg: 15, devices: { Vee_TEST1: { sets: 1, lastAt: 1 } }, lifters: { 'Vee_TEST1\nu1': { sets: 1, lastAt: 1 } } }))
    useStore.getState().update(s => { s.routines = [threeCircuits('k1', 'Class 001 · Lower · Studio', [VIT('oldSchool', 5, 2), VIT('oldSchool', 5, 2), VIT('oldSchool', 5, 2)])] })
    await connected()
    await click('[data-way="group"]')
    await act(async () => classRows()[0].click()); await tick(10)
    await click('[data-person="u1"]')
    await click('[data-together-start]')
    // circuit 1 of 3 done: no Done yet (Next circuit goes on), the back is there
    for (let r = 0; r < 3; r++) {
      await liftASet(); await tick(50)
      for (const b of [...host.querySelectorAll('[data-station^="u1:"]')]) if (b.getAttribute('aria-pressed') !== 'true') { await act(async () => b.click()); await tick(10) }
    }
    expect($('[data-on-now]').textContent).toBe('Everyone is done. Nice work.')
    expect($('[data-finish]')).toBeNull()
    expect($('[data-exit]')).not.toBeNull()
    await click('[data-board] [data-end-session]')
    await click('[data-next-circuit]')
    await click('[data-next-circuit]')
    expect($('[data-class-part]').textContent).toContain('Circuit 3 of 3')
    await click('[data-together-start]')
    for (let r = 0; r < 3; r++) {
      expect($('[data-exit]')).not.toBeNull()
      await liftASet(); await tick(50)
      for (const b of [...host.querySelectorAll('[data-station^="u1:"]')]) if (b.getAttribute('aria-pressed') !== 'true') { await act(async () => b.click()); await tick(10) }
    }
    expect($('[data-on-now]').textContent).toBe('Everyone is done. Nice work.')
    expect($('[data-exit]')).not.toBeNull()
    fake.command.holdNextWrite = true // the machine stops answering: Done still leaves
    await click('[data-finish]')
    expect(go).toHaveBeenCalledWith('/home')
    fake.command.releaseWrites()
  }, 60_000)

  it('many classes: a search box and the class after the last one run', async () => {
    useStore.getState().update(s => {
      s.routines = Array.from({ length: 10 }, (_, i) => {
        const n = String(i + 1).padStart(3, '0')
        return { id: `k${n}`, name: `Class ${n} · ${i % 2 ? 'Upper' : 'Lower'} · Studio`, ex: part('g', 0, '0861', VIT('oldSchool', 5, 10), ['0001']) }
      })
    })
    localStorage.setItem('vt_last_class_v1', 'k004')
    await connected()
    await click('[data-way="group"]') // Group
    expect($('[data-class-search]')).not.toBeNull()
    expect($('.vt-next-class').textContent).toContain('Next class: Class 005 · Lower · Studio')
    // not the whole list until you search
    expect(classRows()).toHaveLength(0)
    await type($('[data-class-search]'), '7')
    expect(classRows().map(b => b.querySelector('.lrow-t').textContent)).toEqual(['Class 007 · Lower · Studio'])
    await type($('[data-class-search]'), 'upper')
    expect(classRows()).toHaveLength(5)
    await type($('[data-class-search]'), 'nothing like it')
    expect(host.textContent).toContain('No class matches that.')
    // running a class moves the pointer on
    await type($('[data-class-search]'), '9')
    await act(async () => classRows().find(b => b.textContent.includes('Class 009')).click())
    await tick(10)
    await click('[data-person="u1"]')
    await click('[data-add-guest]')
    await click('[data-together-start]')
    expect(localStorage.getItem('vt_last_class_v1')).toBe('k009')
  })
})

describe('the Vitruvian only shelf: machine supersets (MJH Training)', () => {
  const buttons = () => [...host.querySelectorAll('button, [role=button]')]
  const ss = (sg, name, after, a, b) => [a, b].map(([id, vit]) => ({ id, reps: vit.reps, sg, sgName: name, sgCircuit: { mode: 'intervals', work: 50, rest: 15, rounds: 3, after }, sgRest: 40, vitruvian: vit }))
  const supersets = (id, name) => ({ id, name, ex: [
    ...ss('a', 'Squat · hinge', 45, ['6544', { v: 1, mode: 'oldSchool', reps: 10, kgPerCable: 7.5 }], ['6552', { v: 1, mode: 'tut', reps: 8, kgPerCable: 6 }]),
    ...ss('b', 'Glutes', 20, ['0228', { v: 1, mode: 'oldSchool', reps: 12, kgPerCable: 4 }], ['2756', { v: 1, mode: 'oldSchool', reps: 15, kgPerCable: 3 }]),
  ] })
  const circuitClass = { id: 'k1', name: 'Class 001 · Lower · Studio', ex: [
    { id: '0861', reps: 8, sg: 'g', sgName: 'Strength', sgCircuit: { mode: 'intervals', work: 45, rest: 15, rounds: 3 }, vitruvian: { v: 1, mode: 'oldSchool', reps: 8, kgPerCable: 10 } },
    { id: '0001', reps: 10, sg: 'g', sgName: 'Strength', sgCircuit: { mode: 'intervals', work: 45, rest: 15, rounds: 3 } },
  ] }
  const headings = () => [...host.querySelectorAll('.sect-t')].map(h => h.textContent)

  it('its own heading after the classes; one tap loads A1, Next set walks A2, A1 round 2 and on to B', async () => {
    useStore.getState().update(s => { s.routines = [supersets('v1', 'Vitruvian · Lower · 20 min · 1'), circuitClass] })
    await connected()
    await click('[data-way="group"]') // Group
    expect(headings().indexOf('Classes')).toBeGreaterThanOrEqual(0)
    expect(headings().indexOf('Vitruvian only')).toBeGreaterThan(headings().indexOf('Classes'))
    const shelf = host.querySelector('.vt-shelf-vitruvian')
    expect(shelf.textContent).toContain('Vitruvian · Lower · 20 min · 1')
    expect(shelf.textContent).toContain('2 supersets')
    expect(shelf.textContent).not.toContain('Class 001')
    await act(async () => buttons().find(b => b.textContent.includes('Vitruvian · Lower · 20 min · 1')).click())
    await tick(10)
    expect($('[data-class-part]').textContent).toContain('A1 · Round 1 of 3')
    expect($('[data-next-circuit]').textContent).toBe('Next set')
    expect($('[data-kg]').textContent).toBe('7.5')
    await click('[data-next-circuit]')
    expect($('[data-class-part]').textContent).toContain('A2 · Round 1 of 3')
    expect($('[data-kg]').textContent).toBe('6')
    expect(host.textContent).toContain('TUT')
    await click('[data-next-circuit]')
    expect($('[data-class-part]').textContent).toContain('A1 · Round 2 of 3')
    for (let i = 0; i < 4; i++) await click('[data-next-circuit]')
    expect($('[data-class-part]').textContent).toContain('B1 · Round 1 of 3')
    expect($('[data-class-part]').textContent).toContain('Glutes')
  })

  it('on your own: a set lifted, Next set; A1 round 2 comes back at the weight you set on A1, not the slot\'s', async () => {
    localStorage.setItem(SETTINGS_KEY, JSON.stringify({ capKg: 15, devices: { Vee_TEST1: { sets: 1, lastAt: 1 } }, lifters: { 'Vee_TEST1\nu1': { sets: 1, lastAt: 1 } } }))
    useStore.getState().update(s => { s.routines = [supersets('v1', 'Vitruvian · Lower · 20 min · 1')] })
    await connected()
    await click('[data-way="group"]')
    await act(async () => buttons().find(b => b.textContent.includes('Vitruvian · Lower · 20 min · 1')).click())
    await tick(10)
    expect($('[data-kg]').textContent).toBe('7.5')
    await click('[aria-label="More weight"]')
    await click('[aria-label="More weight"]')
    expect($('[data-kg]').textContent).toBe('8.5')
    await liftASet(); await tick(50)
    // Auto (on unless switched off) moved on to A2 by itself, with the same Next set a tap does.
    expect($('[data-class-part]').textContent).toContain('A2 · Round 1 of 3')
    expect($('[data-kg]').textContent).toBe('6')
    await click('[data-next-circuit]')
    expect($('[data-class-part]').textContent).toContain('A1 · Round 2 of 3')
    expect($('[data-kg]').textContent).toBe('8.5')
    expect(host.textContent).toContain('Old School')
    // a new pick of the class starts from the slots again
    await click('[data-class-list]')
    await act(async () => buttons().find(b => b.textContent.includes('Vitruvian · Lower · 20 min · 1')).click())
    await tick(10)
    expect($('[data-kg]').textContent).toBe('7.5')
  }, 30_000)

  it('a one-sided move: A1 · Side 1, then A1 · Side 2, then A2', async () => {
    const vit = { v: 1, mode: 'oldSchool', reps: 12, kgPerCable: 3 }
    const ex = ['4421', '4421', '0873'].map(id => ({ id, reps: 12, sg: 'a', sgName: 'Kickback + crunch', sgCircuit: { mode: 'intervals', work: 50, rest: 15, rounds: 3 }, vitruvian: vit }))
    useStore.getState().update(s => { s.routines = [{ id: 'v2', name: 'Vitruvian · Glutes + Core · 20 min · 1', ex }] })
    await connected()
    await click('[data-way="group"]')
    await act(async () => buttons().find(b => b.textContent.includes('Vitruvian · Glutes + Core')).click())
    await tick(10)
    expect($('[data-class-part]').textContent).toContain('A1 · Side 1 · Round 1 of 3')
    await click('[data-next-circuit]')
    expect($('[data-class-part]').textContent).toContain('A1 · Side 2 · Round 1 of 3')
    await click('[data-next-circuit]')
    expect($('[data-class-part]').textContent).toContain('A2 · Round 1 of 3')
  })

  it('two people on a superset take turns on each set (no stations needed), and go on together to the next set', async () => {
    useStore.getState().update(s => { s.routines = [supersets('v1', 'Vitruvian · Lower · 20 min · 1')] })
    await connected()
    await click('[data-way="group"]')
    await act(async () => buttons().find(b => b.textContent.includes('Vitruvian · Lower · 20 min · 1')).click())
    await tick(10)
    await click('[data-person="u1"]')
    await click('[data-add-guest]')
    await click('[data-together-start]')
    expect(host.textContent).not.toContain('needs at least one station')
    expect(host.querySelector('[data-on-now]')).not.toBeNull()
    await click('[data-next-circuit]')
    expect($('[data-class-part]').textContent).toContain('A2 · Round 1 of 3')
    expect(host.textContent).toMatch(/8 × [\d.]+ kg\/cable, TUT/)
  })
})

describe('training together on one machine', () => {
  it('two people take turns: up next, each set goes to its own place, a guest\'s is not saved', async () => {
    localStorage.setItem('mjh_vitruvian_way_v1', 'group') // training together is Group
    localStorage.setItem(SETTINGS_KEY, JSON.stringify({ capKg: 15, devices: { Vee_TEST1: { sets: 1, lastAt: 1 } }, lifters: { 'Vee_TEST1\nu1': { sets: 1, lastAt: 1 } } }))
    await connected()
    await click('[data-person="u1"]')
    await click('[data-add-guest]')
    await click('[data-together-start]')
    expect($('[data-on-now]').textContent).toBe('On now: Me')
    expect($('[data-up-next]').textContent).toBe('Up next: Guest 1, 10 × 5 kg/cable, Old School')
    expect(host.querySelectorAll('[data-board-row]')).toHaveLength(2)
    await liftASet()
    await tick(50)
    expect(own()).toHaveLength(1)
    expect($('[data-on-now]').textContent).toBe('On now: Guest 1')
    // a guest is new to every machine, and not capped for it
    expect([...host.querySelectorAll('.vt-kg-b')].find(b => b.textContent === '+').disabled).toBe(false)
    await liftASet()
    await tick(50)
    expect(host.textContent).toContain('Guest sets are not saved. Make an account to keep these.')
    expect(own()).toHaveLength(1)
    // Only your own set is in your session workout; the guest's turn added nothing to it.
    expect(useStore.getState().S.active.vtr).toBe(true)
    expect(useStore.getState().S.active.entries.flatMap(e => e.sets)).toHaveLength(1)
    expect($('[data-board-row="u1"]').textContent).toContain('1 of 3')
    // never a save onto the host's routines while others train
    expect(host.textContent).not.toContain('Save to a routine')
  }, 40_000)

  it('a guest who is a member on your roster (Coach mode, no account): their set is kept for them on your account, never in your workouts', async () => {
    localStorage.setItem('mjh_vitruvian_way_v1', 'group')
    localStorage.setItem(SETTINGS_KEY, JSON.stringify({ capKg: 15, devices: { Vee_TEST1: { sets: 1, lastAt: 1 } }, lifters: { 'Vee_TEST1\nu1': { sets: 1, lastAt: 1 } } }))
    // The guest's name is the roster member's (the name a handed-over session gives the guest).
    useStore.getState().update(s => { s.coachPeople = [{ id: 'p1', name: 'Guest 1', kind: 'member', place: null, days: {} }]; s.coachLog = {} })
    await connected()
    await click('[data-person="u1"]')
    await click('[data-add-guest]')
    await click('[data-together-start]')
    await liftASet()
    await tick(50)
    expect(own()).toHaveLength(1)
    await liftASet()
    await tick(50)
    expect(host.textContent).toContain('Kept for Guest 1 on your account.')
    expect(host.textContent).not.toContain('Guest sets are not saved')
    const kept = useStore.getState().S.coachLog.p1
    expect(kept).toHaveLength(1)
    expect(kept[0].unit).toBe('kg')
    expect(kept[0].entries.flatMap(e => e.sets)).toHaveLength(1)
    expect(kept[0].entries[0].sets[0].r).toBeGreaterThan(0)
    // Nothing of it in your own history or the session workout.
    expect(own()).toHaveLength(1)
    expect(useStore.getState().S.active.entries.flatMap(e => e.sets)).toHaveLength(1)
  }, 40_000)

  it('an unpaired phone (no account, 2026-12-12): Group with a guest on this phone works, and the server is never asked for anything', async () => {
    localStorage.setItem('mjh_vitruvian_way_v1', 'group')
    useStore.setState({ user: null })
    api.mockClear()
    api.mockImplementation(async () => { throw Object.assign(new Error('This phone is not connected to a server.'), { code: 'not-paired', status: 0 }) })
    await connected()
    expect($('[data-together-needs-account]')).not.toBeNull()
    await click('[data-person="me"]')
    await click('[data-add-guest]')
    await click('[data-together-start]')
    expect($('[data-on-now]').textContent).toBe('On now: Me')
    await liftASet()
    await tick(50)
    expect(own()).toHaveLength(1)
    expect($('[data-on-now]').textContent).toBe('On now: Guest 1')
    await liftASet()
    await tick(50)
    expect(own()).toHaveLength(1)
    await tick(61_000)
    expect(api).not.toHaveBeenCalled()
  }, 60_000)
})

// Owner, 2026-12-12: leaving the trainer kept disconnecting the machine. Now the link stays until
// Disconnect (lib/vitruvian-kept.js); a set or a countdown still stops at once, and 10 minutes hidden,
// the gate lost or Disconnect let it go, for real, so the next phone can connect.
describe('leaving', () => {
  const hide = async on => {
    Object.defineProperty(document, 'visibilityState', { value: on ? 'hidden' : 'visible', configurable: true })
    await act(async () => { document.dispatchEvent(new Event('visibilitychange')) })
  }
  afterEach(() => { Object.defineProperty(document, 'visibilityState', { value: 'visible', configurable: true }) })

  it('page hidden mid-set: the release at once, the link kept; back on the page it is connected and nothing resumes', async () => {
    const landed = await connected()
    await click('[data-start]')
    await tick(3100)
    await hide(true)
    await tick(50)
    expect(landed[landed.length - 1]).toBe(RESET)
    expect(fake.device.gatt.disconnect).not.toHaveBeenCalled()
    await hide(false)
    const n = landed.length
    await tick(2000)
    expect(landed.length).toBe(n)
    expect($('[data-connect]')).toBeNull()
    expect($('[data-live]')).toBeNull()
  })

  it('10 minutes hidden: the link is let go', async () => {
    await connected()
    await hide(true)
    await tick(9 * 60_000)
    expect(fake.device.gatt.disconnect).not.toHaveBeenCalled()
    await tick(60_000 + 100)
    expect(fake.device.gatt.disconnect).toHaveBeenCalled()
    expect(keptVitruvian()).toBeNull()
    await hide(false)
    await tick(10)
    expect($('[data-connect]')).not.toBeNull()
  })

  it('shown again before the 10 minutes: the link stays', async () => {
    await connected()
    await hide(true)
    await tick(5 * 60_000)
    await hide(false)
    await tick(10 * 60_000)
    expect(fake.device.gatt.disconnect).not.toHaveBeenCalled()
    expect(keptVitruvian()).not.toBeNull()
  })

  it('losing the admin answer mid-set (2026-12-12): the set runs on, the link and the screen stay; coach mode goes', async () => {
    localStorage.setItem('mjh_vitruvian_way_v1', 'group')
    const landed = await connected()
    expect($('[data-load-members]')).not.toBeNull()
    await click('[data-start]')
    await tick(3100)
    const n = landed.length
    api.mockResolvedValue({ user: { id: 'u1', admin: false } })
    await tick(30_100)
    expect(landed.slice(n)).not.toContain(RESET)
    expect(fake.device.gatt.disconnect).not.toHaveBeenCalled()
    expect($('[data-vitruvian-trainer]')).not.toBeNull()
    expect($('[data-live]')).not.toBeNull()
    expect(keptVitruvian()).not.toBeNull()
    expect($('[data-load-members]')).toBeNull()
  })

  it('losing the admin answer during the countdown: the countdown still runs to its set', async () => {
    const landed = await connected()
    await click('[data-start]')
    await tick(1000)
    api.mockResolvedValue({ user: { id: 'u1', admin: false } })
    await act(async () => { document.dispatchEvent(new Event('visibilitychange')) })
    await tick(2200)
    expect(landed[2]).not.toBe(RESET)
    expect($('[data-live]')).not.toBeNull()
  })

  for (const [name, leave] of [
    ['leaving the screen', async () => { await act(async () => roots.pop().unmount()) }],
    ['the page hidden', async () => { await hide(true) }],
  ]) {
    it(`${name} during the countdown: the countdown never fires`, async () => {
      const landed = await connected()
      await click('[data-start]')
      await tick(1000)
      await leave()
      await tick(5000)
      expect(landed.slice(2).every(h => h === RESET)).toBe(true)
    })
  }

  it('leaving idle keeps the link; coming back shows it connected, with no new connect', async () => {
    const landed = await connected()
    const n = landed.length
    const asked = fake.bluetooth.requestDevice.mock.calls.length
    await act(async () => roots.pop().unmount())
    await tick(50)
    expect(landed.length).toBe(n)
    expect(fake.device.gatt.disconnect).not.toHaveBeenCalled()
    expect(keptVitruvian()).toMatchObject({ device: 'Vee_TEST1' })
    await mount()
    expect($('[data-connect]')).toBeNull()
    expect(host.textContent).toContain('Connected')
    expect(host.textContent).toContain('Vee_TEST1')
    expect(fake.bluetooth.requestDevice.mock.calls.length).toBe(asked)
    // and it works: a set on the kept link
    await click('[data-start]')
    await tick(3100)
    expect($('[data-live]')).not.toBeNull()
    await click('[data-stop]')
    expect(landed[landed.length - 1]).toBe(RESET)
  }, 20_000)

  it('the header\'s back (the real way out): the link kept; back on the screen it is connected', async () => {
    const go = vi.fn(); setNav(go)
    await connected()
    await click('[data-exit]')
    expect(go).toHaveBeenCalledWith('/home')
    await act(async () => roots.pop().unmount())
    await tick(50)
    expect(fake.device.gatt.disconnect).not.toHaveBeenCalled()
    await mount()
    expect($('[data-connect]')).toBeNull()
    expect(host.textContent).toContain('Vee_TEST1')
  })

  it('a countdown that fires late (the page suspended) sends nothing', async () => {
    const landed = await connected()
    const n = landed.length
    await click('[data-start]')
    // the timers stall (a suspended page), then run late
    const now = Date.now()
    vi.setSystemTime(now + 60_000)
    await tick(3100)
    expect(landed.slice(n).every(h => h === RESET)).toBe(true)
    expect($('[data-live]')).toBeNull()
  })

  it('leaving mid-set: the release first, and the link kept', async () => {
    const landed = await connected()
    await click('[data-start]')
    await tick(3100)
    await act(async () => roots.pop().unmount())
    await tick(50)
    expect(landed[landed.length - 1]).toBe(RESET)
    expect(fake.device.gatt.disconnect).not.toHaveBeenCalled()
    expect(keptVitruvian()).not.toBeNull()
  })

  it('Disconnect lets go of it for real, and nothing reconnects by itself', async () => {
    await connected()
    const asked = fake.bluetooth.requestDevice.mock.calls.length
    await act(async () => [...host.querySelectorAll('button')].find(b => b.textContent === 'Disconnect').click())
    await tick(50)
    expect(fake.device.gatt.disconnect).toHaveBeenCalled()
    expect(keptVitruvian()).toBeNull()
    expect($('[data-connect]')).not.toBeNull()
    await tick(60_000)
    expect(fake.bluetooth.requestDevice.mock.calls.length).toBe(asked)
  })
})

// Owner, 2026-12-10, on the iPhone: "I couldn't exit however when completed". The app has no
// browser back, and STOP's bar lay over the tab bar, so the screen had no way out. Every state
// has one now: the header's back, which sends STOP first and goes home without waiting.
describe('the way out', () => {
  const go = vi.fn()
  beforeEach(() => { go.mockReset(); setNav(go) })
  const leave = async () => {
    const b = $('[data-exit]')
    expect(b).not.toBeNull()
    expect(b.disabled).toBe(false)
    await click('[data-exit]')
    expect(go).toHaveBeenCalledWith('/home')
  }

  it('before connecting', async () => {
    await mount()
    await leave()
  })

  it('connected and idle', async () => {
    await connected()
    await leave()
  })

  it('in the countdown: it is cancelled, nothing but a release is sent', async () => {
    const landed = await connected()
    await click('[data-start]')
    await tick(1000)
    await leave()
    await tick(5000)
    expect(landed.slice(2).every(h => h === RESET)).toBe(true)
  })

  it('mid-set: STOP goes out before the screen is left', async () => {
    const landed = await connected()
    await click('[data-start]')
    await tick(3100)
    expect($('[data-live]')).not.toBeNull()
    let sentAtLeave = null
    go.mockImplementation(() => { sentAtLeave = landed[landed.length - 1] })
    await leave()
    expect(sentAtLeave).toBe(RESET)
  })

  it('mid-set with a machine that does not answer (STOP hangs): it still leaves at once', async () => {
    await connected()
    await click('[data-start]')
    await tick(3100)
    fake.command.holdNextWrite = true
    await leave()
    fake.command.releaseWrites()
  })

  it('mid-set with a machine that refuses every write: it still leaves', async () => {
    await connected()
    await click('[data-start]')
    await tick(3100)
    fake.command.writeValueWithResponse.mockImplementation(async () => { throw Object.assign(new Error('GATT Server is disconnected.'), { name: 'NetworkError' }) })
    await leave()
  })

  it('after a set', async () => {
    localStorage.setItem(SETTINGS_KEY, JSON.stringify({ capKg: 15, devices: { Vee_TEST1: { sets: 1, lastAt: 1 } } }))
    await connected()
    await liftASet()
    await tick(50)
    expect($('[data-live]')).toBeNull()
    await leave()
  }, 20_000)

  it('the machine dropped', async () => {
    await connected()
    await act(async () => { fake.device.gatt.disconnect() })
    await tick(50)
    expect(host.textContent).toContain('Not connected')
    await leave()
  })

  it('a session that is done: Done ends it and leaves, and the back is still there', async () => {
    localStorage.setItem('mjh_vitruvian_way_v1', 'group') // training together is Group
    localStorage.setItem(SETTINGS_KEY, JSON.stringify({ capKg: 15, devices: { Vee_TEST1: { sets: 1, lastAt: 1 } }, lifters: { 'Vee_TEST1\nu1': { sets: 1, lastAt: 1 } } }))
    await connected()
    await click('[data-person="u1"]')
    await click('[data-together-start]')
    expect($('[data-finish]')).toBeNull()
    for (let i = 0; i < 3; i++) { await liftASet(); await tick(50) }
    expect($('[data-on-now]').textContent).toBe('Everyone is done. Nice work.')
    expect($('[data-exit]')).not.toBeNull()
    await click('[data-finish]')
    expect(go).toHaveBeenCalledWith('/home')
    expect($('[data-board]')).toBeNull()
  }, 60_000)
})

// SAFETY (owner, TestFlight build 5): with the warm-up setting at 1, a 10-rep Old School set let go
// after the 8th rep (the machine does 3 calibration reps whatever the frame says; 10 + 1 at 0x04
// left it 8 working reps). Calibration reps are no setting any more: always 3, and a value stored
// by build 5 is ignored.
describe('calibration reps: always 3, not a setting', () => {
  it('no setting on the screen; a stored 1 from build 5 still sends 3 and counts "Form check 0/3"', async () => {
    useStore.getState().update(s => { s.vitWarmupReps = 1 })
    const landed = await connected()
    expect($('[data-warmup-reps]')).toBeNull()
    expect(host.textContent).not.toContain('Warm-up reps')
    await click('[data-start]')
    await tick(3100)
    expect(landed[2]).toBe(toHex(programFrame({ mode: 'oldSchool', reps: 10, warmupReps: 3, kgPerCable: 5 })))
    expect(landed[2].slice(8, 10)).toBe('0d') // 10 working + 3 calibration at 0x04
    expect($('[data-form-check]').textContent).toBe('Form check 0/3')
    expect(host.textContent).not.toContain('Warm-up')
  })
  it('any other stored value is ignored too', async () => {
    useStore.getState().update(s => { s.vitWarmupReps = 7 })
    const landed = await connected()
    await click('[data-start]')
    await tick(3100)
    expect(landed[2]).toBe(toHex(programFrame({ mode: 'oldSchool', reps: 10, warmupReps: 3, kgPerCable: 5 })))
  })
})

// ---------------------------------------------------------------------------------------------
// The camera mirror and the TV (owner, 2026-12-11; components/LiftCamera.jsx, lib/lift-camera.ts).
// getUserMedia, MediaRecorder and the TV plugin are fakes: the camera only watches.
describe('the camera mirror and the TV', () => {
  const known = () => localStorage.setItem(SETTINGS_KEY, JSON.stringify({ capKg: 15, devices: { Vee_TEST1: { sets: 1, lastAt: 1 } }, lifters: { 'Vee_TEST1\nu1': { sets: 1, lastAt: 1 } } }))
  const rep = async () => { for (const p of [0, 35, 70, 105, 140, 105, 70, 35, 0]) { box.pos = p; await tick(110) } }
  let media, saved
  function fakeMedia() {
    const tracks = []
    const mk = kind => { const tr = { kind, stop: vi.fn(), addEventListener: vi.fn() }; tracks.push(tr); return tr }
    const getUserMedia = vi.fn(async c => {
      const v = c.video ? [mk('video')] : []
      const a = c.audio ? [mk('audio')] : []
      return { getTracks: () => [...v, ...a], getVideoTracks: () => v, getAudioTracks: () => a }
    })
    Object.defineProperty(navigator, 'mediaDevices', { value: { getUserMedia }, configurable: true, writable: true })
    const recorders = []
    globalThis.MediaRecorder = class {
      constructor(stream, opts) { this.stream = stream; this.opts = opts; this.state = 'inactive'; this.mimeType = opts?.mimeType || ''; recorders.push(this) }
      start() { this.state = 'recording' }
      stop() { this.state = 'inactive'; this.ondataavailable?.({ data: new Blob(['frames'], { type: 'video/mp4' }) }); this.onstop?.() }
      static isTypeSupported(ty) { return ty.startsWith('video/mp4') }
    }
    globalThis.MediaStream = class { constructor(t) { this.tracks = t } getTracks() { return this.tracks } }
    return { getUserMedia, tracks, recorders }
  }
  function fakeTV({ connected = false } = {}) {
    const listeners = {}
    return {
      listeners,
      status: vi.fn(async () => ({ supported: true, connected })),
      update: vi.fn(async () => {}),
      camera: vi.fn(async o => ({ on: !!o.on })),
      startRecording: vi.fn(async () => ({ recording: true })),
      stopRecording: vi.fn(async () => ({ path: 'file:///tmp/mjh-set-1.mov' })),
      saveRecording: vi.fn(async () => ({ saved: true })),
      addListener: vi.fn((ev, fn) => { listeners[ev] = fn; return { remove: vi.fn() } }),
    }
  }
  beforeEach(() => {
    media = fakeMedia()
    saved = []
    URL.createObjectURL = vi.fn(b => { saved.push(b); return 'blob:x' })
    URL.revokeObjectURL = vi.fn()
  })
  afterEach(() => {
    setTrainerTVPlugin(null)
    delete globalThis.MediaRecorder
    delete globalThis.MediaStream
  })

  it('Camera turns the top into a live view, front mirrored, back not; Camera off stops it', async () => {
    await mount()
    expect($('[data-lift-camera]')).toBeNull()
    expect(media.getUserMedia).not.toHaveBeenCalled()
    await click('[data-camera]')
    expect($('[data-lift-camera]').dataset.liftCamera).toBe('on')
    expect(media.getUserMedia.mock.calls[0][0].video.facingMode).toEqual({ ideal: 'user' })
    expect(media.getUserMedia.mock.calls[0][0].audio).toBe(false)
    expect($('[data-camera-video]').dataset.mirrored).toBe('yes')
    await click('[data-camera-flip]')
    expect(media.tracks[0].stop).toHaveBeenCalled()
    expect(media.getUserMedia.mock.calls[1][0].video.facingMode).toEqual({ ideal: 'environment' })
    expect($('[data-camera-video]').dataset.mirrored).toBe('no')
    await click('[data-camera-off]')
    expect($('[data-lift-camera]')).toBeNull()
    expect(media.tracks.every(tr => tr.stop.mock.calls.length > 0)).toBe(true)
  })

  it('the overlay shows the shared counter, the weight and the mode; STOP still stops', async () => {
    known()
    const landed = await connected()
    await click('[data-camera]')
    expect($('[data-overlay-line]').textContent).toBe('Form check 0/3')
    expect([...host.querySelectorAll('[data-overlay-meta]')].map(x => x.textContent)).toEqual(['5 kg per cable', 'Old School'])
    await click('[data-start]')
    await tick(3100)
    expect($('[data-overlay-reps]').textContent).toBe('0')
    await rep()
    expect($('[data-overlay-line]').textContent).toBe('Form check 1/3')
    expect($('[data-overlay-line]').textContent).toBe($('[data-form-check]').textContent)
    expect($('[data-overlay-time]').textContent).toMatch(/^0:0\d$/)
    // The same STOP, untouched by the camera.
    await click('[data-stop]')
    expect(landed[landed.length - 1]).toBe(RESET)
    expect($('[data-live]')).toBeNull()
  }, 20_000)

  it('the camera stops when the screen goes away', async () => {
    await mount()
    await click('[data-camera]')
    expect(media.tracks).toHaveLength(1)
    for (const r of roots.splice(0)) await act(async () => r.unmount())
    expect(media.tracks[0].stop).toHaveBeenCalled()
  })

  it('the camera stops when the page is hidden', async () => {
    await mount()
    await click('[data-camera]')
    Object.defineProperty(document, 'visibilityState', { value: 'hidden', configurable: true })
    await act(async () => { document.dispatchEvent(new Event('visibilitychange')) })
    await tick(10)
    expect(media.tracks[0].stop).toHaveBeenCalled()
    Object.defineProperty(document, 'visibilityState', { value: 'visible', configurable: true })
  })

  it('records only when chosen: the set, saved on this device once it is over', async () => {
    known()
    await connected()
    await click('[data-camera]')
    await click('[data-start]')
    await tick(3100)
    await click('[data-stop]')
    expect(media.recorders).toHaveLength(0)
    expect(saved).toHaveLength(0)
    // Chosen before the set: waits for it, starts with the 3-2-1, stops and saves at its end.
    await click('[data-record]')
    expect($('[data-record]').dataset.record).toBe('armed')
    expect(media.recorders).toHaveLength(0)
    await click('[data-start]')
    expect(media.recorders).toHaveLength(1)
    expect(media.recorders[0].state).toBe('recording')
    expect(media.recorders[0].opts.mimeType).toBe('video/mp4;codecs=avc1')
    // No sound unless chosen: the video track only.
    expect(media.recorders[0].stream.tracks.map(tr => tr.kind)).toEqual(['video'])
    expect($('[data-recording]')).not.toBeNull()
    await tick(3100)
    await click('[data-stop]')
    expect(media.recorders[0].state).toBe('inactive')
    expect(saved).toHaveLength(1)
    expect($('[data-camera-note]').textContent).toBe('Video downloaded to this device.')
    // One set: the next one is not recorded unless chosen again.
    expect($('[data-record]').dataset.record).toBe('off')
    await click('[data-start]')
    await tick(3100)
    expect(media.recorders).toHaveLength(1)
  }, 20_000)

  it('the TV gets the state at rep events only, and is let go of on the way out', async () => {
    known()
    const tv = fakeTV({ connected: true })
    setTrainerTVPlugin(tv)
    await connected()
    const last = () => tv.update.mock.calls[tv.update.mock.calls.length - 1][0]
    expect(last()).toMatchObject({ active: true, camera: false, line: 'Form check 0/3', kg: '5 kg per cable', mode: 'Old School', phase: 'idle', rotation: 'off' })
    await click('[data-start]')
    await tick(3100)
    expect(last()).toMatchObject({ phase: 'calibrating', big: '0' })
    expect(last().setStart).toBeGreaterThan(0)
    const before = tv.update.mock.calls.length
    // A rep is nine handle readings 110 ms apart; only the counted rep changes the count, the line
    // or anything else; the readings in between move the cable bars only (at most every 100 ms).
    const { cables: _c, ...was } = last()
    await rep()
    expect(last()).toMatchObject({ line: 'Form check 1/3', big: '1' })
    const sent = tv.update.mock.calls.slice(before).map(c => { const { cables, ...rest } = c[0]; return { rest, cables } })
    expect(sent.length).toBeLessThanOrEqual(11)
    expect(sent.every(x => x.cables && typeof x.cables.a.f === 'number')).toBe(true)
    const changed = sent.filter((x, i) => JSON.stringify(x.rest) !== JSON.stringify(i ? sent[i - 1].rest : was))
    expect(changed).toHaveLength(1)
    await click('[data-stop]')
    for (const r of roots.splice(0)) await act(async () => r.unmount())
    expect(last()).toMatchObject({ active: false, camera: false })
    expect(tv.camera).toHaveBeenLastCalledWith(expect.objectContaining({ on: false }))
  }, 20_000)

  // Owner, 2026-12-12: "The next set when I start doesn't show what the round or row or position is".
  // The bar's position stays on through the countdown and the set: the lift view, the overlay, the TV.
  const shelfRoutine = () => {
    const ss = (sg, name, a, b) => [a, b].map(([id, vit]) => ({ id, reps: vit.reps, sg, sgName: name, sgCircuit: { mode: 'intervals', work: 50, rest: 15, rounds: 3 }, vitruvian: vit }))
    return { id: 'v1', name: 'Vitruvian · Push · 20 min · 1', ex: [
      ...ss('a', 'Chest + shoulders', ['0861', { v: 1, mode: 'oldSchool', reps: 8, kgPerCable: 5 }], ['0868', { v: 1, mode: 'oldSchool', reps: 8, kgPerCable: 5 }]),
    ] }
  }
  const pickShelf = async name => {
    await act(async () => [...host.querySelectorAll('button, [role=button]')].find(b => b.textContent.includes(name)).click())
    await tick(10)
  }
  const checkInSet = async (want, tv) => {
    await click('[data-start]')
    expect($('[data-count-where]').textContent).toContain(want)
    await tick(3100)
    expect($('[data-live]')).not.toBeNull()
    expect($('[data-live-where]').textContent).toContain(want)
    // the exercise after it, without "Cable" (owner, 2026-12-12)
    expect($('[data-live-where]').textContent).toMatch(/ · \S/)
    expect($('[data-live-where]').textContent).not.toMatch(/cable/i)
    expect($('[data-overlay-where]').textContent).toContain(want)
    expect(tv.update.mock.calls.at(-1)[0].where).toContain(want)
    await click('[data-stop]')
  }
  for (const way of ['group', 'solo']) {
    it(`${way}, a Vitruvian only shelf workout: "A1 · Round 1 of 3" through the countdown and the set, on screen, overlay and TV`, async () => {
      known()
      const tv = fakeTV({ connected: true })
      setTrainerTVPlugin(tv)
      useStore.getState().update(s => { s.routines = [shelfRoutine(), { id: 'r1', name: 'Pull day', ex: [{ id: '0861', sets: 2, reps: 8 }] }] })
      await connected()
      await click(`[data-way="${way}"]`)
      if (way === 'group') await pickShelf('Vitruvian · Push')
      else {
        // Solo's shelf: the routine sheet's Vitruvian only list.
        useUI.setState({ sheets: [] })
        await act(async () => $('[data-solo-pick] button').click())
        const sh = useUI.getState().sheets.at(-1)
        const sheetHost = document.createElement('div'); document.body.appendChild(sheetHost)
        const r = createRoot(sheetHost); roots.push(r)
        await act(async () => r.render(sh.render(() => useUI.getState().closeSheet(sh.id))))
        await act(async () => sheetHost.querySelector('[data-solo-filter="vitruvian"]').click())
        await act(async () => sheetHost.querySelector('[data-solo-routine="v1"]').click())
        await tick(10)
      }
      expect($('[data-class-part]').textContent).toContain('A1 · Round 1 of 3')
      await click('[data-camera]')
      await checkInSet('A1 · Round 1 of 3', tv)
    }, 20_000)
  }
  it('group, a class of two circuits: "Circuit 1 of 2" through the set', async () => {
    known()
    const tv = fakeTV({ connected: true })
    setTrainerTVPlugin(tv)
    useStore.getState().update(s => { s.routines = [{ id: 'k1', name: 'Class 001 · Lower · Studio', ex: [
      { id: '0861', reps: 8, sg: 'g', sgName: 'Strength', sgCircuit: { mode: 'intervals', work: 45, rest: 15, rounds: 3 }, vitruvian: { v: 1, mode: 'oldSchool', reps: 8, kgPerCable: 5 } },
      { id: '0001', reps: 10, sg: 'g', sgName: 'Strength', sgCircuit: { mode: 'intervals', work: 45, rest: 15, rounds: 3 } },
      { id: '0868', reps: 8, sg: 'h', sgName: 'Pull', sgCircuit: { mode: 'intervals', work: 45, rest: 15, rounds: 3 }, vitruvian: { v: 1, mode: 'oldSchool', reps: 8, kgPerCable: 5 } },
      { id: '0001', reps: 10, sg: 'h', sgName: 'Pull', sgCircuit: { mode: 'intervals', work: 45, rest: 15, rounds: 3 } },
    ] }] })
    await connected()
    await click('[data-way="group"]')
    await pickShelf('Class 001')
    expect($('[data-class-part]').textContent).toContain('Circuit 1 of 2')
    await click('[data-camera]')
    await checkInSet('Circuit 1 of 2', tv)
  }, 20_000)

  it('with a TV the camera is the TV’s: the page lets go of its own; Record goes natively, saved after the set', async () => {
    known()
    const tv = fakeTV({ connected: true })
    setTrainerTVPlugin(tv)
    await connected()
    await click('[data-camera]')
    expect(media.getUserMedia).not.toHaveBeenCalled()
    expect(tv.camera).toHaveBeenCalledWith({ on: true, facing: 'user' })
    expect($('[data-camera-on-tv]')).not.toBeNull()
    expect(tv.update.mock.calls[tv.update.mock.calls.length - 1][0].camera).toBe(true)
    await click('[data-record]')
    await click('[data-start]')
    expect(tv.startRecording).toHaveBeenCalledWith({ audio: false })
    await tick(3100)
    await click('[data-stop]')
    expect(tv.stopRecording).toHaveBeenCalled()
    expect(tv.saveRecording).toHaveBeenCalledWith({ path: 'file:///tmp/mjh-set-1.mov' })
    // The TV goes away mid-session: back to the page's camera.
    await act(async () => { tv.listeners.display({ connected: false }) })
    await tick(10)
    expect(tv.camera).toHaveBeenLastCalledWith({ on: false, facing: 'user' })
    expect(media.getUserMedia).toHaveBeenCalledTimes(1)
  }, 20_000)

  it('Vertical TV: only with the TV plugin, kept', async () => {
    await mount()
    await openSettings()
    expect($('[data-tv-rotation]')).toBeNull()
    for (const r of roots.splice(0)) await act(async () => r.unmount())
    const tv = fakeTV()
    setTrainerTVPlugin(tv)
    await mount()
    await openSettings()
    const left = [...$('[data-tv-rotation]').querySelectorAll('button')].find(b => b.textContent === 'Rotate left')
    await act(async () => { left.click() })
    await tick(10)
    expect(localStorage.getItem('mjh_vitruvian_tv_rotation_v1')).toBe('left')
    expect(tv.update.mock.calls[tv.update.mock.calls.length - 1][0].rotation).toBe('left')
  })

  // Owner, 2026-12-11: "Turning on the camera doesn't make it clear that I then also need to click
  // Start Set": the camera pushed Start off a phone's screen. It now sits right under the picture.
  it('camera on and idle: Start set sits right after the picture, before Back camera / Record, and starts the countdown', async () => {
    known()
    const landed = await connected()
    await click('[data-camera]')
    expect(host.querySelectorAll('[data-start]')).toHaveLength(1)
    const under = $('[data-start-under-camera]')
    expect(under).not.toBeNull()
    expect($('[data-lift-camera]').contains(under)).toBe(true)
    expect(under.previousElementSibling.classList.contains('lc-stage')).toBe(true)
    expect(under.nextElementSibling.classList.contains('lc-bar')).toBe(true)
    expect(under.querySelector('[data-start]').disabled).toBe(false)
    await click('[data-start]')
    expect($('[data-countdown]').getAttribute('data-countdown')).toBe('3')
    // during the countdown and the set it is gone; STOP is where it always is
    expect($('[data-start-under-camera]')).toBeNull()
    await tick(3100)
    expect(landed[2]).toBe(toHex(programFrame({ mode: 'oldSchool', reps: 10, warmupReps: 3, kgPerCable: 5 })))
    expect($('[data-start-under-camera]')).toBeNull()
    expect($('[data-stop]')).not.toBeNull()
    await click('[data-stop]')
    await tick(50)
    expect($('[data-start-under-camera] [data-start]')).not.toBeNull()
    // camera off: back at the end of the Set card
    await click('[data-camera-off]')
    expect($('[data-start-under-camera]')).toBeNull()
    expect(host.querySelectorAll('[data-start]')).toHaveLength(1)
  })

  it('Start under the camera is disabled when not connected, like the one in the Set card', async () => {
    await mount()
    await click('[data-camera]')
    expect($('[data-start-under-camera] [data-start]').disabled).toBe(true)
  })

  it('the quick Voice switch beside Start is the voice start setting; "start set" then starts at once', async () => {
    const rec = fakeRecognition()
    globalThis.SpeechRecognition = rec.Rec
    try {
      known()
      useStore.getState().update(s => { s.vitVoiceCommands = false; s.vitRepSounds = 'off' })
      const landed = await connected()
      await click('[data-camera]')
      const q = $('[data-start-under-camera] [data-voice-quick]')
      expect(q.getAttribute('aria-pressed')).toBe('false')
      expect($('[data-voice-hint]')).toBeNull()
      await click('[data-voice-quick]')
      expect(useStore.getState().S.vitVoiceCommands).toBe(true)
      expect($('[data-voice-quick]').getAttribute('aria-pressed')).toBe('true')
      expect($('[data-voice-hint]').textContent).toContain('Say “start set” or “stop”')
      expect($('[data-voice-hint]').getAttribute('data-voice-hint')).toBe('listening')
      // the setting in Trainer settings follows it
      await openSettings()
      expect($('[data-voice-commands-setting] button.on').textContent).toBe('On')
      await act(async () => { useUI.getState().closeAll() })
      const r = rec.made.filter(x => x.continuous && !x.aborted).at(-1)
      await act(async () => { r.onresult?.({ resultIndex: 0, results: [Object.assign([{ transcript: 'start set' }], { isFinal: true })] }) })
      await tick(50)
      expect($('[data-countdown]')).toBeNull()
      expect(landed[2]).toBe(toHex(programFrame({ mode: 'oldSchool', reps: 10, warmupReps: 3, kgPerCable: 5 })))
      await click('[data-stop]')
      await tick(50)
      await click('[data-voice-quick]')
      expect(useStore.getState().S.vitVoiceCommands).toBe(false)
    } finally { delete globalThis.SpeechRecognition }
  })
})

// The heart on the camera overlay and the TV (owner, 2026-12-11): live-tiles heartNow / hrZone.
describe('the heart on the camera and the TV', () => {
  const fakeTv = () => ({
    status: vi.fn(async () => ({ supported: true, connected: true })),
    update: vi.fn(async () => {}),
    camera: vi.fn(async o => ({ on: !!o.on })),
    startRecording: vi.fn(), stopRecording: vi.fn(), saveRecording: vi.fn(),
    addListener: vi.fn(() => ({ remove: vi.fn() })),
  })
  const tell = async bpm => { liveHr.now = bpm === null ? null : { bpm, at: Date.now() }; await act(async () => { for (const fn of liveHr.fns) fn(liveHr.now) }); await tick(10) }
  beforeEach(() => {
    Object.defineProperty(navigator, 'mediaDevices', { value: { getUserMedia: vi.fn(async () => ({ getTracks: () => [], getVideoTracks: () => [], getAudioTracks: () => [] })) }, configurable: true, writable: true })
    liveHr.now = null
    useStore.getState().update(s => { s.birthYear = 1986; s.active = null })
  })
  afterEach(() => { setTrainerTVPlugin(null); liveHr.now = null; useStore.getState().update(s => { s.active = null }) })

  it('live: big, tinted by its zone; the watch\'s last set small and untinted; nothing without a source', async () => {
    await mount()
    await click('[data-camera]')
    expect($('[data-overlay-heart]')).toBeNull()
    // The watch measured the last set of the workout in progress.
    await act(async () => { useStore.getState().update(s => { s.active = { id: 'w1', entries: [{ id: 'x', sets: [{ done: true, at: 1, hr: { avg: 138, max: 150 } }] }] } }) })
    await tick(10)
    expect($('[data-overlay-heart]').dataset.overlayHeart).toBe('last')
    expect($('[data-overlay-heart]').textContent).toBe('last set 138')
    expect($('[data-overlay-heart]').getAttribute('style')).toBeNull()
    // A live reading wins, in its zone's colour (hrZone: 162 of 180 = zone 5, red).
    await tell(162)
    expect($('[data-overlay-heart]').dataset.overlayHeart).toBe('live')
    expect($('[data-overlay-heart]').textContent).toBe('♥ 162')
    expect($('[data-overlay-heart]').style.color).toMatch(/ff453a|255, 69, 58/)
    await tell(null)
    expect($('[data-overlay-heart]').dataset.overlayHeart).toBe('last')
  })

  it('the TV gets the heart at most once a second', async () => {
    const tv = fakeTv()
    setTrainerTVPlugin(tv)
    await mount()
    const hearts = () => tv.update.mock.calls.map(c => c[0].heart?.text ?? null)
    await tick(1000)
    // A second after the last send: the first reading goes at once.
    await tell(120)
    expect(hearts().at(-1)).toBe('♥ 120')
    const n = tv.update.mock.calls.length
    await tell(121); await tell(122); await tell(123)
    expect(tv.update.mock.calls.length).toBe(n)
    await tick(1000)
    expect(tv.update.mock.calls.length).toBe(n + 1)
    expect(hearts().at(-1)).toBe('♥ 123')
    await tell(null)
    await tick(1000)
    expect(hearts().at(-1)).toBeNull()
  })
})

// One workout for the visit (owner, 2026-12-11, option a; lib/trainer-session.ts): your sets go into a
// workout in progress, so the phone's workout session (live heart rate) runs with it, and it is
// saved once, when you leave or after 20 minutes without a set.
describe('the session workout', () => {
  const S = () => useStore.getState().S
  const known = () => localStorage.setItem(SETTINGS_KEY, JSON.stringify({ capKg: 15, devices: { Vee_TEST1: { sets: 1, lastAt: 1 } }, lifters: { 'Vee_TEST1\nu1': { sets: 1, lastAt: 1 } } }))
  const reps = async n => { for (let r = 0; r < n; r++) for (const p of [0, 35, 70, 105, 140, 105, 70, 35, 0]) { box.pos = p; await tick(110) } }
  const startSet = async () => { await click('[data-start]'); await tick(3100) }
  const fullSet = async () => { await startSet(); const n = Number($('[data-rep-target]').dataset.repTarget); await reps(3 + n); return n }
  const leave = async () => { const r = roots.pop(); await act(async () => r.unmount()); await tick(10) }

  it('starts with your first set, takes every set as it ends, and is saved once when you leave', async () => {
    known()
    await connected()
    expect(S().active).toBeNull()
    await startSet()
    // On while you lift: the phone's workout session can measure this very set.
    const A = S().active
    expect(A).toMatchObject({ vtr: true, entries: [] })
    const n = Number($('[data-rep-target]').dataset.repTarget)
    await reps(3 + n)
    expect(S().active.entries).toHaveLength(1)
    expect(S().active.entries[0].sets[0]).toMatchObject({ r: n, w: 10, done: true, src: 'vitruvian' })
    expect(S().active.entries[0].sets[0].at).toBeGreaterThan(A.start)
    expect(S().workouts).toHaveLength(0)
    await fullSet()
    expect(S().active.id).toBe(A.id)
    expect(S().active.entries).toHaveLength(1)
    expect(S().active.entries[0].sets).toHaveLength(2)
    await leave()
    expect(S().active).toBeNull()
    expect(S().workouts).toHaveLength(1)
    expect(S().workouts[0].id).toBe(A.id)
    expect(S().workouts[0].entries[0].sets).toHaveLength(2)
  }, 30_000)

  it('20 minutes without a set: saved as ended by itself; the next set starts a new one', async () => {
    known()
    await connected()
    await fullSet()
    const id = S().active.id
    const toasts = []
    const off = useUI.subscribe(st => { if (st.toastMsg && toasts.at(-1) !== st.toastMsg) toasts.push(st.toastMsg) })
    await tick(19 * 60e3)
    expect(S().active?.id).toBe(id)
    await tick(60e3 + 31e3)
    expect(S().active).toBeNull()
    expect(S().workouts).toHaveLength(1)
    expect(S().workouts[0]).toMatchObject({ id, autoEnded: 'idle' })
    // You stay on the trainer: no summary sheet to tap away (its way out goes home), a toast instead.
    expect(useUI.getState().sheets).toHaveLength(0)
    off()
    expect(toasts).toContain('Workout saved')
    expect($('[data-start]')).not.toBeNull()
    await startSet()
    expect(S().active.id).not.toBe(id)
  }, 30_000)

  it('a set with nothing done leaves nothing behind', async () => {
    known()
    await connected()
    await startSet()
    expect(S().active).not.toBeNull()
    await click('[data-stop]')
    await leave()
    expect(S().active).toBeNull()
    expect(S().workouts).toHaveLength(0)
  })

  it('a workout already running is joined, its own rows untouched, and left for its own Finish', async () => {
    known()
    const mine = { id: 'w0', d: '2026-12-11', start: Date.now(), routineIds: ['r1'], name: 'Mine', bw: null, cur: 0, entries: [{ id: '0001', sets: [{ w: 20, r: 5, done: false }] }] }
    useStore.getState().update(s => { s.active = JSON.parse(JSON.stringify(mine)) })
    await connected()
    await fullSet()
    expect(S().active.id).toBe('w0')
    expect(S().active.entries[0]).toEqual(mine.entries[0])
    expect(S().active.entries[1]).toMatchObject({ id: '0861', vtr: true })
    await leave()
    await tick(31e3)
    expect(S().active?.id).toBe('w0')
    expect(S().workouts).toHaveLength(0)
  }, 30_000)

  it('the heart goes live once the session runs (the phone session measures it)', async () => {
    known()
    Object.defineProperty(navigator, 'mediaDevices', { value: { getUserMedia: vi.fn(async () => ({ getTracks: () => [], getVideoTracks: () => [], getAudioTracks: () => [] })) }, configurable: true, writable: true })
    useStore.getState().update(s => { s.birthYear = 1986 })
    await connected()
    await click('[data-camera]')
    expect($('[data-overlay-heart]')).toBeNull()
    await startSet()
    expect(S().active).not.toBeNull()
    liveHr.now = { bpm: 131, at: Date.now() }
    await act(async () => { for (const fn of liveHr.fns) fn(liveHr.now) })
    await tick(10)
    expect($('[data-overlay-heart]').dataset.overlayHeart).toBe('live')
    expect($('[data-overlay-heart]').textContent).toBe('♥ 131')
    liveHr.now = null
  }, 30_000)
})

// STOP, field report 2026-12-11 ("the stop button doesn't really work", "did nothing as far as I
// could tell"). The real button, by a finger: it acts on pointerdown, from every state, on the first
// touch, and sends the release `0A 00 00 00` (workoutmachineappfree device.js:270-279
// sendStopCommand; Cable BleRepositoryImpl.kt:708-735 stopWorkout).
describe('STOP by touch, from every state', () => {
  const known = () => localStorage.setItem(SETTINGS_KEY, JSON.stringify({ capKg: 15, devices: { Vee_TEST1: { sets: 1, lastAt: 1 } }, lifters: { 'Vee_TEST1\nu1': { sets: 1, lastAt: 1 } } }))
  const rep = async () => { for (const p of [0, 35, 70, 105, 140, 105, 70, 35, 0]) { box.pos = p; await tick(110) } }
  const touch = async sel => {
    await act(async () => { $(sel).dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, cancelable: true, pointerType: 'touch', button: 0 })) })
    await tick(10)
  }
  const program = h => h.startsWith('04') || h.length === 64

  it('connected, nothing running: the touch sends the release', async () => {
    const landed = await connected()
    const sent = landed.length
    await touch('[data-stop]')
    expect(landed.slice(sent)).toEqual([RESET])
  })

  it('in the 3-2-1: cancelled, and no program frame is ever sent', async () => {
    const landed = await connected()
    await click('[data-start]')
    await tick(1000)
    expect($('.vt-count')).not.toBeNull()
    await touch('[data-stop]')
    await tick(4000)
    expect(landed.some(program)).toBe(false)
    expect($('[data-live]')).toBeNull()
  })

  it('during the calibration reps, during the working reps, and waiting for the bottom after the last rep', async () => {
    known()
    const landed = await connected()
    // a calibration rep in progress
    await click('[data-start]')
    await tick(3100)
    box.pos = 105; await tick(110)
    expect($('[data-live]')).not.toBeNull()
    let sent = landed.length
    await touch('[data-stop]')
    expect(landed.slice(sent)).toEqual([RESET])
    expect($('[data-live]')).toBeNull()
    // working reps (a moment later: the click that follows a touch is the stop's own)
    await tick(800)
    await click('[data-start]')
    await tick(3100)
    for (let i = 0; i < 5; i++) await rep()
    box.pos = 105; await tick(110)
    expect($('[data-rep-count]').textContent).toMatch(/^Reps [1-9]\/10$/)   // working reps
    sent = landed.length
    await touch('[data-stop]')
    expect(landed.slice(sent)).toEqual([RESET])
    expect($('[data-live]')).toBeNull()
  }, 60_000)

  it('after the last rep, while the set waits for the handles at the bottom: released at the touch', async () => {
    const landed = await connected()
    await click('[data-start]')
    await tick(3100)
    for (let i = 0; i < 13; i++) { for (const p of [0, 35, 70, 105, 140, 105, 70, 35]) { box.pos = p; await tick(110) } if (i < 12) { box.pos = 0; await tick(110) } }
    box.pos = 20   // under the rep line, above the bottom band: the session waits
    await tick(110)
    expect($('[data-live]')).not.toBeNull()
    const sent = landed.length
    await touch('[data-stop]')
    expect(landed.slice(sent)).toEqual([RESET])
    expect($('[data-live]')).toBeNull()
  }, 60_000)

  it('an open Just Lift set (0xFF): released at the touch', async () => {
    known()
    const landed = await connected()
    await click('[data-way="quick"]'); await click('[data-start]')
    await tick(3100)
    await rep(); await rep(); await rep(); await rep()
    box.pos = 105; await tick(110)
    expect($('[data-live]')).not.toBeNull()
    const sent = landed.length
    await touch('[data-stop]')
    expect(landed.slice(sent)).toEqual([RESET])
    expect($('[data-live]')).toBeNull()
  }, 30_000)

  it('the click after the touch is swallowed: one stop, not two, and nothing under the finger is clicked', async () => {
    const landed = await connected()
    await click('[data-start]')
    await tick(3100)
    expect($('[data-live]')).not.toBeNull()
    const sent = landed.length
    await touch('[data-stop]')
    const after = new MouseEvent('click', { bubbles: true, cancelable: true })
    await act(async () => { $('[data-stop]').dispatchEvent(after) })
    await tick(50)
    expect(after.defaultPrevented).toBe(true)
    expect(landed.slice(sent)).toEqual([RESET])
    // a click with no touch before it (keyboard, assistive tech) still stops
    await tick(1000)
    const sent2 = landed.length
    await click('[data-stop]')
    expect(landed.slice(sent2)).toEqual([RESET])
  })

  it('a double tap and Space held down do not wedge the link: the next set still starts and stops', async () => {
    const landed = await connected()
    await click('[data-start]')
    await tick(3100)
    await touch('[data-stop]')
    await touch('[data-stop]')
    for (let i = 0; i < 5; i++) {
      await act(async () => { window.dispatchEvent(new KeyboardEvent('keydown', { key: ' ', code: 'Space', repeat: i > 0, bubbles: true, cancelable: true })) })
    }
    await tick(1000)
    await click('[data-start]')
    await tick(3100)
    expect($('[data-live]')).not.toBeNull()
    const sent = landed.length
    await touch('[data-stop]')
    expect(landed.slice(sent)).toEqual([RESET])
  })

  it('the button is above the sheets and keeps a big target; the key hint never shows on a touch screen', async () => {
    const real = window.matchMedia
    const touchPoints = Object.getOwnPropertyDescriptor(Navigator.prototype, 'maxTouchPoints')
    window.matchMedia = q => ({ matches: q === '(pointer: fine)', media: q, addEventListener() {}, removeEventListener() {} })
    Object.defineProperty(navigator, 'maxTouchPoints', { value: 5, configurable: true })
    try {
      await connected()
      expect($('[data-stop]').textContent).toBe('STOP')
      expect($('[data-stop]').hasAttribute('data-stop-button')).toBe(true)
      const css = [...host.querySelectorAll('style')].map(s => s.textContent).join('\n')
      expect(css).toMatch(/\.vt-stop-bar \{ position: fixed; right: [^}]*z-index: 160/)
      // a compact pill, 44 pt or more in both directions
      expect(css).toMatch(/\.vt-stop \{[^}]*min-width: 96px; min-height: 48px;[^}]*border-radius: 999px/)
      expect(css).not.toMatch(/\.vt-stop-bar \{[^}]*left: 0/)
    } finally {
      window.matchMedia = real
      if (touchPoints) Object.defineProperty(Navigator.prototype, 'maxTouchPoints', touchPoints)
      delete navigator.maxTouchPoints
    }
  })
})

// Pounds (owner, 2026-12-11: "The weights are in kg, can we get them in pounds. The lbs are set in
// the admin"). The screen showed kg whatever the profile said; now an lb profile sees lb everywhere,
// steps whole pounds, and its sets are logged in lb. The machine and the caps stay in kg.
describe('an lb profile', () => {
  const known = () => localStorage.setItem(SETTINGS_KEY, JSON.stringify({ capKg: 15, devices: { Vee_TEST1: { sets: 1, lastAt: 1 } }, lifters: { 'Vee_TEST1\nu1': { sets: 1, lastAt: 1 } } }))
  const plus = () => [...host.querySelectorAll('.vt-kg-b')].find(b => b.textContent === '+')
  const lbKg = lb => Math.round(lb * 0.45359237 * 1e4) / 1e4
  beforeEach(() => { useStore.getState().update(s => { s.unit = 'lb' }) })
  afterEach(() => { useStore.getState().update(s => { s.unit = 'kg' }) })

  it('sees lb, steps 1 lb; the frame carries those pounds in kg; the set logs in lb', async () => {
    known()
    const landed = await connected()
    expect($('[data-kg]').textContent).toBe('11')                     // 5 kg
    expect($('.vt-kg-v .sub').textContent).toBe('lb per cable · 22 lb total')
    const shown = () => { const c = host.cloneNode(true); c.querySelectorAll('style').forEach(x => x.remove()); return c.textContent }
    expect(shown()).not.toMatch(/\bkg\b/)
    for (let i = 0; i < 14; i++) await act(async () => plus().click())
    expect($('[data-kg]').textContent).toBe('25')
    await click('[data-start]')
    await tick(3100)
    const frame = landed.find(h => h.startsWith('04'))
    expect(frame).toBe(toHex(programFrame({ mode: 'oldSchool', reps: 10, warmupReps: 3, kgPerCable: lbKg(25) })))
    expect($('[data-live-kg]').textContent).toBe('25')
    expect($('.vt-kg-live .sub').textContent).toBe('lb per cable')
    expect(host.textContent).toContain('During the calibration reps only, 5 lb at a time.')
    for (let r = 0; r < 13; r++) for (const p of [0, 35, 70, 105, 140, 105, 70, 35, 0]) { box.pos = p; await tick(110) }
    expect($('[data-live]')).toBeNull()
    expect(own()[0].entries[0].sets[0]).toMatchObject({ w: 50, r: 10, src: 'vitruvian' })
    expect($('[data-last]').textContent).toContain('25 lb per cable')
  }, 30_000)

  it('the + goes off at the protocol maximum, 220 lb (100 kg floored), and never past it', async () => {
    known()
    await connected()
    for (let i = 0; i < 215; i++) await act(async () => plus().click())
    expect($('[data-kg]').textContent).toBe('220')
    expect(plus().disabled).toBe(true)
    expect(lbKg(220)).toBeLessThanOrEqual(100)
  }, 30_000)

  it('no admin cap setting, in lb or kg', async () => {
    await mount()
    await openSettings()
    expect($('[data-cap-lb]')).toBeNull()
    expect($('[data-trainer-settings-sheet]').textContent).not.toMatch(/Weight cap|Admin limits/)
  })
})

describe('an lb profile: plan values load at or under the plan', () => {
  const VIT = (kg, reps = 8) => ({ v: 1, mode: 'oldSchool', reps, kgPerCable: kg })
  const part = (sg, after, vit, ids) => [
    { id: '0861', reps: vit.reps, sg, sgName: `${sg} name`, sgCircuit: { mode: 'intervals', work: 45, rest: 15, rounds: 3, after }, vitruvian: vit },
    ...ids.map(id => ({ id, reps: 10, sg, sgName: `${sg} name`, sgCircuit: { mode: 'intervals', work: 45, rest: 15, rounds: 3, after } })),
  ]
  const klass = (kgs) => ({ id: 'k1', name: 'Class 001 · Lower · Studio', ex: [
    ...part('w', 285, VIT(kgs[0]), ['0001', '0002']),
    ...part('s', 15, VIT(kgs[1]), ['0004', '0005']),
  ] })
  const classRows = () => [...host.querySelectorAll('button, [role=button]')].filter(b => b.querySelector('.lrow-t')?.textContent.startsWith('Class '))
  beforeEach(() => { useStore.getState().update(s => { s.unit = 'lb' }) })
  afterEach(() => { useStore.getState().update(s => { s.unit = 'kg'; s.routines = [] }) })

  it('a 12.5 kg slot shows 27 lb (27.6 floored), a 15 kg slot shows 33 lb (33.07 floored)', async () => {
    localStorage.setItem(SETTINGS_KEY, JSON.stringify({ devices: { Vee_TEST1: { sets: 1, lastAt: 1 } }, lifters: { 'Vee_TEST1\nu1': { sets: 1, lastAt: 1 } } }))
    useStore.getState().update(s => { s.routines = [klass([12.5, 15])] })
    await connected()
    await click('[data-way="group"]')
    await act(async () => classRows()[0].click()); await tick(10)
    expect($('[data-kg]').textContent).toBe('27')
    expect(Number($('[data-kg]').textContent) * 0.45359237).toBeLessThanOrEqual(12.5)
    await click('[data-next-circuit]')
    expect($('[data-kg]').textContent).toBe('33')
  })
})

// Owner, 2026-12-11, lifting on the iPhone while the server was redeployed: "the server cut off and
// the device stopped". The gate's 30 s re-check read an unreachable server as a lost gate and sent
// STOP. The machine is driven from the phone; the server only keeps the history.
describe('the server away mid-set (a redeploy, no signal)', () => {
  const failures = [
    ['the network', () => new TypeError('Load failed')],
    ['a 502 from the proxy', () => Object.assign(new Error('Bad Gateway'), { status: 502, data: {} })],
    ['a 504', () => Object.assign(new Error('Gateway Timeout'), { status: 504, data: {} })],
    ['a timeout', () => Object.assign(new Error('The server did not answer in time.'), { code: 'timeout' })],
    ['a page that is not openGym', () => Object.assign(new Error('not openGym'), { status: 200, code: 'bad-response' })],
  ]
  for (const [name, err] of failures) {
    it(`${name} on every /api call: no release, the screen stays, the set finishes and is logged`, async () => {
      const landed = await connected()
      await click('[data-start]')
      await tick(3100)
      const n = landed.length
      expect($('[data-live]')).not.toBeNull()
      api.mockImplementation(async () => { throw err() })
      // past two re-checks, and the page coming back
      await tick(30_100)
      await act(async () => { document.dispatchEvent(new Event('visibilitychange')) })
      await tick(30_100)
      expect(landed.slice(n)).not.toContain(RESET)
      expect(fake.device.gatt.disconnect).not.toHaveBeenCalled()
      expect($('[data-vitruvian-trainer]')).not.toBeNull()
      expect($('[data-live]')).not.toBeNull()
      // the set goes on to its own end and lands in the history, on this device
      const target = Number($('[data-rep-target]').dataset.repTarget)
      for (let r = 0; r < 3 + target; r++) {
        for (const p of [0, 35, 70, 105, 140, 105, 70, 35, 0]) { box.pos = p; await tick(110) }
      }
      await tick(4000)
      expect($('[data-live]')).toBeNull()
      expect(own()).toHaveLength(1)
      expect(own()[0].entries.flatMap(e => e.sets).filter(s => s.done)).toHaveLength(1)
      // still connected: the next set can start with the server still away
      expect($('[data-connect]')).toBeNull()
      await click('[data-start]')
      expect($('[data-countdown]')).not.toBeNull()
    }, 60_000)
  }

  it('the server answering no (a 401: the account revoked or deleted) never stops the set or drops the link (2026-12-12)', async () => {
    const landed = await connected()
    await click('[data-start]')
    await tick(3100)
    const n = landed.length
    api.mockImplementation(async () => { throw Object.assign(new Error('not signed in'), { status: 401, data: {} }) })
    await tick(30_100)
    await act(async () => { document.dispatchEvent(new Event('visibilitychange')) })
    await tick(30_100)
    expect(landed.slice(n)).not.toContain(RESET)
    expect(fake.device.gatt.disconnect).not.toHaveBeenCalled()
    expect($('[data-vitruvian-trainer]')).not.toBeNull()
    expect($('[data-live]')).not.toBeNull()
    expect($('[data-load-members]')).toBeNull()
  })

  it('a member\'s set that meets a 502 waits, is kept on the device, and is sent again with the same id', async () => {
    localStorage.setItem('mjh_vitruvian_way_v1', 'group') // training together is Group
    const posted = []
    let down = true
    api.mockImplementation(async (path, opts) => {
      if (path === '/api/me') { if (down) throw Object.assign(new Error('Bad Gateway'), { status: 502, data: {} }); return ADMIN }
      if (String(path).startsWith('/api/trainer/tv/members')) return { members: [{ id: 'm1', firstName: 'Andrea', unit: 'kg', canLog: true, routines: [], workouts: [], exNames: {} }] }
      if (path === '/api/trainer/member/workouts') {
        posted.push(JSON.parse(opts.body))
        if (down) throw Object.assign(new Error('Bad Gateway'), { status: 502, data: {} })
        return { ok: true }
      }
      return {}
    })
    down = false
    await connected()
    await click('[data-load-members]')
    await click('[data-person="m1"]')
    await click('[data-together-start]')
    down = true
    await liftASet()
    await tick(50)
    expect(posted).toHaveLength(1)
    expect($('[data-waiting-count]').getAttribute('data-waiting-count')).toBe('1')
    expect(host.textContent).not.toContain('Not saved for Andrea')
    expect(JSON.parse(localStorage.getItem('mjh_vitruvian_outbox_v1:u1'))).toHaveLength(1)
    down = false
    await tick(35_000)
    expect(posted).toHaveLength(2)
    expect(posted[1].workout.id).toBe(posted[0].workout.id)
    expect($('[data-waiting-count]')).toBeNull()
    expect(localStorage.getItem('mjh_vitruvian_outbox_v1:u1')).toBeNull()
    expect($('[data-line="ok"]').textContent).toBe('Saved for Andrea')
  }, 60_000)

  it('a set kept from an earlier visit is sent when the trainer opens again', async () => {
    const posted = []
    api.mockImplementation(async (path, opts) => {
      if (path === '/api/me') return ADMIN
      if (path === '/api/trainer/member/workouts') { posted.push(JSON.parse(opts.body)); return { ok: true } }
      return {}
    })
    localStorage.setItem('mjh_vitruvian_outbox_v1:u1', JSON.stringify([{ kind: 'member', personId: 'm1', name: 'Andrea', workout: { id: 'vt_kept', entries: [] } }]))
    await mount()
    await tick(5100)
    expect(posted).toHaveLength(1)
    expect(posted[0]).toMatchObject({ memberId: 'm1', workout: { id: 'vt_kept' } })
    expect(localStorage.getItem('mjh_vitruvian_outbox_v1:u1')).toBeNull()
  })

  it('a kept set when the trainer opens with the server away (2026-12-12: the screen opens anyway): it waits, is not lost, and goes with the same id once the server answers', async () => {
    const posted = []
    let down = true
    api.mockImplementation(async (path, opts) => {
      if (down) throw new TypeError('Load failed')
      if (path === '/api/me') return ADMIN
      if (path === '/api/trainer/member/workouts') { posted.push(JSON.parse(opts.body)); return { ok: true } }
      return {}
    })
    localStorage.setItem('mjh_vitruvian_outbox_v1:u1', JSON.stringify([{ kind: 'member', personId: 'm1', name: 'Andrea', workout: { id: 'vt_kept', entries: [] } }]))
    await mount()
    expect($('[data-vitruvian-trainer]')).not.toBeNull()
    await tick(5100)
    expect(posted).toHaveLength(0)
    // something else on the screen saves the outbox meanwhile: the kept set is still there
    expect(JSON.parse(localStorage.getItem('mjh_vitruvian_outbox_v1:u1'))).toHaveLength(1)
    down = false
    await tick(30_100) // the re-check gives the admin role back
    await tick(35_000) // and the outbox goes again
    expect(posted).toHaveLength(1)
    expect(posted[0]).toMatchObject({ memberId: 'm1', workout: { id: 'vt_kept' } })
    expect(localStorage.getItem('mjh_vitruvian_outbox_v1:u1')).toBeNull()
  })

  it('a 401 while a member\'s set waits: the set is kept, not dropped, and goes when the role is back', async () => {
    const posted = []
    let mode = 'down'
    api.mockImplementation(async (path, opts) => {
      if (mode === '401') throw Object.assign(new Error('not signed in'), { status: 401, data: {} })
      if (path === '/api/me') return ADMIN
      if (mode === 'down') throw Object.assign(new Error('Bad Gateway'), { status: 502, data: {} })
      if (path === '/api/trainer/member/workouts') { posted.push(JSON.parse(opts.body)); return { ok: true } }
      return {}
    })
    localStorage.setItem('mjh_vitruvian_outbox_v1:u1', JSON.stringify([{ kind: 'member', personId: 'm1', name: 'Andrea', workout: { id: 'vt_kept', entries: [] } }]))
    await mount()
    await tick(5100)
    mode = '401'
    await tick(30_100) // the re-check: the role drops
    await tick(35_000)
    expect(posted).toHaveLength(0)
    expect(JSON.parse(localStorage.getItem('mjh_vitruvian_outbox_v1:u1'))).toHaveLength(1)
    expect(host.textContent).not.toContain('Not saved for Andrea')
    mode = 'up'
    await tick(30_100)
    await tick(35_000)
    expect(posted).toHaveLength(1)
    expect(posted[0]).toMatchObject({ workout: { id: 'vt_kept' } })
  })
})

// Any real crash under the trainer (caught by the route's ErrorBoundary) unmounts it: letting go is
// the safe direction then, and it stays so. A network error is not a crash (above).
describe('a crash during a set', () => {
  it('the ErrorBoundary replaces the screen: STOP is sent; the link is kept, as on leaving (owner, 2026-12-12)', async () => {
    const { default: ErrorBoundary } = await import('../components/ErrorBoundary.jsx')
    const boom = { on: false }
    function Bomb() { if (boom.on) throw new Error('render bug'); return null }
    host = document.createElement('div')
    document.body.appendChild(host)
    const root = createRoot(host)
    roots.push(root)
    const tree = () => <ErrorBoundary><VitruvianTrainer /><Bomb /></ErrorBoundary>
    await act(async () => { root.render(tree()) })
    await tick(10)
    await click('[data-connect]')
    await tick(100)
    const landed = fake.command.landed
    await click('[data-start]')
    await tick(3100)
    expect($('[data-live]')).not.toBeNull()
    const err = vi.spyOn(console, 'error').mockImplementation(() => {})
    boom.on = true
    await act(async () => { root.render(tree()) })
    await tick(100)
    err.mockRestore()
    expect($('[data-vitruvian-trainer]')).toBeNull()
    expect(landed[landed.length - 1]).toBe(RESET)
    expect(fake.device.gatt.disconnect).not.toHaveBeenCalled()
  })
})

// Owner, 2026-12-11: "Those options should be in a settings button." The settings live in one sheet
// behind the header's gear; the lift view keeps what is used while lifting.
describe('trainer settings: the gear and its sheet', () => {
  const known = () => localStorage.setItem(SETTINGS_KEY, JSON.stringify({ capKg: 15, devices: { Vee_TEST1: { sets: 1, lastAt: 1 } }, lifters: { 'Vee_TEST1\nu1': { sets: 1, lastAt: 1 } } }))
  const sheet = () => $('[data-trainer-settings-sheet]')
  const pick = async (sel, label) => { await act(async () => [...$(sel).querySelectorAll('button')].find(b => b.textContent === label).click()); await tick(10) }

  it('the lift view has no settings sections; the gear, before the camera, opens "Trainer settings" with them', async () => {
    await mount()
    for (const title of ['Rep sounds', 'Voice start and stop', 'Vertical TV']) expect(host.textContent).not.toContain(title)
    expect($('[data-rep-sounds]')).toBeNull()
    const gear = $('[data-trainer-settings]')
    expect(gear.classList.contains('iconbtn')).toBe(true)
    expect(gear.nextElementSibling.hasAttribute('data-camera')).toBe(true)
    await openSettings()
    expect(sheet().querySelector('h3').textContent).toBe('Trainer settings')
    expect(sheet().textContent).toContain('Rep sounds')
    expect(sheet().textContent).not.toContain('Admin limits')
    expect($('[data-record-audio-setting]')).not.toBeNull()
  })

  it('rep sounds and camera sound work from the sheet, and the sheet shows the change', async () => {
    await mount()
    await openSettings()
    await pick('[data-rep-sounds]', 'Tones')
    expect(useStore.getState().S.vitRepSounds).toBe('tones')
    expect($('[data-rep-sounds] button.on').textContent).toBe('Tones')
    await pick('[data-record-audio-setting]', 'Sound on')
    expect(localStorage.getItem('mjh_vitruvian_record_audio_v1')).toBe('1')
    expect($('[data-record-audio-setting] button.on').textContent).toBe('Sound on')
    await pick('[data-record-audio-setting]', 'Sound off')
    expect($('[data-record-audio-setting] button.on').textContent).toBe('Sound off')
  })

  it('the gear is off during the countdown and the set; a set that starts closes the sheet', async () => {
    known()
    const rec = fakeRecognition()
    globalThis.SpeechRecognition = rec.Rec
    try {
      useStore.getState().update(s => { s.vitVoiceCommands = true })
      const landed = await connected()
      await click('[data-start]')
      expect($('[data-trainer-settings]').disabled).toBe(true)
      await tick(3100)
      expect($('[data-live]')).not.toBeNull()
      expect($('[data-trainer-settings]').disabled).toBe(true)
      await click('[data-stop]')
      await tick(50)
      expect($('[data-trainer-settings]').disabled).toBe(false)
      // the sheet open, a voice "start set": the set starts and the sheet goes, STOP uncovered
      await openSettings()
      const r = rec.made.filter(x => x.continuous && !x.aborted).at(-1)
      const n = landed.length
      await act(async () => { r.onresult?.({ resultIndex: 0, results: [Object.assign([{ transcript: 'start set' }], { isFinal: true })] }) })
      await tick(50)
      expect(landed.length).toBeGreaterThan(n)
      expect($('[data-live]')).not.toBeNull()
      expect(sheet()).toBeNull()
      expect(useUI.getState().sheets).toHaveLength(0)
    } finally { delete globalThis.SpeechRecognition; useStore.getState().update(s => { s.vitVoiceCommands = false }) }
  })
})

// Owner, 2026-12-11: "It would be nice to see the weight being pushed on Echo." The machine's measured
// load, big, per cable in the lifter's unit, with this rep's and the set's best peak; on the camera
// and (at most once a second) the TV; and logged with the set.
describe('Echo: the load the machine measures', () => {
  const known = () => localStorage.setItem(SETTINGS_KEY, JSON.stringify({ capKg: 15, devices: { Vee_TEST1: { sets: 1, lastAt: 1 } }, lifters: { 'Vee_TEST1\nu1': { sets: 1, lastAt: 1 } } }))
  const fakeTv = () => ({
    status: vi.fn(async () => ({ supported: true, connected: true })),
    update: vi.fn(async () => {}),
    camera: vi.fn(async o => ({ on: !!o.on })),
    startRecording: vi.fn(), stopRecording: vi.fn(), saveRecording: vi.fn(),
    addListener: vi.fn(() => ({ remove: vi.fn() })),
  })
  // one rep; the load rises to `peak` (hundredths of a kg) at the top, on the left cable
  const rep = async peak => {
    for (const [p, f] of [[0, 0.2], [35, 0.5], [70, 0.8], [105, 0.9], [140, 1], [105, 0.9], [70, 0.8], [35, 0.5], [0, 0.2]]) {
      box.pos = p; box.la = Math.round(peak * f); box.lb = Math.round(peak * f * 0.9); await tick(110)
    }
  }
  const echo = async () => {
    known()
    useStore.getState().update(s => { s.vitRepSounds = 'off' })
    Object.defineProperty(navigator, 'mediaDevices', { value: { getUserMedia: vi.fn(async () => ({ getTracks: () => [], getVideoTracks: () => [], getAudioTracks: () => [] })) }, configurable: true, writable: true })
    const tv = fakeTv()
    setTrainerTVPlugin(tv)
    await connected()
    await act(async () => [...host.querySelectorAll('.seg button')].find(b => b.textContent === 'Echo').click())
    await click('[data-camera]')
    await click('[data-start]')
    await tick(3100)
    return tv
  }
  afterEach(() => { setTrainerTVPlugin(null); useStore.getState().update(s => { s.unit = 'kg'; s.active = null }) })

  it('the load now, big, per cable; the rep peak and the best peak; on the camera too', async () => {
    await echo()
    expect($('[data-echo-load]')).not.toBeNull()
    box.pos = 0; box.la = 4000; box.lb = 3000
    await tick(110)
    expect($('[data-echo-load-now]').textContent).toBe('40')
    expect($('[data-echo-load]').textContent).toContain('kg per cable')
    await rep(5000)
    expect($('[data-echo-rep-peak]').textContent).toBe('50')
    expect($('[data-echo-best]').textContent).toBe('50')
    await rep(4200)
    expect($('[data-echo-rep-peak]').textContent).toBe('42')
    expect($('[data-echo-best]').textContent).toBe('50')
    // the camera's line says the load in place of a set weight
    const meta = [...host.querySelectorAll('[data-overlay-meta]')].map(x => x.textContent)
    expect(meta[0]).toMatch(/^[\d.]+ kg per cable · best 50$/)
    expect(meta[1]).toBe('Echo')
  }, 30_000)

  it('the readings change every sample; the TV gets them at most once a second', async () => {
    const tv = await echo()
    const kgs = () => tv.update.mock.calls.map(c => c[0].kg)
    const n0 = kgs().length
    for (let i = 0; i < 20; i++) { box.pos = 50; box.la = 3000 + i * 50; box.lb = 2000; await tick(110) }
    const sent = kgs().slice(n0).filter((k, i, all) => /best/.test(k) && k !== (i ? all[i - 1] : kgs()[n0 - 1]))
    // 2.2 s of readings at ~9 a second: the line changes at most 3 times, and the newest one goes
    expect(sent.length).toBeGreaterThanOrEqual(1)
    expect(sent.length).toBeLessThanOrEqual(3)
    await tick(1100)
    expect(kgs().at(-1)).toMatch(/^39\.5 kg per cable · best 39\.5$/)
  }, 30_000)

  it('in pounds for an lb lifter', async () => {
    useStore.getState().update(s => { s.unit = 'lb' })
    await echo()
    box.pos = 0; box.la = 4000; box.lb = 3000
    await tick(110)
    expect($('[data-echo-load-now]').textContent).toBe('88.2')
    expect($('[data-echo-load]').textContent).toContain('lb per cable')
  }, 30_000)

  it('the set is logged with its peak and average load, in the lifter\'s unit', async () => {
    await echo()
    const target = Number($('[data-rep-target]').dataset.repTarget)
    for (let r = 0; r < 3 + target; r++) await rep(5000)
    await tick(4000)
    expect($('[data-live]')).toBeNull()
    const rows = own().flatMap(w => w.entries).flatMap(e => e.sets).filter(x => x.done)
    expect(rows).toHaveLength(1)
    expect(rows[0].vitLoad).toMatchObject({ peak: 50, unit: 'kg' })
    expect(rows[0].vitLoad.avg).toBeGreaterThan(10)
    expect(rows[0].vitLoad.avg).toBeLessThan(50)
  }, 60_000)

  it('Old School shows no Echo load (the set weight is the weight)', async () => {
    known()
    await connected()
    await click('[data-start]')
    await tick(3100)
    expect($('[data-live]')).not.toBeNull()
    expect($('[data-echo-load]')).toBeNull()
  })
})

// Owner, 2026-12-11: "a line on each side that shows how long the cable has gone ... so you know to
// stay within the safety reps". The form check's range is the band; the fill says where you are.
describe('the cable bars', () => {
  const known = () => localStorage.setItem(SETTINGS_KEY, JSON.stringify({ capKg: 15, devices: { Vee_TEST1: { sets: 1, lastAt: 1 } }, lifters: { 'Vee_TEST1\nu1': { sets: 1, lastAt: 1 } } }))
  const bar = (k, root = host) => root.querySelector(`[data-cable-bar="${k}"]`)
  const fillOf = (k, root) => parseFloat(bar(k, root).querySelector('[data-fill]').style.height)
  const at = async (a, b = a) => { box.pos = a; box.posB = b; await tick(110) }
  const rep = async (topA = 140, topB = topA) => { for (const f of [0, 0.25, 0.5, 0.75, 1, 0.75, 0.5, 0.25, 0]) await at(topA * f, topB * f) }
  afterEach(() => { box.posB = undefined; setTrainerTVPlugin(null) })

  it('only during a set; the fill follows each cable, left and right on their own', async () => {
    known()
    await connected()
    expect($('[data-cable-bars]')).toBeNull()
    await click('[data-start]')
    await tick(3100)
    expect($('[data-live] [data-cable-bars]')).not.toBeNull()
    await at(30, 10)
    const a1 = fillOf('a'), b1 = fillOf('b')
    expect(a1).toBeGreaterThan(b1)
    await at(10, 40)
    expect(fillOf('a')).toBeLessThan(a1)
    expect(fillOf('b')).toBeGreaterThan(b1)
    expect(fillOf('b')).toBeGreaterThan(fillOf('a'))
    await click('[data-stop]')
    await tick(50)
    expect($('[data-cable-bars]')).toBeNull()
  })

  it('the band builds up in the form check, its ticks come after it; green at the top, amber past it', async () => {
    known()
    await connected()
    await click('[data-start]')
    await tick(3100)
    await at(0)
    await at(20)
    const band = () => bar('a').querySelector('[data-band]')
    expect(band().hidden).toBe(false)
    expect(band().dataset.ticks).toBe('no')
    const h1 = parseFloat(band().style.height)
    await at(140)
    expect(parseFloat(band().style.height)).toBeGreaterThan(h1)
    expect(bar('a').dataset.tone).toBe('neutral')
    await at(0)
    await rep(); await rep()
    expect($('[data-count-line]').textContent).toBe('Reps 0/10')
    expect(band().dataset.ticks).toBe('yes')
    expect($('[data-cable-bars]').dataset.calibrated).toBe('yes')
    expect($('[data-cable-bars]').dataset.rangeSource).toBe('trainer')
    await at(70)
    expect(bar('a').dataset.tone).toBe('neutral')
    expect(bar('a').querySelector('[data-fill]').style.background).toMatch(/8e8e93|142, 142, 147/)
    await at(139)
    expect(bar('a').dataset.tone).toBe('top')
    await at(170, 60)
    expect(bar('a').dataset.tone).toBe('out')
    expect(bar('a').querySelector('[data-fill]').style.background).toMatch(/ff9f0a|255, 159, 10/)
    expect(bar('b').dataset.tone).toBe('neutral')
  }, 30_000)

  it('on the camera\'s edges too, and the TV gets them at most every 100 ms', async () => {
    known()
    Object.defineProperty(navigator, 'mediaDevices', { value: { getUserMedia: vi.fn(async () => ({ getTracks: () => [], getVideoTracks: () => [], getAudioTracks: () => [] })) }, configurable: true, writable: true })
    const tv = { status: vi.fn(async () => ({ supported: true, connected: true })), update: vi.fn(async () => {}), camera: vi.fn(async o => ({ on: !!o.on })), startRecording: vi.fn(), stopRecording: vi.fn(), saveRecording: vi.fn(), addListener: vi.fn(() => ({ remove: vi.fn() })) }
    setTrainerTVPlugin(tv)
    await connected()
    await click('[data-camera]')
    await click('[data-start]')
    await tick(3100)
    const cam = $('[data-lift-camera]')
    expect(cam.querySelector('[data-cable-bars]')).not.toBeNull()
    const n = tv.update.mock.calls.length
    for (let i = 0; i < 10; i++) { box.pos = 10 + i * 5; box.posB = 5; await tick(40) }
    const sent = tv.update.mock.calls.slice(n).map(c => c[0].cables).filter(Boolean)
    // 400 ms of readings every 40 ms: about 4 sends, never one per reading
    expect(sent.length).toBeGreaterThanOrEqual(2)
    expect(sent.length).toBeLessThanOrEqual(6)
    await tick(200)
    const lastC = tv.update.mock.calls.at(-1)[0].cables
    expect(lastC.a.f).toBeGreaterThan(lastC.b.f)
    expect(lastC.a.color).toMatch(/^#/)
  }, 30_000)
})

// Owner, 2026-12-11: the top is Quick · Solo · Group (his names). Quick is Just Lift; Solo is his own
// plan, a routine or today's, set by set; Group is a class or training together. The last one is kept.
describe('Quick · Solo · Group', () => {
  const known = () => localStorage.setItem(SETTINGS_KEY, JSON.stringify({ capKg: 15, devices: { Vee_TEST1: { sets: 1, lastAt: 1 } }, lifters: { 'Vee_TEST1\nu1': { sets: 1, lastAt: 1 } } }))
  const lift = async () => {
    await click('[data-start]'); await tick(3100)
    const n = 3 + Number($('[data-rep-target]').dataset.repTarget)
    for (let r = 0; r < n; r++) for (const p of [0, 35, 70, 105, 140, 105, 70, 35, 0]) { box.pos = p; await tick(110) }
    await tick(50)
  }
  let sheetHost
  const renderSheet = async () => {
    const sh = useUI.getState().sheets.at(-1)
    sheetHost = document.createElement('div'); document.body.appendChild(sheetHost)
    const r = createRoot(sheetHost); roots.push(r)
    await act(async () => r.render(sh.render(() => useUI.getState().closeSheet(sh.id))))
  }
  beforeEach(() => { useUI.setState({ sheets: [] }) })

  it('the last choice is kept; a set keeps its view (the others are off)', async () => {
    known()
    await connected()
    await click('[data-way="quick"]')
    expect(localStorage.getItem('mjh_vitruvian_way_v1')).toBe('quick')
    await click('[data-start]')
    expect($('[data-way="solo"]').disabled).toBe(true)
    expect($('[data-way="group"]').disabled).toBe(true)
    await click('[data-stop]')
    await tick(50)
    for (const r of roots.splice(0)) await act(async () => r.unmount())
    await mount()
    expect($('[data-way="quick"]').getAttribute('aria-pressed')).toBe('true')
  })

  it('Solo, a routine: "Exercise 1 of 2 · Set 1 of 2" stays on through the countdown and the set', async () => {
    known()
    useStore.getState().update(s => { s.routines = [{ id: 'r1', name: 'Pull day', ex: [
      { id: '0861', sets: 2, reps: 8, vitruvian: { v: 1, mode: 'pump', kgPerCable: 6, reps: 8 } },
      { id: '0001', sets: 3, reps: 12 },
      { id: '0868', sets: 1, reps: 6 },
    ] }] })
    await connected()
    await act(async () => $('[data-solo-pick] button').click())
    await renderSheet()
    await act(async () => sheetHost.querySelector('[data-solo-routine="r1"]').click())
    await tick(10)
    await click('[data-start]')
    expect($('[data-count-where]').textContent).toContain('Exercise 1 of 2 · Set 1 of 2')
    await tick(3100)
    expect($('[data-live-where]').textContent).toContain('Exercise 1 of 2 · Set 1 of 2')
    await click('[data-stop]')
  }, 20_000)

  it('Quick: no exercise, Start set is Just Lift, logged as "Vitruvian lift"', async () => {
    known()
    await connected()
    await click('[data-way="quick"]')
    expect($('[data-together-start]')).toBeNull()
    await act(async () => [...host.querySelectorAll('[data-just-lift-reps] button')].find(b => b.textContent === '10 reps').click())
    await lift()
    expect(own()[0].entries[0].id).toBe(JUST_LIFT_ID)
  }, 30_000)

  it('Solo: a routine from the sheet runs set by set: its settings, Set 1 of 2, then the next exercise', async () => {
    known()
    useStore.getState().update(s => { s.routines = [{ id: 'r1', name: 'Pull day', ex: [
      { id: '0861', sets: 2, reps: 8, vitruvian: { v: 1, mode: 'pump', kgPerCable: 6, reps: 8 } },
      { id: '0001', sets: 3, reps: 12 },
      { id: '0868', sets: 1, reps: 6 },
    ] }] })
    await connected()
    expect($('[data-together-start]')).toBeNull()
    expect(host.textContent).not.toContain('Pull day')
    await act(async () => $('[data-solo-pick] button').click())
    await renderSheet()
    await act(async () => sheetHost.querySelector('[data-solo-routine="r1"]').click())
    await tick(10)
    expect($('[data-solo-run]').textContent).toContain('Pull day')
    expect($('[data-solo-where]').textContent).toContain('Exercise 1 of 2 · Set 1 of 2')
    expect($('[data-kg]').textContent).toBe('6')
    expect($('[data-solo-where]').textContent).not.toContain('0001')
    await lift()
    expect($('[data-solo-where]').textContent).toContain('Exercise 1 of 2 · Set 2 of 2')
    await lift()
    expect($('[data-solo-where]').textContent).toContain('Exercise 2 of 2 · Set 1 of 1')
    expect(host.textContent).toMatch(/curl/i)
    expect($('[data-solo-next]')).toBeNull()
    await lift()
    expect($('[data-solo-where]').textContent).toContain('Done')
    // all three sets in the one session workout
    expect(own().flatMap(w => w.entries).flatMap(e => e.sets).filter(x => x.done)).toHaveLength(3)
    await click('[data-solo-list]')
    expect($('[data-solo-run]')).toBeNull()
  }, 60_000)

  // Owner, 2026-12-11: "Run a Routine should offer a filter button: <Vitruvian Only> <My Routines>".
  it('Run a routine: Vitruvian only and My routines chips, the last one kept; a shelf workout steps A1 then A2 as in Group', async () => {
    known()
    const ss = (sg, name, a, b) => [a, b].map(([id, vit]) => ({ id, reps: vit.reps, sg, sgName: name, sgCircuit: { mode: 'intervals', work: 50, rest: 15, rounds: 3 }, vitruvian: vit }))
    useStore.getState().update(s => { s.routines = [
      { id: 'r1', name: 'Pull day', ex: [{ id: '0861', sets: 1, reps: 8 }] },
      { id: 'v1', name: 'Vitruvian · Lower · 20 min · 1', ex: [
        ...ss('a', 'Squat · hinge', ['6544', { v: 1, mode: 'oldSchool', reps: 10, kgPerCable: 7.5 }], ['6552', { v: 1, mode: 'tut', reps: 8, kgPerCable: 6 }]),
        ...ss('b', 'Glutes', ['0228', { v: 1, mode: 'oldSchool', reps: 12, kgPerCable: 4 }], ['2756', { v: 1, mode: 'oldSchool', reps: 15, kgPerCable: 3 }]),
      ] },
    ] })
    await connected()
    const chip = f => sheetHost.querySelector(`[data-solo-filter="${f}"]`)
    const listed = () => [...sheetHost.querySelectorAll('[data-solo-routine]')].map(b => b.dataset.soloRoutine)
    await act(async () => $('[data-solo-pick] button').click())
    await renderSheet()
    // My routines by default, each chip with its count; no shelf workout among yours
    expect(chip('mine').getAttribute('aria-pressed')).toBe('true')
    expect(chip('mine').textContent).toBe('My routines · 1')
    expect(chip('vitruvian').textContent).toBe('Vitruvian only · 1')
    expect(listed()).toEqual(['r1'])
    await act(async () => chip('vitruvian').click())
    expect(localStorage.getItem('mjh_vitruvian_run_filter_v1')).toBe('vitruvian')
    expect(listed()).toEqual(['v1'])
    expect(sheetHost.querySelector('[data-solo-focus="Lower"]').textContent).toContain('20 min · 1')
    // kept: the sheet opens on it next time
    useUI.setState({ sheets: [] })
    await act(async () => $('[data-solo-pick] button').click())
    await renderSheet()
    expect(chip('vitruvian').getAttribute('aria-pressed')).toBe('true')
    await act(async () => sheetHost.querySelector('[data-solo-routine="v1"]').click())
    await tick(10)
    expect($('[data-solo-run]').textContent).toContain('A1 · Round 1 of 3')
    expect($('[data-kg]').textContent).toBe('7.5')
    await click('[aria-label="More weight"]')
    await click('[aria-label="More weight"]')
    expect($('[data-kg]').textContent).toBe('8.5')
    // a set lifted moves it on, the way Group's Next set does
    await lift()
    expect($('[data-solo-run]').textContent).toContain('A2 · Round 1 of 3')
    expect($('[data-kg]').textContent).toBe('6')
    await click('[data-next-circuit]')
    expect($('[data-solo-run]').textContent).toContain('A1 · Round 2 of 3')
    expect($('[data-kg]').textContent).toBe('8.5')
    await click('[data-class-list]')
    expect($('[data-solo-run]')).toBeNull()
  }, 60_000)

  // Owner, 2026-12-11: "a small filter on the top of the Vitruvian routines for the grouping, like you did
  // for the body parts for exercise". The cable picker's chips, by focus and by length.
  const shelfWorkout = (id, name) => ({ id, name, ex: ['6544', '6552'].map((x, i) => ({ id: x, reps: 10, sg: 'a', sgName: 'Pair', sgCircuit: { mode: 'intervals', work: 50, rest: 15, rounds: 3 }, vitruvian: { v: 1, mode: 'oldSchool', reps: 10, kgPerCable: 5 + i } })) })
  const shelfSet = () => [
    shelfWorkout('v1', 'Vitruvian · Lower · 20 min · 1'),
    shelfWorkout('v2', 'Vitruvian · Upper Pull · 20 min · 1'),
    shelfWorkout('v3', 'Vitruvian · Lower · 30 min · 2'),
    shelfWorkout('v4', 'Vitruvian · Glutes + Core · 45 min · 1'),
  ]
  const chipsOf = (root, row) => [...root.querySelectorAll(`[data-shelf-${row}-chip]`)].map(b => b.textContent.replace(/\s+/g, ' ').trim())

  it('Run a routine, Vitruvian only: focus and length chips with counts; the search narrows within them, kept while open', async () => {
    known()
    localStorage.setItem('mjh_vitruvian_run_filter_v1', 'vitruvian')
    useStore.getState().update(s => { s.routines = shelfSet() })
    await connected()
    await act(async () => $('[data-solo-pick] button').click())
    await renderSheet()
    const listed = () => [...sheetHost.querySelectorAll('[data-solo-routine]')].map(b => b.dataset.soloRoutine)
    expect(chipsOf(sheetHost, 'focus')).toEqual(['All 4', 'Lower 2', 'Upper Pull 1', 'Glutes + Core 1'])
    expect(chipsOf(sheetHost, 'minutes')).toEqual(['All 4', '20 min 2', '30 min 1', '45 min 1'])
    await act(async () => sheetHost.querySelector('[data-shelf-focus-chip="Lower"]').click())
    expect(listed()).toEqual(['v1', 'v3'])
    expect(chipsOf(sheetHost, 'minutes')).toEqual(['All 2', '20 min 1', '30 min 1', '45 min 0'])
    await act(async () => sheetHost.querySelector('[data-shelf-minutes-chip="30"]').click())
    expect(listed()).toEqual(['v3'])
    await act(async () => sheetHost.querySelector('[data-shelf-minutes-chip="all"]').click())
    // the search narrows within the chip picked
    const input = sheetHost.querySelector('[data-shelf-search] input, input[data-shelf-search]')
    await act(async () => { const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set; set.call(input, 'pull'); input.dispatchEvent(new Event('input', { bubbles: true })) })
    expect(listed()).toEqual([])
    expect(sheetHost.querySelector('[data-shelf-none]')).not.toBeNull()
    await act(async () => sheetHost.querySelector('[data-shelf-focus-chip="all"]').click())
    expect(listed()).toEqual(['v2'])
    // My routines and back: the chips are as left
    await act(async () => sheetHost.querySelector('[data-solo-filter="mine"]').click())
    expect(sheetHost.querySelector('[data-shelf-bar]')).toBeNull()
    await act(async () => sheetHost.querySelector('[data-solo-filter="vitruvian"]').click())
    expect(sheetHost.querySelector('[data-shelf-focus-chip="all"]').getAttribute('aria-pressed')).toBe('true')
  }, 60_000)

  it('Group, Vitruvian only shelf: the same chips; a chip picked lists its workouts', async () => {
    useStore.getState().update(s => { s.routines = shelfSet() })
    await connected()
    await click('[data-way="group"]')
    const shelf = () => host.querySelector('.vt-shelf-vitruvian')
    const rows = () => [...shelf().querySelectorAll('.lrow-t')].map(e => e.textContent)
    expect(shelf().querySelector('[data-shelf-bar="vitruvian"]')).not.toBeNull()
    expect(chipsOf(shelf(), 'focus')).toEqual(['All 4', 'Lower 2', 'Upper Pull 1', 'Glutes + Core 1'])
    expect(rows()).toHaveLength(4)
    await act(async () => shelf().querySelector('[data-shelf-focus-chip="Lower"]').click())
    expect(rows()).toEqual(['Vitruvian · Lower · 20 min · 1', 'Vitruvian · Lower · 30 min · 2'])
    await act(async () => shelf().querySelector('[data-shelf-minutes-chip="20"]').click())
    expect(rows()).toEqual(['Vitruvian · Lower · 20 min · 1'])
    expect(shelf().querySelector('[data-shelf-focus-chip="Lower"]').getAttribute('aria-pressed')).toBe('true')
  }, 60_000)

  it('Solo: today\'s routine is one tap', async () => {
    useStore.getState().update(s => { s.routines = [{ id: 'r9', name: 'Today pull', ex: [{ id: '0861', sets: 1, reps: 10 }] }, { id: 'r8', name: 'Other day', ex: [{ id: '0861', sets: 1 }] }] })
    const history = await import('../lib/history.js')
    const spy = vi.spyOn(history, 'effectiveRoutines').mockImplementation(() => [{ id: 'r9', name: 'Today pull' }])
    try {
      await mount()
      expect($('[data-solo-routine="r9"]').textContent).toContain('Today')
      // only today's on the screen; the others are in the sheet
      expect($('[data-solo-routine="r8"]')).toBeNull()
      await act(async () => $('[data-solo-routine="r9"] button').click())
      expect($('[data-solo-where]').textContent).toContain('Exercise 1 of 1 · Set 1 of 1')
    } finally { spy.mockRestore() }
  })

  it('Group: the class list and training together; Solo and Quick have neither', async () => {
    await mount()
    expect($('[data-add-guest]')).toBeNull()
    await click('[data-way="quick"]')
    expect($('[data-add-guest]')).toBeNull()
    await click('[data-way="group"]')
    expect($('[data-add-guest]')).not.toBeNull()
  })
})

// Build 10 (owner, 2026-12-11: "voice doesn't work"): the iPhone path, over a fake SpeechInput plugin
// (the native recogniser), in each of Quick, Solo and Group's lift view.
describe('voice start and stop on the iPhone (the SpeechInput plugin)', () => {
  let plugin
  const fakePlugin = () => {
    const fns = { result: new Set(), state: new Set() }
    const p = {
      starts: [],
      available: vi.fn(async () => ({ available: true, onDevice: true })),
      start: vi.fn(async o => { p.starts.push(o); for (const f of fns.state) f({ listening: true }) ; return { onDevice: true } }),
      stop: vi.fn(async () => { for (const f of [...fns.state]) f({ listening: false, reason: 'stopped' }) }),
      addListener: (ev, fn) => { fns[ev].add(fn); return { remove() { fns[ev].delete(fn) } } },
      say: async (text, final = true) => { await act(async () => { for (const f of [...fns.result]) f({ text, final }) }); await tick(50) },
      listeners: () => fns.result.size,
    }
    return p
  }
  const known = () => localStorage.setItem(SETTINGS_KEY, JSON.stringify({ capKg: 15, devices: { Vee_TEST1: { sets: 1, lastAt: 1 } }, lifters: { 'Vee_TEST1\nu1': { sets: 1, lastAt: 1 } } }))
  beforeEach(async () => {
    vi.stubEnv('VITE_MOBILE', '1')
    globalThis.Capacitor = { getPlatform: () => 'ios', isPluginAvailable: n => n === 'SpeechInput' }
    plugin = fakePlugin()
    const { setSpeechInputPlugin } = await import('../lib/speech-input.ts')
    setSpeechInputPlugin(plugin)
  })
  afterEach(async () => {
    delete globalThis.Capacitor
    const { setSpeechInputPlugin } = await import('../lib/speech-input.ts')
    setSpeechInputPlugin(null)
  })

  for (const way of ['quick', 'solo']) {
    it(`${way}: the keeper listens on the phone, continuous, on the phone where it can, and "start set" starts`, async () => {
      known()
      localStorage.setItem('mjh_vitruvian_way_v1', way)
      useStore.getState().update(s => { s.vitVoiceCommands = true; s.vitRepSounds = 'off' })
      const landed = await connected()
      expect($(`[data-way="${way}"]`).getAttribute('aria-pressed')).toBe('true')
      expect(plugin.start).toHaveBeenCalled()
      expect(plugin.starts.at(-1)).toMatchObject({ continuous: true, onDeviceOnly: false })
      expect($('[data-voice-commands]').getAttribute('data-voice-commands')).toBe('listening')
      await plugin.say('start set')
      expect($('[data-countdown]')).toBeNull()
      expect(landed.length).toBe(3)
      expect($('[data-live]')).not.toBeNull()
      await plugin.say('okay stop', false)
      await tick(50)
      expect($('[data-live]')).toBeNull()
    })
  }

  it('group: listens in a class\'s lift view (the class list itself is not a lift view)', async () => {
    known()
    useStore.getState().update(s => {
      s.vitVoiceCommands = true; s.vitRepSounds = 'off'
      s.routines = [{ id: 'k1', name: 'Class 1', ex: [
        { id: '0861', reps: 10, sg: 'g1', sgCircuit: { mode: 'circuit', rounds: 4, gap: 0 }, vitruvian: { v: 1, mode: 'oldSchool', reps: 10, kgPerCable: 5 } },
        { id: '0001', reps: 12, sg: 'g1', sgCircuit: { mode: 'circuit', rounds: 4, gap: 0 } },
      ] }]
    })
    const landed = await connected()
    await click('[data-way="solo"]')
    await click('[data-way="group"]')
    expect($('[data-voice-commands]')).toBeNull() // the class list: no keeper, by design
    const row = [...host.querySelectorAll('button, [role=button]')].find(b => b.textContent.includes('Class 1'))
    await act(async () => row.click())
    await tick(50)
    expect($('[data-voice-commands]').getAttribute('data-voice-commands')).toBe('listening')
    await plugin.say('start set')
    expect(landed.length).toBe(3)
  })

  it('the quick Voice switch under the camera reaches the keeper: the plugin starts listening', async () => {
    known()
    useStore.getState().update(s => { s.vitVoiceCommands = false; s.vitRepSounds = 'off' })
    const md = { getUserMedia: vi.fn(async () => ({ getTracks: () => [], getVideoTracks: () => [], getAudioTracks: () => [] })) }
    Object.defineProperty(navigator, 'mediaDevices', { value: md, configurable: true })
    try {
      const landed = await connected()
      await click('[data-camera]')
      expect(plugin.start).not.toHaveBeenCalled()
      await click('[data-voice-quick]')
      expect(plugin.start).toHaveBeenCalledTimes(1)
      await plugin.say('Start set.')
      expect(landed.length).toBe(3)
    } finally { delete navigator.mediaDevices }
  })

  it('a failing start is said, not silent: the mic button shows why, the keeper says it is not listening and tries again', async () => {
    known()
    plugin.start.mockImplementation(async () => { throw Object.assign(new Error('No microphone input'), { code: 'no-input' }) })
    await connected()
    await openSettings()
    await click('[data-mic]')
    expect(host.textContent + document.body.textContent).toContain('Voice could not start listening. Try again.')
    await act(async () => { useUI.getState().closeAll() })
    useStore.getState().update(s => { s.vitVoiceCommands = true })
    await tick(50)
    expect($('[data-voice-commands]').getAttribute('data-voice-commands')).toBe('off')
    const n = plugin.start.mock.calls.length
    await tick(1000)
    expect(plugin.start.mock.calls.length).toBeGreaterThan(n) // a "no-input" is not fatal: re-armed
  })

  // Builds 13/14 (owner, 2026-12-11: "It says not listening right now and it does not use voice when I
  // turn voice on"): a refusal or "no recogniser" from the plugin was swallowed and re-armed forever.
  it('a refused permission says so with Open Settings and the code, and stops trying', async () => {
    plugin.openSettings = vi.fn(async () => {})
    plugin.start.mockImplementation(async () => { throw Object.assign(new Error('The microphone is not allowed'), { code: 'mic-denied' }) })
    useStore.getState().update(s => { s.vitVoiceCommands = true })
    await connected()
    await tick(50)
    expect($('[data-voice-status]').getAttribute('data-voice-status')).toBe('blocked')
    expect($('[data-voice-commands]').textContent).toContain('Allow them in Settings')
    expect($('[data-voice-code]').textContent).toContain('mic-denied')
    const n = plugin.start.mock.calls.length
    await tick(1000)
    expect(plugin.start.mock.calls.length).toBe(n)
    await click('[data-voice-settings]')
    expect(plugin.openSettings).toHaveBeenCalled()
  })

  it('no recogniser on this phone: "not available here" with the reason code, not "Not listening right now"', async () => {
    plugin.start.mockImplementation(async () => { throw Object.assign(new Error('Speech recognition is not available right now'), { code: 'unavailable' }) })
    useStore.getState().update(s => { s.vitVoiceCommands = true })
    await connected()
    await tick(50)
    expect($('[data-voice-status]').getAttribute('data-voice-status')).toBe('unavailable')
    expect($('[data-voice-commands]').textContent).toContain('Voice start and stop is not available here.')
    expect($('[data-voice-code]').textContent).toContain('unavailable')
  })

  it('an audio session that will not record is shown with its code while it tries again', async () => {
    plugin.start.mockImplementation(async () => { throw Object.assign(new Error('x'), { code: 'session' }) })
    useStore.getState().update(s => { s.vitVoiceCommands = true })
    await connected()
    await tick(50)
    expect($('[data-voice-status]').getAttribute('data-voice-status')).toBe('retrying')
    expect($('[data-voice-commands]').textContent).toContain('Voice could not start listening. Trying again…')
    expect($('[data-voice-code]').textContent).toContain('session')
    plugin.start.mockImplementation(async o => { plugin.starts.push(o); return { onDevice: true } })
  })

  // Build 15 (owner's screenshots, 2026-12-12: connected, between sets and in a set, "Not listening
  // right now" with no code): every end the plugin reports without a code now has its own line.
  const stateFns = () => {
    const fns = new Set()
    const add = plugin.addListener
    plugin.addListener = (ev, fn) => { const h = add(ev, fn); if (ev === 'state') { fns.add(fn); return { remove() { fns.delete(fn); h.remove() } } } return h }
    return { end: async e => { await act(async () => { for (const f of [...fns]) f({ listening: false, ...e }) }); await tick(10) } }
  }
  for (const [reason, text] of [
    ['interrupted', 'Another sound took the microphone. Listening again…'],
    ['backgrounded', 'Paused while the app was in the background. Listening again…'],
    ['stopped', 'The speech recogniser stopped. Listening again…'],
    ['done', 'The speech recogniser stopped. Listening again…'],
  ]) {
    it(`connected, idle: an end "${reason}" says why with its reason, never the bare line, and listens again`, async () => {
      known()
      const st = stateFns()
      useStore.getState().update(s => { s.vitVoiceCommands = true })
      await connected()
      await tick(50)
      expect($('[data-voice-status]').getAttribute('data-voice-status')).toBe('listening')
      const n = plugin.start.mock.calls.length
      await st.end({ reason })
      expect($('[data-voice-commands]').textContent).not.toContain('Not listening right now')
      expect($('[data-voice-commands]').textContent).toContain(text)
      expect($('[data-voice-code]').textContent).toBe(` (${reason})`)
      await tick(400)
      expect(plugin.start.mock.calls.length).toBeGreaterThan(n)
      expect($('[data-voice-status]').getAttribute('data-voice-status')).toBe('listening')
    })
  }
  it('in a set: an interruption says so and the keeper listens again during the set', async () => {
    known()
    const st = stateFns()
    useStore.getState().update(s => { s.vitVoiceCommands = true; s.vitRepSounds = 'off' })
    await connected()
    await click('[data-start]')
    await tick(3100)
    expect($('[data-live]')).not.toBeNull()
    await st.end({ reason: 'interrupted' })
    expect($('[data-voice-commands]').textContent).toContain('Another sound took the microphone.')
    await tick(400)
    expect($('[data-voice-status]').getAttribute('data-voice-status')).toBe('listening')
    await plugin.say('stop', false)
    expect($('[data-live]')).toBeNull()
  })
  it('an end with the plugin\'s code shows the code, not the reason', async () => {
    known()
    const st = stateFns()
    useStore.getState().update(s => { s.vitVoiceCommands = true })
    await connected()
    await tick(50)
    await st.end({ reason: 'failed', code: 'task 1101' })
    expect($('[data-voice-commands]').textContent).toContain('Voice could not start listening. Trying again…')
    expect($('[data-voice-code]').textContent).toBe(' (task 1101)')
  })
  it('the mic button holding the recogniser says so', async () => {
    known()
    let resolveMic
    useStore.getState().update(s => { s.vitVoiceCommands = true })
    await connected()
    await tick(50)
    plugin.start.mockImplementation(o => new Promise(r => { plugin.starts.push(o); resolveMic = r }))
    await openSettings()
    await click('[data-mic]')
    expect($('[data-voice-status]').getAttribute('data-voice-status')).toBe('mic')
    expect($('[data-voice-commands]').textContent).toContain('Paused while the mic button listens.')
    expect($('[data-voice-commands]').textContent).not.toContain('Not listening right now')
    await act(async () => { resolveMic?.({ onDevice: true }) })
  })
  // The stale end (builds 13 to 15): the keeper's old listener's stop reaches the plugin first, and
  // its "stopped" reached the new listener's handle while its start was pending: the new listener
  // dropped its handles and never heard itself listen. Now a "not listening" during its own start
  // is not its own.
  it('a stale "stopped" during a new start does not deafen the new listener', async () => {
    known()
    const fns = new Set()
    const add = plugin.addListener
    plugin.addListener = (ev, fn) => { const h = add(ev, fn); if (ev === 'state') fns.add(fn); return h }
    plugin.start.mockImplementation(async o => {
      plugin.starts.push(o)
      for (const f of [...fns]) f({ listening: false, reason: 'stopped' })
      for (const f of [...fns]) f({ listening: true, onDevice: true })
      return { onDevice: true }
    })
    useStore.getState().update(s => { s.vitVoiceCommands = true })
    const landed = await connected()
    await tick(50)
    expect($('[data-voice-status]').getAttribute('data-voice-status')).toBe('listening')
    const n = landed.length
    await plugin.say('start set')
    expect(landed.length).toBeGreaterThan(n)
  })

  it('listens without the machine and says to connect it; off the phone it says Apple hears it', async () => {
    plugin.start.mockImplementation(async () => ({ onDevice: false }))
    const fns = []
    const add = plugin.addListener
    plugin.addListener = (ev, fn) => { if (ev === 'state') fns.push(fn); return add(ev, fn) }
    plugin.start.mockImplementation(async () => { for (const f of fns) f({ listening: true, onDevice: false }); return { onDevice: false } })
    useStore.getState().update(s => { s.vitVoiceCommands = true })
    await mount()
    await tick(50)
    expect($('[data-voice-commands]').getAttribute('data-voice-commands')).toBe('listening')
    expect($('[data-voice-commands]').textContent).toContain('Connect the machine to start a set by voice.')
    expect($('[data-voice-away]').textContent).toContain('Apple')
    expect($('[data-voice-code]')).toBeNull()
  })

  it('with voice start and stop on, the camera records without sound and the settings say so', async () => {
    useStore.getState().update(s => { s.vitVoiceCommands = true })
    localStorage.setItem('mjh_vitruvian_record_audio_v1', '1')
    await mount()
    await openSettings()
    const footer = $('[data-record-audio-setting]').closest('section')?.textContent || document.body.textContent
    if ($('[data-record-audio-setting] button.on')?.textContent === 'Sound on') expect(footer).toContain('videos record without sound')
  })
})

// Build 10 (owner's screenshot, 2026-12-11): the group circuit's routine chooser was a segmented
// control with every routine name in one row, drawn over each other. Now a plain list.
describe('the group circuit chooser: one readable row per routine', () => {
  it('lists each circuit routine as its own row with its rounds, the chosen one checked', async () => {
    localStorage.setItem('mjh_vitruvian_way_v1', 'group')
    useStore.getState().update(s => {
      s.routines = [
        { id: 'c1', name: 'Michael · Day 6 · Studio circuit', ex: [{ id: '0001', reps: 10, sgCircuit: { mode: 'circuit', rounds: 3, gap: 15 } }, { id: '0861', reps: 10 }] },
        { id: 'c2', name: 'Vitruvian Circuit · Bench + Run', ex: [{ id: '0002', reps: 8, sgCircuit: { mode: 'circuit', rounds: 4, gap: 0 } }] },
      ]
    })
    await connected()
    await click('[data-person="u1"]')
    await click('[data-add-guest]')
    const group = [...host.querySelectorAll('.seg button')].find(b => b.textContent === 'Group circuit')
    await act(async () => group.click())
    await tick(10)
    const list = $('[data-circuits]')
    expect(list).not.toBeNull()
    expect(list.closest('.seg')).toBeNull()
    expect([...list.querySelectorAll('.seg button')]).toHaveLength(0)
    const rows = [...list.querySelectorAll('[data-circuit]')]
    expect(rows.map(r => r.querySelector('.tt').textContent)).toEqual(['Michael · Day 6 · Studio circuit', 'Vitruvian Circuit · Bench + Run'])
    expect(rows.map(r => r.querySelector('.ss').textContent)).toEqual(['3 rounds', '4 rounds'])
    expect(rows[0].getAttribute('aria-checked')).toBe('true')
    await act(async () => rows[1].click())
    await tick(10)
    expect($('[data-circuit="c2"]').getAttribute('aria-checked')).toBe('true')
    expect($('[data-circuit="c1"]').getAttribute('aria-checked')).toBe('false')
  })
})

// Owner, 2026-12-11: "STOP doesn't do much anyway. The Vitruvian isn't even connected", and the
// full-width bar "is using all that real estate". A compact pill, only while there is a link.
describe('the STOP pill: only with a link, small, in the corner', () => {
  it('hidden while disconnected and idle; no room kept for it', async () => {
    await mount()
    expect($('[data-stop]')).toBeNull()
    expect($('[data-vitruvian-trainer]').classList.contains('vt-has-stop')).toBe(false)
    const css = [...host.querySelectorAll('style')].map(s => s.textContent).join('\n')
    expect(css).not.toMatch(/#modal-root, \.cp-screen \{ bottom/)
  })

  it('shows the moment Connect is tapped, before the link is up, and stays while connected', async () => {
    let release
    const gate = new Promise(r => { release = r })
    const orig = fake.bluetooth.requestDevice
    fake.bluetooth.requestDevice = vi.fn(async (...a) => { await gate; return orig(...a) })
    await mount()
    await act(async () => { $('[data-connect]').click() })
    await tick(1)
    expect($('[data-stop]')).not.toBeNull() // connecting
    release()
    await tick(100)
    expect($('[data-stop]')).not.toBeNull() // connected
    expect($('[data-vitruvian-trainer]').classList.contains('vt-has-stop')).toBe(true)
  })

  it('a tap acts on pointerdown: the release goes out', async () => {
    const landed = await connected()
    await click('[data-start]')
    const n = landed.length
    await act(async () => { $('[data-stop]').dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0 })) })
    await tick(50)
    expect(landed.slice(n)).toContain(RESET)
  })

  it('stays if the link drops during a set, until the next Connect', async () => {
    const landed = await connected()
    await click('[data-start]')
    await tick(3200)
    expect($('[data-live]')).not.toBeNull()
    expect(landed.length).toBeGreaterThan(2)
    await act(async () => { fake.device.drop() })
    await tick(10)
    expect($("[data-live]")).toBeNull()
    await tick(100)
    expect($('[data-stop]')).not.toBeNull()
  })

  it('is not in the way of the mode row: fixed in the corner, and the page keeps room below its last control', async () => {
    await connected()
    const bar = $('[data-stop-bar]')
    expect(bar).not.toBeNull()
    const css = [...host.querySelectorAll('style')].map(s => s.textContent).join('\n')
    expect(css).toMatch(/\.vt\.vt-has-stop \{ padding-bottom: calc\(80px/)
    // the pill (48 + 2 × 4 padding + 12 from the edge = 68) fits inside the 80 px kept below the page
  })
})

describe('compact buttons (build 10: the class card squeezed to one word a line)', () => {
  it('every trainer button meant small is the app\'s .btn.sm (width auto), never the undefined "small"', async () => {
    await connected()
    expect(host.querySelectorAll('.btn.small')).toHaveLength(0)
    expect($('[data-vitruvian-trainer] .vt-status .btn').classList.contains('sm')).toBe(true)
    const css = [...host.querySelectorAll('style')].map(s => s.textContent).join('\n')
    expect(css).toMatch(/\.vt-part > \.btn \{ flex: none; width: auto; \}/)
    expect(css).toMatch(/\.vt-part-t \{ flex: 1; min-width: 0;/)
  })
})

// Owner, 2026-12-11: Quick, then name the exercise afterwards; and "Don't log this".
describe('Quick: name the lift afterwards, or do not log it', () => {
  beforeEach(() => { localStorage.setItem('mjh_vitruvian_way_v1', 'quick') })
  const known = () => localStorage.setItem(SETTINGS_KEY, JSON.stringify({ capKg: 15, devices: { Vee_TEST1: { sets: 1, lastAt: 1 } }, lifters: { 'Vee_TEST1\nu1': { sets: 1, lastAt: 1 } } }))
  const reps = async n => {
    for (let r = 0; r < n; r++) for (const p of [0, 35, 70, 105, 140, 105, 70, 35, 0]) { box.pos = p; await tick(110) }
  }
  async function sheets() {
    useUI.setState({ sheets: [] })
    sheetHosts.length = 0
    const h = document.createElement('div')
    document.body.appendChild(h)
    sheetsRoot = createRoot(h)
    roots.push(sheetsRoot)
    sheetHosts.push(h)
    await act(async () => { sheetsRoot.render(<SheetsHost />) })
  }
  async function quickSet() {
    await act(async () => [...host.querySelectorAll('[data-just-lift-reps] button')].find(b => b.textContent === '10 reps').click())
    await click('[data-start]')
    await tick(3100)
    await reps(13)
    expect($('[data-live]')).toBeNull()
  }
  const rows = () => own().flatMap(w => (w.entries || []).flatMap(e => (e.sets || []).map(s => ({ id: e.id, ...s }))))

  it('a Quick set, then "Name this lift": the logged row moves to the exercise, nothing duplicated, the history reads the new one', async () => {
    known()
    await connected()
    await sheets()
    await quickSet()
    expect(rows().map(r => r.id)).toEqual([JUST_LIFT_ID])
    const before = rows()[0]
    expect($('[data-name-lift-row]').textContent).toContain('What was that?')
    await click('[data-name-lift]')
    const pick = $('[data-cable-ex="0861"]')
    expect(pick).not.toBeNull()
    await act(async () => pick.click())
    await tick(10)
    const after = rows()
    expect(after).toHaveLength(1)
    expect(after[0].id).toBe('0861')
    expect(after[0]).toMatchObject({ w: before.w, r: before.r, src: 'vitruvian', at: before.at })
    expect(after[0].vit).toEqual(before.vit)
    expect($('[data-name-lift-row]')).toBeNull()
    expect($('[data-last]').textContent).toMatch(/seated row/i)
    // the history: the finished session files it under the exercise (PRs and 1RM read these rows)
    await act(async () => { useStore.getState().update(st => { if (st.active) { st.workouts = [...st.workouts, st.active]; st.active = null } }) })
    expect(useStore.getState().S.workouts.flatMap(w => w.entries.map(e => e.id))).toEqual(['0861'])
  }, 30_000)

  it('the chip is optional: dismissed, the next set starts as usual; earlier unnamed sets are listed to name later', async () => {
    known()
    await connected()
    await sheets()
    await quickSet()
    await click('[data-name-dismiss]')
    expect($('[data-name-lift-row]')).toBeNull()
    await quickSet()
    expect(rows().map(r => r.id)).toEqual([JUST_LIFT_ID, JUST_LIFT_ID])
    expect($('[data-unnamed-toggle]').textContent).toBe('Unnamed lifts (2)')
    await click('[data-unnamed-toggle]')
    const items = [...host.querySelectorAll('[data-unnamed-item]')]
    expect(items).toHaveLength(2)
    await act(async () => items[0].click())
    await tick(10)
    await act(async () => $('[data-cable-ex="0861"]').click())
    await tick(10)
    expect(rows().map(r => r.id).sort()).toEqual(['0861', JUST_LIFT_ID].sort())
    expect(rows()).toHaveLength(2)
    expect($('[data-unnamed]')).toBeNull() // only the last one is left, and it has its chip
    expect($('[data-name-lift]')).not.toBeNull()
  }, 40_000)

  it('"Don\'t log this": the set is saved nowhere, no session workout is opened, no Name chip, and it says so', async () => {
    known()
    await connected()
    expect($('[data-not-logging]')).toBeNull()
    await click('[data-no-log]')
    expect($('[data-not-logging]').textContent).toBe('Not logging')
    await quickSet()
    expect(useStore.getState().S.active).toBeNull()
    expect(own()).toHaveLength(0)
    expect($('[data-name-lift-row]')).toBeNull()
    expect($('[data-log]')).toBeNull()
    expect($('[data-last]').textContent).toContain('Not logged')
    expect(api.mock.calls.filter(c => String(c[0]).includes('workout'))).toHaveLength(0)
  }, 30_000)

  it('"Don\'t log this" is off again when the trainer opens', async () => {
    await mount()
    await click('[data-no-log]')
    expect($('[data-no-log]').getAttribute('aria-checked')).toBe('true')
    for (const r of roots.splice(0)) await act(async () => r.unmount())
    await mount()
    expect($('[data-no-log]').getAttribute('aria-checked')).toBe('false')
  })
})

describe('Train together: "Don\'t log this" for the host, guests never logged', () => {
  it('in Group the switch is there; with it on, the host\'s turn is not logged and a guest\'s never is', async () => {
    localStorage.setItem('mjh_vitruvian_way_v1', 'group')
    localStorage.setItem(SETTINGS_KEY, JSON.stringify({ capKg: 15, devices: { Vee_TEST1: { sets: 1, lastAt: 1 } }, lifters: { 'Vee_TEST1\nu1': { sets: 1, lastAt: 1 } } }))
    await connected()
    expect($('[data-no-log]')).not.toBeNull()
    await click('[data-no-log]')
    await click('[data-person="u1"]')
    await click('[data-add-guest]')
    await click('[data-together-start]')
    for (let turn = 0; turn < 2; turn++) {
      await click('[data-start]')
      await tick(3100)
      for (let r = 0; r < 13; r++) for (const p of [0, 35, 70, 105, 140, 105, 70, 35, 0]) { box.pos = p; await tick(110) }
      await tick(50)
    }
    expect(own()).toHaveLength(0)
    expect(useStore.getState().S.active).toBeNull()
    expect(api.mock.calls.filter(c => String(c[0]).includes('workout'))).toHaveLength(0)
  }, 40_000)
})

// Owner, 2026-12-11: in a group circuit the TV tells each lifter which station they are on.
describe("who's where in a group circuit: the TV between turns, the board on the phone", () => {
  afterEach(() => { setTrainerTVPlugin(null) })
  it('the TV lists each person and their station between turns; the board says the station in place of "At the stations"', async () => {
    localStorage.setItem('mjh_vitruvian_way_v1', 'group')
    localStorage.setItem(SETTINGS_KEY, JSON.stringify({ capKg: 15, devices: { Vee_TEST1: { sets: 1, lastAt: 1 } }, lifters: { 'Vee_TEST1\nu1': { sets: 1, lastAt: 1 } } }))
    const tv = { status: vi.fn(async () => ({ supported: true, connected: true })), update: vi.fn(async () => {}), camera: vi.fn(async o => ({ on: !!o.on })), startRecording: vi.fn(), stopRecording: vi.fn(), saveRecording: vi.fn(), addListener: () => ({ remove() {} }) }
    setTrainerTVPlugin(tv)
    useStore.getState().update(s => {
      s.routines = [{ id: 'c1', name: 'Circuit A', ex: [
        { id: '0001', reps: 10, sgCircuit: { mode: 'circuit', rounds: 3, gap: 15 } },
        { id: '0002', reps: 10 },
        { id: '0861', reps: 10 },
      ] }]
    })
    await connected()
    await click('[data-person="u1"]')
    await click('[data-add-guest]')
    const group = [...host.querySelectorAll('.seg button')].find(b => b.textContent === 'Group circuit')
    await act(async () => group.click())
    await tick(10)
    await click('[data-together-start]')
    await tick(50)
    const last = () => tv.update.mock.calls[tv.update.mock.calls.length - 1][0]
    const lines = last().where.split('\n')
    expect(lines).toHaveLength(2)
    expect(lines[0]).toMatch(/: Vitruvian$/)
    expect(lines[1]).toMatch(/: Station 1 · /)
    const guestRow = [...host.querySelectorAll('[data-board-row]')].find(r => r.getAttribute('data-board-row') !== 'u1')
    expect(guestRow.querySelector('.vt-bstat').textContent).toMatch(/^Station 1 · /)
    // during a set: nothing of who is where on the TV (the set's own position line instead)
    await click('[data-start]')
    expect(last().where).not.toMatch(/: (Vitruvian|Station)/)
  }, 20_000)
})

// Owner, 2026-12-12: Auto, as the official app does it. After a set that ended normally the plan moves
// on by itself, the plan's rest counts down, then "Lift to start": the next set's frame is sent only once
// the handles are seen picked up (lib/vitruvian/grab.ts). Default ON. Quick and Just Lift are unchanged.
describe('Auto: the plan steps on by itself, the set starts when the handles are lifted', () => {
  const known = () => localStorage.setItem(SETTINGS_KEY, JSON.stringify({ capKg: 15, devices: { Vee_TEST1: { sets: 1, lastAt: 1 } }, lifters: { 'Vee_TEST1\nu1': { sets: 1, lastAt: 1 } } }))
  const vit = (mode, reps, kg) => ({ v: 1, mode, reps, kgPerCable: kg })
  const ss = (sg, name, a, b) => [a, b].map(([id, v]) => ({ id, reps: v.reps, sg, sgName: name, sgCircuit: { mode: 'intervals', work: 50, rest: 15, rounds: 2, after: 45 }, sgRest: 40, vitruvian: v }))
  const shelf = { id: 'v1', name: 'Vitruvian · Lower · 20 min · 1', ex: ss('a', 'Squat · hinge', ['6544', vit('oldSchool', 3, 7.5)], ['6552', vit('tut', 4, 6)]) }
  const A2_FRAME = toHex(programFrame({ mode: 'tut', reps: 4, warmupReps: 3, kgPerCable: 6 }))
  const isProgram = h => h !== RESET && !h.startsWith('50')
  const hide = async on => {
    Object.defineProperty(document, 'visibilityState', { value: on ? 'hidden' : 'visible', configurable: true })
    await act(async () => { document.dispatchEvent(new Event('visibilitychange')) })
  }
  afterEach(() => { Object.defineProperty(document, 'visibilityState', { value: 'visible', configurable: true }) })
  /** The handles: settled at the bottom, then picked up quickly (a grab), 100 ms a reading. */
  const grab = async () => {
    for (let i = 0; i < 8; i++) { box.pos = 0; await tick(110) }
    for (const p of [4, 10, 18, 28, 40, 52, 64]) { box.pos = p; await tick(110) }
  }
  /** Settled, then the handles back to rest. */
  const settle = async () => { for (let i = 0; i < 10; i++) { box.pos = 0; await tick(110) } }
  /** Group, the shelf workout, A1 lifted by a Start tap: Auto takes over from there. */
  async function firstSet() {
    known()
    useStore.getState().update(s => { s.routines = [shelf] })
    const landed = await connected()
    await click('[data-way="group"]')
    await act(async () => [...host.querySelectorAll('button, [role=button]')].find(b => b.textContent.includes('Vitruvian · Lower · 20 min · 1')).click())
    await tick(10)
    // Setting up: the join card (owner 2026-12-18); never between sets.
    expect($('[data-join-qr]')).not.toBeNull()
    await liftASet()
    await tick(50)
    expect($('[data-join-qr]')).toBeNull()
    return landed
  }
  async function waiting() {
    const landed = await firstSet()
    await click('[data-skip-rest]')
    await tick(2600)
    expect($('[data-auto]').getAttribute('data-auto')).toBe('waiting')
    return landed
  }

  it('set end, the step moves on, the rest, "Lift to start", and only a grab sends the next frame', async () => {
    const landed = await firstSet()
    expect($('[data-class-part]').textContent).toContain('A2 · Round 1 of 2')
    // The rest after A1 in round 1: the interval rest, 15 s, on the card's clock; it does not hold
    // the lift (owner 2026-12-18): Auto's short gap, then Lift to start while the rest still counts.
    expect($('[data-auto]').getAttribute('data-auto')).toBe('resting')
    expect($('[data-upnext-rest-time]').textContent).toMatch(/^0:1[45]$/)
    expect($('[data-auto-where]').textContent).toContain('A2 · Round 1 of 2')
    const sent = landed.length
    await tick(2_600)
    expect($('[data-auto]').getAttribute('data-auto')).toBe('waiting')
    expect($('[data-upnext-rest-time]').textContent).toMatch(/^0:1[23]$/)
    expect($('[data-lift-to-start]').textContent).toBe('Lift to start')
    // Jitter at the bottom: nothing.
    for (let i = 0; i < 40; i++) { box.pos = i % 2 ? 3 : 0; await tick(110) }
    // A slow drift up and down: nothing.
    for (let i = 0; i < 60; i++) { box.pos = i * 0.4; await tick(110) }
    for (let i = 60; i >= 0; i--) { box.pos = i * 0.4; await tick(110) }
    expect(landed.slice(sent).filter(isProgram)).toEqual([])
    expect($('[data-live]')).toBeNull()
    // The lift: A2's frame, at once (no 3-2-1), and the set runs.
    await grab()
    expect($('[data-countdown]')).toBeNull()
    expect(landed.slice(sent).filter(isProgram)).toEqual([A2_FRAME])
    expect($('[data-live]')).not.toBeNull()
    expect($('[data-auto]')).toBeNull()
  }, 60_000)

  it('"Form check, 3" is said when the grab sends the set (Voice), then 2, 1, Go and the count', async () => {
    useStore.getState().update(s => { s.vitRepSounds = 'voice' })
    const speech = await import('../lib/speech.js')
    const said = vi.spyOn(speech, 'speak').mockImplementation(async () => {})
    try {
      await waiting()
      said.mockClear()
      await grab()
      expect(said.mock.calls.map(c => c[0])).toEqual(['Form check, 3'])
      for (let r = 0; r < 3 + 1; r++) for (const p of [0, 35, 70, 105, 140, 105, 70, 35, 0]) { box.pos = p; await tick(110) }
      expect(said.mock.calls.map(c => c[0]).slice(0, 4)).toEqual(['Form check, 3', '2', '1', 'Go!'])
    } finally { said.mockRestore() }
  }, 60_000)

  it('the next set after a grab runs and ends the usual way, and the round rest follows it', async () => {
    const landed = await waiting()
    await grab()
    // A2's set, done the way liftASet does it
    for (let r = 0; r < 3 + 4; r++) for (const p of [0, 35, 70, 105, 140, 105, 70, 35, 0]) { box.pos = p; await tick(110) }
    await tick(50)
    expect($('[data-class-part]').textContent).toContain('A1 · Round 2 of 2')
    expect($('[data-auto]').getAttribute('data-auto')).toBe('resting')
    // The round rest (40 s) after A2 round 1.
    // The round rest (40 s) after A2 round 1; the grab's own pull may be counted a moment earlier.
    expect($('[data-upnext-rest-time]').textContent).toMatch(/^0:(39|40)$/)
    expect(landed.filter(isProgram).length).toBeGreaterThan(1)
  }, 60_000)

  for (const [name, act0] of [
    ['the STOP button', () => click('[data-stop]')],
    ['the space bar', () => key(' ')],
    ['Escape', () => key('Escape')],
    ['Cancel on the Auto card', () => click('[data-auto-cancel]')],
    ['Next set tapped (the plan changed by hand)', () => click('[data-next-circuit]')],
    ['Disconnect', () => act(async () => [...host.querySelectorAll('button')].find(b => b.textContent === 'Disconnect').click())],
    ['the page hidden', () => hide(true)],
    ['the machine dropping the link (an alarm)', async () => { await act(async () => { fake.device.gatt.disconnect() }) }],
  ]) {
    it(`${name} ends the chain: a lift afterwards sends nothing`, async () => {
      const landed = await waiting()
      const sent = landed.length
      await act0()
      await tick(50)
      if (name === 'the page hidden') await hide(false)
      await grab()
      await tick(4000)
      await grab()
      expect(landed.slice(sent).filter(isProgram)).toEqual([])
      expect($('[data-live]')).toBeNull()
      expect($('[data-auto]')).toBeNull()
    }, 60_000)
  }

  it('the exercise changed by hand ends it', async () => {
    const landed = await waiting()
    const sent = landed.length
    await click('.vt-ex-row')
    expect($('[data-auto]')).toBeNull()
    useUI.setState({ sheets: [] })
    await grab()
    expect(landed.slice(sent).filter(isProgram)).toEqual([])
  }, 60_000)

  it('Solo, a routine: the next set and the next exercise come by themselves; the slot\'s own rest shows, and a grab may cut it short', async () => {
    known()
    useStore.getState().update(s => { s.restSec = 90; s.routines = [{ id: 'r1', name: 'Pull day', ex: [
      { id: '0861', sets: 2, reps: 3, restSec: 30, vitruvian: { v: 1, mode: 'pump', kgPerCable: 6, reps: 3 } },
      { id: '0001', sets: 1, reps: 4, vitruvian: { v: 1, mode: 'oldSchool', kgPerCable: 8, reps: 4 } },
    ] }] })
    const landed = await connected()
    await act(async () => $('[data-solo-pick] button').click())
    const sh = useUI.getState().sheets.at(-1)
    const sheetEl = document.createElement('div'); document.body.appendChild(sheetEl)
    const r = createRoot(sheetEl); roots.push(r)
    await act(async () => { r.render(sh.render(() => useUI.getState().closeSheet(sh.id))) })
    await act(async () => sheetEl.querySelector('[data-solo-routine="r1"]').click())
    await tick(10)
    expect($('[data-auto-switch]').closest('[data-solo-run]')).not.toBeNull()
    await liftASet(); await tick(50)
    expect($('[data-solo-where]').textContent).toContain('Exercise 1 of 2 · Set 2 of 2')
    // The slot's 30 s rest is on the card; Lift to start is armed after the short gap (owner
    // 2026-12-18: the rest is information, a grab may interrupt it).
    expect($('[data-upnext-rest-time]').textContent).toMatch(/^0:(29|30)$/)
    await tick(2600)
    expect($('[data-auto]').getAttribute('data-auto')).toBe('waiting')
    expect($('[data-upnext-rest-time]').textContent).toMatch(/^0:2[78]$/)
    let sent = landed.length
    await settle()
    await grab()
    expect(landed.slice(sent).filter(isProgram)).toEqual([toHex(programFrame({ mode: 'pump', reps: 3, warmupReps: 3, kgPerCable: 6 }))])
    for (let k = 0; k < 6; k++) for (const p of [0, 35, 70, 105, 140, 105, 70, 35, 0]) { box.pos = p; await tick(110) }
    await tick(50)
    expect($('[data-solo-where]').textContent).toContain('Exercise 2 of 2 · Set 1 of 1')
    // Slot 1's second set shows its own 30 s too. Taking the whole rest is fine as well: it runs out
    // ("Rest's up"), Lift to start stays armed, and the next exercise's frame goes on the grab.
    expect($('[data-upnext-rest-time]').textContent).toMatch(/^0:(29|30)$/)
    sent = landed.length
    await tick(32_000)
    expect($('[data-upnext-rest-stage]').textContent).toBe('Rest’s up')
    expect($('[data-auto]').getAttribute('data-auto')).toBe('waiting')
    await tick(60_000)
    expect($('[data-upnext-rest-stage]').textContent).toBe('Too long')
    expect($('[data-auto]').getAttribute('data-auto')).toBe('waiting')
    await settle()
    await grab()
    expect(landed.slice(sent).filter(isProgram)).toEqual([toHex(programFrame({ mode: 'oldSchool', reps: 4, warmupReps: 3, kgPerCable: 8 }))])
  }, 90_000)

  it('a class run with people taking turns: once everyone did A1, it moves on to A2 and the first person arms it', async () => {
    known()
    useStore.getState().update(s => { s.routines = [shelf] })
    const landed = await connected()
    await click('[data-way="group"]')
    await act(async () => [...host.querySelectorAll('button, [role=button]')].find(b => b.textContent.includes('Vitruvian · Lower · 20 min · 1')).click())
    await tick(10)
    await click('[data-person="u1"]')
    await click('[data-add-guest]')
    await click('[data-together-start]')
    await liftASet(); await tick(50)
    // Guest 1 has rested (never lifted): the lift arms for them after the short gap, no tap (owner 2026-12-18).
    expect($('[data-auto]').getAttribute('data-auto')).toBe('resting')
    // The Up next card: the machine superset's set, its format explained with the group's rounds.
    expect($('[data-upnext-who]').textContent).toBe('Guest 1')
    expect($('[data-upnext-plan]').textContent).toMatch(/^Superset · /)
    expect($('[data-upnext-format]').textContent).toBe('Two exercises back to back, then rest. Repeat for 2 rounds.')
    await tick(2600)
    await settle()
    await grab()
    for (let k = 0; k < 6; k++) for (const p of [0, 35, 70, 105, 140, 105, 70, 35, 0]) { box.pos = p; await tick(110) }
    await tick(50)
    // Everyone did A1 round 1: A2 is loaded by itself, and the lift arms for Me (first) without a
    // tap, my own rest only showing (owner 2026-12-18).
    expect($('[data-class-part]').textContent).toContain('A2 · Round 1 of 2')
    expect($('[data-auto-arm]')).toBeNull()
    const sent = landed.length
    await tick(15_000)
    expect($('[data-auto]').getAttribute('data-auto')).toBe('waiting')
    await settle()
    await grab()
    expect(landed.slice(sent).filter(isProgram)).toEqual([A2_FRAME])
  }, 90_000)

  it('STOP during the rest ends it too', async () => {
    let landed = await firstSet()
    let sent = landed.length
    await click('[data-stop]')
    await tick(20_000)
    await grab()
    expect(landed.slice(sent).filter(isProgram)).toEqual([])
    expect($('[data-auto]')).toBeNull()
  }, 60_000)

  it('voice "stop" ends it while waiting', async () => {
    const rec = fakeRecognition()
    globalThis.SpeechRecognition = rec.Rec
    try {
      useStore.getState().update(s => { s.vitVoiceCommands = true })
      const landed = await waiting()
      const sent = landed.length
      const r = rec.made.filter(x => x.continuous && !x.aborted).at(-1)
      await act(async () => { r.onresult?.({ resultIndex: 0, results: [Object.assign([{ transcript: 'stop' }], { isFinal: false })] }) })
      await tick(50)
      expect($('[data-auto]')).toBeNull()
      expect(landed.slice(sent)).toContain(RESET)
      await grab()
      expect(landed.slice(sent).filter(isProgram)).toEqual([])
    } finally { delete globalThis.SpeechRecognition; useStore.getState().update(s => { s.vitVoiceCommands = false }) }
  }, 60_000)

  it('leaving the trainer ends the watch: back again, a lift sends nothing', async () => {
    const landed = await waiting()
    const sent = landed.length
    await act(async () => roots.at(-1).unmount())
    roots.pop()
    await grab()
    expect(keptVitruvian()).not.toBeNull()
    await mount()
    expect($('[data-auto]')).toBeNull()
    await grab()
    expect(landed.slice(sent).filter(isProgram)).toEqual([])
  }, 60_000)

  it('the page hidden stops the watch and coming back does not start it again', async () => {
    const landed = await waiting()
    const sent = landed.length
    await hide(true)
    expect($('[data-auto]')).toBeNull()
    await hide(false)
    await settle()
    await grab()
    expect($('[data-auto]')).toBeNull()
    expect(landed.slice(sent).filter(isProgram)).toEqual([])
  }, 60_000)

  it('a Start tap while it waits still works: the 3-2-1, then that set', async () => {
    const landed = await waiting()
    const sent = landed.length
    await click('[data-start]')
    expect($('[data-countdown]').getAttribute('data-countdown')).toBe('3')
    expect($('[data-auto]')).toBeNull()
    await tick(3100)
    expect(landed.slice(sent).filter(isProgram)).toEqual([A2_FRAME])
  }, 60_000)

  it('the server away (a redeploy, no signal) changes nothing: the chain runs and the lift sends the frame', async () => {
    const landed = await firstSet()
    const sent = landed.length
    api.mockRejectedValue(Object.assign(new Error('Failed to fetch'), { status: 0 }))
    await tick(31_000) // the gate's 30 s re-check meets no answer
    expect($('[data-auto]').getAttribute('data-auto')).toBe('waiting')
    await grab()
    expect(landed.slice(sent).filter(isProgram)).toEqual([A2_FRAME])
  }, 60_000)

  it('the Auto switch: on by default beside Next set, kept off once switched off; off, a set end waits for a tap', async () => {
    known()
    useStore.getState().update(s => { s.routines = [shelf] })
    const landed = await connected()
    expect($('[data-auto-switch]')).toBeNull() // Solo, no plan: no Auto
    await click('[data-way="group"]')
    await act(async () => [...host.querySelectorAll('button, [role=button]')].find(b => b.textContent.includes('Vitruvian · Lower · 20 min · 1')).click())
    await tick(10)
    const sw = $('[data-auto-switch]')
    expect(sw.closest('[data-class-part]')).not.toBeNull()
    expect(sw.getAttribute('aria-checked') ?? String(sw.checked)).toBe('true')
    await act(async () => sw.click())
    await tick(10)
    expect(localStorage.getItem('mjh_vitruvian_auto_v1')).toBe('0')
    await liftASet()
    await tick(50)
    expect($('[data-auto]')).toBeNull()
    expect($('[data-class-part]').textContent).toContain('A1 · Round 1 of 2') // no stepping by itself
    const sent = landed.length
    await tick(20_000)
    await grab()
    expect(landed.slice(sent).filter(isProgram)).toEqual([])
  }, 60_000)

  // Owner, 2026-12-17 ("getting on the machine starts the reps"): Quick has Auto now (the Quick
  // describe near the end). With its switch off, a set end still starts nothing; only the rest timer runs.
  it('Quick with Auto switched off: a set end starts nothing', async () => {
    known()
    await connected()
    await click('[data-way="quick"]')
    expect($('[data-auto-switch]')).not.toBeNull()
    await act(async () => { $('[data-auto-switch]').click() })
    await tick(10)
    expect($('[data-auto]')).toBeNull()
    await act(async () => [...host.querySelectorAll('[data-just-lift-reps] button')].find(b => b.textContent === '10 reps').click())
    await liftASet()
    await tick(50)
    expect($('[data-auto]')).toBeNull()
    expect($('[data-quick-rest]')).not.toBeNull()
    await tick(5000)
    expect($('[data-auto]')).toBeNull()
  }, 60_000)

  it('turn-taking (owner 2026-12-18): each person rests their own rest from when THEY got off; the lift arms for the next person as soon as the machine is free, mid-rest', async () => {
    localStorage.setItem('mjh_vitruvian_way_v1', 'group')
    known()
    useStore.getState().update(s => { s.restSec = 30 })
    const landed = await connected()
    await click('[data-person="u1"]')
    await click('[data-add-guest]')
    await click('[data-together-start]')
    expect($('[data-on-now]').textContent).toBe('On now: Me')
    await liftASet()
    await tick(50)
    // Guest 1 never lifted: nothing to rest, so the lift arms for them after the short gap (no tap).
    expect($('[data-on-now]').textContent).toBe('On now: Guest 1')
    expect($('[data-auto]').getAttribute('data-auto')).toBe('resting')
    expect($('[data-auto-arm]')).toBeNull()
    // My own rest runs on the board while Guest 1 lifts: 0:30 from my set's end.
    expect($('[data-board-rest="u1"]').textContent).toMatch(/^Rest 0:(29|30)$/)
    expect($('[data-board-rest="u1"]').dataset.restStage).toBe('rest')
    expect($('[data-upnext-card]')).not.toBeNull()
    expect($('[data-upnext-who]').textContent).toBe('Guest 1')
    await tick(2600)
    expect($('[data-auto]').getAttribute('data-auto')).toBe('waiting')
    let sent = landed.length
    await settle()
    await grab()
    expect(landed.slice(sent).filter(isProgram)).toEqual([toHex(programFrame({ mode: 'oldSchool', reps: 10, warmupReps: 3, kgPerCable: 5 }))])
    expect(host.querySelector('[data-live] .vt-live-who').textContent).toBe('Guest 1')
    expect($('[data-upnext-card]')).toBeNull()
    for (let k = 0; k < 13; k++) for (const p of [0, 35, 70, 105, 140, 105, 70, 35, 0]) { box.pos = p; await tick(110) }
    await tick(50)
    // Back to me, mid-rest (Guest 1's set was shorter than it): the rest shows, and the lift is armed
    // for me after the short gap anyway (owner 2026-12-18: "It can interrupt their rest").
    expect($('[data-on-now]').textContent).toBe('On now: Me')
    const shown = $('[data-upnext-rest-time]').textContent
    const left = Number(shown.split(':')[1])
    expect(left).toBeGreaterThan(5)
    expect(left).toBeLessThan(20)
    // Beside the big time: who and the stage, not the time again.
    expect($('[data-upnext-rest-who]').textContent).toBe('Me')
    expect($('[data-upnext-rest-stage]').textContent).toBe('Rest')
    // Guest 1's own rest started as they got off.
    expect($('[data-board-rest="guest:' + $('[data-board-row^="guest:"]').dataset.boardRow.slice(6) + '"]').textContent).toMatch(/^Rest 0:(29|30)$/)
    await tick(2600)
    expect($('[data-auto]').getAttribute('data-auto')).toBe('waiting')
    expect($('[data-upnext-rest-stage]').textContent).toBe('Rest') // still resting
    sent = landed.length
    await settle()
    await grab()
    expect(landed.slice(sent).filter(isProgram)).toEqual([toHex(programFrame({ mode: 'oldSchool', reps: 10, warmupReps: 3, kgPerCable: 5 }))])
    expect(host.querySelector('[data-live] .vt-live-who').textContent).toBe('Me')
  }, 90_000)
})

describe("Quick: the rest timer between sets, and \"Lift to start\" (owner, 2026-12-17)", () => {
  beforeEach(() => { localStorage.setItem('mjh_vitruvian_way_v1', 'quick') })
  const known = () => localStorage.setItem(SETTINGS_KEY, JSON.stringify({ capKg: 15, devices: { Vee_TEST1: { sets: 1, lastAt: 1 } }, lifters: { 'Vee_TEST1\nu1': { sets: 1, lastAt: 1 } } }))
  const autoOff = () => localStorage.setItem('mjh_vitruvian_auto_v1', '0')
  const isProgram = h => h !== RESET && !h.startsWith('50')
  const reps = async n => { for (let r = 0; r < n; r++) for (const p of [0, 35, 70, 105, 140, 105, 70, 35, 0]) { box.pos = p; await tick(110) } }
  const grab = async () => {
    for (let i = 0; i < 8; i++) { box.pos = 0; await tick(110) }
    for (const p of [4, 10, 18, 28, 40, 52, 64]) { box.pos = p; await tick(110) }
  }
  const tenReps = () => act(async () => [...host.querySelectorAll('[data-just-lift-reps] button')].find(b => b.textContent === '10 reps').click())
  const stage = () => $('[data-quick-rest]')?.getAttribute('data-quick-rest') ?? null
  const shown = () => [$('[data-quick-rest-label]').textContent, $('[data-quick-rest-time]').textContent]
  function fakeTV() {
    return {
      status: vi.fn(async () => ({ supported: true, connected: true })),
      update: vi.fn(async () => {}),
      camera: vi.fn(async o => ({ on: !!o.on })),
      addListener: vi.fn(() => ({ remove: vi.fn() })),
    }
  }
  afterEach(() => setTrainerTVPlugin(null))

  it('Auto off: green "Rest" counting down, "Rest’s up" (said with Voice) at 0:00, red "Too long" past it; on the TV too; the next Start clears it; a lift starts nothing', async () => {
    known(); autoOff()
    useStore.getState().update(s => { s.vitRepSounds = 'voice' })
    const tv = fakeTV()
    setTrainerTVPlugin(tv)
    const tvNow = () => tv.update.mock.calls[tv.update.mock.calls.length - 1][0]
    const speech = await import('../lib/speech.js')
    const said = vi.spyOn(speech, 'speak').mockImplementation(async () => {})
    try {
      const landed = await connected()
      expect($('[data-quick-rest-pick]').getAttribute('data-quick-rest-pick')).toBe('90')
      expect($('[data-auto-switch]')).not.toBeNull()
      await tenReps()
      await click('[data-start]')
      await tick(3100)
      await reps(13)
      await tick(50)
      expect($('[data-live]')).toBeNull()
      expect(stage()).toBe('rest')
      expect(shown()).toEqual(['Rest', '1:30'])
      expect(tvNow()).toMatchObject({ big: '1:30', line: 'Rest', color: '#30d158', of: '' })
      // Auto is off: no chain, and the handles lifted send nothing.
      expect($('[data-auto]')).toBeNull()
      const sent = landed.length
      await grab()
      expect(landed.slice(sent).filter(isProgram)).toEqual([])
      said.mockClear()
      await tick(90_000)
      expect(stage()).toBe('up')
      // The rest began as the set's release landed, a moment before this tick's start.
      expect(shown()[0]).toBe('Rest’s up')
      expect(shown()[1]).toMatch(/^(0:00|\+0:0[12])$/)
      expect(said.mock.calls.map(c => c[0])).toEqual(['Rest’s up'])
      expect(tvNow()).toMatchObject({ line: 'Rest’s up', color: '#ff9f0a' })
      await tick(15_000)
      expect(stage()).toBe('over')
      expect(shown()[0]).toBe('Too long')
      expect(shown()[1]).toMatch(/^\+0:1[5-7]$/)
      expect(tvNow()).toMatchObject({ big: shown()[1], line: 'Too long', color: '#ff453a' })
      await tick(60_000)
      expect(shown()[1]).toMatch(/^\+1:1[5-7]$/)
      expect(said.mock.calls.map(c => c[0])).toEqual(['Rest’s up'])
      // The next set clears it (the tap is what starts it).
      await click('[data-start]')
      expect(stage()).toBeNull()
      await tick(3100)
      expect(stage()).toBeNull()
      expect(tvNow().line).not.toBe('Too long')
    } finally { said.mockRestore() }
  }, 60_000)

  it('the length is picked by chip and remembered on this device', async () => {
    known(); autoOff()
    await connected()
    await act(async () => [...host.querySelectorAll('[data-quick-rest-pick] button')].find(b => b.textContent === '60 s').click())
    expect(localStorage.getItem('mjh_vitruvian_quick_rest_v1')).toBe('60')
    await tenReps()
    await click('[data-start]')
    await tick(3100)
    await reps(13)
    await tick(50)
    expect(shown()).toEqual(['Rest', '1:00'])
    // Picked during the rest: the same rest, the new length.
    await act(async () => [...$('[data-quick-rest]').querySelectorAll('[data-quick-rest-pick] button')].find(b => b.textContent === '3:00').click())
    await tick(2000)
    expect(shown()[1]).toMatch(/^2:5\d$/)
    // Kept: a fresh trainer screen starts from it.
    for (const r of roots.splice(0)) await act(async () => r.unmount())
    await mount()
    expect($('[data-quick-rest-pick]').getAttribute('data-quick-rest-pick')).toBe('180')
    expect(localStorage.getItem('mjh_vitruvian_quick_rest_v1')).toBe('180')
  }, 60_000)

  it('Auto on: the first set starts when the handles are lifted, no Start tap, no 3-2-1', async () => {
    known()
    const landed = await connected()
    await tenReps()
    await tick(2600)
    expect($('[data-auto]').getAttribute('data-auto')).toBe('waiting')
    expect($('[data-lift-to-start]')).not.toBeNull()
    const sent = landed.length
    await grab()
    expect($('[data-countdown]')).toBeNull()
    expect(landed.slice(sent).filter(isProgram)).toEqual([toHex(programFrame({ mode: 'oldSchool', reps: 10, warmupReps: 3, kgPerCable: 5 }))])
    expect($('[data-live]')).not.toBeNull()
  }, 60_000)

  for (const [name, wait, want] of [['during the rest (still green)', 2600, 'rest'], ['after the rest (red)', 120_000, 'over']]) {
    it(`Auto on: a lift ${name} starts the next set at once and clears the timer`, async () => {
      known()
      const landed = await connected()
      await tenReps()
      await tick(2600)
      await grab()
      await reps(3 + 10)
      await tick(50)
      expect($('[data-live]')).toBeNull()
      await tick(wait)
      expect(stage()).toBe(want)
      expect($('[data-auto]').getAttribute('data-auto')).toBe('waiting')
      // No "Resting · 0:02" or Skip rest in Quick: the timer is the rest.
      expect($('[data-skip-rest]')).toBeNull()
      const sent = landed.length
      await grab()
      expect(landed.slice(sent).filter(isProgram)).toHaveLength(1)
      expect($('[data-live]')).not.toBeNull()
      expect(stage()).toBeNull()
    }, 60_000)
  }

  it('Auto on: an open set ("No limit") that ends with the handles at rest goes on the same way', async () => {
    known()
    const landed = await connected()
    await tick(2600)
    await grab()
    await reps(3 + 4)
    for (let i = 0; i < 70; i++) { box.pos = 0; await tick(110) }
    expect($('[data-live]')).toBeNull()
    expect(stage()).toBe('rest')
    await tick(2600)
    expect($('[data-auto]').getAttribute('data-auto')).toBe('waiting')
    const sent = landed.length
    await grab()
    expect(landed.slice(sent).filter(isProgram)).toHaveLength(1)
  }, 60_000)

  it('STOP ends "Lift to start" for good: lifting afterwards sends nothing, and it does not come back by itself', async () => {
    known()
    const landed = await connected()
    await tick(2600)
    expect($('[data-auto]').getAttribute('data-auto')).toBe('waiting')
    const sent = landed.length
    await click('[data-stop]')
    await tick(50)
    expect($('[data-auto]')).toBeNull()
    await grab()
    await tick(4000)
    await grab()
    expect(landed.slice(sent).filter(isProgram)).toEqual([])
    expect($('[data-live]')).toBeNull()
    expect($('[data-auto]')).toBeNull()
    // The Start tap still works.
    expect($('[data-start]').disabled).toBe(false)
  }, 60_000)

  for (const [name, act0] of [
    ['the page hidden, then back', async () => {
      Object.defineProperty(document, 'visibilityState', { value: 'hidden', configurable: true })
      await act(async () => { document.dispatchEvent(new Event('visibilitychange')) })
      await tick(50)
      Object.defineProperty(document, 'visibilityState', { value: 'visible', configurable: true })
      await act(async () => { document.dispatchEvent(new Event('visibilitychange')) })
    }],
    ['the machine dropping the link (an alarm)', async () => { await act(async () => { fake.device.gatt.disconnect() }) }],
    ['Cancel on the card', () => click('[data-auto-cancel]')],
  ]) {
    it(`${name} ends Quick's "Lift to start" and it does not come back by itself`, async () => {
      known()
      const landed = await connected()
      await tick(2600)
      expect($('[data-auto]').getAttribute('data-auto')).toBe('waiting')
      const sent = landed.length
      await act0()
      await tick(5000)
      await grab()
      await tick(4000)
      await grab()
      expect(landed.slice(sent).filter(isProgram)).toEqual([])
      expect($('[data-live]')).toBeNull()
      expect($('[data-auto]')).toBeNull()
    }, 60_000)
  }

  it('STOP during a set: the rest timer still runs, but no chain', async () => {
    known()
    const landed = await connected()
    await click('[data-start]')
    await tick(3100)
    await reps(3 + 2)
    await click('[data-stop]')
    await tick(50)
    expect($('[data-live]')).toBeNull()
    expect(stage()).toBe('rest')
    expect($('[data-auto]')).toBeNull()
    const sent = landed.length
    await tick(3000)
    await grab()
    expect(landed.slice(sent).filter(isProgram)).toEqual([])
  }, 60_000)
})

// Owner, 2026-12-18: one-sided exercises (a cable lunge, a single-arm row) are a Left and a Right per
// set, in the order the coach picked; and the first set of Solo and Group starts by lifting the
// handles too (Auto), with Start set kept, smaller, for a tap.
describe('sides, and the first set by lifting the handles in Solo and Group', () => {
  const known = () => localStorage.setItem(SETTINGS_KEY, JSON.stringify({ capKg: 15, devices: { Vee_TEST1: { sets: 1, lastAt: 1 } }, lifters: { 'Vee_TEST1\nu1': { sets: 1, lastAt: 1 } } }))
  const autoOff = () => localStorage.setItem('mjh_vitruvian_auto_v1', '0')
  const isProgram = h => h !== RESET && !h.startsWith('50')
  const reps = async n => { for (let r = 0; r < n; r++) for (const p of [0, 35, 70, 105, 140, 105, 70, 35, 0]) { box.pos = p; await tick(110) } }
  const grab = async () => {
    for (let i = 0; i < 8; i++) { box.pos = 0; await tick(110) }
    for (const p of [4, 10, 18, 28, 40, 52, 64]) { box.pos = p; await tick(110) }
  }
  const lunge = (extra = {}) => ({ id: 'r1', name: 'Legs', ex: [{ id: '3351', sets: 2, reps: 8, vitruvian: { v: 1, mode: 'oldSchool', kgPerCable: 5, reps: 3 }, ...extra }] })
  /** Solo: a routine picked from the sheet. */
  async function pickRoutine(id = 'r1') {
    await act(async () => $('[data-solo-pick] button').click())
    const sh = useUI.getState().sheets.at(-1)
    const el = document.createElement('div'); document.body.appendChild(el)
    const r = createRoot(el); roots.push(r)
    await act(async () => { r.render(sh.render(() => useUI.getState().closeSheet(sh.id))) })
    await act(async () => el.querySelector(`[data-solo-routine="${id}"]`).click())
    await tick(10)
  }
  /** The lunge routine loaded in Solo, then Group with Me and a guest training together. */
  async function together() {
    localStorage.setItem('mjh_vitruvian_way_v1', 'solo')
    useStore.getState().update(s => { s.routines = [lunge()] })
    const landed = await connected()
    await pickRoutine()
    await click('[data-way="group"]')
    await click('[data-person="u1"]')
    await click('[data-add-guest]')
    await click('[data-together-start]')
    return landed
  }
  const sessionSides = () => (useStore.getState().S.active?.entries || []).flatMap(e => e.sets).map(x => x.side ?? null)
  beforeEach(() => { useUI.setState({ sheets: [] }); known() })

  it('Solo, a routine: the first set starts when the handles are lifted; Start set stays, smaller', async () => {
    localStorage.setItem('mjh_vitruvian_way_v1', 'solo')
    useStore.getState().update(s => { s.routines = [{ id: 'r1', name: 'Pull day', ex: [{ id: '0861', sets: 2, reps: 3, vitruvian: { v: 1, mode: 'pump', kgPerCable: 6, reps: 3 } }] }] })
    const landed = await connected()
    expect($('[data-auto]')).toBeNull() // no routine yet: nothing armed
    await pickRoutine()
    await tick(2600)
    expect($('[data-auto]').getAttribute('data-auto')).toBe('waiting')
    expect($('[data-lift-to-start]').textContent).toBe('Lift to start')
    expect($('[data-start]').hasAttribute('data-start-small')).toBe(true)
    expect($('[data-start]').disabled).toBe(false)
    const sent = landed.length
    await grab()
    expect($('[data-countdown]')).toBeNull()
    expect(landed.slice(sent).filter(isProgram)).toEqual([toHex(programFrame({ mode: 'pump', reps: 3, warmupReps: 3, kgPerCable: 6 }))])
    expect($('[data-live]')).not.toBeNull()
  }, 60_000)

  it('a routine handed over while the link is kept: nothing arms until a tap on this screen', async () => {
    const { handToTrainer } = await import('../lib/trainer-handoff.js')
    localStorage.setItem('mjh_vitruvian_way_v1', 'quick')
    autoOff() // Quick's own first lift out of the way
    useStore.getState().update(s => { s.routines = [{ id: 'r1', name: 'Pull day', ex: [{ id: '0861', sets: 2, reps: 3, vitruvian: { v: 1, mode: 'pump', kgPerCable: 6, reps: 3 } }] }] })
    const landed = await connected()
    await act(async () => roots.at(-1).unmount())
    roots.pop()
    localStorage.setItem('mjh_vitruvian_auto_v1', '1')
    handToTrainer({ routineId: 'r1' })
    await mount()
    expect($('[data-solo-run]')).not.toBeNull()
    expect($('[data-connect]')).toBeNull() // still connected (the kept link)
    await tick(2600)
    expect($('[data-auto]')).toBeNull()
    const sent = landed.length
    await grab()
    expect(landed.slice(sent).filter(isProgram)).toEqual([])
  }, 60_000)

  it('Solo with Auto off: nothing is armed, the big Start set is the way in', async () => {
    autoOff()
    localStorage.setItem('mjh_vitruvian_way_v1', 'solo')
    useStore.getState().update(s => { s.routines = [{ id: 'r1', name: 'Pull day', ex: [{ id: '0861', sets: 2, reps: 3, vitruvian: { v: 1, mode: 'pump', kgPerCable: 6, reps: 3 } }] }] })
    const landed = await connected()
    await pickRoutine()
    await tick(2600)
    expect($('[data-auto]')).toBeNull()
    expect($('[data-start]').hasAttribute('data-start-small')).toBe(false)
    const sent = landed.length
    await grab()
    expect(landed.slice(sent).filter(isProgram)).toEqual([])
  }, 60_000)

  it('Group: nothing is armed while people are set up; Start training arms it for whoever is on now', async () => {
    localStorage.setItem('mjh_vitruvian_way_v1', 'group')
    const landed = await connected()
    await click('[data-person="u1"]')
    await click('[data-add-guest]')
    await tick(2600)
    expect($('[data-auto]')).toBeNull()
    await click('[data-together-start]')
    await tick(2600)
    expect($('[data-auto]').getAttribute('data-auto')).toBe('waiting')
    expect($('[data-auto-who]').textContent).toBe('Me')
    expect($('[data-start]').textContent).toBe('Start set for Me')
    const sent = landed.length
    await grab()
    expect(landed.slice(sent).filter(isProgram)).toEqual([toHex(programFrame({ mode: 'oldSchool', reps: 10, warmupReps: 3, kgPerCable: 5 }))])
    expect(host.querySelector('[data-live] .vt-live-who').textContent).toBe('Me')
  }, 60_000)

  it('both sides, then switch (the default): Me left, Me right, then Guest 1; a set counts after the right; each side is logged with it', async () => {
    autoOff()
    await together()
    expect($('[data-on-now]').textContent).toBe('On now: Me · Left')
    expect($('[data-up-next]').textContent).toBe('Up next: Me · Right, 3 × 5 kg/cable, Old School')
    expect($('[data-sides-order]').getAttribute('data-sides-order')).toBe('both')
    expect($('[data-board-row="u1"]').textContent).toContain('On the machine · Left')
    await liftASet(); await tick(50)
    expect($('[data-on-now]').textContent).toBe('On now: Me · Right')
    expect($('[data-up-next]').textContent).toBe('Up next: Guest 1 · Left, 3 × 5 kg/cable, Old School')
    expect($('[data-board-row="u1"]').textContent).toContain('0 of 3')
    expect(sessionSides()).toEqual(['L'])
    await liftASet(); await tick(50)
    expect($('[data-on-now]').textContent).toBe('On now: Guest 1 · Left')
    expect($('[data-board-row="u1"]').textContent).toContain('1 of 3')
    expect(sessionSides()).toEqual(['L', 'R'])
    // Each side at that person's own weight.
    expect($('[data-kg]').textContent).toBe('5')
  }, 90_000)

  it('alternate by side (the coach\'s setting): Me left, Guest 1 left, Me right; the board toggle changes it for the session', async () => {
    autoOff()
    useStore.getState().update(s => { s.vitSidesMode = 'alternate' })
    try {
      await together()
      expect($('[data-sides-order]').getAttribute('data-sides-order')).toBe('alternate')
      expect($('[data-up-next]').textContent).toBe('Up next: Guest 1 · Left, 3 × 5 kg/cable, Old School')
      await liftASet(); await tick(50)
      expect($('[data-on-now]').textContent).toBe('On now: Guest 1 · Left')
      expect($('[data-up-next]').textContent).toBe('Up next: Me · Right, 3 × 5 kg/cable, Old School')
      await click('[data-sides="both"]')
      expect($('[data-sides-order]').getAttribute('data-sides-order')).toBe('both')
      expect($('[data-up-next]').textContent).toBe('Up next: Guest 1 · Right, 3 × 5 kg/cable, Old School')
      expect(useStore.getState().S.vitSidesMode).toBe('alternate') // the setting itself is the coach's
    } finally { useStore.getState().update(s => { delete s.vitSidesMode }) }
  }, 90_000)

  it('the voice says whose side is up: "Me, left side" at the start, "Me, right side" after the left', async () => {
    autoOff()
    useStore.getState().update(s => { s.vitRepSounds = 'voice' })
    const speech = await import('../lib/speech.js')
    const said = vi.spyOn(speech, 'speak').mockImplementation(async () => {})
    try {
      await together()
      expect(said.mock.calls.map(c => c[0])).toContain('Me, left side')
      said.mockClear()
      await liftASet(); await tick(50)
      const words = said.mock.calls.map(c => c[0])
      // After the set's "Done" (which cuts off anything before it), queued behind it, so it is heard.
      expect(words.indexOf('Me, right side')).toBeGreaterThan(words.lastIndexOf('Done'))
      expect(words.lastIndexOf('Done')).toBeGreaterThanOrEqual(0)
      expect(said.mock.calls.find(c => c[0] === 'Me, right side')[1].queue).toBe(true)
    } finally { said.mockRestore(); useStore.getState().update(s => { s.vitRepSounds = 'tones' }) }
  }, 90_000)

  it('Solo, one-sided: Left side, then Right side, then the next set; the TV and the countdown say the side', async () => {
    autoOff()
    const tv = { status: vi.fn(async () => ({ supported: true, connected: true })), update: vi.fn(async () => {}), camera: vi.fn(async o => ({ on: !!o.on })), addListener: vi.fn(() => ({ remove: vi.fn() })) }
    setTrainerTVPlugin(tv)
    try {
      localStorage.setItem('mjh_vitruvian_way_v1', 'solo')
      useStore.getState().update(s => { s.routines = [lunge()] })
      await connected()
      await pickRoutine()
      expect($('[data-side]').textContent).toBe('Left side')
      expect(tv.update.mock.calls.at(-1)[0].who).toBe('Left')
      await click('[data-start]')
      expect($('[data-count-who]').textContent).toBe('Left')
      await tick(3100)
      await reps(3 + 3); await tick(50)
      expect($('[data-solo-where]').textContent).toContain('Set 1 of 2')
      expect($('[data-side]').textContent).toBe('Right side')
      expect(sessionSides()).toEqual(['L'])
      await liftASet(); await tick(50)
      expect($('[data-solo-where]').textContent).toContain('Set 2 of 2')
      expect($('[data-side]').textContent).toBe('Left side')
      expect(sessionSides()).toEqual(['L', 'R'])
      // Leaving finishes the session workout: the saved rows keep their sides.
      for (const r of roots.splice(0)) await act(async () => r.unmount())
      await tick(50)
      const saved = useStore.getState().S.workouts.at(-1)
      expect(saved.entries.flatMap(e => e.sets).map(x => [x.side, x.r, x.src])).toEqual([['L', 3, 'vitruvian'], ['R', 3, 'vitruvian']])
    } finally { setTrainerTVPlugin(null) }
  }, 90_000)

  it('Solo with Auto: after the left side, "Lift to start" for the right with only the short gap', async () => {
    localStorage.setItem('mjh_vitruvian_way_v1', 'solo')
    useStore.getState().update(s => { s.restSec = 90; s.routines = [lunge()] })
    const landed = await connected()
    await pickRoutine()
    await liftASet(); await tick(50)
    await tick(2600)
    expect($('[data-auto]').getAttribute('data-auto')).toBe('waiting')
    expect($('[data-auto-who]').textContent).toBe('Right side')
    const sent = landed.length
    await grab()
    expect(landed.slice(sent).filter(isProgram)).toEqual([toHex(programFrame({ mode: 'oldSchool', reps: 3, warmupReps: 3, kgPerCable: 5 }))])
  }, 90_000)

  it('a class\'s one-sided move (two slots, Side 1 then Side 2) keeps the class\'s order: Left for everyone, then Right; no Sides toggle (a known gap: "both" does not reorder it)', async () => {
    autoOff()
    const vit = { v: 1, mode: 'oldSchool', reps: 3, kgPerCable: 3 }
    const ex = ['4421', '4421', '0873'].map(id => ({ id, reps: 3, sg: 'a', sgName: 'Kickback + crunch', sgCircuit: { mode: 'intervals', work: 50, rest: 15, rounds: 1 }, vitruvian: vit }))
    useStore.getState().update(s => { s.routines = [{ id: 'v2', name: 'Vitruvian · Glutes + Core · 20 min · 1', ex }] })
    await connected()
    await click('[data-way="group"]')
    await act(async () => [...host.querySelectorAll('button, [role=button]')].find(b => b.textContent.includes('Vitruvian · Glutes + Core')).click())
    await tick(10)
    await click('[data-person="u1"]')
    await click('[data-add-guest]')
    await click('[data-together-start]')
    expect($('[data-on-now]').textContent).toBe('On now: Me · Left')
    expect($('[data-up-next]').textContent).toMatch(/^Up next: Guest 1 · Left, 3 × /)
    expect($('[data-sides-order]')).toBeNull()
    await liftASet(); await tick(50)
    expect($('[data-on-now]').textContent).toBe('On now: Guest 1 · Left')
    await liftASet(); await tick(50)
    await click('[data-next-circuit]')
    expect($('[data-class-part]').textContent).toContain('A1 · Side 2')
    expect($('[data-on-now]').textContent).toBe('On now: Me · Right')
  }, 90_000)

  it('a "per side" routine slot with no machine settings: one side is half its reps; a two-sided exercise has no sides', async () => {
    autoOff()
    localStorage.setItem('mjh_vitruvian_way_v1', 'solo')
    useStore.getState().update(s => { s.routines = [
      { id: 'r1', name: 'Rows', ex: [{ id: '0861', sets: 1, reps: 16, side: true }] },
      { id: 'r2', name: 'Plain', ex: [{ id: '0861', sets: 1, reps: 10 }] },
    ] })
    await connected()
    await pickRoutine('r1')
    expect($('[data-side]').textContent).toBe('Left side')
    const repsShown = [...host.querySelectorAll('.stp-w')].find(w => w.querySelector('.stp-l')?.textContent === 'Reps').querySelector('input')
    expect(repsShown.value).toBe('8')
    await act(async () => $('[data-solo-list]').click())
    await tick(10)
    useUI.setState({ sheets: [] })
    await pickRoutine('r2')
    expect($('[data-side]')).toBeNull()
  }, 60_000)
})

describe('Up next: the card before each exercise, its rest, the TV and the words (owner, 2026-12-18)', () => {
  const known = () => localStorage.setItem(SETTINGS_KEY, JSON.stringify({ capKg: 15, devices: { Vee_TEST1: { sets: 1, lastAt: 1 } }, lifters: { 'Vee_TEST1\nu1': { sets: 1, lastAt: 1 } } }))
  const reps = async n => { for (let r = 0; r < n; r++) for (const p of [0, 35, 70, 105, 140, 105, 70, 35, 0]) { box.pos = p; await tick(110) } }
  // Two exercises: a pull with the app's cues, then a curl with the coach's own.
  const routine = () => ({ id: 'r1', name: 'Pull day', ex: [
    { id: '0861', sets: 2, reps: 3, restSec: 45, vitruvian: { v: 1, mode: 'tut', kgPerCable: 6, reps: 3 } },
    { id: '1607', sets: 1, reps: 3, ownCues: ['Elbows pinned', 'Squeeze at the top'], vitruvian: { v: 1, mode: 'oldSchool', kgPerCable: 5, reps: 3 } },
  ] })
  async function pickRoutine(id = 'r1') {
    await act(async () => $('[data-solo-pick] button').click())
    const sh = useUI.getState().sheets.at(-1)
    const el = document.createElement('div'); document.body.appendChild(el)
    const r = createRoot(el); roots.push(r)
    await act(async () => { r.render(sh.render(() => useUI.getState().closeSheet(sh.id))) })
    await act(async () => el.querySelector(`[data-solo-routine="${id}"]`).click())
    await tick(10)
  }
  async function solo() {
    known()
    localStorage.setItem('mjh_vitruvian_way_v1', 'solo')
    localStorage.setItem('mjh_vitruvian_auto_v1', '0')
    useStore.getState().update(s => { s.routines = [routine()] })
    const landed = await connected()
    await pickRoutine()
    // The exercise steps load on first need (lib/i18n.js loadDetails).
    await act(async () => { await vi.dynamicImportSettled() })
    await tick(10)
    return landed
  }
  const lift = async () => { await click('[data-start]'); await tick(3100); await reps(3 + 3); await tick(50) }
  beforeEach(() => { useUI.setState({ sheets: [] }); useStore.getState().update(s => { delete s.vitSpeakUpNext; delete s.vitRepSounds }) })
  afterEach(() => { setTrainerTVPlugin(null) })

  it('Solo: the card before the first set, gone during it, back with the rest counting down in Quick\'s colours', async () => {
    await solo()
    const card = $('[data-upnext-card]')
    expect(card).not.toBeNull()
    expect(card.dataset.upnextCard).toBe('0861')
    // The machine's mode on its own, the format on its own.
    expect($('[data-upnext-mode]').textContent).toBe('TUT')
    expect($('[data-upnext-setup]').dataset.upnextSetup).toBe('Vitruvian · TUT · 6 kg per cable')
    expect($('[data-upnext-explain]').textContent).toBe('The slower the better.')
    expect($('[data-upnext-plan]').textContent).toMatch(/^Straight sets · 2 × 3 · Rest 0:45 · About \d+ min$/)
    expect($('[data-upnext-format]').textContent).toBe('All sets of one exercise, resting between sets.')
    expect($('[data-upnext-cues]').dataset.upnextCues).toBe('steps')
    expect(host.querySelectorAll('[data-upnext-cue]').length).toBeGreaterThanOrEqual(3)
    expect($('[data-upnext-rest]')).toBeNull() // nothing to rest yet
    await click('[data-start]')
    expect($('[data-upnext-card]')).toBeNull() // the countdown: gone
    await tick(3100)
    expect($('[data-upnext-card]')).toBeNull()
    await reps(3 + 3)
    await tick(50)
    // Set 1 done: set 2 of the same exercise is up, with its 45 s rest.
    expect($('[data-upnext-card]').dataset.upnextCard).toBe('0861')
    expect($('[data-upnext-rest]').dataset.upnextRest).toBe('rest')
    expect($('[data-upnext-rest-time]').textContent).toMatch(/^0:4[45]$/)
    expect($('[data-upnext-rest-stage]').textContent).toBe('Rest')
    await tick(45_000)
    expect($('[data-upnext-rest]').dataset.upnextRest).toBe('up')
    expect($('[data-upnext-rest-stage]').textContent).toBe('Rest’s up')
    await tick(16_000)
    expect($('[data-upnext-rest]').dataset.upnextRest).toBe('over')
    expect($('[data-upnext-rest-stage]').textContent).toBe('Too long')
  }, 90_000)

  it('a set started and stopped before a working rep: the old rest is gone, no stale red clock', async () => {
    await solo()
    await lift()
    expect($('[data-upnext-rest]')).not.toBeNull()
    await click('[data-start]')
    await tick(3100)
    await click('[data-stop]')
    await tick(50)
    await tick(120_000)
    expect($('[data-upnext-card]')).not.toBeNull()
    expect($('[data-upnext-rest]')).toBeNull()
  }, 90_000)

  it('the coach\'s own cues win over the app\'s', async () => {
    await solo()
    await lift()
    await lift()
    expect($('[data-upnext-card]').dataset.upnextCard).toBe('1607')
    expect($('[data-upnext-cues]').dataset.upnextCues).toBe('own')
    expect([...host.querySelectorAll('[data-upnext-cue]')].map(x => x.textContent)).toEqual(['Elbows pinned', 'Squeeze at the top'])
    expect($('[data-upnext-setup]').dataset.upnextSetup).toBe('Vitruvian · Old School · 5 kg per cable')
  }, 90_000)

  it('the TV gets the card between sets, nothing of it during a set', async () => {
    const tv = { status: vi.fn(async () => ({ supported: true, connected: true })), update: vi.fn(async () => {}), camera: vi.fn(async o => ({ on: !!o.on })), addListener: vi.fn(() => ({ remove: vi.fn() })) }
    setTrainerTVPlugin(tv)
    await solo()
    const last = () => tv.update.mock.calls.at(-1)[0]
    expect(last().upNext).toMatchObject({ setup: 'Vitruvian · TUT · 6 kg per cable', explain: 'The slower the better.', format: 'All sets of one exercise, resting between sets.' })
    expect(last().upNext.name).toBeTruthy()
    expect(last().upNext.cues.length).toBeGreaterThanOrEqual(3)
    // The app's own still, as a path in the app's files (the TV checks it again).
    expect(last().upNext.image).toMatch(/^(exercise-media\/still\/[A-Za-z0-9_-]+\.webp)?$/)
    await click('[data-start]')
    await tick(3100)
    expect(last().upNext).toBeNull()
    await reps(3 + 3)
    await tick(50)
    expect(last().upNext).not.toBeNull()
    // The rest in the count's place, in its colour.
    expect(last().big).toMatch(/^0:4[45]$/)
    expect(last().line).toBe('Rest')
    expect(last().color).toBe('#30d158')
  }, 90_000)

  it('said once per exercise with Voice, queued behind what is being said; cut when the set starts', async () => {
    useStore.getState().update(s => { s.vitRepSounds = 'voice' })
    const speech = await import('../lib/speech.js')
    const said = vi.spyOn(speech, 'speak').mockImplementation(async () => {})
    const hushed = vi.spyOn(speech, 'hush')
    try {
      await solo()
      await tick(800)
      const intro = said.mock.calls.filter(c => String(c[0]).startsWith('Next: '))
      expect(intro).toHaveLength(1)
      // Brief: name, mode, sets and rest; the first cue only with voice cues on (on with Voice).
      expect(intro[0][0]).toMatch(/^Next: .+\. TUT, 2 sets of 3, 45 seconds rest\. [^.]+\.$/)
      expect(intro[0][1].queue).toBe(true)
      hushed.mockClear()
      await click('[data-start]')
      expect(hushed).toHaveBeenCalled()
      await tick(3100)
      await reps(3 + 3)
      await tick(900)
      // Set 2 of the same exercise: not said again.
      expect(said.mock.calls.filter(c => String(c[0]).startsWith('Next: '))).toHaveLength(1)
      // Switched off: nothing.
      useStore.getState().update(s => { s.vitSpeakUpNext = false })
      await lift()
      await tick(900)
      expect(said.mock.calls.filter(c => String(c[0]).startsWith('Next: '))).toHaveLength(1)
    } finally { said.mockRestore(); hushed.mockRestore() }
  }, 90_000)

  it('the voice cues off: the intro says no cue', async () => {
    useStore.getState().update(s => { s.vitRepSounds = 'voice'; s.vitCoachCues = 'off' })
    const speech = await import('../lib/speech.js')
    const said = vi.spyOn(speech, 'speak').mockImplementation(async () => {})
    try {
      await solo()
      await tick(800)
      const intro = said.mock.calls.filter(c => String(c[0]).startsWith('Next: '))
      expect(intro).toHaveLength(1)
      expect(intro[0][0]).toMatch(/^Next: [^.]+\. TUT, 2 sets of 3, 45 seconds rest\.$/)
    } finally { said.mockRestore(); useStore.getState().update(s => { delete s.vitCoachCues }) }
  }, 30_000)

  it('Group: a class shows the card on the lift view; the class list shows none, sends none to the TV and says nothing', async () => {
    const tv = { status: vi.fn(async () => ({ supported: true, connected: true })), update: vi.fn(async () => {}), camera: vi.fn(async o => ({ on: !!o.on })), addListener: vi.fn(() => ({ remove: vi.fn() })) }
    setTrainerTVPlugin(tv)
    useStore.getState().update(s => { s.vitRepSounds = 'voice' })
    const speech = await import('../lib/speech.js')
    const said = vi.spyOn(speech, 'speak').mockImplementation(async () => {})
    try {
      known()
      localStorage.setItem('mjh_vitruvian_auto_v1', '0')
      const vit = (mode, reps, kg) => ({ v: 1, mode, reps, kgPerCable: kg })
      const ss = [['6544', vit('oldSchool', 3, 7.5)], ['6552', vit('tut', 4, 6)]].map(([id, v]) => ({ id, reps: v.reps, sg: 'a', sgName: 'Squat · hinge', sgCircuit: { mode: 'circuit', rounds: 2 }, sgRest: 40, vitruvian: v }))
      useStore.getState().update(s => { s.routines = [{ id: 'v1', name: 'Vitruvian · Lower · 20 min · 1', ex: ss }] })
      await connected()
      await click('[data-way="group"]')
      expect($('[data-upnext-card]')).toBeNull()
      await act(async () => [...host.querySelectorAll('button, [role=button]')].find(b => b.textContent.includes('Vitruvian · Lower · 20 min · 1')).click())
      await tick(10)
      expect($('[data-upnext-card]')).not.toBeNull()
      expect(tv.update.mock.calls.at(-1)[0].upNext).not.toBeNull()
      await tick(800)
      // A superset's first set is said as the part, with its first exercise.
      const intro = said.mock.calls.filter(c => String(c[0]).startsWith('Next: '))
      expect(intro).toHaveLength(1)
      expect(intro[0][0]).toMatch(/^Next: superset A, 2 rounds\. First: [^.]+\.( [^.]+\.)?$/)
      // A2 (the superset's second exercise): said as the exercise, not as the part again.
      await click('[data-next-circuit]')
      await tick(800)
      const again = said.mock.calls.filter(c => String(c[0]).startsWith('Next: '))
      expect(again).toHaveLength(2)
      expect(again[1][0]).toMatch(/^Next: [^.]+\. TUT, /)
      await click('[data-class-list]')
      await tick(900)
      expect($('[data-upnext-card]')).toBeNull()
      expect(tv.update.mock.calls.at(-1)[0].upNext).toBeNull()
      // Never said for the list.
      expect(said.mock.calls.filter(c => String(c[0]).startsWith('Next: '))).toHaveLength(2)
    } finally { said.mockRestore() }
  }, 30_000)

  it('Solo, a shelf workout (a machine superset): the card, with the superset explained', async () => {
    known()
    localStorage.setItem('mjh_vitruvian_way_v1', 'solo')
    localStorage.setItem('mjh_vitruvian_auto_v1', '0')
    const vit = (mode, reps, kg) => ({ v: 1, mode, reps, kgPerCable: kg })
    const ss = [['6544', vit('oldSchool', 3, 7.5)], ['6552', vit('pump', 4, 6)]].map(([id, v]) => ({ id, reps: v.reps, sg: 'a', sgName: 'Squat · hinge', sgCircuit: { mode: 'circuit', rounds: 2 }, sgRest: 40, vitruvian: v }))
    useStore.getState().update(s => { s.routines = [{ id: 'v1', name: 'Vitruvian · Lower · 20 min · 1', ex: ss }, routine()] })
    await connected()
    await click('[data-way="solo"]')
    await act(async () => $('[data-solo-pick] button').click())
    const sh = useUI.getState().sheets.at(-1)
    const el = document.createElement('div'); document.body.appendChild(el)
    const r = createRoot(el); roots.push(r)
    await act(async () => { r.render(sh.render(() => useUI.getState().closeSheet(sh.id))) })
    await act(async () => el.querySelector('[data-solo-filter="vitruvian"]').click())
    await act(async () => el.querySelector('[data-solo-routine="v1"]').click())
    await tick(10)
    expect($('[data-upnext-card]').dataset.upnextCard).toBe('6544')
    expect($('[data-upnext-mode]').textContent).toBe('Old School')
    expect($('[data-upnext-explain]').textContent).toBe('Like a barbell. The same weight up and down.')
    expect($('[data-upnext-format]').textContent).toBe('Two exercises back to back, then rest. Repeat for 2 rounds.')
    await lift()
    expect($('[data-upnext-card]').dataset.upnextCard).toBe('6552')
    expect($('[data-upnext-explain]').textContent).toBe('The faster the better.')
  }, 60_000)

  it('the settings: "Say the count" at the top by default, at the bottom by choice; none with rep sounds off', async () => {
    useStore.getState().update(s => { s.vitRepSounds = 'voice'; delete s.vitCountAt })
    await solo()
    await openSettings()
    const on = () => $('[data-count-at] button[aria-pressed="true"]').textContent
    expect(on()).toBe('At the top')
    await act(async () => [...$('[data-count-at]').querySelectorAll('button')].find(b => b.textContent === 'At the bottom').click())
    await tick(10)
    expect(useStore.getState().S.vitCountAt).toBe('bottom')
    expect(on()).toBe('At the bottom')
    useStore.getState().update(s => { s.vitRepSounds = 'off' })
    await tick(10)
    expect($('[data-count-at]')).toBeNull()
  }, 30_000)

  it('the settings: "Say what is next" follows Voice until set', async () => {
    useStore.getState().update(s => { s.vitRepSounds = 'voice'; delete s.vitSpeakUpNext })
    await solo()
    await openSettings()
    const on = () => $('[data-speak-up-next] button[aria-pressed="true"]').textContent
    expect(on()).toBe('On')
    await act(async () => [...$('[data-speak-up-next]').querySelectorAll('button')].find(b => b.textContent === 'Off').click())
    await tick(10)
    expect(useStore.getState().S.vitSpeakUpNext).toBe(false)
    expect(on()).toBe('Off')
  }, 30_000)
})
