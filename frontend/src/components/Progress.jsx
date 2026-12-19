// One person's progress (MJH Training fork, owner 2026-12-18: "as coach, can I pull people's info,
// charts, graphs, etc we can make from the data"). The numbers are lib/progress.js's; this only draws
// them, the same way for every source:
//   - a member, from what they share (components/TrainerMember.jsx, the Progress tab);
//   - a roster client with no account, from the sets kept on your account (CoachHome's member sheet);
//   - a roster client linked to an account, from their shared workouts and any sets still kept.
// The hero says the one thing worth saying first; then a lift's line, the weeks against the plan,
// the records and the body weight, each only when there is something to draw. One page of it
// prints or goes to the share sheet (lib/progress-print.js).
import { useEffect, useMemo, useState } from 'react'
import { t } from '../lib/i18n.js'
import { fmtDate, fmtNum, todayISO } from '../lib/format.js'
import { progressModel, liftLine, RANGES } from '../lib/progress.js'
import { rangeLabel, liftUnit, summaryText, printProgress } from '../lib/progress-print.js'
import { MOBILE } from '../lib/mobile.js'
import { copyText } from '../lib/clipboard.js'
import { useUI } from '../store/useUI.js'
import { Segmented, Button } from './ui.jsx'
import LineChart from './LineChart.jsx'
import Icon from './Icon.jsx'
import StrengthCheckCard from './StrengthCheckCard.jsx'
import './Progress.css'

const RANGE_SHORT = { '4w': '4W', '12w': '12W', '6m': '6M' }
const signed = v => (v > 0 ? '+' : v < 0 ? '−' : '±') + fmtNum(Math.abs(v))

async function shareText(text) {
  try {
    if (MOBILE) { const { Share } = await import('@capacitor/share'); await Share.share({ text }); return }
    if (typeof navigator !== 'undefined' && typeof navigator.share === 'function') { await navigator.share({ text }); return }
  } catch (e) { if (e?.name === 'AbortError' || /cancel/i.test(String(e?.message || ''))) return }
  useUI.getState().toast(await copyText(text) ? t('Copied') : text)
}

/** A figure in the hero's row: label, number, a quiet line under it. */
function Stat({ label, value, sub, attr }) {
  return <div className="pg-stat" data-pg-stat={attr}>
    <div className="pg-stat-l">{label}</div>
    <div className="pg-stat-v">{value}</div>
    {sub && <div className="pg-stat-s">{sub}</div>}
  </div>
}

