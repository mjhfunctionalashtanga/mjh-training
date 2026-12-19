// The Strength check (MJH Training fork, owner 2026-12-18; also called the Strength assessment): a
// fixed-protocol Echo test on the Vitruvian that gives objective force readings, used in coaching and
// offered to new members as their baseline. docs/dev/vitruvian.md, "Strength check".
//
// The protocol, the same every time so two checks can be compared:
//   - 1 to 3 moves (default: a single-leg press, a single-arm row, a single-arm chest press);
//   - per move, 2 light warm-up sets of 5 reps at Echo's easiest level ("Hard"), each side for a
//     one-sided move;
//   - then the test: 3 all-out Echo reps per side at one FIXED Echo level and eccentric %, with the
//     setup written down (seat, strap, stance), so the next check runs the same way. The next check
//     starts from the last one's moves, level and notes.
// The machine always does its 3 calibration reps first (the trainer's Form check), so a test set is
// 3 calibration reps and then the 3 test reps. Only the 3 test reps are read.
//
// It runs as an ordinary Solo routine on the trainer (views/VitruvianTrainer.jsx): checkRoutine()
// makes it, the trainer runs and files each set as it always does, and the test sets' rows carry
// a compact summary, `sc`, worked out here from the samples the trainer saw during the set (its
// trace; components/VitruvianMachine.jsx). Nothing here reaches the machine and this file imports
// nothing from lib/vitruvian (gate.test.js).
//
// What is measured, per side, over the LIFTING part of each test rep (from its lowest cable position
// to its highest, the concentric):
//   peak    the highest force, kg: both cables added for a two-sided move, the working cable for a
//           one-sided one (the cable that travelled more), best of the 3 reps;
//   mean    the average force over the lifting part, kg, averaged over the 3 reps;
//   curve   force against how far through the lift you are: 0 to 100 % of that rep's own cable
//           travel, in 5 % steps (21 points), averaged over the 3 reps;
//   rom     the cable travel, in the machine's position units (UNVERIFIED as millimetres), averaged;
//   spd     the fastest cable speed, position units a second, from ~10 readings a second (coarse).
// A two-sided move also keeps each cable on its own (`cab`: L is cable A, R is cable B, as the
// trainer's cable bars draw them), which gives its left against right.
// Left against right: (stronger − weaker) / stronger, by peak force; 10 % or more is flagged.
// Against the last check: the same move with the same level and eccentric % only; otherwise it says
// the setup changed and gives no percentage.
//
// These are force readings for that movement on that machine, not a clinic's joint torque.
// Pure, beside its test.

export type Side = 'L' | 'R'
export type CheckRole = 'w' | 't'

/** One sample of a set's trace: when it was seen (ms), each cable's position and load (kg), the counts then. */
export interface TraceSample { t: number, a: number, b: number, la: number, lb: number, wu?: number, w: number }

/** What one side (or both cables together) did over the 3 test reps. */
export interface SideMetrics {
  peak: number
  mean: number
  rom: number
  spd: number
  curve: number[]
  reps: number
}

/** The summary on a test set's row (`sc`), compact because it rides on the row through every sync. */
export interface CheckRow {
  /** The check's id: every set of one check carries it. */
  id: string
  /** The move's place in the check (0, 1, 2). */
  i: number
  role: CheckRole
  /** Echo level and eccentric %. */
  lvl: string
  ecc: number
  /** The side, for a one-sided move. */
  sd?: Side
  /** The setup notes (test rows). */
  setup?: string
  /** The test reps: the working cable (one-sided) or both cables added (two-sided). */
  m?: SideMetrics
  /** A two-sided move: each cable on its own. */
  cab?: { L: SideMetrics, R: SideMetrics }
}

export interface CheckMove {
  exId: string
  oneSided: boolean
}

// ---------------------------------------------------------------------------------------------
// The protocol

