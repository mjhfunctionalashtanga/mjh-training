// Coaching cues on the Vitruvian (owner, 2026-12-17: "Like in a squat if you go below the desired
// rep, or when you're at the bottom, it can drive up, or say something like 'Slow that down' if it
// starts getting faster"). Pure: the machine hook (components/VitruvianMachine.jsx) feeds it the
// cable positions it already gets ('sample') and the rep counts ('reps'), and says or flashes what it
// answers. It only SPEAKS and FLASHES: it never stops a set, changes the load, releases, or sends
// anything to the machine (it has no way to: it imports nothing from the session or the link).
//
// The words, against the range learned in THIS set's Form check reps (so per person and per
// exercise: in Train Together each lifter's set learns their own):
//   "Up!"            the handle reached the bottom of the range: drive out of the hole.
//   "Too deep"       clearly below the bottom of the range.
//   "A little lower" a rep turned around clearly short of the bottom.
//   "Slow that down" reps got clearly faster than the slot's tempo (or, with none, the Form check's).
//   "Good"           now and then (never every rep), on a rep that was on range and on tempo.
//
// Direction: the machine resists the cable going OUT, so the lift (concentric) is always the cable
// getting longer and a rep ends with the cable back in (reps.ts, the same convention). "Bottom" is
// the short-cable end of the range for every exercise: the bottom of a squat, the chest on a press,
// the arms long on a row or a curl. Nothing per exercise is needed for that. When the Form check's
// bottoms disagree (a messy or uneven Form check) the depth words are left out for the set and only
// the tempo words run (`depthKnown` false).
//
// The rep's top (a turnaround at the long-cable end) is also where the earlier countdown cues go
// ("Two more" and "Last one", rep-cues.ts earlyPhraseFor): the 'top' event, sent whatever the
// coaching switch says.
//
// Units: parseSample's (raw / 10, real unit unknown), as reps.ts; every threshold below is a share
// of the learned range except the two in raw units. ALL the numbers are UNVERIFIED guesses until the
// owner's field test at a light weight (docs/dev/vitruvian.md "Coaching cues").
import { parseTempo } from '../tempo.js'

export type CoachMode = 'on' | 'up' | 'off'
export const COACH_MODES: readonly CoachMode[] = Object.freeze(['on', 'up', 'off'])
export type CoachWord = 'up' | 'deep' | 'lower' | 'slow' | 'good'

/** What is said and flashed for each word (English; each goes through t()). */
export const COACH_PHRASES: Readonly<Record<CoachWord, string>> = Object.freeze({
  up: 'Up!', deep: 'Too deep', lower: 'A little lower', slow: 'Slow that down', good: 'Good',
})

/** The tolerances, all UNVERIFIED (tune after the field test). Shares are of the learned range. */
export const COACH = Object.freeze({
  /** A turnaround is real once the handle came back this share of the range from its extreme. */
  TURN_FRAC: 0.12,
  /** ...and before a range is learned (the Form check), this many raw units. */
  LEARN_TURN_UNITS: 4,
  /** The smallest range worth coaching against, raw units (reps.ts minRange). */
  MIN_RANGE: 10,
  /** The Form check's bottoms must agree within this share of the range, else no depth words. */
  LEARN_AGREE_FRAC: 0.25,
  /** A rep's top counts only above this share of the range (lower is a wobble or a half rep). */
  TOP_MIN_FRAC: 0.5,
  /** "Up!" once the handle is this near the learned bottom on the way down. */
  UP_ZONE_FRAC: 0.08,
  /** "Too deep": this far under the learned bottom. */
  DEEP_FRAC: 0.12,
  /** "A little lower": the rep turned around this far above the learned bottom. */
  SHORT_FRAC: 0.2,
  /** A rep (bottom to bottom) shorter than this share of the expected time is fast... */
  FAST_FRAC: 0.7,
  /** ...and this many fast reps in a row earn "Slow that down". */
  FAST_REPS: 2,
  /** The same correction (too deep, a little lower, slow) at most once in this many reps. */
  CORRECTION_COOLDOWN_REPS: 2,
  /** "Good" after this many clean reps in a row (then again after as many more). */
  GOOD_EVERY: 3,
  /** After a spoken count number ("4"), only "Up!" may follow (queued behind it) for this long. */
  NUMBER_HOLD_MS: 900,
  /** After a spoken named count cue ("Go!", "Two more", "Last one", "Done"), nothing for this long. */
  NAMED_HOLD_MS: 1500,
  /** Two coaching words at least this far apart. */
  WORD_GAP_MS: 900,
  /** How long a word stays on screen. */
  FLASH_MS: 1200,
  /** A count number within this long after a spoken word is queued behind it, not cutting it. */
  NUMBER_QUEUE_AFTER_WORD_MS: 600,
})

