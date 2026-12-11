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
  it('opens by target area: the areas head to toe, the current exercise ticked', async () => {
    await open()
    expect($$('[data-cable-mode] button').map(b => b.textContent)).toEqual(['By target area', 'A to Z', 'By equipment'])
    expect(groups()).toEqual(['chest', 'back', 'shoulders', 'arms', 'core', 'legs', 'glutes'])
    expect(heads()).toEqual(['Chest', 'Back muscles', 'Shoulders', 'Arms', 'Core', 'Legs', 'Glutes'])
    expect($('[data-cable-ex="0861"]').getAttribute('aria-pressed')).toBe('true')
    expect($('[data-cable-group="back"] [data-cable-ex="0861"]')).not.toBeNull()
  })

  it('A to Z: one group per first letter, names in order', async () => {
    await open()
    await mode('A to Z')
    // Not everything under C for "Cable ...": the shared first word is skipped.
    expect(groups().length).toBeGreaterThan(10)
    expect(groups().slice(0, 3)).toEqual(['A', 'B', 'C'])
    const rows = $$('[data-cable-group="S"] .tt').map(n => n.textContent)
    expect(rows).toContain('Cable Seated Row')
    const keys = rows.map(n => n.replace(/^Cable\s+/i, ''))
    expect([...keys].sort((a, b) => a.localeCompare(b))).toEqual(keys)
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
