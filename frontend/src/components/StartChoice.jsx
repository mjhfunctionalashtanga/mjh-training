// The Start button's two ways in (owner, 2026-12-19: "In Start it should give <Just Lift>
// <Continue Program> as options"). A tap on Start with nothing running opens this sheet: Just Lift
// (no plan: the Vitruvian trainer's quick way where the trainer can run, else an empty session to
// log whatever you lift) or Continue Program (today's planned session, started the way Start always
// started it, so the preview and the exercises left over last time still come first). With nothing
// planned today, Continue Program says so and "Choose a workout" opens the same sheet as Home's
// "Choose a different workout". A long press and Settings → Start button → "Lets you pick" still
// open the picker; a running workout still resumes on a tap (components/TabBar.jsx).
import { useStore } from '../store/useStore.js'
import { useUI } from '../store/useUI.js'
import { t } from '../lib/i18n.js'
import { nav, closeThenNav } from '../lib/nav.js'
import { todayISO } from '../lib/format.js'
import { dayApart, daySessionsStatus } from '../lib/day-sessions.js'
import { deriveSessionName } from '../lib/session-merge.js'
import { handToTrainer } from '../lib/trainer-handoff.js'
import { writeWay } from '../lib/vitruvian-way.js'
import { startFlow } from '../sheets.jsx'
import { vitruvianHere } from './StartSheets.jsx'
import { usePlanLabel, chooseWorkoutSheet } from './PlanSheets.jsx'
import { Button, Row } from './ui.jsx'

/**
 * Just Lift: lifting with no plan. Where the Vitruvian trainer can run it opens in its quick way
 * (Just Lift on the machine); anywhere else an empty session starts, to log whatever you lift.
 * `close`: the sheet it was tapped in, closed first.
 */
export function justLift(close = null) {
  if (vitruvianHere()) {
    // Nothing handed over from Coach mode a moment ago may pull the trainer into a routine instead.
    handToTrainer(null)
    writeWay('quick')
    if (close) closeThenNav(close, '/vitruvian')
    else nav('/vitruvian')
    return
  }
  if (close) close()
  startFlow([])
}

function StartChoice({ ids, onStart, close }) {
  const st = useStore(s => s.S)
  const label = usePlanLabel()
  const today = todayISO()
  const routines = (ids || []).map(id => (st.routines || []).find(r => r && String(r.id) === String(id))).filter(Boolean)
  const name = routines.length ? deriveSessionName(routines.map(r => label(r.name, { routineId: r.id }))) : ''
  // A day trained in separate sessions (#908) with one already done: the one up is the next.
  const isNext = dayApart(st, today) && daySessionsStatus(st, today).some(x => x.done && x.routines.length)
  const planned = !!(ids && ids.length && name)
  const vit = vitruvianHere()
  return <div data-start-choice>
    <h3 style={{ marginBottom: 12 }}>{t('What are we training?')}</h3>
    <div className="list menu-list start-choice" style={{ marginBottom: 14 }}>
      <Row icon="bolt" iconTint="var(--orange)" title={t('Just Lift')}
        subtitle={vit ? t('Straight to the Vitruvian, no plan') : t('No plan. Log whatever you lift.')}
        accessory="chevron" className="start-choice-row" onClick={() => justLift(close)} tour="start-just-lift" />
      {planned
        ? <Row icon="play" iconTint="var(--acc)" title={t('Continue Program')}
          subtitle={isNext ? t('Next: {0}', name) : t('{0} · today', name)}
          accessory="chevron" className="start-choice-row" onClick={() => { close(); onStart(ids) }} tour="start-continue" />
        : <Row icon="calendar" title={t('Continue Program')} subtitle={t('Nothing planned today')} className="start-choice-row dim" tour="start-continue" />}
    </div>
    {!planned && <><Button icon="swap" onClick={() => { close(); chooseWorkoutSheet() }} data-start-choose>{t('Choose a workout')}</Button><div style={{ height: 8 }} /></>}
    <Button variant="ghost" className="dim" onClick={close}>{t('Cancel')}</Button>
  </div>
}

/** Opens the Start sheet. `ids`: today's planned session (null for none); `onStart(ids)` starts it. */
export const startChoiceSheet = (ids, onStart) => useUI.getState().openSheet(close => <StartChoice ids={ids} onStart={onStart} close={close} />)
