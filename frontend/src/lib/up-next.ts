// The Vitruvian trainer's "Up next" card (MJH Training fork, owner 2026-12-18; docs/dev/vitruvian.md
// "Up next"): before each exercise and between circuits, what comes next and how it runs. Pure: the
// plan line, the mode's one-line explainer, the rest clock (each person's own when training
// together), the spoken intro and the setting that turns it on. The screen
// (views/VitruvianTrainer.jsx, components/UpNextCard.jsx) reads the plan's numbers through the
// machine door and hands them in; nothing here touches the machine or starts a set.
import { t } from './i18n.js'
import { circuitLine, fmtClock } from './circuit-copy.js'

// ---------------------------------------------------------------------------------------------
// The modes, in one plain line each (owner 2026-12-18: "Echo is an isokinetic dynamic, old school
// is like barbell, TUT, Pump too is isokinetic but more variable with a preset max").

const EXPLAIN: Record<string, () => string> = {
  oldSchool: () => t('Like a barbell: the same weight all the way up and down.'),
  echo: () => t('Isokinetic: the machine holds the speed and matches your effort. No set weight.'),
  tut: () => t('Isokinetic, up to the weight you preset. Slow, long time under tension.'),
  pump: () => t('Isokinetic, up to the weight you preset. Quick, continuous reps.'),
  eccentricOnly: () => t('The load is on the way down only.'),
}
/** The mode's one-line explainer, or '' for a mode it does not know. */
export const modeExplainer = (mode: unknown): string => (typeof mode === 'string' && EXPLAIN[mode] ? EXPLAIN[mode]() : '')
/** TUT and Pump carry a preset maximum, not a fixed weight ("Up to 20 kg per cable"). */
export const weightIsMax = (mode: unknown): boolean => mode === 'tut' || mode === 'pump'

// ---------------------------------------------------------------------------------------------
// The plan line: "Straight sets · 3 × 8 · Rest 1:30 · About 6 min".

export interface CircuitCfg { mode: string, rounds?: number, cap?: number, every?: number, count?: number, work?: number, rest?: number, program?: string }
export interface PartPlan {
  /** 'straight': sets of one exercise; 'superset': a machine superset's set; 'circuit': a clock group; 'stations': nothing on the machine. */
  kind: 'straight' | 'superset' | 'circuit' | 'stations'
  /** Sets (straight) or rounds (a circuit) each person does. */
  sets: number
  reps: number
  /** A timed exercise's seconds (0 for reps). */
  sec: number
  /** Rest after each set (straight), or after each round of a circuit. */
  restSec: number
  /** The circuit's own config (lib/circuit.js cleanCircuit) for a circuit or a stations-only clock group. */
  circuit?: CircuitCfg | null
  /** Other stations in the part (a circuit's). */
  stations?: number
  /** People taking turns on the machine. */
  people?: number
}

/** One set's seconds on the machine: the 3 form-check reps and the working reps at about 3.5 s each, or its time. */
export const setSeconds = (reps: number, sec: number): number => (sec > 0 ? sec : Math.round((Math.max(1, reps || 0) + 3) * 3.5))
/** A station off the machine, for the estimate. */
const STATION_SEC = 45

/** The part's length in seconds, roughly: turns overlap a person's rest. */
export function partSeconds(p: PartPlan): number {
  const people = Math.max(1, p.people || 1)
  const sets = Math.max(1, p.sets || 1)
  const one = setSeconds(p.reps, p.sec)
  const rest = Math.max(0, p.restSec || 0)
  const c = p.circuit
  if (c?.mode === 'amrap' && c.cap) return c.cap
  if (c?.mode === 'emom' && c.every && c.count) return c.every * c.count
  if (p.kind === 'circuit' || p.kind === 'stations') {
    const stations = Math.max(0, p.stations || 0)
    const machine = p.kind === 'circuit' ? one * people : 0
    return sets * (machine + stations * STATION_SEC) + (sets - 1) * rest
  }
  const round = Math.max(people * one, one + rest)
  return sets * round - Math.max(0, round - people * one)
}

/** "3 × 8", "3 × 45 s", "8 reps". */
export function setsText(sets: number, reps: number, sec: number): string {
  if (sec > 0) return sets > 1 ? t('{0} × {1} s', sets, sec) : t('{0} s', sec)
  if (reps > 0) return sets > 1 ? t('{0} × {1}', sets, reps) : t('{0} reps', reps)
  return ''
}

/** The plan in one line: the format, sets × reps (or time), the rest and the part's length. */
export function planLine(p: PartPlan): string {
  const c = p.circuit
  const format = c ? circuitLine(c) : p.kind === 'superset' ? t('Superset') : p.kind === 'straight' ? t('Straight sets') : ''
  const amount = c && c.mode !== 'circuit' ? '' : p.kind === 'circuit' || p.kind === 'stations' ? '' : setsText(p.sets, p.reps, p.sec)
  const rest = p.restSec > 0 ? t('Rest {0}', fmtClock(p.restSec)) : ''
  const min = Math.max(1, Math.round(partSeconds(p) / 60))
  return [format, amount, rest, t('About {0} min', min)].filter(Boolean).join(' · ')
}