export const CHECK_ROUTINE_ID = 'strength-check'
export const WARMUP_SETS = 2
export const WARMUP_REPS = 5
export const TEST_REPS = 3
/** Echo's easiest level, for the warm-ups. */
export const WARMUP_LEVEL = 'hard'
export const LEVELS = ['hard', 'harder', 'hardest', 'epic'] as const
export const DEFAULT_LEVEL = 'harder'
export const DEFAULT_ECC = 100
export const MAX_MOVES = 3
export const FLAG_PCT = 10
/** Curve points: 0 to 100 % of the lift in 5 % steps. */
export const CURVE_POINTS = 21
const SETUP_MAX = 120

/**
 * The default moves (catalogue ids). The catalogue has no cable leg press; the one-leg press is
 * done on the machine with the footplate and logged under the catalogue's horizontal one-leg press.
 *   2611  lever horizontal one leg press
 *   0189  cable one arm bent over row
 *   11764 cable standing single arm supinated grip chest press
 */
export const DEFAULT_MOVES: readonly CheckMove[] = Object.freeze([
  { exId: '2611', oneSided: true },
  { exId: '0189', oneSided: true },
  { exId: '11764', oneSided: true },
])

/** Two-sided moves offered beside the defaults (both cables at once: left against right by cable). */
export const BOTH_SIDES_MOVES: readonly string[] = Object.freeze(['0861', '0157', '11268', '0151', '0219'])

const isMap = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v)
const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : typeof v === 'string' && v.trim() !== '' && Number.isFinite(Number(v)) ? Number(v) : null)
const r1 = (v: number) => Math.round(v * 10) / 10
const r0 = (v: number) => Math.round(v)
export const cleanLevel = (v: unknown): string => (LEVELS.includes(v as typeof LEVELS[number]) ? String(v) : DEFAULT_LEVEL)
export const cleanEcc = (v: unknown): number => { const n = num(v); return n !== null && Number.isInteger(n) && n >= 0 && n <= 150 ? n : DEFAULT_ECC }
export const cleanSetup = (v: unknown): string => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, SETUP_MAX) : '')

/** A routine slot as the trainer's Solo reads one (solo-plan.ts soloSteps) plus the check's own tag. */
export interface CheckSlot {
  id: string
  sets: number
  reps: number
  side?: true
  vitruvian: { mode: 'echo', reps: number, echoLevel: string, eccentricPct: number }
  sc: { i: number, role: CheckRole }
}

/**
 * The check as a routine the trainer runs in Solo: per move a warm-up slot (2 sets of 5 at the
 * easiest level) and a test slot (1 set of 3 at the chosen level). A one-sided slot is marked
 * `side: true`, so Solo runs Left then Right for each set. Nothing is saved to the routines.
 */
export function checkRoutine(moves: readonly CheckMove[], opts: { level?: unknown, ecc?: unknown, name?: string } = {}): { id: string, name: string, ex: CheckSlot[] } {
  const level = cleanLevel(opts.level)
  const ecc = cleanEcc(opts.ecc)
  const ex: CheckSlot[] = []
  moves.slice(0, MAX_MOVES).forEach((m, i) => {
    const side = m.oneSided ? { side: true as const } : {}
    ex.push({ id: String(m.exId), sets: WARMUP_SETS, reps: WARMUP_REPS, ...side, vitruvian: { mode: 'echo', reps: WARMUP_REPS, echoLevel: WARMUP_LEVEL, eccentricPct: ecc }, sc: { i, role: 'w' } })
    ex.push({ id: String(m.exId), sets: 1, reps: TEST_REPS, ...side, vitruvian: { mode: 'echo', reps: TEST_REPS, echoLevel: level, eccentricPct: ecc }, sc: { i, role: 't' } })
  })
  return { id: CHECK_ROUTINE_ID, name: opts.name || 'Strength check', ex }
}

/** How many sets go on the machine: warm-ups and tests, each side counted. */
export function machineSets(moves: readonly CheckMove[]): number {
  return moves.slice(0, MAX_MOVES).reduce((n, m) => n + (WARMUP_SETS + 1) * (m.oneSided ? 2 : 1), 0)
}

