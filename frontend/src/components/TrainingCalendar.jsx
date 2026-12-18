// The training calendar (MJH Training fork, owner 2026-12-18), after the Yoga Club app's practice
// calendar: Week · Month · Quarter, earlier and later, Today, a day tapped opens its sheet. It holds
// no data of its own: `rangeOf(from, to)` gives each day's DayInfo (lib/plan-calendar.ts
// calendarRange for your own plan, memberRange for a client), so Plan and a client's page share it.
//
//   done     filled, the short name of what was done
//   planned  outlined, the short name of what is planned
//   missed   soft, only a day that had its own plan
//   today    ringed
//
// Which view was last used is this device's own (localStorage, `storageKey`), never synced.
import { useMemo, useState } from 'react'
import { t, tn, dateLocale } from '../lib/i18n.js'
import { DAYS, todayISO, isoOf } from '../lib/format.js'
import { addDays, weekStartFor, monthGrid } from '../lib/plan-calendar.ts'
import { Segmented } from './ui.jsx'
import Icon from './Icon.jsx'
import './TrainingCalendar.css'

const VIEWS = ['week', 'month', 'quarter']
const readView = key => { try { const v = localStorage.getItem(key); return VIEWS.includes(v) ? v : 'week' } catch { return 'week' } }
const dateOf = iso => new Date(iso + 'T12:00:00')
const monthName = (y, m, opts = { month: 'long' }) => new Date(y, m, 1, 12).toLocaleDateString(dateLocale(), opts)

/** A day's words for a screen reader: "Wednesday 16 December, today, done: Day 2". */
function dayLabel(d, iso, today, label) {
  const date = dateOf(iso).toLocaleDateString(dateLocale(), { weekday: 'long', day: 'numeric', month: 'long' })
  const bits = [date]
  if (iso === today) bits.push(t('Today'))
  if (d?.state === 'done') bits.push(t('Done') + ': ' + d.done.map(w => label(w.name) + (w.off ? ' (' + t('Off program') + ')' : '')).join(', '))
  else if (d?.state === 'planned') bits.push(t('Planned') + ': ' + d.planned.map(p => label(p.name, p)).join(', '))
  else if (d?.state === 'missed') bits.push(t('Missed'))
  else if (d?.state === 'rest') bits.push(t('Rest day'))
  return bits.join(', ')
}
/** The one line a day cell can show: what was done, else what is planned. */
// A month cell has room for two short lines: the first part of the name ("Day 2" of "Day 2 · Squat").
const firstWord = (d, label) => String(d?.done.length ? label(d.done[0].name) : d?.planned.length ? label(d.planned[0].name, d.planned[0]) : '').split(' · ')[0]

function Cell({ iso, d, inMonth, today, sel, onOpen, label, mini }) {
  // A day trained only off program (lib/program-status.ts) wears the done colour, softer.
  const off = !!d?.done.length && d.done.every(w => w.off)
  const cls = 'tcal-cell is-' + (d?.state || 'none') + (off ? ' is-off' : '') + (inMonth ? '' : ' is-out') + (iso === today ? ' is-today' : '') + (iso === sel ? ' is-sel' : '')
  const word = mini ? '' : firstWord(d, label)
  return <button type="button" className={cls} onClick={() => onOpen(iso)} aria-label={dayLabel(d, iso, today, label)} data-cal-day={iso}>
    <span className="tcal-num" aria-hidden="true">{dateOf(iso).getDate()}</span>
    {mini ? <i className="tcal-dot" aria-hidden="true" /> : <span className="tcal-word" aria-hidden="true">{word}</span>}
  </button>
}

function Month({ y, m, days, ws, today, sel, onOpen, label, mini }) {
  const cells = monthGrid(y, m, ws)
  const dow = [0, 1, 2, 3, 4, 5, 6].map(i => (ws + i) % 7)
  return <>
    <div className="tcal-dow" aria-hidden="true">{dow.map(d => <div key={d}>{mini ? t(DAYS[d]).slice(0, 1) : t(DAYS[d])}</div>)}</div>
    <div className="tcal-grid">{cells.map(iso => <Cell key={iso} iso={iso} d={days[iso]} inMonth={dateOf(iso).getMonth() === m}
      today={today} sel={sel} onOpen={onOpen} label={label} mini={mini} />)}</div>
  </>
}

function WeekRow({ iso, d, today, onOpen, label }) {
  const wd = dateOf(iso).getDay()
  const items = []
  for (const w of d?.done || []) items.push(<span key={'d' + w.id} className={'tcal-pill is-done' + (w.off ? ' is-off' : '')}>{label(w.name)}</span>)
  if (!d?.done.length) for (const p of d?.planned || []) items.push(<span key={'p' + p.routineId} className={'tcal-pill ' + (d.state === 'missed' ? 'is-missed' : 'is-planned')}>{label(p.name, p)}</span>)
  return <button type="button" className={'tcal-wrow is-' + (d?.state || 'none') + (iso === today ? ' is-today' : '')} onClick={() => onOpen(iso)}
    aria-label={dayLabel(d, iso, today, label)} data-cal-day={iso}>
    <span className="tcal-wday" aria-hidden="true"><span className="tcal-dw">{iso === today ? t('Today') : t(DAYS[wd])}</span><span className="tcal-dn">{dateOf(iso).getDate()}</span></span>
    <span className="tcal-items" aria-hidden="true">{items.length ? items
      : <span className="tcal-none">{d?.state === 'rest' ? t('Rest day') : iso < today ? '' : t('Nothing planned')}</span>}</span>
    <Icon name="chevronRight" className="tcal-chev" />
  </button>
}

