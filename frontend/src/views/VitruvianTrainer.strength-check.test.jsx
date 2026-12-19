// @vitest-environment happy-dom
// The Strength check on the trainer (owner, 2026-12-18; lib/strength-check.ts), over the fake
// navigator.bluetooth: the setup sheet, its routine run in Solo (2 warm-up sets, then 3 test reps per
// side at the fixed Echo level), the numbers on the test rows from what the machine read, the
// result, and a roster client's check kept for them on your account. Made-up people only.
import { act } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createRoot } from 'react-dom/client'
import { fakeBluetooth } from '../lib/vitruvian/fake-bluetooth.test-helper.js'
import { echoFrame, toHex } from '../lib/vitruvian/protocol.ts'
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


const known = () => localStorage.setItem(SETTINGS_KEY, JSON.stringify({ capKg: 15, devices: { Vee_TEST1: { sets: 1, lastAt: 1 } }, lifters: { 'Vee_TEST1\nu1': { sets: 1, lastAt: 1 } } }))
const sheetsUp = async () => {
  useUI.setState({ sheets: [] })
  const h = document.createElement('div')
  document.body.appendChild(h)
  sheetsRoot = createRoot(h)
  roots.push(sheetsRoot)
  sheetHosts.push(h)
  await act(async () => { sheetsRoot.render(<SheetsHost />) })
}
/** One set: Start, the 3-2-1, then the calibration reps and the target, cable A doing the work (load rising with the lift). */
async function lift(peakKg = 30) {
  await click('[data-start]'); await tick(3100)
  const n = 3 + Number($('[data-rep-target]').dataset.repTarget)
  for (let r = 0; r < n; r++) for (const p of [0, 35, 70, 105, 140, 105, 70, 35, 0]) {
    box.pos = p
    box.posB = 0
    box.la = Math.round((10 + (peakKg - 10) * (p / 140)) * 100)
    box.lb = 0
    await tick(110)
  }
  await tick(50)
}
const rows = () => own().flatMap(w => w.entries.flatMap(e => e.sets.map(s => ({ ...s, exId: e.id }))))
const echoHex = level => toHex(echoFrame({ level, warmupReps: 3, reps: 3, eccentricPct: 100 }))

