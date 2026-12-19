// The buzz of a timer cue, with Settings → "When the phone is on silent" → Vibrate only
// (lib/silent-mode.ts). The app cannot tell whether the phone is on silent, so while that is
// picked every timer cue buzzes, Settings → Vibrate on or off: the end of a rest or a hold, a set
// tick, each number of a count-in or a rest's 3-2-1, and the spoken "10 seconds left" moment.
// Only the cues: a swipe's or a reorder's haptic still follows Vibrate (lib/sound.js vibrate).
// App.jsx hands in the phone's buzzer (the iPhone app's RestAlert.buzz) while that mode is on and
// null otherwise; without one each call here is what it was before.
import { vibrate, alertBuzz } from './sound.js'

let forced = null
export function setCueBuzzer(fn) { forced = typeof fn === 'function' ? fn : null }
export const cueBuzzForced = () => !!forced

const buzzNow = p => {
  try { Promise.resolve(forced(p)).catch(() => {}) } catch (e) { /* nothing to buzz with */ }
}

/** A cue that buzzes anyway with Vibrate on (a set tick, a count-in number, a circuit step). */
export function cueVibrate(p) {
  if (forced) buzzNow(p); else vibrate(p)
}

/** The end of a rest or a hold (lib/sound.js alertBuzz, the alarm buzz on Android). */
export function cueAlertBuzz(p) {
  if (forced) buzzNow(p); else alertBuzz(p)
}

/** A cue that only beeps or speaks otherwise (a rest's 3-2-1, "10 seconds left"): a tap with Vibrate only. */
export function cueTap(p = 30) {
  if (forced) buzzNow(p)
}
