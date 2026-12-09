// The one door from the app to machine CONTROL: the admin trainer screen (views/VitruvianTrainer.jsx)
// imports this file and nothing else from the folder (gate.test.js).
//
// It exports no frame builder and no session class. A session comes only from createTrainerSession,
// which needs the pass controlGate() made (flag + Web Bluetooth or the iPhone plugin + a FRESH /api/me admin answer) and a
// connected control link made with the same pass. The session then refuses anything over the
// limits built here before a frame is encoded, and the link refuses any frame over the cap again.
import { vitruvianEnabled } from './flag.ts'
import { MODE_LABELS, ECHO_LEVELS, type EchoLevel, type Mode } from './protocol.ts'
import { createVitruvianSession, bindControlLifecycle, type VitruvianSession, type SetResult, type Alarm, type LiveStats, type StopReason } from './session.ts'
import { webBluetoothControlTransport, type WebBluetoothControlTransport } from './control-transport.ts'
import { capacitorBleTransport, nativeVitruvianBle, type CapacitorControlTransport, type VitruvianBlePlugin } from './capacitor-transport.ts'
import { navigatorBluetooth, type BluetoothLike, type LinkEvent } from './transport.ts'
import type { SetPlan } from './safety.ts'
import { setLogInput, settingsOfResult, markLoggedWorkout, DEFAULT_EXERCISE_ID, type LogInput } from './log-set.ts'
import { cleanVitruvianSettings, type VitruvianSettings } from './settings-shape.ts'

export { vitruvianEnabled, MODE_LABELS, ECHO_LEVELS, bindControlLifecycle, setLogInput, settingsOfResult, markLoggedWorkout, cleanVitruvianSettings, DEFAULT_EXERCISE_ID }
export type { VitruvianSession, SetResult, Alarm, LiveStats, StopReason, LinkEvent, WebBluetoothControlTransport, EchoLevel, Mode, LogInput, VitruvianSettings }

/** The control link: Web Bluetooth in Chrome and Edge, the VitruvianBLE plugin in the iPhone app. */
export type ControlLink = WebBluetoothControlTransport | CapacitorControlTransport

/**
 * The modes the trainer offers. Each one's frame matches workoutmachineappfree byte for byte at the
 * pinned warm-up (3) and progression (0), and Cable's goldens too (protocol.test.js). TUT Beast
 * matches as well but is not offered yet.
 */
export const TRAINER_MODES: readonly Mode[] = Object.freeze(['oldSchool', 'pump', 'tut', 'eccentricOnly', 'echo'])
/** Warm-up reps: workoutmachineappfree always sends 3 (app.js:1261, 1350). Pinned. */
export const WARMUP_REPS = 3
/** The admin cap's default, kg per cable. */
export const DEFAULT_CAP_KG = 15
/** The first set EVER on a machine (as this browser knows it) carries at most this, kg per cable. */
export const DEVICE_FIRST_SET_MAX_KG = 5
/** Bounds of the admin cap. The upper one is the protocol's own (100 kg per cable). */
export const CAP_BOUNDS = Object.freeze({ min: 1, max: 100 })
/** Weight steps on the screen, and the most one live change may add (safety.ts maxLiveStepKg). */
export const KG_STEP = 0.5
export const LIVE_STEP_KG = 2.5
/** Echo eccentric percent the screen allows (session limit; the frame itself takes 0..150). */
export const ECHO_ECC_MAX = 100

/**
 * Whether this page can reach a machine: Web Bluetooth (Chrome/Edge on Android and desktop, over
 * https), or the iPhone app's VitruvianBLE plugin (a MOBILE build in the iOS shell).
 */
export function bluetoothAvailable(): boolean {
  return navigatorBluetooth() !== null || nativeVitruvianBle()
}

// ---------------------------------------------------------------------------------------------
// The gate

/** Proof that the control gate passed. Only controlGate() makes one. */
export interface ControlPass { readonly control: true }
const passes = new WeakSet<object>()

async function freshAdmin(fetchMe: () => Promise<unknown>): Promise<boolean> {
  let me: unknown
  try { me = await fetchMe() } catch { return false }
  const user = (me as { user?: { admin?: unknown } } | null | undefined)?.user
  return !!user && user.admin === true
}

/**
 * The screen's gate, all three or nothing: the build flag, Web Bluetooth, and a FRESH /api/me answer
 * saying this user is an admin. Fails closed: any error, a missing answer, `admin` anything but
 * `true` is null. Touches no Bluetooth.
 */
export async function controlGate(fetchMe: () => Promise<unknown>): Promise<ControlPass | null> {
  if (!vitruvianEnabled() || !bluetoothAvailable()) return null
  if (!(await freshAdmin(fetchMe))) return null
  if (!vitruvianEnabled() || !bluetoothAvailable()) return null
  const pass: ControlPass = Object.freeze({ control: true as const })
  passes.add(pass)
  return pass
}

/**
 * Asks /api/me again while the screen is open. False on anything but a fresh admin answer: a
 * network error counts as lost too (fail closed: the screen stops, unloads and disconnects).
 */
export async function gateStillHolds(pass: ControlPass | null, fetchMe: () => Promise<unknown>): Promise<boolean> {
  if (!pass || !passes.has(pass) || !vitruvianEnabled()) return false
  return freshAdmin(fetchMe)
}

const needPass = (pass: ControlPass | null): void => {
  if (!pass || !passes.has(pass)) throw new Error('Vitruvian: machine control is for admins in a Vitruvian build only')
}

// ---------------------------------------------------------------------------------------------
// Admin settings: the cap, and which machines have run a loaded set (this browser's localStorage)

