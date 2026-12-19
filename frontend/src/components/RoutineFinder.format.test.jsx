// @vitest-environment happy-dom
// The shared routine picker (Choose a workout, Find a routine) gets the Format chips, and each row
// says how the routine runs (owner 2026-12-19).
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { RoutineFinder, tagLine, formatLine } from './RoutineFinder.jsx'
import { catalogue } from '../lib/routine-finder.js'

globalThis.IS_REACT_ACT_ENVIRONMENT = true

const s = (id, more = {}) => ({ id: String(id), sets: 3, reps: 10, ...more })
const circ = { mode: 'circuit', rounds: 3 }
const amrap = { mode: 'amrap', cap: 600 }
const items = catalogue([
  { id: 'a', name: 'Robin heavy', ex: [s(1), s(2)] },
  { id: 'b', name: 'Robin pairs', ex: [s(3, { sg: 'x' }), s(4, { sg: 'x' })] },
  { id: 'c', name: 'Robin rounds', ex: [s(5, { sg: 'y', sgCircuit: circ }), s(6, { sg: 'y', sgCircuit: circ })] },
  { id: 'd', name: 'Robin burner', ex: [s(7, { sg: 'z', sgCircuit: amrap }), s(8, { sg: 'z', sgCircuit: amrap })] },
], () => null)

let host, root
beforeEach(() => { host = document.createElement('div'); document.body.appendChild(host); root = createRoot(host) })
afterEach(() => { act(() => root.unmount()); host.remove() })

const shown = () => [...host.querySelectorAll('[data-finder-routine]')].map(b => b.getAttribute('data-finder-routine'))

describe('RoutineFinder: Format', () => {
  it('has a Format row and narrows by it', () => {
    act(() => root.render(<RoutineFinder items={items} barFrom={1} />))
    const chips = [...host.querySelectorAll('[data-finder-format-chip]')]
    expect(chips.map(c => c.firstChild.textContent.trim())).toEqual(['All', 'Straight sets', 'Supersets', 'Circuit', 'Intervals'])
    act(() => host.querySelector('[data-finder-format-chip="intervals"]').click())
    expect(shown()).toEqual(['d'])
    act(() => host.querySelector('[data-finder-format-chip="superset"]').click())
    expect(shown()).toEqual(['b'])
  })

  it('each row starts with its format', () => {
    act(() => root.render(<RoutineFinder items={items} barFrom={1} />))
    act(() => host.querySelector('[data-finder-format-chip="circuit"]').click())
    expect(host.querySelector('[data-finder-routine="c"] .ss').textContent).toMatch(/^Circuit · \d+ min/)
  })
})

describe('the subtitle line', () => {
  const tags = { minutes: 45, focus: ['upper'], where: [] }
  it('the format first, then minutes and focus', () => {
    expect(tagLine(tags, ['superset'])).toBe('Supersets · 45 min · Upper body')
    expect(tagLine(tags, ['straight', 'circuit'])).toBe('Straight sets + Circuit · 45 min · Upper body')
  })
  it('three or more formats say Mixed formats; none says nothing', () => {
    expect(formatLine(['straight', 'superset', 'circuit'])).toBe('Mixed formats')
    expect(tagLine(tags)).toBe('45 min · Upper body')
    expect(tagLine(tags, [])).toBe('45 min · Upper body')
  })
})
