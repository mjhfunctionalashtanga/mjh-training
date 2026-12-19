// Rep sounds on the Vitruvian (owner, 2026-12-10): what to play or say as the reps come in. Pure:
// the machine hook (components/VitruvianMachine.jsx) feeds it each rep count the session emits and
// plays what it answers. One setting, three choices, never two at once: Off, Tones (the default),
// Voice. Stored in the synced profile (S.vitRepSounds), not in the trainer's per-browser settings.
//
// The machine's 3 calibration reps ("Form check 0/3" on screen, a completed count; `warmup` in the
// counts and the protocol) come before the working reps.
//
// A rep is counted when it is DONE (at the bottom, session.ts), so a cue about the next rep has to
// come then, while the lifter starts it. Owner field report (build 7, 2026-12-11): "'last one' gets
// said as the finished. I found myself always doing one more." "One more" after rep 9 of 10 was
// heard during rep 10 and taken as "one more after this". So:
// Voice (owner, 2026-12-12, build 19: "it would be great if it said 'Form check: 3', then 2, then 1,
// then when it started it said 'Go' and started the count"): "Form check, 3" as the set starts (every
// path: after a tap's 3-2-1, a voice start, Auto's grab; `startPhrase`), then the calibration reps
// left, "2" after the first and "1" after the second; "Go!" when the working reps start (after the
// third); then the working count. "Two more" and "Last one" replace the counts of reps N-2 and N-1.
// The last rep itself says nothing, and "Done" comes only when the set has ended and the load was
// released (the machine hook's finish cue). Target 10: 1..7 as numbers, "Two more" for 8, "Last one"
// for 9, then "Done" at the release. Target 3: "Go!", "Two more" for 1, "Last one" for 2, "Done".
// Target 2: "Go!", "Last one" for 1, "Done". Target 1: "Last one" instead of "Go!", then "Done".
//
// WHEN "Two more" and "Last one" are said (owner, 2026-12-17: "I also want it to say 'last one'
// before the next one sooner"): at the TOP of rep N-2 and rep N-1 (where the handle turns to come
// back; coach-cues.ts sends the 'top' event, `earlyPhraseFor`), so "Last one" is heard while rep N-1
// is still on its way back, before the last rep starts. Before 12-17 they came with the count of
// rep N-2 / N-1, near the bottom, as the next rep began. When no top was seen for that rep (no
// range learned from the Form check), the count still says it then, as before (`phraseFor` with
// `saidEarly` false); each is said once.
// Tones: a soft low beep on a calibration rep (the last one gives way to the start tone, GO_TONES,
// where Voice says "Go!"), a short beep on a working rep, the distinct last-rep sound where Voice
// says "Last one" (the top of rep N-1, else after it; at the start of the working reps when the
// target is 1), nothing on the last rep itself, and the finish sound at the release.
// No target (an open set: null): numbers only, no countdown, no last rep.

// WHERE the count is said (owner, 2026-12-18: "It said the number at the bottom, and I think it
// should say the number at the top. Maybe we should have the option"): S.vitCountAt, 'top' (the
// default) or 'bottom'. At the top, each working rep's number (or "Two more" / "Last one") is said
// at its top, while it is still being done (`earlyPhraseFor(counted, target, 'top')`); the last rep
// says nothing; "Done" at the release; the Form check "3, 2, 1" and "Go!" are as before. A rep with
// no top seen (no range learned) says its number at the bottom, as before; each one once. Tones
// follow the same choice: the working-rep beep at the top. At the bottom: as before.
export type CountAt = 'top' | 'bottom'
export const COUNT_AT: readonly CountAt[] = Object.freeze(['top', 'bottom'])
/** The profile's choice; missing or unknown is 'top'. */
export function countAtOf(S: { vitCountAt?: unknown } | null | undefined): CountAt {
  return S?.vitCountAt === 'bottom' ? 'bottom' : 'top'
}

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
  | { kind: 'warmup', n: number, of?: number }
  | { kind: 'go', target: number | null }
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
  for (let n = pw + 1; n <= nw; n++) out.push({ kind: 'warmup', n, ...(wt > 0 ? { of: wt } : {}) })
  // The warm-up just completed (or, with no warm-up, the first working rep came)
  if (wt > 0 ? pw < wt && nw >= wt : pk === 0 && nk > 0) out.push({ kind: 'go', target })
  for (let n = pk + 1; n <= nk; n++) out.push({ kind: 'rep', n, target })
  return out
}

/** A tone: [frequency Hz, seconds, start in seconds from now, peak 0..1]. */
export type Tone = [number, number, number, number]

/** The distinct sound that says "this is the last rep", played as it begins. */
export const LAST_REP_TONES: readonly Tone[] = Object.freeze([[1319, 0.1, 0, 0.35], [1760, 0.18, 0.12, 0.35]] as Tone[])