export interface TrainerSettings {
  capKg: number
  /** Machines (by advertised name) that have run at least one loaded set from this browser. */
  devices: Record<string, { sets: number, lastAt: number }>
}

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
  const devices: TrainerSettings['devices'] = {}
  if (o.devices && typeof o.devices === 'object') {
    for (const [k, v] of Object.entries(o.devices)) {
      if (k && v && typeof v === 'object' && Number.isInteger(v.sets) && v.sets > 0) devices[k] = { sets: v.sets, lastAt: Number(v.lastAt) || 0 }
    }
  }
  return { capKg: validCap(o.capKg) ? o.capKg : DEFAULT_CAP_KG, devices }
}

function save(s: TrainerSettings, storage: StorageLike | null): boolean {
  try { storage?.setItem(SETTINGS_KEY, JSON.stringify(s)); return !!storage } catch { return false }
}

/** Sets the admin cap (kg per cable). Throws RangeError outside CAP_BOUNDS. Returns the new settings. */
export function saveCap(kg: number, storage: StorageLike | null = defaultStorage()): TrainerSettings {
  if (!validCap(kg)) throw new RangeError(`the cap must be ${CAP_BOUNDS.min}..${CAP_BOUNDS.max} kg per cable`)
  const s = loadTrainerSettings(storage)
  s.capKg = kg
  save(s, storage)
  return s
}

/** Records that `device` ran a loaded set (call it only after a set actually started). */
export function recordLoadedSet(device: string, now: number = Date.now(), storage: StorageLike | null = defaultStorage()): TrainerSettings {
  const s = loadTrainerSettings(storage)
  if (!device) return s
  s.devices[device] = { sets: (s.devices[device]?.sets ?? 0) + 1, lastAt: now }
  save(s, storage)
  return s
}

/** Whether this browser has seen `device` run a loaded set. */
export const deviceHasRun = (s: TrainerSettings, device: string): boolean => !!device && (s.devices[device]?.sets ?? 0) > 0

/** The most kg per cable the next set on `device` may carry: the cap, or 5 kg on its first set ever. */
export function setCapFor(s: TrainerSettings, device: string): number {
  return deviceHasRun(s, device) ? s.capKg : Math.min(DEVICE_FIRST_SET_MAX_KG, s.capKg)
}

// ---------------------------------------------------------------------------------------------
// Link, session, plan

/**
 * The control link, capped at the admin cap. Needs the gate's pass; touches no Bluetooth until
 * connect(). The one place a transport is picked: Web Bluetooth where the browser has it, else the
 * iPhone app's native plugin (capacitor-transport.ts). Tests pass `bluetooth` or `plugin` fakes.
 */
export function openControlLink(pass: ControlPass | null, opts: { capKg: number, onEvent?: (e: LinkEvent) => void, bluetooth?: BluetoothLike, plugin?: VitruvianBlePlugin }): ControlLink {
  needPass(pass)
  if (opts.plugin || (!opts.bluetooth && navigatorBluetooth() === null && nativeVitruvianBle())) {
    return capacitorBleTransport({ maxKgPerCable: opts.capKg, onEvent: opts.onEvent, ...(opts.plugin ? { plugin: opts.plugin } : {}) })
  }
  return webBluetoothControlTransport({ maxKgPerCable: opts.capKg, onEvent: opts.onEvent, ...(opts.bluetooth ? { bluetooth: opts.bluetooth } : {}) })
}

/**
 * A session on a CONNECTED control link, with the limits from the settings: the admin cap per
 * cable, 5 kg on the device's first set ever, +2.5 kg per step during a set, 1.5 s without
 * telemetry while loaded. One per connection: a reconnect makes a new one, so nothing resumes.
 */
export function createTrainerSession(pass: ControlPass | null, link: ControlLink, settings: TrainerSettings): VitruvianSession {
  needPass(pass)
  if (!link.connected) throw new Error('Vitruvian: connect first')
  const s = createVitruvianSession(link, {
    limits: { maxKgPerCable: settings.capKg, firstSetMaxKg: setCapFor(settings, link.label), maxLiveStepKg: LIVE_STEP_KG, telemetryTimeoutMs: 1500, maxEccentricPct: ECHO_ECC_MAX },
  })
  return s
}

export interface TrainerChoice {
  lifterId: string
  lifterName: string
  mode: Mode
  reps: number
  kgPerCable: number
  echoLevel: EchoLevel
  eccentricPct: number
}

/**
 * The SetPlan for a choice on the screen, warm-up pinned to 3 and progression to 0, or the reasons
 * it may not run. Echo carries no weight, so neither the cap nor the 5 kg first-set rule can bound
 * it: Echo is refused as a machine's first set ever.
 */
export function trainerPlan(choice: TrainerChoice, settings: TrainerSettings, device: string): { plan: SetPlan } | { errors: string[] } {
  if (!TRAINER_MODES.includes(choice.mode)) return { errors: [`mode ${String(choice.mode)} is not offered`] }
  const base = { lifterId: choice.lifterId, lifterName: choice.lifterName, mode: choice.mode, reps: choice.reps, warmupReps: WARMUP_REPS, progressionKg: 0 }
  if (choice.mode === 'echo') {
    if (!deviceHasRun(settings, device)) return { errors: ['echo-first-set'] }
    return { plan: { ...base, echoLevel: choice.echoLevel, eccentricPct: choice.eccentricPct } }
  }
  const cap = setCapFor(settings, device)
  if (!(choice.kgPerCable <= cap)) return { errors: ['over-cap'] }
  return { plan: { ...base, kgPerCable: choice.kgPerCable } }
}
