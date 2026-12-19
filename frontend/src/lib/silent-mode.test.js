import { describe, expect, it } from 'vitest'
import { SILENT_MODES, silentModeOf, setSilentMode, ringsOnSilent, effectiveSilentMode, voiceRingsOnSilent, silentWiring } from './silent-mode.ts'

describe('silentModeOf: the old switch read as a mode', () => {
  it('a profile that never chose is Stay quiet', () => {
    expect(silentModeOf({})).toBe('quiet')
    expect(silentModeOf(null)).toBe('quiet')
    expect(silentModeOf({ soundOnSilent: false })).toBe('quiet')
  })
  it('the switch on is Rest end and voice', () => {
    expect(silentModeOf({ soundOnSilent: true })).toBe('cue')
  })
  it('a stored mode wins while it agrees with the switch', () => {
    expect(silentModeOf({ soundSilentMode: 'all', soundOnSilent: true })).toBe('all')
    expect(silentModeOf({ soundSilentMode: 'buzz', soundOnSilent: false })).toBe('buzz')
    expect(silentModeOf({ soundSilentMode: 'quiet', soundOnSilent: false })).toBe('quiet')
  })
  it('a device that knows only the switch changed it later: the switch wins', () => {
    expect(silentModeOf({ soundSilentMode: 'all', soundOnSilent: false })).toBe('quiet')
    expect(silentModeOf({ soundSilentMode: 'buzz', soundOnSilent: true })).toBe('cue')
  })
  it('an unknown mode falls back to the switch', () => {
    expect(silentModeOf({ soundSilentMode: 'loud', soundOnSilent: true })).toBe('cue')
    expect(silentModeOf({ soundSilentMode: 3 })).toBe('quiet')
  })
})

describe('setSilentMode', () => {
  it('writes the mode and the old switch beside it, and reads back the same', () => {
    for (const m of SILENT_MODES) {
      const s = {}
      setSilentMode(s, m)
      expect(s).toEqual({ soundSilentMode: m, soundOnSilent: m === 'cue' || m === 'all' })
      expect(silentModeOf(s)).toBe(m)
    }
  })
  it('an unknown mode is written as Stay quiet', () => {
    const s = { soundOnSilent: true }
    setSilentMode(s, 'loud')
    expect(s).toEqual({ soundSilentMode: 'quiet', soundOnSilent: false })
  })
})

describe('what each mode does where', () => {
  it('only Rest end and voice and Every sound ring the end tone through the switch', () => {
    expect(SILENT_MODES.filter(ringsOnSilent)).toEqual(['cue', 'all'])
  })
  it('Vibrate only is Stay quiet on a phone that cannot buzz', () => {
    expect(effectiveSilentMode('buzz', { canBuzz: false })).toBe('quiet')
    expect(effectiveSilentMode('buzz', { canBuzz: true })).toBe('buzz')
  })
  it('Every sound is Rest end and voice without the native player (the web)', () => {
    expect(effectiveSilentMode('all', { nativeBeeps: false })).toBe('cue')
    expect(effectiveSilentMode('all', { nativeBeeps: true })).toBe('all')
    expect(effectiveSilentMode('quiet')).toBe('quiet')
  })
  it('the voice follows the mode while the timer sounds are on, and rings through with them off', () => {
    // Never picked: the voice still rings through, as it always did (owner 2026-12-19).
    expect(voiceRingsOnSilent({ sound: true })).toBe(true)
    expect(voiceRingsOnSilent({ sound: true, soundOnSilent: false })).toBe(true)
    // Picked Stay quiet: fully quiet.
    expect(voiceRingsOnSilent({ sound: true, soundSilentMode: 'quiet', soundOnSilent: false })).toBe(false)
    expect(voiceRingsOnSilent({ sound: true, soundSilentMode: 'buzz', soundOnSilent: false })).toBe(false)
    expect(voiceRingsOnSilent({ sound: true, soundOnSilent: true })).toBe(true)
    expect(voiceRingsOnSilent({ sound: true, soundSilentMode: 'all', soundOnSilent: true })).toBe(true)
    expect(voiceRingsOnSilent({ sound: false })).toBe(true)
    expect(voiceRingsOnSilent(null)).toBe(true)
  })
})

