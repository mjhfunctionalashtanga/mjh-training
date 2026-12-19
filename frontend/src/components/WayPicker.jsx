// How to train a program's day (MJH Training fork, owner 2026-12-18), on Today and in Swap:
//   How?      Sets · Supersets · Circuits (AMRAP · EMOM · Timed) · Free reign
//   With?     No equipment · Vitruvian only · My presets (your own versions of the day)
//   Duration  15 · 20 · 30 · 45 · 60 min (the day's own length lit; never remembered)
// A tap runs the matching saved version for that day only (lib/version-picker.ts); "Use this from
// now on" keeps it. No saved version for the choice: the chip wears a sparkle ("built for you"),
// and a tap builds a PREVIEW in memory (components/pick-run.js → lib/pick-for-me.ts): its line and
// its exercises show here, and nothing is saved. Start (or "Use this from now on") saves it as a
// routine and runs it for the day; another chip replaces the preview. So a build you only looked
// at never reaches your library.
import { useMemo, useState } from 'react'
import { useStore } from '../store/useStore.js'
import { useUI } from '../store/useUI.js'
import { t, tn } from '../lib/i18n.js'
import { todayISO, exerciseNameText } from '../lib/format.js'
import { exOr } from '../lib/exercises.js'
import { equipmentOf } from '../lib/routine-meta.ts'
import { programmeById } from '../lib/programmes.js'
import {
  HOW, CIRCUITS, WITH, DURATIONS, resolve, savedChips, defaultChoice, rememberChoice, versionForToday, keepVersion, forTodayOnly,
  detailOf, kindOfChoice, classify, durationOf,
} from '../lib/version-picker.ts'
import { startOrPreview } from './StartSheets.jsx'
import { versionName } from './PlanSheets.jsx'
import { buildPreview, saveBuilt } from './pick-run.js'
import { EQUIPMENT_LABEL, exInfoOf } from './RoutineFinder.jsx'
import { keepBuilt } from '../lib/pick-apply.ts'
import { nav } from '../lib/nav.js'
import { Button } from './ui.jsx'
import Icon from './Icon.jsx'

const ui = () => useUI.getState()
const update = fn => useStore.getState().update(fn)
// The same test as Home's and the previews': the flag, and Bluetooth (or the iPhone app).
const machineHere = () => import.meta.env.VITE_VITRUVIAN === '1' &&
  ((typeof navigator !== 'undefined' && !!navigator.bluetooth) || (import.meta.env.VITE_MOBILE === '1' && globalThis.Capacitor?.getPlatform?.() === 'ios'))

/** Every word on the rows, in one place. */
export const WAY_WORDS = {
  how: () => t('How?'),
  with: () => t('With?'),
  duration: () => t('Duration'),
  sets: () => t('Sets'),
  superset: () => t('Supersets'),
  circuit: () => t('Circuits'),
  free: () => t('Free reign'),
  amrap: () => t('AMRAP'),
  emom: () => t('EMOM'),
  timed: () => t('Timed'),
  none: () => t('No equipment'),
  vitruvian: () => t('Vitruvian only'),
  presets: () => t('My presets'),
  minutes: n => t('{0} min', n),
  bar: () => t('I have a pull-up bar'),
}

export function Chip({ on, saved = true, off, onClick, attr, children }) {
  return <button type="button" className={'vchip' + (on ? ' on' : '') + (saved ? '' : ' built')} aria-pressed={!!on} aria-disabled={off || undefined}
    disabled={off} onClick={onClick} data-way={attr} title={saved ? undefined : t('Built for you')}>
    {children}{!saved && <Icon name="sparkles" className="vchip-spark" />}
  </button>
}

/**
 * The rows for `step` of program `programId`, the version it runs being `current` (a routine id),
 * on the day `iso` (today when left out).
 */
