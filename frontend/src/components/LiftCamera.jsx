// The camera mirror on the Vitruvian lift screen, and the TV view's page side (MJH Training fork,
// owner 2026-12-11; docs/dev/vitruvian.md "Camera mirror and the TV").
//
// The camera only watches: it never starts, stops or changes a set, and STOP (its bar, space,
// Escape) is untouched by it. The front camera is mirrored like a mirror, the back one is not.
//
// One camera, one user of it. iOS gives a camera to one capture session at a time (another one
// "steals" it, AVCaptureSession.h InterruptionReasonVideoDeviceInUseByAnotherClient), and the web
// view's getUserMedia is such a session. So:
//   - no TV (and on the web): the page's getUserMedia, shown here, recorded with MediaRecorder;
//   - a TV connected in the iPhone app: the page lets go of the camera first, and the plugin's own
//     AVCaptureSession shows it on the TV (and records it); the phone keeps the count over a plain
//     panel, with a line saying the picture is on the TV.
//
// "Record" records the set: tapped before a set it waits for the set's 3-2-1, tapped during one it
// starts at once; it stops when the set ends or on a second tap. The video is kept only on this
// device: Photos in the iPhone app (add-only), the share sheet in the Android app, a download on
// the web. Nothing is uploaded. It is saved once the set is over, never mid-set, so the one-time
// Photos question can never cover STOP.
//
// Sound is off by default: the trainer's voice start and stop listens to the same microphone, and a
// recording with sound can take it from the recogniser for as long as it records.
import { useEffect, useRef, useState } from 'react'
import { t } from '../lib/i18n.js'
import { MOBILE } from '../lib/mobile.js'
import { cameraConstraints } from '../lib/camera-capture.js'
import { recorderType, recordingName, shouldRecord, readRecordAudio, writeRecordAudio, createTvPusher } from '../lib/lift-camera.ts'

/**
 * Whether a recording takes sound: a setting kept on this device (lib/lift-camera.ts), set in the
 * trainer's settings sheet. Switching it on asks for the microphone now, while idle, never at the
 * start of a set; `onNote` hears why it could not.
 */
export function useRecordAudio(onNote) {
  const [audio, setAudio] = useState(readRecordAudio)
  const set = on => {
    setAudio(on)
    writeRecordAudio(on)
    if (on && typeof navigator !== 'undefined' && navigator.mediaDevices?.getUserMedia) {
      navigator.mediaDevices.getUserMedia({ audio: true, video: false }).then(stopStream, () => onNote?.(t('Recording without sound: the microphone is not allowed.')))
    }
  }
  return [audio, set]
}
import { trainerTV } from '../lib/trainer-tv.ts'
import { Button } from './ui.jsx'

const cameraError = e => (e && (e.name === 'NotAllowedError' || e.name === 'SecurityError') ? 'denied' : 'unavailable')
const stopStream = s => { try { for (const tr of s?.getTracks?.() || []) tr.stop() } catch { /* already stopped */ } }
const VIDEO_BPS = 2_500_000

/** Whether the page is showing: the camera is let go of while it is not. */
function usePageVisible() {
  const [v, setV] = useState(() => typeof document === 'undefined' || document.visibilityState !== 'hidden')
  useEffect(() => {
    const on = () => setV(document.visibilityState !== 'hidden')
    document.addEventListener('visibilitychange', on)
    window.addEventListener('pagehide', on)
    return () => { document.removeEventListener('visibilitychange', on); window.removeEventListener('pagehide', on) }
  }, [])
  return v
}

/**
 * The TV view, while the screen that calls it is up: { available, connected }. `state` is pushed
 * when it changes (lib/lift-camera.ts createTvPusher), so at rep events, never every frame. On the
 * way out the TV is let go of (mirroring comes back) and its camera stops.
 */