/**
 * `rangeOf(from, to)`: { [iso]: DayInfo }. `label(name, plannedItem?)`: the short words for a day.
 * `ws`: the week's first day (0..6). `onOpenDay(iso)`. `sel`: the day whose sheet is open.
 */
export default function TrainingCalendar({ rangeOf, label = n => n, ws = 1, today = todayISO(), onOpenDay, sel = null, storageKey = 'mjh_plan_cal_view', attr = 'plan' }) {
  const [view, setViewState] = useState(() => readView(storageKey))
  const [anchor, setAnchor] = useState(today)
  const setView = v => { setViewState(v); setAnchor(today); try { localStorage.setItem(storageKey, v) } catch { /* not remembered then */ } }
  const a = dateOf(anchor)
  const step = n => setAnchor(view === 'week' ? addDays(anchor, 7 * n)
    : isoOf(new Date(a.getFullYear(), a.getMonth() + (view === 'month' ? 1 : 3) * n, 1, 12)))
  // What the view shows, and the days asked for (a month's grid spills into the weeks around it).
  const shown = useMemo(() => {
    if (view === 'week') { const s = weekStartFor(anchor, ws); return { from: s, to: addDays(s, 6) } }
    if (view === 'month') { const g = monthGrid(a.getFullYear(), a.getMonth(), ws); return { from: g[0], to: g.at(-1) } }
    const first = monthGrid(a.getFullYear(), a.getMonth() - 1, ws), last = monthGrid(a.getFullYear(), a.getMonth() + 1, ws)
    return { from: first[0], to: last.at(-1) }
  }, [view, anchor, ws]) // eslint-disable-line react-hooks/exhaustive-deps
  const days = rangeOf(shown.from, shown.to)
  let range, body
  if (view === 'week') {
    const s = shown.from, e = shown.to
    range = `${dateOf(s).toLocaleDateString(dateLocale(), { day: 'numeric', month: 'short' })} – ${dateOf(e).toLocaleDateString(dateLocale(), { day: 'numeric', month: 'short' })}`
    body = <div className="tcal-week">{[0, 1, 2, 3, 4, 5, 6].map(i => { const iso = addDays(s, i); return <WeekRow key={iso} iso={iso} d={days[iso]} today={today} onOpen={onOpenDay} label={label} /> })}</div>
  } else if (view === 'month') {
    range = `${monthName(a.getFullYear(), a.getMonth())} ${a.getFullYear()}`
    body = <Month y={a.getFullYear()} m={a.getMonth()} days={days} ws={ws} today={today} sel={sel} onOpen={onOpenDay} label={label} />
  } else {
    const months = [-1, 0, 1].map(i => new Date(a.getFullYear(), a.getMonth() + i, 1, 12))
    range = `${monthName(months[0].getFullYear(), months[0].getMonth(), { month: 'short' })} – ${monthName(months[2].getFullYear(), months[2].getMonth(), { month: 'short' })} ${months[2].getFullYear()}`
    body = <div className="tcal-q">{months.map(md => <div key={md.getMonth()}>
      <h3>{monthName(md.getFullYear(), md.getMonth())}</h3>
      <Month y={md.getFullYear()} m={md.getMonth()} days={days} ws={ws} today={today} sel={sel} onOpen={onOpenDay} label={label} mini />
    </div>)}</div>
  }
  const inView = iso => view !== 'month' || dateOf(iso).getMonth() === a.getMonth()
  const doneN = Object.values(days).filter(d => d.state === 'done' && inView(d.iso)).length
  const offN = Object.values(days).filter(d => inView(d.iso) && d.done.some(w => w.off)).length
  return <div className={'card tcal tcal--' + view} data-calendar={attr} data-cal-view={view}>
    <div className="tcal-nav">
      <button type="button" className="tcal-arrow" onClick={() => step(-1)} aria-label={t('Earlier')}><Icon name="chevronLeft" /></button>
      <h2 className="tcal-range" aria-live="polite">{range}</h2>
      <button type="button" className="tcal-arrow" onClick={() => step(1)} aria-label={t('Later')}><Icon name="chevronRight" /></button>
      <button type="button" className="tcal-today" onClick={() => setAnchor(today)} disabled={anchor === today}>{t('Today')}</button>
    </div>
    <Segmented className="tcal-seg" value={view} onChange={setView}
      options={[{ value: 'week', label: t('Week') }, { value: 'month', label: t('Month') }, { value: 'quarter', label: t('Quarter') }]} />
    {body}
    <div className="tcal-foot">
      <span className="tcal-key" aria-hidden="true">
        <span><i className="k is-done" />{t('Done')}</span><span><i className="k is-planned" />{t('Planned')}</span><span><i className="k is-missed" />{t('Missed')}</span>
        {offN > 0 && <span><i className="k is-off" />{t('Off program')}</span>}
      </span>
      {view !== 'week' && <span className="tcal-sum">{tn('{0} day trained', '{0} days trained', doneN)}</span>}
    </div>
  </div>
}

