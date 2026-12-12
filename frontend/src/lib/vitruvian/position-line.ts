// Where a run is, in one line (MJH Training fork; docs/dev/vitruvian.md "Where you are"): a class or a
// Vitruvian only shelf workout ("A1 · Round 2 of 3 · Side 1", "Circuit 2 of 3"), or a Solo routine
// ("Exercise 2 of 4 · Set 1 of 3"). The set bar shows it between sets; during the countdown and the set
// the lift view, the camera overlay and the TV show the same line (build 15 lost it once a set started:
// "The next set when I start doesn't show what the round or row or position is"). Pure.
import { t } from '../i18n.js'

export interface PositionPart {
  name?: string
  superset?: { tag: string, round: number, rounds: number, side?: number } | null
}
export interface PositionClass { name?: string, parts: readonly PositionPart[] }

/** A class or shelf part: "A1 · Round 2 of 3 · Side 1"; several circuits: "Circuit 2 of 3"; else ''. */
export function classPosition(cls: PositionClass | null | undefined, part: number): string {
  if (!cls || !Array.isArray(cls.parts) || !cls.parts.length) return ''
  const p = cls.parts[part]
  const ss = p?.superset
  if (ss) return [ss.tag, t('Round {0} of {1}', ss.round, ss.rounds), ss.side ? t('Side {0}', ss.side) : ''].filter(Boolean).join(' · ')
  return cls.parts.length > 1 ? t('Circuit {0} of {1}', part + 1, cls.parts.length) : ''
}

/** A Solo routine: "Exercise 2 of 4 · Set 1 of 3"; '' when there is none or it is done. */
export function soloPosition(run: { step: number, done: number } | null | undefined, steps: ReadonlyArray<{ sets: number }> | null | undefined): string {
  if (!run || !steps || run.step < 0 || run.step >= steps.length) return ''
  const st = steps[run.step] as { sets: number }
  return `${t('Exercise {0} of {1}', run.step + 1, steps.length)} · ${t('Set {0} of {1}', Math.min(run.done + 1, st.sets), st.sets)}`
}

/** The line shown during a set: the position, then what is lifted (the part's name or the exercise). */
export function positionLine(position: string, what = ''): string {
  return [position, what].map(x => String(x || '').trim()).filter(Boolean).join(' · ')
}
