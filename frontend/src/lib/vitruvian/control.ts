// The one door from the app to machine CONTROL: the trainer screen (views/VitruvianTrainer.jsx)
// imports this file and nothing else from the folder (gate.test.js).
//
// It exports no frame builder and no session class. A session comes only from createTrainerSession,
// which needs the pass controlGate() made (the build flag + Web Bluetooth or the iPhone plugin; open
// to everyone since 2026-12-12, behind the one-time safety notes the screens show before the first
// Connect) and a connected control link made with the same pass. The session then refuses anything
// over the limits built here before a frame is encoded, and the link refuses any frame over the
// protocol's maximum again.
//
// What the pass allows FOR OTHER PEOPLE comes from a fresh /api/me (kept here, never on the pass
// object, so nothing can edit it), and only that:
//   admin             coach mode (tv/members, logging into a member's history), logging for people
//                     in a live session;
//   signed in         any account the server answers for (owner, 2026-12-12: no more "May use the
//                     Vitruvian" switch): hosting a live session and logging for the people let in to
//                     it (the server checks each one: its own session, live, admitted); no coach mode;
//   anyone else       (no account, an unpaired phone, no answer) their own sets and people on this
//                     phone (guests, a rotation); nothing filed into anyone's history.
// No per-person weight caps for anyone (owner, 2026-12-11: "that cap and all caps like that go
// away"): the one ceiling is the protocol's own, MAX_KG_PER_CABLE.
import { vitruvianEnabled } from './flag.ts'
import { MODE_LABELS, ECHO_LEVELS, PROTOCOL_LIMITS, type EchoLevel, type Mode } from './protocol.ts'
import { createVitruvianSession, bindControlLifecycle, bindKeptLifecycle, HIDDEN_IDLE_MS, type VitruvianSession, type SetResult, type Alarm, type LiveStats, type StopReason } from './session.ts'
import { webBluetoothControlTransport, type WebBluetoothControlTransport } from './control-transport.ts'
import { capacitorBleTransport, nativeVitruvianBle, type CapacitorControlTransport, type VitruvianBlePlugin } from './capacitor-transport.ts'
import { navigatorBluetooth, type BluetoothLike, type LinkEvent } from './transport.ts'
import type { SetPlan } from './safety.ts'
import { MACHINE_WARMUP_REPS, clampKgPerCable } from './safety.ts'
import { setLogInput, settingsOfResult, markLoggedWorkout, remoteWorkoutOf, logOutcome, DEFAULT_EXERCISE_ID, type LogInput, type RemoteWorkout, type LogOutcome } from './log-set.ts'
import { cleanVitruvianSettings, type VitruvianSettings } from './settings-shape.ts'
import { JUST_LIFT_ID, JUST_LIFT_NAME, isJustLift, withJustLift, justLiftExercise } from './just-lift.ts'

