// @vitest-environment happy-dom
// MJH Training: "Your cues" in the exercise sheet (the Vitruvian trainer's Up next card shows
// them, lib/up-next-cues.ts). Kept when the sheet is saved untouched, cleaned when typed, gone when
// cleared; the slot's Vitruvian settings survive an edit here too.
import React, { act } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createRoot } from 'react-dom/client'
import { EXDB } from './lib/exercises.js'
import { useStore } from './store/useStore.js'
import { useUI } from './store/useUI.js'
import { exConfigSheet } from './sheets.jsx'

const ex = EXDB.find(e => e.id === '0009')
const roots = []
function render(sheet) {
  const host = document.createElement('div')
  document.body.appendChild(host)
  const root = createRoot(host)
  roots.push(root)
  act(() => root.render(sheet.render(() => useUI.getState().closeSheet(sheet.id))))
  return { host, root }
}
const button = (host, label) => [...host.querySelectorAll('button')].find(b => b.textContent.trim() === label)
const vit = { v: 1, mode: 'tut', kgPerCable: 10, reps: 8 }
const slot = { sets: 3, reps: 8, weight: 40, mode: 'reps', ownCues: ['Elbows pinned', 'Squeeze at the top'], vitruvian: vit }
const type = (el, text) => act(() => {
  Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(el, text)
  el.dispatchEvent(new Event('input', { bubbles: true }))
})
function open(cfg, opts = {}) {
  const onSave = vi.fn()
  exConfigSheet(ex, cfg, onSave, null, null, null, null, undefined, opts)
  const sheet = useUI.getState().sheets.at(-1)
  return { onSave, sheet, view: render(sheet) }
}

describe('Your cues', () => {
  beforeEach(() => {
    globalThis.IS_REACT_ACT_ENVIRONMENT = true
    useUI.setState({ sheets: [] })
    useStore.setState(s => ({ S: { ...s.S, unit: 'kg', restSec: 120 } }))
    document.body.innerHTML = ''
  })
  afterEach(() => { act(() => { roots.splice(0).forEach(r => { try { r.unmount() } catch (e) { /* gone */ } }) }) })

  it('opens with the slot\'s cues; saved untouched, they and the Vitruvian settings stay', () => {
    const { onSave, view } = open(slot)
    expect(view.host.querySelector('[data-own-cues]').value).toBe('Elbows pinned\nSqueeze at the top')
    act(() => button(view.host, 'Save').click())
    expect(onSave.mock.calls[0][0]).toMatchObject({ ownCues: ['Elbows pinned', 'Squeeze at the top'], vitruvian: vit })
  })

  it('typed: one a line, trimmed, at most four', () => {
    const { onSave, view } = open({ sets: 3, reps: 8, weight: 40, mode: 'reps' })
    type(view.host.querySelector('[data-own-cues]'), '  Back foot on the bench \n\nDrop straight down\na\nb\nc')
    act(() => button(view.host, 'Save').click())
    expect(onSave.mock.calls[0][0].ownCues).toEqual(['Back foot on the bench', 'Drop straight down', 'a', 'b'])
  })

  it('cleared: the field goes, the slot keeps its shape', () => {
    const { onSave, view } = open(slot)
    type(view.host.querySelector('[data-own-cues]'), '')
    act(() => button(view.host, 'Save').click())
    expect(onSave.mock.calls[0][0]).not.toHaveProperty('ownCues')
    expect(onSave.mock.calls[0][0]).not.toHaveProperty('ownCuesText')
  })

  it('a live workout\'s sheet saves the typed cues however it closes', () => {
    const { onSave, sheet, view } = open({ sets: 3, reps: 8, weight: 40, mode: 'reps' }, { keepOnClose: true })
    type(view.host.querySelector('[data-own-cues]'), 'Slow down')
    act(() => { useUI.getState().closeSheet(sheet.id); view.root.unmount() })
    expect(onSave).toHaveBeenCalledTimes(1)
    expect(onSave.mock.calls[0][0].ownCues).toEqual(['Slow down'])
  })
})