/** Bars per week (or month), the plan as a dashed line; a tap on a bar says it in the caption. */
function Weeks({ weeks, planned, unit }) {
  const [metric, setMetric] = useState('sessions')
  const [sel, setSel] = useState(null)
  const list = weeks.buckets
  const month = weeks.unit === 'month'
  const vals = list.map(b => (metric === 'sessions' ? b.sessions : b.volume))
  const plan = metric === 'sessions' && !month && planned ? planned : null
  const max = Math.max(1, plan || 0, ...vals)
  const fmtV = v => (metric === 'sessions' ? fmtNum(v) : `${fmtNum(v)} ${unit}`)
  const label = b => (month ? fmtDate(b.key).replace(/^\d+\s*/, '') : t('Week of {0}', fmtDate(b.key)))
  const avg = vals.length ? vals.reduce((a, v) => a + v, 0) / vals.length : 0
  const cur = sel != null && list[sel] ? sel : null
  const caption = cur != null ? `${label(list[cur])}: ${fmtV(vals[cur])}` : `${t('Average')} ${metric === 'sessions' ? fmtNum(Math.round(avg * 10) / 10) : fmtV(Math.round(avg))}`
  const step = Math.max(1, Math.ceil(list.length / 6))
  return <section className="pg-card" data-pg-weeks>
    <header className="pg-card-h">
      <h3>{month ? t('Sessions per month') : t('Sessions per week')}</h3>
      <Segmented className="pg-mini" of={t('Sessions per week')} value={metric} onChange={v => { setMetric(v); setSel(null) }}
        options={[{ value: 'sessions', label: t('Sessions') }, { value: 'volume', label: t('Volume') }]} />
    </header>
    <div className="pg-cap" aria-live="polite">{caption}{plan ? <span className="pg-cap-plan"><i aria-hidden="true" />{t('Planned')} {fmtNum(plan)}</span> : null}</div>
    <div className="pg-bars" role="group" aria-label={month ? t('Sessions per month') : t('Sessions per week')} style={{ '--n': list.length }} onMouseLeave={() => setSel(null)}>
      {plan ? <div className="pg-plan" style={{ bottom: `calc(var(--lab) + var(--track) * ${(plan / max).toFixed(4)})` }} aria-hidden="true" /> : null}
      {list.map((b, i) => {
        const v = vals[i]
        return <button key={b.key} type="button" className={'pg-bar' + (i === list.length - 1 ? ' now' : '') + (cur === i ? ' on' : '')}
          aria-label={`${label(b)}: ${fmtV(v)}`} aria-pressed={cur === i}
          onClick={() => setSel(cur === i ? null : i)} onMouseEnter={() => setSel(i)} onFocus={() => setSel(i)}>
          <span className="pg-bar-t"><span className="pg-bar-f" style={{ height: v ? `max(4px, ${v / max * 100}%)` : 0 }} /></span>
          <span className="pg-bar-l">{(list.length - 1 - i) % step === 0 ? (month ? fmtDate(b.key).replace(/^\d+\s*/, '') : fmtDate(b.key)) : ''}</span>
        </button>
      })}
    </div>
  </section>
}

/** The lift picker and its line: top set or estimated 1RM, each point with its reps. */
function Lifts({ lifts, unit, nameOf, first = null }) {
  const [key, setKey] = useState(first)
  const [metric, setMetric] = useState('top')
  // The headline's lift leads the strip, so the line the hero talks about is the one on show.
  const shown = [...lifts.filter(l => l.key === first), ...lifts.filter(l => l.key !== first)].slice(0, 12)
  const lift = shown.find(l => l.key === key) || shown[0]
  if (!lift) return null
  const line = liftLine(lift, metric)
  const u = liftUnit(lift, unit)
  const name = nameOf(lift.id)
  const change = metric === 'e1rm' ? lift.changeE1rm : lift.change
  const now = line[line.length - 1]
  const points = line.map(p => ({ t: p.t, d: p.d, y: p.y, note: p.r ? `× ${p.r}` : undefined }))
  return <section className="pg-card" data-pg-lifts>
    <header className="pg-card-h"><h3>{t('Exercise progress')}</h3></header>
    {shown.length > 1 && <div className="chips pg-chips" role="group" aria-label={t('Exercise')}>
      {shown.map(l => <button key={l.key} type="button" className={'chip nocap' + (l.key === lift.key ? ' on' : '')} aria-pressed={l.key === lift.key}
        onClick={() => setKey(l.key)} data-pg-lift={l.key}>{nameOf(l.id)}{l.machine ? <span className="pg-tag">Vitruvian</span> : null}</button>)}
    </div>}
    <div className="pg-lift-h">
      <div className="pg-lift-n">{name}{lift.machine && shown.length < 2 ? <span className="pg-tag">Vitruvian</span> : null}</div>
      {now ? <div className="pg-lift-v">
        <span className="pg-big">{fmtNum(now.y)}</span><span className="pg-u">{u}</span>
        {metric === 'top' && now.r ? <span className="pg-reps">× {now.r}</span> : null}
        {change != null && change !== 0 && <span className={'pg-delta ' + (change > 0 ? 'up' : 'down')}><Icon name={change > 0 ? 'arrowUp' : 'arrowDown'} />{signed(change)}</span>}
      </div> : null}
      <div className="pg-lift-s">{t('{0} sessions', lift.n)}{lift.best?.top ? ` · ${t('Best')} ${fmtNum(lift.best.top)} ${u}` : ''}</div>
    </div>
    <Segmented className="pg-mini pg-metric" of={name} value={metric} onChange={setMetric}
      options={[{ value: 'top', label: t('Top set') }, { value: 'e1rm', label: t('Est. 1RM') }]} />
    {line.length ? <LineChart key={lift.key + metric} points={points} h={170} unit={u} ariaLabel={`${name}, ${metric === 'e1rm' ? t('Est. 1RM') : t('Top set')}`} />
      : <p className="pg-empty" data-pg-lift-empty>{t('No weighted sets of {0} in this range.', name)}</p>}
  </section>
}

