// The Vitruvian machine, as a React hook shared by the trainer screen (views/VitruvianTrainer.jsx)
// and the machine panel inside a workout (components/VitruvianWorkoutPanel.jsx). docs/dev/vitruvian.md.
//
// It holds the link, the session, the countdown and the safety wiring, and nothing about who a set
// is filed for: the caller gets the finished set through onFinished and files it itself. It imports
// the control door, control.ts, and nothing else from the folder (gate.test.js); it is the one file
// outside lib/vitruvian that may start a set.
//
// The rules it carries, the same on every screen that uses it:
// - Nothing loads until a Start tap: the plan is checked against every limit (trainerPlan, then the
//   session's prepareSet), then a cancellable 3-2-1; only its end confirms and sends. A voice
//   "start set" (a setting, off by default) runs the same checks and sends at once with a "Go".
// - STOP (stop()) cancels a countdown and sends the release whatever the state. While keys are
//   captured, the space bar and Escape stop too (keydown captured, space never clicks a focused
//   button while loaded).
// - The screen left, or the page hidden: a set or a countdown stops at once (the release), and the
//   link is KEPT (owner, 2026-12-12: "stay connected until I tap Disconnect"; lib/vitruvian-kept.js).
//   It is let go on Disconnect, 10 minutes hidden, the app closed, or signing out. The
//   next screen adopts it idle: nothing resumes. Nothing ever reconnects by itself.
// - The one-time safety notes (SafetyNotes below) come before the first Connect: connect() refuses
//   until "I understand" was tapped on this device or on the synced profile.
// - The server never ends a set or the link (owner, 2026-12-12: the trainer is open to everyone). On
//   a paired account /api/me is asked again every 30 s and when the page comes back only to move what
//   the pass allows for others (coach mode, logging for people in a live session): a changed answer
//   calls onRoleChange. An unpaired phone is never asked (control.ts gateCheck).
// - Auto's "Lift to start" (watchForLift, the trainer screen only): an idle handle watch over the
//   samples the link polls anyway. It sends nothing; on a grab (lib/vitruvian/grab.ts) the caller
//   runs start() with no 3-2-1, so the plan checks run then. STOP, space, Escape, the page hidden,
//   a disconnect and leaving the screen end it, and it never comes back by itself.
import { useEffect, useReducer, useRef, useState } from 'react'
import { api } from '../lib/api.js'
import { t } from '../lib/i18n.js'
import { useWakeLock } from '../lib/wakelock.js'
import { beep, unlock } from '../lib/sound.js'
import { speak, voiceOpts, speechLang, voiceSpeaks } from '../lib/speech.js'
import { MOBILE } from '../lib/mobile.js'
import { countParts } from '../lib/lift-camera.ts'
import { keptSlots, keptChanged, forgetVitruvian } from '../lib/vitruvian-kept.js'
import { useStore } from '../store/useStore.js'
import { Button, Section, Segmented } from './ui.jsx'
import {
  repEvents, toneFor, phraseFor, startPhrase, repSoundsOf, countAtOf, FINISH_TONES, FINISH_PHRASE, FORM_CHECK_TONES, WARMUP_REPS,
  earlyPhraseFor, earlyToneFor, CoachCues, COACH, COACH_PHRASES, coachCuesOf, slotCues, cleanVitruvianSettings, numberQueues,
  controlGate, gateCheck, openControlLink, createTrainerSession, trainerPlan, bindKeptLifecycle,
  loadTrainerSettings, recordLoadedSet, MAX_KG_PER_CABLE, vitruvianEnabled, bluetoothAvailable, capInUnit,
  safetyAccepted, rememberSafety,
  createCableTracker, BAR_COLORS, createGrabDetector,
  restView, restChipText, readQuickRest, writeQuickRest, QUICK_REST_CHOICES, QUICK_REST_UP_TONES,
} from '../lib/vitruvian/control.ts'

// Quick's rest timer (components/QuickRest.jsx) reaches lib/vitruvian through this file, the one
// boundary components may use (gate.test.js): display and sound helpers only, nothing that sends.
export { restView, restChipText, readQuickRest, writeQuickRest, QUICK_REST_CHOICES, QUICK_REST_UP_TONES }

const GATE_RECHECK_MS = 30_000
/** The release (protocol.ts releaseFrame): STOP's frame when there is no session to send it. */
const RELEASE = Uint8Array.of(0x0a, 0x00, 0x00, 0x00)
const COUNTDOWN_FROM = 3
/** The most samples a set's trace keeps (a 3-minute set polled every 100 ms is 1,800). */
const TRACE_MAX = 4000
export const fmtKg = v => (Math.round(v * 10) / 10).toString()
const pct = f => (typeof f === 'number' ? Math.round(f * 100) : null)

// ---------------------------------------------------------------------------------------------
// Rep sounds (lib/vitruvian/rep-cues.ts): Off, Tones or Voice, from the synced profile. Tones are
// Web Audio, which the iPhone app keeps 'ambient' (lib/sound.js): it mixes with music and never
// stops it, and keeps to the ring/silent switch. Voice is speak() (lib/speech.js): the phone's own
// voice in the apps (native, music turned down for a moment, then back), speechSynthesis on the web.

