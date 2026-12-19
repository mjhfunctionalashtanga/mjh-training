// @vitest-environment happy-dom
// Coach mode and Training mode on Home (MJH Training fork, owner 2026-12-17): the switch only for an
// account that coaches; Coach mode's week with each member's session, a tap to its preview; the
// preview's movements, sets and reps, machine load, rounds and notes; Members from the routine
// names; Find a routine, and in Training mode no member's routines and no classes.
import { act } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createRoot } from 'react-dom/client'
import { useStore } from '../store/useStore.js'
import { useUI } from '../store/useUI.js'
import { startFlow } from '../sheets.jsx'
import { startOrPreview, startPickerSheet } from '../components/StartSheets.jsx'
import { assignRoutine, getMembers, getMember, logWorkoutFor } from '../lib/trainer-api.js'
import { forgetAccounts } from './CoachHome.jsx'
import { takeHandoff } from '../lib/trainer-handoff.js'
import Home from '../views/Home.jsx'
import { todayISO } from '../lib/format.js'

const navTo = vi.fn()
vi.mock('react-router-dom', () => ({ useNavigate: () => navTo }))
vi.mock('../lib/nav.js', () => ({ nav: (...a) => navTo(...a), closeThenNav: vi.fn() }))
vi.mock('../sheets.jsx', () => ({
  starterPlanSheet: vi.fn(), bwSheet: vi.fn(), goalSheet: vi.fn(), dayOverrideSheet: vi.fn(),
  calendarSheet: vi.fn(), startFlow: vi.fn(), bwDeltaColor: () => '', weighInsSheet: vi.fn(), workoutDetailSheet: vi.fn(),
}))
// Signed in: nothing here talks to a server.
vi.mock('../lib/api.js', async orig => ({ ...(await orig()), api: vi.fn(() => new Promise(() => {})) }))
vi.mock('../components/StartSheets.jsx', () => ({ startPickerSheet: vi.fn(), startOrPreview: vi.fn() }))
vi.mock('../lib/trainer-api.js', async orig => ({ ...(await orig()), assignRoutine: vi.fn(), getMembers: vi.fn(), getMember: vi.fn(), logWorkoutFor: vi.fn() }))

globalThis.IS_REACT_ACT_ENVIRONMENT = true
const iv = { mode: 'intervals', work: 40, rest: 20, rounds: 2, after: 60 }
const routines = [
  { id: 'sa', name: 'Sam · Glutes A · With Michael · Studio', ex: [
    { id: '0861', sets: 2, reps: 10, vitruvian: { v: 1, mode: 'tut', reps: 10, kgPerCable: 2.5 }, note: 'Slow, right leg first.', sg: 'g1', sgName: '1 · Warm up', sgCircuit: iv },
    { id: '0001', sets: 2, mode: 'time', sec: 40, sg: 'g1', sgName: '1 · Warm up', sgCircuit: iv },
    { id: '0002', sets: 3, reps: 8, restSec: 90, tempo: '3-1-1-0' },
  ] },
  { id: 'sh', name: 'Sam · Glutes A · With Michael · Home', ex: [{ id: '0001', sets: 2, reps: 10 }] },
  { id: 'sb', name: 'Sam · Glutes B · Single leg · Studio', ex: [{ id: '0001', sets: 2, reps: 10 }] },
  { id: 'me', name: 'Michael · Day 1 · Squat', ex: [{ id: '0001', sets: 3, reps: 5 }] },
  { id: 'cl', name: 'Small group · A · Lower', ex: [{ id: '0001', sets: 3, reps: 5 }] },
]
const todayDay = new Date().getDay()