export function useTrainerTV(state) {
  const [tv] = useState(() => trainerTV())
  const [connected, setConnected] = useState(false)
  const pusher = useRef(null)
  const stateRef = useRef(state)
  stateRef.current = state
  // The cable bars (lib/vitruvian/cable-bars.ts cablesForTv): sent between the screen's own pushes,
  // by the trainer at its own pace; every push carries the newest.
  const cablesRef = useRef(null)
  const pushCables = useRef(c => {
    if (c === cablesRef.current) return
    cablesRef.current = c
    pusher.current?.push({ ...stateRef.current, cables: c })
  }).current
  useEffect(() => {
    if (!tv) return undefined
    let live = true
    const handles = []
    pusher.current = createTvPusher(s => { void tv.update(s).catch?.(() => {}) })
    tv.status().then(s => { if (live) setConnected(!!s?.connected) }, () => {})
    Promise.resolve(tv.addListener('display', e => { if (live) setConnected(!!e?.connected) })).then(h => { if (live) handles.push(h); else h?.remove?.() }, () => {})
    return () => {
      live = false
      pusher.current?.cancel()
      pusher.current = null
      for (const h of handles) { try { h?.remove?.() } catch { /* gone */ } }
      try { void tv.camera({ on: false, facing: 'user' }).catch?.(() => {}) } catch { /* gone */ }
      try { void tv.update({ ...stateRef.current, active: false, camera: false }).catch?.(() => {}) } catch { /* gone */ }
    }
  }, [tv])
  // Pushed with or without a TV: the native side keeps the newest, so a TV that connects mid-set
  // shows the count at once.
  useEffect(() => { if (tv) pusher.current?.push({ ...state, cables: cablesRef.current }) })
  return { available: !!tv, connected: !!tv && connected, plugin: tv, pushCables }
}

/** Keeps a finished video on this device only. Resolves the line to show. */
async function keepVideo(blob, name) {
  if (MOBILE) {
    const { saveVideoToPhotos } = await import('../lib/mobile.js')
    const r = await saveVideoToPhotos(blob, name)
    return r === 'saved' ? t('Saved to Photos.') : r === 'denied' ? t('MJH Training may not add videos to Photos. Allow it in Settings, then record again.') : ''
  }
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = name
  document.body.appendChild(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 30_000)
  return t('Video downloaded to this device.')
}

/**
 * The camera at the top of the lift view. `overlay`: { big, of, line, kg, mode, who, color, time, heart, cue }
 * from the trainer (lib/lift-camera.ts countParts), `inSet` a countdown or a set running,
 * `nativeCamera` the TV has the camera (useTrainerTV), `tv` its plugin, `action` what goes right under
 * the picture, above its buttons (the trainer's Start set while idle), `audio` whether a recording
 * takes sound (the trainer's settings sheet, useRecordAudio), `bars` the cable bars on the picture's edges.
 */
