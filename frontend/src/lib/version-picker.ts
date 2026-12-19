// How to train a day (MJH Training fork, owner 2026-12-18): two rows for a program's step.
//   How?   Sets · Supersets · Circuits (AMRAP · EMOM · Timed) · Free reign
//   With?  No equipment · Vitruvian only · My presets (your own kit: the step's saved versions)
// A choice resolves to a saved version of the step that is both, or to a request for one to be
// built: the engine behind PlanSheets' setPickForMe, buildVariant({ how, with, step, base }).
// Free reign is no version at all (an open session). Pure.
//
// What a saved version is, from its blocks: How — a timed block is the circuit it holds (AMRAP;
// EMOM; work/rest intervals such as 40/20 → Timed; rounds on the clock count as AMRAP), a
// superset → Supersets, else Sets. With — every slot on the machine → Vitruvian only, body weight
// only → No equipment, else your presets.
//
// A version swapped for today only comes back once the day is over and the step was not trained
// with it (settleProgram).
import { todayISO } from './format.js'
import { blocksOf, isMachineSlot, estimateMinutes } from './routine-tags.js'
import { programmeById, isStepProgramme } from './programmes.js'
import { inferEquipment } from './routine-meta.ts'
import { chooseVersion, runningProgram, stepStates, type PState, type Step, type StepProgram, type Version } from './step-programs.ts'

export const HOW = ['sets', 'superset', 'circuit', 'free'] as const
export const CIRCUITS = ['amrap', 'emom', 'timed'] as const
export const WITH = ['none', 'vitruvian', 'presets'] as const
export type How = typeof HOW[number]
export type Circuit = typeof CIRCUITS[number]
export type With = typeof WITH[number]
/** The Duration row, in minutes. */
export const DURATIONS = [15, 20, 30, 45, 60] as const
/** How a saved version trains, and what the engine is asked to build. */
export type Kind = 'sets' | 'superset' | Circuit
/** The engine's contract: buildVariant({ how, with }). */
export type BuildHow = Kind | 'free'

type Routine = { id: string; name?: unknown; ex?: unknown; [key: string]: unknown }
type ExLookup = Parameters<typeof inferEquipment>[1]
const isMap = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v)
const progs = (s: PState) => (isMap(s.programmes) ? s.programmes : {}) as Record<string, Record<string, unknown>>
const isCircuit = (k: unknown): k is Circuit => (CIRCUITS as readonly unknown[]).includes(k)

/** How a routine trains, from its blocks. */
export function kindOf(rt: Routine | null | undefined): Kind {
  // A built one says what it was built as (lib/pick-for-me.ts continuity).
  const said = isMap(rt?.continuity) ? rt.continuity.how : null
  if (said === 'sets' || said === 'superset' || isCircuit(said)) return said
  const blocks = blocksOf(rt) as { sg: unknown; clock: { mode?: string } | null; slots: unknown[] }[]
  const clocks = blocks.map(b => b.clock?.mode).filter((m): m is string => !!m)
  if (clocks.includes('amrap')) return 'amrap'
  if (clocks.includes('emom')) return 'emom'
  if (clocks.includes('intervals')) return 'timed'
  if (clocks.includes('circuit')) return 'amrap'
  if (blocks.some(b => b.sg && b.slots.length > 1)) return 'superset'
  return 'sets'
}

/** What a routine is done with: the machine only, nothing, or your own kit. */
export function withOf(rt: Routine | null | undefined, exInfo?: ExLookup): With {
  const said = isMap(rt?.continuity) ? rt.continuity.with : null
  if ((WITH as readonly unknown[]).includes(said)) return said as With
  const slots = (blocksOf(rt) as { slots: unknown[] }[]).flatMap(b => b.slots)
  if (slots.length && slots.every(isMachineSlot)) return 'vitruvian'
  if (rt && slots.length && inferEquipment(rt, exInfo) === 'bodyweight') return 'none'
  return 'presets'
}

export interface Classified { version: Version; kind: Kind; with: With }

