// The Vitruvian trainer's session (owner, 2026-12-11, option a): the lift screen's own sets go into
// ONE workout in progress (S.active) for the whole visit, instead of one finished workout per set.
// That is the workout the rest of the app already knows how to run: the iPhone's workout session
// (lib/phone-workout.js) starts with it, so AirPods that measure the heart rate fill each set and
// the live reading shows on the camera and the TV; Finish saves it once, and Apple Health gets one
// workout at the end.
//
//   - It starts when your own first set starts (a coached member's or a partner's set does not).
//   - Each of your sets is added to it as it ends, as a done row with its tick (`at`), marked as
//     done on a Vitruvian (log-set.ts markLoggedWorkout), in the profile's unit.
//   - A workout already running when you open the trainer (one you started from a routine, say) is
//     joined, never finished by the trainer: whoever started it finishes it. One being edited or
//     logged into the past is not a live workout: sets then go into history one by one, as before.
//   - The trainer finishes the one it started (`vtr: true` on S.active) when you leave, or after
//     TRAINER_IDLE_MS without a set. Nothing done in it: it is dropped, not saved.
//
// S.active is written to the phone's file at once whenever a set is added (store/useStore.js
// workoutMoved), so a set survives the app being killed; the trainer picks the session up again
// when it is opened, or finishes it as ended by itself when it sat too long.
import { buildLoggedWorkout } from './log-workout.js'
import { isLiveWorkout } from './phone-workout.js'

/** A trainer session with no set for this long is over (finished as "ended by itself"). */
export const TRAINER_IDLE_MS = 20 * 60e3

export interface SessionRow { done?: boolean, at?: number, [k: string]: unknown }
export interface SessionEntry { id: string, sets: SessionRow[], target?: unknown, vtr?: boolean, [k: string]: unknown }
export interface Session {
  id: string, d: string, start: number, name: string, routineIds: string[], bw: null, cur: number,
  entries: SessionEntry[], workoutView?: string, vtr?: boolean, backfill?: unknown, editingWorkoutId?: unknown,
  [k: string]: unknown
}

const pad = (n: number): string => String(n).padStart(2, '0')
const localIso = (t: number): string => { const d = new Date(t); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}` }

/** Whether the trainer started this workout (and so is the one to finish it). */
export const isTrainerSession = (A: unknown): boolean => !!(A && (A as Session).vtr === true)

/** Whether your sets can go into this workout: a live one (not an edit, not logged into the past). */
export const canJoin = (A: unknown): boolean => (isLiveWorkout as (a: unknown) => boolean)(A)

/** A fresh trainer session, as beginWorkout shapes a freestyle one. */
export function newTrainerSession({ id, now = Date.now(), name = 'Vitruvian', workoutView = 'cards' }: { id: string, now?: number, name?: string, workoutView?: string }): Session {
  return { id, d: localIso(now), start: now, routineIds: [], name, bw: null, cur: 0, entries: [], workoutView, vtr: true }
}

/** The done rows of a workout in progress. */
export function doneRows(A: Session | null | undefined): number {
  return (A?.entries || []).reduce((n, e) => n + (e?.sets || []).filter(s => s && s.done === true).length, 0)
}

/** The last tick in it, or its start without one. */
export function lastActivity(A: Session | null | undefined): number {
  const ticks = (A?.entries || []).flatMap(e => e?.sets || []).map(s => (s && s.done === true && Number.isFinite(Number(s.at)) ? Number(s.at) : 0))
  return Math.max(Number(A?.start) || 0, ...ticks)
}

/** Whether a trainer session has sat TRAINER_IDLE_MS without a set. */
export const sessionIdle = (A: Session | null | undefined, now: number = Date.now()): boolean =>
  isTrainerSession(A) && now - lastActivity(A) >= TRAINER_IDLE_MS

/**
 * One finished set (a log_workout-style description with ONE exercise, log-set.ts setLogInput or a
 * station's) as the entry rows to add: built by log-workout.js, so the weight is in the profile's
 * unit and the entry has its target, then each row stamped with its tick. `mark` marks the rows
 * (markLoggedWorkout for a Vitruvian set). Null when there is nothing to add.
 */
export function sessionEntryOf(S: object, input: unknown, { at, mark }: { at: number, mark?: (w: { entries: SessionEntry[] }) => unknown }): SessionEntry | null {
  const build = buildLoggedWorkout as (s: object, i: unknown, o: { now: number }) => { problems?: unknown[], workout?: { entries: SessionEntry[] } }
  const built = build(S, input, { now: at })
  if (built.problems || !built.workout?.entries?.length) return null
  if (mark) mark(built.workout)
  const e = built.workout.entries[0]
  if (!e) return null
  return { id: e.id, target: e.target ?? null, sets: e.sets.map(row => ({ ...row, done: true, at })), vtr: true }
}

/**
 * Adds the rows to the session (mutates `A`, inside a store update). Next to the trainer's own entry
 * for that exercise when it was the last one added, else as a new entry at the end: a routine's
 * planned entries are never touched. A row with the same tick already there is the same set again
 * (a second tap, a retry): skipped, so nothing is logged twice. True when something was added.
 */
export function appendToSession(A: Session, entry: SessionEntry): boolean {
  if (!A || !entry || !entry.sets.length) return false
  A.entries = Array.isArray(A.entries) ? A.entries : []
  const ticks = new Set(A.entries.filter(e => e?.vtr && e.id === entry.id).flatMap(e => e.sets || []).map(s => s?.at))
  const rows = entry.sets.filter(s => !ticks.has(s.at))
  if (!rows.length) return false
  const last = A.entries[A.entries.length - 1]
  if (last && last.vtr && last.id === entry.id) last.sets = [...(last.sets || []), ...rows]
  else A.entries.push({ ...entry, sets: rows })
  return true
}