let host, root, sheetHost, sheetRoot
const $ = sel => host.querySelector(sel) || sheetHost.querySelector(sel)
const $$ = sel => [...host.querySelectorAll(sel), ...sheetHost.querySelectorAll(sel)]
/** The top sheet, drawn into its own host (the app's Modals is not mounted here). */
async function drawSheets() {
  const sheets = useUI.getState().sheets
  await act(async () => sheetRoot.render(<>{sheets.map(s => <div key={s.id} data-sheet={s.id}>{s.render(() => useUI.getState().closeSheet(s.id))}</div>)}</>))
}
const click = async el => { await act(async () => el.click()); await drawSheets() }
const setS = (over = {}, user = { id: 'u1', name: 'Michael Hall', admin: true }) => useStore.setState(s => ({
  S: { ...s.S, routines, week: { [todayDay]: ['me'] }, dayPlan: {}, workouts: [], active: null, weighIn: false, coachPeople: [], ...over },
  user, config: null,
}))
const mount = async () => { await act(async () => root.render(<Home />)) }

beforeEach(() => {
  vi.stubEnv('VITE_VITRUVIAN', '1')
  Object.defineProperty(navigator, 'bluetooth', { value: {}, configurable: true, writable: true })
  localStorage.clear()
  navTo.mockClear(); startFlow.mockClear(); startOrPreview.mockClear(); startPickerSheet.mockClear()
  assignRoutine.mockReset(); getMembers.mockReset(); getMember.mockReset(); logWorkoutFor.mockReset(); forgetAccounts()
  useUI.setState({ sheets: [] })
  host = document.createElement('div'); document.body.appendChild(host); root = createRoot(host)
  sheetHost = document.createElement('div'); document.body.appendChild(sheetHost); sheetRoot = createRoot(sheetHost)
})
afterEach(async () => {
  await act(async () => { root.unmount(); sheetRoot.unmount() })
  host.remove(); sheetHost.remove()
  vi.unstubAllEnvs()
  Object.defineProperty(navigator, 'bluetooth', { value: undefined, configurable: true, writable: true })
})

describe('the mode switch', () => {
  it('a client sees no switch, only Home as it was, and Choose a different workout', async () => {
    setS({}, { id: 'u2', name: 'Sam' })
    await mount()
    expect($('[data-mode-switch]')).toBeNull()
    expect($('[data-coach-home]')).toBeNull()
    expect($('[data-find-routine]')).toBeNull()
    expect($('[data-choose-workout]')).not.toBeNull()
  })
  it('a coach starts in Coach mode; one tap to Training mode, kept on the device', async () => {
    setS()
    await mount()
    expect($('[data-mode-switch]').dataset.modeSwitch).toBe('coach')
    expect($('[data-coach-home]')).not.toBeNull()
    const training = [...$('[data-mode-switch]').querySelectorAll('button')].find(b => b.textContent === 'Training mode')
    await click(training)
    expect($('[data-coach-home]')).toBeNull()
    expect(localStorage.getItem('mjh_app_mode_v1')).toBe('training')
  })
  it('a trainer (not an admin) coaches too', async () => {
    useStore.setState(s => ({ S: { ...s.S, routines, coachPeople: [] }, user: { id: 'u3', name: 'Tia' }, config: { trainers: { on: true, roles: { trainer: true } } } }))
    await mount()
    expect($('[data-mode-switch]')).not.toBeNull()
  })
})

