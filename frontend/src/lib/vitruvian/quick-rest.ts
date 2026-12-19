// The rest timer between Quick sets (MJH Training fork, owner 2026-12-17: "In Quick, it would be
// great if a timer ran between rest. User can pick the rest, it goes from green (rest) to red (too
// long!)."; docs/dev/vitruvian.md "Quick's rest timer"). Pure: what the timer shows at a moment, the
// lengths to pick from, and where the pick is kept. It only shows and sounds: it never starts a set,
// never changes the load and never sends anything (Auto's "Lift to start" starts the next set, if on).
//
//   rest  counting down to 0:00, GREEN, "Rest"
//   up    0:00 to +0:14 over, AMBER, "Rest’s up" (the tone, or the words with Voice, at 0:00)
//   over  +0:15 and on, RED, "Too long"
//
// The colour is never the only sign: the word changes too, and the time past the rest has a "+".

export type RestStage = 'rest' | 'up' | 'over'

/** The lengths to pick (seconds): 60 · 90 · 2:00 · 3:00. */
export const QUICK_REST_CHOICES: readonly number[] = Object.freeze([60, 90, 120, 180])
export const QUICK_REST_DEFAULT = 90
/** How long past the rest it stays amber ("Rest’s up") before it turns red ("Too long"). */
export const QUICK_REST_UP_SEC = 15
/** Discrete colours (the TV reads hex): Apple's system green, orange and red, as the phase colours. */
export const QUICK_REST_COLORS: Readonly<Record<RestStage, string>> = Object.freeze({
  rest: '#30d158',
  up: '#ff9f0a',
  over: '#ff453a',
})
/** The words, untranslated (t() at the screen). */
export const QUICK_REST_LABELS: Readonly<Record<RestStage, string>> = Object.freeze({
  rest: 'Rest',
  up: 'Rest’s up',
  over: 'Too long',
})

export interface RestView {
  stage: RestStage
  /** "1:23" counting down, "0:00" at the end, "+0:15" over. */
  text: string
  label: string
  color: string
  /** Whole seconds left (> 0 while resting) or over (as a negative number, 0 at the end). */
  sec: number
}

const fmt = (sec: number): string => `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, '0')}`

/** The timer at `now` for a rest of `lenSec` that started at `from` (wall clock, ms). */
export function restView(from: number, lenSec: number, now: number): RestView {
  const len = cleanRestSec(lenSec)
  const leftMs = from + len * 1000 - now
  if (leftMs > 0) {
    const left = Math.ceil(leftMs / 1000)
    return { stage: 'rest', text: fmt(left), label: QUICK_REST_LABELS.rest, color: QUICK_REST_COLORS.rest, sec: left }
  }
  const over = Math.floor(-leftMs / 1000)
  const stage: RestStage = over < QUICK_REST_UP_SEC ? 'up' : 'over'
  return { stage, text: over === 0 ? fmt(0) : `+${fmt(over)}`, label: QUICK_REST_LABELS[stage], color: QUICK_REST_COLORS[stage], sec: over === 0 ? 0 : -over }
}

/** A picked length kept as one of the choices; anything else is the default. */
export const cleanRestSec = (v: unknown): number => {
  const n = Number(v)
  return QUICK_REST_CHOICES.includes(n) ? n : QUICK_REST_DEFAULT
}

/** "60 s", "90 s", "2:00", "3:00": the chips' faces (numbers only, no words to translate). */
export const restChipText = (sec: number): string => (sec < 120 ? `${sec} s` : fmt(sec))

/**
 * A Quick set that ended on its own, with the release delivered: Auto's chain goes on after it.
 * As auto.ts endedNormally, plus 'rest', the way an open Just Lift set ("No limit", Quick's
 * default) ends: the handles held at the bottom. Never STOP ('user'), a fault or a lost link.
 */
export const quickEndedNormally = (r: { reason?: unknown, delivered?: unknown, working?: unknown } | null | undefined): boolean =>
  !!r && r.delivered === true && (r.reason === 'complete' || ((r.reason === 'stall' || r.reason === 'rest') && Number(r.working) >= 1))

// ---------------------------------------------------------------------------------------------
// The pick: kept on this device (an additive key of its own, like Auto's switch).

export const QUICK_REST_KEY = 'mjh_vitruvian_quick_rest_v1'
interface Store { getItem(k: string): string | null, setItem(k: string, v: string): void }
const store = (): Store | null => { try { return (globalThis as { localStorage?: Store }).localStorage ?? null } catch { return null } }
export function readQuickRest(s: Store | null = store()): number {
  try { return cleanRestSec(s?.getItem(QUICK_REST_KEY)) } catch { return QUICK_REST_DEFAULT }
}
export function writeQuickRest(sec: number, s: Store | null = store()): void {
  try { s?.setItem(QUICK_REST_KEY, String(cleanRestSec(sec))) } catch { /* for this visit */ }
}

/** At 0:00 with Tones (or the rep sounds Off): two short, soft beeps ([Hz, s, at s, peak], rep-cues.ts Tone). */
export const QUICK_REST_UP_TONES: ReadonlyArray<readonly [number, number, number, number]> = Object.freeze([[784, 0.12, 0, 0.25], [1047, 0.18, 0.18, 0.28]])
