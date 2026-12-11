// The Vitruvian trainer's exercise picker (MJH Training fork): the cable exercises the machine at
// the gym can do (lib/cable-exercises.ts decides which, and with which attachment), with a search
// and three ways to list them: by target area, A to Z, or by attachment. One tap picks and closes.
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { useStore } from '../store/useStore.js'
import { useUI } from '../store/useUI.js'
import { t } from '../lib/i18n.js'
import { exerciseNameText } from '../lib/format.js'
import { allExercises, searchExercises, warmSearch } from '../lib/exercises.js'
import { cableExercises, groupCable, cableChips, filterGroups, commonFirstWord, shortName } from '../lib/cable-exercises.ts'
import Icon from './Icon.jsx'
import { SearchField, Segmented } from './ui.jsx'

/** Thunks, so each label is a literal t() the string checks can see. */
const AREA_LABEL = {
  chest: () => t('Chest'), back: () => t('Back muscles'), shoulders: () => t('Shoulders'),
  biceps: () => t('Biceps'), triceps: () => t('Triceps'), forearms: () => t('Forearms'),
  core: () => t('Core'), glutes: () => t('Glutes'), legs: () => t('Legs'), hamstrings: () => t('Hamstrings'),
  calves: () => t('Calves'), other: () => t('Other'),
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
const FILTER_LABEL = { area: () => t('Filter by target area'), equipment: () => t('Filter by equipment') }

function CableExercisePicker({ current, onPick, close }) {
  const st = useStore(s => s.S)
  const [q, setQ] = useState('')
  const [mode, setMode] = useState('area')
  // One chip per mode, kept while the picker is open: back to By target area finds Back still picked.
  const [chip, setChip] = useState({ area: 'all', equipment: 'all' })
  const items = useMemo(() => cableExercises(allExercises(st)), [st.customEx, st.exMerged]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { warmSearch(items.map(x => x.ex)) }, [items])
  const found = useMemo(() => {
    if (!q.trim()) return items
    const hits = new Set(searchExercises(items.map(x => x.ex), q))
    return items.filter(x => hits.has(x.ex))
  }, [items, q])
  const common = useMemo(() => commonFirstWord(items.map(x => exerciseNameText(x.ex))), [items])
  const filtered = mode !== 'az'
  const chips = filtered ? cableChips(items, found, mode) : []
  const picked = filtered ? chip[mode] : 'all'
  const groups = filterGroups(groupCable(found, mode, exerciseNameText), picked)
  const title = key => mode === 'area' ? (AREA_LABEL[key] || AREA_LABEL.other)() : mode === 'equipment' ? GEAR_LABEL[key]?.() || key : key
  const chipLabel = key => key === 'all' ? t('All') : title(key)
  // The section already says the area (or the gear): the row says the rest.
  const sub = x => [
    mode === 'area' ? '' : (AREA_LABEL[x.area] || AREA_LABEL.other)(),
    mode === 'equipment' ? '' : GEAR_LABEL[x.attachment](),
    x.bench && mode !== 'equipment' ? GEAR_LABEL.bench() : '',
  ].filter(Boolean).join(' · ')
  const pick = ex => { close(); onPick(ex) }

  // The section headers stick just under the bar (search and chips), whatever its height.
  const bar = useRef(null)
  const [barH, setBarH] = useState(0)
  useLayoutEffect(() => {
    const el = bar.current
    if (!el) return undefined
    const measure = () => setBarH(el.offsetHeight || 0)
    measure()
    if (typeof ResizeObserver !== 'function') return undefined
    const ro = new ResizeObserver(measure)
    ro.observe(el)
    return () => ro.disconnect()
  }, [])

  return <div data-cable-picker className="cxp" style={{ '--cxp-top': `${barH}px` }}>
    <h3 style={{ marginBottom: 10 }}>{t('Exercise')}</h3>
    <div style={{ margin: '0 0 10px' }} data-cable-mode>
      <Segmented options={MODES.map(m => ({ value: m.value, label: m.label() }))} value={mode} onChange={setMode} />
    </div>
    <div className="picker-search cxp-bar" ref={bar}>
      <SearchField value={q} onChange={e => setQ(e.target.value)} onClear={() => setQ('')}
        placeholder={t('Search cable exercises')} aria-label={t('Search cable exercises')} data-cable-search />
      {filtered && <div className="chips cxp-chips" role="group" aria-label={FILTER_LABEL[mode]()} data-cable-chips={mode}>
        {chips.map(c => <button key={c.key} type="button" className={'chip nocap' + (c.key === picked ? ' on' : '')}
          aria-pressed={c.key === picked} onClick={() => setChip(s => ({ ...s, [mode]: c.key }))} data-cable-chip={c.key}>
          {chipLabel(c.key)} <span className="dim" data-cable-count>{c.count}</span>
        </button>)}
      </div>}
    </div>
    {groups.map(g => <section key={`${mode}-${g.key}`} aria-label={title(g.key)} data-cable-group={g.key}>
      {/* Each header carries its count ("Bar · 9"), and stays in view while its rows scroll. */}
      <h4 className="sec cxp-head">{filtered ? `${title(g.key)} · ${g.items.length}` : title(g.key)}</h4>
      <div className="list">
        {g.items.map(x => {
          const on = String(x.ex.id) === String(current)
          const full = exerciseNameText(x.ex)
          return <button key={`${g.key}-${x.ex.id}`} type="button" className="item" aria-pressed={on} title={full} onClick={() => pick(x.ex)} data-cable-ex={x.ex.id}>
            <span className="grow item-open"><span className="tt">{shortName(full, common)}</span>{sub(x) && <span className="ss">{sub(x)}</span>}</span>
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
