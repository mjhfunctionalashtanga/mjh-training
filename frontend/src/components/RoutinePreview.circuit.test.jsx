// @vitest-environment happy-dom
// A coach's circuits in the routine preview (owner, 2026-12-19: "the circuits got weird"): each
// block says its name once, how it runs once, and the rest the workout really takes.
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, describe, expect, it } from 'vitest'
import { DEF, useStore } from '../store/useStore.js'
import { RoutinePreview } from './RoutinePreview.jsx'

globalThis.IS_REACT_ACT_ENVIRONMENT = true
let root, host

afterEach(() => { if (root) act(() => root.unmount()); host?.remove(); root = host = null })

const slot = (id, sg, sgName, rounds) => ({ id, sets: rounds, reps: 8, sg, sgName, sgCircuit: { mode: 'circuit', rounds, gap: 0 } })
const rt = { id: 'rt-plan', name: 'Alex · Day 1', ex: [
  slot('0043', 'g1', '1 · Warm Up/Movement Prep · 3 rounds', 3), slot('0027', 'g1', '1 · Warm Up/Movement Prep · 3 rounds', 3),
  slot('0025', 'g2', '2 · Strength/Output · every 2 min × 6', 6), slot('0652', 'g2', '2 · Strength/Output · every 2 min × 6', 6),
] }

describe('the routine preview of a coach’s circuits', () => {
  it('one name, one meta, and the real timing per block', () => {
    useStore.setState({ S: { ...structuredClone(DEF), restSec: 90, routines: [rt] }, user: null })
    host = document.createElement('div'); document.body.appendChild(host)
    root = createRoot(host)
    act(() => root.render(<RoutinePreview rt={rt} canTag={false} />))
    const blocks = [...host.querySelectorAll('[data-preview-block]')]
    const read = b => ({ name: b.querySelector('.rp-bhead b')?.textContent, how: b.querySelector('[data-block-how]')?.textContent, timing: b.querySelector('[data-block-timing]')?.textContent })
    expect(read(blocks[0])).toEqual({ name: '1 · Warm Up/Movement Prep', how: 'Circuit · 3 rounds', timing: 'Go straight to the next exercise · no rest between rounds' })
    expect(read(blocks[1])).toEqual({ name: '2 · Strength/Output', how: 'Every 2:00 · 6 rounds', timing: 'A round every 2:00 · rest for what’s left' })
  })
})
