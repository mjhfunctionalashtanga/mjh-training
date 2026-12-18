// The Vitruvian set settings as one plain JSON shape, shared by every device on an account (the web
// app, the iPhone app, the Apple TV app): stored on a routine's exercise slot as `vitruvian`, and on
// a logged set row next to `src: 'vitruvian'`. Documented in docs/dev/vitruvian.md, "Shared
// settings shape". Pure data: no frame builder, no Bluetooth, so plan-share.js may import it
// (gate.test.js lists it).
//
//   { "v": 1, "mode": "oldSchool", "kgPerCable": 5, "reps": 10 }
//   { "v": 1, "mode": "echo", "echoLevel": "hard", "eccentricPct": 75, "reps": 8 }
//   { "v": 1, "mode": "pump", "kgPerCable": 7.5, "justLift": true }
//
// Anything a reader does not know is dropped by cleanVitruvianSettings, never guessed.

export const VITRUVIAN_SHAPE_VERSION = 1
export const VITRUVIAN_SRC = 'vitruvian'

/** Every mode the shape can name. A device runs only those it supports (the web trainer: control.ts TRAINER_MODES). */
export const SHAPE_MODES = ['oldSchool', 'pump', 'tut', 'tutBeast', 'eccentricOnly', 'echo'] as const
export type ShapeMode = (typeof SHAPE_MODES)[number]
export const SHAPE_ECHO_LEVELS = ['hard', 'harder', 'hardest', 'epic'] as const
export type ShapeEchoLevel = (typeof SHAPE_ECHO_LEVELS)[number]

export interface VitruvianSettings {
  /** Shape version. */
  v: 1
  mode: ShapeMode
  /** Working reps 1..30 (warm-ups not counted). Absent when justLift. */
  reps?: number
  /** No rep target (Just Lift). Stored for other devices; the web trainer does not run it. */
  justLift?: true
  /** kg per cable, 0.5..100 in 0.5 steps. Every mode but Echo; the logged weight is twice this. */
  kgPerCable?: number
  /** Echo only. */
  echoLevel?: ShapeEchoLevel
  /** Echo only: eccentric load percent, 0..150 in whole numbers. */
  eccentricPct?: number
  /** kg per rep, -3..3; absent means 0. The web trainer runs only 0. */
  progressionKg?: number
  /**
   * Coaching cues for this exercise (coach-cues.ts): 'on', 'up' ("Up!" only) or 'off'; absent means
   * like the trainer's setting. Added 2026-12-17; a reader that does not know it drops it.
   */
  cues?: ShapeCues
}
export const SHAPE_CUES = ['on', 'up', 'off'] as const
export type ShapeCues = (typeof SHAPE_CUES)[number]

const num = (x: unknown): number | null => (typeof x === 'number' && Number.isFinite(x) ? x : null)

/** The shape cleaned of anything unknown or out of range, or null when it cannot describe a set. */
export function cleanVitruvianSettings(x: unknown): VitruvianSettings | null {
  if (!x || typeof x !== 'object' || Array.isArray(x)) return null
  const o = x as Record<string, unknown>
  if (o.v !== undefined && o.v !== 1) return null
  const mode = o.mode as ShapeMode
  if (!SHAPE_MODES.includes(mode)) return null
  const out: VitruvianSettings = { v: 1, mode }
  if (o.justLift === true) out.justLift = true
  else {
    const reps = num(o.reps)
    if (reps === null || !Number.isInteger(reps) || reps < 1 || reps > 30) return null
    out.reps = reps
  }
  if (mode === 'echo') {
    const level = o.echoLevel as ShapeEchoLevel
    const ecc = num(o.eccentricPct)
    if (!SHAPE_ECHO_LEVELS.includes(level) || ecc === null || !Number.isInteger(ecc) || ecc < 0 || ecc > 150) return null
    out.echoLevel = level
    out.eccentricPct = ecc
  } else {
    const kg = num(o.kgPerCable)
    if (kg === null || kg < 0.5 || kg > 100 || Math.round(kg * 2) !== kg * 2) return null
    out.kgPerCable = kg
    const prog = num(o.progressionKg)
    if (prog !== null && prog !== 0) {
      if (prog < -3 || prog > 3) return null
      out.progressionKg = prog
    }
  }
  if (SHAPE_CUES.includes(o.cues as ShapeCues)) out.cues = o.cues as ShapeCues
  return out
}

/** A logged set row marked as done on a Vitruvian, with the settings it ran. A new object. */
export function markVitruvianRow<T extends object>(row: T, settings: VitruvianSettings): T & { src: 'vitruvian', vit: VitruvianSettings } {
  return { ...row, src: VITRUVIAN_SRC, vit: { ...settings } }
}

/** Whether a logged set row was done on a Vitruvian (see markVitruvianRow). */
export function isVitruvianRow(row: unknown): boolean {
  return !!row && typeof row === 'object' && (row as { src?: unknown }).src === VITRUVIAN_SRC
}
