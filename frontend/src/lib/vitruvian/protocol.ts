// The Vitruvian trainer's Bluetooth protocol: the command frames and the telemetry parsing.
// Pure functions, no I/O. The transport (transport.ts) moves the bytes; the safety layer
// (session.ts) decides whether they may be sent at all.
//
// Ported from Cable-4-Vitruvian, clean-ui/src/commonMain/kotlin/nl/nielsnotsmurf/cleanui/trainer/
// TrainerProtocol.kt (MIT: Copyright (c) Vitruvian Project Phoenix contributors, Copyright (c)
// 2026 Niels; full notice in NOTICE.md). Cross-checked, not copied, against workoutmachineappfree
// (protocol.js, modes.js, device.js), whose frames match Cable's where they overlap.
// Research notes: mjh-training/notes/vitruvian-findings.md.
//
// Everything here is reverse-engineered and unofficial. Anything marked UNVERIFIED has not been
// seen to behave on a real machine by us; docs/dev/vitruvian.md has the test checklist.
//
// Unlike the Kotlin original, the builders refuse out-of-range input (RangeError) instead of
// encoding whatever float they are given: the findings note that Cable's clamps live only in its
// UI. The tighter, per-session limits (first set, step-up between sets) live in safety.ts.

/** Nordic-UART-style service and the characteristics we use. Same UUIDs in both references. */
export const SERVICE_UUID = '6e400001-b5a3-f393-e0a9-e50e24dcca9e'
/** Every command frame is written here. */
export const COMMAND_CHAR_UUID = '6e400002-b5a3-f393-e0a9-e50e24dcca9e'
/** Cable positions and loads. Read by polling; it does not notify. */
export const SAMPLE_CHAR_UUID = '90e991a6-c548-44ed-969b-eb541014eae3'
/** Rep counters. Notifies. */
export const REPS_CHAR_UUID = '8308f2a6-0875-4a94-a86f-5c5c5e1b068a'
/** Units advertise with this name prefix. Cable's web app also accepts "Vitruvian". */
export const DEVICE_NAME_PREFIX = 'Vee'

/** Hard limits of the frame format itself, as both references clamp them in their UI. */
export const PROTOCOL_LIMITS = Object.freeze({
  /** kg per cable, the most either reference lets anyone set (Cable LoadCalculator.MAX_KG). */
  maxKgPerCable: 100,
  /** Progression / regression, kg per rep (workoutmachineappfree app.js, ±3). */
  maxProgressionKg: 3,
  /** Working reps per set. Not a machine limit: a sanity bound for this app. */
  maxReps: 30,
  /** Warm-up reps the machine counts before the working reps (Cable-W clamps 1..3). */
  minWarmupReps: 1,
  maxWarmupReps: 3,
  /** Echo eccentric load, percent (both references: 0..150). */
  maxEccentricPct: 150,
})

/** The program-frame modes (the 32-byte load profile at 0x30) plus Echo, which has its own frame. */
export const MODES = ['oldSchool', 'pump', 'tut', 'tutBeast', 'eccentricOnly', 'echo'] as const
export type Mode = (typeof MODES)[number]
export type ProgramMode = Exclude<Mode, 'echo'>

export const MODE_LABELS: Readonly<Record<Mode, string>> = Object.freeze({
  oldSchool: 'Old School',
  pump: 'Pump',
  tut: 'TUT',
  tutBeast: 'TUT Beast',
  eccentricOnly: 'Eccentric Only',
  echo: 'Echo',
})

export const ECHO_LEVELS = ['hard', 'harder', 'hardest', 'epic'] as const
export type EchoLevel = (typeof ECHO_LEVELS)[number]

/** Gain and cap per Echo level. TrainerProtocol.kt EchoLevel; workoutmachineappfree modes.js getEchoParams. */
const ECHO_PARAMS: Readonly<Record<EchoLevel, { gain: number, cap: number }>> = {
  hard: { gain: 1.0, cap: 50.0 },
  harder: { gain: 1.25, cap: 40.0 },
  hardest: { gain: 1.667, cap: 30.0 },
  epic: { gain: 3.333, cap: 15.0 },
}

// Mode profiles: 4 groups of (u16, u16, f32). Identical in TrainerProtocol.kt modeProfile and
// workoutmachineappfree modes.js getModeProfile. Their meaning is undocumented in both (they look
// like velocity and force-curve thresholds captured from the official app).
const PROFILES: Readonly<Record<ProgramMode, readonly number[]>> = {
  oldSchool: [0, 20, 3.0, 75, 600, 50.0, -1300, -1200, 100.0, -260, -110, 0.0],
  pump: [50, 450, 10.0, 500, 600, 50.0, -700, -550, 1.0, -100, -50, 1.0],
  tut: [250, 350, 7.0, 450, 600, 50.0, -900, -700, 70.0, -100, -50, 14.0],
  tutBeast: [150, 250, 7.0, 350, 450, 50.0, -900, -700, 70.0, -100, -50, 28.0],
  eccentricOnly: [50, 550, 50.0, 650, 750, 10.0, -900, -700, 70.0, -100, -50, 20.0],
}