// ---------------------------------------------------------------------------------------------
// The rest clock: green while resting, amber ("Rest's up") at 0:00 for 15 s, then red ("Too
// long"). The same stages and colours as Quick's rest timer (lib/vitruvian/quick-rest.ts restView,
// which only takes Quick's four lengths; up-next.test.js checks the two agree), for any length.

export type RestStage = 'rest' | 'up' | 'over'
export const REST_UP_SEC = 15
export const REST_COLORS: Readonly<Record<RestStage, string>> = Object.freeze({ rest: '#30d158', up: '#ff9f0a', over: '#ff453a' })
const REST_WORDS: Record<RestStage, () => string> = { rest: () => t('Rest'), up: () => t('Rest’s up'), over: () => t('Too long') }
export interface RestClock { stage: RestStage, text: string, label: string, color: string, sec: number }

/** A rest of `lenSec` begun at `from` (ms), at `now`: "1:23" counting down, "0:00", then "+0:15". */
export function restClock(from: number, lenSec: number, now: number): RestClock {
  const len = Math.max(0, Math.round(Number(lenSec) || 0))
  const leftMs = from + len * 1000 - now
  if (leftMs > 0) {
    const left = Math.ceil(leftMs / 1000)
    return { stage: 'rest', text: fmtClock(left), label: REST_WORDS.rest(), color: REST_COLORS.rest, sec: left }
  }
  const over = Math.floor(-leftMs / 1000)
  const stage: RestStage = over < REST_UP_SEC ? 'up' : 'over'
  return { stage, text: over === 0 ? fmtClock(0) : `+${fmtClock(over)}`, label: REST_WORDS[stage](), color: REST_COLORS[stage], sec: over === 0 ? 0 : -over }
}

// ---------------------------------------------------------------------------------------------
// Each person's own rest (owner 2026-12-18: "they have 1 minute after they get off the machine,
// you have one minute when you get off the machine"): who rested since when, for how long.

export interface PersonRest { from: number, len: number }
export type Rests = Readonly<Record<string, PersonRest>>

/** `id` got off the machine at `at` and rests `lenSec`. */
export const restStarted = (rests: Rests, id: string, at: number, lenSec: number): Rests =>
  ({ ...rests, [id]: { from: at, len: Math.max(0, Math.round(Number(lenSec) || 0)) } })
/** `id` is on the machine again: their rest is over. */
export const restEnded = (rests: Rests, id: string): Rests => {
  if (!(id in rests)) return rests
  const { [id]: _gone, ...rest } = rests
  return rest
}
/** Whole seconds `id` still has to rest at `now` (0 when rested, or never on yet). */
export const restLeftOf = (rests: Rests, id: string, now: number): number => {
  const r = rests[id]
  return r ? Math.max(0, Math.ceil((r.from + r.len * 1000 - now) / 1000)) : 0
}
/** `id`'s rest clock at `now`, or null when they have none. */
export const restClockOf = (rests: Rests, id: string, now: number): RestClock | null => {
  const r = rests[id]
  return r ? restClock(r.from, r.len, now) : null
}
/** "Sam · ready in 0:20", or "Sam · ready". */
export const readyLine = (name: string, left: number): string =>
  (left > 0 ? t('{0} · ready in {1}', name, fmtClock(left)) : t('{0} · ready', name))

// ---------------------------------------------------------------------------------------------
// Said aloud: "Next: goblet squat. TUT, 3 sets of 8, 90 seconds rest. Hold the handle at your chest."

export interface Intro { name: string, mode?: string, sets?: number, reps?: number, sec?: number, restSec?: number, cues?: string[] }
const restWords = (sec: number): string => (sec < 120 ? t('{0} seconds rest', sec) : t('{0} minutes rest', Math.round(sec / 30) / 2))
export function introText(p: Intro): string {
  const sets = Math.max(0, p.sets || 0)
  const amount = sets > 1 && (p.sec || 0) > 0 ? t('{0} sets of {1} seconds', sets, p.sec) : sets > 1 && (p.reps || 0) > 0 ? t('{0} sets of {1}', sets, p.reps) : ''
  const plan = [p.mode || '', amount, (p.restSec || 0) > 0 ? restWords(p.restSec as number) : ''].filter(Boolean).join(', ')
  const cues = (p.cues || []).slice(0, 3).map(c => c.replace(/[.!?。！？]+$/u, '')).filter(Boolean)
  return [t('Next: {0}', p.name), plan, ...cues].filter(Boolean).map(s => s.replace(/[.]+$/, '')).join('. ') + '.'
}

/**
 * Whether the trainer says what is next: S.vitSpeakUpNext as set, else ON when the rep sounds are
 * Voice (the trainer already speaks then), else OFF. One plain synced setting, like the cues.
 */
export function speakUpNextOf(S: { vitSpeakUpNext?: unknown, vitRepSounds?: unknown } | null | undefined): boolean {
  const v = S?.vitSpeakUpNext
  if (typeof v === 'boolean') return v
  return S?.vitRepSounds === 'voice'
}