describe('in a sync merge', () => {
  it('the device that chose last wins both fields, even when only the mode changed', async () => {
    const { stampEdits, mergeStates } = await import('./sync-merge.js')
    const base = { _ts: 1, unit: 'kg', workouts: [], routines: [], soundSilentMode: 'cue', soundOnSilent: true }
    const choose = (prev, mode, ts, now) => { const next = { ...prev, _ts: ts }; setSilentMode(next, mode); return stampEdits(prev, next, now) }
    // the laptop went to Stay quiet first, the phone to Every sound later (only the mode changed there)
    const laptop = choose(base, 'quiet', 10, 100)
    const phone = choose(base, 'all', 20, 200)
    expect(phone.edited).toMatchObject({ soundSilentMode: 200, soundOnSilent: 200 })
    for (const m of [mergeStates(laptop, phone), mergeStates(phone, laptop)]) expect(silentModeOf(m)).toBe('all')
    // and the other way round: Vibrate only (switch unchanged from Stay quiet) after Rest end and voice
    const quiet = { ...base, soundSilentMode: 'quiet', soundOnSilent: false }
    const a = choose(quiet, 'cue', 10, 100)
    const b = choose(quiet, 'buzz', 20, 200)
    for (const m of [mergeStates(a, b), mergeStates(b, a)]) expect(silentModeOf(m)).toBe('buzz')
  })

  it('an older app that only knows the switch: its change wins as the switch says', async () => {
    const { stampEdits, mergeStates } = await import('./sync-merge.js')
    const base = { _ts: 1, unit: 'kg', workouts: [], routines: [], soundSilentMode: 'all', soundOnSilent: true }
    const newer = stampEdits(base, { ...base, _ts: 10 }, 100)
    const older = stampEdits(base, { ...base, _ts: 20, soundOnSilent: false }, 200)
    expect(silentModeOf(mergeStates(newer, older))).toBe('quiet')
  })
})

describe('silentWiring: what App.jsx switches on', () => {
  const S = (mode, over = {}) => { const s = { sound: true, ...over }; setSilentMode(s, mode); return s }
  it('the iPhone app: Every sound hands the beeps over, Vibrate only forces the cue buzz', () => {
    const app = { iosApp: true, offered: true }
    expect(silentWiring(S('quiet'), app)).toEqual({ playOnSilent: false, nativeBeeps: false, cueBuzz: false })
    expect(silentWiring(S('buzz'), app)).toEqual({ playOnSilent: false, nativeBeeps: false, cueBuzz: true })
    expect(silentWiring(S('cue'), app)).toEqual({ playOnSilent: true, nativeBeeps: false, cueBuzz: false })
    expect(silentWiring(S('all'), app)).toEqual({ playOnSilent: true, nativeBeeps: true, cueBuzz: false })
  })
  it('the timer sounds off: nothing handed over, nothing forced', () => {
    for (const m of SILENT_MODES) {
      const w = silentWiring(S(m, { sound: false }), { iosApp: true, offered: true })
      expect(w.nativeBeeps || w.cueBuzz).toBe(false)
    }
  })
  it('Safari, a PWA, the Android app: no native beeps and no forced buzz, whatever synced in', () => {
    for (const m of SILENT_MODES) {
      for (const where of [{ iosApp: false, offered: true }, { iosApp: false, offered: false }]) {
        const w = silentWiring(S(m), where)
        expect(w.nativeBeeps || w.cueBuzz).toBe(false)
      }
    }
    expect(silentWiring(S('buzz'), { iosApp: true, offered: false }).cueBuzz).toBe(false)
    expect(silentWiring(S('all'), { iosApp: false, offered: true }).playOnSilent).toBe(true)
  })
})
