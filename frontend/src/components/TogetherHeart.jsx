// "Share my heart rate" (owner, 2026-12-18; docs/dev/partner-session.md, "A studio joiner's heart
// rate"): someone let in to a live session in the studio, on their OWN iPhone, may share their heart
// rate, so when it is their turn on the host's machine the TV and the board show "♥ 142" beside their
// count, their sets carry the bpm and zone, and their heart points count on the leaderboard.
//
// Off by default, one tap, remembered on this device per person. With it on, this phone measures the
// way it already does for a workout (lib/phone-workout.js: its own workout session with heart-rate
// AirPods, or the Apple Watch app taking the workout and sending its live reading): both run for a
// workout in progress, so a studio joiner without one gets an empty one, "Live session", that carries
// the measuring. Their sets are saved into their history by the host's phone, one workout per set,
// and Apple Health gets those the way it gets any workout in their history, so the carrier is
// DISCARDED when sharing stops (nothing saved, no second workout in the app or in Apple Health),
// unless they logged something of their own into it meanwhile: then it stays for their own Finish.
//
// It sends the reading about every 5 s while the app is open, only while they are let in to the
// studio of a live session, and stops for good on the server's "ended", "no-session" or "not-yours".
// The zone is worked out here from their own birth year, which never leaves the phone.
//
// DISPLAY ONLY. Imports nothing from lib/vitruvian (gate.test.js) and reaches no machine.
import { useEffect, useState } from 'react'
import { t } from '../lib/i18n.js'
import { api } from '../lib/api.js'
import { MOBILE, nativePlatform } from '../lib/mobile.js'
import { useStore } from '../store/useStore.js'
import { Switch } from './ui.jsx'
import { liveHeartRate, onLiveHeartRate } from '../lib/phone-workout.js'
import { hrZone } from '../lib/live-tiles.js'
import { markDiscarded } from '../lib/watch-sync.js'
import { doneRows } from '../lib/trainer-session.ts'
import { togetherApi, heartToSend, heartStops, HEART_SHARE_MS, HEART_SHARE_KEY, JOINED_KEY } from '../lib/together.ts'

const CHANGED = 'mjh-together-heart'
export const readHeartShare = uid => { try { return localStorage.getItem(`${HEART_SHARE_KEY}:${uid}`) === '1' } catch { return false } }
export function writeHeartShare(uid, on) {
  try { if (on) localStorage.setItem(`${HEART_SHARE_KEY}:${uid}`, '1'); else localStorage.removeItem(`${HEART_SHARE_KEY}:${uid}`) } catch { /* this visit only */ }
  try { window.dispatchEvent(new Event(CHANGED)) } catch { /* no window */ }
}
/** The studio session this person joined on this device (TogetherJoin / useTogether keep it), or null. */
const studioSid = uid => {
  try {
    const j = JSON.parse(localStorage.getItem(`${JOINED_KEY}:${uid}`) || 'null')
    return j && typeof j.id === 'string' && j.where === 'studio' && j.role !== 'host' ? j.id : null
  } catch { return null }
}

/** Only the iPhone app measures a heart rate this way (Apple Watch, heart-rate AirPods). */
export function useHeartShareAvailable() {
  const [ok, setOk] = useState(false)
  useEffect(() => {
    let live = true
    if (MOBILE) nativePlatform().then(p => { if (live) setOk(p === 'ios') }, () => {})
    return () => { live = false }
  }, [])
  return ok
}

/** The switch on the joined screen, with what it means. Nothing on the web or Android. */
export function HeartShareToggle({ meId }) {
  const available = useHeartShareAvailable()
  const [on, setOn] = useState(() => readHeartShare(meId))
  const [hr, setHr] = useState(() => liveHeartRate())
  useEffect(() => {
    const off = onLiveHeartRate(() => setHr(liveHeartRate()))
    const iv = setInterval(() => setHr(liveHeartRate()), HEART_SHARE_MS)
    return () => { off(); clearInterval(iv) }
  }, [])
  if (!available) return null
  const flip = v => { writeHeartShare(meId, v); setOn(v) }
  return <div className="lrow" data-heart-share={on ? 'on' : 'off'} style={{ display: 'flex', alignItems: 'center', gap: 12, margin: '12px 0' }}>
    <div style={{ flex: 1 }}>
      <div className="lrow-t" style={{ fontWeight: 700 }}>{t('Share my heart rate')}</div>
      <div className="sub" data-heart-consent>{t('Everyone in this session sees your heart rate, on the studio TV, the board and their phones.')}</div>
      {on && <div className="sub" data-heart-now>{hr ? `♥ ${hr.bpm}` : t('Keep this app open, with your Apple Watch or heart-rate AirPods on.')}</div>}
    </div>
    <Switch checked={on} onChange={flip} aria-label={t('Share my heart rate')} />
  </div>
}