/** A new check id: the day and a short random part. */
export const newCheckId = (now = Date.now(), rnd = Math.random): string => `sc${now.toString(36)}${Math.floor(rnd() * 1296).toString(36).padStart(2, '0')}`

// ---------------------------------------------------------------------------------------------
// Reading the trace

/** The test reps' samples, rep by rep: after the machine's calibration reps, rep k is the samples counted k−1. */
export function repsOf(trace: readonly TraceSample[], target = TEST_REPS): TraceSample[][] {
  const clean = (Array.isArray(trace) ? trace : []).filter(s => isMap(s) && [s.t, s.a, s.b, s.la, s.lb, s.w].every(v => typeof v === 'number' && Number.isFinite(v)))
  // The calibration is over once a working rep was counted or the warm-up count reached 3; a trace
  // without warm-up counts (an old recorder) is read from its first sample.
  const reps: TraceSample[][] = []
  for (let k = 0; k < target; k++) reps.push([])
  for (const s of clean) {
    const calibrating = typeof s.wu === 'number' && s.wu < 3 && s.w === 0
    if (calibrating) continue
    const k = Math.floor(s.w)
    if (k >= 0 && k < target) reps[k]!.push(s)
  }
  return reps.filter(r => r.length >= 3)
}

type Reader = (s: TraceSample) => { p: number, f: number }

/** One rep: its lifting part (lowest position, then up to the highest), with force and position per sample. */
function lift(rep: readonly TraceSample[], pick: Reader) {
  const pts = rep.map(s => ({ t: s.t, ...pick(s) }))
  let hi = 0
  for (let i = 1; i < pts.length; i++) if (pts[i]!.p > pts[hi]!.p) hi = i
  let lo = 0
  for (let i = 1; i <= hi; i++) if (pts[i]!.p < pts[lo]!.p) lo = i
  const con = pts.slice(lo, hi + 1)
  const all = pts.map(x => x.p)
  return { con: con.length >= 2 ? con : pts, rom: Math.max(...all) - Math.min(...all) }
}

/** Force at 0, 5, … 100 % of the lift, interpolated from the samples (positions as % of this rep's travel). */
function curveOf(con: ReadonlyArray<{ p: number, f: number }>): number[] | null {
  const p0 = con[0]!.p
  const span = Math.max(...con.map(x => x.p)) - p0
  if (!(span > 0)) return null
  // Along the way up the cable can hesitate: keep only readings that are further along.
  const pts: Array<{ x: number, f: number }> = []
  let best = -Infinity
  for (const c of con) {
    const x = ((c.p - p0) / span) * 100
    if (x > best) { pts.push({ x, f: c.f }); best = x }
  }
  if (pts.length < 2) return null
  const out: number[] = []
  for (let k = 0; k < CURVE_POINTS; k++) {
    const x = (k * 100) / (CURVE_POINTS - 1)
    let j = pts.findIndex(q => q.x >= x)
    if (j <= 0) { out.push(j === 0 ? pts[0]!.f : pts[pts.length - 1]!.f); continue }
    const a = pts[j - 1]!, b = pts[j]!
    out.push(a.f + ((b.f - a.f) * (x - a.x)) / (b.x - a.x || 1))
  }
  return out
}

/** The fastest speed on the way up, position units a second, over two-reading spans (~10 readings a second). */
function speedOf(con: ReadonlyArray<{ t: number, p: number }>): number {
  let best = 0
  for (let i = 0; i + 1 < con.length; i++) {
    const a = con[i]!, b = con[Math.min(con.length - 1, i + 2)]!
    const dt = (b.t - a.t) / 1000
    if (dt > 0) best = Math.max(best, (b.p - a.p) / dt)
  }
  return best
}

