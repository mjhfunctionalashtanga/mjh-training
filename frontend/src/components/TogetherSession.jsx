// A together session on the trainer (docs/dev/partner-session.md): the studio and people at home in
// one live session. The hook keeps the channel and the result queue; the components draw the
// session panel in Group, the "Your turn" line on the lift view and the leaderboard.
//
// DISPLAY ONLY. Imports nothing from lib/vitruvian (gate.test.js) and is handed no machine: what the
// channel brings is drawn, never acted on. The trainer hands this hook what happened on its own
// machine (the live count, a finished set); nothing comes back the other way. "Your turn" is words,
// and Start stays the lifter's own tap on their own phone.
import { useEffect, useRef, useState } from 'react'
import { t } from '../lib/i18n.js'
import { Button, Section, Segmented } from './ui.jsx'
import QrCanvas from './QrCanvas.jsx'
import {
  togetherApi, createChannel, createResultQueue, createLiveSender, keyOfRef, personOf, yourTurn, displayName, isWaiting, fmtPct,
  whereRows, joinersOf, JOINED_KEY, QUEUE_KEY,
} from '../lib/together.ts'
import { createOffset, clockNow, stepEndsAt, fmtClock } from '../lib/together-clock.ts'
import { HeartShareToggle } from './TogetherHeart.jsx'

/**
 * The host's own "people at home may see this name" answers for ONE session: `{ sid, ok: { ref: true } }`,
 * kept on this device so a reload mid-class keeps them. A new session starts with none (a guest's
 * ref like `guest:1` is next week's different guest), and ending the session drops them.
 */
export const NAMES_KEY = 'mjh_together_names_v1'
const readNames = () => { try { const v = JSON.parse(localStorage.getItem(NAMES_KEY) || 'null'); return v && typeof v.sid === 'string' && v.ok && typeof v.ok === 'object' ? v : { sid: '', ok: {} } } catch { return { sid: '', ok: {} } } }
const writeNames = v => { try { if (v && Object.keys(v.ok).length) localStorage.setItem(NAMES_KEY, JSON.stringify(v)); else localStorage.removeItem(NAMES_KEY) } catch { /* this visit only */ } }

