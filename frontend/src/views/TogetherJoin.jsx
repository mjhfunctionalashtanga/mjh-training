// Joining a live together session from home (#/together/<code>, docs/dev/partner-session.md), on
// one's OWN phone, signed in as oneself. It first asks whose session the code is (that joins
// nothing), says what the others will see, and asks to join only on the tap. The host lets them in
// (owner, 2026-12-11); until then this phone waits. Then the trainer on this phone picks the
// session up: whose turn it is, "Your turn", the leaderboard. Talks to the server only;
// nothing here touches a machine or imports lib/vitruvian (gate.test.js).
import { useEffect, useState } from 'react'
import { useNavigate, useParams } from 'react-router-dom'
import { api } from '../lib/api.js'
import { t } from '../lib/i18n.js'
import { useStore } from '../store/useStore.js'
import { Button } from '../components/ui.jsx'
import { JOINED_KEY } from '../lib/together.ts'

const clean = c => String(c || '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 6)

export default function TogetherJoin({ canTrain = false }) {
  const { code: raw } = useParams()
  const code = clean(raw)
  const nav = useNavigate()
  const meId = useStore(s => s.user?.id) || 'me'
  const [preview, setPreview] = useState(null)
  const [state, setState] = useState('loading') // loading | ready | joining | waiting | joined | error
  const [error, setError] = useState('')

  const words = e => {
    const c = e?.data?.code
    if (c === 'full') return t('This session is full.')
    return t('That code did not work. Check it, or ask for a new one.')
  }
  const keep = r => { try { localStorage.setItem(`${JOINED_KEY}:${meId}`, JSON.stringify({ id: r.id, role: r.self ? 'host' : 'remote', at: Date.now(), code })) } catch { /* the trainer asks for the code */ } }
  const after = r => (r.joined ? 'joined' : r.waiting ? 'waiting' : 'ready')

  useEffect(() => {
    let live = true
    setState('loading')
    api('/api/together/join', { method: 'POST', body: JSON.stringify({ code }) })
      .then(r => { if (!live) return; setPreview(r); if ((r.joined || r.waiting) && r.id) keep(r); setState(after(r)) },
        e => { if (!live) return; setError(words(e)); setState('error') })
    return () => { live = false }
  }, [code])

  const join = () => {
    setState('joining')
    api('/api/together/join', { method: 'POST', body: JSON.stringify({ code, confirm: true }) })
      .then(r => { setPreview(r); keep(r); setState(after(r) === 'ready' ? 'joined' : after(r)) }, e => { setError(words(e)); setState('error') })
  }

  return <div className="narrow" data-together-join style={{ paddingTop: 16 }}>
    <div className="hdr"><h1 style={{ margin: 0 }}>{t('Join a live session')}</h1></div>
    <div style={{ fontSize: 40, fontWeight: 800, letterSpacing: '.12em', margin: '16px 0' }}>{code}</div>
    {state === 'loading' && <p className="sub">{t('Loading…')}</p>}
    {state === 'error' && <p role="status" data-join-error>{error}</p>}
    {(state === 'ready' || state === 'joining') && preview && <>
      <p style={{ fontSize: 20 }} data-consent>{t('Your first name, your sets and your live count show to everyone in {0}’s session until it ends. Your own phone runs your own machine.', preview.host)}</p>
      <Button variant="primary" onClick={join} disabled={state === 'joining'} data-join>{t('Join')}</Button>
    </>}
    {(state === 'joined' || state === 'waiting') && preview && <>
      {state === 'waiting'
        ? <p style={{ fontSize: 20 }} data-waiting>{t('Waiting for {0} to let you in. Open the trainer on this phone: it shows when you are in.', preview.host)}</p>
        : <p style={{ fontSize: 20 }} data-joined>{t('You are in. Open the trainer on this phone: it shows whose turn it is, and you start your own sets.')}</p>}
      {canTrain
        ? <Button variant="primary" onClick={() => nav('/vitruvian')} data-open-trainer>{t('Open the trainer')}</Button>
        : <p className="sub" data-no-trainer>{t('This phone cannot run the Vitruvian trainer. Ask {0} to switch on the Vitruvian for your account, and use the MJH Training app.', preview.host)}</p>}
      <Button onClick={() => nav('/home')}>{t('Done')}</Button>
    </>}
  </div>
}