// ---------------------------------------------------------------------------------------------
// Small commands

/**
 * Reset, `0A 00 00 00`. Both references send this to end a set ("stop command is same as init",
 * workoutmachineappfree device.js:270-279; Cable-W WebTrainerGateway.kt:568-570 in `finally`;
 * Cable-A BleRepositoryImpl.kt:708-756). This module uses it as the release command.
 * UNVERIFIED that it releases the load on every unit and firmware; the alternative is
 * officialStopFrame().
 */
export function resetFrame(): Uint8Array {
  return Uint8Array.of(0x0a, 0x00, 0x00, 0x00)
}

/**
 * Init, the same bytes as reset (TrainerProtocol.kt init(); workoutmachineappfree protocol.js
 * buildInitCommand). workoutmachineappfree sends it on connect, then initPresetFrame() 50 ms later;
 * Cable's Android app sends nothing on connect ("official app doesn't use 0x0A handshake").
 * UNVERIFIED which is right. The session sends nothing on connect: anything it sends needs a
 * confirmation, except the release.
 */
export const initFrame = resetFrame

/**
 * The 34-byte "init preset" (TrainerProtocol.kt initPreset(); workoutmachineappfree protocol.js
 * buildInitPreset). It is byte for byte the LED colour frame (command 0x11) for the pink preset
 * at brightness 0.4, so it sets the lights and nothing else. Not sent by the session.
 */
export function initPresetFrame(): Uint8Array {
  return Uint8Array.of(
    0x11, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00,
    0xcd, 0xcc, 0xcc, 0x3e, // 0.4 as float32 LE
    0xff, 0x00, 0x4c, 0xff, 0x23, 0x8c, 0xff, 0x8c, 0x8c,
    0xff, 0x00, 0x4c, 0xff, 0x23, 0x8c, 0xff, 0x8c, 0x8c,
  )
}

/** The command the safety layer sends to let the cables go. See resetFrame (UNVERIFIED). */
export const releaseFrame = resetFrame

/**
 * The "official" stop, `50 00`, per Cable's comments (TrainerProtocol.kt officialStop). UNVERIFIED:
 * no code path in either reference sends it. Not used by the set flow; here for the test checklist.
 */
export function officialStopFrame(): Uint8Array {
  return Uint8Array.of(0x50, 0x00)
}

/**
 * `03 00 00 00` and `05 00 00 00` (TrainerProtocol.kt start()/stop()). UNVERIFIED: used only by
 * Cable's protocol tester and unit tests. In both working apps, sending the mode frame IS the
 * start. Not used by the set flow.
 */
export function testerStartFrame(): Uint8Array {
  return Uint8Array.of(0x03, 0x00, 0x00, 0x00)
}
/** See testerStartFrame. UNVERIFIED, not used by the set flow. */
export function testerStopFrame(): Uint8Array {
  return Uint8Array.of(0x05, 0x00, 0x00, 0x00)
}

// ---------------------------------------------------------------------------------------------
// Validation

function intIn(name: string, v: number, min: number, max: number): number {
  if (!Number.isInteger(v) || v < min || v > max) throw new RangeError(`${name} must be an integer ${min}..${max}, got ${v}`)
  return v
}

function finiteIn(name: string, v: number, min: number, max: number): number {
  if (typeof v !== 'number' || !Number.isFinite(v) || v < min || v > max) throw new RangeError(`${name} must be a finite number ${min}..${max}, got ${v}`)
  return v
}

/** Float32 rounding, to compare a value with what the frame will actually carry. */
export const f32 = (v: number): number => Math.fround(v)

// ---------------------------------------------------------------------------------------------
// Program frame (Old School, Pump, TUT, TUT Beast, Eccentric Only)

export interface ProgramParams {
  mode: ProgramMode
  /** Working reps. Ignored when `unlimited`. */
  reps: number
  /** Warm-up reps the machine counts first (1..3). */
  warmupReps: number
  /**
   * Just Lift: no rep target (0xFF at 0x04), as workoutmachineappfree protocol.js:61-63 and Cable
   * TrainerProtocol.kt:60 send it. The safety layer allows it only for an open set (SetPlan.open),
   * which the session itself ends (session.ts).
   */
  unlimited?: boolean
  /** kg per cable. The machine applies the same weight to both cables. */
  kgPerCable: number
  /**
   * kg per rep. UNVERIFIED semantics: Cable sends `kgPerCable - progressionKg` at 0x58 (so a
   * negative progression RAISES the starting load), workoutmachineappfree sends `kgPerCable` as is.
   * This builder follows Cable so its golden bytes hold; the safety layer only allows 0.
   */
  progressionKg?: number
}

