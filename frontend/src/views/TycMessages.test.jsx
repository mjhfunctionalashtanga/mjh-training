// @vitest-environment happy-dom
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

globalThis.IS_REACT_ACT_ENVIRONMENT = true

/* Messages: the member's thread with the studio, their own on the right, the studio's replies on
   the left, a composer that counts to 2000 and will not send past it. */
const mocks = vi.hoisted(() => ({ thread: [], toasts: [] }))
vi.mock('../store/useUI.js', () => {
  const snap = () => ({ toast: m => mocks.toasts.push(m) })
  const useUI = selector => selector ? selector(snap()) : snap()
  useUI.getState = snap
  return { useUI }
})
vi.mock('../lib/api.js', () => ({ api: vi.fn() }))
vi.mock('../lib/tyc.ts', async orig => ({
  ...(await orig()),
  tycThread: vi.fn(async () => ({ messages: mocks.thread, max: 2000 })),
  tycSend: vi.fn(async m => ({ ok: true, messages: [...mocks.thread, { id: 'n', direction: 'in', body: m, at: 2 }] })),
}))

import TycMessages from './TycMessages.jsx'
import { tycSend } from '../lib/tyc.ts'

const mounted = []
async function mount(el) {
  const host = document.createElement('div')
  document.body.appendChild(host)
  const root = createRoot(host)
  mounted.push({ root, host })
  await act(async () => { root.render(el) })
  await act(async () => {})
  return host
}
const type = (el, value) => {
  const set = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set
  set.call(el, value)
  el.dispatchEvent(new Event('input', { bubbles: true }))
}
const sendButton = host => [...host.querySelectorAll('button')].find(b => b.textContent === 'Send')

beforeEach(() => { mocks.thread = []; mocks.toasts.length = 0; vi.clearAllMocks() })
afterEach(() => { act(() => { mounted.splice(0).forEach(({ root, host }) => { root.unmount(); host.remove() }) }) })

describe('TycMessages', () => {
  it('empty: says hello', async () => {
    const page = await mount(<TycMessages poll={0} />)
    expect(page.textContent).toContain('No messages yet. Say hello.')
  })

  it('shows the thread as bubbles, and sends a message', async () => {
    mocks.thread = [
      { id: '1', direction: 'out', body: 'Welcome, Ana', at: 1765184400000 },
      { id: '2', direction: 'in', body: 'Thank you!', at: 1765184500000 },
    ]
    const page = await mount(<TycMessages poll={0} />)
    const bubbles = [...page.querySelectorAll('.msg')]
    expect(bubbles.map(b => [b.className, b.querySelector('.bub').textContent])).toEqual([['msg coach', 'Welcome, Ana'], ['msg user', 'Thank you!']])
    expect(sendButton(page).disabled).toBe(true)
    const box = page.querySelector('textarea')
    await act(async () => { type(box, '  See you Thursday ') })
    expect(page.textContent).toContain('16 / 2000')
    await act(async () => { sendButton(page).click() })
    expect(tycSend).toHaveBeenCalledWith('See you Thursday')
    expect([...page.querySelectorAll('.msg .bub')].map(b => b.textContent)).toContain('See you Thursday')
    expect(page.querySelector('textarea').value).toBe('')
  })

  it('will not send past 2000 characters', async () => {
    const page = await mount(<TycMessages poll={0} />)
    await act(async () => { type(page.querySelector('textarea'), 'x'.repeat(2001)) })
    expect(sendButton(page).disabled).toBe(true)
    expect(page.textContent).toContain('2001 / 2000')
  })
})
