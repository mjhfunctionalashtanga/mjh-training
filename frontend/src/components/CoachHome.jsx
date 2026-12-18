// Coach mode and Training mode (MJH Training fork, owner 2026-12-17). At a client's private session
// the coach could not find the client's sessions among some 250 routines. So the app has two modes,
// one tap apart at the top of Home, the last one kept on the device:
//
//   Coach mode (an admin or a trainer only): "This week", each day with the members training and
//   their session ("Thu · Sam · Glutes A (Studio)"); then only "Your session today" and "Classes
//   today"; then Members (each with their weekly days) and Find a routine. A tap on a session opens
//   its preview, and from there Start, Start on the Vitruvian, or Train together with them picked.
//   Training mode: Home as it was, your own plan, and Find a routine over your own routines.
//
// The roster is the coach's own (S.coachPeople, lib/coach-roster.js): it works for a client with no
// account, whose routines live on the coach's account as "Sam · …". A member connected to the
// coach can also get the week in their own app (POST /api/trainer/assign with the weekday), on a tap.
import { useEffect, useMemo, useState } from 'react'
import { useStore } from '../store/useStore.js'
import { useUI } from '../store/useUI.js'
import { t } from '../lib/i18n.js'
import { todayISO, weekStartOf, DAYN, DAYS, fmtDate, exerciseNameText } from '../lib/format.js'
import { effectiveRoutines } from '../lib/history.js'
import { nav } from '../lib/nav.js'
import {
  cleanRoster, newPerson, withPerson, withoutPerson, setDay, suggestedPeople, routinesOf, shortTitle, weekRows, weekStartIso,
  entriesOn, PLACES, memberNames,
} from '../lib/coach-roster.js'
import { recentRows, setsText, movePlan, withoutSets, cleanCoachLog } from '../lib/coach-log.js'
import { exOr } from '../lib/exercises.js'
import { ownOnly } from '../lib/routine-finder.js'
import { isMachineSlot } from '../lib/routine-tags.js'
import { handToTrainer } from '../lib/trainer-handoff.js'
import { assignRoutine, getMembers, trainerRoles, logWorkoutFor } from '../lib/trainer-api.js'
import { startOrPreview } from './StartSheets.jsx'
import { Button, Row, Section, Segmented, TextField } from './ui.jsx'
import { RoutineFinder, useCatalogue, WHERE_LABEL } from './RoutineFinder.jsx'
import { previewRoutine, RoutinePreview } from './RoutinePreview.jsx'
import CardHead from './CardHead.jsx'
import { useAppMode } from './app-mode.js'
import Icon from './Icon.jsx'
import { openCoachSettings } from './CoachSettings.jsx'

const ui = () => useUI.getState()
const DAY_SHORT = DAYS

export { useAppMode }

/** The switch at the top of Home: only for an account that coaches. */
export function ModeSwitch({ mode, onChange }) {
  return <div className="cm-switch" data-mode-switch={mode}>
    <Segmented options={[{ value: 'coach', label: t('Coach mode') }, { value: 'training', label: t('Training mode') }]} value={mode} onChange={onChange} />
  </div>
}

/** The routine's buttons: Start (a workout in the app), on the Vitruvian, or together with `person`. */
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
  return () => [
    { label: t('Start workout'), icon: 'play', attr: 'preview-start', onClick: () => leaveTo(() => startOrPreview(starts, { preview: false })) },
    ...(vitruvian ? [{ label: t('Start on the Vitruvian'), icon: 'dumbbell', attr: 'preview-vitruvian', onClick: () => leaveTo(() => { handToTrainer({ routineId: rt.id }); nav('/vitruvian') }) }] : []),
    ...(vitruvian && person ? [{ label: t('Train together with {0}', person.name), icon: 'personCircle', attr: 'preview-together',
      onClick: () => leaveTo(() => { handToTrainer({ routineId: rt.id, person: { name: person.name, uid: person.uid }, withMe: true }); nav('/vitruvian') }) }] : []),
  ]
}
export const openPreview = (rt, opts = {}) => previewRoutine(rt, actionsFor(rt, opts))

