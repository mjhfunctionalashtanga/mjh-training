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
  it('between tries: a line per reason, with the code, else the reason, beside it', () => {
    expect(st({ phase: 'retrying', code: 'session', reason: 'failed' })).toMatchObject({ text: VOICE_TEXT.failed, code: 'session', on: false })
    expect(st({ phase: 'retrying', code: 'session' })).toMatchObject({ text: VOICE_TEXT.failed, code: 'session' })
    expect(st({ phase: 'retrying', reason: 'interrupted' })).toMatchObject({ text: VOICE_TEXT.interrupted, code: 'interrupted' })
    expect(st({ phase: 'retrying', reason: 'backgrounded' })).toMatchObject({ text: VOICE_TEXT.background, code: 'backgrounded' })
    expect(st({ phase: 'retrying', reason: 'hidden' })).toMatchObject({ text: VOICE_TEXT.background, code: 'hidden' })
    expect(st({ phase: 'retrying', reason: 'stopped' })).toMatchObject({ text: VOICE_TEXT.ended, code: 'stopped' })
    expect(st({ phase: 'retrying', reason: 'done' })).toMatchObject({ text: VOICE_TEXT.ended, code: 'done' })
    expect(st({ phase: 'retrying' })).toMatchObject({ text: VOICE_TEXT.ended, code: 'ended' })
  })
  it('the mic button has the recogniser: its own line', () => {
    expect(st({ phase: 'mic' })).toMatchObject({ text: VOICE_TEXT.mic, on: false, code: null })
  })
  // Build 15 (owner, 2026-12-12): "Not listening right now" with nothing beside it, connected. Every
  // phase, reason and code: never that bare line, and never without a code while it is not listening.
  it('never the bare "Not listening right now", and never silent about why', () => {
    expect(Object.values(VOICE_TEXT)).not.toContain('Not listening right now')
    for (const phase of ['starting', 'listening', 'retrying', 'mic', 'blocked', 'unavailable']) {
      for (const reason of ['', 'interrupted', 'backgrounded', 'hidden', 'stopped', 'done', 'failed', 'ended', 'off', 'something new']) {
        for (const code of ['', 'session', 'task 300']) {
          for (const connected of [true, false]) {
            const r = st({ phase, reason, code, connected })
            expect(r.text).toBeTruthy()
            expect(r.text).not.toBe('Not listening right now')
            if (phase === 'retrying') expect(r.code).toBeTruthy()
          }
        }
      }
    }
  })
})
