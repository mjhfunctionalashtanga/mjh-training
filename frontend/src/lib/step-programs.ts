// Programs of steps (MJH Training fork, owner 2026-12-18). A program is the days of a plan in order,
// each day a step with one or more versions of it: "Day 2 · Bench + conditioning" done in the
// studio, on the Vitruvian or as a circuit is one step with three versions, not three routines in a
// flat list of 267.
//
//   Programme (lib/programmes.js) + the fork's fields:
//     steps:     [{ id, name, versions: [{ routineId, label }], pick?: routineId }]
//     version?:  the label picked for the whole program ('Studio'); '' is the plain version
//     trainDays?: getDay() numbers the steps fall on (the calendar's guess at when; order rules)
//     people?:   roster ids it is for (a client's program); none is your own
//     sequence:  the routine of each step, in order: written here, never by hand
//
// WHY ON S.programmes. A programme is already one entry per program, stamped and merged per key on
// both sides of the sync, cleared by a reset, counted at sign-in, and running one already keeps the
// plan you had and puts it back at the end (startProgramme / endProgramme, `saved`). A program of
// steps is a programme whose loop is its steps: starting it writes `sequence` into the rotation
// (S.rotation / S.queue), so Home's Today, Start, the reminders, the watch and an older app follow
// it without a line of their own. It has one week and never ends (programmeStatus, programmeChip);
// the Programmes screen lists only the blocks of weeks.
//
// A version picked for a step (`pick`) changes the program's loop in place (saveRotation keeps the
// pass's `since`, so what was done stays done).
import { saveProgramme, programmeById, startProgramme, endProgramme, programmesOf, isStepProgramme } from './programmes.js'
import { saveRotation, sequenceOf } from './rotation.js'
import { queueOf, queueView } from './queue.js'
import { todayISO, uid } from './format.js'

export interface Version { routineId: string; label: string }
export interface Step { id: string; name: string; versions: Version[]; pick?: string }
export interface StepProgram {
  id: string
  name: string
  steps: Step[]
  version?: string
  trainDays?: number[]
  people?: string[]
  sequence?: string[]
  weeks?: unknown[]
  at?: number
  [key: string]: unknown
}
interface Run { id?: unknown; startedOn?: unknown; [key: string]: unknown }
export interface PState {
  routines?: { id: string; name?: unknown; [key: string]: unknown }[]
  programmes?: unknown
  programme?: Run | null
  [key: string]: unknown
}

const isMap = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v)
const str = (v: unknown) => (typeof v === 'string' ? v.trim() : '')

/** A step as stored: an id, a name, versions with a routine each (a routine once per step). */
export function cleanStep(v: unknown): Step | null {
  if (!isMap(v)) return null
  const id = str(v.id) || uid()
  const seen = new Set<string>()
  const versions: Version[] = []
  for (const x of Array.isArray(v.versions) ? v.versions : []) {
    if (!isMap(x)) continue
    const routineId = str(x.routineId)
    if (!routineId || seen.has(routineId)) continue
    seen.add(routineId)
    versions.push({ routineId, label: str(x.label).slice(0, 40) })
  }
  if (!versions.length) return null
  const pick = str(v.pick)
  return { id, name: str(v.name).slice(0, 80), versions, ...(pick && seen.has(pick) ? { pick } : {}) }
}

/** The labels a program's versions use, in the order they first appear ('' for the plain one). */
export function versionLabels(p: Pick<StepProgram, 'steps'>): string[] {
  const out: string[] = []
  for (const s of p.steps) for (const v of s.versions) if (!out.includes(v.label)) out.push(v.label)
  return out
}

const exists = (S: PState, id: string) => (S.routines || []).some(r => r && r.id === id)

/** The version a step runs: its own pick, else the program's version, else the plain one, else the first. */
export function versionOf(S: PState, p: Pick<StepProgram, 'version'>, step: Step): Version | null {
  const have = step.versions.filter(v => exists(S, v.routineId))
  if (!have.length) return null
  const want = p.version ?? ''
  return have.find(v => v.routineId === step.pick)
    ?? have.find(v => v.label === want)
    ?? have.find(v => v.label === '')
    ?? have[0] ?? null
}

/** The loop a program runs: each step's version, in order (a step with no routine left is skipped). */
export function sequenceFor(S: PState, p: StepProgram): string[] {
  return p.steps.map(s => versionOf(S, p, s)?.routineId).filter((x): x is string => !!x)
}

/** A program as stored: cleaned steps, the loop worked out, one week (the programme shape). */
export function cleanProgram(S: PState, v: unknown): StepProgram | null {
  if (!isMap(v)) return null
  const steps = (Array.isArray(v.steps) ? v.steps : []).map(cleanStep).filter((x): x is Step => !!x)
  if (!steps.length) return null
  const days = Array.isArray(v.trainDays) ? [...new Set(v.trainDays.map(Number).filter(d => Number.isInteger(d) && d >= 0 && d <= 6))].sort() : []
  const people = Array.isArray(v.people) ? [...new Set(v.people.map(str).filter(Boolean))] : []
  const p: StepProgram = {
    ...v,
    id: str(v.id) || uid(),
    name: str(v.name).slice(0, 80),
    steps,
    weeks: [{}],
    ...(typeof v.version === 'string' ? { version: str(v.version) } : {}),
  }
  if (days.length) p.trainDays = days; else delete p.trainDays
  if (people.length) p.people = people; else delete p.people
  const seq = sequenceFor(S, p)
  if (seq.length) p.sequence = seq; else delete p.sequence
  delete p.days
  return p
}

