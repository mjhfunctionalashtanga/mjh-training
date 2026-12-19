// @vitest-environment happy-dom
// The Up next card's rest box (owner 2026-12-18): beside the big time only who and the stage, never
// the time again; "· ready" once their rest is over.
import { act } from 'react'
import { afterEach, describe, expect, it } from 'vitest'
import { createRoot } from 'react-dom/client'
import { UpNextCard } from './UpNextCard.jsx'

globalThis.IS_REACT_ACT_ENVIRONMENT = true
let host, root
const draw = async v => {
  host = document.createElement('div'); document.body.appendChild(host)
  root = createRoot(host)
  await act(async () => { root.render(<UpNextCard v={{ exId: '', name: 'Row', cues: [], stations: [], ...v }} />) })
}
afterEach(async () => { await act(async () => root.unmount()); document.body.innerHTML = '' })
const $ = s => host.querySelector(s)

describe('Up next: the rest box', () => {
  it('resting: who, and the stage; the time only in the big clock', async () => {
    await draw({ who: 'Sam · Left', restWho: 'Sam · Left', ready: 'Sam · Left · ready in 0:42', rest: { stage: 'rest', text: '0:42', label: 'Rest', color: '#30d158' } })
    expect($('[data-upnext-rest-who]').textContent).toBe('Sam · Left')
    expect($('[data-upnext-rest-stage]').textContent).toBe('Rest')
    expect($('[data-upnext-rest-time]').textContent).toBe('0:42')
    expect($('.un-rest-label').textContent).not.toContain('0:42')
    // The who pill is not repeated above.
    expect($('[data-upnext-who]')).toBeNull()
  })
  it('over: "· ready", beside Rest’s up', async () => {
    await draw({ who: 'Sam · Left', restWho: 'Sam · Left', rest: { stage: 'up', text: '0:00', label: 'Rest’s up', color: '#ff9f0a' } })
    expect($('[data-upnext-rest-who]').textContent).toBe('Sam · Left · ready')
    expect($('[data-upnext-rest-stage]').textContent).toBe('Rest’s up')
  })
  it('on your own: the stage only', async () => {
    await draw({ who: '', restWho: '', rest: { stage: 'over', text: '+0:31', label: 'Too long', color: '#ff453a' } })
    expect($('[data-upnext-rest-who]')).toBeNull()
    expect($('[data-upnext-rest-stage]').textContent).toBe('Too long')
  })
})
