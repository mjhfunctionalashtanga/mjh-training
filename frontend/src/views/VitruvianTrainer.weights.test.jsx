// @vitest-environment happy-dom
// Real weights, preloaded and built on (lib/vit-weights.ts, owner 2026-12-18): training together, each
// person starts from what they really lifted last time (yours from your history, a roster member's
// from the sets kept for them), a step up when every rep was there; the board says so; after the
// session "Save … weights" writes the weights into the slot, only on that tap.
import { act } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createRoot } from 'react-dom/client'
import { fakeBluetooth } from '../lib/vitruvian/fake-bluetooth.test-helper.js'

vi.mock('../lib/api.js', () => ({ api: vi.fn() }))
const { api } = await import('../lib/api.js')
const { useStore } = await import('../store/useStore.js')
const { useUI } = await import('../store/useUI.js')
const { default: VitruvianTrainer } = await import('./VitruvianTrainer.jsx')
const { handToTrainer } = await import('../lib/trainer-handoff.js')

globalThis.IS_REACT_ACT_ENVIRONMENT = true
const COACH = { id: 'u1', name: 'Michael Hall', admin: true }
const setBluetooth = bt => Object.defineProperty(navigator, 'bluetooth', { value: bt, configurable: true, writable: true })

const roots = []
let host, fake, box
const tick = ms => act(async () => { await vi.advanceTimersByTimeAsync(ms) })
const $ = sel => host.querySelector(sel)
const click = async sel => { await act(async () => { $(sel).click() }); await tick(10) }
// The handles' position (VitruvianTrainer.test.jsx sampleBytes), so a set can be lifted.
const sampleBytes = pos => { const b = new Uint8Array(26); const v = new DataView(b.buffer); v.setInt16(4, pos * 10, true); v.setInt16(10, pos * 10, true); v.setUint16(8, 250, true); v.setUint16(14, 250, true); return b }
async function liftASet() {
  await click('[data-start]')
  await tick(3100)
  const target = Number($('[data-rep-target]').dataset.repTarget)
  for (let r = 0; r < 3 + target; r++) {
    for (const p of [0, 35, 70, 105, 140, 105, 70, 35, 0]) { box.pos = p; await tick(110) }
  }
}
async function mount() {
  host = document.createElement('div')
  document.body.appendChild(host)
  const root = createRoot(host)
  roots.push(root)
  await act(async () => { root.render(<VitruvianTrainer />) })
  await tick(20)
}

const vit = (kg, reps = 8) => ({ v: 1, mode: 'oldSchool', reps, kgPerCable: kg })
// Sam's routine on the coach's account: one machine exercise, one set (taking turns, then done).
const samRows = { id: 'sam-rows', name: 'Sam · Rows', _ts: 1, _f: { ex: 1 }, ex: [{ id: '0861', sets: 1, reps: 8, vitruvian: vit(10) }] }
const day = '2026-12-10'
const at = Date.parse(day + 'T10:00:00Z')
// Your last session: 12 kg per cable × 8 at a target of 8 (logged as both cables).
const mine = { id: 'w1', d: day, start: at, end: at + 600000, entries: [{ id: '0861', sets: [{ w: 24, r: 8, done: true, src: 'vitruvian', vit: vit(12) }] }] }
// Sam's kept sets: 16 kg per cable × 8.
const samLog = { cp1: [{ d: day, unit: 'kg', start: at, end: at + 600000, name: 'Vitruvian', routineIds: ['sam-rows'],
  entries: [{ id: '0861', vitruvian: vit(16), sets: [{ sid: 's1', w: 32, r: 8, done: true, src: 'vitruvian' }, { sid: 's2', w: 32, r: 8, done: true, src: 'vitruvian' }] }] }] }

beforeEach(() => {
  vi.stubEnv('VITE_VITRUVIAN', '1')
  vi.useFakeTimers()
  box = { pos: 0 }
  fake = fakeBluetooth({ name: 'Vee_TEST1', strict: true, sample: () => (box.pos ? sampleBytes(box.pos) : new Uint8Array(26)) })
  setBluetooth(fake.bluetooth)
  api.mockReset()
  api.mockImplementation(() => Promise.resolve({ user: COACH }))
  localStorage.clear()
  localStorage.setItem('mjh_vitruvian_safety_v1', '1')
  useStore.setState({ user: COACH })
  useStore.getState().update(s => {
    s.workouts = [mine]; s.routines = [samRows]; s.active = null; s.unit = 'kg'
    s.coachPeople = [{ id: 'cp1', name: 'Sam', kind: 'member', place: null, days: {} }]
    s.coachLog = samLog
  })
  useUI.setState({ sheets: [] })
  document.body.innerHTML = ''
})
afterEach(async () => {
  for (const r of roots.splice(0)) await act(async () => r.unmount())
  vi.useRealTimers()
  vi.unstubAllEnvs()
  setBluetooth(undefined)
})