/** Every program of steps, newest first. */
export const stepPrograms = (S: PState): StepProgram[] => (programmesOf(S) as unknown[]).filter(isStepProgramme) as StepProgram[]

/** Your own programs (no people) and each person's: `forPerson` a roster id. */
export const programsFor = (S: PState, forPerson: string | null = null): StepProgram[] =>
  stepPrograms(S).filter(p => (forPerson ? (p.people || []).includes(forPerson) : !(p.people || []).length))

/** Saves a program (inside store.update). Returns the cleaned one, or null. */
export function saveProgram(s: PState, p: unknown): StepProgram | null {
  const clean = cleanProgram(s, p)
  if (!clean) return null
  return saveProgramme(s, clean) as StepProgram | null
}

/** The program of steps running now: `{ program, run }`, or null (none, or a block of weeks). */
export function runningProgram(S: PState): { program: StepProgram; run: Run } | null {
  const run = S.programme
  if (!isMap(run) || typeof run.id !== 'string') return null
  const p = programmeById(S, run.id)
  return isStepProgramme(p) ? { program: p as StepProgram, run } : null
}

/**
 * Starts a program today (inside store.update), its version `version` when given. The plan you
 * had (your loop, your weekdays) is kept and comes back when it ends (lib/programmes.js).
 */
export function startProgram(s: PState, id: string, { version, today = todayISO(), now = Date.now() }: { version?: string; today?: string; now?: number } = {}): boolean {
  const p = programmeById(s, id)
  if (!isStepProgramme(p)) return false
  const next = { ...(p as StepProgram), ...(version != null ? { version } : {}) }
  // A fresh start runs the program's version: each step's own pick from last time goes.
  if (version != null) next.steps = next.steps.map(({ pick: _drop, ...st }) => st)
  const saved = saveProgram(s, next)
  if (!saved?.sequence?.length) return false
  return startProgramme(s, id, today, now)
}

/** Ends the running program and puts your own plan back. */
export function stopProgram(s: PState, today = todayISO(), now = Date.now()) {
  if (runningProgram(s)) endProgramme(s, today, now)
}

/** Where a routine sits in the running program: `{ program, index, step, version }`, or null. */
export function stepOf(S: PState, routineId: string) {
  const r = runningProgram(S)
  if (!r) return null
  const index = r.program.steps.findIndex(s => s.versions.some(v => v.routineId === routineId))
  if (index < 0) return null
  const step = r.program.steps[index]!
  return { program: r.program, index, step, version: step.versions.find(v => v.routineId === routineId)! }
}

/**
 * Picks `routineId` as the version of step `stepId` (inside store.update). When the program is
 * running its loop changes in place: the pass keeps what was done (saveRotation keeps `since`).
 */
export function chooseVersion(s: PState, programId: string, stepId: string, routineId: string, today = todayISO(), now = Date.now()): boolean {
  const p = programmeById(s, programId)
  if (!isStepProgramme(p)) return false
  const prog = p as StepProgram
  const step = prog.steps.find(x => x.id === stepId)
  if (!step || !step.versions.some(v => v.routineId === routineId) || !exists(s, routineId)) return false
  const saved = saveProgram(s, { ...prog, steps: prog.steps.map(x => (x.id === stepId ? { ...x, pick: routineId } : x)) })
  if (!saved?.sequence) return false
  const run = runningProgram(s)
  if (run?.program.id === programId && sequenceOf(s).length) {
    const rotation = isMap(s.rotation) ? s.rotation : null
    saveRotation(s, saved.sequence, typeof rotation?.label === 'string' ? rotation.label : saved.name, today, now)
  }
  return true
}

export type StepState = 'done' | 'next' | 'later'
/**
 * The running program's steps with where each stands this round: 'done', 'next' or 'later', read
 * from the pass (queueView), so Plan and Home say what the today row says.
 */
export function stepStates(S: PState, today = todayISO()): { step: Step; version: Version | null; state: StepState }[] {
  const r = runningProgram(S)
  if (!r) return []
  const v = queueOf(S) ? queueView(S, today) : null
  const stateOf = (id: string | undefined): StepState => {
    const it = v?.items.find((x: { id: string }) => x.id === id)
    return it?.state === 'done' ? 'done' : it?.state === 'next' ? 'next' : 'later'
  }
  return r.program.steps.map(step => {
    const version = versionOf(S, r.program, step)
    return { step, version, state: stateOf(version?.routineId) }
  })
}

/**
 * The whole program in another version ('Studio', 'Vitruvian', '' plain), each step's own pick
 * dropped (inside store.update). Running, its loop changes in place, as chooseVersion's does.
 */
export function chooseProgramVersion(s: PState, programId: string, label: string, today = todayISO(), now = Date.now()): boolean {
  const p = programmeById(s, programId)
  if (!isStepProgramme(p)) return false
  const prog = p as StepProgram
  const saved = saveProgram(s, { ...prog, version: label, steps: prog.steps.map(({ pick: _drop, ...st }) => st) })
  if (!saved?.sequence) return false
  if (runningProgram(s)?.program.id === programId && sequenceOf(s).length) {
    const rotation = isMap(s.rotation) ? s.rotation : null
    saveRotation(s, saved.sequence, typeof rotation?.label === 'string' ? rotation.label : saved.name, today, now)
  }
  return true
}
