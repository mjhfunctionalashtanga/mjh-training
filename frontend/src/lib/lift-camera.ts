// The camera mirror on the Vitruvian lift screen and the TV view (MJH Training fork,
// docs/dev/vitruvian.md "Camera mirror and the TV"). The parts that decide something, kept pure so
// they are tested without a camera: the counter's words (shared with RepCounter, so the screen, the
// overlay and the TV never say different things), the TV's state and its throttle, the heart rate
// with its zone colour, the recorder's format and the file name. Nothing here touches Bluetooth or
// a set: the camera only watches.
import { t } from './i18n.js'
import { heartNow, hrZone } from './live-tiles.js'
import type { TvTogether } from './together.ts'

// ---------------------------------------------------------------------------------------------
// The counter

export interface RepCount { warmup: number, working: number, target?: number | null }

/** The words of the live count, completed reps from 0 (components/VitruvianMachine.jsx RepCounter). */
export interface CountParts {
  calibrating: boolean
  /** The rep target, or null for an open set. */
  target: number | null
  /** The big number: the count of the phase the lifter is in. */
  big: number
  /** What the big number is out of, or null (an open set). */
  of: number | null
  /** "Form check 2/3" */
  formCheck: string
  /** "Reps 3/10", "Reps 7" (an open set); null while calibrating. */
  reps: string | null
  /** The one line an overlay shows: the form check while calibrating, else the reps. */
  line: string
}

export function countParts(count: RepCount, warmupTarget: number): CountParts {
  // A working rep counted ends the calibration, whatever the warm-up count says (build 15).
  const calibrating = count.warmup < warmupTarget && !(count.working > 0)
  const target = typeof count.target === 'number' && count.target > 0 ? count.target : null
  const formCheck = t('Form check {0}/{1}', calibrating ? Math.min(count.warmup, warmupTarget) : warmupTarget, warmupTarget)
  const reps = calibrating ? null : target !== null ? t('Reps {0}/{1}', count.working, target) : t('Reps {0}', count.working)
  return {
    calibrating,
    target,
    big: calibrating ? count.warmup : count.working,
    of: calibrating ? warmupTarget : target,
    formCheck,
    reps,
    line: reps ?? formCheck,
  }
}

/** The set's phase, for the colour: before it, the 3-2-1, the calibration reps, the working reps. */
export type LiftPhase = 'idle' | 'countdown' | 'calibrating' | 'working'
export function liftPhase(o: { running: boolean, countdown: number | null, calibrating: boolean }): LiftPhase {
  if (o.countdown !== null) return 'countdown'
  if (!o.running) return 'idle'
  return o.calibrating ? 'calibrating' : 'working'
}
export const PHASE_COLORS: Readonly<Record<LiftPhase, string>> = Object.freeze({
  idle: '#8e8e93',
  countdown: '#ff9f0a',
  calibrating: '#64d2ff',
  working: '#30d158',
})

