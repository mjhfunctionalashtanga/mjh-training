// "Just Lift" on the trainer's lift view (MJH Training fork, owner 2026-12-11): a set with only a
// weight, a mode and reps, and no exercise picked. NOT the machine's own Just Lift mode (no rep
// target, `justLift` in settings-shape.ts), which stays refused: this set has a rep target and goes
// through the same plan check, caps, countdown, STOP, warm-up reps and rep sounds as any other.
//
// Where it is filed: one of the profile's own exercises, "Vitruvian lift", added the first time it
// is used. Why that and not a catalogue entry:
// - the catalogue has no generic cable exercise; filing under a real one (the cable row) would put
//   squats and curls into that exercise's PRs, 1RM and progression;
// - it carries no target, no muscles and no body part, so it adds nothing to the muscle map or
//   recovery (a set of who knows what is not evidence about any muscle);
// - its id is fixed, so every device files under the same exercise, and it is the id the app's own
//   logging gives a new exercise of that name (log-workout.js createCustom: importId('mc', name)),
//   so a "Vitruvian lift" logged through the MCP tool lands on the same one.
// Pure data.

/** importId('mc', 'vitruvian lift') (lib/import-csv.js), written out; just-lift.test.js checks it. */
export const JUST_LIFT_ID = 'mcwppnacy7w6'
export const JUST_LIFT_NAME = 'Vitruvian lift'

export interface JustLiftExercise {
  id: string
  n: string
  custom: true
  eq: string
  tg: string
  bp: string
  desc: string
}

/** The profile's own exercise a Just Lift set is filed under. A fresh object every call. */
export function justLiftExercise(): JustLiftExercise {
  return { id: JUST_LIFT_ID, n: JUST_LIFT_NAME, custom: true, eq: 'custom', tg: '', bp: '', desc: '' }
}

export const isJustLift = (exId: unknown): boolean => String(exId) === JUST_LIFT_ID

/** `customEx` with the Just Lift exercise in it (the same array when it is there already). */
export function withJustLift<T extends { id?: unknown }>(customEx: readonly T[] | null | undefined): Array<T | JustLiftExercise> {
  const list = Array.isArray(customEx) ? customEx : []
  return list.some(c => c && String(c.id) === JUST_LIFT_ID) ? list as Array<T | JustLiftExercise> : [...list, justLiftExercise()]
}