function Records({ records, unit, nameOf }) {
  return <section className="pg-card" data-pg-records>
    <header className="pg-card-h"><h3>{t('Records')}</h3>{records.length > 0 && <span className="pg-count">{records.length}</span>}</header>
    {records.length ? <ul className="pg-list">
      {records.slice(0, 6).map((r, i) => <li key={r.key + r.d + i} className="pg-rec">
        <Icon name="trophy" className="pg-rec-i" />
        <span className="pg-rec-n">{nameOf(r.id)}</span>
        <span className="pg-rec-v">{fmtNum(r.w)} {liftUnit(r, unit)}{r.r ? ` × ${r.r}` : ''}</span>
        <span className="pg-rec-d">{fmtDate(r.d)}</span>
      </li>)}
    </ul> : <p className="pg-empty">{t('No new records in this range.')}</p>}
  </section>
}

function BodyWeight({ bw, unit }) {
  const last = bw.points[bw.points.length - 1]
  return <section className="pg-card" data-pg-bodyweight>
    <header className="pg-card-h"><h3>{t('Body weight')}</h3></header>
    <div className="pg-lift-v">
      <span className="pg-big">{fmtNum(last.y)}</span><span className="pg-u">{unit}</span>
      {bw.change != null && bw.change !== 0 && <span className="pg-delta flat">{signed(bw.change)}</span>}
    </div>
    <div className="pg-lift-s">{fmtDate(last.d)}</div>
    {bw.points.length > 1 && <LineChart points={bw.points} h={120} unit={unit} color="var(--teal)" ariaLabel={t('Body weight')} />}
  </section>
}

export function ProgressSkeleton() {
  return <div className="pg pg-skel" aria-busy="true" aria-label={t('Loading…')} data-pg-loading>
    <div className="pg-sk pg-sk-hero" /><div className="pg-sk pg-sk-card" /><div className="pg-sk pg-sk-card short" />
  </div>
}

/**
 * `sessions` from a lib/progress.js adapter, in `unit`. `planned` training days a week or null;
 * `streak` a number from the source, false to leave it out, undefined to work it out. `bodyweight`
 * [{ d, w }] or null. `noWorkouts`: the source does not share workouts (lifts and records stay out).
 * `onRange(key)` is told when the range widens (a member's older workouts load); `partial` says the
 * oldest workouts are not all here; `note` a quiet line at the foot (where the sets come from).
 */