// Rep sounds (pure: what to play or say for a rep; the hook plays it). No machine access.
export { repEvents, toneFor, phraseFor, repSoundsOf, REP_SOUNDS, FINISH_TONES, FINISH_PHRASE, startPhrase, earlyPhraseFor, earlyToneFor, FORM_CHECK_TONES, GO_TONES, countAtOf, COUNT_AT, type RepSounds, type CountAt } from './rep-cues.ts'
export { CoachCues, COACH, COACH_PHRASES, COACH_MODES, coachCuesOf, slotCues, slotCoachOf, numberQueues, type CoachMode, type CoachWord, type CoachEvent } from './coach-cues.ts'
// Voice entry (voice-entry.ts): a transcript as a weight and/or an exercise; the weight then through
// clampKgPerCable (safety.ts). Fills in the idle screen only; nothing here can start a set.
export { parseVoiceEntry, voiceLangFor, voiceRecognitionLang, type VoiceEntry } from './voice-entry.ts'
// Voice commands (a setting, off by default): which command was said; the screen decides and calls
// the same start and STOP as the buttons.
export { parseVoiceCommand, voiceCommandsOf, stopWordsIn, type VoiceCommand } from './voice-entry.ts'
// What voice start and stop says it is doing (voice-status.ts): the one status line.
export { voiceCommandStatus, VOICE_TEXT, type VoicePhase, type VoiceStatus } from './voice-status.ts'
export { classPosition, soloPosition, positionLine } from './position-line.ts'
// Auto (auto.ts, grab.ts; owner 2026-12-12): the chain through a plan, the plan's rest, and "Lift to
// start". The grab detector only reads positions; the frame still goes through the hook's start.
export { autoStep, AUTO_OFF, AUTO_MIN_GAP_MS, endedNormally, restLeft, fmtRest, classPartRest, soloStepRest, readAuto, writeAuto, type AutoState, type AutoEvent, type AutoNext } from './auto.ts'
// Quick's rest timer (quick-rest.ts; owner 2026-12-17): display and sound only.
export { restView, restChipText, cleanRestSec, quickEndedNormally, readQuickRest, writeQuickRest, QUICK_REST_CHOICES, QUICK_REST_DEFAULT, QUICK_REST_UP_TONES, QUICK_REST_COLORS, type RestView, type RestStage } from './quick-rest.ts'
export { createGrabDetector, GRAB, type GrabDetector, type GrabState, type LearnedRange } from './grab.ts'
export { clampKgPerCable }
// The lifter's unit (units.ts): kg stays inside, lb at the edge, whole pounds, never over a cap.
export { KG_PER_LB, unitOf, kgToUnit, unitToKg, fmtWeight, capInUnit, snapToUnit, floorToUnit, stepWeight, atCap, liveStep, liveAtCap, STEP_IN, LIVE_STEP_IN, MIN_IN, type WeightUnit } from './units.ts'
// Just Lift (just-lift.ts): a set with no exercise picked, filed under the profile's own "Vitruvian lift".
export { JUST_LIFT_ID, JUST_LIFT_NAME, isJustLift, withJustLift, justLiftExercise }
export { vitruvianEnabled, MODE_LABELS, ECHO_LEVELS, bindControlLifecycle, bindKeptLifecycle, HIDDEN_IDLE_MS, setLogInput, settingsOfResult, markLoggedWorkout, remoteWorkoutOf, logOutcome, cleanVitruvianSettings, DEFAULT_EXERCISE_ID }
export { echoLoadOf, markEchoLoad, type EchoLoad } from './log-set.ts'
export { createCableTracker, cablesForTv, BAR_COLORS, type CableView, type CableTracker } from './cable-bars.ts'
// Naming a Quick set afterwards (name-lift.ts): the logged row moves to the exercise picked.
export { nameLift, workoutOf, stillUnnamed, type LiftWhere } from './name-lift.ts'
export type { VitruvianSession, SetResult, Alarm, LiveStats, StopReason, LinkEvent, WebBluetoothControlTransport, EchoLevel, Mode, LogInput, VitruvianSettings, RemoteWorkout, LogOutcome }

/** The control link: Web Bluetooth in Chrome and Edge, the VitruvianBLE plugin in the iPhone app. */
export type ControlLink = WebBluetoothControlTransport | CapacitorControlTransport

/**
 * The modes the trainer offers. Each one's frame matches workoutmachineappfree byte for byte at the
 * pinned warm-up (3) and progression (0), and Cable's goldens too (protocol.test.js). TUT Beast
 * matches as well but is not offered yet.
 */
export const TRAINER_MODES: readonly Mode[] = Object.freeze(['oldSchool', 'pump', 'tut', 'eccentricOnly', 'echo'])
/**
 * The machine's calibration reps (on screen "Form check · 1 of 3"; `warmupReps` in the protocol):
 * always 3, as workoutmachineappfree sends (app.js:1261, 1350). NOT a setting: build 5 let the owner
 * pick 1 or 2, the machine still did 3, and a 10-rep set let go after the 8th rep (safety.ts
 * MACHINE_WARMUP_REPS). A stored S.vitWarmupReps from that build is ignored.
 */
export const WARMUP_REPS = MACHINE_WARMUP_REPS
/** The one ceiling on weight, kg per cable: the protocol's own maximum (protocol.ts PROTOCOL_LIMITS). */
export const MAX_KG_PER_CABLE = PROTOCOL_LIMITS.maxKgPerCable
/** Weight steps on the screen, and the most one live change may add (safety.ts maxLiveStepKg). */
export const KG_STEP = 0.5
export const LIVE_STEP_KG = 2.5
/**
 * Echo eccentric percent the screen and the session allow, for everyone (owner, 2026-12-11: "I want
 * 150"): the protocol's own maximum, as both references allow (0..150). Above ECHO_ECC_WARN_ABOVE
 * the screen says the way down is heavier than the way up.
 */
