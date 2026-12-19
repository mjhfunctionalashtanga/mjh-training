// Coach mode and Training mode (MJH Training fork, owner 2026-12-17). At a client's private session
// the coach could not find the client's sessions among some 250 routines. So the app has two modes,
// one tap apart at the top of Home, the last one kept on the device:
//
//   Coach mode (an admin or a trainer only): "This week", each day with the members training and
//   their session ("Thu · Sam · Glutes A (Studio)"); then only "Your session today" and "Classes
//   today"; then Members (each with their weekly days) and Find a routine. A tap on a session opens
//   its preview. A routine with machine parts (owner 2026-12-18): "Coach Sam on the Vitruvian" (only
//   Sam lifts, you coach) or "Join Sam (take turns)" for a client's; "Start on the Vitruvian" for
//   your own. A routine with no machine parts: Start workout.
//   Training mode: Home as it was, your own plan, and Find a routine over your own routines.
//
// The roster is the coach's own (S.coachPeople, lib/coach-roster.js): it works for a client with no
// account, whose routines live on the coach's account as "Sam · …". A member connected to the
// coach can also get the week in their own app (POST /api/trainer/assign with the weekday), on a tap.
import { useEffect, useMemo, useRef, useState } from 'react'
import { useStore } from '../store/useStore.js'
import { useUI } from '../store/useUI.js'
import { t, tn } from '../lib/i18n.js'
import { todayISO, weekStartOf, DAYN, DAYS, fmtDate, exerciseNameText } from '../lib/format.js'
import { effectiveRoutines } from '../lib/history.js'
import { nav } from '../lib/nav.js'
import {
  cleanRoster, newPerson, withPerson, withoutPerson, setDay, suggestedPeople, routinesOf, shortTitle, weekRows, weekStartIso,
  entriesOn, PLACES, memberNames,
} from '../lib/coach-roster.js'
import { recentRows, setsText, movePlan, withoutSets, cleanCoachLog } from '../lib/coach-log.js'
import { exOr } from '../lib/exercises.js'
import { ownOnly, filterItems } from '../lib/routine-finder.js'
import { isMachineSlot } from '../lib/routine-tags.js'
import { handToTrainer } from '../lib/trainer-handoff.js'
import { assignRoutine, getMembers, getMember, trainerRoles, logWorkoutFor, exName, initials, tintOf } from '../lib/trainer-api.js'
import { searchPeople, matchesName } from '../lib/people-search.js'
import { fromCoachLog, fromProjection, mergeSessions, plannedDays, liftsOf, reachesPast, pageUntil } from '../lib/progress.js'
import Progress from './Progress.jsx'
import { trainerHere, goStrengthCheck } from './StrengthCheckCard.jsx'
import { checksOf } from '../lib/strength-check.ts'
import { startOrPreview } from './StartSheets.jsx'
import { Button, Row, Section, Segmented, TextField, SearchField } from './ui.jsx'
import { RoutineFinder, useCatalogue, WHERE_LABEL, tagLine } from './RoutineFinder.jsx'
import { previewRoutine, RoutinePreview } from './RoutinePreview.jsx'
import CardHead from './CardHead.jsx'
import { useAppMode } from './app-mode.js'
import Icon from './Icon.jsx'
import TrainingCalendar from './TrainingCalendar.jsx'
import { routinesFor } from '../lib/routine-meta.ts'
import { memberRange } from '../lib/plan-calendar.ts'
import { programsFor, versionLabels } from '../lib/step-programs.ts'
import { openCoachSettings, openNewClient, hasCoachSettings } from './CoachSettings.jsx'
import { showsDashboard } from '../lib/trainer-api.js'

const ui = () => useUI.getState()
const DAY_SHORT = DAYS

export { useAppMode }

/** The switch at the top of Home: only for an account that coaches. */
export function ModeSwitch({ mode, onChange }) {
  return <div className="cm-switch" data-mode-switch={mode}>
    <Segmented options={[{ value: 'coach', label: t('Coach mode') }, { value: 'training', label: t('Training mode') }]} value={mode} onChange={onChange} />
  </div>
}

/**
 * The routine's buttons (owner 2026-12-18: three start buttons were confusing, and "you can't do a
 * Vitruvian workout without a Vitruvian"). With machine parts, only the machine's buttons:
 *   a client's (`person`): Coach {name} on the Vitruvian (they lift, you coach: only they are on the
 *     turns, their sets kept for them, nothing in your history), then Join {name} (take turns: you
 *     and they, as Train together was);
 *   your own: Start on the Vitruvian.
 * No machine parts (or a build without the machine): Start workout, as before.
 */
// Every sheet goes first (the preview may sit on Find a routine or Members), then the start.
// Start goes the way every planned start goes (StartSheets startOrPreview: the exercises you did not
// get to last time are offered first), without the older preview: this one was it. `ids`: what
// Start starts (today can be two routines; the preview shows each).
const leaveTo = fn => { ui().closeAll(); fn() }
function actionsFor(rt, { person = null, vitruvian: here = false, ids = null } = {}) {
  // The machine's buttons only for a routine with machine settings on a slot (a Home or Gym
  // version has none: it starts as a workout in the app).
  const vitruvian = here && (rt.ex || []).some(isMachineSlot)
  const starts = ids && ids.length ? ids : [rt.id]
  if (!vitruvian) return () => [{ label: t('Start workout'), icon: 'play', attr: 'preview-start', onClick: () => leaveTo(() => startOrPreview(starts, { preview: false })) }]
  if (!person) return () => [{ label: t('Start on the Vitruvian'), icon: 'dumbbell', attr: 'preview-vitruvian', onClick: () => leaveTo(() => toTrainer(rt, null)) }]
  return () => [
    { label: t('Coach {0} on the Vitruvian', person.name), icon: 'dumbbell', attr: 'preview-coach', onClick: () => leaveTo(() => toTrainer(rt, person, false)) },
    { label: t('Join {0} (take turns)', person.name), icon: 'personCircle', attr: 'preview-together', onClick: () => leaveTo(() => toTrainer(rt, person, true)) },
  ]
}
/** Hands the routine to the trainer and opens it: alone, or with `person` (withMe: you take turns with them; without: you coach, they lift). */
function toTrainer(rt, person, withMe = false) {
  handToTrainer(person ? { routineId: rt.id, person: { name: person.name, uid: person.uid }, withMe } : { routineId: rt.id })
  nav('/vitruvian')
}
export const openPreview = (rt, opts = {}) => previewRoutine(rt, actionsFor(rt, opts))

