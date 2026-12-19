import { favRoutinesFirst } from '../lib/routine-favs.js'
import { useMemo } from 'react'
import { useStore } from '../store/useStore.js'
import { useUI } from '../store/useUI.js'
import { startFlow, menuSheet } from '../sheets.jsx'
import { t, tn, exerciseNameFor, exerciseNameClass } from '../lib/i18n.js'
import { exCount, todayISO, DAYN, fmtDaysAgo } from '../lib/format.js'
import { setLabel, supersetUnits } from '../lib/history.js'
import { exerciseTiming, groupTiming, sessionSummary, isGroup } from '../lib/session-timing.js'
import { estimateMinutes } from '../lib/routine-tags.js'
import { restSecFor } from '../lib/supersetFlow.js'
import { isWarmupRow } from '../lib/workout-model.js'
import { buildCombinedEntries, deriveSessionName } from '../lib/session-merge.js'
import { daySessionsStatus } from '../lib/day-sessions.js'
import { exOr } from '../lib/exercises.js'
import { speedUnitOf } from '../lib/speed.js'
import { glyphOf } from '../lib/glyphs.js'
import { leftoversBefore } from '../lib/leftovers.js'
import { Button, Row } from './ui.jsx'
import { RoutineFinder, useCatalogue } from './RoutineFinder.jsx'
import { ownOnly } from '../lib/routine-finder.js'
import { memberNames } from '../lib/coach-roster.js'
import { useAppMode } from './app-mode.js'
import { openPreview } from './CoachHome.jsx'
import MiniBodyMap from './MiniBodyMap.jsx'

const ui = () => useUI.getState()
// The same gate as App.jsx's /vitruvian route and Home's entry (views/Home.jsx): the flag and Bluetooth.
export const vitruvianHere = () => import.meta.env.VITE_VITRUVIAN === '1' &&
  ((typeof navigator !== 'undefined' && !!navigator.bluetooth) || (import.meta.env.VITE_MOBILE === '1' && globalThis.Capacitor?.getPlatform?.() === 'ios'))
const S = () => useStore.getState().S

// Settings → Workout → "Preview before starting" (#976): a planned session opens on what it
// holds, with Start at its foot, instead of starting on the tap. Off (the default) starts at once,
// the way it always did. Every start of a planned session goes through here.
// `preview: false`: the caller showed its own preview already (MJH Training fork: RoutinePreview's
// Start); the exercises you did not get to are still offered first.
export function startOrPreview(routineIds, { preview = true } = {}) {
  const ids = [].concat(routineIds || [])
  // #985: the last session ended before its routine did. Asked once per such session, then the
  // answer is remembered (S.leftoverSeen) and Start goes back to one tap.
  const left = ids.length ? leftoversBefore(S(), todayISO(), ids) : null
  if (left) return askLeftovers(left, ids, preview)
  if (preview && S().previewStart === true && ids.length) { previewSheet(ids); return }
  startFlow(ids)
}

const answered = left => useStore.getState().update(s => { s.leftoverSeen = left.key })
const leftFrom = left => t('From {0}, {1}', deriveSessionName(left.routines.map(r => r.name)), fmtDaysAgo(left.d))
/** Starts the leftovers first, then `ids` (today's plan, or nothing). */
export function startWithLeftovers(left, ids = []) {
  answered(left)
  startFlow(ids, { lead: left })
}
function askLeftovers(left, ids, preview = true) {
  const n = left.ex.length
  menuSheet({
    title: tn('You didn’t get to {0} exercise last time', 'You didn’t get to {0} exercises last time', n),
    subtitle: leftFrom(left),
    items: [
      { icon: 'play', label: tn('Start with the {0} exercise you didn’t get to', 'Start with the {0} exercises you didn’t get to', n), sub: t('Then today’s plan, as usual'), onClick: () => startWithLeftovers(left, ids) },
      { icon: 'skipForward', label: t('Just today’s plan'), sub: t('Let them go. No one’s counting.'), onClick: () => { answered(left); startOrPreview(ids, { preview }) } },
    ],
  })
}