export const ECHO_ECC_MAX = PROTOCOL_LIMITS.maxEccentricPct
export const ECHO_ECC_WARN_ABOVE = 100
/** Echo eccentric percent a new set starts at (owner, 2026-12-11: 100, as heavy down as up; was 75). */
export const ECHO_ECC_DEFAULT = 100

/**
 * Whether this page can reach a machine: Web Bluetooth (Chrome/Edge on Android and desktop, over
 * https), or the iPhone app's VitruvianBLE plugin (a MOBILE build in the iOS shell).
 */
export function bluetoothAvailable(): boolean {
  return navigatorBluetooth() !== null || nativeVitruvianBle()
}

// ---------------------------------------------------------------------------------------------
// The gate

/** Proof that the control gate passed. Only controlGate() makes one; what it allows is kept here, not on it. */
export interface ControlPass { readonly control: true }
/**
 * What a pass allows beyond your own sets (owner, 2026-12-12: the trainer is open to everyone, and
 * the "May use the Vitruvian" switch is gone):
 *   'admin'    coach mode (members, logging into their history) and logging for people in a live session;
 *   'account'  any signed-in account: logging for the people let in to its own live session;
 *   'open'     no account or no answer: your own sets, people on this phone.
 */
export type PassRole = 'admin' | 'account' | 'open'
const passes = new WeakMap<object, PassRole>()

/** Who a /api/me answer says this is: 'admin', 'account' (signed in), or 'open'. A `vitruvian` field (an old server) counts for nothing. */
function roleOf(me: unknown): PassRole {
  const user = (me as { user?: { id?: unknown, admin?: unknown } } | null | undefined)?.user
  if (!user || typeof user !== 'object') return 'open'
  if (user.admin === true) return 'admin'
  if (typeof user.id === 'string' && user.id) return 'account'
  return 'open'
}

/**
 * The screen's gate: the build flag and Bluetooth (Web Bluetooth or the iPhone plugin), nothing
 * else (owner, 2026-12-12: open to everyone using the app, behind the one-time safety notes the
 * screen shows before the first Connect). `fetchMe` (a FRESH /api/me, never the cached user) only
 * decides what the pass allows FOR OTHER PEOPLE; null (no server account: an unpaired phone) or any
 * error, no answer or no user is an 'open' pass; a signed-in user is 'account', and only
 * `admin: true` is 'admin'. Touches no Bluetooth.
 */
export async function controlGate(fetchMe: (() => Promise<unknown>) | null): Promise<ControlPass | null> {
  if (!vitruvianEnabled() || !bluetoothAvailable()) return null
  let role: PassRole = 'open'
  if (fetchMe) { try { role = roleOf(await fetchMe()) } catch { role = 'open' } }
  if (!vitruvianEnabled() || !bluetoothAvailable()) return null
  const pass: ControlPass = Object.freeze({ control: true as const })
  passes.set(pass, role)
  return pass
}

/** What this pass allows for others now ('admin', 'account', 'open'), or null for no pass at all. */
export function passRole(pass: ControlPass | null): PassRole | null {
  return pass ? passes.get(pass) ?? null : null
}
/** Whether this pass was made for an admin (coach mode). False for anything else. */
export function passIsAdmin(pass: ControlPass | null): boolean {
  return passRole(pass) === 'admin'
}
/** Whether this pass may file sets into other people's histories (admin, or any signed-in account for its live session). */
export function passActsForOthers(pass: ControlPass | null): boolean {
  const r = passRole(pass)
  return r === 'admin' || r === 'account'
}

