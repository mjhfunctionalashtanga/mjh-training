// Plan's sheets and cards (MJH Training fork, owner 2026-12-18): the day a calendar tap opens, Swap
// and Move, a program and its versions, starting one, and the review that sorts a long plan.
// What they change goes through the pure helpers (lib/plan-day.ts, lib/step-programs.ts,
// lib/program-proposal.ts) inside one store update each, so sync sees ordinary edits.
import { useMemo, useState } from 'react'
import { useStore } from '../store/useStore.js'
import { useUI } from '../store/useUI.js'
import { t, tn } from '../lib/i18n.js'
import { fmtDate, todayISO, exerciseNameText, DAYS } from '../lib/format.js'
import { exOr } from '../lib/exercises.js'
import { cleanRoster, memberNames } from '../lib/coach-roster.js'
import { routineTags } from '../lib/routine-tags.js'
import { ownOnly } from '../lib/routine-finder.js'
import { shortName } from '../lib/routine-meta.ts'
import { calendarRange, addDays } from '../lib/plan-calendar.ts'
import { planOn, clearDay, canMove, moveItem, swapDay } from '../lib/plan-day.ts'
import {
  runningProgram, programsFor, startProgram, stopProgram, chooseVersion, chooseProgramVersion, stepStates, versionLabels,
} from '../lib/step-programs.ts'
import { programStatus } from '../lib/program-status.ts'
import { proposePrograms, proposalKeys, applyProposal, undoProposal, isEmptyProposal } from '../lib/program-proposal.ts'
import { queueOf } from '../lib/queue.js'
import { workoutDetailSheet, dayOverrideSheet, confirmSheet } from '../sheets.jsx'
import { startOrPreview } from './StartSheets.jsx'
import { openPreview } from './CoachHome.jsx'
import { RoutineFinder, useCatalogue, tagLine, exInfoOf } from './RoutineFinder.jsx'
import { Button, Check } from './ui.jsx'
import { useAppMode } from './app-mode.js'
import Icon from './Icon.jsx'
import './TrainingCalendar.css'

const ui = () => useUI.getState()
const update = fn => useStore.getState().update(fn)
// The machine's buttons in a preview only where the trainer can run (the same test as Home's).
const machineHere = () => import.meta.env.VITE_VITRUVIAN === '1' &&
  ((typeof navigator !== 'undefined' && !!navigator.bluetooth) || (import.meta.env.VITE_MOBILE === '1' && globalThis.Capacitor?.getPlatform?.() === 'ios'))

/* ------------------------------------ words ------------------------------------ */

const VERSION_WORDS = ['Studio', 'Vitruvian', 'Circuit', 'Plain']
/** A version's name on screen: the plain one has none of its own. */
export const versionName = label => (label ? label : t('Plain'))
const firstName = n => String(n || '').trim().split(/\s+/)[0] || ''

/** What a row or a day shows for a routine: its step's name in a program, else its name without you or the version. */
export function usePlanLabel() {
  const S = useStore(s => s.S)
  const user = useStore(s => s.user)
  const me = firstName(user?.name)
  return useMemo(() => {
    const run = runningProgram(S)
    const stepName = id => run?.program.steps.find(st => st.versions.some(v => v.routineId === id))?.name
    return (name, item) => (item?.routineId && stepName(item.routineId)) || shortName(name, { person: me, drop: VERSION_WORDS })
  }, [S.programmes, S.programme, me]) // eslint-disable-line react-hooks/exhaustive-deps
}

/* --------------------------------- Pick for me --------------------------------- */

// The next round wires a picker here (lib/pick-* is another lane's); until then, an honest toast.
let picker = null
/** Sets what Pick for me does: `fn({ iso, close })`. */
export const setPickForMe = fn => { picker = fn }
export const pickForMe = (opts = {}) => (picker ? picker(opts) : ui().toast(t('Pick for me is coming soon.')))

/* ---------------------------------- a routine ---------------------------------- */