/* ---------- the start picker (#930) ---------- */
// Which workout to start, straight from the Start button (a long press, or every tap with
// Settings → Workout → Start button → "Lets you pick"), and from Home's "Choose a different
// workout": today's plan on top, every other routine below it (scheduled on another day or on
// none), and a freestyle session last. One tap starts it, or opens its preview.
function StartPicker({ close }) {
  const st = useStore(s => s.S)
  // MJH Training fork (owner, 2026-12-17): the other routines through the routine finder (search,
  // chips, groups), a tap opening the routine's preview with Start at its foot. Training mode (and
  // anyone who does not coach): your own only, no member's routines and no classes.
  const [mode, , coaches] = useAppMode()
  const today = todayISO()
  const sessions = daySessionsStatus(st, today).filter(x => x.routines.length)
  const planned = new Set(sessions.flatMap(x => x.ids))
  // Starred routines first (lib/routine-favs.js, #327), each half in Plan's order.
  const others = useMemo(() => favRoutinesFirst((st.routines || []).filter(r => !planned.has(r.id))), [st.routines, [...planned].join('|')])
  const all = useCatalogue(others, { coach: coaches, people: memberNames(st.coachPeople) })
  const items = mode === 'coach' ? all : ownOnly(all)
  const vitruvian = vitruvianHere()
  const go = ids => { close(); startOrPreview(ids) }
  const nameOf = s => deriveSessionName(s.routines.map(r => r.name))
  const firstOpen = sessions.find(x => !x.done)
  const left = leftoversBefore(st, today, firstOpen ? firstOpen.ids : [])
  return <>
    <h3 style={{ marginBottom: 2 }}>{t('What are we training?')}</h3>
    <div className="muted small" style={{ marginBottom: 12 }}>
      {sessions.length ? t('Today is {0}. Or pick anything else.', sessions.map(nameOf).join(', ')) : t('Rest day, but no one’s stopping you.')}
    </div>
    {left && <div className="list menu-list" style={{ marginBottom: 14 }}>
      <Row icon="history" iconTint="var(--orange)" title={tn('Start with the {0} exercise you didn’t get to', 'Start with the {0} exercises you didn’t get to', left.ex.length)}
        subtitle={leftFrom(left) + (firstOpen ? ' · ' + t('then {0}', nameOf(firstOpen)) : '')} accessory="chevron"
        onClick={() => { close(); startWithLeftovers(left, firstOpen ? firstOpen.ids : []) }} />
    </div>}
    {sessions.length > 0 && <>
      <h4 className="sec">{t('Today')} · {t(DAYN[new Date(today + 'T12:00:00').getDay()])}</h4>
      <div className="list menu-list start-today" style={{ marginBottom: 14 }}>
        {sessions.map((s, i) => <Row key={s.ids.join('+')} icon={s.done ? 'checkCircle' : glyphOf(s.routines[0].emoji)}
          iconTint={s.done ? 'var(--green)' : 'var(--acc)'} title={nameOf(s)}
          subtitle={s.done ? t('Done today. Again?') : exCount(s.routines.reduce((n, r) => n + (r.ex || []).length, 0))}
          accessory="chevron" className={!s.done && i === sessions.findIndex(x => !x.done) ? 'start-first' : ''}
          onClick={() => go(s.ids)} />)}
      </div>
    </>}
    {items.length > 0 && <div data-start-finder style={{ marginBottom: 14 }}>
      <h4 className="sec">{sessions.length ? t('Other routines') : t('Your routines')}</h4>
      <RoutineFinder items={items} collections={mode === 'coach'} barFrom={8} attr="start-routine"
        onOpen={it => openPreview(it.rt, { vitruvian })} />
    </div>}
    <div className="list menu-list" style={{ marginBottom: 14 }}>
      <Row icon="shuffle" title={t('Freestyle workout (pick as you go)')} accessory="chevron" onClick={() => { close(); startFlow([]) }} />
    </div>
    <Button variant="ghost" className="dim" onClick={close}>{t('Cancel')}</Button>
  </>
}
export const startPickerSheet = () => ui().openSheet(close => <StartPicker close={close} />)

