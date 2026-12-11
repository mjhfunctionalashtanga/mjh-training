// The camera mirror on the Vitruvian lift screen and the TV view (MJH Training fork,
// docs/dev/vitruvian.md "Camera mirror and the TV"). The parts that decide something, kept pure so
// they are tested without a camera: the counter's words (shared with RepCounter, so the screen, the
// overlay and the TV never say different things), the TV's state, the recorder's format and the
// file name. Nothing here touches Bluetooth or
// a set: the camera only watches.
import { t } from './i18n.js'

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
  const calibrating = count.warmup < warmupTarget
  const target = typeof count.target === 'number' && count.target > 0 ? count.target : null
  const formCheck = t('Form check {0}/{1}', Math.min(count.warmup, warmupTarget), warmupTarget)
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
}

const sameState = (a: TvState, b: TvState): boolean => {
  for (const k of Object.keys(b) as (keyof TvState)[]) if (a[k] !== b[k]) return false
  return true
}

export interface TvPusher {
  push(s: TvState): void
  cancel(): void
}

/** Sends the TV its state at rep events: only a change is sent, never every frame. */
export function createTvPusher(send: (s: TvState) => void): TvPusher {
  let last: TvState | null = null
  return {
    push(s) {
      if (last && sameState(last, s)) return
      last = s
      try { send(s) } catch { /* the TV is an extra */ }
    },
    cancel() { /* nothing waits */ },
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