/**
 * A planned session's preview (Home's today row, both modes): each of its routines in turn, then
 * Start for all of them. One routine with machine settings gets the machine's button in its place.
 */
export function openSessionPreview(ids, { vitruvian = false } = {}) {
  const all = useStore.getState().S.routines || []
  const rts = [].concat(ids || []).map(id => all.find(r => r && String(r.id) === String(id))).filter(Boolean)
  if (!rts.length) { startOrPreview(ids); return }
  if (rts.length === 1) { openPreview(rts[0], { vitruvian, ids: rts.map(r => r.id) }); return }
  const actions = actionsFor(rts[0], { vitruvian: false, ids: rts.map(r => r.id) })
  ui().openSheet(() => <div data-session-preview>
    {rts.map((rt, i) => <RoutinePreview key={rt.id} rt={rt} actions={i === rts.length - 1 ? actions() : []} />)}
  </div>)
}

/** Find a routine: the picker in a sheet; a result opens its preview. Training mode: your own only. */
function BrowseSheet({ mode, vitruvian }) {
  const S = useStore(s => s.S)
  const [, , coaches] = useAppMode()
  const coachNow = mode === 'coach'
  const people = cleanRoster(S.coachPeople)
  // Sorted as a coach sees them whenever the account coaches, so Training mode can leave members and classes out.
  const all = useCatalogue(S.routines, { coach: coaches, people: memberNames(people) })
  const items = coachNow ? all : ownOnly(all)
  const personOf = it => (it.person ? people.find(p => p.name.toLowerCase() === it.person.toLowerCase()) || { name: it.person } : null)
  return <div data-browse-sheet>
    <h3 style={{ marginBottom: 10 }}>{t('Find a routine')}</h3>
    <RoutineFinder items={items} collections={coachNow} barFrom={1}
      onOpen={it => openPreview(it.rt, { vitruvian, person: coachNow ? personOf(it) : null })} />
  </div>
}
export const openBrowse = (mode, vitruvian) => ui().openSheet(() => <BrowseSheet mode={mode} vitruvian={vitruvian} />)

/** A row: "Sam · Glutes A (Studio)". */
function SessionRow({ label, routine, place, onOpen, attr }) {
  const where = place ? ` (${WHERE_LABEL[place]?.() || place})` : ''
  return <button type="button" className="item cm-row" onClick={onOpen} {...{ [`data-${attr}`]: routine.id }}>
    <span className="grow item-open"><span className="tt">{label}{where}</span></span>
    <Icon name="chevronRight" className="chev" />
  </button>
}

/** Coach mode's Home: the week, your session and the classes today, Members, Find a routine. */
export function CoachHome({ vitruvian = false }) {
  const S = useStore(s => s.S)
  const user = useStore(s => s.user)
  const config = useStore(s => s.config)
  const roster = useMemo(() => cleanRoster(S.coachPeople), [S.coachPeople])
  const today = todayISO()
  const rows = weekRows(roster, S.routines, weekStartIso(today, weekStartOf(S)))
  const todayDay = new Date(today + 'T12:00:00').getDay()
  const mine = (() => { try { return effectiveRoutines(S, today) } catch { return [] } })()
  const classes = entriesOn(roster, S.routines, todayDay, 'class')
  const members = roster.filter(p => p.kind === 'member')
  const suggested = members.length ? [] : suggestedPeople(S.routines, roster, { ownName: user?.name || '' })
  const anyone = rows.some(r => r.entries.length)
  const settings = () => openCoachSettings()
  const [q, setQ] = useState('')
  return <div data-coach-home>
    <style>{COACH_CSS}</style>
    {/* Coach settings (components/CoachSettings.jsx): add a client, Members, the trainer dashboard, coaching defaults. */}
    {/* One field for people and routines, right at the top (owner 2026-12-18: "Type their name, it
        pulls up their routines and stuff immediately"). While it holds text, its results are the page. */}
    <div className="cm-top">
      <SearchField value={q} onChange={e => setQ(e.target.value)} onClear={() => setQ('')} placeholder={t('Search people and routines')} aria-label={t('Search people and routines')}
        enterKeyHint="search" autoCorrect="off" autoCapitalize="words" spellCheck={false} data-home-search-field />
      {hasCoachSettings() && <button type="button" className="iconbtn" onClick={settings} aria-label={t('Coach settings')} data-coach-settings><Icon name="gear" /></button>}
    </div>
    {q.trim() ? <SearchResults q={q} roster={roster} routines={S.routines} vitruvian={vitruvian} today={today} /> : <>
    <div className="card" data-week-strip>
      <CardHead icon="calendar" tint="var(--acc)" title={t("Who's training this week")} />
      {anyone ? <div className="list cm-week">
        {rows.filter(r => r.entries.length || r.iso === today).map(r => <div key={r.iso} className={'cm-day' + (r.iso === today ? ' today' : r.iso < today ? ' past' : '')} data-week-day={r.day}>
          <div className="cm-dname">{t(DAY_SHORT[r.day])}{r.iso === today ? ` · ${t('Today')}` : ''}</div>
          {r.entries.length ? r.entries.map(e => <SessionRow key={e.person.id} attr="week-session" label={`${e.person.name} · ${shortTitle(e.routine.name, e.person.name)}`}
            routine={e.routine} place={e.place} onOpen={() => openPreview(e.routine, { vitruvian, person: e.person })} />)
            : <div className="sub cm-none">{t('Nobody today')}</div>}
        </div>)}
      </div> : <p className="sub" data-week-empty>{members.length ? t('No sessions set for this week yet. Give your members their days in Members.') : t('Add your members and give each their training days. Their sessions show here.')}</p>}
      {suggested.length > 0 && <SuggestBox names={suggested.map(s => s.name)} />}
    </div>

    <div className="card" data-today-mine>
      <CardHead icon="person" tint="var(--blue)" title={t('Your session today')} />
      {mine.length ? <div className="list">{mine.map(rt => <SessionRow key={rt.id} attr="my-session" label={rt.name} routine={rt} onOpen={() => openPreview(rt, { vitruvian })} />)}</div>
        : <p className="sub">{t('Rest day')}</p>}
    </div>

    <div className="card" data-today-classes>
      <CardHead icon="personCircle" tint="var(--orange)" title={t('Classes today')} />
      {classes.length ? <div className="list">{classes.map(e => <SessionRow key={e.person.id} attr="class-session" label={`${e.person.name} · ${shortTitle(e.routine.name)}`}
        routine={e.routine} place={e.place} onOpen={() => openPreview(e.routine, { vitruvian })} />)}</div>
        : <p className="sub">{t('No class today')}</p>}
    </div>

    {/* The coach's people, on the page (owner 2026-12-19): Add a client, Members, the trainer
        dashboard; Coach settings keeps only the coaching voice. */}
    <Section>
      {user?.admin === true && <div data-coach-add-client><Row icon="plus" title={t('Add a client')} subtitle={t('A sign-up link with their plan, a QR code and a card to print.')} accessory="chevron"
        onClick={() => { openNewClient().catch(e => ui().toast(e?.message || String(e))) }} /></div>}
      <div data-coach-members><Row icon="person" title={t('Members')} subtitle={members.length ? String(members.length) : undefined} accessory="chevron" onClick={() => openMembers(vitruvian)} /></div>
      {showsDashboard(config) && <div data-coach-dashboard><Row icon="clipboard" title={t('Trainer dashboard')} subtitle={t('The people you train, and how they are doing')} accessory="chevron"
        onClick={() => nav('/trainer')} /></div>}
      <Row icon="magnifier" title={t('Find a routine')} accessory="chevron" onClick={() => openBrowse('coach', vitruvian)} />
      {hasCoachSettings() && <Row icon="gear" title={t('Coach settings')} accessory="chevron" onClick={settings} />}
    </Section>
    </>}
  </div>
}

