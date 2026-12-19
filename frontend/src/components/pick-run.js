// What Pick for me does (MJH Training fork, owner 2026-12-18), set as PlanSheets' picker.
//   With a choice (the Quick change rows: { iso, programId, step, how, with, minutes }): builds
//   that version of the step (lib/pick-apply.ts → lib/pick-for-me.ts) and runs it for that day only.
//   With nothing said ({ iso, close, stepId? }, from a day, Home, Choose a workout): the program's
//   step for that day with its last choice and its own length; a saved version that fits runs, else
//   one is built; then its preview opens, Start at its foot.
//   Without a program running: an honest line, nothing invented.
import { useStore } from '../store/useStore.js'
import { useUI } from '../store/useUI.js'
import { t } from '../lib/i18n.js'
import { todayISO, uid } from '../lib/format.js'
import { allExercises } from '../lib/exercises.js'
import { calendarRange } from '../lib/plan-calendar.ts'
import { buildForStep, runBuilt, keepBuilt, builtLabel, defaultAsk } from '../lib/pick-apply.ts'
import { kindOfChoice, versionForToday } from '../lib/version-picker.ts'
import { previewSheet } from './StartSheets.jsx'

const ui = () => useUI.getState()
const store = () => useStore.getState()

/**
 * A build to look at, in memory only (the Quick change rows): nothing is saved until Start or
 * "Use this from now on" (saveBuilt). `bar`: "I have a pull-up bar". Null when nothing fits.
 */
export function buildPreview({ programId, stepId, how, with: withIs, minutes, bar }) {
  const S = store().S
  try {
    return buildForStep(S, { programId, stepId, how, with: withIs, minutes, exercises: allExercises(S), kit: bar ? ['pullupBar'] : [], seed: `${stepId}|${how}|${withIs}|${minutes}|${bar ? 1 : 0}` })
  } catch { return null }
}

/** Saves a build as a routine and runs it for the day (kept from now on with `keep`); the routine id. */
export function saveBuilt(iso, programId, stepId, v, { keep = false } = {}) {
  const how = v.continuity?.how || 'sets'
  const label = builtLabel(how, v.continuity?.minutes || v.minutes?.target || 30)
  let id = null
  store().update(s => {
    id = runBuilt(s, programId, stepId, v, label, 'pick-' + uid(), iso)
    if (id && keep) keepBuilt(s, programId, stepId, id)
  })
  return id
}

/** Builds and runs one version for the day (Pick for me, asked outright); the routine id, or null. */
function build(iso, programId, stepId, how, withIs, minutes, bar) {
  const v = buildPreview({ programId, stepId, how, with: withIs, minutes, bar })
  if (!v) { ui().toast(t('Nothing could be built for that. The day stays as it was.')); return null }
  const id = saveBuilt(iso, programId, stepId, v)
  if (id) ui().toast(t('Built for you: {0}', v.workout.name || builtLabel(how, minutes)))
  return id
}

export function runPickForMe(opts = {}) {
  const iso = opts.iso || todayISO()
  if (opts.how && opts.programId && opts.step) {
    if (opts.how === 'free') return null
    return build(iso, opts.programId, opts.step.id, opts.how, opts.with || 'presets', opts.minutes || 30, opts.bar)
  }
  const S = store().S
  const planned = calendarRange(S, iso, iso, todayISO())[iso]?.planned?.find(p => p.step) || null
  const a = defaultAsk(S, opts.stepId || planned?.step?.stepId || null)
  if (!a) { ui().toast(t('Start a program and Pick for me builds its days.')); return null }
  let id = null
  if (a.resolved.kind === 'saved') {
    id = a.resolved.version.routineId
    store().update(s => { if (a.step.pick !== id) versionForToday(s, a.programId, a.step.id, id, iso) })
  } else if (a.resolved.kind === 'build') {
    const how = kindOfChoice(a.choice)
    id = how === 'free' ? null : build(iso, a.programId, a.step.id, how, a.choice.with, a.choice.minutes || 30, a.choice.bar)
  }
  if (!id) return null
  opts.close?.()
  ui().closeAll()
  if (iso === todayISO()) previewSheet([id])
  return id
}
