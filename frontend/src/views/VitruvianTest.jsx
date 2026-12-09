// "Vitruvian · read-only test": a hidden screen for the first contact with a Vitruvian machine
// (docs/dev/vitruvian.md, "Read-only session 1"). Connect, see the machine's name, and watch the raw
// bytes and the parsed values while the handles are moved by hand with no load.
//
// The only file outside lib/vitruvian that imports it, and only its read-only door, readonly.ts
// (gate.test.js). Shown only when ALL hold: the build flag, Web Bluetooth in this browser, and a
// fresh /api/me answer saying this user is an admin (App.jsx registers the route only for the
// flag and a cached admin; this screen asks the server again and renders nothing until it agrees).
// No Bluetooth is touched before the Connect tap.
//
// Nothing is written to the machine unless a box is ticked, and then only the one allowlisted reset
// frame (0A 00 00 00); the link refuses anything else, whoever asks.
import { useEffect, useRef, useState } from 'react'
import { api } from '../lib/api.js'
import { t } from '../lib/i18n.js'
import { copyText } from '../lib/clipboard.js'
import { useWakeLock } from '../lib/wakelock.js'
import {
  readOnlyGate, openReadOnlyLink, sendReset, ReadOnlyLog, parseSample, parseReps, toHex,
  SAMPLE_CHAR_UUID, REPS_CHAR_UUID, PROPERTY_CHAR_UUID, READONLY_WRITE_ALLOWLIST, vitruvianEnabled, bluetoothAvailable,
} from '../lib/vitruvian/readonly.ts'

/** The gate: renders nothing at all until the server says admin, and nothing ever otherwise. */
export default function VitruvianTest() {
  const [pass, setPass] = useState(null)
  useEffect(() => {
    if (!vitruvianEnabled() || !bluetoothAvailable()) return
    let live = true
    readOnlyGate(() => api('/api/me')).then(p => { if (live) setPass(p) }, () => {})
    return () => { live = false }
  }, [])
  if (!pass) return null
  return <ReadOnlyScreen pass={pass} />
}

const mono = { fontFamily: 'ui-monospace, Menlo, monospace', fontSize: 12, wordBreak: 'break-all' }
const card = { border: '1px solid var(--line, #ccc)', borderRadius: 12, padding: 12, margin: '10px 0' }
const grid = { display: 'grid', gridTemplateColumns: 'minmax(0, 1fr) minmax(0, 1fr)', gap: 12 }
const fmt = (v, d = 1) => (typeof v === 'number' && Number.isFinite(v) ? v.toFixed(d) : '–')
const hex4 = n => '0x' + n.toString(16).padStart(4, '0')

function Raw({ last }) {
  if (!last) return <div className="sub">{t('Nothing yet')}</div>
  return <div style={mono}>{last.hex}<div className="sub">{last.len} B · #{last.count}</div></div>
}

