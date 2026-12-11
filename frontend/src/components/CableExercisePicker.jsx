// The Vitruvian trainer's exercise picker (MJH Training fork): the cable exercises the machine at
// the gym can do (lib/cable-exercises.ts decides which, and with which attachment), with a search
// and three ways to list them: by target area, A to Z, or by attachment. One tap picks and closes.
import { useEffect, useMemo, useState } from 'react'
import { useStore } from '../store/useStore.js'
import { useUI } from '../store/useUI.js'
import { t } from '../lib/i18n.js'
import { exerciseNameText } from '../lib/format.js'
import { allExercises, searchExercises, warmSearch } from '../lib/exercises.js'
import { cableExercises, groupCable } from '../lib/cable-exercises.ts'
import Icon from './Icon.jsx'
import { SearchField, Segmented } from './ui.jsx'

/** Thunks, so each label is a literal t() the string checks can see. */
const AREA_LABEL = {
  chest: () => t('Chest'), back: () => t('Back muscles'), shoulders: () => t('Shoulders'), arms: () => t('Arms'),
  core: () => t('Core'), legs: () => t('Legs'), glutes: () => t('Glutes'), other: () => t('Other'),
}
const GEAR_LABEL = {
  handles: () => t('Handles'), bar: () => t('Bar'), ankleStraps: () => t('Ankle straps'),
  strapCouplers: () => t('Strap couplers'), squatBelt: () => t('Squat belt'), bench: () => t('Bench'),
}
const MODES = [
  { value: 'area', label: () => t('By target area') },
  { value: 'az', label: () => t('A to Z') },
  { value: 'equipment', label: () => t('By equipment') },
]

function CableExercisePicker({ current, onPick, close }) {
  const st = useStore(s => s.S)
  const [q, setQ] = useState('')
  const [mode, setMode] = useState('area')
  const items = useMemo(() => cableExercises(allExercises(st)), [st.customEx, st.exMerged]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { warmSearch(items.map(x => x.ex)) }, [items])
  const found = useMemo(() => {
    if (!q.trim()) return items
    const hits = new Set(searchExercises(items.map(x => x.ex), q))
    return items.filter(x => hits.has(x.ex))
  }, [items, q])
  const groups = groupCable(found, mode, exerciseNameText)
  const title = key => mode === 'area' ? (AREA_LABEL[key] || AREA_LABEL.other)() : mode === 'equipment' ? GEAR_LABEL[key]?.() || key : key
  const sub = x => [(AREA_LABEL[x.area] || AREA_LABEL.other)(), GEAR_LABEL[x.attachment](), x.bench ? GEAR_LABEL.bench() : ''].filter(Boolean).join(' · ')
  const pick = ex => { close(); onPick(ex) }

  return <div data-cable-picker>
    <h3 style={{ marginBottom: 10 }}>{t('Exercise')}</h3>
    <div className="picker-search">
      <SearchField value={q} onChange={e => setQ(e.target.value)} onClear={() => setQ('')}
        placeholder={t('Search cable exercises')} aria-label={t('Search cable exercises')} data-cable-search />
    </div>
    <div style={{ margin: '10px 0 4px' }} data-cable-mode>
      <Segmented options={MODES.map(m => ({ value: m.value, label: m.label() }))} value={mode} onChange={setMode} />
    </div>
    {groups.map(g => <section key={`${mode}-${g.key}`} aria-label={title(g.key)} data-cable-group={g.key}>
      {/* By equipment, each header carries its count ("Bar · 9"). */}
      <h4 className="sec">{mode === 'equipment' ? `${title(g.key)} · ${g.items.length}` : title(g.key)}</h4>
      <div className="list">
        {g.items.map(x => {
          const on = String(x.ex.id) === String(current)
          return <button key={`${g.key}-${x.ex.id}`} type="button" className="item" aria-pressed={on} onClick={() => pick(x.ex)} data-cable-ex={x.ex.id}>
            <span className="grow item-open"><span className="tt">{exerciseNameText(x.ex)}</span><span className="ss">{sub(x)}</span></span>
            {on && <Icon name="check" className="chev" />}
          </button>
        })}
      </div>
    </section>)}
    {!groups.length && <div className="empty">{t('No exercise matches that.')}</div>}
  </div>
}

/** Opens the picker; `onPick(ex)` gets the exercise, after the sheet has closed. */
export const cableExercisePicker = ({ current, onPick }) =>
  useUI.getState().openSheet(close => <CableExercisePicker current={current} onPick={onPick} close={close} />)