/** The kg per cable a program frame will carry at 0x58 (Cable's rule, see ProgramParams). */
export function encodedKgPerCable(kgPerCable: number, progressionKg = 0): number {
  return progressionKg !== 0 ? kgPerCable - progressionKg : kgPerCable
}

/**
 * The 96-byte program frame, command 0x04 (TrainerProtocol.kt programParams; workoutmachineappfree
 * protocol.js buildProgramParams). Throws RangeError on anything out of range, including an
 * encoded weight above 100 kg after progression, and a rep byte that would reach 0xFF.
 */
export function programFrame(p: ProgramParams): Uint8Array {
  const profile = PROFILES[p.mode]
  if (!profile) throw new RangeError(`unknown program mode ${String(p.mode)}`)
  const warmup = intIn('warmupReps', p.warmupReps, PROTOCOL_LIMITS.minWarmupReps, PROTOCOL_LIMITS.maxWarmupReps)
  const unlimited = p.unlimited === true
  const reps = unlimited ? 0 : intIn('reps', p.reps, 1, PROTOCOL_LIMITS.maxReps)
  const kg = finiteIn('kgPerCable', p.kgPerCable, 0, PROTOCOL_LIMITS.maxKgPerCable)
  const prog = finiteIn('progressionKg', p.progressionKg ?? 0, -PROTOCOL_LIMITS.maxProgressionKg, PROTOCOL_LIMITS.maxProgressionKg)
  const adjusted = finiteIn('encoded kgPerCable', encodedKgPerCable(kg, prog), 0, PROTOCOL_LIMITS.maxKgPerCable)
  // 0xFF means "no target"; a real count must never wrap into it.
  const repByte = unlimited ? 0xff : intIn('reps + warmupReps', reps + warmup, 1, 0xfe)

  const f = new Uint8Array(96)
  const v = new DataView(f.buffer)
  v.setUint32(0x00, 0x04, true)
  v.setUint8(0x04, repByte)
  v.setUint8(0x05, 0x03)
  v.setUint8(0x06, 0x03)
  v.setFloat32(0x08, 5.0, true)
  v.setFloat32(0x0c, 5.0, true)
  v.setFloat32(0x1c, 5.0, true)
  // Constants from the captured frame (both references): FA 00 FA 00 C8 00 1E 00, twice, then FA 00 50 00.
  for (const [at, b] of [[0x14, 0xfa], [0x16, 0xfa], [0x18, 0xc8], [0x1a, 0x1e], [0x24, 0xfa], [0x26, 0xfa], [0x28, 0xc8], [0x2a, 0x1e], [0x2c, 0xfa], [0x2e, 0x50]] as const) {
    v.setUint8(at, b)
  }
  for (let g = 0; g < 4; g++) {
    const at = 0x30 + g * 8
    v.setInt16(at, profile[g * 3] ?? 0, true)
    v.setInt16(at + 2, profile[g * 3 + 1] ?? 0, true)
    v.setFloat32(at + 4, profile[g * 3 + 2] ?? 0, true)
  }
  v.setFloat32(0x54, adjusted + 10.0, true) // "effective" kg: per cable + 10 (both references)
  v.setFloat32(0x58, adjusted, true) // kg per cable
  v.setFloat32(0x5c, prog, true)
  return f
}

// ---------------------------------------------------------------------------------------------
// Echo frame

export interface EchoParams {
  level: EchoLevel
  /** Warm-up reps (1..3). */
  warmupReps: number
  /** Working reps. Ignored when `unlimited`. */
  reps: number
  unlimited?: boolean
  /** Eccentric load in percent, 0..150. Echo can overload the way down by design. */
  eccentricPct: number
}

/**
 * The 32-byte Echo frame, command 0x4E (TrainerProtocol.kt echoControl; workoutmachineappfree
 * protocol.js buildEchoControl). It carries no weight: the machine adapts the load to the lifter.
 */