/** Your own routines in the finder (no members, no classes); a tap hands the routine back. */
function PickRoutine({ title, onPick, iso }) {
  const S = useStore(s => s.S)
  const [, , coaches] = useAppMode()
  const all = useCatalogue(S.routines, { coach: coaches, people: memberNames(cleanRoster(S.coachPeople)) })
  return <div data-pick-routine>
    <h3 style={{ marginBottom: 10 }}>{title}</h3>
    <button type="button" className="item pday-pick" onClick={() => pickForMe({ iso })} data-pick-for-me>
      <span className="lrow-i"><Icon name="sparkles" /></span>
      <div className="grow"><div className="tt">{t('Pick for me')}</div><div className="ss">{t('A workout that fits today')}</div></div>
    </button>
    <div style={{ height: 12 }} />
    <RoutineFinder items={ownOnly(all)} barFrom={1} attr="pick-routine" onOpen={it => onPick(it.id)} />
  </div>
}
export const pickRoutineSheet = ({ title, onPick, iso }) => ui().openSheet(close => <PickRoutine title={title} iso={iso} onPick={id => { close(); onPick(id) }} />)

/* --------------------------------- version chips -------------------------------- */

/** One step's versions, the one it runs lit; a tap runs that one from now on. */
export function VersionChips({ programId, step, current, onPicked }) {
  if (!step || step.versions.length < 2) return null
  const routines = useStore.getState().S.routines
  return <div className="vchips" role="group" aria-label={t('Versions of {0}', step.name)} data-version-chips={step.id}>
    {step.versions.map(v => {
      const there = routines.some(r => r.id === v.routineId)
      return <button key={v.routineId} type="button" className={'vchip' + (v.routineId === current ? ' on' : '')} aria-pressed={v.routineId === current}
        disabled={!there} data-version={v.label || 'plain'}
        onClick={() => {
          if (v.routineId === current) return
          let ok = false
          update(s => { ok = chooseVersion(s, programId, step.id, v.routineId) })
          if (ok) { ui().toast(t('{0}: {1} from now on.', step.name, versionName(v.label))); onPicked?.(v) }
        }}>{versionName(v.label)}</button>
    })}
  </div>
}

/* ----------------------------------- the day ----------------------------------- */

/** "3 sets · 80 kg × 5": a logged exercise in a line (its work sets, the top one). */
function setsLine(e, unit) {
  const sets = (e.sets || []).filter(s => s && s.done !== false && s.warmup !== true && s.type !== 'warmup')
  if (!sets.length) return ''
  const top = sets.reduce((b, s) => ((Number(s.w) || 0) > (Number(b.w) || 0) ? s : b), sets[0])
  const how = Number(top.w) > 0 ? `${top.w} ${unit} × ${top.r ?? '?'}` : top.r ? t('{0} reps', top.r) : top.sec ? `${top.sec} s` : ''
  return [tn('{0} set', '{0} sets', sets.length), how].filter(Boolean).join(' · ')
}

function DoneCard({ w, unit, label, off }) {
  const entries = (w.entries || []).filter(e => e && e.id != null)
  return <button type="button" className="pday-done item-open" style={{ display: 'block', width: '100%', textAlign: 'start', border: 0, font: 'inherit', color: 'inherit', cursor: 'pointer' }}
    onClick={() => workoutDetailSheet(w)} data-day-done={w.id}>
    <div className="row between"><span className="tt">{label(w.name) || t('Workout')}</span><Icon name="chevronRight" className="chev" /></div>
    {off && <span className="pday-off" data-day-off>{t('Off program')}</span>}
    {entries.slice(0, 6).map((e, i) => <div key={i} className="pday-ex"><b>{exerciseNameText(exOr(String(e.id)))}</b><span>{setsLine(e, unit)}</span></div>)}
    {entries.length > 6 && <div className="pday-ex">{tn('{0} more exercise', '{0} more exercises', entries.length - 6)}</div>}
  </button>
}