// The accounts connected to you (the trainer dashboard's list), fetched once when a search first
// needs them and kept for a few minutes in this screen's memory only (lib/trainer-api.js's rule).
let accountsCache = null
/** Drops the accounts kept for search (a sign-out, a test). */
export const forgetAccounts = () => { accountsCache = null }
function useAccounts(want) {
  const config = useStore(s => s.config)
  const uid = useStore(s => s.user?.id || '')
  const trainer = trainerRoles(config).trainer
  const fresh = () => (accountsCache && accountsCache.uid === uid && Date.now() - accountsCache.at < 5 * 60000 ? accountsCache.list : null)
  const [got, setGot] = useState(() => ({ uid, list: fresh() }))
  const list = got.uid === uid ? got.list : null
  useEffect(() => {
    if (!want || !trainer || list) return undefined
    const cached = fresh()
    if (cached) { setGot({ uid, list: cached }); return undefined }
    let live = true
    getMembers().then(r => { const l = (r?.members || []).filter(m => m?.member?.id); accountsCache = { uid, at: Date.now(), list: l }; if (live) setGot({ uid, list: l }) })
      .catch(() => { if (live) setGot({ uid, list: [] }) })
    return () => { live = false }
  }, [want, trainer, list, uid])
  return trainer ? list || [] : []
}

/**
 * A member's routines: on one of their days (the next one from `today` first), then the others
 * named for them.
 */
export function theirRoutines(routines, p, today = todayISO()) {
  const d0 = new Date(today + 'T12:00:00').getDay()
  const dayIds = Object.keys(p.days || {}).map(Number).sort((a, b) => ((a - d0 + 7) % 7) - ((b - d0 + 7) % 7)).map(d => String(p.days[d]))
  const all = routines || []
  // Tagged for them (lib/routine-meta.ts `people`), else named for them; a routine tagged for others only is theirs no more.
  return dayIds.map(id => all.find(r => r && String(r.id) === id)).filter(Boolean)
    .concat(p.kind === 'member' ? routinesFor(all, p, [p]) : [])
    .concat(p.kind === 'member' ? routinesOf(all, p.name).filter(r => !Array.isArray(r.people)) : [])
    .filter((r, i, a) => a.findIndex(x => x.id === r.id) === i)
}

/** Their next training day from today: "Today · Upper", "Thu · Lower", or null. */
function nextDay(p, today) {
  const d0 = new Date(today + 'T12:00:00').getDay()
  for (let i = 0; i < 7; i++) {
    const d = (d0 + i) % 7
    if (p.days?.[d]) return { day: d, i, id: String(p.days[d]) }
  }
  return null
}

/** A tiny line of their most trained lift's top sets (kept sets), the newest eight sessions. */
function Spark({ sessions }) {
  const lift = useMemo(() => liftsOf(sessions, null).find(l => l.points.filter(x => x.top > 0).length > 1), [sessions])
  if (!lift) return null
  const pts = lift.points.filter(x => x.top > 0).slice(-8).map(x => x.top)
  const lo = Math.min(...pts), hi = Math.max(...pts), span = hi - lo || 1
  const d = pts.map((v, i) => `${(i / (pts.length - 1) * 60 + 2).toFixed(1)},${(18 - (v - lo) / span * 14).toFixed(1)}`).join(' ')
  return <svg className="cm-spark" viewBox="0 0 64 20" aria-hidden="true"><polyline points={d} /></svg>
}

/**
 * A person found by the search: a row that opens in place. Open: their next day and last session,
 * a small line of their most trained lift, their routines (a tap previews; Start and Train together
 * right on the row), and their full page (Progress, days, account). An account not on your roster:
 * what the dashboard says about them, and a way to it.
 */
