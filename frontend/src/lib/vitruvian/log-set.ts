// A finished Vitruvian set as the description lib/log-workout.js turns into a workout in the
// normal history: one set of the chosen exercise, weight = kg per cable × 2 (both cables), the
// working reps counted (warm-ups left out). Pure; the trainer screen files it with
// buildLoggedWorkout + appendLoggedWorkout, as the typed-workout sheet does.
import { MODE_LABELS } from './protocol.ts'
import { fmtWeight, kgToUnit } from './units.ts'
import type { SetResult } from './session.ts'
import { cleanVitruvianSettings, markVitruvianRow, type VitruvianSettings } from './settings-shape.ts'

/**
 * The shared settings shape of the set that ran (the last weight sent, the rep target; `justLift`
 * for an open set). The shape keeps kg per cable in 0.5 kg steps (settings-shape.ts, and the api's
 * copy in workout-append.js), so an lb lifter's whole pounds go in as the nearest 0.5 kg (25 lb,
 * 11.34 kg, as 11.5); the logged weight itself stays exact.
 */
export function settingsOfResult(r: SetResult): VitruvianSettings | null {
  const reps = r.target === null ? { justLift: true } : { reps: r.target }
  return cleanVitruvianSettings(r.kgPerCable === null
    ? { v: 1, mode: r.mode, ...reps, echoLevel: r.echoLevel, eccentricPct: r.eccentricPct }
    : { v: 1, mode: r.mode, ...reps, kgPerCable: Math.max(0.5, Math.round(r.kgPerCable * 2) / 2) })
}

/**
 * Marks the rows of a workout built from setLogInput as done on a Vitruvian (`src: 'vitruvian'`
 * plus `vit`, settings-shape.ts), so any device can tell them apart. Mutates and returns it.
 */
export function markLoggedWorkout<W extends { entries?: Array<{ sets?: object[] }> }>(workout: W, settings: VitruvianSettings | null): W {
  if (!settings) return workout
  for (const e of workout.entries ?? []) e.sets = (e.sets ?? []).map(row => markVitruvianRow(row, settings))
  return workout
}

/**
 * An Echo set's measured load (the machine sets it, so it is the only weight there is): the peak and
 * the mean while loaded, kg per cable, and the same in `unit` to the tenth. Null for any other mode
 * or a set with no loaded sample.
 */
export interface EchoLoad { peakKg: number, avgKg: number, peak: number, avg: number, unit: 'kg' | 'lb' }
export function echoLoadOf(r: SetResult, unit: 'kg' | 'lb' = 'kg'): EchoLoad | null {
  if (r.mode !== 'echo' || r.kgPerCable !== null) return null
  const peakKg = Number(r.peakKg), avgKg = Number(r.avgKg)
  if (!(peakKg > 0)) return null
  const u = unit === 'lb' ? 'lb' : 'kg'
  const a = avgKg > 0 ? avgKg : 0
  const tenth = (v: number) => Math.round(kgToUnit(v, u) * 10) / 10
  return { peakKg, avgKg: a, peak: tenth(peakKg), avg: tenth(a), unit: u }
}

/**
 * Stamps an Echo set's rows with its measured load in the lifter's unit (`vitLoad: { peak, avg,
 * unit }`, per cable), beside `vit`. Mutates and returns the workout; nothing for other modes.
 */
export function markEchoLoad<W extends { entries?: Array<{ sets?: object[] }> }>(workout: W, load: EchoLoad | null): W {
  if (!load) return workout
  for (const e of workout.entries ?? []) e.sets = (e.sets ?? []).map(row => ({ ...row, vitLoad: { peak: load.peak, avg: load.avg, unit: load.unit } }))
  return workout
}

/** The library's "cable seated row" (catalogue/exercises/0861.json), the default exercise. */
export const DEFAULT_EXERCISE_ID = '0861'