function PlannedCard({ iso, p, close, today, label }) {
  const S = useStore(s => s.S)
  const rt = S.routines.find(r => r.id === p.routineId)
  const run = runningProgram(S)
  const step = p.step && run ? run.program.steps.find(st => st.id === p.step.stepId) : null
  const tags = rt ? routineTags(rt, exInfoOf(S.customEx)) : null
  // The version is on its chip below, so the line does not say it twice ("Studio · … · Studio").
  const sub = [step ? t('Step {0} of {1}', p.step.index + 1, run.program.steps.length) : null, tags ? tagLine(tags) : null].filter(Boolean).join(' · ')
  const movable = canMove(S, p, today)
  return <div className="pday-plan" data-day-planned={p.routineId}>
    <div className="tt">{label(p.name, p)}</div>
    {sub && <div className="ss">{sub}</div>}
    {step && <VersionChips programId={run.program.id} step={step} current={p.routineId} />}
    <div className="pday-acts">
      {rt && <Button variant="primary" icon="play" data-day-start onClick={() => { ui().closeAll(); startOrPreview([rt.id], { preview: false }) }}>{t('Start')}</Button>}
      {rt && <Button variant="tinted" icon="list" data-day-preview onClick={() => openPreview(rt, { vitruvian: machineHere() })}>{t('Preview')}</Button>}
      <Button variant="tinted" icon="swap" data-day-swap onClick={() => swapSheet(iso, p)}>{t('Swap')}</Button>
      {movable && <Button variant="tinted" icon="calendar" data-day-move onClick={() => moveSheet(iso, p, close)}>{t('Move')}</Button>}
    </div>
  </div>
}

function DaySheet({ iso, close }) {
  const S = useStore(s => s.S)
  const label = usePlanLabel()
  const today = todayISO()
  const d = calendarRange(S, iso, iso, today)[iso]
  const own = S.dayPlan?.[iso]
  const past = iso < today
  // On a done day only what is still to do today stays offered (the loop names one not done yet).
  const trained = new Set(d.done.flatMap(w => [].concat(w.workout.routineIds || w.workout.routineId || [])))
  const planned = d.done.length ? (iso === today ? d.planned.filter(p => !trained.has(p.routineId)) : []) : d.planned
  const plan = id => { update(s => planOn(s, iso, id)); ui().toast(t('{0} planned for {1}', label(S.routines.find(r => r.id === id)?.name || ''), fmtDate(iso, true))) }
  return <div data-day-sheet={iso}>
    <h3 className="pday-h">{iso === today ? t('Today') : fmtDate(iso, true)}</h3>
    <div className="pday-sub">{iso === today ? fmtDate(iso, true) : d.state === 'missed' ? t('Planned, not logged') : d.state === 'rest' ? t('Rest day') : past && !d.done.length ? t('Nothing logged') : ''}</div>
    {d.done.map(w => <DoneCard key={w.id} w={w.workout} unit={S.unit} label={label} off={!!w.off} />)}
    {planned.map(p => <PlannedCard key={p.routineId + p.from} iso={iso} p={p} close={close} today={today} label={label} />)}
    {!d.done.length && !planned.length && !past && <div className="pday-plan">
      <div className="tt">{d.state === 'rest' ? t('A day off') : t('Nothing planned')}</div>
      <div className="ss">{t('Plan a workout here, or let the day be.')}</div>
      <div className="pday-acts">
        <Button variant="primary" icon="plus" data-day-plan onClick={() => pickRoutineSheet({ title: t('Plan a workout for {0}', fmtDate(iso, true)), iso, onPick: plan })}>{t('Plan a workout')}</Button>
        <Button variant="tinted" icon="sparkles" data-day-pick onClick={() => pickForMe({ iso, close })}>{t('Pick for me')}</Button>
      </div>
    </div>}
    <div className="list pday-more">
      {(planned.length > 0 || d.done.length > 0) && !past && <button type="button" className="item" data-day-add onClick={() => pickRoutineSheet({ title: t('Plan a workout for {0}', fmtDate(iso, true)), iso, onPick: plan })}>
        <span className="lrow-i"><Icon name="plus" /></span><div className="grow"><div className="tt">{t('Plan a different workout here')}</div></div></button>}
      {!past && own !== 'rest' && planned.length > 0 && <button type="button" className="item" data-day-rest onClick={() => { update(s => planOn(s, iso, 'rest')); close() }}>
        <span className="lrow-i" style={{ background: 'var(--surface-3)' }}><Icon name="moon" /></span><div className="grow"><div className="tt">{t('Rest this day')}</div><div className="ss">{t('The plan moves on to the next day')}</div></div></button>}
      {own !== undefined && !past && <button type="button" className="item" data-day-clear onClick={() => { update(s => clearDay(s, iso)); close() }}>
        <span className="lrow-i" style={{ background: 'var(--surface-3)' }}><Icon name="reset" /></span><div className="grow"><div className="tt">{t('Back to the plan')}</div></div></button>}
      <button type="button" className="item" data-day-more onClick={() => { close(); dayOverrideSheet(iso) }}>
        <span className="lrow-i" style={{ background: 'var(--surface-3)' }}><Icon name="note" /></span>
        <div className="grow"><div className="tt">{past ? t('Log, note or activity') : t('Notes and activities')}</div></div><Icon name="chevronRight" className="chev" /></button>
    </div>
  </div>
}
export const planDaySheet = iso => ui().openSheet(close => <DaySheet iso={iso} close={close} />)