describe('the Strength check', () => {
  it('setup, then 2 warm-up sets and the test per side at the fixed level; the test rows carry the numbers; the result opens', async () => {
    known()
    const landed = await connected()
    await sheetsUp()
    await click('[data-sc-open] .row, [data-sc-open] button, [data-sc-open] [role="button"]')
    expect($('[data-sc-setup-sheet]')).not.toBeNull()
    // The defaults: one-leg press, single-arm row, single-arm chest press. Keep only the press.
    for (const id of ['0189', '11764']) await click(`[data-sc-move-pick="${id}"]`)
    await act(async () => [...$('[data-sc-setup-sheet]').querySelectorAll('.seg button, [role="radio"], button')].find(b => b.textContent === 'Echo Hardest').click())
    await act(async () => {
      const f = $('[data-sc-note="2611"]')
      const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set
      set.call(f, 'seat 4, left foot on the mark')
      f.dispatchEvent(new Event('input', { bubbles: true }))
    })
    await click('[data-sc-go]')
    await tick(20)
    expect($('[data-solo-run="strength-check"]')).not.toBeNull()
    expect($('[data-check-step]').dataset.checkStep).toBe('w')
    // Warm-up 1 and 2, each Left then Right: 5 reps at Echo Hard.
    for (let i = 0; i < 4; i++) {
      expect($('[data-check-step]').dataset.checkStep).toBe('w')
      await lift(18)
    }
    // The test: 3 all-out reps per side at Hardest, whatever the level control says.
    for (const [side, peak] of [['L', 40], ['R', 34]]) {
      expect($('[data-check-step]').dataset.checkStep).toBe('t')
      const before = landed.length
      await lift(peak)
      expect(landed.slice(before)).toContain(echoHex('hardest'))
    }
    const all = rows().filter(s => s.sc)
    expect(all).toHaveLength(6)
    const warm = all.filter(s => s.sc.role === 'w')
    expect(warm).toHaveLength(4)
    expect(warm.every(s => s.phase === 'warmup' && s.sc.lvl === 'hard' && !s.sc.m && s.r === 5)).toBe(true)
    expect(warm.map(s => s.side)).toEqual(['L', 'R', 'L', 'R'])
    const test = all.filter(s => s.sc.role === 't')
    expect(test.map(s => [s.exId, s.side, s.sc.sd, s.sc.lvl, s.r])).toEqual([['2611', 'L', 'L', 'hardest', 3], ['2611', 'R', 'R', 'hardest', 3]])
    expect(test[0].sc.setup).toBe('seat 4, left foot on the mark')
    // The numbers: the working cable's peak, the curve, from the machine's own readings.
    expect(test[0].sc.m.peak).toBe(40)
    expect(test[1].sc.m.peak).toBe(34)
    expect(test[0].sc.m.curve).toHaveLength(21)
    expect(test[0].sc.m.rom).toBe(140)
    expect(test.every(s => !('trace' in s))).toBe(true)
    // The result: the card for this check, left against right flagged (15 %).
    expect($('[data-sc-result]')).not.toBeNull()
    expect($('[data-strength-check] [data-sc-lr]').dataset.scLr).toBe('15')
    expect($('[data-strength-check] [data-sc-lr]').dataset.scFlag).toBe('yes')
    expect($('[data-solo-run="strength-check"]')).toBeNull()
  }, 120_000)

  it('the next check starts from the last one: its moves, level and setup notes', async () => {
    known()
    useStore.getState().update(s => { s.workouts = [{ id: 'w0', d: '2026-12-01', start: 1, entries: [{ id: '0189', sets: [{ w: 0, r: 3, done: true, side: 'L',
      sc: { id: 'sc0', i: 0, role: 't', lvl: 'epic', ecc: 100, sd: 'L', setup: 'bench flat', m: { peak: 20, mean: 15, rom: 300, spd: 400, curve: [], reps: 3 } } }] }] }] })
    await connected()
    await sheetsUp()
    await click('[data-sc-open] .row, [data-sc-open] button, [data-sc-open] [role="button"]')
    expect([...$('[data-sc-setup-sheet]').querySelectorAll('[data-sc-move-pick][aria-pressed="true"]')].map(b => b.dataset.scMovePick)).toEqual(['0189'])
    expect($('[data-sc-note="0189"]').value).toBe('bench flat')
    expect($('[data-sc-setup-sheet]').textContent).toContain('The same level as last time.')
  }, 30_000)

  it("a roster client's check (handed from their page): their sets kept for them on your account, none in yours", async () => {
    known()
    useStore.getState().update(s => { s.coachPeople = [{ id: 'p1', name: 'Sam', kind: 'member' }]; s.coachLog = {} })
    const { handToTrainer } = await import('../lib/trainer-handoff.js')
    handToTrainer({ strengthCheck: true, person: { id: 'p1', name: 'Sam' } })
    await sheetsUp()
    await connected()
    expect($('[data-sc-setup-sheet]').textContent).toContain('Strength check for Sam')
    for (const id of ['0189', '11764']) await click(`[data-sc-move-pick="${id}"]`)
    await click('[data-sc-go]')
    await tick(20)
    expect($('[data-check-for]').textContent).toContain('Sam')
    for (let i = 0; i < 6; i++) await lift(i < 4 ? 15 : 30)
    expect(own().flatMap(w => w.entries)).toHaveLength(0)
    const kept = useStore.getState().S.coachLog.p1
    const sets = kept.flatMap(d => d.entries.flatMap(e => e.sets))
    expect(sets.filter(s => s.sc?.role === 'w')).toHaveLength(4)
    expect(sets.filter(s => s.sc?.role === 't').map(s => [s.side, s.sc.m.peak])).toEqual([['L', 30], ['R', 30]])
    expect($('[data-sc-result]')).not.toBeNull()
  }, 120_000)
})
