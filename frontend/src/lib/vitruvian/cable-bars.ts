// The cable bars (owner, 2026-12-11: "a line on each side that shows how long the cable has gone ...
// so you know to stay within the safety reps"): one thin bar per cable, filled from the bottom with
// how far that cable is out, with the range learned in the 3 Form check (calibration) reps shaded
// as a band. Pure; the machine hook (components/VitruvianMachine.jsx) feeds it each sample.
//
// The range, per cable:
// - During the form check the band is that cable's lowest and highest position so far: it builds
//   up as the range is learned, and the fill stays neutral.
// - After it the band is frozen, with tick marks at its ends. The fill is neutral inside it, green
//   at the top, amber past the top or below the bottom.
// - The machine's own learned range (the 24-byte reps notification's rangeTop / rangeBottom) wins
//   when it reports one that fits the positions seen; its unit is UNVERIFIED against the sample's
//   positions (protocol.ts), so a range that does not fit them is not trusted and the trainer's own
//   (this cable's form-check travel) stays.
//
// Positions are parseSample's (raw / 10, unit unknown: a ~2.7 m pull read 141.5). Both bars share
// one scale, so the two sides compare: from 0 to the most seen (or the band's top) plus room above.

export type BarTone = 'neutral' | 'top' | 'out'

/** One cable, as fractions of the shared scale (0 = all the way in, 1 = the top of the bar). */
export interface CableSide {
  /** How far out the cable is now. */
  f: number
  /** The band, or null before the cable moved. */
  lo: number | null
  hi: number | null
  tone: BarTone
}

export interface CableView {
  a: CableSide
  b: CableSide
  /** The form check is done: the band is frozen and its ends are marked. */
  calibrated: boolean
  /** Whose range the band is: the machine's own, or the trainer's (the form check's travel). */
  source: 'machine' | 'trainer'
}

/** The fill's colours: neutral, at the top, out of the range. The TV gets the same. */
export const BAR_COLORS: Readonly<Record<BarTone, string>> = Object.freeze({ neutral: '#8e8e93', top: '#30d158', out: '#ff9f0a' })

/** The bar's top before anything bigger was seen (parseSample units; about a metre). */
export const BAR_FLOOR = 50
/** Room above the most seen, so a cable going past the band shows it. */
const HEADROOM = 1.2
/** How near the band's ends counts as at them, as a share of the band (and at least 1 unit). */
const EDGE = 0.06

interface Side { lo: number, hi: number, now: number }

export interface CableTracker {
  /** A new set: nothing learned. */
  reset(): void
  /** One sample (both cables' positions). Returns the view. */
  sample(posA: number, posB: number): CableView
  /** The form check is over: the band is frozen. */
  formCheckDone(): void
  /** The machine reported its learned range (top, bottom), for both cables. */
  machineRange(top: number, bottom: number): void
  view(): CableView
}

export function createCableTracker(): CableTracker {
  let a: Side, b: Side, seenMax: number, calibrated: boolean, machine: { top: number, bottom: number } | null
  const reset = (): void => {
    a = { lo: Infinity, hi: -Infinity, now: 0 }
    b = { lo: Infinity, hi: -Infinity, now: 0 }
    seenMax = 0
    calibrated = false
    machine = null
  }
  reset()

  /** The machine's range, when it fits what the cables did in the form check. */
  const machineFits = (): boolean => {
    if (!machine) return false
    const { top, bottom } = machine
    const travel = Math.max(a.hi, b.hi)
    return Number.isFinite(top) && Number.isFinite(bottom) && top > bottom && bottom >= 0 && travel > 0
      && top >= travel * 0.5 && top <= travel * 1.5
  }
  const band = (s: Side): { lo: number, hi: number } | null => {
    if (calibrated && machineFits()) return { lo: machine!.bottom, hi: machine!.top }
    return s.hi > -Infinity ? { lo: s.lo, hi: s.hi } : null
  }
  const toneOf = (s: Side): BarTone => {
    const r = band(s)
    if (!calibrated || !r) return 'neutral'
    const tol = Math.max(1, (r.hi - r.lo) * EDGE)
    if (s.now > r.hi + tol || s.now < r.lo - tol) return 'out'
    if (s.now >= r.hi - tol) return 'top'
    return 'neutral'
  }
  const view = (): CableView => {
    const ra = band(a), rb = band(b)
    const scale = Math.max(BAR_FLOOR, seenMax * HEADROOM, (ra?.hi ?? 0) * HEADROOM, (rb?.hi ?? 0) * HEADROOM)
    const fr = (v: number): number => Math.min(1, Math.max(0, v / scale))
    const side = (s: Side, r: { lo: number, hi: number } | null): CableSide =>
      ({ f: fr(s.now), lo: r ? fr(r.lo) : null, hi: r ? fr(r.hi) : null, tone: toneOf(s) })
    return { a: side(a, ra), b: side(b, rb), calibrated, source: calibrated && machineFits() ? 'machine' : 'trainer' }
  }
  const take = (s: Side, p: number): void => {
    if (!Number.isFinite(p)) return
    s.now = p
    if (!calibrated) { if (p < s.lo) s.lo = p; if (p > s.hi) s.hi = p }
  }
  return {
    reset,
    sample(posA, posB) {
      take(a, posA)
      take(b, posB)
      for (const p of [posA, posB]) if (Number.isFinite(p) && p > seenMax) seenMax = p
      return view()
    },
    formCheckDone() { calibrated = true },
    machineRange(top, bottom) { machine = { top, bottom } },
    view,
  }
}

/** The view as the TV takes it: plain numbers and colours, fractions to the thousandth. */
export function cablesForTv(v: CableView | null): { a: TvCable, b: TvCable, calibrated: boolean } | null {
  if (!v) return null
  const r = (x: number | null): number => (x === null ? -1 : Math.round(x * 1000) / 1000)
  const one = (s: CableSide): TvCable => ({ f: r(s.f), lo: r(s.lo), hi: r(s.hi), color: BAR_COLORS[s.tone] })
  return { a: one(v.a), b: one(v.b), calibrated: v.calibrated }
}
/** One TV bar: -1 for a band not known yet. */
export interface TvCable { f: number, lo: number, hi: number, color: string }