/* ------------------------------------ Swap ------------------------------------- */

function SwapSheet({ iso, item, close }) {
  const S = useStore(s => s.S)
  const label = usePlanLabel()
  const run = runningProgram(S)
  const step = item?.step && run ? run.program.steps.find(st => st.id === item.step.stepId) : null
  const swap = id => {
    let how = 'day'
    update(s => { how = swapDay(s, iso, item, id) })
    ui().closeAll()
    const name = label(S.routines.find(r => r.id === id)?.name || '')
    ui().toast(how === 'version' ? t('{0}: {1} from now on.', step?.name || name, versionName(step?.versions.find(v => v.routineId === id)?.label)) : t('{0} planned for {1}', name, fmtDate(iso, true)))
  }
  return <div data-swap-sheet={iso}>
    <h3 style={{ marginBottom: 4 }}>{t('Swap {0}', label(item?.name || '', item))}</h3>
    <div className="pday-sub">{iso === todayISO() ? t('Today') : fmtDate(iso, true)}</div>
    {step && step.versions.length > 1 && <>
      <h4 className="sec" style={{ marginTop: 0 }}>{t('Another version')}</h4>
      <div className="list" style={{ marginBottom: 14 }}>{step.versions.filter(v => v.routineId !== item.routineId && S.routines.some(r => r.id === v.routineId)).map(v =>
        <button key={v.routineId} type="button" className="item" onClick={() => swap(v.routineId)} data-swap-version={v.label || 'plain'}>
          <span className="lrow-i"><Icon name="swap" /></span>
          <div className="grow"><div className="tt">{versionName(v.label)}</div><div className="ss">{t('{0} from now on', step.name)}</div></div>
        </button>)}</div>
    </>}
    <button type="button" className="item pday-pick" onClick={() => pickForMe({ iso, close })} data-pick-for-me>
      <span className="lrow-i"><Icon name="sparkles" /></span>
      <div className="grow"><div className="tt">{t('Pick for me')}</div><div className="ss">{t('A workout that fits today')}</div></div>
    </button>
    <h4 className="sec">{t('Any workout')}</h4>
    <SwapFinder onPick={swap} />
    {item?.step && <p className="sect-f">{t('Another workout here keeps the program in order: this step moves to the next day.')}</p>}
  </div>
}
function SwapFinder({ onPick }) {
  const S = useStore(s => s.S)
  const [, , coaches] = useAppMode()
  const all = useCatalogue(S.routines, { coach: coaches, people: memberNames(cleanRoster(S.coachPeople)) })
  return <RoutineFinder items={ownOnly(all)} barFrom={1} attr="swap-routine" onOpen={it => onPick(it.id)} />
}
export const swapSheet = (iso, item) => ui().openSheet(close => <SwapSheet iso={iso} item={item} close={close} />)