/**
 * A planned session's preview (Home's today row, both modes): each of its routines in turn, then
 * Start for all of them. One routine with machine settings also gets Start on the Vitruvian.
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
  const roster = useMemo(() => cleanRoster(S.coachPeople), [S.coachPeople])
  const today = todayISO()
  const rows = weekRows(roster, S.routines, weekStartIso(today, weekStartOf(S)))
  const todayDay = new Date(today + 'T12:00:00').getDay()
  const mine = (() => { try { return effectiveRoutines(S, today) } catch { return [] } })()
  const classes = entriesOn(roster, S.routines, todayDay, 'class')
  const members = roster.filter(p => p.kind === 'member')
  const suggested = members.length ? [] : suggestedPeople(S.routines, roster, { ownName: user?.name || '' })
  const anyone = rows.some(r => r.entries.length)
  const settings = () => openCoachSettings({ onMembers: () => openMembers(vitruvian) })
  return <div data-coach-home>
    <style>{COACH_CSS}</style>
    {/* Coach settings (components/CoachSettings.jsx): add a client, Members, the trainer dashboard, coaching defaults. */}
    <div className="cm-bar">
      <button type="button" className="iconbtn" onClick={settings} aria-label={t('Coach settings')} data-coach-settings><Icon name="gear" /></button>
    </div>
    <div className="card" data-week-strip>
      <CardHead icon="calendar" tint="var(--acc)" title={t('This week')} />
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

    <Section>
      <Row icon="person" title={t('Members')} subtitle={members.length ? String(members.length) : undefined} accessory="chevron" onClick={() => openMembers(vitruvian)} />
      <Row icon="magnifier" title={t('Find a routine')} accessory="chevron" onClick={() => openBrowse('coach', vitruvian)} />
      <Row icon="gear" title={t('Coach settings')} accessory="chevron" onClick={settings} />
    </Section>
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
  const list = kind => roster.filter(p => p.kind === kind).map(p => <Row key={p.id} icon={kind === 'class' ? 'personCircle' : 'person'} title={p.name}
    subtitle={daysOf(p) || t('No days yet')} accessory="chevron" onClick={() => openPerson(p.id, vitruvian)} />)
  return <div data-members-sheet>
    <h3 style={{ marginBottom: 10 }}>{t('Members')}</h3>
    {suggested.length > 0 && <SuggestBox names={suggested.map(s => s.name)} />}
    <Section title={t('Members')}>{list('member')}<Row icon="plus" title={t('Add a member')} onClick={() => add('member')} /></Section>
    <Section title={t('Classes')}>{list('class')}<Row icon="plus" title={t('Add a class')} onClick={() => add('class')} /></Section>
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
  const dayIds = new Set(Object.values(p.days).map(String))
  const theirs = (p.kind === 'member' ? routinesOf(S.routines, p.name) : [])
    .concat((S.routines || []).filter(r => r && dayIds.has(String(r.id))))
    .filter((r, i, a) => a.findIndex(x => x.id === r.id) === i)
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
    <Section title={t('Where')}>
      {/* Chips that wrap, never a segmented control: long words in some languages got squeezed. */}
      <div className="chips fit" style={{ padding: '4px 0' }}>
        {[{ value: '', label: t('As named') }, ...PLACES.map(v => ({ value: v, label: WHERE_LABEL[v]() }))].map(o => <button key={o.value || 'named'} type="button"
          className={'chip nocap' + ((p.place || '') === o.value ? ' on' : '')} aria-pressed={(p.place || '') === o.value} data-place={o.value || 'named'}
          onClick={() => updateRoster(r => withPerson(r, { ...p, place: o.value || null }))}>{o.label}</button>)}
      </div>
    </Section>
    {/* Their routines (owner 2026-12-18): each opens its preview with Start, and Train together with them. */}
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
.cm-bar { display: flex; justify-content: flex-end; margin: -4px 0 6px; }
.cm-week { margin-top: 4px; }
.cm-day { padding: 6px 0; border-top: 1px solid var(--line, rgba(127,127,127,.2)); }
.cm-day:first-child { border-top: 0; }
.cm-day.past { opacity: .6; }
.cm-dname { font-size: 15px; font-weight: 700; color: var(--label-2); margin: 2px 0; }
.cm-day.today .cm-dname { color: var(--acc); }
.cm-row .tt { white-space: normal; overflow-wrap: anywhere; font-size: 17px; }
.cm-none { padding: 4px 0; }
.cm-suggest { display: flex; flex-direction: column; gap: 8px; align-items: flex-start; margin-top: 10px; }
`