describe('Coach mode', () => {
  const roster = [
    { id: 'p1', name: 'Sam', kind: 'member', place: null, days: { [todayDay]: 'sa' } },
    { id: 'c1', name: 'Thursday circuit', kind: 'class', place: null, days: { [todayDay]: 'cl' } },
  ]
  it('the week: today with the member\'s session; your session; the class today', async () => {
    setS({ coachPeople: roster })
    await mount()
    const row = $(`[data-week-day="${todayDay}"] [data-week-session="sa"]`)
    expect(row.textContent).toContain('Sam · Glutes A (Studio)')
    expect($('[data-today-mine] [data-my-session="me"]')).not.toBeNull()
    expect($('[data-today-classes] [data-class-session="cl"]').textContent).toContain('Thursday circuit')
  })

  it('a session opens its preview: every movement in order, sets × reps or time, machine load and what it logs, rounds, tempo, rest, notes', async () => {
    setS({ coachPeople: roster })
    await mount()
    await click($('[data-week-session="sa"]'))
    const p = $('[data-routine-preview="sa"]')
    expect(p).not.toBeNull()
    const slots = [...p.querySelectorAll('[data-preview-slot]')]
    expect(slots).toHaveLength(3)
    expect(slots[0].querySelector('[data-amount]').textContent).toBe('2 × 10')
    expect(slots[0].querySelector('[data-machine]').textContent).toBe('TUT · 2.5 kg per cable · Logged as 5 kg · 10 reps')
    expect(slots[0].textContent).toContain('Slow, right leg first.')
    expect(slots[1].querySelector('[data-amount]').textContent).toBe('2 × 40 s')
    // The rest has a line of its own now, with what it is between (owner, 2026-12-19).
    expect(slots[2].querySelector('[data-amount]').textContent).toBe('3 × 8 · Tempo 3-1-1-0')
    expect(slots[2].querySelector('[data-slot-timing]').textContent).toBe('Rest 1:30 between sets')
    expect(p.querySelector('[data-block-how]').textContent).toBe('Intervals · 40 s on, 20 s off · 2 rounds')
    expect(p.querySelector('[data-preview-tags]').textContent).toContain('Studio')
    // A client's machine routine (owner 2026-12-18): Coach Sam (first, the big one), Join Sam; no
    // Start workout (no Vitruvian workout without the Vitruvian) and no Start on the Vitruvian as you.
    const labels = [...p.querySelectorAll('.rp-actions button')].map(b => b.textContent)
    expect(labels).toEqual(['Coach Sam on the Vitruvian', 'Join Sam (take turns)'])
    expect(p.querySelector('[data-preview-coach]').className).toContain('primary')
    expect($('[data-preview-start]')).toBeNull()
    expect($('[data-preview-vitruvian]')).toBeNull()
    await click($('[data-preview-coach]'))
    // Coach: only Sam handed (no withMe), then the trainer opens.
    const h = takeHandoff()
    expect(h).toMatchObject({ routineId: 'sa', person: { name: 'Sam' } })
    expect(h.withMe).toBeUndefined()
    expect(navTo).toHaveBeenCalledWith('/vitruvian')
    expect(useUI.getState().sheets).toHaveLength(0)
    // Join: you and Sam take turns.
    await click($('[data-week-session="sa"]'))
    await click($('[data-preview-together]'))
    expect(takeHandoff()).toMatchObject({ routineId: 'sa', person: { name: 'Sam' }, withMe: true })
  })

  it('your own machine routine: only Start on the Vitruvian, as you', async () => {
    setS({ routines: [...routines, { id: 'mv', name: 'Michael · Day 2 · Rows', ex: [{ id: '0861', sets: 3, reps: 8, vitruvian: { v: 1, mode: 'oldSchool', reps: 8, kgPerCable: 10 } }] }] })
    await mount()
    const field = $('[data-home-search-field]')
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(field, 'rows')
      field.dispatchEvent(new Event('input', { bubbles: true }))
    })
    await drawSheets()
    await click($('[data-search-routine="mv"]'))
    const labels = [...$('[data-routine-preview="mv"]').querySelectorAll('.rp-actions button')].map(b => b.textContent)
    expect(labels).toEqual(['Start on the Vitruvian'])
    await click($('[data-preview-vitruvian]'))
    expect(takeHandoff()).toEqual(expect.objectContaining({ routineId: 'mv' }))
    expect(navTo).toHaveBeenCalledWith('/vitruvian')
  })

  it('a Home version has no machine: only Start, as a workout in the app', async () => {
    setS({ coachPeople: [{ id: 'p1', name: 'Sam', kind: 'member', place: 'home', days: { [todayDay]: 'sa' } }] })
    await mount()
    await click($('[data-week-session="sh"]'))
    expect($('[data-preview-vitruvian]')).toBeNull()
    await click($('[data-preview-start]'))
    // Started the way every planned start goes (the exercises left over last time offered first), without the older preview.
    expect(startOrPreview).toHaveBeenCalledWith(['sh'], { preview: false })
  })

  it('first open: members offered from the routine names, added in one tap', async () => {
    setS()
    await mount()
    expect($('[data-suggest]').textContent).toContain('Sam')
    expect($('[data-suggest]').textContent).not.toContain('Michael')
    await click($('[data-add-suggested]'))
    expect(useStore.getState().S.coachPeople.map(p => p.name)).toEqual(['Sam'])
  })

  it('an account named otherwise: its own routine names are offered too, and one tap leaves them out', async () => {
    setS({ routines: [...routines, { id: 'me2', name: 'Michael · Day 2 · Bench', ex: [{ id: '0001' }] }] }, { id: 'u1', name: 'mjh', admin: true })
    await mount()
    expect($$('[data-suggest-name]').map(b => b.dataset.suggestName)).toEqual(['Michael', 'Sam'])
    await click($('[data-suggest-name="Michael"]'))
    await click($('[data-add-suggested]'))
    expect(useStore.getState().S.coachPeople.map(p => p.name)).toEqual(['Sam'])
  })

  it('Members: a day programmed from the picker, their routines first', async () => {
    setS({ coachPeople: [{ id: 'p1', name: 'Sam', kind: 'member', place: null, days: {} }] })
    await mount()
    const members = [...host.querySelectorAll('button')].find(b => b.textContent.startsWith('Members'))
    await click(members)
    const sam = [...sheetHost.querySelectorAll('[data-members-sheet] button')].find(b => b.textContent.includes('Sam'))
    await click(sam)
    const monday = [...sheetHost.querySelectorAll('[data-person-sheet] button')].find(b => b.textContent.startsWith('Monday'))
    await click(monday)
    expect([...sheetHost.querySelectorAll('[data-day-pick] [data-finder-group]')][0].dataset.finderGroup).toBe('Sam')
    await click($('[data-day-routine="sb"]'))
    expect(useStore.getState().S.coachPeople[0].days).toEqual({ 1: 'sb' })
  })

  it('Find a routine: search and chips over everything, by person and collection', async () => {
    setS()
    await mount()
    // Before Sam is on the roster, Sam's routines are not anyone else's: the roster decides.
    const find = [...host.querySelectorAll('button')].find(b => b.textContent.startsWith('Find a routine'))
    await click(find)
    expect($$('[data-finder-group]').map(g => g.dataset.finderGroup)).toEqual(['own', 'classes'])
    act(() => useUI.setState({ sheets: [] }))
    setS({ coachPeople: [{ id: 'p1', name: 'Sam', kind: 'member', place: null, days: {} }] })
    await click(find)
    expect($$('[data-finder-group]').map(g => g.dataset.finderGroup)).toEqual(['Sam', 'own', 'classes'])
    // Nothing narrowed: the headers only.
    expect($$('[data-finder-routine]')).toHaveLength(0)
    await click($('[data-finder-collection-chip="members"]'))
    await click($('[data-finder-where-chip="home"]'))
    expect($$('[data-finder-routine]').map(b => b.dataset.finderRoutine)).toEqual(['sh'])
    expect($('[data-finder-collection-chips]')).not.toBeNull()
  })
})

