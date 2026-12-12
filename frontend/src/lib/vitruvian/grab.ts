// "Lift to start" (MJH Training fork; docs/dev/vitruvian.md "Auto"): whether the handles were picked
// up, from the cable positions the link polls while nothing is loaded. Pure; the session hands it the
// samples of its idle handle watch (session.ts watchHandles) and the machine hook sends the set's
// frame only once this says "grab".
//
// The firmware does not wait for the handles: a program frame takes effect when it is written and
// the load ramps in over the 3 calibration reps. So arming waits until the APP sees the lift. The
// shape of the rule is Phoenix's (HandleStateDetector.kt, read for the idea only): the handles seen
// at rest first, then out of the bottom band with an upward speed held for about 200 ms.
//
//   waiting-rest  not yet seen at rest: both cables inside the bottom band and still for
//                 REST_DWELL_MS. Handles already held up when the wait begins never trigger.
//   rest          armed: a grab can fire from here.
//   grab          either cable is more than the rise above the band's top while its upward speed
//                 has stayed at or over GRAB_SPEED for GRAB_HOLD_MS. Final: feed nothing more.
//
// Units: positions are parseSample's (raw / 10). The unit is UNKNOWN (session 1: a ~2.7 m pull read
// 141.5, and the cable bars take 50 for "about a metre", cable-bars.ts BAR_FLOOR), so every number
// here is in those units, not mm or cm, and every one is UNVERIFIED on the machine. They are chosen
// to miss a lift rather than invent one: a missed lift only means pulling a little further.
// Velocity is not in the sample (bytes 6-7 and 12-13 are unread), so it is worked out here from the
// positions and the times they were read.

/** The bottom band learned in calibration (the last set's range, PositionRepCounter.learned), parseSample units. */
export interface LearnedRange { bottom: number, top: number }

export type GrabState = 'waiting-rest' | 'rest' | 'grab'

/**
 * The thresholds, all UNVERIFIED on the machine (parseSample units; ~0.02 m each if 50 is a metre).
 * Conservative on purpose: jitter and a slow drift must never count as a lift.
 */
export const GRAB = Object.freeze({
  /** How far above the band's top a cable must be, at least (~10 cm). */
  riseUnits: 5,
  /** ...or this share of the learned range, whichever is more. */
  riseFrac: 0.10,
  /** The band's height above the learned bottom: workoutmachineappfree's bottom zone (5 %), at least `minBandUnits`. */
  bandFrac: 0.05,
  minBandUnits: 2,
  /** With no learned range: the band is this far above the lowest still position seen (~6 cm). */
  defaultBandUnits: 3,
  /** Upward speed, units per second (~15 cm/s), held for `holdMs`. */
  speedUnitsPerS: 8,
  holdMs: 200,
  /** At rest: inside the band and slower than this (either way), for `restDwellMs`. */
  restSpeedUnitsPerS: 3,
  restDwellMs: 500,
  /** The velocity's smoothing (exponential, the share of the newest reading). */
  smoothing: 0.5,
  /** A gap longer than this between readings starts the speed over (a dropped read, a hidden page). */
  gapResetMs: 1000,
})

interface Cable { pos: number | null, at: number, v: number, risingSince: number | null }

export interface GrabDetector {
  readonly state: GrabState
  /** One sample: both cables' positions and when they were read (ms). Returns the state after it. */
  update(posA: number, posB: number, at: number): GrabState
  /** Which cable grabbed ('a' or 'b'), once it did. */
  readonly by: 'a' | 'b' | null
  /** The band's top and the grab threshold in use now (null before a baseline exists). For tests and the log. */
  readonly band: { top: number, grabAt: number } | null
}

/** A detector for one wait. `range`: the bottom band learned in calibration, or none (a settled baseline is learned). */
export function createGrabDetector(range: LearnedRange | null = null, opts: Partial<typeof GRAB> = {}): GrabDetector {
  const k = { ...GRAB, ...opts }
  const learned = range && Number.isFinite(range.bottom) && Number.isFinite(range.top) && range.top > range.bottom ? range : null
  const span = learned ? learned.top - learned.bottom : 0
  const rise = Math.max(k.riseUnits, span * k.riseFrac)
  const fixedTop = learned ? learned.bottom + Math.max(k.minBandUnits, span * k.bandFrac) : null
  /** Without a learned range: the lowest position either cable was seen still at. */
  let baseline: number | null = null
  let state: GrabState = 'waiting-rest'
  let by: 'a' | 'b' | null = null
  let stillSince: number | null = null
  const a: Cable = { pos: null, at: 0, v: 0, risingSince: null }
  const b: Cable = { pos: null, at: 0, v: 0, risingSince: null }

  // A learned band is capped by where the handles were seen settling: a set started with the handles
  // in hand learns its reps' bottom, which can sit well above where they rest.
  const bandTop = (): number | null => {
    const settled = baseline === null ? null : baseline + k.defaultBandUnits
    if (fixedTop === null) return settled
    return settled === null ? fixedTop : Math.min(fixedTop, settled)
  }

  const feed = (c: Cable, p: number, at: number): void => {
    if (c.pos === null || at - c.at > k.gapResetMs || at <= c.at) {
      // The first reading, a gap or a time that did not move on: no speed to tell yet.
      if (c.pos === null || at - c.at > k.gapResetMs) { c.v = 0; c.risingSince = null }
      c.pos = p; c.at = Math.max(c.at, at)
      return
    }
    const inst = (p - c.pos) / ((at - c.at) / 1000)
    c.v = k.smoothing * inst + (1 - k.smoothing) * c.v
    c.pos = p; c.at = at
    if (c.v >= k.speedUnitsPerS) { if (c.risingSince === null) c.risingSince = at } else c.risingSince = null
  }

  const update = (posA: number, posB: number, at: number): GrabState => {
    if (state === 'grab') return state
    if (!Number.isFinite(posA) || !Number.isFinite(posB) || !Number.isFinite(at)) return state
    feed(a, posA, at)
    feed(b, posB, at)
    const still = Math.abs(a.v) < k.restSpeedUnitsPerS && Math.abs(b.v) < k.restSpeedUnitsPerS
    // The baseline is the lowest place the handles were seen still (the band itself without a learned range).
    if (still) {
      const low = Math.min(posA, posB)
      if (baseline === null || low < baseline) baseline = low
    }
    const top = bandTop()
    if (top === null) return state
    if (state === 'waiting-rest') {
      const inBand = posA <= top && posB <= top
      if (inBand && still) {
        if (stillSince === null) stillSince = at
        if (at - stillSince >= k.restDwellMs) state = 'rest'
      } else stillSince = null
      return state
    }
    // Armed: a cable well out of the band and still rising fast enough, for long enough.
    const grabAt = top + rise
    for (const [name, c] of [['a', a], ['b', b]] as const) {
      if (c.pos !== null && c.pos > grabAt && c.risingSince !== null && at - c.risingSince >= k.holdMs) {
        state = 'grab'
        by = name
        return state
      }
    }
    return state
  }

  return {
    get state() { return state },
    get by() { return by },
    get band() { const top = bandTop(); return top === null ? null : { top, grabAt: top + rise } },
    update,
  }
}