/**
 * The re-check of /api/me while a screen is open (paired accounts only; an unpaired phone is never
 * asked). It NEVER ends a set or the link (owner, 2026-12-12): BLE control is local, and the server
 * only keeps the history. It only moves what the pass allows for others:
 *   'same'     the answer gives the role the pass has;
 *   'changed'  the server ANSWERED with another one: an admin made or demoted, or a 401/403 from
 *              openGym (the account revoked or deleted; the pass drops to 'open'). The screen draws
 *              again (no coach tools, no logging for others); your own sets go on, and the store
 *              stops syncing to that server by itself;
 *   'unknown'  no answer worth reading: the network, a timeout, a 5xx or a proxy's page (a server
 *              being redeployed), Cloudflare Access at the edge. Nothing changes; asked again later.
 *   'none'     not a pass this gate made: nothing to check.
 */
export type GateCheck = 'same' | 'changed' | 'unknown' | 'none'
export async function gateCheck(pass: ControlPass | null, fetchMe: () => Promise<unknown>): Promise<GateCheck> {
  if (!pass || !passes.has(pass)) return 'none'
  let next: PassRole
  try { next = roleOf(await fetchMe()) } catch (e) {
    if (!refusedByServer(e)) return 'unknown'
    next = 'open'
  }
  if (!passes.has(pass)) return 'none'
  if (passes.get(pass) === next) return 'same'
  passes.set(pass, next)
  return 'changed'
}
/** A 401 or 403 from openGym itself (not Cloudflare Access at the edge): the server said no. */
function refusedByServer(e: unknown): boolean {
  const x = e as { status?: unknown, code?: unknown } | null | undefined
  return !!x && (x.status === 401 || x.status === 403) && x.code !== 'cf-access'
}

/**
 * The one-time safety notes (owner, 2026-12-12): shown before the first Connect on this device, on
 * the trainer and in a workout's machine panel alike; "I understand" is kept on the device
 * (SAFETY_KEY) and, on a synced profile, as `S.vitSafetyAt` (when it was accepted), so another
 * device of the same account does not ask again. Connect is refused until then.
 */
export const SAFETY_KEY = 'mjh_vitruvian_safety_v1'
export function safetyAccepted(S?: { vitSafetyAt?: unknown } | null): boolean {
  if (typeof S?.vitSafetyAt === 'number' && S.vitSafetyAt > 0) return true
  try { return localStorage.getItem(SAFETY_KEY) === '1' } catch { return false }
}
/** Keeps "I understand" on this device. The caller also writes `S.vitSafetyAt` into the profile. */
export function rememberSafety(): void {
  try { localStorage.setItem(SAFETY_KEY, '1') } catch { /* the profile's copy still holds it */ }
}

const needPass = (pass: ControlPass | null): void => {
  if (!pass || !passes.has(pass)) throw new Error('Vitruvian: machine control needs the trainer\'s gate, in a Vitruvian build only')
}
/**
 * Refused at call time too, so a role taken away mid-screen counts at once. No HTTP status: the
 * screen's outbox reads it as "not now" (logOutcome 'retry'), so a set queued for someone else is
 * kept and goes again with the same id once the role is back, never dropped.
 */
const refusedForOthers = () => Promise.reject(Object.assign(new Error('Vitruvian: not allowed to log for others right now'), { status: 0, code: 'role' }))

// ---------------------------------------------------------------------------------------------
// Which machines and people have run a loaded set (this browser's localStorage). A cap stored by an
// older build (capKg) is ignored.

export interface TrainerSettings {
  /** Machines (by advertised name) that have run at least one loaded set from this browser. */
  devices: Record<string, { sets: number, lastAt: number }>
  /** People who have run a loaded set on a machine from this browser, keyed by personKey(). */
  lifters?: Record<string, { sets: number, lastAt: number }>
}

/** The key of one person on one machine in TrainerSettings.lifters. */
export const personKey = (device: string, lifterId: string): string => `${device}\n${lifterId}`

export const SETTINGS_KEY = 'mjh_vitruvian_trainer_v1'

interface StorageLike { getItem(k: string): string | null, setItem(k: string, v: string): void }
const defaultStorage = (): StorageLike | null => {
  try { return (globalThis as { localStorage?: StorageLike }).localStorage ?? null } catch { return null }
}