/** Whether a count NUMBER should queue behind a coaching word said at `wordAt` (named cues never do). */
export function numberQueues(wordAt: number | null, at: number): boolean {
  return wordAt !== null && at - wordAt >= 0 && at - wordAt < COACH.NUMBER_QUEUE_AFTER_WORD_MS
}

/** The global default (S.vitCoachCues, the synced profile): set, or ON when the rep sounds are Voice. */
export function coachCuesOf(S: { vitCoachCues?: unknown, vitRepSounds?: unknown } | null | undefined): CoachMode {
  const v = S?.vitCoachCues
  if (typeof v === 'string' && (COACH_MODES as readonly string[]).includes(v)) return v as CoachMode
  return S?.vitRepSounds === 'voice' ? 'on' : 'off'
}

/** A slot's own switch (`vitruvian.cues` on a routine slot), or null for "like the settings". */
export function slotCues(x: unknown): CoachMode | null {
  return typeof x === 'string' && (COACH_MODES as readonly string[]).includes(x) ? x as CoachMode : null
}

/** A tempo ("3-1-1-0") as the milliseconds one rep takes, or null. */
export function tempoRepMs(tempo: unknown): number | null {
  const p = parseTempo(tempo) as { down: number, bottom: number, up: number, top: number } | null
  if (!p) return null
  const s = p.down + p.bottom + p.up + p.top
  return s > 0 ? s * 1000 : null
}

/** What a routine slot asks of the cues: its switch and its tempo. */
export interface SlotCoach { cues: CoachMode | null, tempo: string | null }
interface RoutineLike { id?: unknown, ex?: ReadonlyArray<{ id?: unknown, tempo?: unknown, target?: { tempo?: unknown }, vitruvian?: { cues?: unknown } } | null> }
/**
 * The switch and the tempo for an exercise: the slot it was loaded from when that slot still holds
 * it, else the first slot of the exercise in these routines; nothing found, neither.
 */
export function slotCoachOf(routines: ReadonlyArray<RoutineLike | null> | null | undefined, exId: unknown, from?: { routineId?: unknown, slot?: number } | null): SlotCoach {
  const none: SlotCoach = { cues: null, tempo: null }
  if (exId == null || !Array.isArray(routines)) return none
  const of = (e: NonNullable<NonNullable<RoutineLike['ex']>[number]>): SlotCoach => ({
    cues: slotCues(e.vitruvian?.cues),
    tempo: typeof e.tempo === 'string' ? e.tempo : typeof e.target?.tempo === 'string' ? e.target.tempo : null,
  })
  if (from && from.routineId != null && typeof from.slot === 'number') {
    const e = routines.find(r => r?.id === from.routineId)?.ex?.[from.slot]
    if (e && String(e.id) === String(exId)) return of(e)
  }
  for (const rt of routines) for (const e of rt?.ex || []) if (e && String(e.id) === String(exId)) return of(e)
  return none
}

export interface CoachOptions {
  /** The Form check (calibration) reps of the set: 3. */
  warmupTarget: number
  /** Working reps, or null for an open set. */
  target: number | null
  /** The switch for this set. Off: no words, the 'top' events only. */
  mode: CoachMode
  /** The slot's tempo, as stored ("3-1-1-0"), or null. */
  tempo?: string | null
}

export type CoachEvent =
  /** A working rep reached its top; `counted` working reps were counted before it. */
  | { kind: 'top', counted: number }
  /** A word: always flashed; spoken only when `speak` (the arbiter allows it now). */
  | { kind: 'cue', word: CoachWord, speak: boolean }

export interface Learned { bottom: number, top: number, depthKnown: boolean, repMs: number | null }

const median = (xs: number[]): number => {
  const s = [...xs].sort((a, b) => a - b)
  const m = s.length >> 1
  return s.length % 2 ? s[m]! : (s[m - 1]! + s[m]!) / 2
}

/** One set's coaching: make a new one for every set. */
export class CoachCues {
  readonly opts: CoachOptions
  learned: Learned | null = null
  private warmup = 0
  private working = 0
  // the turnaround tracker
  private dir: 'none' | 'up' | 'down' = 'none'
  private ext = Infinity
  private extAt = 0
  private sawTop = false
  // the Form check
  private learnTops: number[] = []
  private learnBottoms: { p: number, at: number }[] = []
  private learnDone = false
  // the working reps
  private curRep = 0
  /** Tops seen in the working reps (a rep the count missed still counts here, for the cool-downs). */
  private repNo = 0
  private lastWord: CoachWord | null = null
  private topSinceBottom = false
  private prevBottomAt: number | null = null
  private saidUp = false
  private saidDeep = false
  private flaggedThisRep = false
  private fastRun = 0
  private cleanRun = 0
  private lastCorrection: Partial<Record<CoachWord, number>> = {}
  private pending: CoachWord | null = null
  // the arbiter
  private namedUntil = -Infinity
  private numberUntil = -Infinity
  private lastWordAt = -Infinity

