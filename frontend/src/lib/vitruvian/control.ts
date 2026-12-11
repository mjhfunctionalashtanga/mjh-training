// The one door from the app to machine CONTROL: the trainer screen (views/VitruvianTrainer.jsx)
// imports this file and nothing else from the folder (gate.test.js).
//
// It exports no frame builder and no session class. A session comes only from createTrainerSession,
// which needs the pass controlGate() made (flag + Web Bluetooth or the iPhone plugin + a FRESH
// /api/me answer saying admin, or "May use the Vitruvian") and a connected control link made with the
// same pass. The session then refuses anything over the limits built here before a frame is encoded,
// and the link refuses any frame over the cap again.
//
// What the pass allows depends on who the fresh answer said this is (kept here, never on the pass
// object, so nothing can edit it):
//   admin             the cap setting (1..100 kg per cable), coach mode (tv/members, logging into a
//                     member's history), partner and group sessions;
//   "May use" only    the default cap (15 kg per cable, whatever this browser stored), partner and
//                     group sessions with friends who join (or guests); no coach mode, no cap.
// Everyone gets the 5 kg first set per person per machine.
import { vitruvianEnabled } from './flag.ts'
import { MODE_LABELS, ECHO_LEVELS, PROTOCOL_LIMITS, type EchoLevel, type Mode } from './protocol.ts'
import { createVitruvianSession, bindControlLifecycle, type VitruvianSession, type SetResult, type Alarm, type LiveStats, type StopReason } from './session.ts'
import { webBluetoothControlTransport, type WebBluetoothControlTransport } from './control-transport.ts'
import { capacitorBleTransport, nativeVitruvianBle, type CapacitorControlTransport, type VitruvianBlePlugin } from './capacitor-transport.ts'
import { navigatorBluetooth, type BluetoothLike, type LinkEvent } from './transport.ts'
import type { SetPlan } from './safety.ts'
import { MACHINE_WARMUP_REPS, clampKgPerCable } from './safety.ts'
import { setLogInput, settingsOfResult, markLoggedWorkout, remoteWorkoutOf, logOutcome, DEFAULT_EXERCISE_ID, type LogInput, type RemoteWorkout, type LogOutcome } from './log-set.ts'
import { cleanVitruvianSettings, type VitruvianSettings } from './settings-shape.ts'
import { JUST_LIFT_ID, JUST_LIFT_NAME, isJustLift, withJustLift, justLiftExercise } from './just-lift.ts'

// Rep sounds (pure: what to play or say for a rep; the hook plays it). No machine access.
export { repEvents, toneFor, phraseFor, repSoundsOf, REP_SOUNDS, FINISH_TONES, FINISH_PHRASE, type RepSounds } from './rep-cues.ts'
// Voice entry (voice-entry.ts): a transcript as a weight and/or an exercise; the weight then through
// clampKgPerCable (safety.ts). Fills in the idle screen only; nothing here can start a set.
export { parseVoiceEntry, voiceLangFor, voiceRecognitionLang, type VoiceEntry } from './voice-entry.ts'
// Voice commands (a setting, off by default): which command was said; the screen decides and calls
// the same start and STOP as the buttons.
export { parseVoiceCommand, voiceCommandsOf, stopWordsIn, type VoiceCommand } from './voice-entry.ts'
export { clampKgPerCable }
// The lifter's unit (units.ts): kg stays inside, lb at the edge, whole pounds, never over a cap.
export { KG_PER_LB, unitOf, kgToUnit, unitToKg, fmtWeight, capInUnit, snapToUnit, floorToUnit, stepWeight, atCap, liveStep, liveAtCap, STEP_IN, LIVE_STEP_IN, MIN_IN, type WeightUnit } from './units.ts'
// Just Lift (just-lift.ts): a set with no exercise picked, filed under the profile's own "Vitruvian lift".
export { JUST_LIFT_ID, JUST_LIFT_NAME, isJustLift, withJustLift, justLiftExercise }
export { vitruvianEnabled, MODE_LABELS, ECHO_LEVELS, bindControlLifecycle, setLogInput, settingsOfResult, markLoggedWorkout, remoteWorkoutOf, logOutcome, cleanVitruvianSettings, DEFAULT_EXERCISE_ID }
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
/** The admin cap's default, kg per cable. */
export const DEFAULT_CAP_KG = 15
/** A person's first set EVER on a machine (as this browser knows it) carries at most this, kg per cable. */
export const DEVICE_FIRST_SET_MAX_KG = 5
/** Bounds of the admin cap. The upper one is the protocol's own (100 kg per cable). */
export const CAP_BOUNDS = Object.freeze({ min: 1, max: 100 })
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
type Role = 'admin' | 'member'
const passes = new WeakMap<object, Role>()

