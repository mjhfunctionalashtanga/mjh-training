// The join QR while setting up (MJH Training, owner 2026-12-18: "could a little qr code be used
// there again to help people sync? ... not between sets, but when setting up"). In Group / Train
// together, before Start training: "Scan to log your sets", the live session's QR and its code, and
// who is in so far. The QR opens the session's join link with "I'm here in the studio" picked
// (`studioJoinLink`); the host still lets each person in. With no live session yet, one button
// starts it the usual way (never started silently). Gone once training starts.
import QrCanvas from './QrCanvas.jsx'
import { Button } from './ui.jsx'
import { t } from '../lib/i18n.js'

/** The session's join link, asking for "here in the studio" (views/TogetherJoin.jsx reads ?where). */
export function studioJoinLink(url) {
  const u = String(url || '')
  if (!u) return ''
  return u + (u.includes('?') ? '&' : '?') + 'where=studio'
}

/**
 * `host`: this phone hosts a live session ({ code, url }) or null. `canStart`: signed in, so one can
 * be started. `names`: who is in so far. `onStart`: starts the live session.
 */
export function JoinQrCard({ host, canStart, names = [], onStart, problem = '' }) {
  if (!host && !canStart) return null
  if (!host) return <div className="jq jq-start" data-join-qr="start">
    <style>{JQ_CSS}</style>
    <Button size="small" icon="qr" onClick={onStart} data-join-qr-start>{t('Let people log their own sets')}</Button>
    <p className="sub">{t('They scan a code on their own phone and their sets land in their own history.')}</p>
    {problem && <p className="vt-problem" role="status">{problem}</p>}
  </div>
  const link = studioJoinLink(host.url)
  return <div className="jq" data-join-qr={host.code}>
    <style>{JQ_CSS}</style>
    {link && <div className="jq-code-pic" data-join-qr-link={link}><QrCanvas value={link} size={132} /></div>}
    <div className="jq-main">
      <div className="jq-title">{t('Scan to log your sets')}</div>
      <div className="jq-code" data-join-qr-code>{host.code}</div>
      {names.length > 0 && <div className="jq-names sub" data-join-qr-names>{names.join(', ')}</div>}
    </div>
  </div>
}

const JQ_CSS = `
.jq { display: flex; gap: 14px; align-items: center; border-radius: 18px; padding: 12px 14px; margin: 8px 0 12px;
  background: var(--surface, rgba(127,127,127,.08)); border: 1px solid var(--sep, rgba(127,127,127,.25)); }
.jq-start { flex-direction: column; align-items: flex-start; gap: 6px; }
.jq-start .sub { margin: 0; }
.jq-code-pic { flex: none; background: #fff; border-radius: 10px; padding: 6px; line-height: 0; }
.jq-code-pic canvas { width: 120px; height: 120px; }
.jq-main { min-width: 0; display: flex; flex-direction: column; gap: 4px; }
.jq-title { font-size: 18px; font-weight: 800; }
.jq-code { font-size: 30px; font-weight: 800; letter-spacing: .14em; font-variant-numeric: tabular-nums; }
.jq-names { font-size: 15px; overflow-wrap: anywhere; }
`
