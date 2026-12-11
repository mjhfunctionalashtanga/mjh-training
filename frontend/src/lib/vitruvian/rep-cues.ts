// Rep sounds on the Vitruvian (owner, 2026-12-10): what to play or say as the reps come in. Pure:
// the machine hook (components/VitruvianMachine.jsx) feeds it each rep count the session emits and
// plays what it answers. One setting, three choices, never two at once: Off, Tones (the default),
// Voice. Stored in the synced profile (S.vitRepSounds), not in the trainer's per-browser settings.
//
// The machine's 3 calibration reps ("Form check · 1 of 3" on screen; `warmup` in the counts and
// the protocol) come before the working reps.
// Tones: a soft low beep on a calibration rep, a short beep on a working rep, a distinct one on the last
// rep, and a finish sound when the set ends.
// Voice: calibration reps are not counted aloud; "Go!" when the working reps start; then the working
// count, and near the end "Two more", "One more", and "Done" on the last rep. Target 10: 1..7 as
// numbers, 8 "Two more", 9 "One more", 10 "Done".
// Small targets keep the same rule (what is left after this rep): 3 reps "Two more", "One more",
// "Done"; 2 reps "One more", "Done"; 1 rep: "Last one" instead of "Go!", then "Done".
// No target (a time or open set: 0, null): numbers only, no countdown, no last rep.

export type RepSounds = 'off' | 'tones' | 'voice'
export const REP_SOUNDS: readonly RepSounds[] = Object.freeze(['off', 'tones', 'voice'])
export const DEFAULT_REP_SOUNDS: RepSounds = 'tones'

/** The profile's choice, or the default. */
export function repSoundsOf(S: { vitRepSounds?: unknown } | null | undefined): RepSounds {
  const v = S?.vitRepSounds
  return typeof v === 'string' && (REP_SOUNDS as readonly string[]).includes(v) ? v as RepSounds : DEFAULT_REP_SOUNDS
}

/** A rep count as the session emits it ('reps' event). */
export interface RepCount { warmup: number, working: number, target?: number | null }

/** One thing that happened between two counts. */
export type RepEvent =
  | { kind: 'warmup', n: number }
  | { kind: 'go' }
  | { kind: 'rep', n: number, target: number | null }

/**
 * What happened from `prev` to `next`: each warm-up rep, the start of the working reps (once, when
 * the warm-up is complete), each working rep. A count that went down (a restart, a weight change
 * in the warm-up) or stayed the same answers nothing; a jump of several reps answers each.
 */
export function repEvents(prev: RepCount | null, next: RepCount, warmupTarget: number): RepEvent[] {
  const out: RepEvent[] = []
  const pw = Math.max(0, Math.floor(prev?.warmup ?? 0)), nw = Math.max(0, Math.floor(next.warmup || 0))
  const pk = Math.max(0, Math.floor(prev?.working ?? 0)), nk = Math.max(0, Math.floor(next.working || 0))
  const t = Number(next.target)
  const target = Number.isFinite(t) && t > 0 ? Math.floor(t) : null
  const wt = Math.max(0, Math.floor(warmupTarget || 0))
  if (nw < pw || nk < pk) return out
  for (let n = pw + 1; n <= nw; n++) out.push({ kind: 'warmup', n })
  // The warm-up just completed (or, with no warm-up, the first working rep came)
  if (wt > 0 ? pw < wt && nw >= wt : pk === 0 && nk > 0) out.push({ kind: 'go' })
  for (let n = pk + 1; n <= nk; n++) out.push({ kind: 'rep', n, target })
  return out
}

/** A tone: [frequency Hz, seconds, start in seconds from now, peak 0..1]. */
export type Tone = [number, number, number, number]

/** What to play for an event with Tones; null for nothing. */
export function toneFor(e: RepEvent): Tone[] | null {
  if (e.kind === 'warmup') return [[523, 0.09, 0, 0.12]]
  if (e.kind === 'go') return null
  if (e.target != null && e.n >= e.target) return [[1319, 0.1, 0, 0.35], [1760, 0.18, 0.12, 0.35]]
  return [[1047, 0.1, 0, 0.3]]
}

/** The finish sound with Tones (a set ended as it should: complete, STOP, a stall). */
export const FINISH_TONES: readonly Tone[] = Object.freeze([[880, 0.14, 0.3, 0.3], [1175, 0.14, 0.46, 0.3], [1568, 0.3, 0.62, 0.35]] as Tone[])

/**
 * What to say for an event with Voice: an English phrase to put through t() (`text`), or a
 * number to say as is (`n`); null for nothing.
 */
export function phraseFor(e: RepEvent, target: number | null = null): { text: string } | { n: number } | null {
  if (e.kind === 'warmup') return null
  if (e.kind === 'go') return target === 1 ? { text: 'Last one' } : { text: 'Go!' }
  if (e.target == null) return { n: e.n }
  const left = e.target - e.n
  if (left <= 0) return { text: 'Done' }
  if (left === 1) return { text: 'One more' }
  if (left === 2) return { text: 'Two more' }
  return { n: e.n }
}

/** The phrases Voice may say, for the locale packs (each goes through t()). */
export const PHRASES: readonly string[] = Object.freeze(['Go!', 'Last one', 'Two more', 'One more', 'Done'])