/** Who a FRESH /api/me answer says this is: 'admin', 'member' (May use the Vitruvian), or null. */
async function freshRole(fetchMe: () => Promise<unknown>): Promise<Role | null> {
  let me: unknown
  try { me = await fetchMe() } catch { return null }
  return roleOf(me)
}
function roleOf(me: unknown): Role | null {
  const user = (me as { user?: { admin?: unknown, vitruvian?: unknown } } | null | undefined)?.user
  if (!user || typeof user !== 'object') return null
  if (user.admin === true) return 'admin'
  if (user.vitruvian === true) return 'member'
  return null
}

/**
 * The screen's gate, all three or nothing: the build flag, Web Bluetooth, and a FRESH /api/me answer
 * saying `admin === true` or `vitruvian === true` ("May use the Vitruvian", set by an admin). The
 * cached user is never asked. Fails closed: any error, a missing answer, either value anything but
 * `true` is null. Touches no Bluetooth.
 */
export async function controlGate(fetchMe: () => Promise<unknown>): Promise<ControlPass | null> {
  if (!vitruvianEnabled() || !bluetoothAvailable()) return null
  const role = await freshRole(fetchMe)
  if (!role) return null
  if (!vitruvianEnabled() || !bluetoothAvailable()) return null
  const pass: ControlPass = Object.freeze({ control: true as const })
  passes.set(pass, role)
  return pass
}

/** Whether this pass was made for an admin (the cap, coach mode). False for anything else. */
export function passIsAdmin(pass: ControlPass | null): boolean {
  return !!pass && passes.get(pass) === 'admin'
}

/**
 * What a re-check of /api/me says while the screen is open:
 *   'holds'   a fresh answer that still allows what the pass was made for (an admin pass needs
 *             `admin` still; a member pass needs either);
 *   'lost'    the server ANSWERED and said no: a user without the flag, or 401/403 (the session
 *             ended; tokens are signed with a key kept in the data folder, so a restart does not
 *             end them). The screen stops, unloads and disconnects;
 *   'unknown' no answer worth reading: the network, a timeout, a 5xx or a proxy's page (a server
 *             being redeployed), Cloudflare Access at the edge. Nothing changes; asked again later.
 * Owner, 2026-12-11: a redeploy mid-set ended his set ("the server cut off and the device
 * stopped"): an unreachable server counted as a lost gate. BLE control is local; the server only
 * stores data, so it being away must never touch a set. The FIRST gate (controlGate) still needs a
 * fresh yes.
 */
export type GateCheck = 'holds' | 'lost' | 'unknown'
export async function gateCheck(pass: ControlPass | null, fetchMe: () => Promise<unknown>): Promise<GateCheck> {
  if (!pass || !passes.has(pass) || !vitruvianEnabled()) return 'lost'
  let me: unknown
  try { me = await fetchMe() } catch (e) { return refusedByServer(e) ? 'lost' : 'unknown' }
  const role = roleOf(me)
  if (!role) return 'lost'
  return passes.get(pass) === 'admin' ? (role === 'admin' ? 'holds' : 'lost') : 'holds'
}
/** A 401 or 403 from openGym itself (not Cloudflare Access at the edge): the server said no. */
function refusedByServer(e: unknown): boolean {
  const x = e as { status?: unknown, code?: unknown } | null | undefined
  return !!x && (x.status === 401 || x.status === 403) && x.code !== 'cf-access'
}
/** gateCheck as a yes/no: true only for 'holds' (an unknown answer is not a yes). */
export async function gateStillHolds(pass: ControlPass | null, fetchMe: () => Promise<unknown>): Promise<boolean> {
  return (await gateCheck(pass, fetchMe)) === 'holds'
}