  constructor(opts: CoachOptions) {
    this.opts = { ...opts, warmupTarget: Math.max(0, Math.floor(opts.warmupTarget || 0)) }
  }

  /** The rep count as the session emits it. */
  reps(r: { warmup: number, working: number }): void {
    this.warmup = Math.max(0, Math.floor(r.warmup || 0))
    this.working = Math.max(0, Math.floor(r.working || 0))
    // The first working rep came and the Form check never closed by a turnaround: close it now.
    if (!this.learnDone && this.working > 0) this.finishLearning()
  }

  /** A count cue was SPOKEN (Voice): a number, or a named one ("Go!", "Last one", "Done"…). */
  heard(kind: 'number' | 'named', at: number): void {
    if (kind === 'named') this.namedUntil = Math.max(this.namedUntil, at + COACH.NAMED_HOLD_MS)
    else this.numberUntil = Math.max(this.numberUntil, at + COACH.NUMBER_HOLD_MS)
  }

  /** May a word be spoken now? Never over a named count cue; after a number, only "Up!". */
  private maySpeak(word: CoachWord, at: number): boolean {
    if (at < this.namedUntil) return false
    // "Too deep" right behind "Up!" in the same rep is queued behind it, never in its place.
    if (at - this.lastWordAt < COACH.WORD_GAP_MS && !(word === 'deep' && this.lastWord === 'up')) return false
    return word === 'up' || at >= this.numberUntil
  }

  private cue(word: CoachWord, at: number, out: CoachEvent[]): void {
    if (this.opts.mode === 'off' || (this.opts.mode === 'up' && word !== 'up')) return
    const speak = this.maySpeak(word, at)
    if (speak) { this.lastWordAt = at; this.lastWord = word }
    out.push({ kind: 'cue', word, speak })
  }

  private correctionDue(word: CoachWord): boolean {
    const last = this.lastCorrection[word]
    return last === undefined || this.repNo - last >= COACH.CORRECTION_COOLDOWN_REPS
  }
  private correct(word: CoachWord, at: number, out: CoachEvent[], now: boolean): void {
    this.flaggedThisRep = true
    this.cleanRun = 0
    if (!this.correctionDue(word)) return
    this.lastCorrection[word] = this.repNo
    // Said at once when it may be; else at the rep's top, unless something else is already waiting.
    if (now && this.maySpeak(word, at)) this.cue(word, at, out)
    else if (!this.pending || this.pending === 'good') this.pending = word
  }

  private range(): number { return this.learned ? this.learned.top - this.learned.bottom : 0 }
  private turnH(): number {
    return this.learned ? Math.max(COACH.LEARN_TURN_UNITS, this.range() * COACH.TURN_FRAC) : COACH.LEARN_TURN_UNITS
  }
  private lastRepDone(): boolean {
    const t = this.opts.target
    return t != null && t > 0 && this.curRep >= t
  }

  /** The Form check is over: the range and the rep time from its turnarounds. */
  private finishLearning(): void {
    if (this.learnDone) return
    this.learnDone = true
    const tops = this.learnTops, bottoms = this.learnBottoms.map(b => b.p)
    if (tops.length < 2 || bottoms.length < 2) return
    const top = median(tops), bottom = median(bottoms)
    const span = top - bottom
    if (!(span >= COACH.MIN_RANGE)) return
    const spread = Math.max(...bottoms) - Math.min(...bottoms)
    const periods: number[] = []
    for (let i = 1; i < this.learnBottoms.length; i++) periods.push(this.learnBottoms[i]!.at - this.learnBottoms[i - 1]!.at)
    this.learned = { bottom, top, depthKnown: spread <= span * COACH.LEARN_AGREE_FRAC, repMs: periods.length ? median(periods) : null }
    this.prevBottomAt = this.learnBottoms[this.learnBottoms.length - 1]!.at
  }

  /** The time one rep should take: the slot's tempo, else the Form check's reps. */
  private expectedMs(): number | null {
    return tempoRepMs(this.opts.tempo) ?? this.learned?.repMs ?? null
  }

