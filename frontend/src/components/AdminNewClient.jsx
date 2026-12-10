// Admin → Invite codes (MJH Training fork): "New client" makes one link that signs the client up,
// connects them to the trainer who made it and puts their plan in their Plan tab
// (POST /api/admin/invites/client, lib/welcome.js); "Studio sign-up" makes a code for up to 200
// people, for a printed QR at the front desk (POST /api/admin/invites/studio). English and Italian,
// like the rest of the admin dashboard (lib/admin-i18n.js).
import { useEffect, useMemo, useRef, useState } from 'react'
import { useStore } from '../store/useStore.js'
import { useUI } from '../store/useUI.js'
import { api } from '../lib/api.js'
import { adminT } from '../lib/admin-i18n.js'
import { useLang } from '../lib/i18n.js'
import { copyText } from '../lib/clipboard.js'
import { renderQrToCanvas } from '../lib/qr.js'
import { printDocument, esc } from '../lib/print-doc.js'
import { buildPlanBundle, parsePlan } from '../lib/plan-share.js'
import { MOBILE } from '../lib/mobile.js'
import { Button, Segmented, NumberField, Check } from './ui.jsx'

export const PLAN_FILE_MAX = 1024 * 1024

const toast = m => useUI.getState().toast(m)
const isDismissed = e => e?.name === 'AbortError' || /cancel/i.test(String(e?.message || e?.errorMessage || ''))

async function copy(text, done) { toast(await copyText(text) ? done : text) }

// The phone's share sheet (Messages, WhatsApp...) in the app or a browser that has one, else copy.
async function share(text, url) {
  try {
    if (MOBILE) { const { Share } = await import('@capacitor/share'); await Share.share({ text, url }); return }
    if (typeof navigator !== 'undefined' && typeof navigator.share === 'function') { await navigator.share({ text, url }); return }
  } catch (e) { if (isDismissed(e)) return }
  await copy(text + (url ? ' ' + url : ''), adminT('Link copied'))
}

/** The text a client gets: who it is for, the link, and how to keep the app on the phone. */
export const clientMessage = (name, link) =>
  adminT('Hi {0}! Your training plan is ready. Tap to get started: {1}. Pick a name and save with Face ID, no password. Tip: in Safari tap Share → Add to Home Screen.', name, link)

/** A file the client's app will import: an openGym plan with at least one routine, at most 1 MB. */
export function checkPlanFile(text, size = text.length) {
  if (size > PLAN_FILE_MAX) return { error: adminT('That file is too big. A plan file is at most 1 MB.') }
  let raw
  try { raw = JSON.parse(text) } catch { return { error: adminT('That is not a plan file.') } }
  let bundle
  try { bundle = parsePlan(raw, 'kg') } catch { return { error: adminT('That is not a plan file.') } }
  if (!bundle.routineCount) return { error: adminT('That plan has no routines.') }
  return { plan: raw, routines: bundle.routineCount }
}

/** The routines whose name holds every word typed ("sam" finds all of Sam's). */
export function matchRoutines(routines, q) {
  const words = String(q || '').toLowerCase().split(/\s+/).filter(Boolean)
  return (routines || []).filter(r => { const n = String(r.name || '').toLowerCase(); return words.every(w => n.includes(w)) })
}

async function qrDataUrl(value) {
  const c = document.createElement('canvas')
  await renderQrToCanvas(c, value)
  return c.toDataURL('image/png')
}