describe('a member with no account: their sets, and their own app', () => {
  const day = todayISO()
  const kept = { p1: [
    { d: day, start: 1, end: 4, name: 'Vitruvian', unit: 'kg', routineIds: ['sa'], entries: [{ id: '0861', sets: [
      { sid: 'k1', w: 5, r: 10, done: true, src: 'vitruvian' }, { sid: 'k2', w: 5, r: 10, done: true, src: 'vitruvian' }] }] },
  ] }
  const trainer = { trainers: { on: true, roles: { trainer: true } } }
  const openSam = async (person, members = []) => {
    getMembers.mockResolvedValue({ members })
    useStore.setState(s => ({ S: { ...s.S, routines, week: {}, dayPlan: {}, workouts: [], active: null, weighIn: false, coachPeople: [person], coachLog: kept },
      user: { id: 'u1', name: 'Michael Hall', admin: true }, config: trainer }))
    await mount()
    const members_ = [...host.querySelectorAll('button')].find(b => b.textContent.startsWith('Members'))
    await click(members_)
    await click([...sheetHost.querySelectorAll('[data-members-sheet] button')].find(b => b.textContent.includes('Sam')))
    await act(async () => {})
    await drawSheets()
  }
  it('the sets kept for them show on them: date, exercise, sets × reps × load; none in your own workouts', async () => {
    await openSam({ id: 'p1', name: 'Sam', kind: 'member', place: null, days: {} })
    const box = $('[data-kept-sets]')
    expect(box.textContent).toContain('2 × 10 × 5 kg')
    expect(useStore.getState().S.workouts).toEqual([])
    // Not linked to an account: nothing to move them to.
    expect($('[data-move-sets]')).toBeNull()
  })
  it('linked to their account: one tap moves them (one workout a day) and they leave your account', async () => {
    logWorkoutFor.mockResolvedValue({ ok: true })
    await openSam({ id: 'p1', name: 'Sam', kind: 'member', place: null, days: {}, uid: 'u_sam' }, [{ member: { id: 'u_sam', name: 'Sam' }, summary: { unit: 'lb' } }])
    await click($('[data-move-sets]'))
    await act(async () => {})
    expect(logWorkoutFor).toHaveBeenCalledTimes(1)
    const [uid, w] = logWorkoutFor.mock.calls[0]
    expect(uid).toBe('u_sam')
    expect(w.entries[0].sets.map(s => s.w)).toEqual([11, 11])   // in their unit
    expect(useStore.getState().S.coachLog).toEqual({})
  })
  it('they have not let you log their workouts: the sets stay with you and you are told why', async () => {
    logWorkoutFor.mockRejectedValue(Object.assign(new Error('no'), { status: 403, data: { code: 'level' } }))
    await openSam({ id: 'p1', name: 'Sam', kind: 'member', place: null, days: {}, uid: 'u_sam' }, [{ member: { id: 'u_sam', name: 'Sam' }, summary: { unit: 'kg' } }])
    await click($('[data-move-sets]'))
    await act(async () => {})
    expect(useStore.getState().S.coachLog.p1[0].entries[0].sets).toHaveLength(2)
    expect(useUI.getState().toastMsg).toContain('My coach may log my workouts')
  })
  it('Send this week twice: the second answer is "unchanged", and it says nothing changed', async () => {
    assignRoutine.mockResolvedValue({ ok: true, results: [{ outcome: 'unchanged' }] })
    await openSam({ id: 'p1', name: 'Sam', kind: 'member', place: null, days: { 1: 'sa', 4: 'sb' }, uid: 'u_sam' }, [{ member: { id: 'u_sam', name: 'Sam' }, summary: {} }])
    await click($('[data-send-week]'))
    await act(async () => {})
    expect(assignRoutine).toHaveBeenCalledTimes(2)
    expect(useUI.getState().toastMsg).toBe('Already in Sam’s app. Nothing changed.')
    assignRoutine.mockResolvedValue({ ok: true, results: [{ outcome: 'applied' }] })
    await click($('[data-send-week]'))
    await act(async () => {})
    expect(useUI.getState().toastMsg).toBe('Sent to Sam’s app.')
    assignRoutine.mockResolvedValue({ ok: true, results: [{ outcome: 'skipped', reason: 'level' }] })
    await click($('[data-send-week]'))
    await act(async () => {})
    expect(useUI.getState().toastMsg).toBe('0 of 2 sent. Try the rest again later.')
  })
})

