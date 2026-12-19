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
import { buildForStep, runBuilt, builtLabel, defaultAsk } from '../lib/pick-apply.ts'
import { kindOfChoice, versionForToday } from '../lib/version-picker.ts'
import { previewSheet } from './StartSheets.jsx'

const ui = () => useUI.getState()
const store = () => useStore.getState()

/** Builds and runs one version for the day; the new routine id, or null (with a line saying so). */
function build(iso, programId, stepId, how, withIs, minutes) {
  const S = store().S
  let v = null
  try { v = buildForStep(S, { programId, stepId, how, with: withIs, minutes, exercises: allExercises(S), seed: Date.now() }) } catch { v = null }
  if (!v) { ui().toast(t('Nothing could be built for that. The day stays as it was.')); return null }
  const label = builtLabel(how, minutes)
  let id = null
  store().update(s => { id = runBuilt(s, programId, stepId, v, label, 'pick-' + uid(), iso) })
  if (id) ui().toast(t('Built for you: {0}', v.workout.name || label))
  return id
}

export function runPickForMe(opts = {}) {
  const iso = opts.iso || todayISO()
  if (opts.how && opts.programId && opts.step) {
    if (opts.how === 'free') return null
    return build(iso, opts.programId, opts.step.id, opts.how, opts.with || 'presets', opts.minutes || 30)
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
    id = how === 'free' ? null : build(iso, a.programId, a.step.id, how, a.choice.with, a.choice.minutes || 30)
  }
  if (!id) return null
  opts.close?.()
  ui().closeAll()
  if (iso === todayISO()) previewSheet([id])
  return id
}
