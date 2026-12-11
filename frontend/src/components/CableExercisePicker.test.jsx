// @vitest-environment happy-dom
// The Vitruvian trainer's cable exercise picker: the three ways to list, the search, one tap picks.
import { act } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createRoot } from 'react-dom/client'
import { useUI } from '../store/useUI.js'
import { cableExercisePicker } from './CableExercisePicker.jsx'

globalThis.IS_REACT_ACT_ENVIRONMENT = true
let host, root, onPick, unsub
const $ = sel => host.querySelector(sel)
const $$ = sel => [...host.querySelectorAll(sel)]
const groups = () => $$('[data-cable-group]').map(g => g.getAttribute('data-cable-group'))
const heads = () => $$('[data-cable-group] h4').map(h => h.textContent)
const ids = () => $$('[data-cable-ex]').map(b => b.getAttribute('data-cable-ex'))
const names = (sel = '') => $$(`${sel} [data-cable-ex] .tt`).map(n => n.textContent)
const chips = () => $$('[data-cable-chip]').map(c => c.getAttribute('data-cable-chip'))
const chip = async key => { await act(async () => $(`[data-cable-chip="${key}"]`).click()) }
const noCount = h => h.replace(/ · \d+$/, '')

async function open(current = '0861') {
  onPick = vi.fn()
  cableExercisePicker({ current, onPick })
  const sh = useUI.getState().sheets.at(-1)
  host = document.createElement('div'); document.body.appendChild(host)
  root = createRoot(host)
  // The sheet as the host draws it: re-rendered from the store, gone once closed.
  const draw = () => { const s = useUI.getState().sheets.find(x => x.id === sh.id); root.render(s ? s.render(() => useUI.getState().closeSheet(sh.id)) : null) }
  await act(async () => draw())
  unsub = useUI.subscribe(() => draw())
}
const mode = async label => { await act(async () => $$('[data-cable-mode] button').find(b => b.textContent === label).click()) }
const type = async q => {
  const input = $('[data-cable-search]')
  const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set
  await act(async () => { set.call(input, q); input.dispatchEvent(new Event('input', { bubbles: true })) })
}

beforeEach(() => { useUI.setState({ sheets: [] }) })
afterEach(async () => { unsub?.(); await act(async () => root.unmount()); document.body.innerHTML = '' })