/** Speaks in English when the browser lists voices and none speaks the app's language. */
function englishOnly() {
  if (MOBILE) return false
  try {
    const synth = typeof window !== 'undefined' ? window.speechSynthesis : null
    const voices = synth?.getVoices?.() || []
    return voices.length > 0 && !voices.some(v => voiceSpeaks(v.lang, speechLang()))
  } catch { return false }
}
export function sayCue(p, queue = false) {
  try {
    const S = useStore.getState().S
    const en = englishOnly()
    const args = p.args || []
    const text = 'n' in p ? String(p.n) : en ? args.reduce((s, a, i) => s.replaceAll(`{${i}}`, String(a)), p.text) : t(p.text, ...args)
    void speak(text, { ...voiceOpts(S), queue, ...(en ? { lang: 'en-US' } : {}) })
  } catch { /* a cue never gets in the way of a set */ }
}
export const playTones = tones => { for (const [f, d, w, peak] of tones) beep(true, f, d, w, peak) }
const soundsNow = () => { try { return repSoundsOf(useStore.getState().S) } catch { return 'off' } }
/** Set ends that get the finish sound (the safety stops have their own alarm). `rest`: an open set's end. */
const FINISH_REASONS = new Set(['complete', 'user', 'stall', 'rest'])
/**
 * Whether a hardware keyboard is likely, so the STOP bar may name its keys ("Space or Esc"): a
 * browser with a fine pointer, never the phone apps. The keys work everywhere either way.
 */
export function keyboardLikely() {
  if (MOBILE) return false
  try {
    if (typeof window === 'undefined') return false
    // Never on a touch screen (an iPad with a trackpad answers `pointer: fine` too).
    if ((window.navigator?.maxTouchPoints ?? 0) > 0) return false
    if (window.matchMedia?.('(any-pointer: coarse)').matches) return false
    return !!window.matchMedia?.('(pointer: fine)').matches
  } catch { return false }
}

/** The STOP button's key hint, only where a keyboard is likely. */
export function StopKeys() {
  return keyboardLikely() ? <span className="vt-stop-k">{t('Space or Esc')}</span> : null
}

/** How long after a STOP on touch the click that follows is swallowed (it may land on what opened under the finger). */
const STOP_CLICK_SWALLOW_MS = 700

/**
 * The STOP button, on every screen. It acts on pointerdown (the finger landing), not on the click
 * that follows: no wait for the finger to lift, and no tap lost to a scroll the page was still
 * doing. The click after it is swallowed; a click with no pointerdown (keyboard, assistive tech)
 * stops as before. `data-stop-button` keeps the edge swipe-back from claiming the touch.
 */
export function StopButton({ onStop, className = 'vt-stop', ...rest }) {
  const lastDown = useRef(0)
  const unswallow = useRef(null)
  useEffect(() => () => unswallow.current?.(), [])
  const down = e => {
    if (e.button !== undefined && e.button !== 0) return
    lastDown.current = Date.now()
    onStop()
    if (typeof window === 'undefined') return
    // The one click that follows this touch, wherever it lands, does nothing.
    unswallow.current?.()
    // A touch that ends without a click (cancelled, or a new touch) ends the watch: the next tap is never eaten.
    let timer = null
    const off = () => {
      clearTimeout(timer)
      window.removeEventListener('click', swallow, true)
      window.removeEventListener('pointercancel', off, true)
      window.removeEventListener('pointerdown', other, true)
      if (unswallow.current === off) unswallow.current = null
    }
    const swallow = ev => { ev.preventDefault(); ev.stopPropagation(); off() }
    const other = ev => { if (ev.pointerId !== e.pointerId || ev.timeStamp !== e.timeStamp) off() }
    window.addEventListener('click', swallow, true)
    window.addEventListener('pointercancel', off, true)
    // added after this event's own dispatch, so only a later pointerdown reaches it
    setTimeout(() => { if (unswallow.current === off) window.addEventListener('pointerdown', other, true) }, 0)
    timer = setTimeout(off, STOP_CLICK_SWALLOW_MS)
    unswallow.current = off
  }
  const click = () => { if (Date.now() - lastDown.current > STOP_CLICK_SWALLOW_MS) onStop() }
  return <button type="button" className={className} data-stop-button onPointerDown={down} onClick={click} {...rest}>{t('STOP')}<StopKeys /></button>
}

/**
 * The live count, completed reps from 0: "Form check 0/3" through "3/3" during the calibration reps,
 * then "Reps 0/10" through "10/10" (an open set: "Reps 7", no target). The big number is the count
 * of the phase the lifter is in. `numAttr`: the data attribute on the number (each screen's own).
 * The words come from lib/lift-camera.ts countParts, which the camera overlay and the TV use too.
 */
export function RepCounter({ count, warmupTarget, numAttr }) {
  const c = countParts(count, warmupTarget)
  return <>
    <div className="vt-reps" aria-live="polite" data-rep-target={c.target ?? 'open'}>
      <span className="vt-reps-n" {...{ [numAttr || 'data-reps']: true }}>{c.big}</span>
      {c.of !== null && <span className="vt-reps-of">/ {c.of}</span>}
    </div>
    {/* One line: the form check while calibrating, then the reps only (build 15 kept "Form check 3/3"
        on beside the reps for the whole set: "It says form check the whole time"). */}
    <div className="sub vt-center vt-count-line" data-count-line>
      {c.reps === null ? <span data-form-check>{c.formCheck}</span> : <b data-rep-count>{c.reps}</b>}
    </div>
  </>
}

// ---------------------------------------------------------------------------------------------
// Coaching cues on screen (lib/vitruvian/coach-cues.ts): the word flashed, the setting, the
// per-exercise switch. They only speak and flash; nothing here touches a set.

/** The word flashed big on the lift view (the camera overlay and the TV get it as `cue`). */
export function CoachFlash({ flash }) {
  if (!flash?.text) return null
  return <div key={flash.key} className="vt-coach-flash" role="status" aria-live="assertive" data-coach-flash>
    <style>{COACH_CSS}</style>{flash.text}
  </div>
}
const COACH_CSS = `
.vt-coach-flash { text-align: center; font-size: 34px; font-weight: 800; letter-spacing: .5px; color: #30d158; margin: 4px 0 2px; animation: vt-coach-in .18s ease-out; }
@keyframes vt-coach-in { from { transform: scale(.85); opacity: 0 } to { transform: none; opacity: 1 } }
`
const coachOptions = () => [{ value: 'on', label: t('On') }, { value: 'up', label: t('Up! only') }, { value: 'off', label: t('Off') }]

