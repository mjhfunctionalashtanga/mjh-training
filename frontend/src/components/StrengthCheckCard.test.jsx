// @vitest-environment happy-dom
// The Strength check card (components/StrengthCheckCard.jsx) in a member's Progress tab and on its
// own: the latest check, left against right, the change since the last check with the same setup,
// every check side by side, the honest line; the Start button only where it is given. Made-up people.
import { act } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createRoot } from 'react-dom/client'
import TrainerMember from './TrainerMember.jsx'
import StrengthCheckCard from './StrengthCheckCard.jsx'
import { checksOf } from '../lib/strength-check.ts'

globalThis.IS_REACT_ACT_ENVIRONMENT = true

const fig = (peak, base = 20) => ({ peak, mean: peak - 6, rom: 410, spd: 520, curve: Array.from({ length: 21 }, (_, k) => base + (peak - base) * Math.sin(Math.PI * k / 20)), reps: 3 })
const testRow = (id, i, sd, peak, extra = {}) => ({ w: 0, r: 3, done: true, ...(sd ? { side: sd } : {}), sc: { id, i, role: 't', lvl: 'harder', ecc: 100, ...(sd ? { sd } : {}), m: fig(peak), ...extra } })
const workouts = [
  { id: 'a', d: '2026-11-20', start: 1, name: 'Vitruvian', entries: [
    { id: '0189', sets: [{ w: 0, r: 5, done: true, phase: 'warmup', sc: { id: 'c1', i: 0, role: 'w', lvl: 'hard', ecc: 100, sd: 'L' } }, testRow('c1', 0, 'L', 40), testRow('c1', 0, 'R', 38)] },
    { id: '0861', sets: [testRow('c1', 1, null, 70, { cab: { L: fig(36), R: fig(34) } })] },
  ] },
  { id: 'b', d: '2026-12-18', start: 2, name: 'Vitruvian', entries: [
    { id: '0189', sets: [testRow('c2', 0, 'L', 44, { setup: 'bench flat, strap short' }), testRow('c2', 0, 'R', 39)] },
    { id: '0861', sets: [testRow('c2', 1, null, 72, { lvl: 'epic', cab: { L: fig(37), R: fig(35) } })] },
  ] },
]
const base = {
  member: { id: 'u1', name: 'Sam' }, today: '2026-12-18', unit: 'kg', customEx: [], comments: [], changes: [], suggestions: [], grants: [],
  workouts: { list: workouts, next: null }, metrics: { streak: 2, week: { done: 1, planned: 3 }, flags: [] }, plans: { week: {}, routines: [] }, bodyweight: { entries: [] },
}

let host, root
const $ = s => host.querySelector(s)
const $$ = s => [...host.querySelectorAll(s)]
beforeEach(() => { host = document.createElement('div'); document.body.appendChild(host); root = createRoot(host) })
afterEach(async () => { await act(async () => root.unmount()); host.remove() })

describe('the Strength check card', () => {
  it("in a member's Progress tab: the latest check, L/R, the change since last time, the curve, every check side by side", async () => {
    await act(async () => root.render(<TrainerMember d={{ ...base, shared: ['metrics', 'workouts'] }} initialTab="progress" />))
    const card = $('[data-strength-check]')
    expect(card).not.toBeNull()
    expect($('[data-sc-pick="c2"]').getAttribute('aria-pressed')).toBe('true')
    const row = $('[data-sc-move="0189"]')
    expect(row.querySelector('[data-sc-peak="L"]').textContent).toBe('44')
    expect(row.querySelector('[data-sc-peak="R"]').textContent).toBe('39')
    // 44 against 39: 11.4 % weaker on the right, flagged
    expect(row.querySelector('[data-sc-lr]').dataset.scLr).toBe('11.4')
    expect(row.querySelector('[data-sc-lr]').dataset.scFlag).toBe('yes')
    expect(row.querySelector('[data-sc-lr]').textContent).toContain('Right is 11.4% weaker than left.')
    // since the check of 20 Nov: +10 % left, +2.6 % right
    expect([...row.querySelectorAll('[data-sc-change]')].map(x => x.dataset.scChange)).toEqual(['10', '2.6'])
    expect(row.querySelector('[data-sc-setup]').textContent).toContain('bench flat, strap short')
    expect(row.querySelectorAll('[data-sc-line]')).toHaveLength(2)
    // the row ran at Epic this time: not compared
    const two = $('[data-sc-move="0861"]')
    expect(two.querySelector('[data-sc-setup-changed]')).not.toBeNull()
    expect(two.querySelectorAll('[data-sc-change]')).toHaveLength(0)
    expect(two.querySelector('[data-sc-peak="both"]').textContent).toBe('72')
    expect(two.querySelector('[data-sc-lr]').dataset.scFlag).toBe('no')
    expect($('[data-sc-history]').textContent).toContain('40 / 38')
    expect($('[data-sc-honest]').textContent).toContain('Not a clinic measure of joint torque')
    // a coach looking at a member's own data: no Start here
    expect($('[data-sc-start]')).toBeNull()
    // an earlier check can be picked
    await act(async () => $('[data-sc-pick="c1"]').click())
    expect($('[data-sc-move="0189"] [data-sc-peak="L"]').textContent).toBe('40')
  })

  it('nothing yet: a quiet line, and Start where it is offered; lb converts', async () => {
    const onStart = vi.fn()
    await act(async () => root.render(<StrengthCheckCard checks={[]} nameOf={id => id} onStart={onStart} name="Sam" />))
    expect($('[data-sc-empty]').textContent).toContain('Sam has no strength check yet.')
    await act(async () => $('[data-sc-start]').click())
    expect(onStart).toHaveBeenCalledOnce()
    await act(async () => root.render(<StrengthCheckCard checks={checksOf(workouts)} unit="lb" nameOf={id => id} />))
    expect($('[data-sc-move="0189"] [data-sc-peak="L"]').textContent).toBe('97')
  })

  it('a member who does not share workouts: no card', async () => {
    await act(async () => root.render(<TrainerMember d={{ ...base, shared: ['metrics'] }} initialTab="progress" />))
    expect($('[data-strength-check]')).toBeNull()
  })
})
