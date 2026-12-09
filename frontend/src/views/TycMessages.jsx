// Settings → The Yoga Club → Messages (docs/dev/tyc-signin.md): the member's one thread with the
// studio on theyoga.club, read and written through this server as the member (api/tyc/routes.js).
// The studio answers from its WordPress dashboard; replies show up here on the next load. Loaded
// on open and every 30 seconds while the page is in front. The bubbles are the Coach chat's.
import { useEffect, useRef, useState } from 'react'
import { useUI } from '../store/useUI.js'
import { t } from '../lib/i18n.js'
import { fmtChatTimestamp } from '../lib/format.js'
import { Section, Row, Button } from '../components/ui.jsx'
import { tycThread, tycSend, tycRequestError, messageLength, MAX_MESSAGE } from '../lib/tyc.ts'

const POLL_MS = 30000

export default function TycMessages({ poll = POLL_MS }) {
  const toast = useUI(s => s.toast)
  const [rows, setRows] = useState(null)
  const [err, setErr] = useState(null)
  const [text, setText] = useState('')
  const [busy, setBusy] = useState(false)
  const end = useRef(null)

  const load = () => tycThread().then(r => { setRows(r.messages || []); setErr(null) }).catch(e => setErr(tycRequestError(e)))
  useEffect(() => {
    load()
    const tick = () => { if (typeof document === 'undefined' || document.visibilityState !== 'hidden') load() }
    const timer = poll > 0 ? setInterval(tick, poll) : null
    return () => { if (timer) clearInterval(timer) }
  }, [])
  useEffect(() => { end.current?.scrollIntoView?.({ block: 'end' }) }, [rows?.length])

  const n = messageLength(text.trim())
  const over = n > MAX_MESSAGE
  const send = () => {
    const msg = text.trim()
    if (!msg || over || busy) return
    setBusy(true)
    tycSend(msg)
      .then(r => { setRows(r.messages || []); setText('') })
      .catch(e => toast(tycRequestError(e)))
      .finally(() => setBusy(false))
  }

  if (err && !rows) return <Section footer={err}><Row icon="reset" title={t('Try again')} onClick={load} accessory="chevron" /></Section>
  if (!rows) return <div className="muted small" style={{ padding: 16 }}>{t('Loading…')}</div>
  return <>
    <div className="msgs tyc-msgs" style={{ padding: '8px 4px 16px' }} aria-live="polite">
      {!rows.length && <div className="chat-empty">{t('No messages yet. Say hello.')}</div>}
      {rows.map(m => <div key={m.id} className={'msg ' + (m.direction === 'in' ? 'user' : 'coach')}>
        <div className="bub">{m.body}</div>
        {m.at && <div className="msg-t">{m.direction === 'out' && m.author ? m.author + ' · ' : ''}{fmtChatTimestamp(m.at)}</div>}
      </div>)}
      <div ref={end} />
    </div>
    <Section footer={t('Write to the studio. Replies come here.')}>
      <div style={{ padding: '10px 12px' }}>
        <label className="intg-label" htmlFor="tyc-message">{t('Message')}</label>
        <textarea id="tyc-message" className="input" rows={3} value={text} placeholder={t('Write a message')}
          onChange={e => setText(e.target.value)} onKeyDown={e => { if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) send() }}
          aria-invalid={over || undefined} style={{ width: '100%', resize: 'vertical', fontFamily: 'inherit' }} />
        <div className={'small ' + (over ? 'intg-problem' : 'dim')} style={{ textAlign: 'end', margin: '4px 0 8px' }}>{n} / {MAX_MESSAGE}</div>
        <Button variant="primary" size="sm" disabled={busy || !n || over} onClick={send}>{t('Send')}</Button>
      </div>
    </Section>
  </>
}