/** The trainer's setting: the default for every exercise (S.vitCoachCues, synced like the rep sounds). */
export function CoachCuesSetting() {
  const S = useStore(s => s.S)
  const update = useStore(s => s.update)
  return <Section title={t('Coaching cues')} footer={t('During the working reps, measured against your form check reps: “Up!” at the bottom, “Too deep”, “A little lower”, “Slow that down”, and now and then “Good”. Spoken when the rep sounds are Voice, and always shown on screen. They never stop or change a set.')}>
    <div className="vt-pad" data-coach-cues-setting>
      <Segmented options={coachOptions()} value={coachCuesOf(S)} onChange={v => update(st => { st.vitCoachCues = v })} />
    </div>
  </Section>
}

/**
 * One exercise's own switch, saved on its routine slot (`vitruvian.cues`, the shared shape). Shown
 * only for a slot that carries machine settings; "Like the setting" takes the field away.
 */
export function CoachCuesSlot({ routineId, slot, exId }) {
  const routines = useStore(s => s.S.routines)
  const update = useStore(s => s.update)
  const e = (routines || []).find(r => r?.id === routineId)?.ex?.[slot]
  if (!e || String(e.id) !== String(exId) || !cleanVitruvianSettings(e.vitruvian)) return null
  const value = slotCues(e.vitruvian.cues) ?? 'default'
  const set = v => update(st => {
    const x = (st.routines || []).find(r => r?.id === routineId)?.ex?.[slot]
    if (!x || String(x.id) !== String(exId) || !x.vitruvian) return
    if (v === 'default') delete x.vitruvian.cues
    else x.vitruvian.cues = v
  })
  return <Section title={t('Coaching cues for this exercise')}>
    <div className="vt-pad" data-coach-cues-slot>
      <Segmented options={[{ value: 'default', label: t('Default') }, ...coachOptions()]} value={value} onChange={set} />
    </div>
  </Section>
}

/**
 * The gate's pass, made once on mount: the build flag and Bluetooth (open to everyone since
 * 2026-12-12). A paired account's fresh /api/me only says what the pass allows for others; with no
 * account (an unpaired phone, a guest) the server is not asked at all.
 */
export function useVitruvianPass(enabled = true) {
  const [pass, setPass] = useState(null)
  useEffect(() => {
    if (!enabled || !vitruvianEnabled() || !bluetoothAvailable()) return
    let live = true
    const account = !!useStore.getState().user
    controlGate(account ? () => api('/api/me') : null).then(p => { if (live) setPass(p) }, () => {})
    return () => { live = false }
  }, [enabled])
  return [pass, setPass]
}

/** Whether the one-time safety notes were accepted (this device, or the synced profile), and accept(). */
export function useVitruvianSafety() {
  const at = useStore(s => s.S?.vitSafetyAt)
  const [, redraw] = useReducer(x => x + 1, 0)
  const accepted = safetyAccepted({ vitSafetyAt: at })
  const accept = () => {
    rememberSafety()
    try { useStore.getState().update(st => { st.vitSafetyAt = Date.now() }) } catch { /* kept on the device */ }
    redraw()
  }
  return [accepted, accept]
}

/**
 * The one-time safety notes (owner, 2026-12-12), before the first Connect: on the trainer screen as
 * the page, in a workout's machine panel as its card. `compact`: the panel's card.
 */
export function SafetyNotes({ onAccept, compact = false }) {
  return <div className={compact ? 'vt-safety vt-safety-compact' : 'vt-safety'} data-vitruvian-safety style={{ padding: compact ? 12 : 16, maxWidth: 560, margin: compact ? 0 : '0 auto' }}>
    <h2 style={{ fontSize: compact ? 17 : 22, margin: '0 0 10px' }}>{t('Before you connect')}</h2>
    <ul style={{ paddingInlineStart: 20, margin: '0 0 12px', lineHeight: 1.45 }}>
      <li>{t('Start light.')}</li>
      <li>{t('STOP is the red button, Space or Esc, or say “stop” if voice is on. The machine also lets go if you hold still.')}</li>
      <li>{t('Leaving the screen releases the weight.')}</li>
      <li>{t('Keep clear of the cables and check the anchor before each set.')}</li>
    </ul>
    <p className="sub" style={{ margin: '0 0 14px' }}>{t('MJH Training isn’t made by or affiliated with Vitruvian. Use at your own risk.')}</p>
    <Button variant="primary" style={{ width: '100%' }} onClick={onAccept} data-vitruvian-safety-ok>{t('I understand')}</Button>
  </div>
}

/**
 * The cable bars (owner, 2026-12-11: "so you know to stay within the safety reps"): a thin bar on
 * each side, left cable left, right cable right, filled from the bottom with how far it is out; the
 * form check's range shaded as a band, ticks at its ends once learned; neutral inside it, green at
 * the top, amber outside. Drawn from the machine hook's `cables` by writing styles at most once an
 * animation frame: no React render per reading. `className` places them (the lift view, the camera).
 */