/* ------------------------------------ Move ------------------------------------- */

function MoveSheet({ iso, item, close }) {
  const S = useStore(s => s.S)
  const label = usePlanLabel()
  const today = todayISO()
  const cal = calendarRange(S, today, addDays(today, 13), today)
  const days = Object.keys(cal).sort().filter(d => d !== iso)
  const move = to => {
    let ok = false
    update(s => { ok = moveItem(s, iso, to, item, today) })
    ui().closeAll()
    ui().toast(ok ? t('{0} moved to {1}.', label(item.name, item), fmtDate(to, true)) : t('That one can’t move.'))
  }
  return <div data-move-sheet={iso}>
    <h3 style={{ marginBottom: 4 }}>{t('Move {0}', label(item.name, item))}</h3>
    <div className="pday-sub">{item.step ? t('The program keeps its order around it.') : t('Pick the day.')}</div>
    <div className="list">{days.map(d => {
      const info = cal[d]
      const what = info.done.length ? t('Done') : info.planned.map(p => label(p.name, p)).join(' + ') || (info.state === 'rest' ? t('Rest day') : t('Free'))
      return <button key={d} type="button" className="item" onClick={() => move(d)} data-move-to={d}>
        <span className="lrow-i" style={{ background: 'var(--surface-3)', color: 'var(--label)', fontSize: 12, fontWeight: 700 }}>{t(DAYS[new Date(d + 'T12:00:00').getDay()])}</span>
        <div className="grow"><div className="tt">{d === today ? t('Today') : fmtDate(d, true)}</div><div className="ss">{what}</div></div>
      </button>
    })}</div>
  </div>
}
export const moveSheet = (iso, item) => ui().openSheet(close => <MoveSheet iso={iso} item={item} close={close} />)

/* ---------------------------------- My program --------------------------------- */

/** Plan's "My program": the running program's steps with their versions, or a calm empty state. */
export function MyProgram({ onSort }) {
  const S = useStore(s => s.S)
  const user = useStore(s => s.user)
  const run = runningProgram(S)
  const mine = programsFor(S)
  const today = todayISO()
  if (!run) {
    const proposal = mine.length ? null : proposePrograms(S, { ownName: user?.name || '' })
    const canSort = proposal && proposal.programs.some(p => !p.person)
    return <div className="card myprog myprog-none" data-my-program="none">
      <div className="myprog-h"><Icon name="calendar" /><span>{t('No program right now')}</span></div>
      <p className="myprog-p">{t('Train from your library day by day, or start a program and the calendar plans your days.')}</p>
      <div className="myprog-acts">
        {mine.length > 0 && <Button variant="primary" icon="play" data-start-program onClick={startProgramSheet}>{t('Start a program')}</Button>}
        {!mine.length && canSort && <Button variant="primary" icon="folder" data-sort-plan onClick={onSort}>{t('Find programs in my plan')}</Button>}
        <Button variant="tinted" icon="sparkles" data-pick-for-me onClick={() => pickForMe({ iso: today })}>{t('Pick for me')}</Button>
      </div>
    </div>
  }
  const p = run.program
  const states = stepStates(S, today)
  const labels = versionLabels(p)
  const done = states.filter(x => x.state === 'done').length
  const stop = () => confirmSheet({
    title: t('Stop {0}?', p.name),
    message: t('The calendar stops planning its steps. The plan you had before comes back.'),
    confirmText: t('Stop program'),
    onConfirm: () => update(s => stopProgram(s)),
  })
  return <div className="card myprog" data-my-program={p.id}>
    <div className="row between" style={{ gap: 8 }}>
      <div style={{ minWidth: 0 }}>
        <div className="myprog-eyebrow">{t('My program')}</div>
        <div className="myprog-name">{p.name}</div>
        <div className="myprog-sub">{t('{0} of {1} done this round', done, states.length)}</div>
      </div>
      <button type="button" className="iconbtn" aria-label={t('Stop program')} title={t('Stop program')} onClick={stop} data-stop-program><Icon name="xmark" /></button>
    </div>
    {labels.length > 1 && <div className="vchips" role="group" aria-label={t('Version for every step')} data-program-versions>
      {labels.map(l => <button key={l || 'plain'} type="button" className={'vchip' + ((p.version ?? '') === l && !p.steps.some(st => st.pick) ? ' on' : '')}
        onClick={() => update(s => { chooseProgramVersion(s, p.id, l) })} data-program-version={l || 'plain'}>{versionName(l)}</button>)}
    </div>}
    <ol className="myprog-steps">{states.map(({ step, version, state }, i) => {
      const rt = version ? S.routines.find(r => r.id === version.routineId) : null
      return <li key={step.id} className={'myprog-step is-' + state} data-step={step.id} data-step-state={state}>
        <span className="myprog-n" aria-hidden="true">{state === 'done' ? <Icon name="check" /> : i + 1}</span>
        <div className="grow" style={{ minWidth: 0 }}>
          <button type="button" className="myprog-open" disabled={!rt} onClick={() => rt && openPreview(rt, { vitruvian: machineHere() })}>
            <span className="tt">{step.name}</span>
            <span className="ss">{state === 'next' ? t('Up next') : state === 'done' ? t('Done') : t('Later')}{version?.label ? ' · ' + versionName(version.label) : ''}</span>
          </button>
          {state !== 'done' && <VersionChips programId={p.id} step={step} current={version?.routineId} />}
        </div>
      </li>
    })}</ol>
  </div>
}