const needPass = (pass: ControlPass | null): void => {
  if (!pass || !passes.has(pass)) throw new Error('Vitruvian: machine control is for admins and people allowed to use the Vitruvian, in a Vitruvian build only')
}
const needAdmin = (pass: ControlPass | null): void => {
  needPass(pass)
  if (!passIsAdmin(pass)) throw new Error('Vitruvian: for admins only')
}

// ---------------------------------------------------------------------------------------------
// Admin settings: the cap, and which machines have run a loaded set (this browser's localStorage)

export interface TrainerSettings {
  capKg: number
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

const validCap = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v) && v >= CAP_BOUNDS.min && v <= CAP_BOUNDS.max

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
  return { capKg: validCap(o.capKg) ? o.capKg : DEFAULT_CAP_KG, devices: counts(o.devices), lifters: counts(o.lifters) }
}

function save(s: TrainerSettings, storage: StorageLike | null): boolean {
  try { storage?.setItem(SETTINGS_KEY, JSON.stringify(s)); return !!storage } catch { return false }
}

/**
 * Sets the admin cap (kg per cable). Admins only: throws for any other pass. Throws RangeError
 * outside CAP_BOUNDS. Returns the new settings.
 */
export function saveCap(pass: ControlPass | null, kg: number, storage: StorageLike | null = defaultStorage()): TrainerSettings {
  needAdmin(pass)
  if (!validCap(kg)) throw new RangeError(`the cap must be ${CAP_BOUNDS.min}..${CAP_BOUNDS.max} kg per cable`)
  const s = loadTrainerSettings(storage)
  s.capKg = kg
  save(s, storage)
  return s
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

/** Guests in a partner session: their sets are not saved and they never count as known. */
export const isGuestId = (id: string): boolean => typeof id === 'string' && id.startsWith('guest:')

/** Whether this browser has seen `device` run a loaded set (anyone's). */
export const deviceHasRun = (s: TrainerSettings, device: string): boolean => !!device && (s.devices[device]?.sets ?? 0) > 0

/** Whether this browser has seen `lifterId` run a loaded set on `device`. Guests never have. */
export const lifterHasRun = (s: TrainerSettings, device: string, lifterId: string): boolean =>
  !!device && !!lifterId && !isGuestId(lifterId) && (s.lifters?.[personKey(device, lifterId)]?.sets ?? 0) > 0

/** The cap a pass may use: the stored admin cap for an admin, the default for anyone else. */
export function capFor(pass: ControlPass | null, s: TrainerSettings): number {
  return passIsAdmin(pass) ? s.capKg : Math.min(DEFAULT_CAP_KG, s.capKg)
}

/** The settings as this pass may use them: a non-admin's cap is the default, whatever this browser stored. */
export function effectiveSettings(pass: ControlPass | null, s: TrainerSettings): TrainerSettings {
  return { ...s, capKg: capFor(pass, s) }
}

/**
 * The most kg per cable `lifterId`'s next set on `device` may carry: the cap, or 5 kg on that
 * person's first set ever on that machine (as this browser knows it).
 */
export function setCapFor(s: TrainerSettings, device: string, lifterId: string): number {
  return lifterHasRun(s, device, lifterId) ? s.capKg : Math.min(DEVICE_FIRST_SET_MAX_KG, s.capKg)
}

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
 * The control link, capped at the pass's cap (a non-admin's is never above the default, whatever
 * `opts.capKg` says). Needs the gate's pass; touches no Bluetooth until connect().
 */
