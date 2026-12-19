// Build a plan (MJH Training fork, owner 2026-12-18): Plan's way in when no program runs. Three
// steps: start from (My routines: your programs and your own routines; All routines: the whole
// library you can see, the app's own included; or Pick for me), the days, and how you like to train (the Quick change chips, used for every day). Start plan saves a program of steps
// and starts it (lib/build-plan.ts); the toast offers Undo.
import { useMemo, useState } from 'react'
import { useStore } from '../store/useStore.js'
import { useUI } from '../store/useUI.js'
import { t, tn } from '../lib/i18n.js'
import { DAYS } from '../lib/format.js'
import { shortName } from '../lib/routine-meta.ts'
import { HOW, CIRCUITS, WITH, DURATIONS } from '../lib/version-picker.ts'
import { buildPlan, undoBuild, defaultDays, ownRoutines, startablePrograms, MIN_DAYS, MAX_DAYS } from '../lib/build-plan.ts'
import { libraryRoutines } from '../lib/starter.js'
import { cleanRoster, memberNames } from '../lib/coach-roster.js'
import { exInfoOf, useCatalogue, RoutineFinder } from './RoutineFinder.jsx'
import { useAppMode } from './app-mode.js'
import { WAY_WORDS, Chip } from './WayPicker.jsx'
import { Button } from './ui.jsx'
import Icon from './Icon.jsx'

const ui = () => useUI.getState()
const update = fn => useStore.getState().update(fn)
// Mon-first, Sunday last.
const WEEK = [1, 2, 3, 4, 5, 6, 0]
const SPREAD = { 2: [1, 4], 3: [1, 3, 5], 4: [1, 2, 4, 5], 5: [1, 2, 3, 4, 5], 6: [1, 2, 3, 4, 5, 6] }