/** One side's (or both cables') numbers from the test reps, read through `pick`; null with no usable rep. */
export function metricsOf(reps: readonly (readonly TraceSample[])[], pick: Reader): SideMetrics | null {
  const per = reps.map(rep => {
    const { con, rom } = lift(rep, pick)
    const fs = con.map(c => c.f)
    return { peak: Math.max(...fs), mean: fs.reduce((x, y) => x + y, 0) / fs.length, rom, spd: speedOf(con), curve: curveOf(con) }
  }).filter(x => x.rom > 0 && Number.isFinite(x.peak))
  if (!per.length) return null
  const curves = per.map(x => x.curve).filter((c): c is number[] => !!c)
  const curve = curves.length ? Array.from({ length: CURVE_POINTS }, (_, k) => r1(curves.reduce((s, c) => s + c[k]!, 0) / curves.length)) : []
  return {
    peak: r1(Math.max(...per.map(x => x.peak))),
    mean: r1(per.reduce((s, x) => s + x.mean, 0) / per.length),
    rom: r0(per.reduce((s, x) => s + x.rom, 0) / per.length),
    spd: r0(Math.max(...per.map(x => x.spd))),
    curve,
    reps: per.length,
  }
}

const cableA: Reader = s => ({ p: s.a, f: s.la })
const cableB: Reader = s => ({ p: s.b, f: s.lb })
const bothCables: Reader = s => ({ p: (s.a + s.b) / 2, f: s.la + s.lb })

/** The cable that travelled more over the test reps: the one doing the work in a one-sided move. */
export function workingCable(reps: readonly (readonly TraceSample[])[]): 'a' | 'b' {
  const travel = (k: 'a' | 'b') => reps.reduce((s, rep) => { const ps = rep.map(x => x[k]); return s + (ps.length ? Math.max(...ps) - Math.min(...ps) : 0) }, 0)
  return travel('b') > travel('a') ? 'b' : 'a'
}

/**
 * A test set's summary from its trace. One-sided: the working cable's numbers. Two-sided: both
 * cables added, and each cable on its own (`cab`). Null when no test rep could be read.
 */
export function analyseSet(trace: readonly TraceSample[], opts: { oneSided: boolean }): { m: SideMetrics, cab?: { L: SideMetrics, R: SideMetrics } } | null {
  const reps = repsOf(trace)
  if (!reps.length) return null
  if (opts.oneSided) {
    const m = metricsOf(reps, workingCable(reps) === 'b' ? cableB : cableA)
    return m ? { m } : null
  }
  const m = metricsOf(reps, bothCables)
  if (!m) return null
  const L = metricsOf(reps, cableA), R = metricsOf(reps, cableB)
  return L && R ? { m, cab: { L, R } } : { m }
}

/** The `sc` for a set of the check: the tag, and for a test set its numbers. */
export function checkRowOf(tag: { id: string, i: number, role: CheckRole, lvl: unknown, ecc: unknown, sd?: Side | null, setup?: unknown }, trace: readonly TraceSample[] | null, oneSided: boolean): CheckRow {
  const row: CheckRow = { id: String(tag.id), i: Math.max(0, Math.floor(Number(tag.i) || 0)), role: tag.role === 't' ? 't' : 'w', lvl: tag.role === 't' ? cleanLevel(tag.lvl) : WARMUP_LEVEL, ecc: cleanEcc(tag.ecc) }
  if (tag.sd === 'L' || tag.sd === 'R') row.sd = tag.sd
  if (row.role !== 't') return row
  const setup = cleanSetup(tag.setup)
  if (setup) row.setup = setup
  const a = trace ? analyseSet(trace, { oneSided }) : null
  if (a) { row.m = a.m; if (a.cab) row.cab = a.cab }
  return row
}

/**
 * The rows of a logged workout (as the trainer files it: { entries: [{ sets }] }) marked with the
 * check's tag: `sc`, and a warm-up set as a warm-up (`phase`), so Progress's lifts and records leave
 * it out. Mutates and returns the workout.
 */
export function markCheck<W extends { entries?: Array<{ sets?: object[] }> }>(workout: W, sc: CheckRow | null | undefined): W {
  if (!workout || !sc) return workout
  for (const e of workout.entries ?? []) e.sets = (e.sets ?? []).map(row => ({ ...row, sc, ...(sc.role === 'w' ? { phase: 'warmup' } : {}) }))
  return workout
}

// ---------------------------------------------------------------------------------------------
// The checks, read back from wherever the sets are kept