/* ---------- the preview (#976) ---------- */
// What the session will put on screen, built the way Start builds it (lib/session-merge.js), so
// the weights shown are the ones you will get: each exercise with its work sets, and the warm-ups
// counted. Nothing is started or stored until Start.
function setsLine(entry, speedUnit) {
  const sets = entry.sets || []
  const work = sets.filter(s => !isWarmupRow(s))
  const warm = sets.length - work.length
  const labels = work.map(s => setLabel(entry.id, s, entry.target, speedUnit))
  const same = labels.length > 0 && labels.every(l => l === labels[0])
  const body = !labels.length ? '' : same ? `${tn('{0} set', '{0} sets', labels.length)} · ${labels[0]}` : labels.join(', ')
  return [body, warm ? t('warm-ups: {0}', String(warm)) : ''].filter(Boolean).join(' · ')
}

function Preview({ ids, close }) {
  const st = useStore(s => s.S)
  const built = useMemo(() => buildCombinedEntries(st, ids), [st, ids])
  const name = built.routines.length ? deriveSessionName(built.routines.map(r => r.name)) : t('Freestyle')
  const speedUnit = speedUnitOf(st)
  const start = () => { close(); startFlow(built.routineIds) }
  const other = () => { close(); startPickerSheet() }
  // How long between sets, sides and rounds (owner, 2026-12-19), as the workout screen will time
  // them (lib/session-timing.js), and the routines' own length estimate (lib/routine-tags.js).
  const units = useMemo(() => supersetUnits(built.entries), [built])
  const minutes = built.routines.reduce((n, r) => n + estimateMinutes(r).minutes, 0)
  const summary = built.entries.length ? sessionSummary(built.entries, units, st.restSec, minutes) : exCount(0)
  const timingAt = i => {
    const u = units.find(x => x.includes(i)) || [i]
    if (!isGroup(built.entries, u)) return exerciseTiming(built.entries, i, st.restSec)
    const sides = u.length > 1 ? exerciseTiming(built.entries, i, st.restSec, { inGroup: true, groupRest: restSecFor(built.entries, u, st.restSec) }) : ''
    // The group's line once, on its first exercise.
    return [u[0] === i ? groupTiming(built.entries, u, st.restSec) : '', sides].filter(Boolean).join(' · ')
  }
  return <>
    <div className="row between" style={{ gap: 12, marginBottom: 4 }}>
      <div style={{ minWidth: 0 }}>
        <h3 style={{ marginBottom: 2 }}>{name}</h3>
        <div className="muted small" data-preview-summary>{summary}</div>
      </div>
      <MiniBodyMap routines={built.routines} body={st.body} />
    </div>
    {built.entries.length
      ? <ol className="list preview-list" style={{ margin: '12px 0 16px' }} aria-label={t('In this workout')}>
        {built.entries.map((e, i) => {
          const ex = exOr(e.id)
          const timing = timingAt(i)
          return <li key={e.id + ':' + i} className="lrow">
            <span className="lrow-m">
              <span className={'lrow-t ' + exerciseNameClass(ex)}>{exerciseNameFor(ex)}</span>
              <span className="lrow-s">{setsLine(e, speedUnit) || t('Pick sets as you go')}</span>
              {timing && <span className="lrow-s" data-preview-timing>{timing}</span>}
            </span>
          </li>
        })}
      </ol>
      : <div className="muted small" style={{ margin: '12px 0 16px' }}>{t('No exercises in it yet. You can add them once it runs.')}</div>}
    <Button variant="primary" icon="play" onClick={start}>{t('Start {0}', name)}</Button>
    <div style={{ height: 8 }} />
    <Button variant="ghost" className="dim" icon="swap" onClick={other}>{t('Choose a different workout')}</Button>
  </>
}
export const previewSheet = ids => ui().openSheet(close => <Preview ids={[].concat(ids || [])} close={close} />)