// One card on one page: a heading, the QR, how to scan it, and the code to type instead.
export async function printCard({ title, link, code }) {
  const img = await qrDataUrl(link)
  const html = `<!doctype html><html><head><meta charset="utf-8"><title>${esc(title)}</title><style>
  @page { margin: 18mm; }
  body { font-family: -apple-system, system-ui, sans-serif; color: #000; margin: 0; }
  .card { min-height: 90vh; display: flex; flex-direction: column; align-items: center; justify-content: center; text-align: center; page-break-after: always; break-after: page; }
  h1 { font-size: 34pt; margin: 0 0 14mm; }
  img { width: 110mm; height: 110mm; image-rendering: pixelated; }
  .how { font-size: 18pt; margin: 10mm 0 4mm; }
  .or { font-size: 12pt; color: #444; }
  .code { font: 600 22pt ui-monospace, Menlo, monospace; letter-spacing: .12em; margin-top: 3mm; }
</style></head><body><div class="card">
  <h1>${esc(title)}</h1>
  <img src="${img}" alt="">
  <div class="how">${esc(adminT('Scan with your phone camera'))}</div>
  <div class="or">${esc(adminT('Or type this code when you sign up:'))}</div>
  <div class="code">${esc(code)}</div>
</div></body></html>`
  return printDocument(html, title)
}

function Qr({ value, size }) {
  const ref = useRef(null)
  useEffect(() => { renderQrToCanvas(ref.current, value).catch(() => {}) }, [value])
  return <canvas ref={ref} className="qr-canvas" style={{ width: size, height: size, background: '#fff', borderRadius: 12 }} role="img" aria-label={adminT('QR code')} />
}

const codeStyle = { fontFamily: 'ui-monospace,SFMono-Regular,Menlo,monospace', fontWeight: 700, letterSpacing: '.12em', fontSize: '1.5rem', textAlign: 'center', margin: '6px 0' }

/** The made link: text it first (copy, share, a ready message), the QR and the print card below. */
export function ClientResult({ name, link, code, trainer, close }) {
  useLang()
  return <>
    <h3>{adminT('Ready for {0}', name)}</h3>
    <div className="adm-lead">{adminT('Text this link to {0}. It signs them up, connects them to you and puts their plan in their Plan tab.', name)}</div>
    {!trainer && <div className="adm-lead" style={{ color: 'var(--orange-ink)' }}>{adminT('You do not take private clients in this app yet, so the link has no step to connect with you. Their plan still arrives. To change that, open your own name under Users here and tap Allow as free trainer.')}</div>}
    <Button variant="primary" icon="copy" onClick={() => copy(link, adminT('Link copied'))}>{adminT('Copy link')}</Button>
    <div style={{ height: 8 }} />
    <Button icon="share" onClick={() => share(clientMessage(name, link))}>{adminT('Share')}</Button>
    <div style={{ height: 8 }} />
    <Button icon="chat" onClick={() => copy(clientMessage(name, link), adminT('Message copied'))}>{adminT('Copy message')}</Button>
    <div className="dim small" style={{ wordBreak: 'break-all', margin: '10px 2px 18px' }}>{link}</div>
    <div style={{ borderTop: 'var(--hair) solid var(--sep)', paddingTop: 14, display: 'flex', flexDirection: 'column', alignItems: 'center' }}>
      <div className="dim small" style={{ marginBottom: 8 }}>{adminT('In person: let them scan it, or read out the code.')}</div>
      <Qr value={link} size={150} />
      <div style={codeStyle}>{code}</div>
      <Button size="sm" icon="note" onClick={() => printCard({ title: adminT('Welcome, {0}', name), link, code }).catch(() => {})}>{adminT('Print card')}</Button>
    </div>
    <div style={{ height: 14 }} />
    <Button variant="ghost" className="dim" onClick={close}>{adminT('Done')}</Button>
  </>
}

