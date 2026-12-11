// "Name this lift" (MJH Training fork, owner 2026-12-11): a Quick set is filed under the profile's
// own "Vitruvian lift" (just-lift.ts) because nobody picked an exercise. Afterwards it can be named:
// the one logged set moves to the chosen exercise, in the workout it was logged into (the session
// workout running, or a workout already saved), with its weight, reps and Vitruvian fields as they
// are. Nothing is added: the row moves, so nothing is logged twice, and PRs, 1RM and history read
// the new exercise because they are worked out from the rows. Pure; the screen calls it inside a
// store update.
import { JUST_LIFT_ID } from './just-lift.ts'

/** Where one Quick set was logged: the workout's id (the session workout keeps its id when saved),
 *  and the row's tick (`at`, the session's set identity). `at` null: a workout of its own, with the
 *  one row. */
export interface LiftWhere { workoutId: string, at: number | null }

interface Row { at?: unknown, [k: string]: unknown }
interface Entry { id: string, sets?: Row[], target?: unknown, [k: string]: unknown }
interface Workout { id?: unknown, entries?: Entry[] }

/** The workout `where` names: the one in progress first, then the saved ones. */
export function workoutOf(S: { active?: Workout | null, workouts?: Workout[] | null }, where: LiftWhere): Workout | null {
  const id = String(where.workoutId)
  if (S.active && String(S.active.id) === id) return S.active
  return (S.workouts || []).find(w => w && String(w.id) === id) || null
}

/** Where the set is now: [entry index, row index], or null (named already, deleted, never there). */
export function findLift(w: Workout | null, where: LiftWhere): [number, number] | null {
  const entries = w?.entries || []
  const hits: Array<[number, number]> = []
  entries.forEach((e, i) => {
    if (!e || String(e.id) !== JUST_LIFT_ID) return
    ;(e.sets || []).forEach((r, j) => { if (where.at === null || Number(r?.at) === where.at) hits.push([i, j]) })
  })
  // Without a tick only a workout with exactly one Quick row is certain.
  return hits.length === 1 || (where.at !== null && hits.length) ? hits[0]! : null
}

/**
 * Moves the set to `exId` (mutates `w`). An entry holding only that row takes the new id where it
 * stands; otherwise the row leaves it and a new entry right after it holds it. Its target was the
 * Vitruvian lift's, so it goes. True when it moved.
 */
export function nameLift(w: Workout | null, where: LiftWhere, exId: string): boolean {
  if (!w || !exId || String(exId) === JUST_LIFT_ID) return false
  const at = findLift(w, where)
  if (!at) return false
  const [i, j] = at
  const entries = w.entries as Entry[]
  const e = entries[i]!
  const sets = e.sets || []
  if (sets.length === 1) {
    entries[i] = { ...e, id: String(exId), target: null }
    return true
  }
  const row = sets[j]!
  entries[i] = { ...e, sets: sets.filter((_, k) => k !== j) }
  const { sets: _s, target: _t, id: _id, ...rest } = e
  entries.splice(i + 1, 0, { ...rest, id: String(exId), target: null, sets: [row] })
  return true
}

/** Whether the set is still unnamed (a Quick row where it was logged). */
export const stillUnnamed = (S: { active?: Workout | null, workouts?: Workout[] | null }, where: LiftWhere): boolean =>
  findLift(workoutOf(S, where), where) !== null
