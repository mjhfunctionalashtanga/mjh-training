// The shared circuit clock of a together session (phase 1b, docs/dev/partner-session.md "The shared
// clock"). One clock a session, on the server (api/together.js): the plan's steps, which step it
// started from (`idx`), when (`anchor`, server ms) or how far in it is held (`paused`). Every device
// works out the same countdown from it with its own estimate of the server's time, so nothing goes
// every second and a dropped connection keeps counting from the last clock it had.
//
// DISPLAY ONLY. Imports nothing from lib/vitruvian (gate.test.js, together.test.js) and is handed no
// machine or rotation: a step ending changes words on a screen, never who lifts, the turn or a
// weight. Lifters still press Start (or say it) themselves.
import { stepAt, nextWorkAfter, stepCount } from './circuit.js'

export type StepKind = 'prep' | 'work' | 'rest'
/** One step: `sec` null counts up until the host taps Skip. `name` and `next` are display words. */
export interface ClockStep { k: StepKind, sec: number | null, m: number, r: number, name: string, next: string }
export interface Clock { segs: ClockStep[], idx: number, anchor: number, paused: number | null, part?: number, parts?: number }

/** Where the clock is at server time `t` (ms): the same walk as api/together.js clockPos. */
export function clockPos(c: Clock, t: number): { i: number, into: number, done: boolean } {
  let i = c.idx
  let into = c.paused !== null ? c.paused : Math.max(0, t - c.anchor)
  while (i < c.segs.length) {
    const sec = (c.segs[i] as ClockStep).sec
    if (sec === null || into < sec * 1000) return { i, into, done: false }
    into -= sec * 1000
    i += 1
  }
  return { i: c.segs.length, into: 0, done: true }
}

/** What a screen shows of the clock at server time `t`. `leftMs` null: an open step (count up). */
export interface ClockNow { i: number, step: ClockStep | null, leftMs: number | null, intoMs: number, done: boolean, paused: boolean }
export function clockNow(c: Clock | null | undefined, t: number): ClockNow | null {
  if (!c || !Array.isArray(c.segs) || !c.segs.length) return null
  const p = clockPos(c, t)
  const step = p.done ? null : c.segs[p.i] ?? null
  return {
    i: p.i, step, intoMs: p.into, done: p.done, paused: c.paused !== null,
    leftMs: step && step.sec !== null ? Math.max(0, step.sec * 1000 - p.into) : null,
  }
}
/** The server time the step running now ends, or null (open, paused, done). */
export function stepEndsAt(c: Clock | null | undefined, t: number): number | null {
  const n = clockNow(c, t)
  if (!n || n.done || n.paused || n.leftMs === null) return null
  return t + n.leftMs
}

/** "0:45", "12:03". */
export const fmtClock = (ms: number): string => {
  const s = Math.max(0, Math.ceil(ms / 1000))
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`
}

// ---------------------------------------------------------------------------------------------
// The server's time on this device: from each answer's `now`, written just before the answer left.
// `now − received` is never more than the true offset (the answer took some time to arrive), so the
// largest of the last few is the best estimate; a long poll held on the server does not change it.

export function createOffset(o: { window?: number, local?: () => number } = {}) {
  const size = o.window ?? 8
  const local = o.local ?? (() => Date.now())
  const samples: number[] = []
  let best = 0
  return {
    /** One answer's `now`, when it arrived (`at`, this device's ms; default now). */
    sample(serverNow: unknown, at: number = local()) {
      if (typeof serverNow !== 'number' || !Number.isFinite(serverNow)) return
      samples.push(serverNow - at)
      if (samples.length > size) samples.shift()
      best = Math.max(...samples)
    },
    /** Server ms minus this device's ms (0 until the first answer). */
    get offset() { return best },
    /** The server's time now, as best this device knows it. */
    now() { return local() + best },
    get known() { return samples.length > 0 },
  }
}
export type Offset = ReturnType<typeof createOffset>

// ---------------------------------------------------------------------------------------------
// The plan: the host's Group circuit as steps (lib/circuit.js stepAt, the workout's circuit clock).

type T = (s: string, ...a: Array<string | number>) => string
export interface PlanStation { name: string, sec?: number }

/**
 * The class circuit's steps for the clock: `cfg` is the group's circuit (cleanCircuit), `stations`
 * its slots in order with their names (a timed slot's own `sec`). Reps stations on a plain circuit
 * have no length: those steps count up until the host's Skip (null `sec`). Empty: no plan.
 */
export function clockSegments(cfg: unknown, stations: PlanStation[], t: T): ClockStep[] {
  if (!cfg || !stations.length) return []
  const st = stations.map(s => (s.sec && s.sec > 0 ? { mode: 'time', sec: s.sec } : { mode: 'reps', sec: 0 }))
  const label = (m: number) => t('Station {0} · {1}', m + 1, stations[m]?.name || '')
  const count = stepCount(cfg, st.length, st)
  if (!Number.isFinite(count)) return [] // an AMRAP has no end: not a class clock
  const n = Math.min(400, count)
  const out: ClockStep[] = []
  for (let i = 0; i < n; i++) {
    const s = stepAt(cfg, st, i) as { k: StepKind, m: number, r: number, sec: number | null } | null
    if (!s) break
    const nx = nextWorkAfter(cfg, st, i) as { m: number } | null
    const name = s.k === 'prep' ? t('Get ready') : s.k === 'rest' ? t('Rest') : label(s.m)
    out.push({ k: s.k, sec: s.sec && s.sec > 0 ? Math.round(s.sec) : null, m: s.m, r: s.r, name, next: nx ? label(nx.m) : '' })
  }
  return out
}

// ---------------------------------------------------------------------------------------------
// The TV's clock part: strings and one end time (this device's ms, to the second, so a new estimate
// of the offset does not re-push the TV). The TV counts down to it by itself.

export interface TvClock {
  /** The step's words: "Station 2 · Bench" (or Get ready, Rest). */
  line: string
  /** "next: Station 3 · Row", or "". */
  next: string
  phase: StepKind | 'done'
  /** What to show when the TV cannot count by itself (paused, open, done): "0:42", "Paused". */
  big: string
  /** This device's ms when the step ends (the TV counts down to it); 0 when it does not count down. */
  endsAt: number
  /** This device's ms when an open step began (the TV counts up from it); 0 otherwise. */
  upFrom: number
  paused: boolean
  round: string
}

export function tvClock(c: Clock | null | undefined, off: { offset: number }, serverNow: number, t: T): TvClock | null {
  const n = clockNow(c, serverNow)
  if (!c || !n) return null
  const toLocal = (ms: number) => Math.round((ms - off.offset) / 1000) * 1000
  if (n.done) return { line: t('Circuit done'), next: '', phase: 'done', big: '0:00', endsAt: 0, upFrom: 0, paused: false, round: '' }
  const step = n.step as ClockStep
  const rounds = Math.max(...c.segs.map(s => s.r)) + 1
  return {
    line: step.name,
    next: step.next ? t('next: {0}', step.next) : '',
    phase: step.k,
    big: n.paused ? (n.leftMs !== null ? fmtClock(n.leftMs) : fmtClock(n.intoMs)) : n.leftMs !== null ? fmtClock(n.leftMs) : fmtClock(n.intoMs),
    endsAt: !n.paused && n.leftMs !== null ? toLocal(serverNow + n.leftMs) : 0,
    upFrom: !n.paused && n.leftMs === null ? toLocal(serverNow - n.intoMs) : 0,
    paused: n.paused,
    round: step.k === 'prep' ? '' : t('Round {0} of {1}', Math.min(step.r + 1, rounds), rounds),
  }
}