function PersonCard({ hit, open, onToggle, vitruvian, today }) {
  const S = useStore(s => s.S)
  const p = hit.person
  const summary = hit.account?.summary || null
  const kept = useMemo(() => (p ? fromCoachLog(cleanCoachLog(S.coachLog)[p.id] || [], S.unit === 'lb' ? 'lb' : 'kg') : []), [S.coachLog, p?.id])
  const rts = p ? theirRoutines(S.routines, p, today) : []
  const next = p ? nextDay(p, today) : null
  const nextRt = next ? (S.routines || []).find(r => r && String(r.id) === next.id) : null
  const lastKept = kept.length ? kept[kept.length - 1].d : null
  const last = [lastKept, summary?.lastWorkout].filter(Boolean).sort().pop() || null
  const sub = !p ? t('Connected account') : p.kind === 'class' ? t('Class')
    : hit.account && hit.account.member.name !== p.name ? hit.account.member.name : p.uid ? t('Connected account') : t('Member')
  const start = rt => leaveTo(() => startOrPreview([rt.id], { preview: false }))
  const coachOn = rt => leaveTo(() => toTrainer(rt, p, false))
  const join = rt => leaveTo(() => toTrainer(rt, p, true))
  // Linked to an account you can see: their shared workouts too, as from their own sheet.
  const linked = p?.uid && hit.account ? { id: hit.account.member.id, name: hit.account.member.name, unit: hit.account.member.unit } : null
  const full = () => (p ? openPerson(p.id, vitruvian) : (ui().closeAll(), nav('/trainer/m/' + encodeURIComponent(hit.id))))
  return <div className={'cm-pcard' + (open ? ' open' : '')} data-person-hit={hit.id}>
    <button type="button" className="cm-phead" onClick={onToggle} aria-expanded={open}>
      <span className="cm-av" style={{ '--tint': tintOf(hit.id) }} aria-hidden="true">{initials(hit.name)}</span>
      <span className="cm-pname"><span className="tt">{hit.name}</span><span className="ss">{sub}</span></span>
      <Icon name={open ? 'chevronUp' : 'chevronDown'} className="chev" />
    </button>
    {open && <div className="cm-pbody">
      <div className="cm-glance">
        {next && <div className="cm-g"><span className="cm-gl">{t('Next')}</span><span className="cm-gv">{next.i === 0 ? t('Today') : t(DAY_SHORT[next.day])}{nextRt ? ` · ${shortTitle(nextRt.name, p.name)}` : ''}</span></div>}
        <div className="cm-g"><span className="cm-gl">{t('Last workout')}</span><span className="cm-gv">{last ? fmtDate(last) : t('Not yet')}</span></div>
        {summary?.streak != null && <div className="cm-g"><span className="cm-gl">{t('Streak')}</span><span className="cm-gv">{t('{0} wk', summary.streak)}</span></div>}
        <Spark sessions={kept} />
      </div>
      {rts.length > 0 && <div className="list cm-prts" data-person-routines>
        {rts.map(rt => {
          const machine = vitruvian && (rt.ex || []).some(isMachineSlot)
          return <div key={rt.id} className="item cm-prt">
            <button type="button" className="grow item-open cm-prt-open" onClick={() => openPreview(rt, { vitruvian, person: p.kind === 'member' ? p : null })} data-person-routine={rt.id}>
              <span className="tt">{shortTitle(rt.name, p.name)}</span>
            </button>
            {/* A machine routine: Join (take turns) and Coach on the Vitruvian; no Start workout (owner 2026-12-18). */}
            {machine && p.kind === 'member' ? <>
              <button type="button" className="cm-act" onClick={() => join(rt)} aria-label={t('Join {0} (take turns)', p.name)} data-person-together={rt.id}><Icon name="personCircle" /></button>
              <button type="button" className="cm-act go" onClick={() => coachOn(rt)} aria-label={t('Coach {0} on the Vitruvian', p.name)} data-person-coach={rt.id}><Icon name="dumbbell" /></button>
            </> : <button type="button" className="cm-act go" onClick={() => start(rt)} aria-label={t('Start workout')} data-person-start={rt.id}><Icon name="play" /></button>}
          </div>
        })}
      </div>}
      {p && !rts.length && <p className="sub cm-none">{t('No routines named for them yet.')}</p>}
      <div className="cm-plinks">
        {p?.kind === 'member' && <Button size="sm" variant="tinted" icon="chartLine" onClick={() => openProgress(p, linked)} data-person-progress>{t('Progress')}</Button>}
        <Button size="sm" variant="plain" trailingIcon="chevronRight" onClick={full} data-person-open>{p ? t('Open {0}', p.name) : t('Open in the dashboard')}</Button>
      </div>
    </div>}
  </div>
}

/**
 * The results of Coaching's search: the people you coach whose name answers it (the roster and
 * the accounts connected to you, once each), the first one open in place, then the routines Find a
 * routine would list. All of it from what is on this device; the accounts list is fetched once.
 */
function SearchResults({ q, roster, routines, vitruvian, today }) {
  const accounts = useAccounts(true)
  const all = useCatalogue(routines, { coach: true, people: memberNames(roster) })
  const people = searchPeople({ roster, accounts, query: q, limit: 8 })
  const [openId, setOpenId] = useState(undefined)
  const firstId = people[0] ? people[0].kind + people[0].id : null
  const isOpen = h => (openId === undefined ? h.kind + h.id === firstId : openId === h.kind + h.id)
  useEffect(() => { setOpenId(undefined) }, [q])
  // Routines already showing in the open card are not listed again below.
  const under = new Set(people.filter(h => h.person && isOpen(h)).flatMap(h => theirRoutines(routines, h.person, today).map(r => String(r.id))))
  const found = filterItems(all, q).filter(it => !under.has(String(it.id)))
  const shown = found.slice(0, 8)
  const personOf = it => (it.person ? roster.find(p => p.name.toLowerCase() === it.person.toLowerCase()) || { name: it.person } : null)
  return <div className="cm-results" aria-live="polite" data-search-results>
    {people.length > 0 && <section data-search-people>
      <h4 className="sec">{t('Members')}</h4>
      {people.map(h => <PersonCard key={h.kind + h.id} hit={h} vitruvian={vitruvian} today={today} open={isOpen(h)}
        onToggle={() => setOpenId(isOpen(h) ? null : h.kind + h.id)} />)}
    </section>}
    {shown.length > 0 && <section data-search-routines>
      <h4 className="sec">{t('Routines')}</h4>
      <div className="list">{shown.map(it => <button key={it.id} type="button" className="item rf-item" onClick={() => openPreview(it.rt, { vitruvian, person: personOf(it) })} data-search-routine={it.id}>
        <span className="grow item-open"><span className="tt">{it.name}</span><span className="ss">{tagLine(it.tags, it.formats)}</span></span>
        <Icon name="chevronRight" className="chev" />
      </button>)}</div>
      {found.length > shown.length && <Button size="sm" variant="ghost" onClick={() => openBrowse('coach', vitruvian)} data-search-all>{t('Show all {0}', found.length)}</Button>}
    </section>}
    {!people.length && !shown.length && <div className="cm-nothing" data-search-none><Icon name="magnifier" /><p>{t('No one by that name, and no routine either.')}</p></div>}
  </div>
}