export function CableBars({ cables, className = '' }) {
  const refs = { a: useRef(null), b: useRef(null) }
  const box = useRef(null)
  useEffect(() => {
    if (!cables) return undefined
    let frame = null
    const raf = typeof requestAnimationFrame === 'function' ? requestAnimationFrame : f => setTimeout(f, 16)
    const caf = typeof cancelAnimationFrame === 'function' ? cancelAnimationFrame : clearTimeout
    const draw = () => {
      frame = null
      const v = cables.get()
      if (box.current) {
        box.current.dataset.calibrated = v?.calibrated ? 'yes' : 'no'
        box.current.dataset.rangeSource = v ? v.source : ''
      }
      for (const k of ['a', 'b']) {
        const el = refs[k].current
        if (!el) continue
        const s = v?.[k]
        const fill = el.querySelector('[data-fill]'), bandEl = el.querySelector('[data-band]')
        const pct = x => `${Math.round((x ?? 0) * 1000) / 10}%`
        fill.style.height = pct(s?.f ?? 0)
        fill.style.background = BAR_COLORS[s?.tone ?? 'neutral']
        el.dataset.tone = s?.tone ?? 'neutral'
        el.dataset.f = String(s?.f ?? 0)
        if (s && s.lo !== null && s.hi !== null) {
          bandEl.hidden = false
          bandEl.style.bottom = pct(s.lo)
          bandEl.style.height = pct(Math.max(0, s.hi - s.lo))
          bandEl.dataset.ticks = v.calibrated ? 'yes' : 'no'
        } else { bandEl.hidden = true }
      }
    }
    draw()
    const off = cables.subscribe(() => { if (frame === null) frame = raf(draw) })
    return () => { off(); if (frame !== null) caf(frame) }
  }, [cables])
  const bar = k => <div ref={refs[k]} className={`vt-cable vt-cable-${k}`} data-cable-bar={k} aria-hidden="true">
    <span className="vt-cable-band" data-band hidden />
    <span className="vt-cable-fill" data-fill />
  </div>
  return <div ref={box} className={'vt-cables ' + className} data-cable-bars>
    <style>{CABLE_CSS}</style>
    {bar('a')}{bar('b')}
  </div>
}
const CABLE_CSS = `
.vt-cables { position: absolute; inset: 0; pointer-events: none; z-index: 2; }
.vt-cable { position: absolute; top: 8px; bottom: 8px; width: 10px; border-radius: 5px; background: rgba(127,127,127,.22); overflow: visible; }
.vt-cable-a { left: 3px; }
.vt-cable-b { right: 3px; }
.vt-cable-fill { position: absolute; left: 0; right: 0; bottom: 0; border-radius: 5px; transition: height .08s linear; }
.vt-cable-band { position: absolute; left: -3px; right: -3px; background: rgba(48,209,88,.18); border-radius: 3px; }
.vt-cable-band[data-ticks="yes"] { border-top: 3px solid #fff; border-bottom: 3px solid #fff; box-shadow: 0 0 0 1px rgba(0,0,0,.35); }
`

export function RangeBar({ label, fraction }) {
  const p = pct(fraction)
  return <div className="vt-range" data-range={label}>
    <span className="vt-range-l">{label}</span>
    <span className="vt-range-track" role="meter" aria-label={label} aria-valuemin={0} aria-valuemax={100} aria-valuenow={p ?? undefined}>
      <span className="vt-range-fill" style={{ width: `${p ?? 0}%` }} />
    </span>
    <span className="vt-range-v">{p === null ? '–' : `${p}%`}</span>
  </div>
}

/**
 * The machine. `opts`:
 *   pass          the gate's pass (control.ts controlGate)
 *   onRoleChange() a paired account's re-check changed what the pass allows for others (never the set)
 *   onFinished(r) a set ended (session SetResult); the caller files it
 *   onCancelled() a set that was armed or starting did not run (STOP in the countdown, a drop, a refused start)
 *   captureKeys   whether space and Escape stop: true (always, the trainer screen), or 'loaded' (only
 *                 while the link is up or a countdown runs; otherwise the keys are the page's)
 *   exclusiveKeys whether those keys stop there too, so nothing else on the page also acts on them
 *   onStop()      STOP was pressed (button, space, Escape, voice): Auto's chain ends
 */