/** A step's saved versions, each with how and with what (a version whose routine is gone left out). */
export function classify(step: Step, routines: Routine[], exInfo?: ExLookup): Classified[] {
  const out: Classified[] = []
  for (const v of step.versions) {
    const rt = routines.find(r => r && r.id === v.routineId)
    if (rt) out.push({ version: v, kind: kindOf(rt), with: withOf(rt, exInfo) })
  }
  return out
}

/** The version a build starts from (the day's exercises with your usual kit): the studio one, else the plain one, else the first. */
export function baseOf(step: Step, routines: Routine[]): Version | null {
  const there = step.versions.filter(v => routines.some(r => r && r.id === v.routineId))
  return there.find(v => v.label.toLowerCase() === 'studio') ?? there.find(v => v.label === '') ?? there[0] ?? null
}

/**
 * A choice on the rows; `preset` names one of your presets when several fit; `minutes` is the
 * Duration chip (left out: any length, the day as written).
 */
export interface Choice { how: How; circuit?: Circuit; with: With; preset?: string; minutes?: number; bar?: boolean }
export type Resolved =
  | { kind: 'saved'; version: Version }
  | { kind: 'free'; minutes?: number }
  | { kind: 'build'; request: { how: Kind; with: With; minutes?: number; step: Step; base: Version | null }; closest: Version | null }

/** The Duration chip nearest a length in minutes (the shorter one on a tie). */
export function nearestDuration(min: number): number {
  return DURATIONS.reduce((b, d) => (Math.abs(d - min) < Math.abs(b - min) ? d : b), DURATIONS[0] as number)
}
/** A routine's Duration chip, from its estimated length. */
export const durationOf = (rt: Routine | null | undefined): number => nearestDuration(estimateMinutes(rt).minutes)
const routineOf = (routines: Routine[], v: Version) => routines.find(r => r && r.id === v.routineId)
const fitsLength = (routines: Routine[], v: Version, minutes?: number) => minutes == null || durationOf(routineOf(routines, v)) === minutes

/** How a choice asks to train (a circuit by its timing); 'free' for free reign. */
export const kindOfChoice = (c: Choice): BuildHow => (c.how === 'free' ? 'free' : c.how === 'circuit' ? (c.circuit ?? 'amrap') : c.how)

/** The saved versions that fit a choice: your presets that train that way, or the machine's, or body weight's. */
export function fitting(step: Step, c: Choice, routines: Routine[], exInfo?: ExLookup): Version[] {
  const k = kindOfChoice(c)
  if (k === 'free') return []
  return classify(step, routines, exInfo).filter(x => x.kind === k && x.with === c.with).map(x => x.version)
}

/**
 * A choice for a step: the saved version that fits it (the preset named, else the studio one,
 * else the plain one, else the first), free reign, or a request to build one, with the closest
 * saved version to show meanwhile (the same kit another way, else the same way another kit, else
 * the base).
 */
export function resolve(step: Step, c: Choice, routines: Routine[], exInfo?: ExLookup): Resolved {
  const k = kindOfChoice(c)
  if (k === 'free') return c.minutes != null ? { kind: 'free', minutes: c.minutes } : { kind: 'free' }
  const fit = fitting(step, c, routines, exInfo).filter(v => fitsLength(routines, v, c.minutes))
  const hit = fit.find(v => v.routineId === c.preset) ?? fit.find(v => v.label.toLowerCase() === 'studio') ?? fit.find(v => v.label === '') ?? fit[0]
  if (hit) return { kind: 'saved', version: hit }
  const all = classify(step, routines, exInfo)
  const base = baseOf(step, routines)
  const closest = all.find(x => x.with === c.with)?.version ?? all.find(x => x.kind === k)?.version ?? base
  return { kind: 'build', request: { how: k, with: c.with, ...(c.minutes != null ? { minutes: c.minutes } : {}), step, base }, closest }
}