const updateRoster = fn => useStore.getState().update(st => { st.coachPeople = fn(cleanRoster(st.coachPeople)) })
function addPeople(names) {
  updateRoster(r => names.reduce((acc, n) => withPerson(acc, newPerson(n, 'member')), r))
  ui().toast(t('Added: {0}', names.join(', ')))
}

/**
 * The people the routine names suggest, each a chip of its own, all ticked: a tap leaves one out (your
 * own name, a word that only looks like a name). Nothing is anyone's until "Add them as members".
 */
function SuggestBox({ names }) {
  const [off, setOff] = useState(() => new Set())
  const picked = names.filter(n => !off.has(n))
  const flip = n => setOff(o => { const x = new Set(o); if (x.has(n)) x.delete(n); else x.add(n); return x })
  return <div className="cm-suggest" data-suggest>
    <div className="sub">{t('From your routine names. Tap a name to leave it out.')}</div>
    <div className="chips fit">
      {names.map(n => <button key={n} type="button" className={'chip nocap' + (off.has(n) ? '' : ' on')} aria-pressed={!off.has(n)} onClick={() => flip(n)} data-suggest-name={n}>{n}</button>)}
    </div>
    <Button size="sm" variant="tinted" icon="plus" disabled={!picked.length} onClick={() => addPeople(picked)} data-add-suggested>{t('Add them as members')}</Button>
  </div>
}

/** Members and classes, each with their days; add from the routine names, or by hand. */
function MembersSheet({ vitruvian = false }) {
  const S = useStore(s => s.S)
  const user = useStore(s => s.user)
  const roster = cleanRoster(S.coachPeople)
  const suggested = suggestedPeople(S.routines, roster, { ownName: user?.name || '' })
  const daysOf = p => Object.keys(p.days).map(Number).sort((a, b) => ((a + 6) % 7) - ((b + 6) % 7))
    .map(d => { const rt = (S.routines || []).find(r => r && String(r.id) === p.days[d]); return rt ? `${t(DAY_SHORT[d])} ${shortTitle(rt.name, p.name)}` : null }).filter(Boolean).join(' · ')
  const add = kind => ui().openSheet(close => <NameSheet kind={kind} close={close} />)
  const [q, setQ] = useState('')
  const hits = kind => roster.filter(p => p.kind === kind && matchesName(p.name, q))
  const list = kind => hits(kind).map(p => <Row key={p.id} icon={kind === 'class' ? 'personCircle' : 'person'} title={p.name}
    subtitle={daysOf(p) || t('No days yet')} accessory="chevron" onClick={() => openPerson(p.id, vitruvian)} />)
  return <div data-members-sheet>
    <h3 style={{ marginBottom: 10 }}>{t('Members')}</h3>
    {roster.length > 0 && <div className="cm-sticky"><SearchField value={q} onChange={e => setQ(e.target.value)} onClear={() => setQ('')} placeholder={t('Search members')} aria-label={t('Search members')}
      autoCorrect="off" autoCapitalize="words" spellCheck={false} data-members-search /></div>}
    {q.trim() ? <>
      {hits('member').length > 0 && <Section title={t('Members')}>{list('member')}</Section>}
      {hits('class').length > 0 && <Section title={t('Classes')}>{list('class')}</Section>}
      {!hits('member').length && !hits('class').length && <p className="sub cm-none" data-members-none>{t('No one by that name')}</p>}
    </> : <>
      {suggested.length > 0 && <SuggestBox names={suggested.map(s => s.name)} />}
      <Section title={t('Members')}>{list('member')}<Row icon="plus" title={t('Add a member')} onClick={() => add('member')} /></Section>
      <Section title={t('Classes')}>{list('class')}<Row icon="plus" title={t('Add a class')} onClick={() => add('class')} /></Section>
    </>}
  </div>
}
export const openMembers = (vitruvian = false) => ui().openSheet(() => <MembersSheet vitruvian={vitruvian} />)

function NameSheet({ kind, close, person = null }) {
  const [name, setName] = useState(person?.name || '')
  const ok = name.trim().length > 0
  const save = () => {
    if (!ok) return
    if (person) updateRoster(r => withPerson(r, { ...person, name: name.trim() }))
    else updateRoster(r => withPerson(r, newPerson(name.trim(), kind)))
    close()
  }
  return <div data-name-sheet>
    <h3 style={{ marginBottom: 10 }}>{person ? t('Name') : kind === 'class' ? t('Add a class') : t('Add a member')}</h3>
    <TextField value={name} onChange={e => setName(e.target.value)} placeholder={kind === 'class' ? t('Thursday circuit') : t('First name')} aria-label={t('Name')} data-person-name autoFocus />
    <div style={{ height: 10 }} />
    <Button variant="primary" onClick={save} disabled={!ok} data-person-save>{t('Save')}</Button>
  </div>
}