/** The saved settings, or the defaults. Unreadable storage means defaults: every machine is new. */
export function loadTrainerSettings(storage: StorageLike | null = defaultStorage()): TrainerSettings {
  let raw: unknown = null
  try { raw = JSON.parse(storage?.getItem(SETTINGS_KEY) ?? 'null') } catch { raw = null }
  const o = (raw && typeof raw === 'object' ? raw : {}) as Partial<TrainerSettings>
  const counts = (x: unknown): Record<string, { sets: number, lastAt: number }> => {
    const out: Record<string, { sets: number, lastAt: number }> = {}
    if (x && typeof x === 'object') {
      for (const [k, v] of Object.entries(x as Record<string, { sets?: unknown, lastAt?: unknown }>)) {
        if (k && v && typeof v === 'object' && Number.isInteger(v.sets) && (v.sets as number) > 0) out[k] = { sets: v.sets as number, lastAt: Number(v.lastAt) || 0 }
      }
    }
    return out
  }
  return { devices: counts(o.devices), lifters: counts(o.lifters) }
}

function save(s: TrainerSettings, storage: StorageLike | null): boolean {
  try { storage?.setItem(SETTINGS_KEY, JSON.stringify(s)); return !!storage } catch { return false }
}

/**
 * Records that `lifterId` ran a loaded set on `device` (call it only after a set actually started).
 * A guest (an id starting `guest:`) is never recorded: every set of theirs on any device is a first.
 */
export function recordLoadedSet(device: string, lifterId: string, now: number = Date.now(), storage: StorageLike | null = defaultStorage()): TrainerSettings {
  const s = loadTrainerSettings(storage)
  if (!device) return s
  s.devices[device] = { sets: (s.devices[device]?.sets ?? 0) + 1, lastAt: now }
  if (lifterId && !isGuestId(lifterId)) {
    const k = personKey(device, lifterId)
    const lifters = s.lifters ?? (s.lifters = {})
    lifters[k] = { sets: (lifters[k]?.sets ?? 0) + 1, lastAt: now }
  }
  save(s, storage)
  return s
}

/** Guests training together: their sets are not saved and they never count as known. */
export const isGuestId = (id: string): boolean => typeof id === 'string' && id.startsWith('guest:')

/** Whether this browser has seen `device` run a loaded set (anyone's). */
export const deviceHasRun = (s: TrainerSettings, device: string): boolean => !!device && (s.devices[device]?.sets ?? 0) > 0

/** Whether this browser has seen `lifterId` run a loaded set on `device`. Guests never have. */
export const lifterHasRun = (s: TrainerSettings, device: string, lifterId: string): boolean =>
  !!device && !!lifterId && !isGuestId(lifterId) && (s.lifters?.[personKey(device, lifterId)]?.sets ?? 0) > 0


// ---------------------------------------------------------------------------------------------
// Link, session, plan

/**
 * THE one place a control transport is chosen: Web Bluetooth where the browser has it, else the
 * iPhone app's native plugin (capacitor-transport.ts). Tests pass `bluetooth` or `plugin` fakes.
 */
function controlTransportFor(opts: { maxKgPerCable: number, onEvent?: (e: LinkEvent) => void, bluetooth?: BluetoothLike, plugin?: VitruvianBlePlugin }): ControlLink {
  if (opts.plugin || (!opts.bluetooth && navigatorBluetooth() === null && nativeVitruvianBle())) {
    return capacitorBleTransport({ maxKgPerCable: opts.maxKgPerCable, onEvent: opts.onEvent, ...(opts.plugin ? { plugin: opts.plugin } : {}) })
  }
  return webBluetoothControlTransport({ maxKgPerCable: opts.maxKgPerCable, onEvent: opts.onEvent, ...(opts.bluetooth ? { bluetooth: opts.bluetooth } : {}) })
}

/**
 * The control link, refusing any frame over the protocol's maximum. Needs the gate's pass; touches
 * no Bluetooth until connect().
 */
export function openControlLink(pass: ControlPass | null, opts: { onEvent?: (e: LinkEvent) => void, bluetooth?: BluetoothLike, plugin?: VitruvianBlePlugin } = {}): ControlLink {
  needPass(pass)
  return controlTransportFor({ maxKgPerCable: MAX_KG_PER_CABLE, onEvent: opts.onEvent, ...(opts.bluetooth ? { bluetooth: opts.bluetooth } : {}), ...(opts.plugin ? { plugin: opts.plugin } : {}) })
}