export function openControlLink(pass: ControlPass | null, opts: { capKg: number, onEvent?: (e: LinkEvent) => void, bluetooth?: BluetoothLike, plugin?: VitruvianBlePlugin }): ControlLink {
  needPass(pass)
  const cap = passIsAdmin(pass) ? opts.capKg : Math.min(opts.capKg, DEFAULT_CAP_KG)
  return controlTransportFor({ maxKgPerCable: cap, onEvent: opts.onEvent, ...(opts.bluetooth ? { bluetooth: opts.bluetooth } : {}), ...(opts.plugin ? { plugin: opts.plugin } : {}) })
}

/**
 * A session on a CONNECTED control link, with the limits from the settings: the pass's cap per
 * cable (the default for a non-admin), 5 kg on each person's first set ever on this machine (read
 * fresh from this browser's storage for every new lifter), +2.5 kg per step during a set, 1.5 s
 * without telemetry while loaded. One per connection: a reconnect makes a new one, so nothing resumes.
 */
export function createTrainerSession(pass: ControlPass | null, link: ControlLink, settings: TrainerSettings, storage: StorageLike | null = defaultStorage()): VitruvianSession {
  needPass(pass)
  if (!link.connected) throw new Error('Vitruvian: connect first')
  const cap = capFor(pass, settings)
  const device = link.label
  return createVitruvianSession(link, {
    limits: { maxKgPerCable: cap, firstSetMaxKg: cap, maxLiveStepKg: LIVE_STEP_KG, telemetryTimeoutMs: 1500, maxEccentricPct: ECHO_ECC_MAX },
    firstSetMaxKgFor: lifterId => setCapFor({ ...loadTrainerSettings(storage), capKg: cap }, device, lifterId),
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
 * The SetPlan for a choice on the screen, calibration (warm-up) reps pinned to 3 and progression 0, or the reasons
 * it may not run. `settings` as effectiveSettings() gives them for the pass. Echo carries no weight,
 * so neither the cap nor the 5 kg first-set rule can bound it: Echo is refused as a person's first
 * set ever on a machine.
 */
export function trainerPlan(choice: TrainerChoice, settings: TrainerSettings, device: string): { plan: SetPlan } | { errors: string[] } {
  if (!TRAINER_MODES.includes(choice.mode)) return { errors: [`mode ${String(choice.mode)} is not offered`] }
  const open = choice.open === true
  const base = { lifterId: choice.lifterId, lifterName: choice.lifterName, mode: choice.mode, reps: open ? null : choice.reps, ...(open ? { open: true } : {}), warmupReps: WARMUP_REPS, progressionKg: 0 }
  if (choice.mode === 'echo') {
    if (!lifterHasRun(settings, device, choice.lifterId)) return { errors: ['echo-first-set'] }
    return { plan: { ...base, echoLevel: choice.echoLevel, eccentricPct: choice.eccentricPct } }
  }
  const cap = setCapFor(settings, device, choice.lifterId)
  if (!(choice.kgPerCable <= cap)) return { errors: ['over-cap'] }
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
    members: today => api(`/api/trainer/tv/members?today=${encodeURIComponent(today)}`),
    log: (memberId, workout) => api('/api/trainer/member/workouts', { method: 'POST', body: JSON.stringify({ memberId, workout }) }),
  }
}

/**
 * A partner session on the server, for anyone the gate let in: start one (a code and a link for
 * friends to join from their own phone), see who joined, save a joined person's set, end it.
 */
export function partnerTools(pass: ControlPass | null, api: Api): null | {
  create: () => Promise<unknown>
  get: (id: string) => Promise<unknown>
  log: (id: string, uid: string, workout: RemoteWorkout) => Promise<unknown>
  end: (id: string) => Promise<unknown>
} {
  if (!pass || !passes.has(pass)) return null
  const at = (id: string): string => `/api/partner/sessions/${encodeURIComponent(id)}`
  return {
    create: () => api('/api/partner/sessions', { method: 'POST', body: '{}' }),
    get: id => api(at(id)),
    log: (id, uid, workout) => api(`${at(id)}/workouts`, { method: 'POST', body: JSON.stringify({ uid, workout }) }),
    end: id => api(`${at(id)}/end`, { method: 'POST', body: '{}' }),
  }
}