/** One member or class: their place, a routine for each weekday, and for a connected member "Send to their app". */
/** One day of a member's calendar: what they lifted with you that day, or what their day holds. */
function memberDaySheet(p, days, iso) {
  ui().openSheet(() => <div data-member-day={iso}>
    <h3 className="pday-h">{iso === todayISO() ? t('Today') : fmtDate(iso, true)}</h3>
    <div className="pday-sub">{p.name}</div>
    {days.length ? days.map((d, i) => <div key={i} className="pday-done">
      <div className="tt">{shortTitle(d.name || '', p.name) || t('Workout')}</div>
      {(d.entries || []).filter(e => e && e.id != null).map((e, j) => <div key={j} className="pday-ex"><b>{exerciseNameText(exOr(String(e.id)))}</b><span>{(e.sets || []).length ? tn('{0} set', '{0} sets', (e.sets || []).length) : ''}</span></div>)}
    </div>) : <p className="sub">{t('Nothing logged with you that day.')}</p>}
  </div>)
}

function PersonSheet({ id, close, vitruvian = false }) {
  const S = useStore(s => s.S)
  const config = useStore(s => s.config)
  const p = cleanRoster(S.coachPeople).find(x => x.id === id)
  const [accounts, setAccounts] = useState(null)
  const [sending, setSending] = useState(false)
  const [moving, setMoving] = useState(false)
  const trainer = trainerRoles(config).trainer
  useEffect(() => {
    if (!trainer) return undefined
    let live = true
    getMembers().then(r => { if (live) setAccounts((r?.members || []).filter(m => m?.member?.id).map(m => ({ ...m.member, unit: m.summary?.unit === 'lb' ? 'lb' : 'kg' }))) }).catch(() => { if (live) setAccounts([]) })
    return () => { live = false }
  }, [trainer])
  if (!p) return null
  const theirs = theirRoutines(S.routines, p)
  const order = Array.from({ length: 7 }, (_, i) => (weekStartOf(S) + i) % 7)
  const pickDay = day => ui().openSheet(c => <DayPickSheet person={p} day={day} close={c} />)
  const linked = p.uid ? accounts?.find(a => a.id === p.uid) : null
  // Each day once (POST /api/trainer/assign with the weekday, `replace`: a day given another routine
  // drops your old copy from that weekday, their own routines stay). Sent again, a day they already
  // have as it is comes back `unchanged`: the server writes nothing and tells them nothing.
  const send = async () => {
    if (sending) return
    setSending(true)
    const days = Object.entries(p.days)
    const n = { changed: 0, same: 0, failed: 0 }
    for (const [day, routineId] of days) {
      try {
        const r = await assignRoutine({ memberIds: [p.uid], routineId, day: Number(day), replace: true })
        const o = r?.results?.[0]?.outcome
        if (o === 'unchanged') n.same++
        else if (o === 'applied' || o === 'suggested') n.changed++
        else n.failed++
      } catch { n.failed++ }
    }
    setSending(false)
    ui().toast(n.failed ? t('{0} of {1} sent. Try the rest again later.', days.length - n.failed, days.length)
      : n.changed ? t('Sent to {0}’s app.', p.name) : t('Already in {0}’s app. Nothing changed.', p.name))
  }
  // Sets lifted as a guest in Train Together, kept on your account under their name (lib/coach-log.js).
  const kept = cleanCoachLog(S.coachLog)[p.id] || []
  const rows = recentRows(S.coachLog, p.id, 8)
  const move = async () => {
    if (moving || !linked) return
    setMoving(true)
    const plan = movePlan(useStore.getState().S.coachLog, p.id, linked.unit || 'kg')
    let stop = ''
    for (const { workout, sids } of plan) {
      try {
        await logWorkoutFor(p.uid, workout)
      } catch (e) {
        const code = e?.data?.code
        // They logged it and then removed it themselves: theirs to keep removed.
        if (!(e?.status === 409 && code === 'deleted')) { stop = e?.status === 403 && code === 'level' ? 'level' : 'fail'; break }
      }
      useStore.getState().update(st => { st.coachLog = withoutSets(st.coachLog, p.id, sids) })
    }
    setMoving(false)
    ui().toast(stop === 'level' ? t('{0} has not let you log their workouts. In their app: My coach may log my workouts.', p.name)
      : stop ? t('Some sets could not be moved. Try again later.') : t('Moved to {0}’s account.', p.name))
  }
  return <div data-person-sheet={p.id}>
    <h3 style={{ marginBottom: 4 }}>{p.name}</h3>
    {p.kind === 'member' && <Section>
      <Row icon="chartLine" iconTint="var(--acc)" title={t('Progress')} subtitle={progressLine(kept.length, !!linked)} accessory="chevron"
        onClick={() => openProgress(p, linked)} />
      {/* The Strength check on the Vitruvian, for them: their sets kept for them on your account. */}
      {vitruvian && <Row icon="gauge" iconTint="var(--acc)" title={t('Strength check')} subtitle={t('Their baseline on the Vitruvian, about 15 minutes.')} accessory="chevron"
        onClick={() => goStrengthCheck({ id: p.id, name: p.name })} />}
    </Section>}
    <Section title={t('Where')}>
      {/* Chips that wrap, never a segmented control: long words in some languages got squeezed. */}
      <div className="chips fit" style={{ padding: '4px 0' }}>
        {[{ value: '', label: t('As named') }, ...PLACES.map(v => ({ value: v, label: WHERE_LABEL[v]() }))].map(o => <button key={o.value || 'named'} type="button"
          className={'chip nocap' + ((p.place || '') === o.value ? ' on' : '')} aria-pressed={(p.place || '') === o.value} data-place={o.value || 'named'}
          onClick={() => updateRoster(r => withPerson(r, { ...p, place: o.value || null }))}>{o.label}</button>)}
      </div>
    </Section>
    {/* Their calendar (MJH Training fork): what they trained with you (the coach log), their days ahead. Read only. */}
    <Section title={t('Their calendar')}>
      <div style={{ padding: '4px 12px 10px' }}>
        <TrainingCalendar attr="member" storageKey="mjh_member_cal_view" ws={weekStartOf(S)} today={todayISO()}
          rangeOf={(from, to) => memberRange({ done: kept, days: p.days || {}, routines: S.routines }, from, to, todayISO())}
          label={name => shortTitle(name, p.name)}
          onOpenDay={iso => memberDaySheet(p, kept.filter(d => d && d.d === iso), iso)} />
      </div>
    </Section>
    {programsFor(S, p.id).length > 0 && <Section title={t('Their programs')}>
      <div data-their-programs>{programsFor(S, p.id).map(pr => <Row key={pr.id} icon="calendar" title={pr.name}
        subtitle={[pr.steps.map(st => st.name).join(' · '), versionLabels(pr).filter(Boolean).join(' · ')].filter(Boolean).join(' · ')} />)}</div>
    </Section>}
    {/* Their routines (owner 2026-12-18): each opens its preview (machine routines: Coach them, or Join them). */}
    {theirs.length > 0 && <Section title={t('Their routines')}>
      <div data-their-routines>{theirs.map(rt => <Row key={rt.id} title={shortTitle(rt.name, p.name)} accessory="chevron" onClick={() => openPreview(rt, { vitruvian, person: p.kind === 'member' ? p : null })} />)}</div>
    </Section>}
    <Section title={t('Training days')} footer={t('A day off has no routine. Their sessions show in This week.')}>
      {order.map(d => {
        const rt = (S.routines || []).find(r => r && String(r.id) === p.days[d])
        return <Row key={d} title={t(DAYN[d])} value={rt ? shortTitle(rt.name, p.name) : '–'} accessory="chevron" onClick={() => pickDay(d)} />
      })}
    </Section>
    {p.kind === 'member' && trainer && accounts && accounts.length > 0 && <Section title={t('Their account')} footer={linked ? t('Send this week puts each day’s routine in their own app, on that weekday. They see it came from you.') : undefined}>
      {/* One row each, never a segmented control: names side by side got squeezed unreadable (build 10). */}
      {[{ id: '', name: t('None') }, ...accounts].map(a => <Row key={a.id || 'none'} title={a.name || a.id} accessory={(p.uid || '') === a.id ? 'check' : 'none'}
        onClick={() => updateRoster(r => withPerson(r, { ...p, uid: a.id || undefined }))} />)}
      {linked && Object.keys(p.days).length > 0 && <div style={{ marginTop: 8 }}><Button variant="tinted" icon="share" onClick={send} disabled={sending} data-send-week>{t('Send this week to their app')}</Button></div>}
    </Section>}
    {rows.length > 0 && <Section title={t('Sets kept for them')} footer={t('Lifted as a guest on the Vitruvian. Kept on your account, not in your own history.')}>
      <div data-kept-sets>
        {rows.map(r => <Row key={`${r.d}|${r.exId}`} title={`${fmtDate(r.d)} · ${exerciseNameText(exOr(r.exId))}`} subtitle={setsText(r)} />)}
      </div>
      {linked && kept.length > 0 && <div style={{ marginTop: 8 }}><Button variant="tinted" icon="share" onClick={move} disabled={moving} data-move-sets>{t('Move their sets to their account')}</Button></div>}
    </Section>}
    <Section>
      <Row icon="pencil" title={t('Name')} value={p.name} onClick={() => ui().openSheet(c => <NameSheet kind={p.kind} person={p} close={c} />)} accessory="chevron" />
      <Row icon="trash" danger title={t('Remove')} onClick={() => { updateRoster(r => withoutPerson(r, p.id)); close() }} />
    </Section>
  </div>
}
const progressLine = (days, linked) => (linked ? t('Their shared workouts and the sets kept for them') : days ? t('From {0} sessions kept for them', days) : t('Nothing logged yet'))

