// A finished Vitruvian set as the description lib/log-workout.js turns into a workout in the
// normal history: one set of the chosen exercise, weight = kg per cable × 2 (both cables), the
// working reps counted (warm-ups left out). Pure; the trainer screen files it with
// buildLoggedWorkout + appendLoggedWorkout, as the typed-workout sheet does.
import { MODE_LABELS } from './protocol.ts'
import type { SetResult } from './session.ts'
import { cleanVitruvianSettings, markVitruvianRow, type VitruvianSettings } from './settings-shape.ts'

/** The shared settings shape of the set that ran (the last weight sent, the rep target). */
export function settingsOfResult(r: SetResult): VitruvianSettings | null {
  return cleanVitruvianSettings(r.kgPerCable === null
    ? { v: 1, mode: r.mode, reps: r.target, echoLevel: r.echoLevel, eccentricPct: r.eccentricPct }
    : { v: 1, mode: r.mode, reps: r.target, kgPerCable: r.kgPerCable })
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

/** The library's "cable seated row" (catalogue/exercises/0861.json), the default exercise. */
export const DEFAULT_EXERCISE_ID = '0861'

const pad = (n: number): string => String(n).padStart(2, '0')
const localIso = (t: number): string => { const d = new Date(t); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}` }
const clock = (t: number): string => { const d = new Date(t); return `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}` }
const fmtKg = (kg: number): string => String(Math.round(kg * 10) / 10)

export interface LogInput {
  date: string
  unit: 'kg'
  durationMin: number
  name: string
  note: string
  exercises: Array<{ exercise: string, sets: Array<{ reps: number, weight: number }> }>
}

/**
 * The log_workout-style description of one set, or null when there is nothing to log (no working
 * rep). Weight is in kg whatever the profile shows (`unit: 'kg'`); Echo carries no set weight, so
 * it logs 0 and says Echo in the note. The note carries the set's clock time to the second, so two
 * identical sets on one day are two workouts, not one dropped as a repeat.
 */
export function setLogInput(r: SetResult, exerciseId: string, now: number = r.endedAt): LogInput | null {
  const reps = Math.floor(r.working)
  if (!(reps >= 1) || !exerciseId) return null
  const weight = r.kgPerCable === null ? 0 : Math.round(r.kgPerCable * 2 * 10) / 10
  const what = r.kgPerCable === null
    ? `Vitruvian · ${MODE_LABELS[r.mode]}`
    : `Vitruvian · ${MODE_LABELS[r.mode]} · ${fmtKg(r.kgPerCable)} kg per cable`
  return {
    date: localIso(now),
    unit: 'kg',
    durationMin: Math.max(1, Math.ceil((r.endedAt - r.startedAt) / 60000)),
    name: 'Vitruvian',
    note: `${what} · ${clock(r.startedAt)}`,
    exercises: [{ exercise: exerciseId, sets: [{ reps, weight }] }],
  }
}
