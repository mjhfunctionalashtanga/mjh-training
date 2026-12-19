// Settings → Timer alerts → "When the phone is on silent" (iPhone; MJH Training fork, owner
// 2026-12-19). One choice of four, stored as S.soundSilentMode:
//   'quiet'  Stay quiet: every sound and the voice keep to the ring/silent switch.
//   'buzz'   Vibrate only: sounds keep to the switch, and every timer cue vibrates (the end of a
//            rest or a hold, the 3-2-1, a set tick, the 10-seconds-left line), even with
//            Settings → Vibrate off. The app cannot tell whether the switch is on, so it buzzes
//            for the cues all the time while this is picked.
//   'cue'    Rest end and voice: the end tone and the spoken cues ring through the switch
//            (the old "Play even on silent" switch on).
//   'all'    Every sound: those, and the page's small beeps too (3-2-1, set ticks, the circuit's
//            and the fanfare's), played by the native side in the iPhone app (lib/sound.js
//            setNativeBeeper). On the web the 'playback' session rings everything already, so
//            there it is the same as 'cue'.
// It replaces the boolean S.soundOnSilent, which is still written beside it (true for 'cue' and
// 'all') for app versions and devices that only read that. Pure.

export type SilentMode = 'quiet' | 'buzz' | 'cue' | 'all'
export const SILENT_MODES: readonly SilentMode[] = ['quiet', 'buzz', 'cue', 'all']

type Prefs = { soundSilentMode?: unknown; soundOnSilent?: unknown; sound?: unknown; [key: string]: unknown }

const isMode = (v: unknown): v is SilentMode => typeof v === 'string' && (SILENT_MODES as readonly string[]).includes(v)

/** Whether the end tone and the voice ring through the switch in this mode. */
export const ringsOnSilent = (mode: SilentMode): boolean => mode === 'cue' || mode === 'all'

/**
 * The mode a profile is in. Missing: from the old switch (on is 'cue', off 'quiet'). A mode that
 * disagrees with the switch means a device that knows only the switch changed it later, so the
 * switch wins.
 */
export function silentModeOf(S: Prefs | null | undefined): SilentMode {
  const on = S?.soundOnSilent === true
  const mode = S?.soundSilentMode
  if (isMode(mode) && ringsOnSilent(mode) === on) return mode
  return on ? 'cue' : 'quiet'
}

/** Picks a mode: both keys, so an older device reads the nearest it knows. */
export function setSilentMode(s: Prefs, mode: SilentMode): void {
  const m = isMode(mode) ? mode : 'quiet'
  s.soundSilentMode = m
  s.soundOnSilent = ringsOnSilent(m)
}

/**
 * The mode as this device can act on it: 'buzz' needs a phone that can vibrate (the iPhone app,
 * not iPhone Safari) and is 'quiet' elsewhere; 'all' needs the native player for the small beeps
 * and is 'cue' without it (the web, where 'playback' rings everything anyway).
 */
export function effectiveSilentMode(mode: SilentMode, { canBuzz = false, nativeBeeps = false }: { canBuzz?: boolean; nativeBeeps?: boolean } = {}): SilentMode {
  if (mode === 'buzz' && !canBuzz) return 'quiet'
  if (mode === 'all' && !nativeBeeps) return 'cue'
  return mode
}

/**
 * Whether a spoken cue (or a voice clip) rings through the switch. With the timer sounds off the
 * choice is not offered, and the voice, its own opt-in, is heard on silent as before (TestFlight
 * 11-08: "the voice was only heard with the end-of-rest sound on"). Nor does a profile that has never
 * picked a mode lose it: only a choice made in the row quiets the voice.
 */
export function voiceRingsOnSilent(S: Prefs | null | undefined): boolean {
  if (!S || S.sound === false || !S.sound) return true
  // Owner 2026-12-19: a profile that never picked a mode keeps the voice it always had on silent;
  // once someone picks one (Stay quiet included), the voice follows it.
  if (!isMode(S.soundSilentMode)) return true
  return ringsOnSilent(silentModeOf(S))
}

/**
 * What App.jsx switches on for a profile on this device: the page's audio session through the
 * switch (`playOnSilent`, which only Safari and PWAs act on), the page's beeps handed to the
 * native side (`nativeBeeps`, Every sound in the iPhone app) and the cue buzz past Vibrate
 * (`cueBuzz`, Vibrate only in the iPhone app). `offered`: the row is shown here (an iPhone or iPad
 * with WebKit's audio-session API, lib/sound.js playOnSilentSupported).
 */
export function silentWiring(S: Prefs | null | undefined, { iosApp = false, offered = false }: { iosApp?: boolean; offered?: boolean } = {}) {
  const mode = silentModeOf(S)
  const on = !!S?.sound
  return {
    playOnSilent: ringsOnSilent(mode),
    nativeBeeps: iosApp && on && mode === 'all',
    cueBuzz: iosApp && on && offered && mode === 'buzz',
  }
}