describe('Training mode', () => {
  it('Choose a workout\'s library lists only your own: no member\'s routines, no classes', async () => {
    localStorage.setItem('mjh_app_mode_v1', 'training')
    setS({ coachPeople: [{ id: 'p1', name: 'Sam', kind: 'member', place: null, days: {} }] })
    await mount()
    expect($('[data-find-routine]')).toBeNull()
    await click($('[data-choose-workout]'))
    const all = $$('[data-finder-group]').map(g => g.dataset.finderGroup)
    expect(all).toEqual(['own'])
    expect($('[data-finder-collection-chips]')).toBeNull()
    expect(sheetHost.textContent).not.toContain('Sam')
  })
  it('Choose a different workout opens the Choose a workout sheet (Quick change, then something else)', async () => {
    localStorage.setItem('mjh_app_mode_v1', 'training')
    setS()
    await mount()
    await click($('[data-choose-workout]'))
    expect($('[data-choose-sheet]')).not.toBeNull()
    expect(startPickerSheet).not.toHaveBeenCalled()
  })
  it('the today row opens its preview, in Training mode too', async () => {
    localStorage.setItem('mjh_app_mode_v1', 'training')
    setS()
    await mount()
    await click(host.querySelector('.today-row'))
    expect($('[data-routine-preview="me"]')).not.toBeNull()
    await click($('[data-preview-start]'))
    expect(startOrPreview).toHaveBeenCalledWith(['me'], { preview: false })
  })
})

