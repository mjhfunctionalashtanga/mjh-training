// Pick for me, put to work on a program's day (MJH Training fork, owner 2026-12-18): the picker's
// choice (How, With, Duration) built by the engine (lib/pick-for-me.ts buildVariant) from the
// step's base version, and run for that day only, the way a saved version is (version-picker.ts).
// A built workout is a routine marked `built` (with the engine's `continuity`), added to the step
// as a version so the day counts for the step. It stays only when kept ("Use this from now on") or
// trained; otherwise it goes once the day is over (dropUnusedBuilt). Pure.
import { todayISO } from './format.js'
import { programmeById, isStepProgramme } from './programmes.js'
import { buildVariant, isGroupWorkout, HOW_LABEL, type Kit, type Variant, type With as EngineWith } from './pick-for-me.ts'
import type { ExLike } from './movement-model.ts'
import { saveProgram, runningProgram, chooseVersion, stepStates, type PState, type Step, type StepProgram } from './step-programs.ts'
import { baseOf, durationOf, versionForToday, keepVersion, resolve, defaultChoice, type Choice, type BuildHow, type With } from './version-picker.ts'

type Routine = { id: string; name?: unknown; ex?: unknown; built?: { on?: string; kept?: boolean } | null; [key: string]: unknown }
const isMap = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v)
const routinesOf = (S: PState) => (Array.isArray(S.routines) ? S.routines : []) as Routine[]
const progs = (s: PState) => (isMap(s.programmes) ? s.programmes : {}) as Record<string, Record<string, unknown>>

/** `kit`: kit at hand besides the choice (['pullupBar'] when "I have a pull-up bar" is on). */
export interface BuildAsk { programId: string; stepId: string; how: Exclude<BuildHow, 'free'>; with: With; minutes: number; exercises: readonly ExLike[]; kit?: readonly Kit[]; seed?: string | number }

/** The step of a program, or null. */
export function stepIn(S: PState, programId: string, stepId: string): { program: StepProgram; step: Step } | null {
  const p = programmeById(S, programId) as StepProgram | null
  if (!p || !isStepProgramme(p)) return null
  const step = p.steps.find(x => x.id === stepId)
  return step ? { program: p, step } : null
}

/** Builds a version of a step for a choice: from its base version (the studio one, else the plain one), the step's other versions read for your kit. */
export function buildForStep(S: PState, ask: BuildAsk): Variant | null {
  const at = stepIn(S, ask.programId, ask.stepId)
  if (!at) return null
  const routines = routinesOf(S)
  const base = baseOf(at.step, routines)
  const rt = base ? routines.find(r => r.id === base.routineId) : null
  if (!rt) return null
  const saved = at.step.versions.map(v => routines.find(r => r.id === v.routineId)).filter((r): r is Routine => !!r && !r.built)
  return buildVariant(rt as never, {
    how: ask.how, with: ask.with as EngineWith, minutes: ask.minutes, saved: saved as never, exercises: ask.exercises,
    step: ask.stepId, programId: ask.programId,
    // A class (the step's own routine is one): at most one machine station a circuit.
    group: isGroupWorkout(rt as never),
    ...(ask.kit?.length ? { kit: ask.kit } : {}), ...(ask.seed != null ? { seed: ask.seed } : {}),
  })
}

/** The label a built version goes by: "Supersets · 30 min". */
export const builtLabel = (how: Exclude<BuildHow, 'free'>, minutes: number): string => `${HOW_LABEL[how]} · ${minutes} min`

/**
 * Runs a built workout for a step on `iso` only (inside store.update): saved as a routine `id`
 * marked built, added to the step as a version, and run for the day (versionForToday). Returns
 * the routine id, or null.
 */
