import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('./sound.js', () => ({ vibrate: vi.fn(), alertBuzz: vi.fn() }))
import { vibrate, alertBuzz } from './sound.js'
import { setCueBuzzer, cueVibrate, cueAlertBuzz, cueTap, cueBuzzForced } from './cue-buzz.js'

beforeEach(() => { vibrate.mockClear(); alertBuzz.mockClear() })
afterEach(() => setCueBuzzer(null))

describe('cue buzz (Settings → When the phone is on silent → Vibrate only)', () => {
  it('without it each cue buzzes as before: Vibrate decides, and a tap is nothing', () => {
    expect(cueBuzzForced()).toBe(false)
    cueVibrate(30); cueAlertBuzz([200, 100, 200]); cueTap(30)
    expect(vibrate).toHaveBeenCalledWith(30)
    expect(alertBuzz).toHaveBeenCalledWith([200, 100, 200])
    expect(vibrate).toHaveBeenCalledTimes(1)
  })
  it("with it every cue goes to the phone's buzzer, past Vibrate, once each", () => {
    const buzzer = vi.fn(() => Promise.resolve(true))
    setCueBuzzer(buzzer)
    cueVibrate(30); cueAlertBuzz([200, 100, 200]); cueTap([30, 80, 30])
    expect(buzzer.mock.calls).toEqual([[30], [[200, 100, 200]], [[30, 80, 30]]])
    expect(vibrate).not.toHaveBeenCalled()
    expect(alertBuzz).not.toHaveBeenCalled()
  })
  it('a buzzer that throws or rejects is swallowed', async () => {
    setCueBuzzer(() => { throw new Error('gone') })
    expect(() => cueTap()).not.toThrow()
    setCueBuzzer(() => Promise.reject(new Error('gone')))
    expect(() => cueVibrate(30)).not.toThrow()
    await Promise.resolve()
  })
})
