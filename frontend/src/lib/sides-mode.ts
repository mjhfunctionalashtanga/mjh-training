// Sides on one-sided exercises (MJH Training fork, owner 2026-12-18): the coach's default for a
// one-sided machine exercise in a session, set in Coach settings (components/CoachSettings.jsx).
// "both": every set of one side, then the other side ("Both sides, then switch", the default).
// "alternate": left, right, left, right, set by set ("Alternate by side").
// Stored as `S.vitSidesMode`, one plain synced setting (lib/sync-merge.js treats a top-level key it
// does not know as a setting; the server keeps unknown keys, api/sync-stamps.js keepUnknown). The
// trainer board reads it with sidesModeOf; a copy without it means "both".
export const SIDES_MODES = ['both', 'alternate'] as const
export type SidesMode = typeof SIDES_MODES[number]

/** The setting as stored: 'alternate' only on an exact match, else 'both'. */
export function sidesModeOf(S: { vitSidesMode?: unknown } | null | undefined): SidesMode {
  return S?.vitSidesMode === 'alternate' ? 'alternate' : 'both'
}