export interface CheckMoveResult {
  i: number
  exId: string
  oneSided: boolean
  lvl: string
  ecc: number
  setup: string
  /** One-sided: each side's numbers. Two-sided: each cable's. */
  L: SideMetrics | null
  R: SideMetrics | null
  /** Two-sided: both cables added. */
  both: SideMetrics | null
}

export interface Check { id: string, d: string, at: number, moves: CheckMoveResult[] }

const cleanMetrics = (v: unknown): SideMetrics | null => {
  if (!isMap(v)) return null
  const peak = num(v.peak), mean = num(v.mean)
  if (peak === null || mean === null || peak < 0) return null
  const curve = Array.isArray(v.curve) ? v.curve.map(x => num(x)).filter((x): x is number => x !== null) : []
  return { peak, mean, rom: num(v.rom) ?? 0, spd: num(v.spd) ?? 0, curve: curve.length === CURVE_POINTS ? curve : [], reps: num(v.reps) ?? 0 }
}

/**
 * Every check in a list of workouts or kept days ({ d, start?, entries: [{ id, sets }] }: your own
 * S.workouts, S.active, a client's S.coachLog days, a member's projected workouts), oldest first.
 * Only the test sets with numbers count; a check whose sets span two workouts is one check.
 */
export function checksOf(...lists: unknown[]): Check[] {
  const byId = new Map<string, Check>()
  for (const list of lists) {
    for (const w of Array.isArray(list) ? list : []) {
      if (!isMap(w) || typeof w.d !== 'string' || !Array.isArray(w.entries)) continue
      for (const e of w.entries) {
        if (!isMap(e) || e.id == null || !Array.isArray(e.sets)) continue
        for (const s of e.sets) {
          if (!isMap(s) || !isMap(s.sc) || s.sc.role !== 't' || typeof s.sc.id !== 'string') continue
          const sc = s.sc
          const m = cleanMetrics(sc.m)
          if (!m) continue
          const pos = (v: unknown) => { const n = num(v); return n !== null && n > 0 ? n : null }
          const at = pos(s.at) ?? pos(w.start) ?? Date.parse(w.d + 'T12:00:00')
          let c = byId.get(sc.id as string)
          if (!c) { c = { id: sc.id as string, d: w.d, at, moves: [] }; byId.set(c.id, c) }
          c.at = Math.min(c.at, at)
          if (w.d < c.d) c.d = w.d
          const i = Math.max(0, Math.floor(num(sc.i) ?? 0))
          const sd = sc.sd === 'L' || sc.sd === 'R' ? sc.sd : null
          let mv = c.moves.find(x => x.i === i && x.exId === String(e.id))
          if (!mv) {
            mv = { i, exId: String(e.id), oneSided: !!sd, lvl: cleanLevel(sc.lvl), ecc: cleanEcc(sc.ecc), setup: cleanSetup(sc.setup), L: null, R: null, both: null }
            c.moves.push(mv)
          }
          if (sd) { mv.oneSided = true; mv[sd] = m }
          else {
            mv.both = m
            const cab = isMap(sc.cab) ? sc.cab : null
            mv.L = cleanMetrics(cab?.L); mv.R = cleanMetrics(cab?.R)
          }
          if (!mv.setup) mv.setup = cleanSetup(sc.setup)
        }
      }
    }
  }
  const out = [...byId.values()]
  for (const c of out) c.moves.sort((a, b) => a.i - b.i)
  return out.sort((a, b) => a.at - b.at)
}

// ---------------------------------------------------------------------------------------------
// What the numbers say

/** Left against right by peak force: the gap as a % of the stronger side, which side is weaker, and the flag. */
export function lrDiff(L: SideMetrics | null, R: SideMetrics | null): { pct: number, weaker: Side | null, flag: boolean } | null {
  if (!L || !R) return null
  const strong = Math.max(L.peak, R.peak)
  if (!(strong > 0)) return null
  const pct = r1(((strong - Math.min(L.peak, R.peak)) / strong) * 100)
  return { pct, weaker: L.peak === R.peak ? null : L.peak < R.peak ? 'L' : 'R', flag: pct >= FLAG_PCT }
}