function ReadOnlyScreen({ pass }) {
  const linkRef = useRef(null)
  const logRef = useRef(null)
  if (!logRef.current) logRef.current = new ReadOnlyLog()
  const view = useRef({ state: 'idle', name: '', chars: [], sample: null, reps: null, property: null, others: {}, counts: { read: 0, notify: 0, write: 0, refused: 0 }, errors: [] })
  const [, setTick] = useState(0)
  const [releaseOnStop, setReleaseOnStop] = useState(false)
  const [allowInit, setAllowInit] = useState(false)
  const [busy, setBusy] = useState(false)
  const [copyMsg, setCopyMsg] = useState('')
  const [fallback, setFallback] = useState('')
  const v = view.current
  const connected = v.state === 'connected'
  useWakeLock(connected)

  const onEvent = e => {
    logRef.current.add(e)
    const w = view.current
    switch (e.kind) {
      case 'state':
        w.state = e.state
        // A fresh connection starts a fresh picture (the log keeps everything).
        if (e.state === 'connecting') Object.assign(w, { name: '', chars: [], sample: null, reps: null, property: null, others: {}, errors: [] })
        break
      case 'device': w.name = e.name; break
      case 'char': w.chars = [...w.chars, e]; break
      case 'read':
      case 'notify': {
        w.counts[e.kind]++
        const slot = { hex: toHex(e.bytes), len: e.bytes.byteLength, bytes: e.bytes }
        const key = e.uuid === SAMPLE_CHAR_UUID ? 'sample' : e.uuid === REPS_CHAR_UUID ? 'reps' : e.uuid === PROPERTY_CHAR_UUID && e.kind === 'read' ? 'property' : null
        if (key) w[key] = { ...slot, count: (w[key]?.count || 0) + 1 }
        else w.others = { ...w.others, [e.uuid]: { ...slot, count: (w.others[e.uuid]?.count || 0) + 1 } }
        break
      }
      case 'write': w.counts.write++; break
      case 'refused': w.counts.refused++; break
      case 'error': case 'read-error': case 'write-failed':
        w.errors = [...w.errors.slice(-4), e.message || e.error]; break
    }
    setTick(n => n + 1)
  }

  const connect = async () => {
    if (busy || connected) return
    setBusy(true)
    try {
      if (!linkRef.current) linkRef.current = openReadOnlyLink(pass, { onEvent })
      await linkRef.current.connect()
    } catch (e) {
      onEvent({ kind: 'error', message: e?.message || String(e) })
    } finally { setBusy(false) }
  }

  // Never throws, never hangs: the optional release gives up after 1.5 s, then the link closes.
  const stop = async () => {
    const link = linkRef.current
    if (!link) return
    try {
      if (releaseOnStop && link.connected) {
        logRef.current.add({ kind: 'note', text: 'STOP: sending release 0a000000 (ticked)' })
        await sendReset(link)
      }
    } catch (e) {
      onEvent({ kind: 'error', message: 'release: ' + (e?.message || String(e)) })
    } finally {
      logRef.current.add({ kind: 'note', text: 'STOP pressed: disconnecting' })
      await link.disconnect()
      setTick(n => n + 1)
    }
  }

  const sendInit = async () => {
    const link = linkRef.current
    if (!allowInit || !link?.connected) return
    logRef.current.add({ kind: 'note', text: 'init: sending 0a000000 (ticked)' })
    try { await sendReset(link) } catch (e) { onEvent({ kind: 'error', message: 'init: ' + (e?.message || String(e)) }) }
  }

  // Leaving the screen or the page closes the link (nothing is sent on the way out).
  useEffect(() => {
    const away = () => { linkRef.current?.disconnect() }
    window.addEventListener('pagehide', away)
    return () => { window.removeEventListener('pagehide', away); away() }
  }, [])

  const logJson = () => logRef.current.toJSON({ device: view.current.name, releaseOnStop, allowInit })
  const copyLog = async () => {
    const json = logJson()
    if (await copyText(json)) { setCopyMsg(t('Log copied')); setFallback('') }
    else { setCopyMsg(t('Could not copy. Select the text below and copy it by hand.')); setFallback(json) }
  }
  const downloadLog = () => {
    const url = URL.createObjectURL(new Blob([logJson()], { type: 'application/json' }))
    const a = document.createElement('a')
    a.href = url
    a.download = 'vitruvian-log-' + new Date().toISOString().replace(/[:.]/g, '-') + '.json'
    a.click()
    setTimeout(() => URL.revokeObjectURL(url), 1000)
  }

  const s = v.sample ? parseSample(v.sample.bytes) : null
  const r = v.reps ? parseReps(v.reps.bytes) : null
  const stateText = v.state === 'connected' ? t('Connected') : v.state === 'connecting' ? t('Connecting…') : t('Not connected')

  return <div className="narrow" data-vitruvian-readonly>
    <div className="hdr"><h1 style={{ margin: 0 }}>{t('Vitruvian · read-only test')}</h1></div>
    <p className="sub">{t('Read only: this screen never sends a load or a program. Select no weight on the machine and stand clear.')}</p>

    {v.counts.refused > 0 && <div role="alert" style={{ ...card, background: 'var(--red, #c00)', color: '#fff', fontWeight: 700 }}>
      {t('A write was refused. This build is read-only.')} ({v.counts.refused})</div>}

    <div style={card}>
      <div><b>{stateText}</b>{v.name && <> · {t('Device')}: <span style={mono}>{v.name}</span></>}</div>
      <div className="sub" style={mono}>read {v.counts.read} · notify {v.counts.notify} · write {v.counts.write} · refused {v.counts.refused}</div>
      {v.errors.map((m, i) => <div key={i} className="sub" style={{ ...mono, color: 'var(--red, #c00)' }}>{m}</div>)}
      {!connected && <button className="btn" style={{ marginTop: 10 }} disabled={busy} onClick={connect}>{busy ? t('Connecting…') : t('Connect')}</button>}
    </div>

    <button className="btn danger" data-stop onClick={stop}
      style={{ width: '100%', minHeight: 72, fontSize: 22, fontWeight: 800, background: 'var(--red, #c00)', color: '#fff' }}>
      {t('STOP / Disconnect')}</button>
    <label style={{ display: 'block', margin: '8px 0' }}>
      <input type="checkbox" data-release checked={releaseOnStop} onChange={e => setReleaseOnStop(e.target.checked)} /> {t('Send release on stop (UNVERIFIED)')} <span style={mono}>0a000000</span>
    </label>

    <div style={card}>
      <h3 style={{ marginTop: 0 }}>{t('Cable sample')} <span className="sub" style={mono}>90e991a6</span></h3>
      <div style={grid}>
        <Raw last={v.sample} />
        {s ? <div style={mono}>
          ticks {s.ticks}<br />
          A: {fmt(s.positionA)} mm · {fmt(s.loadA, 2)} kg<br />
          B: {fmt(s.positionB)} mm · {fmt(s.loadB, 2)} kg<br />
          status {hex4(s.status)}{s.deloadOccurred ? ' DELOAD' : ''}{s.deloadWarn ? ' WARN' : ''}{s.spotterActive ? ' SPOTTER' : ''}
        </div> : <div className="sub">–</div>}
      </div>
    </div>

    <div style={card}>
      <h3 style={{ marginTop: 0 }}>{t('Rep counters')} <span className="sub" style={mono}>8308f2a6</span></h3>
      <div style={grid}>
        <Raw last={v.reps} />
        {r ? <div style={mono}>
          up {r.up} · down {r.down}<br />
          range {fmt(r.rangeTop)} / {fmt(r.rangeBottom)}<br />
          romCount {r.romCount} · setCount {r.setCount}{r.isLegacy ? ' (legacy)' : ''}
        </div> : <div className="sub">–</div>}
      </div>
    </div>

    <div style={card}>
      <h3 style={{ marginTop: 0 }}>{t('Other notifications')}</h3>
      {v.property && <div style={{ ...mono, marginBottom: 6 }}>5fa538ec (read): {v.property.hex} <span className="sub">{v.property.len} B · #{v.property.count}</span></div>}
      {Object.keys(v.others).length === 0 && !v.property ? <div className="sub">{t('Nothing yet')}</div>
        : Object.entries(v.others).map(([u, o]) => <div key={u} style={{ ...mono, marginBottom: 6 }}>{u.slice(0, 8)}: {o.hex} <span className="sub">{o.len} B · #{o.count}</span></div>)}
    </div>

    <div style={card}>
      <h3 style={{ marginTop: 0 }}>{t('Characteristics')}</h3>
      {v.chars.length === 0 ? <div className="sub">{t('Nothing yet')}</div>
        : v.chars.map(c => <div key={c.uuid} style={mono}>{c.uuid} [{c.props.join(', ')}]</div>)}
    </div>

    <div style={card}>
      <label style={{ display: 'block' }}>
        <input type="checkbox" data-allow-init checked={allowInit} onChange={e => setAllowInit(e.target.checked)} /> {t('Allow the init command (UNVERIFIED)')}
      </label>
      <p className="sub">{t('Only if no data arrives. It sends the reset command 0A 00 00 00, which has not been tried on this machine.')}</p>
      <button className="btn" data-init disabled={!allowInit || !connected} onClick={sendInit}>{t('Send init')} <span style={mono}>{READONLY_WRITE_ALLOWLIST[0]}</span></button>
    </div>

    <div style={card}>
      <button className="btn" data-copy onClick={copyLog}>{t('Copy log')}</button>{' '}
      <button className="btn" onClick={downloadLog}>{t('Download log')}</button>
      {copyMsg && <p className="sub">{copyMsg}</p>}
      {fallback && <textarea readOnly value={fallback} style={{ width: '100%', height: 200, ...mono }} onFocus={e => e.target.select()} />}
    </div>
  </div>
}