export function echoFrame(p: EchoParams): Uint8Array {
  const lv = ECHO_PARAMS[p.level]
  if (!lv) throw new RangeError(`unknown echo level ${String(p.level)}`)
  const warmup = intIn('warmupReps', p.warmupReps, PROTOCOL_LIMITS.minWarmupReps, PROTOCOL_LIMITS.maxWarmupReps)
  const unlimited = p.unlimited === true
  const reps = unlimited ? 0xff : intIn('reps', p.reps, 1, PROTOCOL_LIMITS.maxReps)
  const ecc = intIn('eccentricPct', p.eccentricPct, 0, PROTOCOL_LIMITS.maxEccentricPct)

  const f = new Uint8Array(32)
  const v = new DataView(f.buffer)
  v.setUint32(0x00, 0x4e, true)
  v.setUint8(0x04, warmup)
  v.setUint8(0x05, reps)
  v.setUint16(0x08, ecc, true)
  v.setUint16(0x0a, 50, true) // concentric %, constant in both references
  v.setFloat32(0x0c, 0.1, true) // smoothing
  v.setFloat32(0x10, lv.gain, true)
  v.setFloat32(0x14, lv.cap, true)
  v.setFloat32(0x18, 0.0, true) // floor
  v.setFloat32(0x1c, -100.0, true) // negative limit
  return f
}

// ---------------------------------------------------------------------------------------------
// Telemetry

/** Sample status bits, read only by Cable-A (VitruvianBleManager.kt:1490-1518). Meanings UNVERIFIED. */
export const STATUS = Object.freeze({
  DELOAD_OCCURRED: 0x8000,
  DELOAD_WARN: 0x0040,
  SPOTTER_ACTIVE: 0x0020,
})

/** One reading of both cables. Positions in mm, loads in kg. */
export interface Sample {
  ticks: number
  positionA: number
  loadA: number
  positionB: number
  loadB: number
  /** Status flags (u16 at 16), 0 when the frame is shorter than 18 bytes. */
  status: number
  deloadOccurred: boolean
  deloadWarn: boolean
  spotterActive: boolean
}

const view = (b: Uint8Array): DataView => new DataView(b.buffer, b.byteOffset, b.byteLength)

/**
 * Parses the sample characteristic (TrainerProtocol.kt parseSample); null when shorter than 16.
 * Positions are signed s16 / 10 (mm), as Cable reads them. UNVERIFIED against workoutmachineappfree,
 * which reads them unsigned and drops values over 50000 as spikes (i.e. small negative positions).
 */
export function parseSample(b: Uint8Array): Sample | null {
  if (b.byteLength < 16) return null
  const v = view(b)
  const status = b.byteLength >= 18 ? v.getUint16(16, true) : 0
  return {
    ticks: v.getUint16(0, true) + v.getUint16(2, true) * 0x10000,
    positionA: f32(v.getInt16(4, true) / 10),
    loadA: f32(v.getUint16(8, true) / 100),
    positionB: f32(v.getInt16(10, true) / 10),
    loadB: f32(v.getUint16(14, true) / 100),
    status,
    deloadOccurred: (status & STATUS.DELOAD_OCCURRED) !== 0,
    deloadWarn: (status & STATUS.DELOAD_WARN) !== 0,
    spotterActive: (status & STATUS.SPOTTER_ACTIVE) !== 0,
  }
}

/** Rep counters. The 24-byte format is current; 6+ bytes is legacy firmware (Cable issue #187). */
export interface Reps {
  up: number
  down: number
  rangeTop: number
  rangeBottom: number
  /** Warm-up reps counted by the machine (24-byte format only). */
  romCount: number
  /** Working reps counted by the machine (24-byte format only). */
  setCount: number
  isLegacy: boolean
}

/**
 * Parses the reps characteristic (TrainerProtocol.kt parseReps). Legacy frames read u16 at byte 0
 * and byte 4, as Cable does; workoutmachineappfree reads the same bytes (as u16[0] and u16[2]).
 */
export function parseReps(b: Uint8Array): Reps | null {
  const v = view(b)
  if (b.byteLength >= 24) {
    return {
      up: v.getInt32(0, true),
      down: v.getInt32(4, true),
      rangeTop: v.getFloat32(8, true),
      rangeBottom: v.getFloat32(12, true),
      romCount: v.getUint16(16, true),
      setCount: v.getUint16(20, true),
      isLegacy: false,
    }
  }
  if (b.byteLength >= 6) {
    return { up: v.getUint16(0, true), down: v.getUint16(4, true), rangeTop: 0, rangeBottom: 0, romCount: 0, setCount: 0, isLegacy: true }
  }
  return null
}

/** Lowercase hex, for logs and tests. */
export function toHex(b: Uint8Array): string {
  let s = ''
  for (const x of b) s += x.toString(16).padStart(2, '0')
  return s
}

/** Hex string to bytes, for tests and fakes. */
export function fromHex(h: string): Uint8Array {
  const clean = h.replace(/\s+/g, '')
  if (clean.length % 2 !== 0 || /[^0-9a-f]/i.test(clean)) throw new RangeError('bad hex')
  const out = new Uint8Array(clean.length / 2)
  for (let i = 0; i < out.length; i++) out[i] = parseInt(clean.slice(i * 2, i * 2 + 2), 16)
  return out
}