export function useVitruvianMachine({ pass, onRoleChange, onFinished, onCancelled, onStop, captureKeys = true, exclusiveKeys = false }) {
  // A link kept from an earlier screen is adopted as it is: connected and idle (lib/vitruvian-kept.js).
  const adopted = useRef(keptSlots.session && keptSlots.link?.connected ? { link: keptSlots.link, session: keptSlots.session, device: keptSlots.device } : null)
  const linkRef = useRef(adopted.current?.link ?? keptSlots.link ?? null)
  const sessionRef = useRef(adopted.current?.session ?? null)
  /** This screen's listeners on the session, taken off when it goes (the session stays). */
  const sessionOffs = useRef([])
  // The set's trace (owner, 2026-12-18, the Strength check, lib/strength-check.ts): every sample the
  // link already polls while a set runs, with the rep counts at that moment, handed to onFinished as
  // its second argument. It only listens: nothing here reaches the session or the link, and a
  // failure in it never gets in the way of a set. At most TRACE_MAX samples (a 3-minute set at 100 ms).
  const traceRef = useRef({ list: [], warmup: 0, working: 0 })
  const countdownRef = useRef(null)
  const cb = useRef({})
  cb.current = { onRoleChange, onFinished, onCancelled, onStop }
  /** Auto's "Lift to start" watch on now: { end(why) }, or null. */
  const liftWatch = useRef(null)
  const endLiftWatch = why => { const w = liftWatch.current; liftWatch.current = null; w?.end(why) }
  const [settings, setSettings] = useState(() => loadTrainerSettings())
  const [linkState, setLinkState] = useState(() => adopted.current ? 'connected' : 'idle')
  const [device, setDevice] = useState(() => adopted.current?.device || '')
  const [busy, setBusy] = useState(false)
  const [state, setState] = useState(() => adopted.current?.session.state || 'disconnected')
  const [alarm, setAlarm] = useState(null)
  const [countdown, setCountdown] = useState(null)
  const [count, setCount] = useState({ warmup: 0, working: 0, target: 0, source: 'position' })
  /** The calibration reps of the set running (`warmupReps` in the protocol): always 3, as the frame carries. */
  const [warmupTarget, setWarmupTarget] = useState(WARMUP_REPS)
  const [live, setLive] = useState(null)
  const [loadedKg, setLoadedKg] = useState(null)
  const [problem, setProblem] = useState('')
  // The cable bars (lib/vitruvian/cable-bars.ts): fed every sample, outside React state, so a
  // reading never draws the screen again; <CableBars> and the TV subscribe.
  const cableTracker = useRef(null)
  if (!cableTracker.current) cableTracker.current = createCableTracker()
  const cableFns = useRef(new Set())
  const cableNow = useRef(null)
  const cables = useRef({
    subscribe: fn => { cableFns.current.add(fn); return () => cableFns.current.delete(fn) },
    get: () => cableNow.current,
  }).current
  const tellCables = v => { cableNow.current = v; for (const fn of [...cableFns.current]) { try { fn(v) } catch { /* a bar never gets in the way */ } } }
  const connected = linkState === 'connected' && !!sessionRef.current
  const running = state === 'running' || state === 'starting'
  useWakeLock(connected)

  /** The most kg per cable anyone's set may carry: the protocol's maximum. No per-person caps. */
  const capFor = () => MAX_KG_PER_CABLE

  // ---------------------------------------------------------------------------------------------
  // STOP: first thing, from anywhere. Cancels a countdown; sends the release whatever the state.

  const stop = () => {
    endLiftWatch('stop')
    try { cb.current.onStop?.() } catch { /* the screen's own trouble */ }
    if (countdownRef.current) {
      clearInterval(countdownRef.current.timer); countdownRef.current = null; setCountdown(null)
      cb.current.onCancelled?.()
    }
    const s = sessionRef.current
    s?.cancelConfirmation()
    // The session's stop sends the release, or says loudly why it could not (not connected, no answer).
    // With no session but the link still up, the release goes straight down the link. With neither
    // (never connected, or after Disconnect) there is nothing loaded and nothing to say; a link that
    // dropped mid-set has already raised its own alarm.
    if (s) { void s.stop('user'); return }
    const link = linkRef.current
    if (link?.connected && link.writeUrgent) link.writeUrgent(RELEASE).catch(() => setAlarm({ kind: 'release-not-delivered' }))
  }
  const stopRef = useRef(stop)
  stopRef.current = stop
  const keysRef = useRef({ captureKeys, exclusiveKeys })
  keysRef.current = { captureKeys, exclusiveKeys }

  useEffect(() => {
    const typing = el => el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.isContentEditable)
    const capturing = () => keysRef.current.captureKeys === 'loaded'
      ? !!countdownRef.current || !!(sessionRef.current && linkRef.current?.connected)
      : !!keysRef.current.captureKeys
    const down = e => {
      if (!capturing()) return
      if (e.key !== ' ' && e.key !== 'Escape' && e.code !== 'Space') return
      // A held key repeats: one stop is enough (each repeat would send another release).
      if (e.repeat) { if (!typing(e.target)) e.preventDefault(); return }
      // Space on a focused button would click it on keyup: never while anything can be loaded.
      if (!typing(e.target) || countdownRef.current || sessionRef.current?.state === 'running') e.preventDefault()
      // In a workout the same keys tick a set or close the circuit player: here they only stop.
      if (keysRef.current.exclusiveKeys) e.stopPropagation()
      stopRef.current()
    }
    const up = e => {
      if (!capturing()) return
      if ((e.key === ' ' || e.code === 'Space') && !typing(e.target)) {
        e.preventDefault()
        if (keysRef.current.exclusiveKeys) e.stopPropagation()
      }
    }
    window.addEventListener('keydown', down, true)
    window.addEventListener('keyup', up, true)
    return () => { window.removeEventListener('keydown', down, true); window.removeEventListener('keyup', up, true) }
  }, [])

  // ---------------------------------------------------------------------------------------------
  // Connect, the session, leaving

  const dropSession = () => {
    endLiftWatch('disconnect')
    if (countdownRef.current) { clearInterval(countdownRef.current.timer); countdownRef.current = null }
    setCountdown(null)
    for (const off of sessionOffs.current.splice(0)) off()
    if (keptSlots.session && keptSlots.session === sessionRef.current) forgetVitruvian()
    sessionRef.current = null
    coachRef.current = null
    setState('disconnected')
    setLive(null)
    setLoadedKg(null)
    cb.current.onCancelled?.()
  }

  // The rep sounds of the set running: the last count heard, its warm-up and target.
  // `early`: the working reps whose "Two more" / "Last one" was already said at their top (below).
  const cueRef = useRef({ prev: null, warmup: 3, target: null, early: new Set() })
  const repCue = r => {
    const c = cueRef.current
    const prev = c.prev
    c.prev = r
    const mode = soundsNow()
    if (mode === 'off') return
    for (const e of repEvents(prev, r, c.warmup)) {
      const saidEarly = e.kind === 'rep' && c.early.has(e.n)
      if (mode === 'tones') { const tn = toneFor(e, saidEarly); if (tn) playTones(tn) }
      // A number right after a spoken coaching word (a machine count lands at the bottom, just after
      // "Up!") queues behind it instead of cutting it off; named cues always come at once.
      else { const p = phraseFor(e, c.target, saidEarly); if (p) { sayCue(p, 'n' in p && numberQueues(coachSaidAt.current, Date.now())); heardCount('n' in p ? 'number' : 'named') } }
    }
  }
  // Coaching cues (lib/vitruvian/coach-cues.ts, owner 2026-12-17): one engine per set, fed the
  // samples and counts the session already sends. It only speaks and flashes: nothing here reaches
  // the session or the link. The flash shows on the lift view, the camera and the TV (`coachFlash`).
  const coachRef = useRef(null)
  /** When a coaching word was last spoken (for numberQueues). */
  const coachSaidAt = useRef(null)
  const [coachFlash, setCoachFlash] = useState(null)
  const flashTimer = useRef(null)
  const flash = text => {
    if (flashTimer.current) clearTimeout(flashTimer.current)
    setCoachFlash(text ? { text, key: Date.now() } : null)
    flashTimer.current = text ? setTimeout(() => { flashTimer.current = null; setCoachFlash(null) }, COACH.FLASH_MS) : null
  }
  useEffect(() => () => { if (flashTimer.current) clearTimeout(flashTimer.current) }, [])
  const heardCount = kind => { try { coachRef.current?.heard(kind, Date.now()) } catch { /* never in the way */ } }
  const coachSample = smp => {
    const k = coachRef.current
    // Only while a set runs: never a word after STOP, a safety stop or the release.
    if (!k || !smp || sessionRef.current?.state !== 'running') return
    const at = Date.now()
    for (const e of k.sample(smp.positionA, smp.positionB, at)) {
      const mode = soundsNow()
      if (e.kind === 'top') {
        // "Two more" / "Last one" at the top of reps N-2 / N-1 (rep-cues.ts earlyPhraseFor).
        const c = cueRef.current
        if (c.early.has(e.counted + 1)) continue
        if (mode === 'voice') { const p = earlyPhraseFor(e.counted, c.target); if (p) { c.early.add(e.counted + 1); sayCue(p); heardCount('named') } }
        else if (mode === 'tones') { const tn = earlyToneFor(e.counted, c.target); if (tn) { c.early.add(e.counted + 1); playTones(tn) } }
      } else {
        flash(t(COACH_PHRASES[e.word]))
        if (e.speak && mode === 'voice') { sayCue({ text: COACH_PHRASES[e.word] }, true); coachSaidAt.current = at }
      }
    }
  }
  // The set just went out (owner, 2026-12-12, build 19): Voice says "Form check, 3" on every path (a
  // tap's 3-2-1 is silent, so nothing is said twice); the calibration reps then count down "2", "1"
  // and "Go!" starts the working count (repCue). Tones: a voice start or Auto's grab gets two soft
  // beeps to say the machine took it (a tap had its 3-2-1); the start tone comes where "Go!" falls.
  const startCue = (warmup, tapped) => {
    const mode = soundsNow()
    if (mode === 'voice') { const p = startPhrase(warmup); if (p) { sayCue(p); heardCount('named') } }
    else if (mode === 'tones' && !tapped) playTones(FORM_CHECK_TONES)
  }
  // "Done" and the finish sound: only once the set ended and the release reached the machine.
  const finishCue = r => {
    const mode = soundsNow()
    if (mode === 'off' || !FINISH_REASONS.has(r?.reason) || !r?.delivered) return
    if (mode === 'tones') playTones(FINISH_TONES)
    else sayCue({ text: FINISH_PHRASE })
  }

  const connect = async () => {
    if (busy || connected) return
    // The one-time safety notes first (the screens show them in place of Connect until accepted).
    if (!safetyAccepted(useStore.getState().S)) { setProblem(t('Read the safety notes first.')); return }
    setBusy(true)
    setProblem('')
    try {
      setSettings(loadTrainerSettings())
      if (!linkRef.current) {
        // The link's events go to whichever screen holds it now (keptSlots.handler), and a link that
        // drops with no screen is forgotten all the same.
        linkRef.current = openControlLink(pass, {
          onEvent: e => {
            if (e.kind === 'device') keptSlots.device = e.name
            if (e.kind === 'state' && e.state === 'disconnected' && !keptSlots.handler) forgetVitruvian()
            keptSlots.handler?.(e)
          },
        })
        keptSlots.link = linkRef.current
      }
      await linkRef.current.connect()
      const s = createTrainerSession(pass, linkRef.current)
      attach(s)
      sessionRef.current = s
      keptSlots.session = s
      keptSlots.unbindLife?.()
      keptSlots.unbindLife = bindKeptLifecycle(s, () => forgetVitruvian(), { onHidden: () => keptSlots.onHidden?.() })
      keptChanged()
      setState(s.state)
      setLinkState('connected')
      // workoutmachineappfree's connect sequence: 0A 00 00 00, 50 ms, the init preset.
      await s.initialize()
    } catch (e) {
      const msg = e?.message || String(e)
      // The machine takes one phone at a time: one that is someone else's does not show up here.
      setProblem(/no Vitruvian found/i.test(msg) ? t('No machine found. If it is connected to another phone, ask them to tap Disconnect.') : msg)
    } finally { setBusy(false) }
  }

  /** One sample of the set running into its trace: time seen, both cables' position and load, the counts. */
  const traceSample = smp => {
    if (!smp || sessionRef.current?.state !== 'running') return
    const tr = traceRef.current
    if (tr.list.length >= TRACE_MAX) return
    tr.list.push({ t: Date.now(), a: smp.positionA, b: smp.positionB, la: smp.loadA, lb: smp.loadB, wu: tr.warmup, w: tr.working })
  }

  /** This screen's listeners on a session (a new one, or one kept from an earlier screen). */
  function attach(s) {
    for (const off of sessionOffs.current.splice(0)) off()
    const offs = sessionOffs.current
    offs.push(s.on('state', st => {
      // A new set: its trace starts empty.
      if (st === 'starting') traceRef.current = { list: [], warmup: 0, working: 0 }
      setState(st)
    }))
    offs.push(s.on('alarm', a => setAlarm(a)))
    offs.push(s.on('reps', r => {
        try { coachRef.current?.reps(r) } catch { /* a cue never gets in the way of a set */ }
        traceRef.current.warmup = Number(r?.warmup) || 0
        traceRef.current.working = Number(r?.working) || 0
        setCount(r); repCue(r)
        // The form check is over: the bars' band is frozen (the machine's own range, when it fits).
        if (r.range) cableTracker.current.machineRange(r.range.top, r.range.bottom)
        if (r.warmup >= (cueRef.current.warmup ?? WARMUP_REPS)) { cableTracker.current.formCheckDone(); tellCables(cableTracker.current.view()) }
    }))
    offs.push(s.on('sample', smp => {
      if (smp) tellCables(cableTracker.current.sample(smp.positionA, smp.positionB))
      try { traceSample(smp) } catch { /* the trace never gets in the way of a set */ }
      try { coachSample(smp) } catch { /* a cue never gets in the way of a set */ }
    }))
    offs.push(s.on('live', l => { setLive(l); setLoadedKg(l.kgPerCable) }))
    offs.push(s.on('finished', r => {
      coachRef.current = null; coachSaidAt.current = null; flash(null); finishCue(r)
      const trace = traceRef.current.list
      traceRef.current = { list: [], warmup: 0, working: 0 }
      cb.current.onFinished?.(r, { trace })
    }))
  }

  /** Disconnect (a tap): the release, then the link really closed (the plugin cancels the
   *  connection), so the next phone can connect at once. Nothing reconnects by itself after it. */
  const disconnect = async () => {
    const s = sessionRef.current
    forgetVitruvian()
    if (s) await s.shutdown('user')
    else await linkRef.current?.disconnect()
    dropSession()
  }

  // This screen holds the kept link: its events, and the page hidden cancels a countdown here.
  const clearCountdown = () => { if (countdownRef.current) { clearInterval(countdownRef.current.timer); countdownRef.current = null } }
  const linkEvent = useRef(null)
  linkEvent.current = e => {
    if (e.kind === 'state') setLinkState(e.state)
    if (e.kind === 'device') setDevice(e.name)
    if (e.kind === 'state' && e.state === 'disconnected') dropSession()
  }
  useEffect(() => {
    const handler = e => linkEvent.current?.(e)
    const onHidden = () => {
      endLiftWatch('hidden')
      if (countdownRef.current) { clearCountdown(); setCountdown(null); cb.current.onCancelled?.() }
    }
    keptSlots.handler = handler
    keptSlots.onHidden = onHidden
    if (adopted.current && sessionRef.current) attach(sessionRef.current)
    // Leaving the screen: a countdown never fires, a set is stopped (the release), and the link
    // stays for the next screen (owner, 2026-12-12). Only this screen's listeners go.
    return () => {
      endLiftWatch('unmount')
      clearCountdown()
      const s = sessionRef.current
      if (s && (s.state === 'running' || s.state === 'starting')) void s.stop('user')
      for (const off of sessionOffs.current.splice(0)) off()
      if (keptSlots.handler === handler) keptSlots.handler = null
      if (keptSlots.onHidden === onHidden) keptSlots.onHidden = null
    }
  }, [])

  // What the pass allows for others, asked again on a paired account: every 30 s, and when the page
  // comes back. It never ends a set or the link (owner, 2026-12-12): the machine is driven from
  // here, the server only keeps the history. An unpaired phone is never asked.
  const [roleKey, bumpRole] = useReducer(x => x + 1, 0)
  useEffect(() => {
    let live = true
    const check = async () => {
      if (!useStore.getState().user) return
      let said = 'unknown'
      try { said = await gateCheck(pass, () => api('/api/me')) } catch { /* unknown: asked again later */ }
      if (said !== 'changed' || !live) return
      bumpRole()
      cb.current.onRoleChange?.()
    }
    const iv = setInterval(check, GATE_RECHECK_MS)
    const onVis = () => { if (document.visibilityState === 'visible') void check() }
    document.addEventListener('visibilitychange', onVis)
    return () => { live = false; clearInterval(iv); document.removeEventListener('visibilitychange', onVis) }
  }, [pass])

  // ---------------------------------------------------------------------------------------------
  // A set

  const canStart = !!sessionRef.current && connected && !running && !countdownRef.current

  /**
   * Start tapped: checks the plan against every limit, then a cancellable 3-2-1; only its end
   * confirms and sends. `lifter` {id, name}; `choice` {mode, reps, open, kgPerCable, echoLevel,
   * eccentricPct} (`open`: Just Lift with no rep target); `onArmed()` runs once the plan passed and
   * the countdown begins. `countdown: false` (a voice "start set" only): the same checks, then the
   * set is sent at once with a "Go" cue instead of the 3-2-1. True when the countdown (or set) began.
   */
  // `coach` { cues, tempo }: the exercise's own coaching switch ('on' | 'up' | 'off', null for the
  // setting) and its tempo ("3-1-1-0"), kept apart from `choice` (which is the plan the checks see).
  const start = ({ lifter, choice, onArmed, unit = 'kg', countdown: withCountdown = true, coach = null }) => {
    const s = sessionRef.current
    if (!s || !connected || running || countdownRef.current) return false
    setAlarm(null)
    // The calibration reps are not a setting: the machine always does 3, so every frame carries 3
    // (safety.ts MACHINE_WARMUP_REPS). Build 5 sent the owner's 1 and a 10-rep set let go after 8.
    const r = trainerPlan({ lifterId: lifter.id, lifterName: lifter.name, mode: choice.mode, reps: choice.reps, open: choice.open === true, kgPerCable: choice.kgPerCable, echoLevel: choice.echoLevel, eccentricPct: choice.eccentricPct })
    if (r.errors) {
      setProblem(unit === 'lb' ? t('That is over the limit for this set: {0} lb per cable.', capInUnit(capFor(lifter.id), 'lb'))
        : t('That is over the limit for this set: {0} kg per cable.', fmtKg(capFor(lifter.id))))
      return false
    }
    let c
    // Checked against every limit here, before a frame exists; nothing is sent yet.
    try { c = s.prepareSet(r.plan) } catch (e) { setProblem(e?.message || String(e)); return false }
    setProblem('')
    onArmed?.()
    // Inside the Start tap: the audio context starts here, so the rep sounds can play later (iOS).
    if (soundsNow() === 'tones') unlock(true)
    // The 3-2-1 must end on screen and on time: the link now outlives a hidden page, and iOS may
    // suspend the page before its visibilitychange runs, so a timer that fires late or hidden sends
    // nothing (owner, 2026-12-12, the kept link).
    const deadline = Date.now() + COUNTDOWN_FROM * 1000 + 1500
    const go = () => {
      if (withCountdown && (Date.now() > deadline || (typeof document !== 'undefined' && document.visibilityState === 'hidden'))) {
        setProblem(t('The set was cancelled.')); cb.current.onCancelled?.(); return
      }
      if (!s.confirm(c)) { setProblem(t('The set was cancelled.')); cb.current.onCancelled?.(); return }
      startCue(c.warmupReps ?? WARMUP_REPS, withCountdown)
      setCount({ warmup: 0, working: 0, target: c.reps, source: 'position' })
      cueRef.current = { prev: { warmup: 0, working: 0, target: c.reps }, warmup: c.warmupReps ?? WARMUP_REPS, target: c.reps, early: new Set() }
      try {
        coachRef.current = new CoachCues({ warmupTarget: c.warmupReps ?? WARMUP_REPS, target: c.reps ?? null, mode: coach?.cues ?? coachCuesOf(useStore.getState().S), tempo: coach?.tempo ?? null })
      } catch { coachRef.current = null }
      flash(null)
      setWarmupTarget(c.warmupReps ?? WARMUP_REPS)
      setLive(null)
      setLoadedKg(c.kgPerCable)
      cableTracker.current.reset()
      tellCables(null)
      s.startSet(c).then(() => {
        if (s.state === 'running') setSettings(recordLoadedSet(device, lifter.id))
      }, e => { setProblem(e?.message || String(e)); cb.current.onCancelled?.() })
    }
    // Voice "start set" (owner, 2026-12-11: "I don't think I need the countdown when I say start
    // set"): he is in position when he says it, so it starts now; the start cue ("Form check, 3", or
    // two soft beeps with Tones) says the machine took it. Every check above has run; only the 3-2-1
    // is skipped. A tap keeps its 3-2-1.
    if (!withCountdown) { go(); return true }
    let n = COUNTDOWN_FROM
    setCountdown(n)
    const timer = setInterval(() => {
      n--
      if (n > 0) { setCountdown(n); return }
      clearInterval(timer)
      countdownRef.current = null
      setCountdown(null)
      go()
    }, 1000)
    countdownRef.current = { timer }
    return true
  }

  /**
   * Auto's "Lift to start": watches the handles while idle (the session's idle handle watch, which
   * sends nothing) and calls `onGrab()` once they are picked up (grab.ts, against the bottom band
   * the last set learned). `onEnd(why)` when it ends any other way: STOP, a disconnect, the page
   * hidden, a set starting, the screen left. Returns the quiet way to end it. Never starts a set.
   */
  const watchForLift = ({ onGrab, onEnd, range }) => {
    const s = sessionRef.current
    endLiftWatch('replaced')
    if (!s || !connected || running || countdownRef.current) { onEnd?.('not-ready'); return () => {} }
    // `range`: the bottom band to use; left out, the last set's (null: learn where the handles settle).
    const det = createGrabDetector(range === undefined ? s.lastRange : range)
    let done = false
    let off = () => {}
    const mine = {
      end: why => { if (done) return; done = true; off(); onEnd?.(why) },
    }
    off = s.watchHandles({
      sample: (smp, at) => {
        if (done || det.update(smp.positionA, smp.positionB, at) !== 'grab') return
        done = true
        off()
        if (liftWatch.current === mine) liftWatch.current = null
        onGrab?.()
      },
      end: why => { if (liftWatch.current === mine) liftWatch.current = null; mine.end(why) },
    })
    if (!done) liftWatch.current = mine
    return () => { if (liftWatch.current === mine) liftWatch.current = null; if (!done) { done = true; off() } }
  }

  /** A weight change during the warm-up (the session allows +2.5 kg a step at most). */
  const changeLive = async next => {
    const s = sessionRef.current
    if (!s) return
    try { await s.changeWeight(next); setLoadedKg(next) } catch (e) { setProblem(e?.message || String(e)) }
  }

  const inWarmup = running && !!sessionRef.current?.inWarmup

  return {
    connected, linkState, device, busy, state, running, alarm, setAlarm, countdown, count, live, loadedKg, inWarmup, warmupTarget, coachFlash,
    problem, setProblem, settings, setSettings, capFor, canStart, cables,
    connect, disconnect, stop, start, changeLive, watchForLift, roleKey,
  }
}

/** The alarm line, worded the same on every screen. */
export function alarmText(alarm) {
  return alarm.kind === 'status-bit' ? t('The machine raised a warning. The set was stopped.')
    : alarm.kind === 'telemetry-lost' ? t('No readings from the machine. Stop sent.')
    : alarm.kind === 'release-not-delivered' ? t('The stop did not reach the machine. Press STOP again and check the machine by hand.')
    : alarm.kind === 'link-lost-during-set' ? t('The connection dropped during a set. Check the machine by hand before anyone lifts.')
    : t('The connection to the machine dropped.')
}