describe('Coach mode: Add a client, Members and the dashboard on the page; Coach settings is the coaching voice', () => {
  const roster = [{ id: 'p1', name: 'Sam', kind: 'member', place: null, days: { [todayDay]: 'sa' } }]
  it('an admin: Add a client opens Admin\'s New client sheet; Members; all on the page, not in Coach settings', async () => {
    setS({ coachPeople: roster })
    await mount()
    expect(host.querySelector('[data-coach-add-client]')).not.toBeNull()
    expect(host.querySelector('[data-coach-members]')).not.toBeNull()
    expect($('[data-coach-dashboard]')).toBeNull()
    await click($('[data-coach-settings]'))
    expect($('[data-coach-settings-sheet]')).not.toBeNull()
    expect($('[data-coach-settings-sheet] [data-coach-add-client]')).toBeNull()
    expect($('[data-coach-settings-sheet] [data-coach-members]')).toBeNull()
    expect($('[data-coach-settings-sheet] [data-coach-defaults]')).not.toBeNull()
    await act(async () => useUI.getState().closeAll())
    await drawSheets()
    // The New client sheet is a lazy import: wait for it (up to 2 s), not a fixed 50 ms that a busy run misses.
    await act(async () => { $('[data-coach-add-client] button').click(); for (let i = 0; i < 40 && useUI.getState().sheets.length < 1; i++) await new Promise(r => setTimeout(r, 50)) })
    await drawSheets()
    expect(useUI.getState().sheets).toHaveLength(1)
    expect(sheetHost.textContent).toContain('New client')
    await act(async () => useUI.getState().closeSheet(useUI.getState().sheets[0].id))
    await drawSheets()
    await click($('[data-coach-members] button'))
    expect($('[data-members-sheet]')).not.toBeNull()
  })

  it('sides on one-sided exercises: both sides first by default, alternate kept as vitSidesMode; cues on the same setting', async () => {
    setS({ coachPeople: roster, vitCoachCues: 'off' })
    await mount()
    await click($('[data-coach-settings]'))
    expect($('[data-sides="both"]').getAttribute('aria-pressed')).toBe('true')
    await click($('[data-sides="alternate"]'))
    expect(useStore.getState().S.vitSidesMode).toBe('alternate')
    expect($('[data-sides="alternate"]').getAttribute('aria-pressed')).toBe('true')
    expect($('[data-sides-programmed]')).toBeNull()
    await click($('[data-sides="programmed"]'))
    expect(useStore.getState().S.vitSidesMode).toBe('programmed')
    expect($('[data-sides-programmed]')).not.toBeNull()
    const up = [...$('[data-coach-defaults]').querySelectorAll('.seg button')].find(b => b.textContent === 'Up! only')
    await click(up)
    expect(useStore.getState().S.vitCoachCues).toBe('up')
  })

  it('a trainer who is not an admin: no Add a client; the trainer dashboard', async () => {
    useStore.setState(s => ({ S: { ...s.S, routines, coachPeople: roster, workouts: [], week: {}, dayPlan: {} }, user: { id: 'u3', name: 'Tia' }, config: { trainers: { on: true, roles: { trainer: true } } } }))
    await mount()
    expect($('[data-coach-add-client]')).toBeNull()
    await click(host.querySelector('[data-coach-dashboard] button'))
    expect(navTo).toHaveBeenCalledWith('/trainer')
  })

  it('a member\'s own sheet lists their routines; one opens its preview with Join (take turns), you and they picked', async () => {
    setS({ coachPeople: roster })
    await mount()
    await click(host.querySelector('[data-coach-members] button'))
    const sam = [...$$('[data-members-sheet] button')].find(b => b.textContent.includes('Sam'))
    await click(sam)
    const rows = [...$('[data-their-routines]').querySelectorAll('button')]
    expect(rows.map(b => b.textContent)).toEqual(expect.arrayContaining([expect.stringContaining('Glutes A'), expect.stringContaining('Glutes B')]))
    await click(rows.find(b => b.textContent.includes('Glutes A') && !b.textContent.includes('Home')) || rows[0])
    await click($('[data-preview-together]'))
    expect(takeHandoff()).toMatchObject({ person: { name: 'Sam' }, withMe: true })
    expect(navTo).toHaveBeenCalledWith('/vitruvian')
  })
})