  /** One sample of both cables. */
  sample(posA: number, posB: number, at: number): CoachEvent[] {
    const out: CoachEvent[] = []
    if (!Number.isFinite(posA) || !Number.isFinite(posB)) return out
    const p = Math.max(posA, posB)
    const H = this.turnH()
    if (this.dir === 'none') {
      // Resting before the first pull: its low point is where the handles sat, not a rep's bottom.
      if (p < this.ext) { this.ext = p; this.extAt = at }
      if (p > this.ext + H) { this.dir = 'up'; this.ext = p; this.extAt = at }
      return out
    }
    if (this.dir === 'up') {
      if (p >= this.ext) { this.ext = p; this.extAt = at; return out }
      if (p < this.ext - H) { const top = this.ext; this.dir = 'down'; this.ext = p; this.extAt = at; this.onTop(top, at, out) }
      return out
    }
    // Going down
    if (p <= this.ext) { this.ext = p; this.extAt = at }
    if (p > this.ext + H) {
      const bottom = this.ext, bottomAt = this.extAt
      this.dir = 'up'; this.ext = p; this.extAt = at
      this.onBottom(bottom, bottomAt, at, out)
      return out
    }
    this.onDescent(p, at, out)
    return out
  }

  private coaching(): boolean { return this.learnDone && !!this.learned && this.curRep > 0 && !this.lastRepDone() }

  private onTop(top: number, at: number, out: CoachEvent[]): void {
    if (!this.learnDone) {
      this.learnTops.push(top)
      this.sawTop = true
      return
    }
    const L = this.learned
    if (!L || top < L.bottom + this.range() * COACH.TOP_MIN_FRAC) return
    // A dip and back up at lockout (a re-grip, a breath): still the same rep's top.
    if (this.topSinceBottom) return
    this.topSinceBottom = true
    this.curRep = this.working + 1
    this.repNo++
    this.saidUp = false
    this.saidDeep = false
    this.flaggedThisRep = false
    out.push({ kind: 'top', counted: this.working })
    // The earlier countdown cue ("Two more", "Last one") goes here: never talk over it.
    const t = this.opts.target
    if (t != null && t > 0) {
      const left = t - this.working - 1
      if (left === 1 || left === 2) this.namedUntil = Math.max(this.namedUntil, at + COACH.NAMED_HOLD_MS)
    }
    // A word kept for the top: said now if it may be, else only flashed.
    const w = this.pending
    this.pending = null
    if (w && this.curRep <= (t ?? Infinity)) this.cue(w, at, out)
  }

  private onBottom(bottom: number, bottomAt: number, at: number, out: CoachEvent[]): void {
    if (!this.learnDone) {
      if (this.sawTop) this.learnBottoms.push({ p: bottom, at: bottomAt })
      // The last Form check rep is back at the bottom: the range is known from here.
      if (this.opts.warmupTarget > 0 && this.warmup >= this.opts.warmupTarget) this.finishLearning()
      return
    }
    const L = this.learned
    if (!L || !this.topSinceBottom || this.curRep === 0) return
    // Turned around high up (a wobble near the top): not a rep's bottom; the rep goes on.
    if (bottom > L.bottom + this.range() * COACH.TOP_MIN_FRAC) return
    this.topSinceBottom = false
    const span = this.range()
    const prev = this.prevBottomAt
    this.prevBottomAt = bottomAt
    if (this.lastRepDone()) return
    // Short of the range
    if (L.depthKnown && bottom > L.bottom + span * COACH.SHORT_FRAC) this.correct('lower', at, out, true)
    // The tempo: bottom to bottom against the slot's tempo or the Form check
    const exp = this.expectedMs()
    if (exp && prev !== null) {
      const fast = bottomAt - prev < exp * COACH.FAST_FRAC
      this.fastRun = fast ? this.fastRun + 1 : 0
      if (fast) { this.flaggedThisRep = true; this.cleanRun = 0 }
      if (this.fastRun >= COACH.FAST_REPS) { this.fastRun = 0; this.correct('slow', at, out, false) }
    }
    if (!this.flaggedThisRep) {
      this.cleanRun++
      const t = this.opts.target
      // Not on the rep before the last (its top carries "Last one").
      if (this.cleanRun % COACH.GOOD_EVERY === 0 && !this.pending && !(t != null && this.curRep + 1 >= t)) this.pending = 'good'
    }
  }

  private onDescent(p: number, at: number, out: CoachEvent[]): void {
    if (!this.coaching()) return
    const L = this.learned!
    if (!L.depthKnown) return
    const span = this.range()
    if (!this.saidUp && p <= L.bottom + span * COACH.UP_ZONE_FRAC) {
      this.saidUp = true
      this.cue('up', at, out)
    }
    if (!this.saidDeep && p < L.bottom - span * COACH.DEEP_FRAC) {
      this.saidDeep = true
      this.correct('deep', at, out, true)
    }
  }
}
