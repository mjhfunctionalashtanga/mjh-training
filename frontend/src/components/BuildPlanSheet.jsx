// Build a plan (MJH Training fork, owner 2026-12-18): Plan's way in when no program runs. Three
// steps: start from (a program you have, your own routines, or Pick for me), the days, and how you
// like to train (the Quick change chips, used for every day). Start plan saves a program of steps
// and starts it (lib/build-plan.ts); the toast offers Undo.
import { useMemo, useState } from 'react'
import { useStore } from '../store/useStore.js'
import { useUI } from '../store/useUI.js'
import { t, tn } from '../lib/i18n.js'
import { DAYS } from '../lib/format.js'
import { shortName } from '../lib/routine-meta.ts'
import { HOW, CIRCUITS, WITH, DURATIONS } from '../lib/version-picker.ts'
import { buildPlan, undoBuild, defaultDays, ownRoutines, startablePrograms, MIN_DAYS, MAX_DAYS } from '../lib/build-plan.ts'
import { exInfoOf } from './RoutineFinder.jsx'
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
  const [source, setSource] = useState(programs[0] ? { from: 'program', programId: programs[0].id } : { from: 'routines', routineIds: [] })
  const [days, setDays] = useState(() => defaultDays(S))
  const [way, setWay] = useState({ how: 'sets', with: 'presets', minutes: 45 })
  const picked = source.from === 'routines' ? source.routineIds : []
  const ready1 = source.from !== 'routines' || picked.length >= MIN_DAYS
  const ready2 = days.length >= 1

  const toggleRoutine = id => setSource(s => {
    const ids = s.routineIds.includes(id) ? s.routineIds.filter(x => x !== id) : s.routineIds.length < MAX_DAYS ? [...s.routineIds, id] : s.routineIds
    return { from: 'routines', routineIds: ids }
  })
  const start = () => {
    const src = source.from === 'pick' ? { from: 'pick', count: Math.max(MIN_DAYS, days.length) } : source
    let made = null
    update(s => { made = buildPlan(s, { source: src, days, way, name: t('My plan'), person: me }, { exInfo: exInfoOf(S.customEx) }) })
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
        {programs.map(p => row(source.from === 'program' && source.programId === p.id, () => setSource({ from: 'program', programId: p.id }), 'calendar', p.name,
          tn('{0} step', '{0} steps', p.steps.length), 'program-' + p.id))}
        {mine.length >= MIN_DAYS && row(source.from === 'routines', () => setSource({ from: 'routines', routineIds: picked }), 'list', t('My routines'),
          t('Pick {0} to {1}, one a day', MIN_DAYS, MAX_DAYS), 'routines')}
        {mine.length >= MIN_DAYS && row(source.from === 'pick', () => setSource({ from: 'pick' }), 'sparkles', t('Pick for me'),
          t('Days from your library, a spread of focus'), 'pick')}
      </div>
      {source.from === 'routines' && <div className="list bp-routines" data-plan-routines>
        {mine.map(r => <label key={r.id} className="item">
          <input type="checkbox" checked={picked.includes(r.id)} onChange={() => toggleRoutine(r.id)} />
          <div className="grow"><div className="tt">{shortName(r.name, { person: me }) || r.name}</div></div>
          {picked.includes(r.id) && <span className="tag acc">{picked.indexOf(r.id) + 1}</span>}
        </label>)}
      </div>}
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
