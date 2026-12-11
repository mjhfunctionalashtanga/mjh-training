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
import { Button, Section } from './ui.jsx'
import QrCanvas from './QrCanvas.jsx'
import {
  togetherApi, createChannel, createResultQueue, createLiveSender, keyOfRef, personOf, yourTurn,
  JOINED_KEY, QUEUE_KEY,
} from '../lib/together.ts'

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
  const sender = useRef(null)
  if (!sender.current) sender.current = createLiveSender(x => (x.sid ? tg.current.live(x.sid, x.key, x.live) : Promise.resolve()))

  const take = s => { if (s && typeof s.rev === 'number' && (!snapRef.current || snapRef.current.id !== s.id || s.rev >= snapRef.current.rev)) setSnap(s) }

  useEffect(() => {
    if (!joined) { setSnap(null); return undefined }
    setEnded(false)
    const ch = createChannel({
      get: (since, wait) => tg.current.get(joined.id, since, wait),
      onSnap: take,
      onEnd: () => { setEnded(true); writeJoined(storeKey, null); queue.current.dropSession(joined.id); setJoined(null) },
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
    if (c === 'not-allowed') return t('Only someone who may use the Vitruvian starts a session.')
    if (c === 'no-session') return t('That code did not work. Check it, or ask for a new one.')
    return t('Could not reach the server. Try again in a moment.')
  }

  return {
    snap, ended, problem, joined: !!joined,
    role: snap?.role ?? (joined ? joined.role : null),
    /** Start a session here, as the host. */
    async start() {
      setProblem('')
      try { const s = await tg.current.create(); enter({ id: s.id, role: 'host', owner: true }); setSnap(s) } catch (e) { setProblem(words(e)) }
    },
    /** What a code is (whose session), without joining. */
    async preview(code) {
      setProblem('')
      try { return await tg.current.join(cleanCode(code)) } catch (e) { setProblem(words(e)); return null }
    },
    async join(code) {
      setProblem('')
      try {
        const r = await tg.current.join(cleanCode(code), true)
        enter({ id: r.id, role: r.self ? 'host' : 'remote' })
        return true
      } catch (e) { setProblem(words(e)); return false }
    },
    /** The host ends it; someone at home leaves it. Either way this device is out. */
    async leave() {
      const j = joined
      enter(null)
      setSnap(null)
      if (!j) return
      queue.current.dropSession(j.id)
      try { await (j.role === 'host' ? tg.current.end(j.id) : tg.current.leave(j.id)) } catch { /* it ends by itself within 3 h */ }
    },
    dismissEnded() { setEnded(false) },
    /** The host: the people at the studio machine (and the class on). Sent only when it changed. */
    publishStudio(studio, cls) {
      const s = snapRef.current
      // Only the phone that started it runs the studio machine; the host's other devices only show.
      if (!s || s.role !== 'host' || s.ended || !joinedRef.current?.owner) return
      const k = JSON.stringify([s.id, studio, cls])
      if (k === lastStudio.current) return
      lastStudio.current = k
      tg.current.people(s.id, { studio, cls }).then(take, () => { lastStudio.current = '' })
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
      if (!s || s.ended) return
      const key = s.role === 'host' ? keyOfRef(s, ref) : null
      if (s.role === 'host' && !key) return
      sender.current.push({ sid: s.id, key, live })
    },
    /** A finished set on this device's machine: queued, sent, sent again until the session has it. */
    addResult(ref, result) {
      const j = joinedRef.current
      if (!j || snapRef.current?.ended) return
      const host = j.role === 'host'
      // Only the phone that started it files studio sets (the host's other devices run no machine).
      if (host && !j.owner) return
      void queue.current.add({ sid: j.id, ...(host ? { host: true, ref } : { key: null }), result })
    },
  }
}

/** The leaderboard: points, reps, load moved, the best Echo peak, heart points. */
export function TogetherBoard({ snap, fmtLoad, compact = false }) {
  const rows = snap?.board || []
  if (!rows.length) return null
  return <div className={'tg-board' + (compact ? ' compact' : '')} data-together-board>
    <div className="tg-brow tg-bhead">
      <span>#</span><span>{t('Name')}</span><span>{t('Points')}</span><span>{t('Reps')}</span><span>{t('Moved')}</span><span>{t('Echo peak')}</span><span>{t('Heart')}</span>
    </div>
    {rows.map(r => <div key={r.key} className={'tg-brow' + (snap.you === r.key ? ' you' : '')} data-board-key={r.key}>
      <span>{r.rank}</span>
      <span className="tg-bname">{r.name}{r.where === 'remote' ? <span className="tg-home"> · {t('at home')}</span> : null}</span>
      <span className="tg-pts" data-points>{r.points}</span>
      <span>{r.reps}</span>
      <span>{r.movedKg ? fmtLoad(r.movedKg) : ''}</span>
      <span>{r.echoPeakKg ? fmtLoad(r.echoPeakKg) : ''}</span>
      <span>{r.heartPoints || ''}</span>
    </div>)}
    <p className="sub tg-how">{t('1 point a rep, 1 per 100 kg moved, 1 per 10 kg of an Echo peak, and each minute lifting scores its heart zone (1 to 5).')}</p>
  </div>
}

/**
 * The line over the lift view: "Your turn" (someone at home, their turn: they press Start
 * themselves), or whose turn it is. Inline, never a sheet: nothing covers STOP.
 */
export function TogetherTurn({ snap }) {
  if (!snap || snap.ended) return null
  if (yourTurn(snap)) return <div className="tg-turn mine" role="status" data-your-turn>
    <div className="tg-turn-big">{t('Your turn')}</div>
    <div className="sub">{t('Press Start when you are ready.')}</div>
  </div>
  const who = personOf(snap, snap.turn)
  if (!who) return null
  return <div className="tg-turn" data-turn={who.key}>{who.where === 'remote' ? t('{0}’s turn, at home', who.name) : t('{0}’s turn', who.name)}</div>
}

/** In Group: start a session, join one with a code, or the session you are in. */
export function TogetherPanel({ tg }) {
  const [code, setCode] = useState('')
  const [peek, setPeek] = useState(null)
  const s = tg.snap
  if (tg.ended) return <Section title={t('Live session')}>
    <div className="vt-pad" data-together-ended>
      <p>{t('The session has ended.')}</p>
      <Button size="small" onClick={tg.dismissEnded}>{t('OK')}</Button>
    </div>
  </Section>
  if (!tg.joined) return <Section title={t('Live session')} footer={t('People at home with their own Vitruvian join with the code. Each phone runs its own machine; the session only shows turns, counts and the leaderboard.')}>
    <div className="vt-pad" data-together-setup>
      <div className="vt-row">
        <Button size="small" variant="primary" onClick={() => tg.start()} data-together-start-session>{t('Start a session')}</Button>
      </div>
      <div className="vt-row">
        <input className="tg-code-in" value={code} onChange={e => { setCode(e.target.value); setPeek(null) }} placeholder={t('Code')} aria-label={t('Code')}
          autoCapitalize="characters" autoComplete="off" maxLength={8} data-together-code />
        {!peek && <Button size="small" onClick={async () => setPeek(await tg.preview(code))} disabled={cleanCode(code).length !== 6} data-together-check>{t('Join with code')}</Button>}
      </div>
      {peek && !peek.self && <div data-together-consent>
        <p>{t('Your first name, your sets and your live count show to everyone in {0}’s session until it ends. Your own phone runs your own machine.', peek.host)}</p>
        <Button size="small" variant="primary" onClick={() => tg.join(code)} data-together-join>{t('Join')}</Button>
      </div>}
      {peek && peek.self && <div data-together-consent>
        <p>{t('This is your own session. Open it here too?')}</p>
        <Button size="small" variant="primary" onClick={() => tg.join(code)} data-together-join>{t('Open')}</Button>
      </div>}
      {tg.problem && <p className="vt-problem" role="status" data-together-problem>{tg.problem}</p>}
    </div>
  </Section>
  if (!s) return <Section title={t('Live session')}><div className="vt-pad"><p className="sub">{t('Loading…')}</p></div></Section>
  const host = s.role === 'host'
  const order = s.order.map(k => personOf(s, k)).filter(Boolean)
  const move = i => { const keys = s.order.slice(); [keys[i - 1], keys[i]] = [keys[i], keys[i - 1]]; tg.order(keys) }
  return <Section title={t('Live session')}>
    <div className="vt-pad" data-together-session={s.role}>
      {host && s.code && <div className="vt-partner" data-together-code={s.code}>
        {s.url && <QrCanvas value={s.url} size={140} />}
        <div>
          <div className="vt-code">{s.code}</div>
          <p className="sub">{t('People at home scan this or type the code, signed in on their own phone.')}</p>
        </div>
      </div>}
      {!host && <p>{t('In {0}’s session.', s.host)}</p>}
      <TogetherTurn snap={s} />
      {order.length > 0 && <ol className="tg-order" data-together-order>
        {order.map((p, i) => <li key={p.key} className={s.turn === p.key ? 'on' : ''} data-order-key={p.key}>
          <span>{p.name}{p.where === 'remote' ? ` · ${t('at home')}` : ''}</span>
          {host && i > 0 && <Button size="small" icon="chevronUp" aria-label={t('Move up')} onClick={() => move(i)} data-order-up={p.key} />}
        </li>)}
      </ol>}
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
`