const line = id => $(`[data-weight-line="${id}"]`)?.textContent || ''

describe('real weights, built on', () => {
  it('each person starts a step above last time; the board says so; Save writes Sam\'s routine slot on the tap only', async () => {
    handToTrainer({ routineId: 'sam-rows', person: { name: 'Sam' }, withMe: true })
    await mount()
    await tick(20)
    await click('[data-connect]')
    await tick(100)
    await click('[data-together-start]')
    const rows = [...host.querySelectorAll('[data-board-row]')].map(r => r.dataset.boardRow)
    const [meRow, samRow] = rows
    // A back exercise steps 5 kg on both cables: 2.5 kg per cable.
    expect(line(meRow)).toBe('Last time 12 kg × 8 · Today 14.5 kg')
    expect(line(samRow)).toBe('Last time 16 kg × 8 · Today 18.5 kg')
    expect($('[data-kg]').textContent).toBe('14.5')
    await liftASet()
    await tick(50)
    expect($('[data-on-now]').textContent).toBe('On now: Sam')
    expect($('[data-kg]').textContent).toBe('18.5')
    await liftASet()
    await tick(50)
    // Nothing written by the session itself.
    expect(useStore.getState().S.routines[0].ex[0].vitruvian.kgPerCable).toBe(10)
    // Your weights stay off Sam's routine: only Sam's Save is offered.
    expect($(`[data-save-weights-for="${meRow}"]`)).toBeNull()
    const save = $(`[data-save-weights-for="${samRow}"]`)
    expect(save.textContent).toBe("Save Sam's weights")
    await click(`[data-save-weights-for="${samRow}"]`)
    const slot = useStore.getState().S.routines[0].ex[0].vitruvian
    expect(slot).toMatchObject({ mode: 'oldSchool', reps: 8, kgPerCable: 18.5 })
    expect($(`[data-save-weights-for="${samRow}"]`).disabled).toBe(true)
  }, 40_000)

  it('a class routine: your weights are not offered to save onto it (every guest starts from it)', async () => {
    const cls = { id: 'class-1', name: 'Class 001 · Rows', ex: [{ id: '0861', sets: 1, reps: 8, vitruvian: vit(10) }] }
    useStore.getState().update(s => { s.routines = [cls] })
    handToTrainer({ routineId: 'class-1', person: { name: 'Alex' }, withMe: true })
    await mount()
    await tick(20)
    await click('[data-connect]')
    await tick(100)
    await click('[data-together-start]')
    const [meRow, alexRow] = [...host.querySelectorAll('[data-board-row]')].map(r => r.dataset.boardRow)
    // Alex has no history and is not on the roster: the class slot's weight.
    expect(line(alexRow)).toBe('Today 10 kg')
    expect(line(meRow)).toBe('Last time 12 kg × 8 · Today 14.5 kg')
    await liftASet()
    await tick(50)
    await liftASet()
    await tick(50)
    expect($('[data-finish]')).not.toBeNull()
    expect($('[data-save-weights]')).toBeNull()
    expect(useStore.getState().S.routines[0].ex[0].vitruvian.kgPerCable).toBe(10)
  }, 40_000)

  it('a slot saved after the last session with another weight wins, and the board says it is the routine\'s', async () => {
    useStore.getState().update(s => { s.routines = [{ ...samRows, _ts: Date.parse('2026-12-12T09:00:00Z'), _f: { ex: Date.parse('2026-12-12T09:00:00Z') } }] })
    handToTrainer({ routineId: 'sam-rows', person: { name: 'Sam' } })
    await mount()
    await tick(20)
    await click('[data-together-start]')
    const samRow = [...host.querySelectorAll('[data-board-row]')].map(r => r.dataset.boardRow)[0]
    expect(line(samRow)).toBe('Last time 16 kg × 8 · Today 10 kg · from the routine')
  }, 20_000)
})