/** The front-desk code: the QR and the print card are the point; the link is there to copy. */
export function StudioResult({ link, code, uses, maxUses, trainer, close }) {
  useLang()
  const me = useStore(s => s.user?.name) || ''
  const title = me ? adminT('Train with {0}', me) : adminT('Sign up here')
  return <>
    <h3>{adminT('Studio sign-up')}</h3>
    <div className="adm-lead">{adminT('Print it for the front desk. Each person who scans it makes their own account and is asked to connect with you.')}</div>
    {!trainer && <div className="adm-lead" style={{ color: 'var(--orange-ink)' }}>{adminT('You do not take private clients in this app yet, so there is no step to connect with you. To change that, open your own name under Users here and tap Allow as free trainer.')}</div>}
    <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center' }}>
      <div style={{ fontWeight: 700, fontSize: 'var(--fs-title3)', marginBottom: 10 }}>{title}</div>
      <Qr value={link} size={240} />
      <div className="dim small" style={{ marginTop: 8 }}>{adminT('Scan with your phone camera')}</div>
      <div style={codeStyle}>{code}</div>
      <div className="dim small">{adminT('{0} of {1} used', uses || 0, maxUses || 1)}</div>
    </div>
    <div style={{ height: 14 }} />
    <Button variant="primary" icon="note" onClick={() => printCard({ title, link, code }).catch(() => {})}>{adminT('Print card')}</Button>
    <div style={{ height: 8 }} />
    <Button icon="copy" onClick={() => copy(link, adminT('Link copied'))}>{adminT('Copy link')}</Button>
    <div style={{ height: 8 }} />
    <Button variant="ghost" className="dim" onClick={close}>{adminT('Done')}</Button>
  </>
}

/** "New client": a first name and a plan (picked routines or a plan file), then the link. */
export function NewClientSheet({ close, done }) {
  useLang()
  const S = useStore(s => s.S)
  const [name, setName] = useState('')
  const [from, setFrom] = useState('routines')
  const [q, setQ] = useState('')
  const [picked, setPicked] = useState(() => new Set())
  const [file, setFile] = useState(null)   // { plan, routines, fileName } or { error }
  const [busy, setBusy] = useState(false)
  const [made, setMade] = useState(null)
  const fileRef = useRef(null)
  const routines = useMemo(() => (S.routines || []).filter(r => r && r.ex), [S.routines])
  const shown = useMemo(() => matchRoutines(routines, q), [routines, q])
  const toggle = id => setPicked(p => { const n = new Set(p); if (n.has(id)) n.delete(id); else n.add(id); return n })
  const allShown = shown.length > 0 && shown.every(r => picked.has(r.id))
  const tickShown = () => setPicked(p => { const n = new Set(p); shown.forEach(r => (allShown ? n.delete(r.id) : n.add(r.id))); return n })
  const pickFile = ev => {
    const f = ev.target.files?.[0]
    ev.target.value = ''
    if (!f) return
    if (f.size > PLAN_FILE_MAX) { setFile({ error: adminT('That file is too big. A plan file is at most 1 MB.') }); return }
    const rd = new FileReader()
    rd.onload = () => setFile({ ...checkPlanFile(String(rd.result), f.size), fileName: f.name })
    rd.onerror = () => setFile({ error: adminT('That is not a plan file.') })
    rd.readAsText(f)
  }
  const plan = () => {
    if (from === 'file') return file?.plan || null
    const list = routines.filter(r => picked.has(r.id))
    if (!list.length) return null
    // The same file the Plan menu exports, with just these routines and no weekdays of yours.
    return buildPlanBundle({ ...S, routines: list, week: {}, programmes: {} }, '')
  }
  const ready = name.trim() && (from === 'file' ? !!file?.plan : picked.size > 0)
  const go = () => {
    const p = plan()
    if (!p || !name.trim()) return
    setBusy(true)
    api('/api/admin/invites/client', { method: 'POST', body: JSON.stringify({ name: name.trim(), plan: p }) })
      .then(r => { setMade(r); done?.() })
      .catch(e => toast(e.message))
      .finally(() => setBusy(false))
  }
  if (made) return <ClientResult name={made.invite.welcome?.name || name.trim()} link={made.link} code={made.invite.code} trainer={made.trainer} close={close} />
  return <>
    <h3>{adminT('New client')}</h3>
    <div className="adm-lead">{adminT('One link for a new client: it signs them up, connects them to you and puts their plan in their Plan tab. It works once, for 30 days.')}</div>
    <div className="adm-field">
      <input className="field" placeholder={adminT('First name')} aria-label={adminT('First name')} value={name} maxLength={40} onChange={e => setName(e.target.value)} />
    </div>
    <div className="dim small" style={{ margin: '4px 2px 12px' }}>{adminT('Only for your list here. The client never sees it.')}</div>
    <Segmented value={from} onChange={setFrom} options={[{ value: 'routines', label: adminT('My routines') }, { value: 'file', label: adminT('Plan file') }]} />
    <div style={{ height: 10 }} />
    {from === 'routines' ? <>
      <div className="adm-field">
        <input className="field" type="search" placeholder={adminT('Search, e.g. their name')} aria-label={adminT('Search routines')} value={q} onChange={e => setQ(e.target.value)} />
      </div>
      <div className="row between" style={{ margin: '8px 2px' }}>
        <span className="dim small">{adminT('{0} picked', picked.size)}</span>
        {shown.length > 0 && <Button size="sm" variant="tinted" onClick={tickShown}>{allShown ? adminT('Untick these') : adminT('Tick all {0} shown', shown.length)}</Button>}
      </div>
      <div style={{ maxHeight: 280, overflowY: 'auto' }}>
        {shown.map(r => <div key={r.id} className="row" style={{ gap: 10, padding: '8px 2px', borderBottom: 'var(--hair) solid var(--sep)' }}>
          <Check checked={picked.has(r.id)} onChange={() => toggle(r.id)} label={r.name || adminT('Routine')} />
          <span className="grow" style={{ cursor: 'pointer' }} onClick={() => toggle(r.id)}>{r.name || adminT('Routine')}</span>
          <span className="dim small">{adminT('{0} exercises', (r.ex || []).length)}</span>
        </div>)}
        {!shown.length && <div className="adm-empty">{routines.length ? adminT('No routine has that in its name.') : adminT('You have no routines yet.')}</div>}
      </div>
    </> : <>
      <Button icon="folder" onClick={() => fileRef.current?.click()}>{adminT('Choose a plan file')}</Button>
      <input ref={fileRef} type="file" accept=".json,application/json" onChange={pickFile} style={{ display: 'none' }} />
      {file?.error && <div className="small" role="alert" style={{ color: 'var(--red)', margin: '8px 2px' }}>{file.error}</div>}
      {file?.plan && <div className="small" style={{ margin: '8px 2px' }}>{adminT('{0}: plan of {1} routines', file.fileName, file.routines)}</div>}
    </>}
    <div style={{ height: 14 }} />
    <Button variant="primary" disabled={!ready || busy} onClick={go}>{adminT('Make the link')}</Button>
    <div style={{ height: 8 }} />
    <Button variant="ghost" className="dim" onClick={close}>{adminT('Cancel')}</Button>
  </>
}