function BuildPlan({ close }) {
  const S = useStore(s => s.S)
  const me = String(useStore(s => s.user)?.name || '').trim().split(/\s+/)[0] || ''
  const programs = startablePrograms(S)
  const mine = useMemo(() => ownRoutines(S), [S.routines]) // eslint-disable-line react-hooks/exhaustive-deps
  const [step, setStep] = useState(1)
  // Step 1: which of the three choices is open, and what is picked under each.
  const [mode, setMode] = useState(programs.length || mine.length ? 'mine' : 'all')
  const [programId, setProgramId] = useState(programs[0]?.id || null)
  const [pickedMine, setPickedMine] = useState([])
  const [pickedAll, setPickedAll] = useState([])
  const [days, setDays] = useState(() => defaultDays(S))
  const [way, setWay] = useState({ how: 'sets', with: 'presets', minutes: 45 })
  const library = useMemo(() => libraryRoutines(), [])
  const source = mode === 'pick' ? { from: 'pick' }
    : mode === 'mine' ? (programId ? { from: 'program', programId } : { from: 'routines', routineIds: pickedMine })
      : { from: 'routines', routineIds: pickedAll }
  const ready1 = source.from !== 'routines' || source.routineIds.length >= MIN_DAYS
  const ready2 = days.length >= 1

  const toggle = (list, id) => (list.includes(id) ? list.filter(x => x !== id) : list.length < MAX_DAYS ? [...list, id] : list)
  const toggleMine = id => { setProgramId(null); setPickedMine(l => toggle(l, id)) }
  const toggleAll = id => setPickedAll(l => toggle(l, id))
  const start = () => {
    const src = source.from === 'pick' ? { from: 'pick', count: Math.max(MIN_DAYS, days.length) } : source
    let made = null
    const lib = mode === 'all' ? library : undefined
    update(s => { made = buildPlan(s, { source: src, days, way, name: t('My plan'), person: me, library: lib }, { exInfo: exInfoOf(S.customEx) }) })
    if (!made) { ui().toast(t('That plan needs at least two workouts.')); return }
    close()
    const snap = made.snap
    ui().toast(t('Your plan started.'), { action: t('Undo'), onAction: () => update(s => undoBuild(s, snap)) })
  }
  const row = (on, onClick, icon, title, sub, attr) => <button type="button" className={'item' + (on ? ' on' : '')} aria-pressed={on} onClick={onClick} data-plan-source={attr}>
    <span className="lrow-i"><Icon name={icon} /></span>
    <div className="grow"><div className="tt">{title}</div>{sub && <div className="ss">{sub}</div>}</div>
    {on && <Icon name="check" className="chev" />}
  </button>

  return <div data-build-plan={step}>
    <div className="pday-sub">{t('Step {0} of {1}', step, 3)}</div>
    {step === 1 && <>
      <h3 style={{ marginBottom: 10 }}>{t('Start from')}</h3>
      <div className="list" style={{ marginBottom: 12 }}>
        {row(mode === 'mine', () => setMode('mine'), 'list', t('My routines'),
          programs.length ? t('Your programs and your own routines') : t('Pick {0} to {1}, one a day', MIN_DAYS, MAX_DAYS), 'mine')}
        {row(mode === 'all', () => setMode('all'), 'magnifier', t('All routines'),
          t('Everything in the library, pick {0} to {1}', MIN_DAYS, MAX_DAYS), 'all')}
        {mine.length >= MIN_DAYS && row(mode === 'pick', () => setMode('pick'), 'sparkles', t('Pick for me'),
          t('Days from your library, a spread of focus'), 'pick')}
      </div>
      {mode === 'mine' && <>
        {programs.length > 0 && <>
          <div className="sect-t">{t('Programs')}</div>
          <div className="list" data-plan-programs style={{ marginBottom: 12 }}>
            {programs.map(p => row(programId === p.id, () => setProgramId(programId === p.id ? null : p.id), 'calendar', p.name,
              tn('{0} step', '{0} steps', p.steps.length), 'program-' + p.id))}
          </div>
        </>}
        {mine.length > 0 && <>
          {programs.length > 0 && <div className="sect-t">{t('Or pick {0} to {1} routines, one a day', MIN_DAYS, MAX_DAYS)}</div>}
          <div className="list bp-routines" data-plan-routines>
            {mine.map(r => <label key={r.id} className="item">
              <input type="checkbox" checked={!programId && pickedMine.includes(r.id)} onChange={() => toggleMine(r.id)} />
              <div className="grow"><div className="tt">{shortName(r.name, { person: me }) || r.name}</div></div>
              {!programId && pickedMine.includes(r.id) && <span className="tag acc">{pickedMine.indexOf(r.id) + 1}</span>}
            </label>)}
          </div>
        </>}
      </>}
      {mode === 'all' && <AllRoutines library={library} picked={pickedAll} onToggle={toggleAll} />}
    </>}
    {step === 2 && <>
      <h3 style={{ marginBottom: 10 }}>{t('Days')}</h3>
      <div className="ways">
        <div className="ways-row" role="group" aria-label={t('Days a week')}>
          <span className="ways-l">{t('Days a week')}</span>
          {[2, 3, 4, 5, 6].map(n => <Chip key={n} attr={'n-' + n} on={days.length === n} onClick={() => setDays(SPREAD[n])}>{String(n)}</Chip>)}
        </div>
        <div className="ways-row" role="group" aria-label={t('Which days')}>
          <span className="ways-l">{t('Which days')}</span>
          {WEEK.map(d => <Chip key={d} attr={'d-' + d} on={days.includes(d)}
            onClick={() => setDays(x => (x.includes(d) ? x.filter(y => y !== d) : [...x, d].sort()))}>{t(DAYS[d])}</Chip>)}
        </div>
      </div>
    </>}
    {step === 3 && <>
      <h3 style={{ marginBottom: 4 }}>{t('How you like to train')}</h3>
      <p className="sub" style={{ marginBottom: 10 }}>{t('Every day opens on this. You can change any day in Choose a workout.')}</p>
      <div className="ways">
        <div className="ways-row" role="group" aria-label={WAY_WORDS.how()}>
          <span className="ways-l">{WAY_WORDS.how()}</span>
          {HOW.filter(h => h !== 'free').map(h => <Chip key={h} attr={h} on={way.how === h}
            onClick={() => setWay(w => ({ ...w, how: h, ...(h === 'circuit' ? { circuit: w.circuit || 'amrap' } : {}) }))}>{WAY_WORDS[h]()}</Chip>)}
        </div>
        {way.how === 'circuit' && <div className="ways-row ways-sub">
          {CIRCUITS.map(c => <Chip key={c} attr={c} on={way.circuit === c} onClick={() => setWay(w => ({ ...w, circuit: c }))}>{WAY_WORDS[c]()}</Chip>)}
        </div>}
        <div className="ways-row" role="group" aria-label={WAY_WORDS.with()}>
          <span className="ways-l">{WAY_WORDS.with()}</span>
          {WITH.map(w => <Chip key={w} attr={w} on={way.with === w} onClick={() => setWay(x => ({ ...x, with: w }))}>{WAY_WORDS[w]()}</Chip>)}
        </div>
        {way.with === 'none' && <label className="ways-row ways-sub ways-bar">
          <input type="checkbox" checked={!!way.bar} onChange={e => setWay(x => ({ ...x, bar: e.target.checked }))} /> {WAY_WORDS.bar()}
        </label>}
        <div className="ways-row" role="group" aria-label={WAY_WORDS.duration()}>
          <span className="ways-l">{WAY_WORDS.duration()}</span>
          {DURATIONS.map(d => <Chip key={d} attr={'min-' + d} on={way.minutes === d} onClick={() => setWay(x => ({ ...x, minutes: d }))}>{WAY_WORDS.minutes(d)}</Chip>)}
        </div>
      </div>
    </>}
    <div className="bp-foot">
      {step > 1 && <Button data-plan-back onClick={() => setStep(step - 1)}>{t('Back')}</Button>}
      {step < 3 && <Button variant="primary" data-plan-next disabled={step === 1 ? !ready1 : !ready2} onClick={() => setStep(step + 1)}>{t('Next')}</Button>}
      {step === 3 && <Button variant="primary" icon="play" data-plan-start onClick={start}>{t('Start plan')}</Button>}
    </div>
  </div>
}