/**
 * One member's progress (components/Progress.jsx), in a sheet: the sets kept for them on your
 * account (S.coachLog), and for a member linked to an account their shared workouts as well
 * (GET /api/trainer/member, in this sheet's memory only), each figure on what they share.
 */
function ProgressSheet({ person, linked }) {
  const S = useStore(s => s.S)
  const user = useStore(s => s.user)
  const [d, setD] = useState(null)
  const [loading, setLoading] = useState(!!linked)
  const pages = useRef(0)
  const busy = useRef(false)
  const unit = d?.unit || (linked?.unit === 'lb' ? 'lb' : S.unit === 'lb' ? 'lb' : 'kg')
  useEffect(() => {
    if (!linked) return undefined
    let live = true
    getMember(person.uid, null, 100).then(r => { if (live) { setD(r); setLoading(false); widen(wantRange.current, r) } }).catch(() => { if (live) setLoading(false) })
    return () => { live = false }
  }, [linked?.id])
  // Older workouts, a page of 100 at a time, while the range reaches past what is here (at most 5 pages).
  const wantRange = useRef('12w')
  const widen = (key, from = d) => {
    wantRange.current = key
    if (!from?.workouts?.next || busy.current || pages.current >= 5 || !reachesPast(from.workouts.list, key, todayISO())) return
    busy.current = true
    setLoading(true)
    pageUntil({ list: from.workouts.list, next: from.workouts.next, key, today: todayISO(), cap: 5 - pages.current,
      fetchPage: before => getMember(person.uid, before, 100).then(r => r.workouts || {}) })
      .then(r => { pages.current += r.pages; setD(x => ({ ...x, workouts: { list: r.list, next: r.next } })) })
      .catch(() => {}).finally(() => { busy.current = false; setLoading(false) })
  }
  const shared = new Set(d?.shared || [])
  const kept = useMemo(() => fromCoachLog(cleanCoachLog(S.coachLog)[person.id] || [], unit), [S.coachLog, person.id, unit])
  const theirs = useMemo(() => (shared.has('workouts') ? fromProjection(d.workouts?.list) : []), [d])
  const sessions = useMemo(() => mergeSessions(theirs, kept), [theirs, kept])
  // Their Strength checks: run with you (kept on your account) and any in what they share.
  const checks = useMemo(() => checksOf(shared.has('workouts') ? d?.workouts?.list : [], cleanCoachLog(S.coachLog)[person.id] || []), [d, S.coachLog, person.id])
  const planned = (shared.has('plans') && plannedDays(d.plans?.week)) || plannedDays(person.days)
  return <div data-progress-sheet={person.id}>
    <h3 style={{ marginBottom: 12 }}>{person.name}</h3>
    <Progress name={person.name} sessions={sessions} unit={unit} planned={planned}
      streak={d ? (shared.has('metrics') ? d.metrics?.streak ?? 0 : false) : undefined}
      bodyweight={shared.has('bodyweight') ? (d.bodyweight?.entries || []) : null}
      nameOf={id => exName(id, [...(d?.customEx || []), ...(S.customEx || [])])}
      onRange={linked ? widen : undefined} loading={loading} partial={!!d?.workouts?.next}
      coach={user?.name || ''} note={kept.length ? t('Sets lifted as a guest are kept on your account.') : ''}
      checks={checks} onStartCheck={trainerHere() ? () => goStrengthCheck({ id: person.id, name: person.name }) : null} />
  </div>
}
export const openProgress = (person, linked = null) => ui().openSheet(() => <ProgressSheet person={person} linked={linked} />)