export function LiftCamera({ facing, onFacing, onClose, overlay, inSet, nativeCamera = false, tv = null, action = null, audio = false, bars = null }) {
  const videoRef = useRef(null)
  const streamRef = useRef(null)
  const [status, setStatus] = useState('starting')
  const [armed, setArmed] = useState(false)
  const [recording, setRecording] = useState(false)
  const [note, setNote] = useState('')
  const recRef = useRef(null)
  /** Finished videos waiting for the set to be over: () => Promise<line>. */
  const toSave = useRef([])
  const visible = usePageVisible()
  const inSetRef = useRef(inSet)
  inSetRef.current = inSet

  const flushSaves = () => {
    if (inSetRef.current) return
    const jobs = toSave.current.splice(0)
    for (const job of jobs) job().then(line => { if (line) setNote(line) }, () => setNote(t('Could not save the video.')))
  }
  const queueSave = job => { toSave.current.push(job); flushSaves() }

  // ---- the recorder
  const stopRecording = () => {
    const r = recRef.current
    recRef.current = null
    setRecording(false)
    if (!r) return
    if (r.native) {
      if (!tv) return
      void tv.stopRecording().then(res => {
        if (res?.path) queueSave(() => tv.saveRecording({ path: res.path }).then(x => (x?.saved ? t('Saved to Photos.') : ''), e => (e?.code === 'denied' ? t('MJH Training may not add videos to Photos. Allow it in Settings, then record again.') : t('Could not save the video.'))))
      }, () => setNote(t('Could not save the video.')))
      return
    }
    try { if (r.rec.state !== 'inactive') r.rec.stop() } catch { /* onstop may not come */ }
  }
  const startRecording = async () => {
    if (recRef.current) return
    if (nativeCamera) {
      if (!tv) return
      recRef.current = { native: true }
      setRecording(true)
      try { await tv.startRecording({ audio }) } catch { if (recRef.current?.native) { recRef.current = null; setRecording(false); setArmed(false); setNote(t('Recording is not available here.')) } }
      return
    }
    const stream = streamRef.current
    if (!stream || typeof globalThis.MediaRecorder !== 'function') { setArmed(false); setNote(t('Recording is not available here.')); return }
    const r = { rec: null, chunks: [], type: '', audioStream: null, at: Date.now() }
    recRef.current = r
    setRecording(true)
    const tracks = [...stream.getVideoTracks()]
    if (audio) {
      try { r.audioStream = await navigator.mediaDevices.getUserMedia({ audio: true, video: false }); tracks.push(...r.audioStream.getAudioTracks()) } catch { setNote(t('Recording without sound: the microphone is not allowed.')) }
    }
    if (recRef.current !== r) { stopStream(r.audioStream); return }
    const MR = globalThis.MediaRecorder
    const type = recorderType(MR.isTypeSupported ? ty => MR.isTypeSupported(ty) : null)
    try {
      r.rec = new MR(new MediaStream(tracks), { ...(type ? { mimeType: type } : {}), videoBitsPerSecond: VIDEO_BPS })
    } catch {
      stopStream(r.audioStream); recRef.current = null; setRecording(false); setArmed(false); setNote(t('Recording is not available here.')); return
    }
    r.type = type || r.rec.mimeType || 'video/mp4'
    r.rec.ondataavailable = e => { if (e.data && e.data.size) r.chunks.push(e.data) }
    r.rec.onstop = () => {
      stopStream(r.audioStream)
      if (!r.chunks.length) return
      const blob = new Blob(r.chunks, { type: r.type.split(';')[0] })
      queueSave(() => keepVideo(blob, recordingName(r.at, r.type)))
    }
    r.rec.start(1000)
  }

  const cameraOn = status === 'on' || (nativeCamera && status === 'tv')
  const want = shouldRecord({ armed, inSet, cameraOn })
  useEffect(() => {
    if (want && !recRef.current) void startRecording()
    else if (!want && recRef.current) stopRecording()
  }, [want])
  // The set is over: "Record" was for that set; what was recorded is saved now.
  const wasInSet = useRef(inSet)
  useEffect(() => {
    if (wasInSet.current && !inSet) setArmed(false)
    wasInSet.current = inSet
    if (!inSet) flushSaves()
  }, [inSet])

  // ---- the page's camera (no TV)
  useEffect(() => {
    if (nativeCamera || !visible) return undefined
    let live = true
    let stream = null
    setStatus('starting')
    ;(async () => {
      const md = typeof navigator !== 'undefined' ? navigator.mediaDevices : null
      if (!md || typeof md.getUserMedia !== 'function') { setStatus('unavailable'); return }
      try { stream = await md.getUserMedia(cameraConstraints(facing)) } catch (e) { if (live) setStatus(cameraError(e)); return }
      if (!live) { stopStream(stream); return }
      streamRef.current = stream
      for (const tr of stream.getVideoTracks()) tr.addEventListener?.('ended', () => { if (live) { if (recRef.current) stopRecording(); setStatus('stopped') } })
      const v = videoRef.current
      if (v) { try { v.srcObject = stream; const p = v.play?.(); p?.catch?.(() => {}) } catch { /* autoplay muted; a test's fake stream */ } }
      setStatus('on')
    })()
    return () => {
      live = false
      if (recRef.current && !recRef.current.native) stopRecording()
      stopStream(stream)
      streamRef.current = null
      try { if (videoRef.current) videoRef.current.srcObject = null } catch { /* gone */ }
    }
  }, [facing, nativeCamera, visible])

  // ---- the TV's camera (the plugin's own session)
  useEffect(() => {
    if (!nativeCamera || !visible || !tv) return undefined
    let live = true
    setStatus('tv')
    let handle = null
    Promise.resolve(tv.addListener('camera', e => { if (live && e?.state === 'interrupted') setNote(t('The camera stopped. Turn it off and on again.')) })).then(h => { if (live) handle = h; else h?.remove?.() }, () => {})
    tv.camera({ on: true, facing }).then(r => { if (live && !r?.on) setStatus('denied') }, () => { if (live) setStatus('unavailable') })
    return () => {
      live = false
      if (recRef.current?.native) stopRecording()
      try { handle?.remove?.() } catch { /* gone */ }
      void tv.camera({ on: false, facing }).catch?.(() => {})
    }
  }, [nativeCamera, visible, facing, tv])

  // Unmounted (Camera off, leaving the screen): nothing keeps recording.
  useEffect(() => () => { if (recRef.current) stopRecording() }, [])

  const tapRecord = () => {
    setNote('')
    if (armed || recording) { setArmed(false); return }
    setArmed(true)
  }

  const mirror = facing === 'user' && !nativeCamera
  const problem = status === 'denied' ? t('The camera is not allowed. Allow it for MJH Training in Settings, then turn Camera on again.')
    : status === 'unavailable' ? t('No camera here.')
      : status === 'stopped' ? t('The camera stopped. Turn it off and on again.') : ''
  return <div className="lc" data-lift-camera={nativeCamera ? 'tv' : status}>
    <style>{LC_CSS}</style>
    <div className="lc-stage">
      {!nativeCamera && <video ref={videoRef} className={'lc-video' + (mirror ? ' lc-mirror' : '')} data-camera-video data-mirrored={mirror ? 'yes' : 'no'} playsInline muted autoPlay />}
      {nativeCamera && <div className="lc-msg" data-camera-on-tv>{t('The camera is showing on the TV.')}</div>}
      {problem && <div className="lc-msg" role="status" data-camera-problem={status}>{problem}</div>}
      {bars}
      <div className="lc-over" data-camera-overlay>
        <div className="lc-top">
          {overlay.who ? <span className="lc-who">{overlay.who}</span> : <span />}
          {recording && <span className="lc-rec" data-recording>{t('REC')}</span>}
        </div>
        <div className="lc-bottom">
          <div className="lc-count" style={{ color: overlay.color }}>
            <b data-overlay-reps>{overlay.big}</b>{overlay.of ? <span className="lc-of">{overlay.of}</span> : null}
            {overlay.time ? <span className="lc-time" data-overlay-time>{overlay.time}</span> : null}
          </div>
          {/* Where the run is ("A1 · Round 2 of 3 · Side 1"), during the countdown and the set. */}
          {overlay.where ? <div className="lc-where" data-overlay-where>{overlay.where}</div> : null}
          <div className="lc-line" data-overlay-line>{overlay.line}</div>
          {overlay.cue ? <div className="lc-cue" data-overlay-cue>{overlay.cue}</div> : null}
          {/* The heart: live "♥ 142" big in its zone's colour; the watch's last set small and
              untinted, so nobody takes it for live; nothing without a source. */}
          {overlay.heart && (overlay.heart.live
            ? <div className="lc-heart" data-overlay-heart="live" style={overlay.heart.color ? { color: overlay.heart.color } : undefined}>{overlay.heart.text}</div>
            : <div className="lc-heart-last" data-overlay-heart="last">{overlay.heart.text}</div>)}
          <div className="lc-meta">{[overlay.kg, overlay.mode].filter(Boolean).map((x, i) => <span key={i} data-overlay-meta>{x}</span>)}</div>
        </div>
      </div>
    </div>
    {action}
    <div className="lc-bar">
      <Button size="sm" icon="swap" onClick={() => onFacing(facing === 'user' ? 'environment' : 'user')} disabled={recording} data-camera-flip>{facing === 'user' ? t('Back camera') : t('Front camera')}</Button>
      <Button size="sm" icon="camera" variant={armed || recording ? 'primary' : 'tinted'} aria-pressed={armed || recording} onClick={tapRecord} disabled={!cameraOn} data-record={recording ? 'recording' : armed ? 'armed' : 'off'}>
        {recording ? t('Stop recording') : armed ? t('Records this set') : t('Record')}
      </Button>
      <Button size="sm" icon="xmark" onClick={onClose} data-camera-off>{t('Camera off')}</Button>
    </div>
    <p className="sub lc-note" data-camera-note>{note || (audio ? t('With sound, “stop” said aloud may not be heard while it records. The STOP button always stops.') : t('Videos stay on this device. Nothing is uploaded.'))}</p>
  </div>
}