/** What must match for two checks' move to be compared: the exercise, sides, level and eccentric %. */
export const moveKey = (m: Pick2) => `${m.exId}|${m.oneSided ? 1 : 0}|${m.lvl}|${m.ecc}`
type Pick2 = Pick<CheckMoveResult, 'exId' | 'oneSided' | 'lvl' | 'ecc'>

const pctChange = (now: number, was: number): number | null => (was > 0 ? r1(((now - was) / was) * 100) : null)
const sideChange = (now: SideMetrics | null, was: SideMetrics | null) => (now && was ? { peak: pctChange(now.peak, was.peak), mean: pctChange(now.mean, was.mean) } : null)

export interface MoveChange {
  /** The earlier check this move is compared with. */
  from: { id: string, d: string }
  /** That move ran with another level, eccentric % or sides: no percentages. */
  differentSetup: boolean
  L: { peak: number | null, mean: number | null } | null
  R: { peak: number | null, mean: number | null } | null
  both: { peak: number | null, mean: number | null } | null
}

/**
 * Each move of `cur` against the same move in the latest earlier check that has it. The same level,
 * eccentric % and sides: the change in peak and mean force, %. Otherwise `differentSetup`.
 */
export function compareCheck(cur: Check, checks: readonly Check[]): Array<MoveChange | null> {
  const earlier = checks.filter(c => c.id !== cur.id && c.at < cur.at)
  return cur.moves.map(mv => {
    for (let k = earlier.length - 1; k >= 0; k--) {
      const prev = earlier[k]!.moves.find(x => x.exId === mv.exId)
      if (!prev) continue
      const from = { id: earlier[k]!.id, d: earlier[k]!.d }
      if (moveKey(prev) !== moveKey(mv)) return { from, differentSetup: true, L: null, R: null, both: null }
      return { from, differentSetup: false, L: sideChange(mv.L, prev.L), R: sideChange(mv.R, prev.R), both: sideChange(mv.both, prev.both) }
    }
    return null
  })
}

/** What the next check starts from: the last one's moves, level, eccentric % and setup notes; else the defaults. */
export function nextSetup(checks: readonly Check[]): { moves: CheckMove[], level: string, ecc: number, notes: Record<string, string> } {
  const last = checks[checks.length - 1]
  if (!last || !last.moves.length) return { moves: DEFAULT_MOVES.map(m => ({ ...m })), level: DEFAULT_LEVEL, ecc: DEFAULT_ECC, notes: {} }
  const notes: Record<string, string> = {}
  for (const m of last.moves) if (m.setup) notes[m.exId] = m.setup
  return { moves: last.moves.map(m => ({ exId: m.exId, oneSided: m.oneSided })), level: last.moves[0]!.lvl, ecc: last.moves[0]!.ecc, notes }
}

// ---------------------------------------------------------------------------------------------
// The baseline suggestion for someone new

export const BASELINE_DISMISS_KEY = 'mjh_strength_baseline_dismissed_v1'
/** At most this many workouts logged still counts as new. */
export const NEW_MEMBER_WORKOUTS = 2

/** Whether to suggest a baseline check: new (2 workouts or fewer), no check yet, not dismissed on this device. */
export function suggestBaseline(S: { workouts?: unknown, active?: unknown } | null | undefined, store: Pick<Storage, 'getItem'> | null | undefined = globalThis.localStorage): boolean {
  try { if (store?.getItem(BASELINE_DISMISS_KEY)) return false } catch { /* not kept: ask */ }
  const list = Array.isArray(S?.workouts) ? S.workouts : []
  if (list.length > NEW_MEMBER_WORKOUTS) return false
  return checksOf(list, S?.active ? [S.active] : []).length === 0
}

export function dismissBaseline(store: Pick<Storage, 'setItem'> | null | undefined = globalThis.localStorage, now = Date.now()): void {
  try { store?.setItem(BASELINE_DISMISS_KEY, String(now)) } catch { /* shown again next time */ }
}
