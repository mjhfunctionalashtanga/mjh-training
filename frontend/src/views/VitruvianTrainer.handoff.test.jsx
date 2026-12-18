// @vitest-environment happy-dom
// A routine handed to the trainer from Coach mode's week or Find a routine (lib/trainer-handoff.js,
// owner 2026-12-17): it loads the way a tap in the trainer's own lists does, and nothing else. No
// Bluetooth is touched and no set starts until the coach taps Connect and Start. And the circuit
// chooser is the shared picker: many circuits get a search, the people picked come first.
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
let host, fake
const tick = ms => act(async () => { await vi.advanceTimersByTimeAsync(ms) })
const $ = sel => host.querySelector(sel)
async function mount() {
  host = document.createElement('div')
  document.body.appendChild(host)
  const root = createRoot(host)
  roots.push(root)
  await act(async () => { root.render(<VitruvianTrainer />) })
  await tick(20)
}

const vit = kg => ({ v: 1, mode: 'oldSchool', reps: 8, kgPerCable: kg })
const iv = { mode: 'intervals', work: 60, rest: 30, rounds: 3 }
// A class: one clock group with one machine slot and a station.
const studio = { id: 'sam-a', name: 'Sam · Glutes A · Studio', ex: [
  { id: '0861', sets: 3, reps: 8, vitruvian: vit(12.5), sg: 'g1', sgName: 'Strength', sgCircuit: iv },
  { id: '0001', sets: 3, mode: 'time', sec: 60, sg: 'g1', sgName: 'Strength', sgCircuit: iv },
] }
const plain = { id: 'own-1', name: 'Pull day', ex: [{ id: '0861', sets: 2, reps: 8, vitruvian: vit(6) }, { id: '0001', sets: 3, reps: 12 }] }

beforeEach(() => {
  vi.stubEnv('VITE_VITRUVIAN', '1')
  vi.useFakeTimers()
  fake = fakeBluetooth({ name: 'Vee_TEST1', strict: true, sample: () => new Uint8Array(26) })
  setBluetooth(fake.bluetooth)
  api.mockReset()
  api.mockImplementation(() => Promise.resolve({ user: COACH }))
  localStorage.clear()
  localStorage.setItem('mjh_vitruvian_safety_v1', '1')
  useStore.setState({ user: COACH })
  useStore.getState().update(s => { s.workouts = []; s.routines = [studio, plain]; s.active = null; s.unit = 'kg'; s.coachPeople = [] })
  useUI.setState({ sheets: [] })
  document.body.innerHTML = ''
})
afterEach(async () => {
  for (const r of roots.splice(0)) await act(async () => r.unmount())
  vi.useRealTimers()
  vi.unstubAllEnvs()
  setBluetooth(undefined)
})

