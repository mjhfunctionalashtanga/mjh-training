// Joining a live session (#/together/<code>, docs/dev/partner-session.md, "One code"), on one's OWN
// phone, signed in as oneself. One code for the studio and home (owner, 2026-12-11): it first asks
// whose session the code is (that joins nothing), then where they are, "I'm here in the studio" (they
// take turns on the host's machine, and their sets there are saved to their own history) or "I'm at
// home" (their own machine), says what that means, and asks to join only on the tap. The host lets
// them in; this screen waits for that on the session's long poll. The old partner links
// (#/partner/<code>) open this screen with "here in the studio" picked, which is what they meant.
// Talks to the server only; nothing here touches a machine or imports lib/vitruvian (gate.test.js).
import { useEffect, useRef, useState } from 'react'
import { useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { api } from '../lib/api.js'
import { t } from '../lib/i18n.js'
import { useStore } from '../store/useStore.js'
import { Button } from '../components/ui.jsx'
import { JOINED_KEY, togetherApi, createChannel } from '../lib/together.ts'
import { WhereChoice, joinConsent } from '../components/TogetherSession.jsx'
import { HeartShareToggle } from '../components/TogetherHeart.jsx'

const clean = c => String(c || '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 6)

export default function TogetherJoin({ canTrain = false, defaultWhere = null }) {
  const { code: raw } = useParams()
  const code = clean(raw)
  const nav = useNavigate()
  const meId = useStore(s => s.user?.id) || 'me'
  const [preview, setPreview] = useState(null)
  const [state, setState] = useState('loading') // loading | ready | joining | waiting | joined | declined | ended | error
  const [error, setError] = useState('')
  // The trainer's join QR (owner 2026-12-18) asks for "here in the studio" with ?where=studio.
  const [params] = useSearchParams()
  const askedWhere = defaultWhere || params.get('where')
  const [where, setWhere] = useState(askedWhere === 'studio' || askedWhere === 'home' ? askedWhere : null)
  const tg = useRef(null)
  if (!tg.current) tg.current = togetherApi(api)

  const words = e => {
    const c = e?.data?.code
    if (c === 'full') return t('This session is full.')
    return t('That code did not work. Check it, or ask for a new one.')
  }
  const keep = (r, w) => { try { localStorage.setItem(`${JOINED_KEY}:${meId}`, JSON.stringify({ id: r.id, role: r.self ? 'host' : 'remote', at: Date.now(), code, where: r.where || w || 'home' })) } catch { /* the trainer asks for the code */ } }
  const after = r => (r.joined ? 'joined' : r.waiting ? 'waiting' : 'ready')

  useEffect(() => {
    let live = true
    setState('loading')
    tg.current.join(code)
      .then(r => { if (!live) return; setPreview(r); if (r.where) setWhere(r.where); if ((r.joined || r.waiting) && r.id) keep(r); setState(after(r)) },
        e => { if (!live) return; setError(words(e)); setState('error') })
    return () => { live = false }
  }, [code])

  // Waiting for "Let in" (or "Not now"): the session's own long poll, never the join again (that has
  // its own budget). Display only: what it says is drawn here, nothing else.
  const sid = preview?.id
  useEffect(() => {
    if (state !== 'waiting' || !sid) return undefined
    const ch = createChannel({
      get: (since, wait) => tg.current.get(sid, since, wait),
      onSnap: s => {
        if (s.role === 'remote' || s.role === 'studio') { setState('joined'); ch.stop() }
        else if (s.role === 'declined') setState('declined')
      },
      onEnd: () => setState('ended'),
    })
    return () => ch.stop()
  }, [state === 'waiting', sid])

  const join = w => {
    setState('joining')
    tg.current.join(code, true, w)
      .then(r => { setPreview(r); keep(r, w); if (r.where) setWhere(r.where); setState(after(r) === 'ready' ? 'joined' : after(r)) }, e => { setError(words(e)); setState('error') })
  }

  const studio = where === 'studio'
  return <div className="narrow" data-together-join style={{ paddingTop: 16 }}>
    <div className="hdr"><h1 style={{ margin: 0 }}>{t('Join a live session')}</h1></div>
    <div style={{ fontSize: 40, fontWeight: 800, letterSpacing: '.12em', margin: '16px 0' }}>{code}</div>
    {state === 'loading' && <p className="sub">{t('Loading…')}</p>}
    {state === 'error' && <p role="status" data-join-error>{error}</p>}
    {state === 'ended' && <p role="status" data-join-ended>{t('The session has ended.')}</p>}
    {(state === 'ready' || state === 'joining') && preview && <>
      <WhereChoice value={where} onChange={setWhere} />
      {where && <p style={{ fontSize: 20 }} data-consent={where}>{joinConsent(where, preview.host)}</p>}
      <Button variant="primary" onClick={() => join(where)} disabled={state === 'joining' || !where} data-join>{t('Join')}</Button>
    </>}
    {state === 'declined' && preview && <>
      <p style={{ fontSize: 20 }} data-declined>{t('{0} said not now.', preview.host)}</p>
      <Button variant="primary" onClick={() => join(where || 'home')} data-ask-again>{t('Ask again')}</Button>
    </>}
    {(state === 'joined' || state === 'waiting') && preview && <>
      {state === 'waiting'
        ? <p style={{ fontSize: 20 }} data-waiting={where || 'home'}>{studio ? t('Waiting for {0} to let you in.', preview.host) : t('Waiting for {0} to let you in. Open the trainer on this phone: it shows when you are in.', preview.host)}</p>
        : <p style={{ fontSize: 20 }} data-joined={where || 'home'}>{studio ? t('You are in. Train on {0}’s screen; your sets land in your history.', preview.host) : t('You are in. Open the trainer on this phone: it shows whose turn it is, and you start your own sets.')}</p>}
      {/* In the studio, once let in: their heart rate on the TV and the board, if they want (off by default). */}
      {studio && state === 'joined' && <HeartShareToggle meId={meId} />}
      {/* In the studio they lift on the host's machine: this phone needs no trainer. */}
      {!studio && (canTrain
        ? <Button variant="primary" onClick={() => nav('/vitruvian')} data-open-trainer>{t('Open the trainer')}</Button>
        : <p className="sub" data-no-trainer>{t('This phone cannot run the Vitruvian trainer. Ask {0} to switch on the Vitruvian for your account, and use the MJH Training app.', preview.host)}</p>)}
      <Button onClick={() => nav('/home')}>{t('Done')}</Button>
    </>}
  </div>
}
