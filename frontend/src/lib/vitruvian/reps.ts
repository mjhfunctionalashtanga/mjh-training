// Rep counting from the cable positions, for when the machine sends no rep notifications (it sent
// none with no program loaded, session 1). Pure; the session feeds it samples.
//
// Like Cable's Android app (RepCounterFromMachine.kt, MIT), the range of motion is learned from the
// first rep and later positions are read against it. Cable then counts from the machine's own
// counters; here the count itself comes from the positions: a rep is the handle going above the
// top threshold and coming back below the bottom one (hysteresis), so a rep is counted on the
// return to the bottom, never at the top. When the machine does notify, the session uses its
// counts instead (session.ts).
//
// Units: positions are whatever parseSample returns (raw / 10). The real unit is unknown (session
// 1: a ~2.7 m pull read 141.5), so nothing here is in cm or mm: the thresholds are fractions of the
// learned range, and only the smallest range that counts as a rep is in raw units.

export interface RepCounterOptions {
  /** Smallest top-to-bottom travel that counts as the first rep, in parseSample units (raw / 10). */
  minRange?: number
  /** A rep has reached the top above this fraction of the learned range. */
  topFrac?: number
  /** ...and is back at the bottom below this fraction. */
  bottomFrac?: number
}

export interface RepTempo {
  /** Milliseconds from leaving the bottom to reaching the top (concentric, roughly). */
  upMs: number
  /** Milliseconds from leaving the top to reaching the bottom (eccentric, roughly). */
  downMs: number
}

export interface RepUpdate {
  /** True on the sample that completed a rep. */
  rep: boolean
  tempo: RepTempo | null
}

/** One handle's travel during the set, for the range bars. */
class HandleRange {
  min = Infinity
  max = -Infinity
  add(p: number): void {
    if (p < this.min) this.min = p
    if (p > this.max) this.max = p
  }
  /** 0..1 within the travel seen so far, or null until it moved at least `minRange`. */
  fraction(p: number, minRange: number): number | null {
    const span = this.max - this.min
    if (!(span >= minRange)) return null
    return Math.min(1, Math.max(0, (p - this.min) / span))
  }
}

export class PositionRepCounter {
  readonly minRange: number
  readonly topFrac: number
  readonly bottomFrac: number
  /** Reps counted so far (warm-ups included; the session splits them). */
  reps = 0
  /** The range learned from the first rep, or null before it. */
  learned: { bottom: number, top: number } | null = null
  lastTempo: RepTempo | null = null
  private lo = Infinity
  private hi = -Infinity
  private atTop = false
  private bottomExitAt: number | null = null
  private topEnterAt: number | null = null
  private topExitAt: number | null = null
  private readonly a = new HandleRange()
  private readonly b = new HandleRange()

  constructor(opts: RepCounterOptions = {}) {
    this.minRange = opts.minRange ?? 10
    this.topFrac = opts.topFrac ?? 0.65
    this.bottomFrac = opts.bottomFrac ?? 0.3
  }

  /** Each handle's place in its own travel so far, 0..1, or null before it moved enough. */
  fractions(posA: number, posB: number): { a: number | null, b: number | null } {
    return { a: this.a.fraction(posA, this.minRange), b: this.b.fraction(posB, this.minRange) }
  }

  /**
   * Whether the handles are back at the bottom: the further-out one within `frac` of the learned
   * range above its bottom (workoutmachineappfree app.js:919-930 uses 5 %). False before a range
   * was learned, so nothing that waits for the bottom can fire on an unknown range.
   */
  atBottom(posA: number, posB: number, frac = 0.05): boolean {
    if (!this.learned || !Number.isFinite(posA) || !Number.isFinite(posB)) return false
    const { bottom, top } = this.learned
    return Math.max(posA, posB) <= bottom + (top - bottom) * frac
  }

  /** Feed one sample. Follows the further-out handle, as Cable's failure detector does. */
  update(posA: number, posB: number, at: number): RepUpdate {
    if (!Number.isFinite(posA) || !Number.isFinite(posB)) return { rep: false, tempo: null }
    this.a.add(posA)
    this.b.add(posB)
    const p = Math.max(posA, posB)
    if (!this.learned) return this.learn(p, at)
    const { bottom, top } = this.learned
    const span = top - bottom
    const topAt = bottom + span * this.topFrac
    const bottomAt = bottom + span * this.bottomFrac
    if (!this.atTop) {
      if (p > bottomAt && this.bottomExitAt === null) this.bottomExitAt = at
      if (p <= bottomAt) this.bottomExitAt = null
      if (p >= topAt) { this.atTop = true; this.topEnterAt = at; this.topExitAt = null }
      return { rep: false, tempo: null }
    }
    if (p >= topAt) { this.topExitAt = null; return { rep: false, tempo: null } }
    if (this.topExitAt === null) this.topExitAt = at
    if (p > bottomAt) return { rep: false, tempo: null }
    // Back at the bottom: one rep.
    this.atTop = false
    this.reps++
    const tempo = {
      upMs: this.topEnterAt !== null && this.bottomExitAt !== null ? Math.max(0, this.topEnterAt - this.bottomExitAt) : 0,
      downMs: Math.max(0, at - (this.topExitAt ?? at)),
    }
    this.bottomExitAt = null
    this.topEnterAt = null
    this.topExitAt = null
    this.lastTempo = tempo
    return { rep: true, tempo }
  }

  /** The first rep: grow the range until it is big enough and the handle came back down. */
  private learn(p: number, at: number): RepUpdate {
    if (this.lo === Infinity) this.bottomExitAt = null
    if (p < this.lo) this.lo = p
    if (p > this.hi) { this.hi = p; this.topEnterAt = at }
    const span = this.hi - this.lo
    if (span < this.minRange) {
      if (p > this.lo && this.bottomExitAt === null) this.bottomExitAt = at
      if (p <= this.lo) this.bottomExitAt = null
      return { rep: false, tempo: null }
    }
    // The top is wherever the handle peaked; it left the top once it fell under the top fraction.
    if (p >= this.lo + span * this.topFrac) { this.topExitAt = null; return { rep: false, tempo: null } }
    if (this.topExitAt === null) this.topExitAt = at
    if (p > this.lo + span * this.bottomFrac) return { rep: false, tempo: null }
    this.learned = { bottom: this.lo, top: this.hi }
    this.reps = 1
    const tempo = {
      upMs: this.topEnterAt !== null && this.bottomExitAt !== null ? Math.max(0, this.topEnterAt - this.bottomExitAt) : 0,
      downMs: Math.max(0, at - (this.topExitAt ?? at)),
    }
    this.bottomExitAt = null
    this.topEnterAt = null
    this.topExitAt = null
    this.lastTempo = tempo
    return { rep: true, tempo }
  }
}
