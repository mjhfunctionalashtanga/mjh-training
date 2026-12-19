// On program or off (MJH Training fork, owner 2026-12-18: 'a clear label "On Program" "Off
// Program"'). Pure: what the status pill on Home, Plan and a person's page says, and whether a
// logged workout counted toward the program running then. Another version of the same step is
// still the program; a swap to something else, an ad-hoc session or a pick that is no step is not.
import { todayISO } from './format.js'
import { runningProgram, stepStates, programsFor, type PState, type StepProgram } from './step-programs.ts'

export interface Status {
  on: boolean
  /** The program's name, when on one. */
  name?: string
  programId?: string
  /** The step up next, 1-based, and how many steps a round has. */
  day?: number
  of?: number
  stepName?: string
}

const isMap = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v)

/** Your status today: on the running program (with the step up next) or off program. */
export function programStatus(S: PState, today = todayISO()): Status {
  const r = runningProgram(S)
  if (!r) return { on: false }
  const states = stepStates(S, today)
  const at = states.findIndex(x => x.state === 'next')
  const n = at >= 0 ? at : Math.max(0, states.findIndex(x => x.state !== 'done'))
  return { on: true, name: r.program.name, programId: r.program.id, day: n + 1, of: r.program.steps.length, stepName: states[n]?.step.name }
}

/** Every routine id that is some version of some step of the program. */
const idsOf = (p: Pick<StepProgram, 'steps'>) => new Set(p.steps.flatMap(s => s.versions.map(v => v.routineId)))
const routineIdsOf = (w: Record<string, unknown>): string[] =>
  [...(Array.isArray(w.routineIds) ? w.routineIds : []), ...(typeof w.routineId === 'string' ? [w.routineId] : [])].filter((x): x is string => typeof x === 'string')

/**
 * Whether a logged workout was off program: done while a program ran (on or after its start) and
 * not one of its steps in any version. Before a program, or with none running, nothing is "off".
 */
export function offProgram(S: PState, w: unknown): boolean {
  const r = runningProgram(S)
  if (!r || !isMap(w) || typeof w.d !== 'string') return false
  const since = typeof r.run.startedOn === 'string' ? r.run.startedOn : ''
  if (since && w.d < since) return false
  const ids = idsOf(r.program)
  return !routineIdsOf(w).some(id => ids.has(id))
}

/** A person on your roster: on program when a program is theirs (`people`), by its first one. */
export function personStatus(S: PState, personId: string, personName = ''): Status {
  const p = programsFor(S, personId)[0]
  if (!p) return { on: false }
  // "Sam · Glutes" on Sam's own page reads "Glutes".
  const parts = p.name.split(' · ')
  const name = personName && parts.length > 1 && parts[0]?.trim().toLowerCase() === personName.trim().toLowerCase() ? parts.slice(1).join(' · ') : p.name
  return { on: true, name, programId: p.id, of: p.steps.length }
}