/* ------------------------------- starting a program ----------------------------- */

function StartProgram({ close }) {
  const S = useStore(s => s.S)
  const mine = programsFor(S)
  const [pick, setPick] = useState(mine[0]?.id ?? null)
  const p = mine.find(x => x.id === pick)
  const labels = p ? versionLabels(p) : []
  const [version, setVersion] = useState(null)
  const v = version ?? (labels.includes(p?.version ?? '') ? p?.version ?? '' : labels[0] ?? '')
  const ownLoop = !!queueOf(S)
  const start = () => {
    let ok = false
    update(s => { ok = startProgram(s, pick, { version: v }) })
    close()
    ui().toast(ok ? t('{0} started.', p.name) : t('That program has no workouts left.'))
  }
  return <div data-start-program-sheet>
    <h3 style={{ marginBottom: 10 }}>{t('Start a program')}</h3>
    <div className="list">{mine.map(x => <button key={x.id} type="button" className={'item' + (x.id === pick ? ' sel' : '')} aria-pressed={x.id === pick}
      onClick={() => { setPick(x.id); setVersion(null) }} data-program-pick={x.id}>
      <span className="lrow-i"><Icon name={x.id === pick ? 'checkCircle' : 'calendar'} /></span>
      <div className="grow"><div className="tt">{x.name}</div><div className="ss">{[tn('{0} step', '{0} steps', x.steps.length), versionLabels(x).map(versionName).join(' · ')].join(' · ')}</div></div>
    </button>)}</div>
    {labels.length > 1 && <>
      <h4 className="sec">{t('Which version')}</h4>
      <div className="vchips" role="group" aria-label={t('Which version')}>{labels.map(l =>
        <button key={l || 'plain'} type="button" className={'vchip' + (l === v ? ' on' : '')} aria-pressed={l === v} onClick={() => setVersion(l)} data-start-version={l || 'plain'}>{versionName(l)}</button>)}</div>
      <p className="sect-f">{t('Each step can still change version on the day.')}</p>
    </>}
    {ownLoop && <p className="sect-f">{t('The loop you have now is kept, and comes back when you stop the program.')}</p>}
    <div style={{ height: 8 }} />
    <Button variant="primary" icon="play" disabled={!p} onClick={start} data-start-program-go>{t('Start')}</Button>
  </div>
}
export const startProgramSheet = () => ui().openSheet(close => <StartProgram close={close} />)

/* ------------------------------ sorting a long plan ------------------------------ */