const LC_CSS = `
.lc { margin: 0 0 12px; }
.lc-stage { position: relative; height: 46vh; min-height: 240px; border-radius: 18px; overflow: hidden; background: #000; color: #fff; }
.lc-video { position: absolute; inset: 0; width: 100%; height: 100%; object-fit: cover; }
.lc-mirror { transform: scaleX(-1); }
.lc-msg { position: absolute; inset: 0; display: flex; flex-direction: column; gap: 10px; align-items: center; justify-content: center; text-align: center; padding: 20px; font-size: 17px; opacity: .85; }
.lc-over { position: absolute; inset: 0; display: flex; flex-direction: column; justify-content: space-between; pointer-events: none; text-shadow: 0 1px 3px rgba(0,0,0,.8); }
.lc-over .btn { pointer-events: auto; }
.lc-top { display: flex; justify-content: space-between; padding: 10px 12px; }
.lc-who { font-size: 22px; font-weight: 800; }
.lc-where { font-size: 22px; font-weight: 800; line-height: 1.2; overflow-wrap: anywhere; }
.lc-rec { background: #ff3b30; color: #fff; border-radius: 8px; padding: 2px 8px; font-weight: 800; font-size: 14px; text-shadow: none; }
.lc-bottom { padding: 10px 14px 12px; background: linear-gradient(transparent, rgba(0,0,0,.65)); }
.lc-count { display: flex; align-items: baseline; gap: 8px; font-variant-numeric: tabular-nums; }
.lc-count b { font-size: 84px; line-height: 1; font-weight: 900; }
.lc-of { font-size: 28px; opacity: .8; }
.lc-time { margin-left: auto; font-size: 28px; font-weight: 700; color: #fff; }
.lc-line { font-size: 20px; font-weight: 700; color: #fff; }
.lc-cue { font-size: 40px; font-weight: 900; color: #30d158; text-shadow: 0 2px 8px rgba(0,0,0,.6); }
.lc-heart { font-size: 40px; font-weight: 900; line-height: 1.1; font-variant-numeric: tabular-nums; }
.lc-heart-last { font-size: 16px; color: #fff; opacity: .8; }
.lc-meta { display: flex; gap: 12px; font-size: 18px; color: #fff; opacity: .9; }
.lc-bar { display: flex; flex-wrap: wrap; gap: 8px; margin-top: 8px; }
.lc-bar .btn { min-height: 44px; }
.lc-note { margin: 6px 2px 0; }
`
