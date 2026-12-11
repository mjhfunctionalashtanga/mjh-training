// Solo on the Vitruvian trainer (owner, 2026-12-11: "Quick · Solo · Group"): your own plan, one of
// your routines or today's, run set by set on the machine. Pure: which slots of a routine the machine
// can do (a cable exercise, or a slot with machine settings), and where you are in them.
//
// A slot's machine settings (`vitruvian`, saved with "Save to a routine") are its starting point; a
// cable slot without them keeps the weight on screen and takes only the reps, so nothing heavier
// than what you chose loads by itself. The trainer applies the step and files each set as before.

export interface SoloStep {
  /** The slot's index in the routine (the "Save to a routine" target). */
  slot: number
  exId: string
  /** Planned sets for this slot (at least 1). */
  sets: number
  /** Planned reps, when the slot has a number. */
  reps: number | null
  /** The slot's saved machine settings, as stored (the trainer cleans them). */
  vitruvian: unknown
}

export interface SoloRoutine { id: string, name: string, steps: SoloStep[] }

/** Where you are: the routine, the step, and the sets done in it. */
export interface SoloRun { routineId: string, step: number, done: number }

interface SlotLike { id?: unknown, sets?: unknown, reps?: unknown, vitruvian?: unknown }
interface RoutineLike { id?: unknown, name?: unknown, ex?: unknown }

const count = (v: unknown): number | null => {
  if (Array.isArray(v)) return v.length || null
  const n = typeof v === 'number' ? v : typeof v === 'string' ? parseInt(v, 10) : NaN
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : null
}

/** The slots of a routine the machine can run, in order. `canRun(slot)`: a cable exercise or machine settings. */
export function soloSteps(rt: unknown, canRun: (slot: SlotLike) => boolean): SoloStep[] {
  const ex = (rt as RoutineLike | null)?.ex
  if (!Array.isArray(ex)) return []
  const out: SoloStep[] = []
  ex.forEach((e: SlotLike, i: number) => {
    if (!e || e.id == null || !canRun(e)) return
    out.push({ slot: i, exId: String(e.id), sets: count(e.sets) ?? 1, reps: count(e.reps), vitruvian: e.vitruvian ?? null })
  })
  return out
}

/** Every routine with at least one step, in the routines' order; `first` (today's) go first. */
export function soloRoutines(routines: unknown, canRun: (slot: SlotLike) => boolean, first: readonly string[] = []): SoloRoutine[] {
  const list = (Array.isArray(routines) ? routines : []) as RoutineLike[]
  const all = list.map(rt => ({ id: String(rt?.id ?? ''), name: typeof rt?.name === 'string' ? rt.name : '', steps: soloSteps(rt, canRun) }))
    .filter(r => r.id && r.steps.length)
  const head = first.map(id => all.find(r => r.id === String(id))).filter((r): r is SoloRoutine => !!r)
  return [...head, ...all.filter(r => !head.includes(r))]
}

export const startRun = (routineId: string): SoloRun => ({ routineId, step: 0, done: 0 })

/** One set of the current step is done: the next set, or the next step once its sets are in. */
export function afterSet(run: SoloRun, steps: readonly SoloStep[]): SoloRun {
  const st = steps[run.step]
  if (!st) return run
  const done = run.done + 1
  return done >= st.sets ? { ...run, step: run.step + 1, done: 0 } : { ...run, done }
}

/** Skips to the next step. */
export const nextStep = (run: SoloRun): SoloRun => ({ ...run, step: run.step + 1, done: 0 })

/** Past the last step: the routine is done. */
export const runFinished = (run: SoloRun, steps: readonly SoloStep[]): boolean => run.step >= steps.length