function Review({ close }) {
  const S = useStore(s => s.S)
  const user = useStore(s => s.user)
  const proposal = useMemo(() => proposePrograms(S, { ownName: user?.name || '' }), []) // eslint-disable-line react-hooks/exhaustive-deps
  const [on, setOn] = useState(() => new Set(proposalKeys(proposal)))
  const [open, setOpen] = useState(() => new Set())
  const toggle = (set, k) => { const n = new Set(set); if (n.has(k)) n.delete(k); else n.add(k); return n }
  const apply = () => {
    let snap = null
    update(s => { snap = applyProposal(s, proposal, [...on]) })
    close()
    ui().toast(t('Your plan is sorted.'), { action: t('Undo'), onAction: () => update(s => undoProposal(s, snap)) })
  }
  if (isEmptyProposal(proposal)) return <div data-review-sheet="empty">
    <h3>{t('Your plan is sorted')}</h3>
    <p className="sub">{t('Nothing more to group: every routine is in a program, a folder or with its person.')}</p>
  </div>
  const Item = ({ k, icon, title, sub, children }) => <div className="rv-item" data-review-item={k}>
    <div className="rv-row">
      <Check checked={on.has(k)} onChange={() => setOn(o => toggle(o, k))} label={title} />
      <button type="button" className="rv-open" aria-expanded={open.has(k)} onClick={() => setOpen(o => toggle(o, k))}>
        <span className="lrow-i"><Icon name={icon} /></span>
        <span className="grow" style={{ minWidth: 0 }}><span className="tt">{title}</span><span className="ss">{sub}</span></span>
        <Icon name="chevronRight" className="chev" />
      </button>
    </div>
    {open.has(k) && <div className="rv-body">{children}</div>}
  </div>
  const count = on.size
  return <div data-review-sheet>
    <h3 style={{ marginBottom: 4 }}>{t('Sort my plan')}</h3>
    <p className="sub" style={{ marginBottom: 12 }}>{t('Read from your routines’ names. Nothing changes until you tap Apply, and no routine is renamed.')}</p>
    {proposal.programs.length > 0 && <h4 className="sec">{t('Programs')}</h4>}
    {proposal.programs.map(p => <Item key={p.key} k={p.key} icon="calendar" title={p.name}
      sub={[tn('{0} step', '{0} steps', p.steps.length), p.labels.map(versionName).join(' · '), p.person ? t('for {0}', p.person) : null].filter(Boolean).join(' · ')}>
      {p.steps.map(st => <div key={st.key} className="rv-step"><b>{st.name}</b><span>{st.versions.map(v => versionName(v.label)).join(' · ')}</span></div>)}
      {p.trainDays.length > 0 && <div className="rv-note">{t('On {0}', p.trainDays.map(d => t(DAYS[d])).join(' '))}</div>}
    </Item>)}
    {proposal.folders.length > 0 && <h4 className="sec">{t('Folders')}</h4>}
    {proposal.folders.map(f => <Item key={f.key} k={f.key} icon="folder" title={f.folder} sub={tn('{0} routine', '{0} routines', f.items.length)}>
      {f.items.slice(0, 8).map(it => <div key={it.routineId} className="rv-step"><b>{it.short}</b></div>)}
      {f.items.length > 8 && <div className="rv-note">{tn('{0} more', '{0} more', f.items.length - 8)}</div>}
    </Item>)}
    {proposal.people.length > 0 && <h4 className="sec">{t('Clients')}</h4>}
    {proposal.people.map(x => <Item key={x.key} k={x.key} icon="personCircle" title={x.person}
      sub={[tn('{0} routine', '{0} routines', x.routineIds.length), x.personId ? null : t('added to your members')].filter(Boolean).join(' · ')}>
      <div className="rv-note">{t('Their routines move to Coaching, under {0}. Your Plan library keeps them in Clients.', x.person)}</div>
    </Item>)}
    <div className="rv-foot">
      <Button variant="primary" disabled={!count} onClick={apply} data-review-apply>{t('Apply')}</Button>
      <Button variant="ghost" className="dim" onClick={close}>{t('Not now')}</Button>
    </div>
    <style>{REVIEW_CSS}</style>
  </div>
}
export const reviewSheet = () => ui().openSheet(close => <Review close={close} />, { wide: true })