/**
 * A session on a CONNECTED control link: the protocol's maximum per cable for everyone, +2.5 kg per
 * step during a set, 1.5 s without telemetry while loaded. One per connection: a reconnect makes a
 * new one, so nothing resumes.
 */
export function createTrainerSession(pass: ControlPass | null, link: ControlLink): VitruvianSession {
  needPass(pass)
  if (!link.connected) throw new Error('Vitruvian: connect first')
  return createVitruvianSession(link, {
    limits: { maxKgPerCable: MAX_KG_PER_CABLE, maxLiveStepKg: LIVE_STEP_KG, telemetryTimeoutMs: 1500, maxEccentricPct: ECHO_ECC_MAX },
  })
}

export interface TrainerChoice {
  lifterId: string
  lifterName: string
  mode: Mode
  /** Working reps; ignored when `open`. */
  reps: number | null
  /** Just Lift with "No limit": no rep target, the set ends when the person stops (safety.ts SetPlan.open). */
  open?: boolean
  kgPerCable: number
  echoLevel: EchoLevel
  eccentricPct: number
}

/**
 * The SetPlan for a choice on the screen, calibration (warm-up) reps pinned to 3 and progression 0, or
 * the reasons it may not run: over the protocol's maximum ('over-max'). The session checks the plan
 * again before a frame exists.
 */
export function trainerPlan(choice: TrainerChoice): { plan: SetPlan } | { errors: string[] } {
  if (!TRAINER_MODES.includes(choice.mode)) return { errors: [`mode ${String(choice.mode)} is not offered`] }
  const open = choice.open === true
  const base = { lifterId: choice.lifterId, lifterName: choice.lifterName, mode: choice.mode, reps: open ? null : choice.reps, ...(open ? { open: true } : {}), warmupReps: WARMUP_REPS, progressionKg: 0 }
  if (choice.mode === 'echo') {
    return { plan: { ...base, echoLevel: choice.echoLevel, eccentricPct: choice.eccentricPct } }
  }
  if (!(choice.kgPerCable <= MAX_KG_PER_CABLE)) return { errors: ['over-max'] }
  return { plan: { ...base, kgPerCable: choice.kgPerCable } }
}

// ---------------------------------------------------------------------------------------------
// Saving a set into someone else's history (coach mode, partner sessions)

type Api = (path: string, opts?: { method?: string, body?: string }) => Promise<unknown>

/**
 * Coach mode, admins only (null for anyone else): the member picker the Apple TV uses and logging a
 * finished set into a member's history (docs/dev/coach-tv.md). The server checks the trainer role
 * and the member's switch again.
 */
export function coachTools(pass: ControlPass | null, api: Api): null | {
  members: (today: string) => Promise<unknown>
  log: (memberId: string, workout: RemoteWorkout) => Promise<unknown>
} {
  if (!pass || !passIsAdmin(pass)) return null
  return {
    members: today => (passIsAdmin(pass) ? api(`/api/trainer/tv/members?today=${encodeURIComponent(today)}`) : refusedForOthers()),
    log: (memberId, workout) => (passIsAdmin(pass) ? api('/api/trainer/member/workouts', { method: 'POST', body: JSON.stringify({ memberId, workout }) }) : refusedForOthers()),
  }
}

/**
 * Saving the set of someone let in to the STUDIO with the live session's code (one code for the studio
 * and home, owner 2026-12-11; this was the old partner session's write), for any signed-in account
 * (owner, 2026-12-12: no more "May use the Vitruvian"), null with no account or no answer:
 * POST /api/together/sessions/{sid}/workouts. The server takes it only from the session's host, only
 * while it is live, only for a person who asked in the studio and was let in, only into that
 * person's own history.
 */
export function partnerTools(pass: ControlPass | null, api: Api): null | {
  log: (sid: string, uid: string, workout: RemoteWorkout) => Promise<unknown>
} {
  if (!passActsForOthers(pass)) return null
  return {
    log: (sid, uid, workout) => !passActsForOthers(pass) ? refusedForOthers() : api(`/api/together/sessions/${encodeURIComponent(sid)}/workouts`, { method: 'POST', body: JSON.stringify({ uid, workout }) }),
  }
}