export const openPerson = (id, vitruvian = false) => ui().openSheet(close => <PersonSheet id={id} close={close} vitruvian={vitruvian} />)

/** A weekday's routine for someone: their own routines first, then the rest; or a day off. */
function DayPickSheet({ person, day, close }) {
  const S = useStore(s => s.S)
  const all = useCatalogue(S.routines, { coach: true, people: [...new Set([...memberNames(S.coachPeople), ...(person.kind === 'member' ? [person.name] : [])])] })
  const set = id => { updateRoster(r => setDay(r, person.id, day, id)); close() }
  const theirs = routinesOf(S.routines, person.name).length
  return <div data-day-pick={day}>
    <h3 style={{ marginBottom: 4 }}>{person.name} · {t(DAYN[day])}</h3>
    {person.days[day] && <div style={{ margin: '6px 0 10px' }}><Button size="sm" variant="tinted" onClick={() => set(null)} data-day-off>{t('Day off')}</Button></div>}
    <RoutineFinder items={all} collections first={theirs ? [person.name] : []} barFrom={1} attr="day-routine" onOpen={it => set(it.id)} />
  </div>
}

const COACH_CSS = `
.cm-switch { margin: 0 0 12px; }
.cm-week { margin-top: 4px; }
.cm-day { padding: 6px 0; border-top: 1px solid var(--line, rgba(127,127,127,.2)); }
.cm-day:first-child { border-top: 0; }
.cm-day.past { opacity: .6; }
.cm-dname { font-size: 15px; font-weight: 700; color: var(--label-2); margin: 2px 0; }
.cm-day.today .cm-dname { color: var(--acc); }
.cm-row .tt { white-space: normal; overflow-wrap: anywhere; font-size: 17px; }
.cm-none { padding: 4px 0; }
.cm-top { display: flex; align-items: center; gap: 8px; margin: 0 0 14px; }
.cm-top .searchf { flex: 1; min-width: 0; }
.cm-top .iconbtn { flex: none; }
.cm-results { display: flex; flex-direction: column; gap: 14px; }
.cm-results .sec { margin: 0 4px 8px; }
.cm-pcard { background: var(--surface); border-radius: var(--r-card); overflow: hidden; }
.cm-pcard + .cm-pcard { margin-top: 8px; }
.cm-phead { display: flex; align-items: center; width: 100%; padding: 12px 14px; background: none; border: 0; color: inherit; font: inherit; text-align: start; cursor: pointer; }
.cm-phead:active { background: var(--press-fill); }
.cm-pname { flex: 1; min-width: 0; display: flex; flex-direction: column; }
.cm-pname .tt { font-size: 17px; font-weight: 600; overflow-wrap: anywhere; }
.cm-pname .ss { font-size: 13px; color: var(--label-2); }
.cm-phead .chev { color: var(--label-3); }
.cm-pbody { padding: 0 14px 12px; }
.cm-glance { display: flex; flex-wrap: wrap; align-items: center; gap: 8px 18px; padding: 10px 0 12px; border-top: var(--hair) solid var(--sep); }
.cm-g { display: flex; flex-direction: column; min-width: 0; }
.cm-gl { font-size: 12px; color: var(--label-2); }
.cm-gv { font-size: 15px; font-weight: 600; font-variant-numeric: tabular-nums; }
.cm-spark { width: 64px; height: 22px; margin-inline-start: auto; fill: none; stroke: var(--acc); stroke-width: 2; stroke-linejoin: round; stroke-linecap: round; }
.cm-prts { margin: 0 -14px; border-top: var(--hair) solid var(--sep); }
.cm-prts.list .cm-prt { display: flex; align-items: center; gap: 6px; padding: 6px 10px 6px 14px; min-height: 52px; border-radius: 0; background: none; }
.cm-prt + .cm-prt { border-top: var(--hair) solid var(--sep); }
.cm-prt-open { background: none; border: 0; color: inherit; font: inherit; text-align: start; padding: 8px 0; cursor: pointer; min-width: 0; }
.cm-prt-open .tt { font-size: 16px; overflow-wrap: anywhere; }
.cm-act { flex: none; display: grid; place-items: center; width: 36px; height: 36px; border-radius: 50%; border: 0; background: var(--surface-2); color: var(--label); cursor: pointer; font-size: 15px; }
.cm-act.go { background: var(--acc); color: var(--on-acc); }
.cm-act:active { transform: scale(var(--press-scale-sm, .96)); }
.cm-plinks { display: flex; flex-wrap: wrap; gap: 8px; justify-content: space-between; align-items: center; padding-top: 10px; }
.cm-plinks .btn { width: auto; }
.cm-nothing { display: flex; flex-direction: column; align-items: center; gap: 8px; padding: 36px 20px; color: var(--label-2); text-align: center; }
.cm-nothing .icn { font-size: 28px; color: var(--label-3); }
.cm-nothing p { margin: 0; max-width: 30ch; text-wrap: balance; }
.cm-av { flex: none; display: inline-grid; place-items: center; width: 34px; height: 34px; border-radius: 50%; margin-inline-end: 12px;
  font-size: 13px; font-weight: 650; color: var(--tint); background: color-mix(in srgb, var(--tint) 18%, transparent); }
.cm-sticky { position: sticky; top: -1px; z-index: 2; padding: 2px 0 8px; background: var(--bg-el, var(--bg)); }
.cm-suggest { display: flex; flex-direction: column; gap: 8px; align-items: flex-start; margin-top: 10px; }
`
