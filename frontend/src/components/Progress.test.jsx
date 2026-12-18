// @vitest-environment happy-dom
// The Progress tab on a member's page (components/TrainerMember.jsx → Progress.jsx): only what they
// share, each figure on its own category; a lift's line, the weeks, the records; the range.
import { act } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createRoot } from 'react-dom/client'
import TrainerMember from './TrainerMember.jsx'

vi.mock('../lib/progress-print.js', async orig => ({ ...(await orig()), printProgress: vi.fn(() => Promise.resolve()) }))
const { printProgress } = await import('../lib/progress-print.js')
globalThis.IS_REACT_ACT_ENVIRONMENT = true

const TODAY = '2026-12-18'
const w = (d, bench, squat, prs = []) => ({ id: 'w' + d, d, name: 'Full', prs, entries: [
  { id: '0025', sets: [{ w: bench / 2, r: 10, done: true, warmup: true }, { w: bench, r: 8, done: true }, { w: bench, r: 8, done: true }] },
  { id: '0043', sets: [{ w: squat, r: 5, done: true }] },
] })
const list = [w('2026-12-15', 64, 100, ['0025']), w('2026-12-08', 62, 100), w('2026-11-24', 60, 97.5), w('2026-10-27', 60, 95)]
const base = {
  member: { id: 'u1', name: 'Sam' }, today: TODAY, unit: 'kg', customEx: [], comments: [], changes: [], suggestions: [], grants: [],
  workouts: { list, next: null }, metrics: { streak: 6, week: { done: 1, planned: 3 }, flags: [] }, plans: { week: { 1: ['a'], 4: ['b'] }, routines: [] },
  bodyweight: { entries: [{ d: '2026-11-01', w: 82 }, { d: '2026-12-14', w: 80.5 }] },
}

let host, root
const $ = s => host.querySelector(s)
const $$ = s => [...host.querySelectorAll(s)]
const render = async d => { await act(async () => root.render(<TrainerMember d={d} initialTab="progress" />)) }
beforeEach(() => { host = document.createElement('div'); document.body.appendChild(host); root = createRoot(host) })
afterEach(async () => { await act(async () => root.unmount()); host.remove() })

describe('a member’s Progress tab', () => {
  it('leads with the lift that rose most, then its line, the weeks against the plan, the records, the body weight', async () => {
    await render({ ...base, shared: ['metrics', 'workouts', 'plans', 'bodyweight'] })
    const hero = $('[data-pg-hero]').textContent
    expect(hero).toContain('Barbell Bench Press')
    expect(hero).toContain('+4')
    expect($('[data-pg-stat="last4"]').textContent).toContain('3 / 8')   // two planned days a week, from the plan
    expect($('[data-pg-stat="streak"]').textContent).toContain('6 wk')
    expect($('[data-pg-lift="0025"]').getAttribute('aria-pressed')).toBe('true')
    expect($('[data-pg-lifts] svg[role="img"]').getAttribute('aria-label')).toContain('60 kg to')
    expect($('[data-pg-weeks]')).not.toBeNull()
    expect($$('[data-pg-records] .pg-rec')).toHaveLength(1)
    expect($('[data-pg-bodyweight]').textContent).toContain('80.5')
  })

  it('switches the line to the estimated 1RM, and another lift', async () => {
    await render({ ...base, shared: ['metrics', 'workouts'] })
    const seg = [...$('[data-pg-lifts] .pg-metric').querySelectorAll('button')]
    await act(async () => seg[1].click())
    expect($('[data-pg-lifts] svg[role="img"]').getAttribute('aria-label')).toContain('Est. 1RM')
    await act(async () => $('[data-pg-lift="0043"]').click())
    expect($('[data-pg-lifts]').textContent).toContain('Barbell Full Squat')
  })

  it('leaves out what is not shared: no streak without key numbers, no lifts without workouts', async () => {
    await render({ ...base, shared: ['workouts'], metrics: undefined, bodyweight: undefined })
    expect($('[data-pg-stat="streak"]')).toBeNull()
    expect($('[data-pg-bodyweight]')).toBeNull()
    expect($('[data-pg-lifts]')).not.toBeNull()
    await render({ ...base, shared: ['metrics', 'bodyweight'], workouts: undefined })
    expect($('[data-pg-lifts]')).toBeNull()
    expect($('[data-pg-records]')).toBeNull()
    expect($('[data-pg-stat="records"]')).toBeNull()
    expect($('[data-pg-bodyweight]')).not.toBeNull()
  })

  it('has no Progress tab when nothing it draws is shared', async () => {
    await act(async () => root.render(<TrainerMember d={{ ...base, shared: ['notes'], workouts: undefined, metrics: undefined, bodyweight: undefined, plans: undefined }} />))
    expect([...host.querySelectorAll('.tr-tabs button')].map(b => b.textContent)).not.toContain('Progress')
  })

  it('tells the screen when the range widens, and prints the page', async () => {
    const onRange = vi.fn()
    await act(async () => root.render(<TrainerMember d={{ ...base, shared: ['workouts'], workouts: { list, next: '2026-10-27' } }} initialTab="progress" onProgressRange={onRange} />))
    expect(host.textContent).toContain('Older workouts are not all loaded.')
    await act(async () => [...$('.pg-range').querySelectorAll('button')][2].click())
    expect(onRange).toHaveBeenCalledWith('6m')
    await act(async () => $('[data-pg-report]').click())
    expect(printProgress).toHaveBeenCalledWith(expect.objectContaining({ range: expect.objectContaining({ key: '6m' }) }), expect.objectContaining({ name: 'Sam', unit: 'kg' }))
  })

  it('is calm with nothing logged', async () => {
    await render({ ...base, shared: ['workouts'], workouts: { list: [], next: null }, metrics: undefined, bodyweight: undefined })
    expect($('[data-pg-empty]').textContent).toContain('Sam')
  })
})
