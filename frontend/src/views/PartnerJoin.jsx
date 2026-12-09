// Joining a friend's partner session on the Vitruvian (#/partner/<code>, docs/dev/vitruvian.md,
// "Partner sessions"), on one's OWN phone, signed in as oneself. It first asks whose session the code
// is (that joins nothing), shows what joining means, and joins only on the tap: joining is the
// consent for the host's screen to save this person's sets into their history until the session
// ends. Talks to the server only; nothing here touches a machine or imports lib/vitruvian.
import { useEffect, useState } from 'react'
import { useNavigate, useParams } from 'react-router-dom'
import { api } from '../lib/api.js'
import { t } from '../lib/i18n.js'
import { Button } from '../components/ui.jsx'

const clean = c => String(c || '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 6)

export default function PartnerJoin() {
  const { code: raw } = useParams()
  const code = clean(raw)
  const nav = useNavigate()
  const [preview, setPreview] = useState(null)
  const [state, setState] = useState('loading') // loading | ready | joining | joined | error
  const [error, setError] = useState('')

  const words = e => {
    const c = e?.data?.code
    if (c === 'full') return t('This session is full.')
    if (c === 'self') return t('This is your own session.')
    return t('That code did not work. Check it, or ask for a new one.')
  }

  useEffect(() => {
    let live = true
    setState('loading')
    api('/api/partner/sessions/join', { method: 'POST', body: JSON.stringify({ code }) })
      .then(r => { if (!live) return; setPreview(r); setState(r.joined ? 'joined' : 'ready') },
        e => { if (!live) return; setError(words(e)); setState('error') })
    return () => { live = false }
  }, [code])

  const join = () => {
    setState('joining')
    api('/api/partner/sessions/join', { method: 'POST', body: JSON.stringify({ code, confirm: true }) })
      .then(r => { setPreview(r); setState('joined') }, e => { setError(words(e)); setState('error') })
  }

  return <div className="narrow" data-partner-join style={{ paddingTop: 16 }}>
    <div className="hdr"><h1 style={{ margin: 0 }}>{t('Join a partner session')}</h1></div>
    <div style={{ fontSize: 40, fontWeight: 800, letterSpacing: '.12em', margin: '16px 0' }}>{code}</div>
    {state === 'loading' && <p className="sub">{t('Loading…')}</p>}
    {state === 'error' && <p role="status" data-join-error>{error}</p>}
    {(state === 'ready' || state === 'joining') && preview && <>
      <p style={{ fontSize: 20 }} data-consent>{t('Your sets on {0}’s screen will be saved to your history until this session ends.', preview.host)}</p>
      <Button variant="primary" onClick={join} disabled={state === 'joining'} data-join>{t('Join')}</Button>
    </>}
    {state === 'joined' && preview && <>
      <p style={{ fontSize: 20 }} data-joined>{t('You are in. Train on {0}’s screen; your sets land in your history.', preview.host)}</p>
      <Button onClick={() => nav('/home')}>{t('Done')}</Button>
    </>}
  </div>
}