/** "Studio sign-up": how many people, then the front-desk QR. */
export function StudioSheet({ close, done }) {
  useLang()
  const [uses, setUses] = useState(20)
  const [busy, setBusy] = useState(false)
  const [made, setMade] = useState(null)
  const go = () => {
    setBusy(true)
    api('/api/admin/invites/studio', { method: 'POST', body: JSON.stringify({ uses }) })
      .then(r => { setMade(r); done?.() })
      .catch(e => toast(e.message))
      .finally(() => setBusy(false))
  }
  if (made) return <StudioResult link={made.link} code={made.invite.code} uses={made.invite.uses} maxUses={made.invite.maxUses || 1} trainer={made.trainer} close={close} />
  return <>
    <h3>{adminT('Studio sign-up')}</h3>
    <div className="adm-lead">{adminT('One code for many people, for a printed QR at the front desk. No plan comes with it; each person is asked to connect with you. It works for 30 days, and you can stop it any time.')}</div>
    <div className="row between" style={{ padding: '8px 2px' }}>
      <span>{adminT('How many people')}</span>
      <NumberField className="tr-num" value={uses} decimal={false} onChange={v => setUses(Math.max(1, Math.min(200, Math.round(+v || 1))))} aria-label={adminT('How many people')} />
    </div>
    <div style={{ height: 14 }} />
    <Button variant="primary" disabled={busy} onClick={go}>{adminT('Make the code')}</Button>
    <div style={{ height: 8 }} />
    <Button variant="ghost" className="dim" onClick={close}>{adminT('Cancel')}</Button>
  </>
}