export default function WayPicker({ programId, step, current, iso = todayISO() }) {
  const S = useStore(s => s.S)
  const program = programmeById(S, programId)
  const exInfo = useMemo(() => exInfoOf(S.customEx), [S.customEx])
  const currentV = step?.versions.find(v => v.routineId === current) || null
  const [choice, setChoice] = useState(() => defaultChoice(program || {}, currentV, S.routines, exInfo))
  // The build being looked at, in memory only: { variant } or { none: true } when nothing fits.
  const [preview, setPreview] = useState(null)
  if (!step || !program) return null
  const res = resolve(step, choice, S.routines, exInfo)
  const chips = savedChips(step, choice, S.routines, exInfo)
  const free = choice.how === 'free'
  const presets = classify(step, S.routines, exInfo).filter(c => c.with === 'presets').map(c => c.version)
  const shown = res.kind === 'saved' ? res.version : res.kind === 'build' ? res.closest : null
  const rt = shown ? S.routines.find(r => r.id === shown.routineId) : null
  const today = forTodayOnly(program, step.id)

  const pick = next => {
    setChoice(next)
    update(s => { rememberChoice(s, programId, next) })
    const r = resolve(step, next, S.routines, exInfo)
    setPreview(null)
    if (r.kind === 'free') return
    if (r.kind === 'build') {
      const baseRt = r.request.base ? S.routines.find(x => x.id === r.request.base.routineId) : null
      const v = buildPreview({ programId, stepId: step.id, how: r.request.how, with: r.request.with, minutes: r.request.minutes ?? (baseRt ? durationOf(baseRt) : 30), bar: !!next.bar })
      setPreview(v ? { variant: v } : { none: true })
      return
    }
    if (r.version.routineId !== current) update(s => { versionForToday(s, programId, step.id, r.version.routineId, iso) })
  }
  // Start, or "Use this from now on", on a preview: saved now, run for the day.
  const savePreview = keep => {
    const id = saveBuilt(iso, programId, step.id, preview.variant, { keep })
    setPreview(null)
    return id
  }
  const kindSaved = k => (k === 'circuit' ? CIRCUITS.some(c => chips.how[c]) : k === 'free' ? true : chips.how[k])
  const words = { exercises: n => tn('{0} exercise', '{0} exercises', n), about: m => t('about {0} min', m) }
  const minutes = choice.minutes ?? (rt ? durationOf(rt) : null)
  const pv = preview?.variant?.workout || null
  const detail = pv ? detailOf(pv, EQUIPMENT_LABEL[equipmentOf(pv, exInfo)]?.() || '', words)
    : preview?.none ? t('Nothing could be built for that. The day stays as it was.')
    : free
    ? [t('An open session, nothing planned'), minutes ? t('about {0} min', minutes) : null].filter(Boolean).join(' · ')
    : res.kind === 'build' && choice.minutes && rt && durationOf(rt) !== choice.minutes
      ? [EQUIPMENT_LABEL[equipmentOf(rt, exInfo)]?.() || '', t('about {0} min', choice.minutes)].filter(Boolean).join(' · ')
      : detailOf(rt, rt ? EQUIPMENT_LABEL[equipmentOf(rt, exInfo)]?.() || '' : '', words)

  return <div className="ways" data-way-picker={step.id}>
    <div className="ways-row" role="group" aria-label={WAY_WORDS.how()}>
      <span className="ways-l">{WAY_WORDS.how()}</span>
      {HOW.map(h => <Chip key={h} attr={h} on={choice.how === h} saved={kindSaved(h)}
        onClick={() => pick({ ...choice, how: h, ...(h === 'circuit' ? { circuit: choice.circuit || CIRCUITS.find(c => chips.how[c]) || 'amrap' } : {}) })}>{WAY_WORDS[h]()}</Chip>)}
    </div>
    {choice.how === 'circuit' && <div className="ways-row ways-sub" role="group" aria-label={WAY_WORDS.circuit()}>
      {CIRCUITS.map(c => <Chip key={c} attr={c} on={choice.circuit === c} saved={chips.how[c]} onClick={() => pick({ ...choice, circuit: c })}>{WAY_WORDS[c]()}</Chip>)}
    </div>}
    <div className={'ways-row' + (free ? ' is-off' : '')} role="group" aria-label={WAY_WORDS.with()}>
      <span className="ways-l">{WAY_WORDS.with()}</span>
      {WITH.map(w => <Chip key={w} attr={w} on={!free && choice.with === w} off={free} saved={free || chips.with[w]}
        onClick={() => pick({ ...choice, with: w })}>{WAY_WORDS[w]()}</Chip>)}
    </div>
    {/* No equipment: a pull-up bar at hand or not (remembered with the choice). */}
    {!free && choice.with === 'none' && <label className="ways-row ways-sub ways-bar" data-way-bar>
      <input type="checkbox" checked={!!choice.bar} onChange={e => pick({ ...choice, bar: e.target.checked })} /> {WAY_WORDS.bar()}
    </label>}
    {!free && choice.with === 'presets' && presets.length > 1 && <div className="ways-row ways-sub" role="group" aria-label={WAY_WORDS.presets()}>
      {presets.map(v => <Chip key={v.routineId} attr={'preset-' + (v.label || 'gym')} on={shown?.routineId === v.routineId}
        onClick={() => {
          const c = classify(step, S.routines, exInfo).find(x => x.version.routineId === v.routineId)
          const kind = c?.kind || 'sets'
          const vr = S.routines.find(r => r.id === v.routineId)
          pick({ ...(CIRCUITS.includes(kind) ? { how: 'circuit', circuit: kind } : { how: kind }), with: 'presets', preset: v.routineId, minutes: vr ? durationOf(vr) : choice.minutes })
        }}>{versionName(v.label)}</Chip>)}
    </div>}
    <div className="ways-row" role="group" aria-label={WAY_WORDS.duration()}>
      <span className="ways-l">{WAY_WORDS.duration()}</span>
      {DURATIONS.map(d => <Chip key={d} attr={'min-' + d} on={choice.minutes === d} saved={chips.minutes[d]} onClick={() => pick({ ...choice, minutes: d })}>{WAY_WORDS.minutes(d)}</Chip>)}
    </div>
    {detail && <div className="ways-detail" data-way-detail>{detail}</div>}
    {pv && <ol className="ways-list" data-way-preview aria-label={t('In this workout')}>
      {(pv.ex || []).filter(Boolean).slice(0, 8).map((e, i) => <li key={e.id + ':' + i}>{exerciseNameText(exOr(String(e.id)))}</li>)}
      {(pv.ex || []).length > 8 && <li className="more">{tn('{0} more exercise', '{0} more exercises', pv.ex.length - 8)}</li>}
    </ol>}
    {pv && <div className="ways-acts">
      <Button variant="primary" size="sm" icon="play" data-way-start
        onClick={() => { const id = savePreview(false); if (!id) return; ui().closeAll(); if (iso === todayISO()) startOrPreview([id], { preview: false }) }}>{iso === todayISO() ? t('Start') : t('Plan it')}</Button>
      <Button size="sm" data-way-keep onClick={() => { if (savePreview(true)) ui().toast(t('{0}: {1} from now on.', step.name, pv.name || '')) }}>{t('Use this from now on')}</Button>
    </div>}
    {!pv && <div className="ways-acts">
      {free && <Button variant="tinted" size="sm" icon="play" data-way-free-start
        onClick={() => { ui().closeAll(); startOrPreview([], { preview: false }) }}>{t('Start an open session')}</Button>}
      {/* On the machine: the trainer, where Quick (Just Lift) is one tap. Only where it can run. */}
      {free && machineHere() && <Button variant="tinted" size="sm" icon="dumbbell" data-way-trainer
        onClick={() => { ui().closeAll(); nav('/vitruvian') }}>{t('Open the Vitruvian trainer')}</Button>}
      {!free && today && <Button size="sm" data-way-keep
        onClick={() => { update(s => { if (rt?.built) keepBuilt(s, programId, step.id, rt.id); else keepVersion(s, programId, step.id) }); ui().toast(t('{0}: {1} from now on.', step.name, versionName(shown?.label))) }}>{t('Use this from now on')}</Button>}
      {!free && today && <span className="ways-today">{t('For today only')}</span>}
    </div>}
    <span hidden data-way-kind={kindOfChoice(choice)} />
  </div>
}