/** "0:42", "12:05": the time in the set. */
export function fmtElapsed(ms: number): string {
  const s = Math.max(0, Math.floor((Number(ms) || 0) / 1000))
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`
}

// ---------------------------------------------------------------------------------------------
// Heart rate (owner, 2026-12-11): live-tiles.js heartNow and hrZone (age-based, the zones the
// widget and the watch use), nothing new about zones; only the colours are new here.

/** Zone 1 to 5: blue, green, yellow, orange, red. */
export const ZONE_COLORS: Readonly<Record<number, string>> = Object.freeze({
  1: '#0a84ff',
  2: '#30d158',
  3: '#ffd60a',
  4: '#ff9f0a',
  5: '#ff453a',
})

export interface HeartView {
  bpm: number
  /** true: the live reading (the iPhone's workout session, heart-rate headphones); false: the watch's last set. */
  live: boolean
  /** "♥ 142" live, "last set 138" otherwise. */
  text: string
  /** The zone (hrZone, live only), or null. */
  zone: number | null
  /** The zone's colour, live only; the last set is never tinted. */
  color: string | null
}

/**
 * What the overlay and the TV show of the heart: `A` the workout in progress (S.active), `live` the
 * phone session's reading (phone-workout.js liveHeartRate). Null when there is no source.
 */
export function heartView(A: unknown, live: unknown, S: unknown, now: number = Date.now()): HeartView | null {
  // live-tiles.js is untyped JavaScript (its `live = null` default reads as null-only).
  const h = (heartNow as (a: unknown, l: unknown) => { bpm: number, src: string } | null)(A, live)
  if (!h) return null
  if (h.src !== 'live') return { bpm: h.bpm, live: false, text: t('last set {0}', h.bpm), zone: null, color: null }
  const zone = (hrZone as (bpm: number, s: unknown, now: number) => number | null)(h.bpm, S, now)
  return { bpm: h.bpm, live: true, text: `♥ ${h.bpm}`, zone, color: zone ? ZONE_COLORS[zone] ?? null : null }
}

// ---------------------------------------------------------------------------------------------
// The TV (iPhone app, TrainerTVPlugin.swift)

export type TvRotation = 'off' | 'left' | 'right'
export const TV_ROTATIONS: readonly TvRotation[] = Object.freeze(['off', 'left', 'right'])
export const TV_ROTATION_KEY = 'mjh_vitruvian_tv_rotation_v1'
export function readTvRotation(store: Pick<Storage, 'getItem'> | null = globalThis.localStorage ?? null): TvRotation {
  try { const v = store?.getItem(TV_ROTATION_KEY); return v === 'left' || v === 'right' ? v : 'off' } catch { return 'off' }
}
export function writeTvRotation(v: TvRotation, store: Pick<Storage, 'setItem'> | null = globalThis.localStorage ?? null): void {
  try { store?.setItem(TV_ROTATION_KEY, TV_ROTATIONS.includes(v) ? v : 'off') } catch { /* for this visit */ }
}

/** Everything the TV draws. Plain strings and numbers: the native side decides nothing. */
export interface TvState {
  active: boolean
  camera: boolean
  facing: 'user' | 'environment'
  rotation: TvRotation
  big: string
  of: string
  line: string
  kg: string
  mode: string
  who: string
  phase: LiftPhase
  color: string
  /** When the running set started (epoch ms; the TV runs its own clock), or 0. */
  setStart: number
  heart: { text: string, color: string | null, live: boolean } | null
  /** Group circuit, between turns: who is where, one person a line ("Ann: Station 2 · Bench"); during the countdown and the set, where the run is ("A1 · Round 2 of 3 · Side 1 · Bench press", vitruvian/position-line.ts); or ''. */
  where?: string
  /** A coaching cue flashed for about a second during a set ("Up!", "Too deep"; vitruvian/coach-cues.ts), or ''. */
  cue?: string
  /** The cable bars during a set (vitruvian/cable-bars.ts cablesForTv), or null. Sent at most every 100 ms. */
  cables?: { a: TvCableBar, b: TvCableBar, calibrated: boolean } | null
  /**
   * A together session (lib/together.ts tvTogether, docs/dev/partner-session.md): whose turn, the
   * leaderboard between sets, and the multi-view slots (lifter, coach, people at home). Absent or
   * null without a session: the TV draws as before.
   */
  together?: TvTogether | null
  /**
   * The Up next card between sets (lib/up-next.ts, components/UpNextCard.jsx): the exercise, who and
   * which side, the machine's mode and weight ("Vitruvian · TUT · 20 kg per cable", machine
   * exercises only) with its line, the format and what it means, the cues, and the app's own still
   * (a relative path into the app's files, or ''). The rest is `big` / `line` / `color`. Null or
   * absent during a set: the TV draws the camera and the count as before.
   */
  upNext?: TvUpNext | null
  /**
   * The join card while setting up (owner 2026-12-18; components/JoinQrCard.jsx): "Scan to log your
   * sets", the live session's join link (the TV draws its QR), the code, who is in so far. Null
   * once training starts and between sets.
   */
  joinQr?: TvJoinQr | null
}
export interface TvJoinQr { title: string, code: string, link: string, names: string[] }
export interface TvUpNext { name: string, who: string, where: string, setup: string, explain: string, plan: string, format: string, cues: string[], image: string }
/** One TV cable bar: fractions of the bar (-1: no band yet) and the fill's colour. */
export interface TvCableBar { f: number, lo: number, hi: number, color: string }

/** Only these change with the heart rate; a change to anything else is pushed at once. */
const sameButHeart = (a: TvState, b: TvState): boolean => {
  for (const k of Object.keys(b) as (keyof TvState)[]) {
    if (k === 'heart') continue
    // The together part is rebuilt from each snapshot: the same words are the same state.
    if (k === 'together') { if (a.together !== b.together && JSON.stringify(a.together ?? null) !== JSON.stringify(b.together ?? null)) return false; continue }
    // The Up next card is rebuilt on every draw too.
    if (k === 'joinQr') { if (a.joinQr !== b.joinQr && JSON.stringify(a.joinQr ?? null) !== JSON.stringify(b.joinQr ?? null)) return false; continue }
    if (k === 'upNext') { if (a.upNext !== b.upNext && JSON.stringify(a.upNext ?? null) !== JSON.stringify(b.upNext ?? null)) return false; continue }
    if (a[k] !== b[k]) return false
  }
  return true
}
const sameHeart = (a: TvState['heart'], b: TvState['heart']): boolean =>
  a === b || (!!a && !!b && a.text === b.text && a.color === b.color && a.live === b.live)

export interface TvPusher {
  push(s: TvState): void
  /** Drops a waiting heart-rate push (the screen closing). */
  cancel(): void
}

/**
 * Sends the TV its state at rep events: a change to the count, the phase, the weight or the
 * settings goes at once; a change of the heart rate alone at most once per `heartMs` (the
 * newest one, on a trailing timer). Nothing that has not changed is sent again.
 */
export function createTvPusher(send: (s: TvState) => void, { heartMs = 1000, now = () => Date.now(), setTimer = setTimeout, clearTimer = clearTimeout } = {}): TvPusher {
  let last: TvState | null = null
  let lastAt = -Infinity
  let pending: TvState | null = null
  let timer: ReturnType<typeof setTimeout> | null = null
  const fire = (s: TvState) => {
    pending = null
    if (timer !== null) { clearTimer(timer); timer = null }
    last = s
    lastAt = now()
    try { send(s) } catch { /* the TV is an extra */ }
  }
  return {
    push(s) {
      if (last && sameButHeart(last, s)) {
        if (sameHeart(last.heart, s.heart)) { pending = null; if (timer !== null) { clearTimer(timer); timer = null } return }
        const wait = heartMs - (now() - lastAt)
        if (wait <= 0) { fire(s); return }
        pending = s
        if (timer === null) timer = setTimer(() => { timer = null; if (pending) fire(pending) }, wait)
        return
      }
      fire(s)
    },
    cancel() { pending = null; if (timer !== null) { clearTimer(timer); timer = null } },
  }
}

// ---------------------------------------------------------------------------------------------
// Recording (the page's MediaRecorder; the native recorder on the TV path)

/** The first container the recorder can write: MP4 (Safari, the iPhone app, Photos), else WebM. */
export function recorderType(isTypeSupported: ((t: string) => boolean) | null | undefined): string {
  const order = ['video/mp4;codecs=avc1', 'video/mp4', 'video/webm;codecs=vp9', 'video/webm;codecs=vp8', 'video/webm']
  if (typeof isTypeSupported !== 'function') return ''
  for (const ty of order) { try { if (isTypeSupported(ty)) return ty } catch { /* next */ } }
  return ''
}
export const extensionOf = (type: string): string => (/mp4/.test(type) ? 'mp4' : 'webm')

/** "mjh-set-2026-12-11-1530.mp4", in the phone's own time. */
export function recordingName(at: number, type: string): string {
  const d = new Date(at)
  const p = (n: number) => String(n).padStart(2, '0')
  return `mjh-set-${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}.${extensionOf(type)}`
}

/** "Record": recording now, given the choice, the set and the camera. */
export const shouldRecord = (o: { armed: boolean, inSet: boolean, cameraOn: boolean }): boolean => o.armed && o.inSet && o.cameraOn

export const RECORD_AUDIO_KEY = 'mjh_vitruvian_record_audio_v1'
export const readRecordAudio = (): boolean => { try { return globalThis.localStorage?.getItem(RECORD_AUDIO_KEY) === '1' } catch { return false } }
export const writeRecordAudio = (on: boolean): void => { try { globalThis.localStorage?.setItem(RECORD_AUDIO_KEY, on ? '1' : '0') } catch { /* for this visit */ } }