export default function Progress({ name, sessions, unit = 'kg', planned = null, streak, bodyweight = null, nameOf, ws = 1,
  noWorkouts = false, onRange, partial = false, loading = false, note = '', coach = '', today = todayISO(), checks = null, onStartCheck = null }) {
  const [range, setRange] = useState('12w')
  const m = useMemo(() => progressModel({ sessions, range, today, ws, planned, streak, bodyweight }), [sessions, range, today, ws, planned, streak, bodyweight])
  const pick = k => { setRange(k); onRange?.(k) }
  // The opening range too: a member's first page may stop inside it.
  useEffect(() => { onRange?.(range) }, [])
  const u = l => liftUnit(l, unit)
  const plan4 = m.planned ? m.planned * 4 : null
  const nothing = !sessions.length && !m.bodyweight
  const report = () => printProgress(m, { name, nameOf, unit, coach }).catch(() => {})
  const share = () => shareText(summaryText(m, { name, nameOf, unit }))
  return <div className="pg-wrap"><div className="pg" data-progress>
    <Segmented className="pg-range" of={t('Progress')} value={range} onChange={pick}
      options={RANGES.map(k => ({ value: k, label: k === 'all' ? t('All') : RANGE_SHORT[k] }))} />

    {loading && !sessions.length ? <ProgressSkeleton /> : nothing ? <div className="pg-hello" data-pg-empty>
      <Icon name="chartLine" />
      <p>{noWorkouts ? t('{0} does not share workouts, so there is nothing to chart yet.', name) : t('Nothing logged yet. {0}’s sessions show here once they train.', name)}</p>
    </div> : <>
      <section className="pg-hero" data-pg-hero>
        {m.headline ? <>
          <div className="pg-hero-k">{nameOf(m.headline.id)}{m.headline.machine ? <span className="pg-tag">Vitruvian</span> : null}</div>
          <div className="pg-hero-v"><span className="pg-hero-n">{signed(m.headline.change)}</span><span className="pg-hero-u">{u(m.headline)}</span></div>
          <div className="pg-hero-s">{t('Since {0}', fmtDate(m.headline.from))} · {fmtNum(m.headline.top)} {u(m.headline)}</div>
        </> : <>
          <div className="pg-hero-k">{rangeLabel(m.range.key)}</div>
          <div className="pg-hero-v"><span className="pg-hero-n">{fmtNum(m.trainingDays)}</span><span className="pg-hero-u">{t('Sessions')}</span></div>
          <div className="pg-hero-s">{m.lastDay ? `${t('Last workout')} ${fmtDate(m.lastDay)}` : '\u00a0'}</div>
        </>}
        <div className="pg-stats">
          <Stat attr="last4" label={t('Last 4 weeks')} value={plan4 ? `${m.last4} / ${plan4}` : fmtNum(m.last4)} sub={plan4 ? t('done of planned') : t('Sessions')} />
          {m.streak != null && <Stat attr="streak" label={t('Streak')} value={t('{0} wk', m.streak)} />}
          {!noWorkouts && <Stat attr="records" label={t('Records')} value={fmtNum(m.records.length)} sub={rangeLabel(m.range.key)} />}
        </div>
      </section>

      {!noWorkouts && m.lifts.length > 0 && <Lifts lifts={m.lifts} unit={unit} nameOf={nameOf} first={m.headline?.key || null} />}
      {sessions.length > 0 && <Weeks weeks={m.weeks} planned={m.planned} unit={unit} />}
      {!noWorkouts && m.lifts.length > 0 && <Records records={m.records} unit={unit} nameOf={nameOf} />}
      {m.bodyweight && <BodyWeight bw={m.bodyweight} unit={unit} />}
      {!m.sessions && sessions.length > 0 && <p className="pg-empty">{t('No sessions in this range.')}</p>}

      <div className="pg-actions">
        <Button variant="tinted" icon="note" onClick={report} data-pg-report>{t('Progress report')}</Button>
        <Button icon="share" onClick={share} data-pg-share>{t('Share')}</Button>
      </div>
    </>}
    {/* The Vitruvian Strength check (lib/strength-check.ts): `checks` from the same source, shown even
        before anything else is logged, so a first check can be started from here. */}
    {checks && !(loading && !sessions.length) && (checks.length > 0 || onStartCheck) && <StrengthCheckCard checks={checks} unit={unit} nameOf={nameOf} name={name} onStart={onStartCheck} />}
    {(partial || note) && <p className="pg-foot">{[partial ? t('Older workouts are not all loaded.') : '', note].filter(Boolean).join(' ')}</p>}
  </div></div>
}