// Coaching's search (owner 2026-12-18: "Type their name, it pulls up their routines and stuff
// immediately"): one field at the top for people and routines; the Members sheet's own filter.
describe('searching people and routines from Coaching', () => {
  const type = async (el, v) => {
    const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set
    await act(async () => { set.call(el, v); el.dispatchEvent(new Event('input', { bubbles: true })) })
    await drawSheets()
  }
  const roster = [
    { id: 'p1', name: 'Sam Rivera', kind: 'member', place: null, days: { [todayDay]: 'sb' } },
    { id: 'p2', name: 'Alex Moreno', kind: 'member', place: null, days: {} },
  ]
  const kept = { p1: [
    { d: '2026-12-01', unit: 'kg', entries: [{ id: '0025', sets: [{ sid: 'a', w: 40, r: 8, done: true }] }] },
    { d: '2026-12-08', unit: 'kg', entries: [{ id: '0025', sets: [{ sid: 'b', w: 42.5, r: 8, done: true }] }] },
  ] }

  it('a full name in any order opens that person in place: next day, last session, their routines with Start', async () => {
    // On the roster as "Sam" (their routines are "Sam · …"), in their own app as "Sam Rivera": found by either, once.
    setS({ coachPeople: [{ ...roster[0], name: 'Sam', uid: 'u9' }, roster[1]], coachLog: kept })
    useStore.setState({ config: { trainers: { on: true, roles: { trainer: true } } } })
    getMembers.mockResolvedValue({ members: [{ member: { id: 'u9', name: 'Sam Rivera' }, summary: { streak: 3, lastWorkout: '2026-12-10' } }, { member: { id: 'u7', name: 'Jordan Lee' }, summary: {} }] })
    await mount()
    expect($('[data-home-search-field]')).not.toBeNull()
    expect($('[data-week-strip]')).not.toBeNull()
    await type($('[data-home-search-field]'), 'rivera sam')
    await act(async () => { await new Promise(r => setTimeout(r, 0)) })
    expect($('[data-week-strip]')).toBeNull()                         // the results are the page while it holds text
    expect($$('[data-person-hit]').map(c => c.getAttribute('data-person-hit'))).toEqual(['p1'])
    const card = $('[data-person-hit="p1"]')
    expect(card.querySelector('[aria-expanded="true"]')).not.toBeNull()
    expect(card.textContent).toContain('Sam Rivera')                  // the account's name under the roster's
    expect(card.textContent).toContain('Today')
    expect(card.textContent).toContain('3 wk')
    expect($$('[data-person-routine]').map(b => b.getAttribute('data-person-routine'))).toEqual(['sb', 'sa', 'sh'])
    // A machine routine: Join and Coach, no Start workout; one with no machine: Start.
    expect($('[data-person-start="sa"]')).toBeNull()
    expect($('[data-person-together="sa"]')).not.toBeNull()
    expect($('[data-person-start="sb"]')).not.toBeNull()
    expect($('[data-person-coach="sb"]')).toBeNull()
    await click($('[data-person-coach="sa"]'))
    const h = takeHandoff()
    expect(h).toMatchObject({ routineId: 'sa', person: { name: 'Sam', uid: 'u9' } })
    expect(h.withMe).toBeUndefined()
    await click($('[data-person-start="sb"]'))
    expect(startOrPreview).toHaveBeenCalledWith(['sb'], { preview: false })
  })

  it('finds routines by name too, and says so when nothing answers', async () => {
    setS({ coachPeople: roster })
    await mount()
    await type($('[data-home-search-field]'), 'squat')
    expect($('[data-search-people]')).toBeNull()
    expect($$('[data-search-routine]').map(b => b.getAttribute('data-search-routine'))).toContain('me')
    await type($('[data-home-search-field]'), 'zzz')
    expect($('[data-search-none]')).not.toBeNull()
    await act(async () => $('[data-home-search-field]').parentElement.querySelector('.clear').click())
    expect($('[data-week-strip]')).not.toBeNull()
  })

  it('opens a person’s Progress from their card, from the sets kept for them', async () => {
    setS({ coachPeople: roster, coachLog: kept })
    await mount()
    await type($('[data-home-search-field]'), 'sam riv')
    await click($('[data-person-progress]'))
    expect($('[data-progress-sheet="p1"]')).not.toBeNull()
    expect($('[data-pg-hero]').textContent).toContain('+2.5')
  })

  it('a linked person’s Progress from their card brings their shared workouts, as their sheet does', async () => {
    setS({ coachPeople: [{ ...roster[0], uid: 'u9' }, roster[1]], coachLog: kept })
    useStore.setState({ config: { trainers: { on: true, roles: { trainer: true } } } })
    getMembers.mockResolvedValue({ members: [{ member: { id: 'u9', name: 'Sam Rivera' }, summary: {} }, { member: { id: 'u7', name: 'Jordan Lee' }, summary: {} }] })
    getMember.mockResolvedValue({ member: { id: 'u9', name: 'Sam Rivera' }, unit: 'kg', shared: ['workouts'], workouts: { list: [
      { id: 'w1', d: '2026-12-15', entries: [{ id: '0025', sets: [{ w: 45, r: 8, done: true }] }] }], next: null } })
    await mount()
    await type($('[data-home-search-field]'), 'sam')
    await act(async () => { await new Promise(r => setTimeout(r, 0)) })
    await click($('[data-person-progress]'))
    await act(async () => { await new Promise(r => setTimeout(r, 0)) })
    expect(getMember).toHaveBeenCalledWith('u9', null, 100)
    await drawSheets()
    expect($('[data-pg-hero]').textContent).toContain('+5')                  // 40 kept, then 45 shared
  })

  it('an account not on the roster: found by name, opened in the dashboard', async () => {
    setS({ coachPeople: roster })
    useStore.setState({ config: { trainers: { on: true, roles: { trainer: true } } } })
    getMembers.mockResolvedValue({ members: [{ member: { id: 'u7', name: 'Jordan Lee' }, summary: { lastWorkout: '2026-12-10' } }] })
    await mount()
    await type($('[data-home-search-field]'), 'lee jor')
    await act(async () => { await new Promise(r => setTimeout(r, 0)) })
    expect($('[data-person-hit="u7"]').textContent).toContain('Jordan Lee')
    await click($('[data-person-open]'))
    expect(navTo).toHaveBeenCalledWith('/trainer/m/u7')
  })

  it('a member’s own sheet has Progress too', async () => {
    setS({ coachPeople: roster, coachLog: kept })
    await mount()
    await type($('[data-home-search-field]'), 'sam')
    await click($('[data-person-open]'))
    await click($('[data-person-sheet="p1"] .row, [data-person-sheet="p1"] button'))
    expect($('[data-progress-sheet="p1"]')).not.toBeNull()
  })

  it('the Members sheet filters as you type, accents and case aside', async () => {
    setS({ coachPeople: [...roster, { id: 'p3', name: 'José Núñez', kind: 'member', place: null, days: {} }] })
    await mount()
    await click(host.querySelector('[data-coach-members] button'))
    await type($('[data-members-search]'), 'jose')
    expect($('[data-members-sheet]').textContent).toContain('José Núñez')
    expect($('[data-members-sheet]').textContent).not.toContain('Sam Rivera')
    await type($('[data-members-search]'), 'nobody')
    expect($('[data-members-none]')).not.toBeNull()
  })
})