/** "All routines": the library you can see plus the app's own, searchable, as checkboxes. */
function AllRoutines({ library, picked, onToggle }) {
  const S = useStore(s => s.S)
  const [, , coaches] = useAppMode()
  const routines = useMemo(() => [...(Array.isArray(S.routines) ? S.routines : []).filter(r => r && !(r.built && !r.built.kept)), ...library],
    [S.routines, library])
  const all = useCatalogue(routines, { coach: coaches, people: memberNames(cleanRoster(S.coachPeople)) })
  const items = useMemo(() => all.map(it => (it.rt?.builtin ? { ...it, collection: 'app', group: 'app' } : it)), [all])
  return <div data-plan-all>
    <div className="pday-sub" data-plan-picked>{t('Picked: {0}', picked.length)}</div>
    <RoutineFinder items={items} collections={coaches} row={(it, title, sub) => <label key={it.id} className="item">
      <input type="checkbox" checked={picked.includes(it.id)} onChange={() => onToggle(it.id)} data-plan-all-routine={it.id} />
      <div className="grow"><div className="tt">{title}</div>{sub && <div className="ss">{sub}</div>}</div>
      {picked.includes(it.id) && <span className="tag acc">{picked.indexOf(it.id) + 1}</span>}
    </label>} />
  </div>
}

export const buildPlanSheet = () => ui().openSheet(close => <BuildPlan close={close} />)

/** Plan's top when no program runs: one clear way in. */
export function BuildPlanCard() {
  return <div className="card bp-card" data-build-plan-card>
    <div className="grow">
      <div className="bp-t">{t('No plan yet')}</div>
      <div className="bp-s">{t('Pick your days and how you like to train. The calendar fills in.')}</div>
    </div>
    <Button variant="primary" icon="plus" data-build-plan-open onClick={buildPlanSheet}>{t('Build a plan')}</Button>
  </div>
}