/** Which chips have a saved version behind them for the other row's choice (the others wear "built for you"). */
export function savedChips(step: Step, c: Choice, routines: Routine[], exInfo?: ExLookup): { how: Record<Kind, boolean>; with: Record<With, boolean>; minutes: Record<number, boolean> } {
  const all = classify(step, routines, exInfo).filter(y => fitsLength(routines, y.version, c.minutes))
  const k = kindOfChoice(c)
  const kinds: Kind[] = ['sets', 'superset', 'amrap', 'emom', 'timed']
  const both = classify(step, routines, exInfo).filter(y => k === 'free' || (y.kind === k && y.with === c.with))
  return {
    how: Object.fromEntries(kinds.map(x => [x, all.some(y => y.kind === x && y.with === c.with)])) as Record<Kind, boolean>,
    with: Object.fromEntries(WITH.map(x => [x, k === 'free' || all.some(y => y.with === x && y.kind === k)])) as Record<With, boolean>,
    minutes: Object.fromEntries(DURATIONS.map(d => [d, k === 'free' || both.some(y => durationOf(routineOf(routines, y.version)) === d)])) as Record<number, boolean>,
  }
}

/** The choice a version stands for. */
export function choiceOf(v: Version | null, routines: Routine[], exInfo?: ExLookup): Choice {
  const rt = v ? routines.find(r => r && r.id === v.routineId) : null
  if (!rt || !v) return { how: 'sets', with: 'presets' }
  const k = kindOf(rt), w = withOf(rt, exInfo)
  return { ...(isCircuit(k) ? { how: 'circuit' as const, circuit: k } : { how: k }), with: w, ...(w === 'presets' ? { preset: v.routineId } : {}) }
}

/**
 * The choice to open on: the one last made for this program, else what the version running is
 * (Sets with your presets by default). The Duration is never remembered: it is the day's own length.
 */
export function defaultChoice(p: { how?: unknown }, current: Version | null, routines: Routine[], exInfo?: ExLookup): Choice {
  const rt = current ? routineOf(routines, current) : null
  const c = openChoice(p, current, routines, exInfo)
  // A plan's own length (Build a plan, step 3) when it set one; else the day's own.
  const own = (p as { minutes?: unknown }).minutes
  if (typeof own === 'number' && (DURATIONS as readonly number[]).includes(own)) return { ...c, minutes: own }
  return rt ? { ...c, minutes: durationOf(rt) } : c
}
function openChoice(p: { how?: unknown }, current: Version | null, routines: Routine[], exInfo?: ExLookup): Choice {
  const h = p.how
  if (isMap(h) && (HOW as readonly unknown[]).includes(h.how) && (WITH as readonly unknown[]).includes(h.with)) {
    const c: Choice = { how: h.how as How, with: h.with as With, ...(h.bar === true ? { bar: true } : {}) }
    if (c.how === 'circuit') c.circuit = isCircuit(h.circuit) ? h.circuit : 'amrap'
    if (c.with === 'presets' && current) c.preset = current.routineId
    return c
  }
  return choiceOf(current, routines, exInfo)
}

/** Remembers the last choice on a program, Duration left out (inside store.update; synced with the program, per person). */
export function rememberChoice(s: PState, programId: string, c: Choice): boolean {
  if (!isStepProgramme(programmeById(s, programId))) return false
  const own = progs(s)[programId]
  const keep = { how: c.how, ...(c.how === 'circuit' ? { circuit: c.circuit ?? 'amrap' } : {}), with: c.with, ...(c.bar ? { bar: true } : {}) }
  if (!own || JSON.stringify(own.how) === JSON.stringify(keep)) return false
  s.programmes = { ...progs(s), [programId]: { ...own, how: keep } }
  return true
}

/** One line about a routine: "Kettlebells or dumbbells · 4 exercises · about 35 min" (the words passed in). */
export function detailOf(rt: Routine | null | undefined, equipmentWord: string, words: { exercises: (n: number) => string; about: (m: number) => string }): string {
  if (!rt) return ''
  const n = Array.isArray(rt.ex) ? rt.ex.filter(Boolean).length : 0
  return [equipmentWord, words.exercises(n), words.about(estimateMinutes(rt).minutes)].filter(Boolean).join(' · ')
}

/* ------------------------------- today only, then back -------------------------------- */