const readJoined = key => { try { const v = JSON.parse(localStorage.getItem(key) || 'null'); return v && typeof v.id === 'string' ? v : null } catch { return null } }
const writeJoined = (key, v) => { try { if (v) localStorage.setItem(key, JSON.stringify(v)); else localStorage.removeItem(key) } catch { /* this visit only */ } }
const cleanCode = c => String(c || '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 6)
const QUEUE_TICK_MS = 15000

/**
 * The session this device is in, if any: as the host (started here, or the host's other device) or
 * as someone at home (joined on #/together/<code> or with a code here). `api` is lib/api.js's.
 */
export function useTogether({ api, meId }) {
  const tg = useRef(null)
  if (!tg.current) tg.current = togetherApi(api)
  const storeKey = `${JOINED_KEY}:${meId}`
  const [joined, setJoined] = useState(() => readJoined(storeKey))
  const [snap, setSnap] = useState(null)
  const [ended, setEnded] = useState(false)
  const [problem, setProblem] = useState('')
  const [names, setNames] = useState(readNames)
  // Only this session's answers count.
  const okFor = sid => (names.sid && names.sid === sid ? names.ok : {})
  const snapRef = useRef(null)
  snapRef.current = snap
  const joinedRef = useRef(joined)
  joinedRef.current = joined
  const channel = useRef(null)
  const lastStudio = useRef('')
  const queue = useRef(null)
  // A studio person's key is looked up when the result goes (the snapshot may not be in yet, after
  // a reopen during an outage); not known yet: it waits like any other result that did not get there.
  const keyFor = q => (q.host ? (snapRef.current?.id === q.sid ? keyOfRef(snapRef.current, q.ref) : null) : null)
  if (!queue.current) queue.current = createResultQueue({
    storageKey: `${QUEUE_KEY}:${meId}`,
    send: q => {
      const key = q.key ?? keyFor(q)
      if (q.host && !key) return Promise.reject(Object.assign(new Error('not known yet'), { status: 0 }))
      return tg.current.result(q.sid, key, q.result)
    },
  })
  // The server's time on this device, from every answer (the shared clock counts with it).
  const offset = useRef(null)
  if (!offset.current) offset.current = createOffset()
  const sender = useRef(null)
  if (!sender.current) sender.current = createLiveSender(x => (x.sid ? tg.current.live(x.sid, x.key, x.live) : Promise.resolve()))

  const take = s => { if (s && typeof s.now === 'number') offset.current.sample(s.now); if (s && typeof s.rev === 'number' && (!snapRef.current || snapRef.current.id !== s.id || s.rev >= snapRef.current.rev)) setSnap(s) }

  useEffect(() => {
    if (!joined) { setSnap(null); return undefined }
    setEnded(false)
    const ch = createChannel({
      get: (since, wait) => tg.current.get(joined.id, since, wait),
      onSnap: take,
      onTime: n => offset.current.sample(n),
      onEnd: () => { setEnded(true); writeJoined(storeKey, null); queue.current.dropSession(joined.id); if (joined.role === 'host') { writeNames(null); setNames({ sid: '', ok: {} }) } setJoined(null) },
    })
    channel.current = ch
    void queue.current.flush()
    const iv = setInterval(() => { void queue.current.flush() }, QUEUE_TICK_MS)
    const back = () => { if (document.visibilityState === 'visible') ch.poke() }
    document.addEventListener('visibilitychange', back)
    return () => { ch.stop(); channel.current = null; clearInterval(iv); document.removeEventListener('visibilitychange', back) }
  }, [joined?.id])

  const enter = v => { writeJoined(storeKey, v); setJoined(v) }
  const words = e => {
    const c = e?.data?.code
    if (c === 'full') return t('This session is full.')
    // An older server still answers this to anyone but an admin or its old Vitruvian switch.
    if (c === 'not-allowed') return t('This server does not let you start a session yet. Ask the person who runs it.')
    if (c === 'no-session') return t('That code did not work. Check it, or ask for a new one.')
    return t('Could not reach the server. Try again in a moment.')
  }

  return {
    snap, ended, problem, joined: !!joined, meId,
    role: snap?.role ?? (joined ? joined.role : null),
    /** Start a session here, as the host. */
    async start() {
      setProblem('')
      try { const s = await tg.current.create(); enter({ id: s.id, role: 'host', owner: true, at: Date.now() }); setSnap(s) } catch (e) { setProblem(words(e)) }
    },
    /** What a code is (whose session), without joining. */
    async preview(code) {
      setProblem('')
      try { return await tg.current.join(cleanCode(code)) } catch (e) { setProblem(words(e)); return null }
    },
    /**
     * Asks to join (the host lets them in); the channel runs meanwhile and shows when they are in.
     * `where`: 'studio' (on the host's machine) or 'home' (their own), the joiner's own answer.
     */
    async join(code, where = 'home') {
      setProblem('')
      try {
        const r = await tg.current.join(cleanCode(code), true, where)
        enter({ id: r.id, role: r.self ? 'host' : 'remote', at: Date.now(), code: cleanCode(code), where: r.where || where })
        channel.current?.poke()
        return true
      } catch (e) { setProblem(words(e)); return false }
    },
    /** After "Not now": ask again with the same code. */
    async askAgain() {
      const j = joinedRef.current
      if (!j?.code) return false
      setProblem('')
      try { await tg.current.join(j.code, true, j.where === 'studio' ? 'studio' : 'home'); channel.current?.poke(); return true } catch (e) { setProblem(words(e)); return false }
    },
    /** When this device's part of the session began: a set's "best before" is from before it. */
    since: joined?.at ?? null,
    /** This is the phone that started the session (it runs the studio machine and the class). */
    isOwner: !!joined?.owner,
    /**
     * The host's phone that started it: the people let in to the studio, to offer as chips in the
     * setup (first name and unit). Never acted on by itself: picking and starting is the host's tap.
     */
    joiners: joined?.owner ? joinersOf(snap) : [],
    /** The server's time on this device (the clock's countdown). */
    offset: offset.current,
    /** The host: the shared clock. `start` takes the plan's steps; then pause, resume, skip, stop. */
    clock(action, extra = {}) {
      const s = snapRef.current
      if (s && s.role === 'host' && !s.ended) tg.current.clock(s.id, { action, ...extra }).then(take, () => {})
    },
    /** The host: "Let in" or "Not now" for someone waiting. */
    admit(wk, yes) {
      const s = snapRef.current
      if (s && s.role === 'host') tg.current.admit(s.id, wk, yes).then(take, () => {})
    },
    /** The host's own yes for showing a studio person's name to people at home (kept on this device). */
    nameOk: ref => okFor(snapRef.current?.id)[ref] === true,
    setNameOk(ref, on) {
      const sid = snapRef.current?.id
      if (!sid) return
      const ok = { ...okFor(sid) }
      if (on) ok[ref] = true; else delete ok[ref]
      const next = { sid, ok }
      writeNames(next)
      setNames(next)
    },
    namesKey: JSON.stringify(names),
    /** The host ends it; someone at home leaves it. Either way this device is out. */
    async leave() {
      const j = joined
      enter(null)
      setSnap(null)
      if (!j) return
      queue.current.dropSession(j.id)
      if (j.role === 'host') { writeNames(null); setNames({ sid: '', ok: {} }) }
      try { await (j.role === 'host' ? tg.current.end(j.id) : tg.current.leave(j.id)) } catch { /* it ends by itself within 3 h */ }
    },
    dismissEnded() { setEnded(false) },
    /** The host: the people at the studio machine (and the class on). Sent only when it changed. */
    publishStudio(studio, cls) {
      const s = snapRef.current
      // Only the phone that started it runs the studio machine; the host's other devices only show.
      if (!s || s.role !== 'host' || s.ended || !joinedRef.current?.owner) return
      const ok = okFor(s.id)
      const withNames = studio.map(p => (ok[p.ref] === true ? { ...p, nameOk: true } : p))
      const k = JSON.stringify([s.id, withNames, cls])
      if (k === lastStudio.current) return
      lastStudio.current = k
      tg.current.people(s.id, { studio: withNames, cls }).then(take, () => { lastStudio.current = '' })
    },
    /** The host: the turn follows the studio machine, unless someone at home has it. */
    followStudio(ref) {
      const s = snapRef.current
      if (!s || s.role !== 'host' || s.ended || !joinedRef.current?.owner) return
      const k = keyOfRef(s, ref)
      const holder = personOf(s, s.turn)
      if (k && k !== s.turn && (!holder || holder.where === 'studio')) tg.current.turn(s.id, { key: k }).then(take, () => {})
    },
    turn(body) {
      const s = snapRef.current
      if (s && s.role === 'host') tg.current.turn(s.id, body).then(take, () => {})
    },
    order(keys) {
      const s = snapRef.current
      if (s && s.role === 'host') tg.current.people(s.id, { order: keys }).then(take, () => {})
    },
    /** The live count of a set on this device's machine (`ref`: the lifter, for the host). */
    pushLive(ref, live) {
      const s = snapRef.current
      // Someone in the studio lifts on the host's machine: the host's phone posts for them, never theirs.
      if (!s || s.ended || isWaiting(s) || s.role === 'studio') return
      const key = s.role === 'host' ? keyOfRef(s, ref) : null
      if (s.role === 'host' && !key) return
      sender.current.push({ sid: s.id, key, live })
    },
    /** A finished set on this device's machine: queued, sent, sent again until the session has it. */
    addResult(ref, result) {
      const j = joinedRef.current
      if (!j || snapRef.current?.ended || isWaiting(snapRef.current) || snapRef.current?.role === 'studio' || j.where === 'studio') return
      const host = j.role === 'host'
      // Only the phone that started it files studio sets (the host's other devices run no machine).
      if (host && !j.owner) return
      void queue.current.add({ sid: j.id, ...(host ? { host: true, ref } : { key: null }), result })
    },
  }
}

/**
 * The two boards, side by side as tabs (owner, 2026-12-11: "both"): "Most work" (points, reps, load
 * moved, the best Echo peak, heart points) and "Most improved" (each person against their own best).
 */
export function TogetherBoard({ snap, fmtLoad, compact = false }) {
  const [tab, setTab] = useState('work')
  const rows = snap?.board || []
  if (!rows.length || isWaiting(snap)) return null
  const imp = snap.improved || []
  return <div className={'tg-board' + (compact ? ' compact' : '')} data-together-board={tab}>
    <div className="tg-tabs" data-board-tabs>
      <Segmented options={[{ value: 'work', label: t('Most work') }, { value: 'improved', label: t('Most improved') }]} value={tab} onChange={setTab} />
    </div>
    {tab === 'improved' ? <>
      <div className="tg-irow tg-bhead"><span>#</span><span>{t('Name')}</span><span>{t('vs your best')}</span><span>{t('Sets')}</span></div>
      {imp.map(r => <div key={r.key} className={'tg-irow' + (snap.you === r.key ? ' you' : '')} data-improved-key={r.key}>
        <span>{r.improvedPct === null ? '' : r.rank}</span>
        <span className="tg-bname">{displayName(r, t)}{r.where === 'remote' ? <span className="tg-home"> · {t('at home')}</span> : null}</span>
        <span className="tg-pts" data-pct>{fmtPct(r.improvedPct)}</span>
        <span>{r.sets || ''}</span>
      </div>)}
      <p className="sub tg-how">{t('Your best set this session against your own best before it (your first set, when there is none). 0 % is as good as your best.')}</p>
    </> : <>
    <div className="tg-brow tg-bhead">
      <span>#</span><span>{t('Name')}</span><span>{t('Points')}</span><span>{t('Reps')}</span><span>{t('Moved')}</span><span>{t('Echo peak')}</span><span>{t('Heart')}</span>
    </div>
    {rows.map(r => <div key={r.key} className={'tg-brow' + (snap.you === r.key ? ' you' : '')} data-board-key={r.key}>
      <span>{r.rank}</span>
      <span className="tg-bname">{displayName(r, t)}{r.where === 'remote' ? <span className="tg-home"> · {t('at home')}</span> : null}</span>
      <span className="tg-pts" data-points>{r.points}</span>
      <span>{r.reps}</span>
      <span>{r.movedKg ? fmtLoad(r.movedKg) : ''}</span>
      <span>{r.echoPeakKg ? fmtLoad(r.echoPeakKg) : ''}</span>
      <span>{r.heartPoints || ''}</span>
    </div>)}
    <p className="sub tg-how">{t('1 point a rep, 1 per 100 kg moved, 1 per 10 kg of an Echo peak, and each minute lifting scores its heart zone (1 to 5).')}</p>
    </>}
  </div>
}

/**
 * The clock's step changes (and only then): a re-render at each step's end, for what is drawn from
 * the step (the TV's words). The seconds tick only in TogetherClock, never here.
 */
export function useClockStep(snap, offset) {
  const [, setN] = useState(0)
  const clock = snap?.clock
  const serverNow = offset ? offset.now() : Date.now()
  const ends = clock ? stepEndsAt(clock, serverNow) : null
  useEffect(() => {
    if (ends === null) return undefined
    const h = setTimeout(() => setN(n => n + 1), Math.max(50, ends - serverNow + 50))
    return () => clearTimeout(h)
  }, [ends, clock])
  return serverNow
}

/**
 * The shared clock on a phone: the step's time big, its station and the next, the round; who's
 * where; and for the host, Start / Pause / Resume / Skip / Stop (inline: nothing covers STOP).
 * `plan()`: the host's class circuit as steps (null: no class to run a clock for). Counts by itself
 * once a second from the last clock it had, so a dropped connection keeps counting.
 */
export function TogetherClock({ tg, plan = null, compact = false }) {
  const s = tg.snap
  const [, tick] = useState(0)
  const clock = s?.clock
  useEffect(() => {
    if (!clock) return undefined
    const iv = setInterval(() => tick(n => n + 1), 1000)
    return () => clearInterval(iv)
  }, [clock])
  if (!s || s.ended || isWaiting(s)) return null
  const host = s.role === 'host'
  const n = clockNow(clock, tg.offset.now())
  const where = compact ? [] : whereRows(s, t)
  if (!n && !host) return where.length ? <div className="tg-clock" data-together-where><WhoWhere rows={where} /></div> : null
  const steps = !n && host && plan ? plan() : null // { segs, part, parts }
  return <div className={'tg-clock' + (compact ? ' compact' : '')} data-together-clock={n ? (n.done ? 'done' : n.paused ? 'paused' : n.step.k) : 'off'}>
    {n && (n.done
      ? <div className="tg-clock-line">{t('Circuit done')}</div>
      : <>
        <div className="tg-clock-big" data-clock-time>{n.leftMs !== null ? fmtClock(n.leftMs) : fmtClock(n.intoMs)}</div>
        <div className="tg-clock-line" data-clock-line>{n.step.name}{n.paused ? ` · ${t('Paused')}` : ''}</div>
        {n.step.next && <div className="sub" data-clock-next>{t('next: {0}', n.step.next)}</div>}
      </>)}
    {host && <div className="vt-row" data-clock-controls>
      {!n && <Button size="small" variant="primary" disabled={!steps?.segs?.length} onClick={() => tg.clock('start', steps)} data-clock-start>{t('Start the clock')}</Button>}
      {n && !n.done && (n.paused
        ? <Button size="small" variant="primary" onClick={() => tg.clock('resume')} data-clock-resume>{t('Resume')}</Button>
        : <Button size="small" onClick={() => tg.clock('pause')} data-clock-pause>{t('Pause')}</Button>)}
      {n && !n.done && <Button size="small" onClick={() => tg.clock('skip')} data-clock-skip>{t('Skip')}</Button>}
      {n && <Button size="small" onClick={() => tg.clock('stop')} data-clock-stop>{t('Stop the clock')}</Button>}
    </div>}
    {!n && host && !steps?.segs?.length && <p className="sub">{t('Pick a class in Group to run its clock for everyone.')}</p>}
    {where.length > 0 && <WhoWhere rows={where} />}
  </div>
}

function WhoWhere({ rows }) {
  return <ul className="tg-where" data-who-where>
    {rows.map((r, i) => <li key={i}><span className="tg-where-name">{r.name}</span><span className="sub">{r.at}</span></li>)}
  </ul>
}

/**
 * The host, on the lift view: who asks to join, with "Let in" and "Not now". Inline, never a sheet:
 * it can come mid-set, and nothing covers STOP.
 */
export function TogetherWaiting({ tg }) {
  const s = tg.snap
  if (!s || s.role !== 'host' || s.ended || !s.waiting?.length) return null
  return <div className="tg-wait" role="status" data-together-waiting>
    {s.waiting.map(w => <div key={w.wk} className="tg-wait-row" data-waiting-wk={w.wk}>
      <span className="tg-wait-name" data-waiting-where={w.where === 'studio' ? 'studio' : 'home'}>{w.where === 'studio' ? t('{0} wants to join in the studio', w.name) : t('{0} wants to join from home', w.name)}</span>
      <Button size="small" variant="primary" onClick={() => tg.admit(w.wk, true)} data-together-admit={w.wk}>{t('Let in')}</Button>
      <Button size="small" onClick={() => tg.admit(w.wk, false)} data-together-decline={w.wk}>{t('Not now')}</Button>
    </div>)}
  </div>
}

/**
 * The line over the lift view: "Your turn" (someone at home, their turn: they press Start
 * themselves), or whose turn it is. Inline, never a sheet: nothing covers STOP.
 */
export function TogetherTurn({ snap }) {
  if (!snap || snap.ended || isWaiting(snap)) return null
  if (yourTurn(snap)) return <div className="tg-turn mine" role="status" data-your-turn>
    <div className="tg-turn-big">{t('Your turn')}</div>
    <div className="sub">{t('Press Start when you are ready.')}</div>
  </div>
  const who = personOf(snap, snap.turn)
  if (!who) return null
  return <div className="tg-turn" data-turn={who.key}>{who.where === 'remote' ? t('{0}’s turn, at home', displayName(who, t)) : t('{0}’s turn', displayName(who, t))}</div>
}

/**
 * "I'm here in the studio" or "I'm at home": the joiner's own answer, asked before they join (owner,
 * 2026-12-11: one code for both). `value` null: nothing picked yet.
 */
export function WhereChoice({ value, onChange }) {
  return <div className="tg-where-pick" role="radiogroup" aria-label={t('Where are you?')} data-join-where={value || ''}>
    <p className="sub">{t('Where are you?')}</p>
    <div className="vt-row">
      {[['studio', t('I’m here in the studio')], ['home', t('I’m at home')]].map(([v, label]) => <button key={v} type="button" role="radio" aria-checked={value === v}
        className={'vt-chip' + (value === v ? ' on' : '')} onClick={() => onChange(v)} data-join-where-pick={v}>{label}</button>)}
    </div>
  </div>
}

/** What joining means, for where they are. */
export function joinConsent(where, hostName) {
  return where === 'studio'
    ? t('Your sets on {0}’s screen will be saved to your history until this session ends.', hostName)
    : t('Your first name, your set stats, your live count and your heart rate show to everyone in {0}’s session until it ends. Your own phone runs your own machine.', hostName)
}

/** In Group: start a session, join one with a code, or the session you are in. */
/** `waiting`: show who asks to join here too (off where the lift view already shows it). */
/**
 * `account`: false with no server account (an unpaired phone): "Needs an account" instead. Anyone
 * signed in may start a session (owner, 2026-12-12; api/together.js mayHost).
 */
export function TogetherPanel({ tg, waiting = true, plan = null, clock = true, account = true, codeShown = true, startShown = true }) {
  const [code, setCode] = useState('')
  const [peek, setPeek] = useState(null)
  const [where, setWhere] = useState(null)
  const s = tg.snap
  // A live session lives on a server (owner, 2026-12-12): with no account (an unpaired phone) it
  // says so; people on this phone still train together without it.
  if (!account && !tg.joined && !tg.ended) return <Section title={t('Live session')}>
    <div className="vt-pad" data-together-needs-account>
      <p><b>{t('Needs an account')}</b></p>
      <p className="sub">{t('A live session runs on a server. Connect the app to one in Settings to start or join one. People on this phone can train together without it.')}</p>
    </div>
  </Section>
  if (tg.ended) return <Section title={t('Live session')}>
    <div className="vt-pad" data-together-ended>
      <p>{t('The session has ended.')}</p>
      <Button size="small" onClick={tg.dismissEnded}>{t('OK')}</Button>
    </div>
  </Section>
  // One button, one code (owner, 2026-12-11): people here in the studio and people at home join with it.
  if (!tg.joined) return <Section title={t('Live session')} footer={t('Anyone signed in joins with the code: here in the studio on your machine, or at home on their own. You let each one in.')}>
    <div className="vt-pad" data-together-setup>
      {/* While setting up, the trainer's join card has the one start button (components/JoinQrCard.jsx). */}
      {startShown && <div className="vt-row">
        <Button size="small" variant="primary" onClick={() => tg.start()} data-together-start-session>{t('Start a session')}</Button>
      </div>}
      <div className="vt-row">
        <input className="tg-code-in" value={code} onChange={e => { setCode(e.target.value); setPeek(null) }} placeholder={t('Code')} aria-label={t('Code')}
          autoCapitalize="characters" autoComplete="off" maxLength={8} data-together-code />
        {!peek && <Button size="small" onClick={async () => setPeek(await tg.preview(code))} disabled={cleanCode(code).length !== 6} data-together-check>{t('Join with code')}</Button>}
      </div>
      {peek && !peek.self && <div data-together-consent>
        <WhereChoice value={where} onChange={setWhere} />
        {where && <p data-consent-where={where}>{joinConsent(where, peek.host)}</p>}
        <Button size="small" variant="primary" onClick={() => tg.join(code, where)} disabled={!where} data-together-join>{t('Join')}</Button>
      </div>}
      {peek && peek.self && <div data-together-consent>
        <p>{t('This is your own session. Open it here too?')}</p>
        <Button size="small" variant="primary" onClick={() => tg.join(code)} data-together-join>{t('Open')}</Button>
      </div>}
      {tg.problem && <p className="vt-problem" role="status" data-together-problem>{tg.problem}</p>}
    </div>
  </Section>
  if (!s) return <Section title={t('Live session')}><div className="vt-pad"><p className="sub">{t('Loading…')}</p></div></Section>
  if (s.role === 'studio') return <Section title={t('Live session')}>
    <div className="vt-pad" data-together-session="studio">
      <p style={{ fontSize: 20 }}>{t('You are in. Train on {0}’s screen; your sets land in your history.', s.host)}</p>
      <HeartShareToggle meId={tg.meId} />
      <TogetherTurn snap={s} />
      <div className="vt-row">
        <Button size="small" onClick={() => tg.leave()} data-together-leave>{t('Leave')}</Button>
      </div>
    </div>
  </Section>
  if (s.role === 'waiting') return <Section title={t('Live session')}>
    <div className="vt-pad" data-together-session="waiting">
      <p style={{ fontSize: 20 }}>{t('Waiting for {0} to let you in.', s.host)}</p>
      <Button size="small" onClick={() => tg.leave()} data-together-leave>{t('Cancel')}</Button>
    </div>
  </Section>
  if (s.role === 'declined') return <Section title={t('Live session')}>
    <div className="vt-pad" data-together-session="declined">
      <p style={{ fontSize: 20 }}>{t('{0} said not now.', s.host)}</p>
      <div className="vt-row">
        <Button size="small" variant="primary" onClick={() => tg.askAgain()} data-together-ask-again>{t('Ask again')}</Button>
        <Button size="small" onClick={() => tg.leave()} data-together-leave>{t('OK')}</Button>
      </div>
      {tg.problem && <p className="vt-problem" role="status" data-together-problem>{tg.problem}</p>}
    </div>
  </Section>
  const host = s.role === 'host'
  const studio = host ? s.people.filter(p => p.where === 'studio' && !p.gone && p.ref) : []
  const order = s.order.map(k => personOf(s, k)).filter(Boolean)
  const move = i => { const keys = s.order.slice(); [keys[i - 1], keys[i]] = [keys[i], keys[i - 1]]; tg.order(keys) }
  return <Section title={t('Live session')}>
    <div className="vt-pad" data-together-session={s.role}>
      {/* While setting up, the trainer's join card shows the code big (components/JoinQrCard.jsx). */}
      {host && s.code && codeShown && <div className="vt-partner" data-together-code={s.code}>
        {s.url && <QrCanvas value={s.url} size={140} />}
        <div>
          <div className="vt-code">{s.code}</div>
          <p className="sub">{t('People scan this or type the code, signed in on their own phone.')}</p>
        </div>
      </div>}
      {!host && <p>{t('In {0}’s session.', s.host)}</p>}
      {waiting && <TogetherWaiting tg={tg} />}
      <TogetherTurn snap={s} />
      {clock && <TogetherClock tg={tg} plan={plan} />}
      {order.length > 0 && <ol className="tg-order" data-together-order>
        {order.map((p, i) => <li key={p.key} className={s.turn === p.key ? 'on' : ''} data-order-key={p.key}>
          <span>{displayName(p, t)}{p.where === 'remote' ? ` · ${t('at home')}` : ''}</span>
          {host && i > 0 && <Button size="small" icon="chevronUp" aria-label={t('Move up')} onClick={() => move(i)} data-order-up={p.key} />}
        </li>)}
      </ol>}
      {host && studio.length > 0 && <div className="tg-names" data-together-names>
        <p className="sub">{t('People at home see a studio first name only when that person agreed, in their own settings or by you here. Otherwise: Studio lifter and a number.')}</p>
        {studio.map(p => {
          const mine = tg.nameOk(p.ref)
          const theirs = p.nameShown && !mine
          return <div key={p.key} className="tg-name-row" data-name-row={p.ref}>
            <span>{p.name}</span>
            <span className="sub" data-name-shown={p.nameShown ? '1' : '0'}>{p.nameShown ? t('Name shown at home') : t('Studio lifter {0} at home', p.num || '')}</span>
            {!theirs && <Button size="small" onClick={() => tg.setNameOk(p.ref, !mine)} data-name-toggle={p.ref}>{mine ? t('Hide name') : t('They agreed')}</Button>}
          </div>
        })}
      </div>}
      <div className="vt-row">
        {host && <Button size="small" onClick={() => tg.turn({ next: true })} data-together-next>{t('Next turn')}</Button>}
        <Button size="small" onClick={() => tg.leave()} data-together-leave>{host ? t('End session') : t('Leave')}</Button>
      </div>
    </div>
  </Section>
}

export const TOGETHER_SESSION_CSS = `
.tg-turn { font-size: 22px; font-weight: 700; margin: 6px 0 10px; }
.tg-turn.mine { background: var(--acc); color: #fff; border-radius: 16px; padding: 12px 16px; }
.tg-turn-big { font-size: 32px; font-weight: 800; }
.tg-turn.mine .sub { color: #fff; opacity: .9; }
.tg-code-in { font-size: 22px; letter-spacing: .12em; text-transform: uppercase; width: 9em; padding: 8px 10px; border-radius: 10px; border: 1px solid var(--line, rgba(127,127,127,.4)); background: none; color: inherit; }
.tg-order { margin: 8px 0; padding-left: 22px; }
.tg-order li { display: flex; align-items: center; gap: 8px; min-height: 40px; font-size: 18px; }
.tg-order li.on { color: var(--acc); font-weight: 800; }
.tg-board { border-radius: 16px; padding: 10px 12px; margin: 8px 0 14px; background: var(--card, rgba(127,127,127,.08)); }
.tg-brow { display: grid; grid-template-columns: 2em 1.6fr .8fr .7fr 1fr 1fr .7fr; gap: 6px; align-items: center; padding: 6px 0; font-size: 17px; font-variant-numeric: tabular-nums; }
.tg-board.compact .tg-brow { font-size: 15px; }
.tg-bhead { font-size: 13px; opacity: .7; font-weight: 600; }
.tg-brow.you { color: var(--acc); font-weight: 800; }
.tg-bname { font-weight: 700; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.tg-home { font-weight: 400; opacity: .7; }
.tg-pts { font-weight: 800; }
.tg-how { margin-top: 6px; }
.tg-tabs { margin-bottom: 6px; }
.tg-irow { display: grid; grid-template-columns: 2em 2fr 1fr .7fr; gap: 6px; align-items: center; padding: 6px 0; font-size: 17px; font-variant-numeric: tabular-nums; }
.tg-board.compact .tg-irow { font-size: 15px; }
.tg-irow.you { color: var(--acc); font-weight: 800; }
.tg-wait { border-radius: 16px; padding: 10px 12px; margin: 6px 0 10px; background: var(--card, rgba(127,127,127,.12)); }
.tg-wait-row { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; min-height: 44px; }
.tg-wait-name { flex: 1 1 12em; font-size: 18px; font-weight: 700; }
.tg-names { margin: 8px 0; }
.tg-clock { border-radius: 16px; padding: 10px 14px; margin: 6px 0 10px; background: var(--card, rgba(127,127,127,.08)); }
.tg-clock-big { font-size: 48px; font-weight: 800; font-variant-numeric: tabular-nums; line-height: 1.05; }
.tg-clock.compact .tg-clock-big { font-size: 34px; }
.tg-clock[data-together-clock="rest"] .tg-clock-big, .tg-clock[data-together-clock="prep"] .tg-clock-big { color: var(--orange, #ff9f0a); }
.tg-clock-line { font-size: 18px; font-weight: 700; }
.tg-where { list-style: none; margin: 8px 0 0; padding: 0; }
.tg-where li { display: flex; gap: 10px; align-items: baseline; min-height: 28px; }
.tg-where-name { font-weight: 700; min-width: 7em; }
.tg-name-row { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; min-height: 40px; }
.tg-name-row > span:first-child { font-weight: 700; min-width: 6em; }
.tg-where-pick { margin: 6px 0; }
`
