// The one line voice start and stop shows (voice-status.ts): never "listening" when it is not, and
// never silent about why not.
import { describe, expect, it } from 'vitest'
import { voiceCommandStatus, VOICE_TEXT } from './voice-status.ts'

const base = { phase: 'listening', connected: true, kind: 'native', onDevice: true, code: '' }
const st = o => voiceCommandStatus({ ...base, ...o })

describe('voice start and stop: the status line', () => {
  it('listening and connected: the commands, the dot on, nothing about where the audio goes on the phone', () => {
    expect(st({})).toEqual({ text: VOICE_TEXT.listening, on: true, settings: false, away: null, code: null })
  })
  it('listening, not connected: still listening, and says to connect the machine', () => {
    expect(st({ connected: false })).toMatchObject({ text: VOICE_TEXT.listeningConnect, on: true })
  })
  it('off the phone: says Apple hears it, for as long as it listens; a browser says its service', () => {
    expect(st({ onDevice: false }).away).toBe(VOICE_TEXT.awayApple)
    expect(st({ onDevice: null }).away).toBeNull()
    expect(st({ kind: 'web', onDevice: null }).away).toBe(VOICE_TEXT.awayBrowser)
  })
  it('starting: its own line, no code', () => {
    expect(st({ phase: 'starting', code: 'no-input' })).toMatchObject({ text: VOICE_TEXT.starting, on: false, code: null })
  })
  it('a refused permission: says so, Open Settings on the iPhone only, with the code', () => {
    expect(st({ phase: 'blocked', code: 'mic-denied' })).toEqual({ text: VOICE_TEXT.blocked, on: false, settings: true, away: null, code: 'mic-denied' })
    expect(st({ phase: 'blocked', kind: 'web', code: 'not-allowed' }).settings).toBe(false)
  })
  it('not available: says so with the reason code', () => {
    expect(st({ phase: 'unavailable', code: 'no-on-device' })).toMatchObject({ text: VOICE_TEXT.unavailable, code: 'no-on-device', on: false })
  })
  it('between tries: "Not listening right now" with the last code', () => {
    expect(st({ phase: 'retrying', code: 'session' })).toMatchObject({ text: VOICE_TEXT.retrying, code: 'session', on: false })
    expect(st({ phase: 'retrying' }).code).toBeNull()
  })
})
