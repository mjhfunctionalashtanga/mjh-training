// Sides on one-sided exercises (MJH Training fork, owner 2026-12-18): the coach's default for a
// one-sided machine exercise in a session, set in Coach settings (components/CoachSettings.jsx).
// Training together (lib/machine-rotation.ts), two people A and B:
// "both": "Both sides, then switch": A left, A right, then B left, B right. The default.
// "alternate": "Alternate by side": A left, B left, A right, B right.
// "programmed": "As programmed" (owner 2026-12-19): the routine lists each side on its own.
// Stored as `S.vitSidesMode`, one plain synced setting (lib/sync-merge.js treats a top-level key it
// does not know as a setting; the server keeps unknown keys, api/sync-stamps.js keepUnknown). The
// trainer board reads it with sidesModeOf; a copy without it means "both".
export const SIDES_MODES = ['both', 'alternate', 'programmed'] as const
export type SidesMode = typeof SIDES_MODES[number]

/** The setting as stored: 'alternate' or 'programmed' only on an exact match, else 'both'. */
export function sidesModeOf(S: { vitSidesMode?: unknown } | null | undefined): SidesMode {
  const v = S?.vitSidesMode
  return v === 'alternate' || v === 'programmed' ? v : 'both'
}

// The Coaching cues default, read for Coach settings outside the Vitruvian folder (the gate,
// lib/vitruvian/gate.test.js, lets only a few files import it). A copy of coachCuesOf in
// lib/vitruvian/coach-cues.ts: change both together (sides-mode.test.js compares them).
export const COACH_CUE_MODES = ['on', 'up', 'off'] as const
export type CoachCueMode = typeof COACH_CUE_MODES[number]

/** S.vitCoachCues as set, else ON when the rep sounds are Voice, else OFF. */
export function coachCuesSetting(S: { vitCoachCues?: unknown, vitRepSounds?: unknown } | null | undefined): CoachCueMode {
  const v = S?.vitCoachCues
  if (typeof v === 'string' && (COACH_CUE_MODES as readonly string[]).includes(v)) return v as CoachCueMode
  return S?.vitRepSounds === 'voice' ? 'on' : 'off'
}