/**
 * The sharing itself, one `tick()` every HEART_SHARE_MS (useHeartShare below). Everything it needs
 * is handed in, for the tests: `tg` (togetherApi), `store` (useStore), `reading()` (liveHeartRate),
 * `discard(wid)` (watch-sync markDiscarded), `visible()`.
 */
export function createHeartShare({ meId, tg, store, reading = liveHeartRate, discard = markDiscarded, visible = () => document.visibilityState === 'visible', now = () => Date.now() }) {
  let busy = false
  const dead = new Set()       // sessions that said they are over for this person
  const inStudio = new Set()   // sessions where the server let this person in to the studio
  let sharing = null           // the session a reading last went to (taken back when it stops)
  let askedAt = -Infinity
  let heardAt = -Infinity      // the server last said they are in (a reading taken, or the session asked)

  const update = fn => store.getState().update(fn)
  const startCarrier = sid => {
    if (store.getState().S?.active) return
    const at = now()
    const id = `hs_${at.toString(36)}_${Math.random().toString(36).slice(2, 8)}`
    const d = new Date(at)
    const day = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
    update(st => { if (!st.active) st.active = { id, d: day, start: at, routineIds: [], name: t('Live session'), bw: null, cur: 0, entries: [], workoutView: st.workoutView || 'cards', heartShare: sid } })
  }
  const endCarrier = () => {
    const A = store.getState().S?.active
    if (!A?.heartShare) return
    // Something of their own logged into it meanwhile: it stays for their own Finish.
    if (doneRows(A) > 0) { update(st => { if (st.active?.id === A.id) delete st.active.heartShare }); return }
    try { discard(A.id) } catch { /* no watch */ }
    update(st => { if (st.active?.id === A.id) st.active = null })
  }
  const stop = () => {
    endCarrier()
    if (sharing) { const sid = sharing; sharing = null; Promise.resolve(tg.heart(sid, null)).catch(() => {}) }
  }

  const tick = async () => {
    if (busy) return
    const sid = studioSid(meId)
    if (!sid || dead.has(sid) || !readHeartShare(meId)) { stop(); return }
    busy = true
    try {
      // Let in yet? Asked of the session itself, at most every 15 s, until it says so.
      if (!inStudio.has(sid)) {
        if (now() - askedAt < 15000) return
        askedAt = now()
        const s = await Promise.resolve(tg.get(sid)).catch(e => { if (heartStops(e)) dead.add(sid); return null })
        if (s?.ended) dead.add(sid)
        if (s?.role === 'studio' && !s.ended) { inStudio.add(sid); heardAt = now() }
        if (!inStudio.has(sid)) { if (dead.has(sid)) stop(); return }
      } else if (now() - heardAt > 30000) {
        // Nothing sent for a while (no reading, the app was away): still in? A session that ended
        // meanwhile must not leave the carrier and the watch's workout running.
        heardAt = now()
        const s = await Promise.resolve(tg.get(sid)).catch(e => { if (heartStops(e)) dead.add(sid); return null })
        if (s?.ended) dead.add(sid)
        if (dead.has(sid)) { stop(); return }
        if (s && s.role !== 'studio') { inStudio.delete(sid); return }
      }
      startCarrier(sid)
      if (!visible()) return
      const S = store.getState().S
      const h = heartToSend(reading(), now(), bpm => hrZone(bpm, S))
      if (!h) return
      try { await tg.heart(sid, h); sharing = sid; heardAt = now() } catch (e) {
        if (heartStops(e)) { dead.add(sid); stop() } else if (e?.data?.code === 'waiting') inStudio.delete(sid)
      }
    } finally { busy = false }
  }
  return { tick }
}

/**
 * Runs once in the app (App.jsx), signed in: does nothing until this person has a studio session
 * joined on this device and "Share my heart rate" on. The iPhone app only.
 */
export function useHeartShare(meId) {
  useEffect(() => {
    if (!MOBILE || !meId) return undefined
    const share = createHeartShare({ meId, tg: togetherApi(api), store: useStore })
    const run = () => { void share.tick() }
    const iv = setInterval(run, HEART_SHARE_MS)
    window.addEventListener(CHANGED, run)
    document.addEventListener('visibilitychange', run)
    run()
    return () => { clearInterval(iv); window.removeEventListener(CHANGED, run); document.removeEventListener('visibilitychange', run) }
  }, [meId])
}

/** Mounted once in App.jsx. */
export function HeartShareRunner({ meId }) {
  useHeartShare(meId)
  return null
}