export function runBuilt(s: PState, programId: string, stepId: string, v: Variant, label: string, id: string, iso = todayISO(), now = Date.now()): string | null {
  const at = stepIn(s, programId, stepId)
  if (!at || !v?.workout) return null
  const routine: Routine = { ...(v.workout as unknown as Routine), id, built: { on: iso } }
  s.routines = [...routinesOf(s), routine]
  const steps = at.program.steps.map(x => (x.id === stepId ? { ...x, versions: [...x.versions, { routineId: id, label: label.slice(0, 40) }] } : x))
  saveProgram(s, { ...(progs(s)[programId] as object), ...at.program, steps } as never)
  return versionForToday(s, programId, stepId, id, iso, now) ? id : null
}

/** "Use this from now on" for a built version: kept on the step and in your library. */
export function keepBuilt(s: PState, programId: string, stepId: string, routineId: string): boolean {
  const kept = keepVersion(s, programId, stepId)
  let marked = false
  s.routines = routinesOf(s).map(r => (r.id === routineId && r.built ? ((marked = true), { ...r, built: { ...r.built, kept: true } }) : r))
  return kept || marked
}

/** Whether a routine was built for a day and not (yet) kept. */
export const isPassingBuilt = (r: Routine | null | undefined): boolean => !!r?.built && r.built.kept !== true

/**
 * Takes away the built versions of days gone by that were neither kept nor trained, and not the
 * version a step runs (inside store.update, after settleProgram). Returns how many.
 */
export function dropUnusedBuilt(s: PState, today = todayISO()): number {
  const trained = new Set<string>()
  for (const w of (Array.isArray(s.workouts) ? s.workouts : []) as Record<string, unknown>[]) {
    for (const id of [...(Array.isArray(w.routineIds) ? w.routineIds : []), w.routineId]) if (id != null) trained.add(String(id))
  }
  const running = new Set<string>()
  for (const p of Object.values(progs(s))) for (const st of (Array.isArray(p.steps) ? p.steps : []) as Record<string, unknown>[]) if (typeof st.pick === 'string') running.add(st.pick)
  const gone = new Set(routinesOf(s).filter(r => isPassingBuilt(r) && String(r.built?.on || '') < today && !trained.has(r.id) && !running.has(r.id)).map(r => r.id))
  if (!gone.size) return 0
  s.routines = routinesOf(s).filter(r => !gone.has(r.id))
  for (const [pid, p] of Object.entries(progs(s))) {
    if (!Array.isArray(p.steps) || !(p.steps as Record<string, unknown>[]).some(st => Array.isArray(st.versions) && (st.versions as { routineId: string }[]).some(v => gone.has(v.routineId)))) continue
    s.programmes = { ...progs(s), [pid]: { ...p, steps: (p.steps as Record<string, unknown>[]).map(st => ({ ...st, versions: (st.versions as { routineId: string }[]).filter(v => !gone.has(v.routineId)) })) } }
  }
  return gone.size
}

/**
 * Pick for me with nothing said (the day sheet, Home, Off program): the step on `iso` (else the
 * next) of the running program, with the program's last choice and the day's own length. Returns
 * what to do: a saved version to run, a build to make, or null without a running program.
 */
export function defaultAsk(S: PState, stepId?: string | null): { programId: string; step: Step; choice: Choice; resolved: ReturnType<typeof resolve> } | null {
  const run = runningProgram(S)
  if (!run) return null
  const steps = run.program.steps
  const next = stepStates(S).find(x => x.state === 'next')?.step.id
  const step = (stepId && steps.find(x => x.id === stepId)) || steps.find(x => x.id === next) || steps[0]
  if (!step) return null
  const routines = routinesOf(S)
  // The version the step runs: its own pick, else the program's version, else the first.
  const current = step.versions.find(v => v.routineId === step.pick) ?? step.versions.find(v => v.label === (run.program.version ?? '')) ?? step.versions[0] ?? null
  const choice = defaultChoice(run.program as { how?: unknown }, current, routines)
  if (choice.minutes == null && current) choice.minutes = durationOf(routines.find(r => r.id === current.routineId))
  return { programId: run.program.id, step, choice, resolved: resolve(step, choice, routines) }
}

export { chooseVersion }