const pad = (n: number): string => String(n).padStart(2, '0')
const localIso = (t: number): string => { const d = new Date(t); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}` }
const clock = (t: number): string => { const d = new Date(t); return `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}` }

export interface LogInput {
  date: string
  unit: 'kg' | 'lb'
  durationMin: number
  name: string
  note: string
  exercises: Array<{ exercise: string, sets: Array<{ reps: number, weight: number }> }>
}

/**
 * The log_workout-style description of one set, or null when there is nothing to log (no working
 * rep). Weight = kg per cable × 2 in `unit` (the lifter's, kg by default), to the tenth from the
 * exact kg, so 33 lb per cable logs 66 lb, not 65.9 from a rounded 29.9 kg; the note names the
 * weight per cable in the same unit. Echo carries no set weight, so it logs 0 and says Echo in the
 * note, with the machine's measured peak and average load per cable in the same unit (echoLoadOf). The note carries the set's clock time to the second, so two identical sets on one day are
 * two workouts, not one dropped as a repeat.
 */
export function setLogInput(r: SetResult, exerciseId: string, now: number = r.endedAt, unit: 'kg' | 'lb' = 'kg'): LogInput | null {
  const reps = Math.floor(r.working)
  if (!(reps >= 1) || !exerciseId) return null
  const u = unit === 'lb' ? 'lb' : 'kg'
  const weight = r.kgPerCable === null ? 0 : kgToUnit(r.kgPerCable * 2, u)
  const echo = echoLoadOf(r, u)
  const what = r.kgPerCable === null
    ? `Vitruvian · ${MODE_LABELS[r.mode]}${echo ? ` · peak ${fmtWeight(echo.peakKg, u)} ${u}, average ${fmtWeight(echo.avgKg, u)} ${u} per cable` : ''}`
    : `Vitruvian · ${MODE_LABELS[r.mode]} · ${fmtWeight(r.kgPerCable, u)} ${u} per cable`
  return {
    date: localIso(now),
    unit: u,
    durationMin: Math.max(1, Math.ceil((r.endedAt - r.startedAt) / 60000)),
    name: 'Vitruvian',
    note: `${what} · ${clock(r.startedAt)}`,
    exercises: [{ exercise: exerciseId, sets: [{ reps, weight }] }],
  }
}

// ---------------------------------------------------------------------------------------------
// The same set, saved into SOMEONE ELSE's history over the API: a coached member
// (POST /api/trainer/member/workouts, docs/dev/coach-tv.md) or someone let in to the studio of a live
// session (POST /api/together/sessions/{id}/workouts). One set is one workout, exactly as the
// trainer files one into its own history: weight = kg per cable × 2, the working reps, the row
// marked `src: 'vitruvian'`. The server keeps unknown set fields out, so the settings ride as the
// set's `vitruvian` object (which it stores as sent) rather than `vit`.


export interface RemoteSet { w: number, r: number, done: true, src: 'vitruvian', vitruvian?: VitruvianSettings }
export interface RemoteWorkout {
  id: string
  d: string
  start: number
  end: number
  name: string
  note: string
  routineIds: string[]
  entries: Array<{ id: string, vitruvian?: VitruvianSettings, sets: RemoteSet[] }>
}

/**
 * The set as the endpoints' workout, or null when there is nothing to log (no working rep).
 * `id` is minted ONCE when the set starts and reused on every retry (the idempotency key).
 * `unit` is the receiving profile's: every weight sent is in it (lb to 0.1).
 */
export function remoteWorkoutOf(r: SetResult, opts: { id: string, exerciseId: string, unit: 'kg' | 'lb', routineId?: string | null, now?: number }): RemoteWorkout | null {
  const input = setLogInput(r, opts.exerciseId, opts.now ?? r.endedAt, opts.unit)
  const set = input?.exercises[0]?.sets[0]
  if (!input || !set || !opts.id) return null
  const w = set.weight
  const settings = settingsOfResult(r)
  return {
    id: opts.id,
    d: input.date,
    start: r.startedAt,
    end: Math.max(r.startedAt, r.endedAt),
    name: input.name,
    note: input.note,
    routineIds: opts.routineId ? [opts.routineId] : [],
    entries: [{
      id: opts.exerciseId,
      ...(settings ? { vitruvian: settings } : {}),
      sets: [{ w, r: set.reps, done: true, src: 'vitruvian', ...(settings ? { vitruvian: { ...settings } } : {}) }],
    }],
  }
}

/**
 * What to do after trying to save a set into someone else's history:
 *   saved   it is in (a retry with the same id answers duplicate, which is saved too);
 *   own     403 `level` or `self`: the member has not let this coach log for them, so the set goes
 *           into the signed-in person's own history and the screen says so (coach mode);
 *   retry   no answer, a timeout, 401, 429, any 5xx, or an answer that is not openGym's (a
 *           redeploy): kept (also across leaving the screen) and sent again later, same id;
 *   fail    anything else (400, 413, 404, 409, 403 `not-shared`, a live session that ended):
 *           not resent; the screen says it was not saved.
 */
export interface LogOutcome { kind: 'saved' | 'own' | 'retry' | 'fail', code: string, retryAfterSec?: number }
export function logOutcome(err: unknown): LogOutcome {
  if (!err) return { kind: 'saved', code: '' }
  const e = err as { status?: unknown, code?: unknown, data?: { code?: unknown, retryAfter?: unknown } }
  const status = typeof e.status === 'number' ? e.status : 0
  const code = typeof e.data?.code === 'string' ? e.data.code : typeof e.code === 'string' ? e.code : ''
  if (status === 403 && (code === 'level' || code === 'self')) return { kind: 'own', code }
  // No answer, or the server between two lives (a redeploy's 502/504, a proxy's page that is not
  // openGym's): the set is kept and sent again with the same id, never dropped.
  if (!status || status === 401 || status >= 500 || code === 'bad-response' || code === 'timeout') return { kind: 'retry', code: code || (status ? String(status) : 'offline'), retryAfterSec: 30 }
  if (status === 429) {
    const after = Number(e.data?.retryAfter)
    return { kind: 'retry', code: 'rate-limited', retryAfterSec: Number.isFinite(after) && after > 0 ? Math.min(3600, Math.ceil(after)) : 60 }
  }
  return { kind: 'fail', code: code || String(status) }
}