describe('the cable exercise picker', () => {
  it('opens by target area: the areas head to toe, each header with its count, the current exercise ticked', async () => {
    await open()
    expect($$('[data-cable-mode] button').map(b => b.textContent)).toEqual(['By target area', 'A to Z', 'By equipment'])
    expect(groups()).toEqual(['chest', 'back', 'shoulders', 'biceps', 'triceps', 'forearms', 'core', 'glutes', 'legs', 'hamstrings', 'calves'])
    expect(heads().map(noCount)).toEqual(['Chest', 'Back muscles', 'Shoulders', 'Biceps', 'Triceps', 'Forearms', 'Core', 'Glutes', 'Legs', 'Hamstrings', 'Calves'])
    for (const g of $$('[data-cable-group]')) expect(g.querySelector('h4').textContent).toBe(`${noCount(g.querySelector('h4').textContent)} · ${g.querySelectorAll('[data-cable-ex]').length}`)
    expect(new Set(groups()).size).toBe(groups().length)
    expect($('[data-cable-ex="0861"]').getAttribute('aria-pressed')).toBe('true')
    expect($('[data-cable-group="back"] [data-cable-ex="0861"]')).not.toBeNull()
  })

  it('Chest does not swallow the list: curls, rows and squats sit in their own areas', async () => {
    await open()
    const chest = names('[data-cable-group="chest"]')
    expect(chest.length).toBeLessThan(ids().length / 4)
    expect(chest.some(n => /curl|row|squat|raise|kickback/i.test(n))).toBe(false)
    expect(names('[data-cable-group="biceps"]').some(n => /curl/i.test(n))).toBe(true)
    expect(names('[data-cable-group="hamstrings"]').some(n => /leg curl/i.test(n))).toBe(true)
    expect(names('[data-cable-group="calves"]').some(n => /calf raise/i.test(n))).toBe(true)
  })

  it('in a section, names drop "Cable" and sort on what is left', async () => {
    await open()
    const chest = names('[data-cable-group="chest"]')
    expect(chest.some(n => /^cable\b/i.test(n))).toBe(false)
    expect(chest).toContain('Bench Press')
    expect(chest).toContain('Decline Fly')
    expect([...chest].sort((a, b) => a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' }))).toEqual(chest)
    // The full library name is still there, on the row's title.
    expect($('[data-cable-group="back"] [data-cable-ex="0861"]').getAttribute('title')).toBe('Cable Seated Row')
    // The section says the area, so the rows do not repeat it.
    expect($$('[data-cable-group="chest"] .ss').some(n => /chest/i.test(n.textContent))).toBe(false)
  })

  it('the filter chips: All plus one per area, with counts; Back shows only back, All brings the rest back', async () => {
    await open()
    const all = ids().length
    expect(chips()).toEqual(['all', ...groups()])
    expect($('[data-cable-chips]').getAttribute('aria-label')).toBe('Filter by target area')
    expect($('[data-cable-chip="all"]').getAttribute('aria-pressed')).toBe('true')
    expect($('[data-cable-chip="all"] [data-cable-count]').textContent).toBe(String(all))
    const backCount = $$('[data-cable-group="back"] [data-cable-ex]').length
    expect($('[data-cable-chip="back"] [data-cable-count]').textContent).toBe(String(backCount))
    await chip('back')
    expect($('[data-cable-chip="back"]').classList.contains('on')).toBe(true)
    expect($('[data-cable-chip="all"]').getAttribute('aria-pressed')).toBe('false')
    expect(groups()).toEqual(['back'])
    expect(ids()).toHaveLength(backCount)
    expect(ids()).toContain('0861')
    // The chip row stays whole, so another area is one tap away.
    expect(chips()).toEqual(['all', 'chest', 'back', 'shoulders', 'biceps', 'triceps', 'forearms', 'core', 'glutes', 'legs', 'hamstrings', 'calves'])
    await chip('all')
    expect(ids()).toHaveLength(all)
    expect(groups()).toHaveLength(11)
  })

  it('the chip holds while the picker is open, the search works inside it, and By equipment has its own row', async () => {
    await open()
    await chip('back')
    await type('row')
    expect(groups()).toEqual(['back'])
    expect(ids().length).toBeGreaterThan(0)
    expect($$('[data-cable-ex] .tt').every(n => /row/i.test(n.textContent))).toBe(true)
    expect($('[data-cable-chip="back"] [data-cable-count]').textContent).toBe(String(ids().length))
    await mode('By equipment')
    expect(chips()).toEqual(['all', 'bar', 'ankleStraps', 'strapCouplers', 'squatBelt', 'bench', 'handles'])
    expect($('[data-cable-chips]').getAttribute('aria-label')).toBe('Filter by equipment')
    await type('')
    await chip('bar')
    expect(groups()).toEqual(['bar'])
    expect(ids()).toHaveLength(9)
    await mode('A to Z')
    expect($('[data-cable-chips]')).toBeNull()
    await mode('By target area')
    expect($('[data-cable-chip="back"]').getAttribute('aria-pressed')).toBe('true')
    expect(groups()).toEqual(['back'])
    await mode('By equipment')
    expect(groups()).toEqual(['bar'])
  })

  it('A to Z: one group per first letter, names in order', async () => {
    await open()
    await mode('A to Z')
    // Not everything under C for "Cable ...": the shared first word is skipped.
    expect(groups().length).toBeGreaterThan(10)
    expect(groups().slice(0, 3)).toEqual(['A', 'B', 'C'])
    const rows = $$('[data-cable-group="S"] .tt').map(n => n.textContent)
    expect(rows).toContain('Seated Row')
    expect(rows.some(n => /^cable\b/i.test(n))).toBe(false)
    expect([...rows].sort((a, b) => a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' }))).toEqual(rows)
  })

  it('by equipment: the small groups first, Handles last, each with its count; nothing on a rope', async () => {
    await open()
    await mode('By equipment')
    expect(groups()).toEqual(['bar', 'ankleStraps', 'strapCouplers', 'squatBelt', 'bench', 'handles'])
    expect(heads().map(h => h.replace(/ · \d+$/, ''))).toEqual(['Bar', 'Ankle straps', 'Strap couplers', 'Squat belt', 'Bench', 'Handles'])
    expect($('[data-cable-group="squatBelt"] [data-cable-ex="2950"]')).not.toBeNull()
    expect($('[data-cable-group="strapCouplers"] [data-cable-ex="2661"]')).not.toBeNull()
    for (const g of $$('[data-cable-group]')) expect(g.querySelector('h4').textContent).toBe(`${g.querySelector('h4').textContent.split(' · ')[0]} · ${g.querySelectorAll('[data-cable-ex]').length}`)
    expect(heads()[0]).toBe('Bar · 9')
    expect($('[data-cable-group="bar"]').textContent).toMatch(/sz bar/i)
    expect($('[data-cable-group="ankleStraps"]').textContent).toMatch(/kickback/i)
    expect(host.textContent).not.toMatch(/rope/i)
    expect(host.textContent).not.toMatch(/pushdown/i)
    // A pulldown only lying down, where the floor anchor works.
    expect($$('.tt').filter(n => /pulldown/i.test(n.textContent)).map(n => n.textContent)).toEqual(['Lying Lat Pulldown'])
    expect($('[data-cable-chip="all"] [data-cable-count]').textContent).toBe(String(new Set(ids()).size))
  })

  it('the search narrows every grouping, and says so when nothing matches', async () => {
    await open()
    const all = ids().length
    await type('curl')
    const curls = ids()
    expect(curls.length).toBeGreaterThan(5)
    expect(curls.length).toBeLessThan(all)
    expect($$('[data-cable-ex] .tt').every(n => /curl/i.test(n.textContent))).toBe(true)
    await mode('By equipment')
    expect(new Set(ids())).toEqual(new Set([...curls, ...ids()]))
    expect($$('[data-cable-ex] .tt').every(n => /curl/i.test(n.textContent))).toBe(true)
    await type('zzzqqq')
    expect(ids()).toHaveLength(0)
    expect(host.textContent).toContain('No exercise matches that.')
  })

  it('a tap picks the exercise and closes the picker', async () => {
    await open()
    await act(async () => $('[data-cable-ex="0868"]').click())
    expect(onPick).toHaveBeenCalledTimes(1)
    expect(onPick.mock.calls[0][0].id).toBe('0868')
    expect(useUI.getState().sheets).toHaveLength(0)
  })
})
