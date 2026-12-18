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
  box = { pos: 0 }
  fake = fakeBluetooth({ name: 'Vee_TEST1', strict: true, sample: () => (box.pos ? sampleBytes(box.pos) : new Uint8Array(26)) })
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

  it('Train together on a client routine with a warm-up circuit and a plain slot: the circuit with its station, Group circuit', async () => {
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
    const group = [...host.querySelectorAll('.seg button')].find(b => b.textContent === 'Group circuit')
    expect(group.getAttribute('aria-pressed')).toBe('true')
    await click('[data-together-start]')
    // The warm-up's other slot is everyone's station; its plain slot (no machine) comes after it, as a stations-only part.
    expect(host.querySelectorAll('[data-station^="u1:"]')).toHaveLength(1)
    expect($('[data-next-circuit]').textContent).toBe('Next exercise')
    expect(fake.command.landed).toEqual([])
  })

  it('Train together on a 45-minute client routine (a plain warm-up, three circuits): every circuit in turn, its stations and rounds', async () => {
    const c = (sg, name) => ({ sg, sgName: name, sgCircuit: { mode: 'circuit', rounds: 3, gap: 15 } })
    const client = { id: 'sam-45', name: 'Sam · 45 min · Studio', ex: [
      { id: '0002', sets: 1, reps: 10 },
      { id: '0861', sets: 3, reps: 10, vitruvian: vit(5), ...c('w', 'Warm up') },
      { id: '0001', sets: 3, mode: 'time', sec: 45, ...c('w', 'Warm up') },
      { id: '0003', sets: 3, reps: 12, ...c('w', 'Warm up') },
      { id: '0004', sets: 3, reps: 12, ...c('w', 'Warm up') },
      { id: '0861', sets: 3, reps: 8, vitruvian: vit(7.5), ...c('s', 'Strength') },
      { id: '0005', sets: 3, mode: 'time', sec: 45, ...c('s', 'Strength') },
      { id: '0006', sets: 3, reps: 10, ...c('s', 'Strength') },
      { id: '0007', sets: 3, reps: 10, ...c('s', 'Strength') },
      { id: '0861', sets: 3, reps: 12, vitruvian: vit(10), ...c('k', 'Conditioning') },
      { id: '0008', sets: 3, mode: 'time', sec: 45, ...c('k', 'Conditioning') },
      { id: '0009', sets: 3, reps: 15, ...c('k', 'Conditioning') },
    ] }
    useStore.getState().update(s => { s.routines = [studio, plain, client] })
    handToTrainer({ routineId: 'sam-45', person: { name: 'Sam' }, withMe: true })
    await mount()
    await tick(20)
    // The plain warm-up first: its stations, no set, no weight; Start training keeps the people.
    expect($('[data-class-part]').textContent).toContain('Warm-up')
    expect($('[data-stations-only]')).not.toBeNull()
    expect($('[data-kg]')).toBeNull()
    expect($('[data-start]')).toBeNull()
    // Up next (owner 2026-12-18): the station off the machine, its format and sets, never a mode.
    expect($('[data-upnext-card]').dataset.upnextCard).toBe('0002')
    expect($('[data-upnext-mode]')).toBeNull()
    expect($('[data-upnext-plan]').textContent).toMatch(/^Straight sets · 10 reps/)
    expect($('[data-upnext-format]').textContent).toBe('All sets of one exercise, resting between sets.')
    await click('[data-together-start]')
    expect($('[data-together-start]')).toBeNull()
    expect($('[data-stations-only-note]').textContent).toContain('Sam')
    await click('[data-next-circuit]')
    expect($('[data-class-part]').textContent).toContain('Circuit 1 of 3')
    expect($('[data-class-part]').textContent).toContain('Warm up')
    expect($('[data-kg]').textContent).toBe('5')
    // The machine's exercise of the circuit: the Vitruvian mode apart from the circuit's format.
    expect($('[data-upnext-card]').dataset.upnextCard).toBe('0861')
    expect($('[data-upnext-setup]').dataset.upnextSetup).toMatch(/^Vitruvian · /)
    expect($('[data-upnext-plan]').textContent).toMatch(/^Circuit · 3 rounds/)
    expect($('[data-upnext-format]').textContent).toBe('Move through every station once, rest, then repeat for 3 rounds.')
    const stationsOf = () => [...host.querySelectorAll('[data-station^="u1:"]')].length
    expect(stationsOf()).toBe(3)
    expect([...host.querySelectorAll('[data-board-row]')].map(r => r.textContent).join(' ')).toContain('0 of 3')
    await click('[data-next-circuit]')
    expect($('[data-class-part]').textContent).toContain('Circuit 2 of 3')
    expect($('[data-class-part]').textContent).toContain('Strength')
    expect($('[data-kg]').textContent).toBe('7.5')
    expect(stationsOf()).toBe(3)
    await click('[data-next-circuit]')
    expect($('[data-class-part]').textContent).toContain('Circuit 3 of 3')
    expect($('[data-kg]').textContent).toBe('10')
    expect(stationsOf()).toBe(2)
    expect($('[data-next-circuit]')).toBeNull()
    // Both still on the board, and nothing reached the machine.
    expect(host.querySelectorAll('[data-board-row]')).toHaveLength(2)
    expect(fake.command.landed).toEqual([])
  })

  const twoMoves = { id: 'own-2', name: 'Pull and press', ex: [
    { id: '0861', sets: 1, reps: 8, vitruvian: vit(6) },
    { id: '0001', sets: 3, reps: 12 },
    { id: '0861', sets: 1, reps: 8, vitruvian: vit(8.5) },
  ] }

  it('Train together on a plain routine: exercise 1 taking turns, then exercise 2 by itself (Auto), the same two people', async () => {
    useStore.getState().update(s => { s.routines = [studio, plain, twoMoves] })
    handToTrainer({ routineId: 'own-2', person: { name: 'Sam' }, withMe: true })
    await mount()
    await tick(20)
    expect($('[data-class-part]').textContent).toContain('Exercise 1 of 2')
    expect($('[data-next-circuit]').textContent).toBe('Next exercise')
    expect($('[data-kg]').textContent).toBe('6')
    await click('[data-connect]')
    await tick(100)
    await click('[data-together-start]')
    expect($('[data-on-now]').textContent).toBe('On now: Me')
    await liftASet()
    await tick(50)
    expect($('[data-on-now]').textContent).toBe('On now: Sam')
    await liftASet()
    await tick(50)
    // The plain slot with no machine between them: its stations, and Auto stops there (no Lift to start).
    expect($('[data-stations-only-row="0001"]').textContent).toContain('3 × 12')
    expect($('[data-on-now]')).toBeNull()
    expect($('[data-upnext-card]').dataset.upnextCard).toBe('0001')
    expect($('[data-upnext-mode]')).toBeNull()
    expect($('[data-upnext-plan]').textContent).toMatch(/^Straight sets · 3 × 12/)
    const landed = fake.command.landed.length
    await tick(5000)
    expect($('[data-lift-to-start]')).toBeNull()
    expect($('[data-auto]')).toBeNull()
    expect(fake.command.landed.length).toBe(landed)
    await click('[data-next-circuit]')
    expect($('[data-class-part]').textContent).toContain('Exercise 2 of 2')
    expect($('[data-on-now]').textContent).toBe('On now: Me')
    expect($('[data-kg]').textContent).toBe('8.5')
    expect([...host.querySelectorAll('[data-board-row]')].map(r => r.textContent).join(' ')).toContain('0 of 1')
  }, 40_000)

  it('Train together: a plain machine exercise, then a circuit: taking turns, then the circuit with its stations', async () => {
    const mixed = { id: 'own-3', name: 'Row then circuit', ex: [
      { id: '0861', sets: 1, reps: 8, vitruvian: vit(6) },
      { id: '0861', sets: 2, reps: 10, vitruvian: vit(9), sg: 'g1', sgName: 'Finisher', sgCircuit: { mode: 'circuit', rounds: 2, gap: 0 } },
      { id: '0001', sets: 2, mode: 'time', sec: 40, sg: 'g1', sgName: 'Finisher', sgCircuit: { mode: 'circuit', rounds: 2, gap: 0 } },
    ] }
    useStore.getState().update(s => { s.routines = [studio, plain, mixed] })
    handToTrainer({ routineId: 'own-3', person: { name: 'Sam' }, withMe: true })
    await mount()
    await tick(20)
    await click('[data-connect]')
    await tick(100)
    await click('[data-together-start]')
    expect(host.querySelectorAll('[data-station]')).toHaveLength(0)
    await liftASet()
    await tick(50)
    await liftASet()
    await tick(50)
    // The routine's one circuit: its name (counted among circuits, not among all parts).
    expect($('[data-class-part]').textContent).toContain('Finisher')
    expect($('[data-kg]').textContent).toBe('9')
    expect(host.querySelectorAll('[data-station^="u1:"]')).toHaveLength(1)
    expect([...host.querySelectorAll('[data-board-row]')].map(r => r.textContent).join(' ')).toContain('0 of 2')
  }, 40_000)

  it('Train together on a plain routine with a one-sided move: Left then Right for each, then exercise 2', async () => {
    const sided = { id: 'own-4', name: 'Lunge then row', ex: [
      { id: '0861', sets: 1, reps: 8, side: true, vitruvian: vit(6) },
      { id: '0861', sets: 1, reps: 8, vitruvian: vit(8.5) },
    ] }
    useStore.getState().update(s => { s.routines = [studio, plain, sided] })
    handToTrainer({ routineId: 'own-4', person: { name: 'Sam' }, withMe: true })
    await mount()
    await tick(20)
    await click('[data-connect]')
    await tick(100)
    await click('[data-together-start]')
    expect($('[data-sides-order]')).not.toBeNull()
    const seen = []
    for (let k = 0; k < 4; k++) {
      seen.push($('[data-on-now]').textContent)
      expect($('[data-class-part]').textContent).toContain('Exercise 1 of 2')
      await liftASet()
      await tick(50)
    }
    expect(seen).toEqual(['On now: Me · Left', 'On now: Me · Right', 'On now: Sam · Left', 'On now: Sam · Right'])
    expect($('[data-class-part]').textContent).toContain('Exercise 2 of 2')
    expect($('[data-on-now]').textContent).toBe('On now: Me')
    expect($('[data-sides-order]')).toBeNull()
  }, 60_000)

  it('Train together on a plain routine with Auto off: Next exercise after exercise 1\'s sets', async () => {
    localStorage.setItem('mjh_vitruvian_auto_v1', '0')
    useStore.getState().update(s => { s.routines = [studio, plain, twoMoves] })
    handToTrainer({ routineId: 'own-2', person: { name: 'Sam' }, withMe: true })
    await mount()
    await tick(20)
    await click('[data-connect]')
    await tick(100)
    await click('[data-together-start]')
    await liftASet()
    await tick(50)
    await liftASet()
    await tick(50)
    expect($('[data-class-part]').textContent).toContain('Exercise 1 of 2')
    await click('[data-next-circuit]')
    expect($('[data-stations-only]')).not.toBeNull()
    await click('[data-next-circuit]')
    expect($('[data-class-part]').textContent).toContain('Exercise 2 of 2')
    expect($('[data-kg]').textContent).toBe('8.5')
    expect($('[data-on-now]').textContent).toBe('On now: Me')
  }, 40_000)

  it('Train together: a plain warm-up (stations only) connected with Auto on arms nothing; Next goes to the machine circuit', async () => {
    const cfg = { mode: 'circuit', rounds: 2, gap: 0 }
    const client = { id: 'sam-wu', name: 'Sam · Warm-up first', ex: [
      { id: '0002', sets: 1, mode: 'time', sec: 180 },
      { id: '0003', sets: 2, reps: 10 },
      { id: '0004', sets: 3, reps: 12, sg: 'a', sgName: 'Glutes', sgCircuit: cfg },
      { id: '0005', sets: 3, reps: 10, sg: 'a', sgName: 'Glutes', sgCircuit: cfg },
      { id: '0861', sets: 2, reps: 8, vitruvian: vit(7.5), sg: 'b', sgName: 'Back', sgCircuit: cfg },
      { id: '0001', sets: 2, mode: 'time', sec: 40, sg: 'b', sgName: 'Back', sgCircuit: cfg },
    ] }
    useStore.getState().update(s => { s.routines = [studio, plain, client] })
    handToTrainer({ routineId: 'sam-wu', person: { name: 'Sam' }, withMe: true })
    await mount()
    await tick(20)
    await click('[data-connect]')
    await tick(100)
    expect($('[data-class-part]').textContent).toContain('Warm-up')
    expect($('[data-stations-only-row="0002"]').textContent).toContain('180 s')
    expect($('[data-stations-only-row="0003"]').textContent).toContain('2 × 10')
    await click('[data-together-start]')
    const landed = fake.command.landed.length
    await tick(5000)
    expect($('[data-start]')).toBeNull()
    expect($('[data-lift-to-start]')).toBeNull()
    expect($('[data-auto]')).toBeNull()
    expect(fake.command.landed.length).toBe(landed)
    // The circuit with no machine: its stations and rounds, still nothing on the machine.
    await click('[data-next-circuit]')
    expect($('[data-class-part]').textContent).toContain('Circuit 1 of 2')
    expect($('[data-class-part]').textContent).toContain('Glutes')
    expect($('[data-stations-only-note]').textContent).toContain('2 rounds')
    expect($('[data-next-circuit]').textContent).toBe('Next circuit')
    await tick(3000)
    expect($('[data-lift-to-start]')).toBeNull()
    expect(fake.command.landed.length).toBe(landed)
    // The machine circuit: the same two people, its station, the slot's weight.
    await click('[data-next-circuit]')
    expect($('[data-class-part]').textContent).toContain('Circuit 2 of 2')
    expect($('[data-kg]').textContent).toBe('7.5')
    expect(host.querySelectorAll('[data-board-row]')).toHaveLength(2)
    expect(host.querySelectorAll('[data-station^="u1:"]')).toHaveLength(1)
    expect($('[data-stations-only]')).toBeNull()
  }, 40_000)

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