describe('a routine handed over from Coach mode', () => {
  it('on your own: Solo, the routine loaded step by step; the machine untouched', async () => {
    handToTrainer({ routineId: 'own-1' })
    await mount()
    expect($('[data-way="solo"]').getAttribute('aria-pressed')).toBe('true')
    expect($('[data-solo-run]').textContent).toContain('Pull day')
    expect($('[data-solo-where]').textContent).toContain('Exercise 1 of')
    expect($('[data-kg]').textContent).toBe('6')
    expect(fake.command.landed).toEqual([])
    expect($('[data-connect]')).not.toBeNull()
  })

  it('with a person who has no account: Group, the class loaded, a guest with their name picked', async () => {
    handToTrainer({ routineId: 'sam-a', person: { name: 'Sam' } })
    await mount()
    await tick(20)
    expect($('[data-way="group"]').getAttribute('aria-pressed')).toBe('true')
    const chip = [...host.querySelectorAll('[data-person]')].find(b => b.textContent === 'Sam')
    expect(chip).toBeTruthy()
    expect(chip.getAttribute('aria-pressed')).toBe('true')
    expect(host.textContent).toContain('Strength')
    expect(fake.command.landed).toEqual([])
  })

  it('with a member\'s account: their named guest first, their account once coach mode is here', async () => {
    api.mockImplementation(path => (String(path).startsWith('/api/trainer/tv/members')
      ? Promise.resolve({ members: [{ id: 'm9', firstName: 'Sam', unit: 'kg', canLog: true, routines: [], workouts: [], exNames: {} }] })
      : Promise.resolve({ user: COACH })))
    handToTrainer({ routineId: 'sam-a', person: { name: 'Sam', uid: 'm9' } })
    await mount()
    await tick(200)
    const chips = [...host.querySelectorAll('[data-person]')].filter(b => b.textContent === 'Sam')
    expect(chips.map(b => b.dataset.person)).toEqual(['m9'])
    expect($('[data-person="m9"]').getAttribute('aria-pressed')).toBe('true')
    expect(fake.command.landed).toEqual([])
  })

  it('Train together: you and they are both picked, the class loaded; nothing starts', async () => {
    handToTrainer({ routineId: 'sam-a', person: { name: 'Sam' }, withMe: true })
    await mount()
    await tick(20)
    expect($('[data-way="group"]').getAttribute('aria-pressed')).toBe('true')
    expect($('[data-person="u1"]').getAttribute('aria-pressed')).toBe('true')
    const chip = [...host.querySelectorAll('[data-person]')].find(b => b.textContent === 'Sam')
    expect(chip.getAttribute('aria-pressed')).toBe('true')
    expect(fake.command.landed).toEqual([])
  })

  it('Train together on a routine that is not a class: its first machine exercise, Partner, both picked', async () => {
    handToTrainer({ routineId: 'own-1', person: { name: 'Sam' }, withMe: true })
    await mount()
    await tick(20)
    expect($('[data-way="group"]').getAttribute('aria-pressed')).toBe('true')
    expect($('[data-kg]').textContent).toBe('6')
    expect($('[data-person="u1"]').getAttribute('aria-pressed')).toBe('true')
    const chip = [...host.querySelectorAll('[data-person]')].find(b => b.textContent === 'Sam')
    expect(chip.getAttribute('aria-pressed')).toBe('true')
    const partner = [...host.querySelectorAll('.seg button')].find(b => b.textContent === 'Partner')
    expect(partner.getAttribute('aria-pressed')).toBe('true')
    expect(fake.command.landed).toEqual([])
  })

  it('Train together on a client routine with a warm-up circuit and a plain slot: its machine exercise, Partner', async () => {
    const mixed = { id: 'sam-w', name: 'Sam · Glutes B · Studio', ex: [
      { id: '0861', sets: 2, reps: 10, vitruvian: vit(9), sg: 'g1', sgName: 'Warm up', sgCircuit: iv },
      { id: '0001', sets: 2, mode: 'time', sec: 40, sg: 'g1', sgName: 'Warm up', sgCircuit: iv },
      { id: '0002', sets: 3, reps: 8 },
    ] }
    useStore.getState().update(s => { s.routines = [studio, plain, mixed] })
    handToTrainer({ routineId: 'sam-w', person: { name: 'Sam' }, withMe: true })
    await mount()
    await tick(20)
    expect($('[data-way="group"]').getAttribute('aria-pressed')).toBe('true')
    expect($('[data-kg]').textContent).toBe('9')
    expect($('[data-person="u1"]').getAttribute('aria-pressed')).toBe('true')
    const partner = [...host.querySelectorAll('.seg button')].find(b => b.textContent === 'Partner')
    expect(partner.getAttribute('aria-pressed')).toBe('true')
    expect(fake.command.landed).toEqual([])
  })

  it('is taken once: opening the trainer again loads nothing', async () => {
    handToTrainer({ routineId: 'own-1' })
    await mount()
    for (const r of roots.splice(0)) await act(async () => r.unmount())
    await mount()
    expect($('[data-solo-run]')).toBeNull()
  })
})

describe('the circuit chooser: the shared picker', () => {
  it('many circuits: a search; the routines of the people picked come first', async () => {
    const circ = (id, name) => ({ id, name, ex: [{ id: '0001', reps: 10, sg: 'c', sgCircuit: { mode: 'circuit', rounds: 3, gap: 0 } }, { id: '0861', reps: 10, sg: 'c', sgCircuit: { mode: 'circuit', rounds: 3, gap: 0 } }] })
    useStore.getState().update(s => {
      s.routines = [
        circ('a1', 'Alex · Day 1'), circ('a2', 'Alex · Day 2'),
        circ('s1', 'Sam · Day 1'), circ('s2', 'Sam · Day 2'),
        circ('m1', 'Michael · Mine 1'), circ('m2', 'Michael · Mine 2'), circ('m3', 'Michael · Mine 3'),
      ]
      s.coachPeople = [{ id: 'p1', name: 'Sam', kind: 'member', place: null, days: {} }]
    })
    localStorage.setItem('mjh_vitruvian_way_v1', 'group')
    await mount()
    // Two guests, named as the coach would pick them from the week.
    handToTrainer({ routineId: 's1', person: { name: 'Sam' } })
    for (const r of roots.splice(0)) await act(async () => r.unmount())
    await mount()
    await tick(20)
    await act(async () => $('[data-add-guest]').click())
    await tick(10)
    const group = [...host.querySelectorAll('.seg button')].find(b => b.textContent === 'Group circuit')
    await act(async () => group.click())
    await tick(10)
    expect($('[data-circuits] [data-finder-search]')).not.toBeNull()
    const groups = [...host.querySelectorAll('[data-circuits] [data-finder-group]')].map(g => g.dataset.finderGroup)
    expect(groups[0]).toBe('Sam')
    // Sam's group is open, the others closed until tapped or searched.
    expect([...host.querySelectorAll('[data-circuit]')].map(b => b.dataset.circuit)).toEqual(['s1', 's2'])
    expect($('[data-circuit="s1"]').getAttribute('aria-checked')).toBe('true')
    const input = $('[data-circuits] [data-finder-search]').closest('.searchf')?.querySelector('input') || $('[data-circuits] input')
    await act(async () => {
      const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set
      set.call(input, 'mine 2')
      input.dispatchEvent(new Event('input', { bubbles: true }))
    })
    await tick(10)
    expect([...host.querySelectorAll('[data-circuit]')].map(b => b.dataset.circuit)).toEqual(['m2'])
  })
})