/**
 * Runs a step in another version for today only (inside store.update): the pass takes that
 * version (so the workout counts for the step), and the one it had comes back once the day is
 * over and the step is not done in the round running then (settleProgram).
 */
export function versionForToday(s: PState, programId: string, stepId: string, routineId: string, today = todayISO(), now = Date.now()): boolean {
  const p = programmeById(s, programId) as StepProgram | null
  if (!p || !isStepProgramme(p)) return false
  const step = p.steps.find(x => x.id === stepId)
  if (!step) return false
  // A second swap today keeps the version from before the first.
  const before = (Array.isArray(p.restore) ? p.restore as unknown[] : []).filter(isMap)
  const earlier = before.find(r => r.stepId === stepId && r.on === today)
  const back = earlier ?? { stepId, pick: step.pick ?? null, on: today }
  if (!chooseVersion(s, programId, stepId, routineId, today, now)) return false
  const own = progs(s)[programId]!
  s.programmes = { ...progs(s), [programId]: { ...own, restore: [...before.filter(r => r.stepId !== stepId), back] } }
  return true
}

/** What settleProgram would put back now, for the running program; [] when nothing. */
export function dueRestores(S: PState, today = todayISO()): { stepId: string; pick: string | null }[] {
  const r = runningProgram(S)
  const list = r && Array.isArray(r.program.restore) ? (r.program.restore as unknown[]).filter(isMap) : []
  if (!r || !list.length) return []
  const states = stepStates(S, today)
  // A day gone by, and the step not done in the round running now: done in the swap's own round,
  // it waits for the next round and goes back before it is trained there.
  return list.filter(x => typeof x.on === 'string' && x.on < today && states.find(y => y.step.id === x.stepId)?.state !== 'done')
    .map(x => ({ stepId: String(x.stepId), pick: typeof x.pick === 'string' ? x.pick : null }))
}

/** Puts back the versions swapped for a day gone by (inside store.update). Returns how many. */
export function settleProgram(s: PState, today = todayISO(), now = Date.now()): number {
  const r = runningProgram(s)
  if (!r) return 0
  const due = dueRestores(s, today)
  if (!due.length) return 0
  const id = r.program.id
  for (const d of due) {
    const step = r.program.steps.find(x => x.id === d.stepId)
    if (!step) continue
    const to = d.pick ?? (step.versions.find(x => x.label === (r.program.version ?? '')) ?? step.versions[0])?.routineId
    if (to) chooseVersion(s, id, d.stepId, to, today, now)
    if (!d.pick) {
      // It had no pick of its own: the program's version again, with no pick standing for it.
      const own = progs(s)[id]!
      s.programmes = { ...progs(s), [id]: { ...own, steps: (own.steps as Step[]).map(x => (x.id === d.stepId ? (({ pick: _p, ...rest }) => rest)(x) : x)) } }
    }
  }
  const own = progs(s)[id]!
  const left = (Array.isArray(own.restore) ? own.restore as Record<string, unknown>[] : []).filter(x => !due.some(d => d.stepId === x.stepId))
  const { restore: _r, ...rest } = own
  s.programmes = { ...progs(s), [id]: left.length ? { ...rest, restore: left } : rest }
  return due.length
}

/** Keeps today's version from now on: the step forgets the one it would go back to (inside store.update). */
export function keepVersion(s: PState, programId: string, stepId: string): boolean {
  const own = progs(s)[programId]
  const list = own && Array.isArray(own.restore) ? (own.restore as unknown[]).filter(isMap) : []
  if (!own || !list.some(r => r.stepId === stepId)) return false
  const left = list.filter(r => r.stepId !== stepId)
  const { restore: _r, ...rest } = own
  s.programmes = { ...progs(s), [programId]: left.length ? { ...rest, restore: left } : rest }
  return true
}

/** Whether the step runs a version only for today (one it will go back from). */
export const forTodayOnly = (p: { restore?: unknown } | null | undefined, stepId: string): boolean =>
  !!p && Array.isArray(p.restore) && (p.restore as unknown[]).some(r => isMap(r) && r.stepId === stepId)
