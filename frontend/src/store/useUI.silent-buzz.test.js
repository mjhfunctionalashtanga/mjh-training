// @vitest-environment happy-dom
// #375: on silent, the end of a rest buzzed nowhere — the page's buzz and the notification
// channel's are both muted. With "Vibrate when the phone is on silent" on, the native alarm is
// told to buzz as an alarm, and the page's own end-of-rest buzz goes through alertBuzz (which
// App.jsx points at the native alarm buzz). A set tick stays an ordinary buzz.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('../lib/mobile.js', async importOriginal => ({ ...(await importOriginal()), MOBILE: true }))
vi.mock('../lib/rest-alert.js', () => ({
  armRestAlert: vi.fn(() => Promise.resolve(true)),
  holdRestAlert: vi.fn(),
  disarmRestAlert: vi.fn(),
  bindNativeRest: vi.fn(),
  toneNative: vi.fn(() => Promise.resolve(true)),
}))
vi.mock('../lib/sound.js', () => ({ prepareAudio: vi.fn(), beep: vi.fn(), chime: vi.fn(), vibrate: vi.fn(), alertBuzz: vi.fn() }))
vi.mock('../lib/api.js', () => ({ api: vi.fn(() => Promise.resolve({ ok: true })) }))

import { useUI } from './useUI.js'
import { useStore } from './useStore.js'
import { armRestAlert } from '../lib/rest-alert.js'
import { alertBuzz, chime, vibrate } from '../lib/sound.js'
import { toneNative } from '../lib/rest-alert.js'

let original
beforeEach(() => {
  vi.useFakeTimers()
  original = useStore.getState().S
  useUI.setState({ timer: null, timerFlashId: 0 })
  for (const f of [armRestAlert, alertBuzz, chime, vibrate]) f.mockClear()
  Object.defineProperty(document, 'hidden', { configurable: true, get: () => false })
})
afterEach(() => {
  useUI.getState().stopRest()
  useStore.setState({ S: original })
  vi.useRealTimers()
})

const withSettings = over => useStore.setState({ S: { ...original, sound: false, ...over }, user: null })

describe('vibrate on silent', () => {
  it('asks the native alarm for an alarm buzz only with the setting and Vibrate both on', () => {
    withSettings({ vibrate: true, vibrateOnSilent: true })
    useUI.getState().startRest(60)
    expect(armRestAlert).toHaveBeenLastCalledWith(expect.any(Number), expect.objectContaining({ vibrate: true, alarmBuzz: true }))

    withSettings({ vibrate: false, vibrateOnSilent: true })
    useUI.getState().startRest(60)
    expect(armRestAlert).toHaveBeenLastCalledWith(expect.any(Number), expect.objectContaining({ vibrate: false, alarmBuzz: false }))

    withSettings({ vibrate: true })
    useUI.getState().startRest(60)
    expect(armRestAlert).toHaveBeenLastCalledWith(expect.any(Number), expect.objectContaining({ alarmBuzz: false }))
  })

  it('passes Light up the screen at rest end, on unless switched off (#1475)', () => {
    withSettings({})
    useUI.getState().startRest(60)
    expect(armRestAlert).toHaveBeenLastCalledWith(expect.any(Number), expect.objectContaining({ lightScreen: true }))
    withSettings({ restLightScreen: false })
    useUI.getState().startRest(60)
    expect(armRestAlert).toHaveBeenLastCalledWith(expect.any(Number), expect.objectContaining({ lightScreen: false }))
  })

  // Discord "Rest Timer Sound Notification too Quiet": the locked phone's tone follows Settings → Sound.
  it('tells the native alarm which end tone to play', () => {
    withSettings({ sound: true })
    useUI.getState().startRest(60)
    expect(armRestAlert).toHaveBeenLastCalledWith(expect.any(Number), expect.objectContaining({ sound: true, classic: false }))
    withSettings({ sound: true, classicChime: true })
    useUI.getState().startRest(60)
    expect(armRestAlert).toHaveBeenLastCalledWith(expect.any(Number), expect.objectContaining({ sound: true, classic: true, tone: 'classic' }))
    withSettings({ sound: true, restSound: 'bell' })
    useUI.getState().startRest(60)
    expect(armRestAlert).toHaveBeenLastCalledWith(expect.any(Number), expect.objectContaining({ sound: true, classic: false, tone: 'bell' }))
  })

  // #306: the page plays the picked sound too, on screen, at the end of a rest.
  it('chimes the sound Settings → Sound picked', async () => {
    withSettings({ sound: true, restSound: 'soft' })
    useUI.getState().startRest(2)
    await vi.advanceTimersByTimeAsync(3000)
    expect(toneNative).toHaveBeenCalledWith('soft', expect.objectContaining({ onSilent: false, at: expect.any(Number) }))
  })

  // Discord (baodor): "Play even on silent" goes to the native tone, which rings through the
  // switch and only turns the music down, instead of the page's exclusive 'playback' session.
  it('tells the native tone when it should ring through silent', async () => {
    withSettings({ sound: true, restSound: 'bell', soundOnSilent: true })
    useUI.getState().startRest(2)
    await vi.advanceTimersByTimeAsync(3000)
    expect(toneNative).toHaveBeenCalledWith('bell', expect.objectContaining({ onSilent: true, at: expect.any(Number) }))
  })

  it('the end of a rest seen on screen buzzes through alertBuzz', async () => {
    withSettings({ vibrate: true, vibrateOnSilent: true })
    useUI.getState().startRest(2)
    await vi.advanceTimersByTimeAsync(3000)
    expect(alertBuzz).toHaveBeenCalledWith([200, 100, 200])
    expect(vibrate).not.toHaveBeenCalledWith([200, 100, 200])
  })

  it('a hold that ends early only ticks, the ordinary way', () => {
    withSettings({ vibrate: true, vibrateOnSilent: true })
    useUI.getState().startWork(30, 'Plank', () => {})
    useUI.getState().finishWorkEarly()
    expect(vibrate).toHaveBeenCalledWith(30)
    expect(alertBuzz).not.toHaveBeenCalled()
  })

  it('is off for a profile that never chose', async () => {
    const { DEF } = await import('./useStore.js')
    expect(DEF.vibrateOnSilent).toBe(false)
  })
})