/** The start tone where Voice says "Go!": the working reps begin. */
export const GO_TONES: readonly Tone[] = Object.freeze([[784, 0.1, 0, 0.3], [1047, 0.16, 0.12, 0.35]] as Tone[])
/** A voice start or Auto's grab took the set, with Tones: two soft low beeps, the form check begins. */
export const FORM_CHECK_TONES: readonly Tone[] = Object.freeze([[523, 0.09, 0, 0.12], [523, 0.09, 0.15, 0.12]] as Tone[])

/** What to play for an event with Tones; null for nothing. */
export function toneFor(e: RepEvent, saidEarly = false): Tone[] | null {
  // The last calibration rep: the start tone (the 'go' event right after it) takes its place.
  if (e.kind === 'warmup') return e.of != null && e.n >= e.of ? null : [[523, 0.09, 0, 0.12]]
  if (e.kind === 'go') return e.target === 1 ? [...LAST_REP_TONES] : [...GO_TONES]
  if (e.target != null) {
    // The last rep is done: the finish sound comes at the release (the machine hook).
    if (e.n >= e.target) return null
    if (e.n === e.target - 1) return saidEarly ? null : [...LAST_REP_TONES]
  }
  // Already played at this rep's top (counting at the top).
  if (e.kind === 'rep' && saidEarly) return null
  return [[1047, 0.1, 0, 0.3]]
}

/** The finish sound with Tones (a set ended as it should: complete, STOP, a stall). */
export const FINISH_TONES: readonly Tone[] = Object.freeze([[880, 0.14, 0.3, 0.3], [1175, 0.14, 0.46, 0.3], [1568, 0.3, 0.62, 0.35]] as Tone[])

/**
 * What to say for an event with Voice: an English phrase to put through t() (`text`), or a
 * number to say as is (`n`); null for nothing.
 */
export type Phrase = { text: string, args?: (string | number)[] } | { n: number }
export function phraseFor(e: RepEvent, target: number | null = null, saidEarly = false): Phrase | null {
  // The calibration reps left: "2", "1"; the last one says nothing ("Go!" follows at once).
  if (e.kind === 'warmup') return e.of != null && e.n < e.of ? { n: e.of - e.n } : null
  if (e.kind === 'go') return (e.target ?? target) === 1 ? { text: 'Last one' } : { text: 'Go!' }
  // Already said at this rep's top (earlyPhraseFor): its count at the bottom says nothing.
  if (saidEarly) return null
  if (e.target == null) return { n: e.n }
  const left = e.target - e.n
  // The last rep is done: "Done" is said at the release, not here (FINISH_PHRASE).
  if (left <= 0) return null
  // Already said at this rep's top (earlyPhraseFor): its count says nothing.
  if ((left === 1 || left === 2) && saidEarly) return null
  if (left === 1) return { text: 'Last one' }
  if (left === 2) return { text: 'Two more' }
  return { n: e.n }
}

/**
 * At the top of a working rep, `counted` reps counted before it: "Two more" when two are left after
 * it, "Last one" when one is. Counting at the top (`at` 'top'), every other rep's number too
 * (`counted + 1`), and nothing for the last rep itself. The rep it is said in is `counted + 1` (its
 * count at the bottom then says nothing: pass `saidEarly`).
 */
export function earlyPhraseFor(counted: number, target: number | null, at: CountAt = 'bottom'): Phrase | null {
  const k = Math.max(0, Math.floor(counted)) + 1
  if (target == null || !(target > 0)) return at === 'top' ? { n: k } : null
  const left = Math.floor(target) - k
  if (left === 1) return { text: 'Last one' }
  if (left === 2) return { text: 'Two more' }
  return at === 'top' && left > 2 ? { n: k } : null
}
/** Tones at a working rep's top: the last-rep sound where Voice says "Last one"; counting at the top, the rep beep where it says a number. */
export function earlyToneFor(counted: number, target: number | null, at: CountAt = 'bottom'): Tone[] | null {
  const p = earlyPhraseFor(counted, target, at)
  if (!p) return null
  if ('text' in p) return p.text === 'Last one' ? [...LAST_REP_TONES] : at === 'top' ? [[1047, 0.1, 0, 0.3]] : null
  return [[1047, 0.1, 0, 0.3]]
}

/**
 * Said with Voice as the set starts (the frame went out): "Form check, 3" while there are calibration
 * reps, else nothing here (the 'go' event says "Go!" with the first working rep).
 */
export const FORM_CHECK_PHRASE = 'Form check, {0}'
export function startPhrase(warmupTarget: number): Phrase | null {
  const wt = Math.max(0, Math.floor(warmupTarget || 0))
  return wt > 0 ? { text: FORM_CHECK_PHRASE, args: [wt] } : null
}

/** Said when a set ended as it should and the release reached the machine. */
export const FINISH_PHRASE = 'Done'

/** The phrases Voice may say, for the locale packs (each goes through t()). */
export const PHRASES: readonly string[] = Object.freeze(['Go!', 'Last one', 'Two more', 'Done', FORM_CHECK_PHRASE])