const REVIEW_CSS = `
.rv-item { background: var(--surface-2); border-radius: 12px; margin-bottom: 8px; overflow: hidden; }
.rv-row { display: flex; align-items: center; gap: 4px; padding-inline-start: 10px; }
.rv-open { flex: 1; min-width: 0; display: flex; align-items: center; gap: 10px; background: none; border: 0; color: inherit; font: inherit; text-align: start; padding: 10px 12px 10px 4px; cursor: pointer; }
.rv-open .tt { display: block; font-weight: 600; overflow-wrap: anywhere; }
.rv-open .ss { display: block; font-size: 13px; color: var(--label-2); }
.rv-open[aria-expanded="true"] .chev { transform: rotate(90deg); }
.rv-body { padding: 0 14px 12px; padding-inline-start: 56px; }
.rv-step { display: flex; flex-direction: column; font-size: 14px; padding: 4px 0; }
.rv-step b { font-weight: 500; min-width: 0; overflow-wrap: anywhere; }
.rv-step span { color: var(--label-2); font-size: 13px; }
.rv-note { font-size: 13px; color: var(--label-2); padding-top: 4px; }
.rv-foot { position: sticky; bottom: 0; display: flex; flex-direction: column; gap: 6px; padding: 12px 0 4px; background: var(--bg-el, var(--bg)); }
`

/* --------------------------------- on or off program -------------------------------- */

/** The status pill: "On program · name · Day n of N" (a tap goes to it) or "Off program" (a tap offers one). */
export function ProgramPill({ status, onOn, onOff, attr = 'mine' }) {
  const st = status
  const text = st.on ? [t('On program'), st.name, st.day ? t('Day {0} of {1}', st.day, st.of) : null].filter(Boolean).join(' · ') : t('Off program')
  const go = st.on ? onOn : onOff
  const Tag = go ? 'button' : 'span'
  return <Tag {...(go ? { type: 'button', onClick: go } : {})} className={'ppill ' + (st.on ? 'is-on' : 'is-off')} data-program-pill={attr} data-on={st.on ? '1' : '0'}>
    <i className="ppill-dot" aria-hidden="true" /><span className="ppill-t">{text}</span>{go && <Icon name="chevronRight" className="chev" />}
  </Tag>
}

/** Your own pill, read from the store. */
export function MyProgramPill({ onOn }) {
  const S = useStore(s => s.S)
  return <ProgramPill status={programStatus(S, todayISO())} onOn={onOn} onOff={offProgramSheet} />
}

/** Off program: start one, find them in your plan, or let the app pick today's workout. */
function OffProgram({ close }) {
  const S = useStore(s => s.S)
  const user = useStore(s => s.user)
  const mine = programsFor(S)
  const canSort = !mine.length && proposePrograms(S, { ownName: user?.name || '' }).programs.some(p => !p.person)
  const row = (icon, title, sub, onClick, a) => <button type="button" className="item" onClick={onClick} data-off-action={a}>
    <span className="lrow-i"><Icon name={icon} /></span><div className="grow"><div className="tt">{title}</div>{sub && <div className="ss">{sub}</div>}</div>
    <Icon name="chevronRight" className="chev" /></button>
  return <div data-off-program-sheet>
    <h3 style={{ marginBottom: 4 }}>{t('Off program')}</h3>
    <p className="sub" style={{ marginBottom: 12 }}>{t('You train from your library day by day. A program plans your days and keeps its order.')}</p>
    <div className="list">
      {mine.length > 0 && row('play', t('Start a program'), null, () => { close(); startProgramSheet() }, 'start')}
      {canSort && row('folder', t('Find programs in my plan'), null, () => { close(); reviewSheet() }, 'sort')}
      {row('sparkles', t('Pick for me'), t('A workout that fits today'), () => { close(); pickForMe({ iso: todayISO() }) }, 'pick')}
    </div>
  </div>
}
export const offProgramSheet = () => ui().openSheet(close => <OffProgram close={close} />)