// Owner 2026-12-19: Settings → When the phone is on silent (lib/silent-mode.ts).
describe('when the phone is on silent', () => {
  const endWith = async over => {
    toneNative.mockClear()
    withSettings({ sound: true, restSound: 'bell', ...over })
    useUI.getState().startRest(2)
    await vi.advanceTimersByTimeAsync(3000)
    return toneNative.mock.calls.at(-1)?.[1]?.onSilent
  }
  it('the end tone rings through for Rest end and voice and Every sound only', async () => {
    expect(await endWith({ soundSilentMode: 'quiet', soundOnSilent: false })).toBe(false)
    expect(await endWith({ soundSilentMode: 'buzz', soundOnSilent: false })).toBe(false)
    expect(await endWith({ soundSilentMode: 'cue', soundOnSilent: true })).toBe(true)
    expect(await endWith({ soundSilentMode: 'all', soundOnSilent: true })).toBe(true)
  })

  it('a native end tone that failed plays the page chime, never the native side again', async () => {
    toneNative.mockImplementationOnce(() => Promise.resolve(false))
    await endWith({ soundSilentMode: 'all', soundOnSilent: true })
    expect(chime).toHaveBeenCalledWith(true, 'bell', { page: true })
  })

  it('Vibrate only: the 3-2-1 taps and the end buzzes through the cue buzzer, Vibrate off or on', async () => {
    const { setCueBuzzer } = await import('../lib/cue-buzz.js')
    const buzzer = vi.fn(() => Promise.resolve(true))
    setCueBuzzer(buzzer)
    try {
      withSettings({ sound: true, vibrate: false, soundSilentMode: 'buzz' })
      useUI.getState().startRest(5)
      await vi.advanceTimersByTimeAsync(6000)
      expect(buzzer.mock.calls).toEqual([[30], [30], [30], [[200, 100, 200]]])
      expect(alertBuzz).not.toHaveBeenCalled()
    } finally { setCueBuzzer(null) }
  })

  it('without it the 3-2-1 does not buzz and the end goes through alertBuzz as before', async () => {
    withSettings({ sound: true, vibrate: true })
    useUI.getState().startRest(5)
    await vi.advanceTimersByTimeAsync(6000)
    expect(vibrate).not.toHaveBeenCalled()
    expect(alertBuzz).toHaveBeenCalledWith([200, 100, 200])
  })
})
