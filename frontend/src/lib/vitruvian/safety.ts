// The safety rules as pure functions: the limits, the check of a planned set against them, and the
// stall detector. The session (session.ts) applies them; nothing here sends anything.
import {
  PROTOCOL_LIMITS, MODE_LABELS, echoFrame, programFrame,
  type EchoLevel, type Mode,
} from './protocol.ts'

/** Per-session limits. Every one has a hard ceiling that configuration cannot raise. */
export interface SafetyLimits {
  /** Most kg per cable this session will ever send. Ceiling 100 (the protocol's own). */
  maxKgPerCable: number
  /** Most kg per cable for a lifter's first set on this session (nothing to step up from). */
  firstSetMaxKg: number
  /** Most a lifter's weight may rise from their previous set on this session. Drops are always fine. */
  maxStepUpKg: number
  /** Most Echo eccentric percent. Ceiling 150. Echo and Eccentric Only overload on the way down. */
  maxEccentricPct: number
  /** How long a confirmation stays good after it is shown. */
  confirmTtlMs: number
  /** The longest a set may run before it is stopped. */
  maxSetMs: number
  /** Stop when no telemetry (sample or reps) arrived for this long during a set. */
  telemetryTimeoutMs: number
  /** Most a weight change DURING a set may raise the load, per step. Drops are always fine. */
  maxLiveStepKg: number
}

export const LIMIT_CEILINGS: Readonly<SafetyLimits> = Object.freeze({
  maxKgPerCable: PROTOCOL_LIMITS.maxKgPerCable,
  firstSetMaxKg: PROTOCOL_LIMITS.maxKgPerCable,
  maxStepUpKg: 20,
  maxEccentricPct: PROTOCOL_LIMITS.maxEccentricPct,
  confirmTtlMs: 5 * 60_000,
  maxSetMs: 10 * 60_000,
  telemetryTimeoutMs: 10_000,
  maxLiveStepKg: 5,
})

/**
 * Conservative defaults for the first, coach-supervised layer. The weight cap per cable is the
 * admin setting's default (15 kg); the trainer screen passes the admin's own value. The 5 kg cap on
 * the first set EVER on a machine is a separate rule (control.ts DEVICE_FIRST_SET_MAX_KG), passed
 * in as firstSetMaxKg; this default is the first set of a lifter on a session.
 */
export const DEFAULT_LIMITS: Readonly<SafetyLimits> = Object.freeze({
  maxKgPerCable: 15,
  firstSetMaxKg: 15,
  maxStepUpKg: 5,
  maxEccentricPct: 100,
  confirmTtlMs: 60_000,
  maxSetMs: 3 * 60_000,
  telemetryTimeoutMs: 1_500,
  maxLiveStepKg: 2.5,
})

/**
 * A weight from outside the screen's own steppers (voice entry, lib/vitruvian/voice-entry.ts) made
 * into one the screen could have set: snapped to `step` (0.5 kg), at least one step, at most `capKg`
 * (the set's cap: 5 kg on a person's first set on a machine, the admin cap after) and never over the
 * protocol's 100 kg. `clamped` says it was held down (or up) to fit, so the screen can say so.
 * Null for anything that is not a positive finite number. The plan check still runs at Start.
 */
export function clampKgPerCable(kg: number, capKg: number, step = 0.5): { kg: number, clamped: boolean } | null {
  if (typeof kg !== 'number' || !Number.isFinite(kg) || kg <= 0) return null
  const top = Math.min(Number.isFinite(capKg) ? capKg : step, PROTOCOL_LIMITS.maxKgPerCable)
  const ceil = Math.max(step, Math.floor(top / step + 1e-9) * step)
  const snapped = Math.max(step, Math.round(kg / step) * step)
  const out = Math.min(ceil, snapped)
  return { kg: Math.round(out * 100) / 100, clamped: out !== snapped || kg < step / 2 }
}

/** Defaults overridden by `partial`, each checked against its ceiling. Throws RangeError. */
export function resolveLimits(partial: Partial<SafetyLimits> = {}): Readonly<SafetyLimits> {
  const out = { ...DEFAULT_LIMITS, ...partial }
  for (const k of Object.keys(LIMIT_CEILINGS) as Array<keyof SafetyLimits>) {
    const v = out[k]
    if (typeof v !== 'number' || !Number.isFinite(v) || v <= 0 || v > LIMIT_CEILINGS[k]) {
      throw new RangeError(`limit ${k} must be > 0 and <= ${LIMIT_CEILINGS[k]}, got ${v}`)
    }
  }
  if (out.firstSetMaxKg > out.maxKgPerCable) throw new RangeError('firstSetMaxKg cannot exceed maxKgPerCable')
  return Object.freeze(out)
}

/** A planned set as the coach picks it. */
export interface SetPlan {
  /** Who lifts. The step-up rule is per lifter. */
  lifterId: string
  lifterName: string
  mode: Mode
  /** Working reps, 1..30. Ignored (may be null) when `open`. */
  reps: number | null
  /**
   * Open-ended (the trainer's Just Lift with "No limit", owner 2026-12-11): no rep target. The frame
   * carries 0xFF at the rep byte, the machine's own Just Lift value (workoutmachineappfree
   * protocol.js:61-63 and 133-135; Cable TrainerProtocol.kt:60 and 89, golden TrainerProtocolTest.kt:21).
   * The machine then never ends the set itself: the session does (session.ts, "open sets").
   */
  open?: boolean
  /**
   * IGNORED: the machine always does 3 calibration reps ("warm-up" in the protocol) before the
   * working reps, whatever the frame says, so every frame carries 3 (MACHINE_WARMUP_REPS). Kept in
   * the type so an old caller or a stored value cannot break a plan; it never reaches the machine.
   */
  warmupReps?: number
  /** kg per cable. Required for every mode but Echo; Echo carries no weight. */
  kgPerCable?: number
  /** Echo only. */
  echoLevel?: EchoLevel
  /** Echo only, percent. */
  eccentricPct?: number
  /**
   * Only 0 is accepted for now: what the machine does with progression is UNVERIFIED (Cable
   * subtracts it from the base weight, so a negative value raises the load; JS does not).
   */
  progressionKg?: number
}

export type PlanCheck =
  | { ok: true, frame: Uint8Array, kgPerCable: number | null, warmupReps: number }
  | { ok: false, errors: string[] }

/**
 * The calibration reps ("warm-up reps" in the protocol field `warmupReps`) every frame carries: 3,
 * always, as workoutmachineappfree sends (app.js:1261, 1350; protocol.js:65 puts reps + 3 at 0x04).
 * SAFETY (owner, 2026-12-11, TestFlight build 5): the machine does 3 calibration reps whatever the
 * frame says. With 1 in the frame, a 10-rep Old School set was sent 11 at 0x04 (10 + 1); the
 * machine did its 3 and let go of the weight after the 8th working rep (and Echo, sent 1 at 0x04,
 * did not run for him; build 3 sent 3 and it did).
 * So this is not a setting, and nothing a plan carries can change it.
 */
export const MACHINE_WARMUP_REPS = 3

/**
 * Checks a plan against the limits and, if it passes, builds the exact frame that would be sent.
 * `previousKg` is this lifter's last started weight on the session, or null for their first set.
 */
export function checkPlan(plan: SetPlan, limits: SafetyLimits, previousKg: number | null): PlanCheck {
  const errors: string[] = []
  if (!plan || typeof plan !== 'object') return { ok: false, errors: ['no plan'] }
  if (typeof plan.lifterId !== 'string' || !plan.lifterId) errors.push('lifterId is required')
  if (typeof plan.lifterName !== 'string' || !plan.lifterName.trim()) errors.push('lifterName is required')
  if (!(plan.mode in MODE_LABELS)) errors.push(`unknown mode ${String(plan.mode)}`)
  // Always 3, whatever the plan says (MACHINE_WARMUP_REPS): the frame's rep target and the app's
  // count must both match the 3 calibration reps the machine actually does.
  const warmupReps = MACHINE_WARMUP_REPS
  if (plan.progressionKg !== undefined && plan.progressionKg !== 0) errors.push('progression is not allowed yet (UNVERIFIED semantics)')
  if (plan.open !== undefined && typeof plan.open !== 'boolean') errors.push('open must be true or false')
  const open = plan.open === true

  let kg: number | null = null
  if (plan.mode === 'echo') {
    if (plan.kgPerCable !== undefined) errors.push('Echo carries no weight; leave kgPerCable out')
    const ecc = plan.eccentricPct
    if (typeof ecc !== 'number' || !Number.isFinite(ecc)) errors.push('Echo needs eccentricPct')
    else if (ecc > limits.maxEccentricPct) errors.push(`eccentric ${ecc}% is over the ${limits.maxEccentricPct}% limit`)
    if (!plan.echoLevel) errors.push('Echo needs echoLevel')
  } else {
    const w = plan.kgPerCable
    if (typeof w !== 'number' || !Number.isFinite(w)) errors.push('kgPerCable must be a finite number')
    else if (w <= 0) errors.push('kgPerCable must be above 0')
    else {
      kg = w
      if (w > limits.maxKgPerCable) errors.push(`${w} kg is over the ${limits.maxKgPerCable} kg per cable limit`)
      if (previousKg === null) {
        if (w > limits.firstSetMaxKg) errors.push(`${w} kg is over the first-set limit of ${limits.firstSetMaxKg} kg`)
      } else if (w - previousKg > limits.maxStepUpKg + 1e-9) {
        errors.push(`${w} kg is more than ${limits.maxStepUpKg} kg up from the last set (${previousKg} kg)`)
      }
    }
  }
  if (errors.length) return { ok: false, errors }

  // The builders do the format checks (integers, ranges, rep byte) and throw on anything off.
  try {
    const frame = plan.mode === 'echo'
      ? echoFrame({ level: plan.echoLevel as EchoLevel, warmupReps, reps: plan.reps as number, unlimited: open, eccentricPct: plan.eccentricPct as number })
      : programFrame({ mode: plan.mode, warmupReps, reps: plan.reps as number, unlimited: open, kgPerCable: kg as number, progressionKg: 0 })
    return { ok: true, frame, kgPerCable: kg, warmupReps }
  } catch (e) {
    return { ok: false, errors: [e instanceof Error ? e.message : String(e)] }
  }
}

const ECHO_LEVEL_LABELS: Readonly<Record<EchoLevel, string>> = { hard: 'Hard', harder: 'Harder', hardest: 'Hardest', epic: 'Epic' }

const fmtKg = (kg: number): string => (Math.round(kg * 10) / 10).toString()

/**
 * The words of the pre-set check: "Name · weight · mode · reps · machine. Go?". English for now;
 * it goes through t() once a screen shows it. No em dash, per CONTRIBUTING.
 */
export function confirmationSummary(plan: SetPlan, machine: string): string {
  const load = plan.mode === 'echo'
    ? `Echo ${ECHO_LEVEL_LABELS[plan.echoLevel as EchoLevel] ?? ''}, eccentric ${plan.eccentricPct}%`
    : `${fmtKg(plan.kgPerCable ?? 0)} kg per cable · ${MODE_LABELS[plan.mode]}`
  const reps = plan.open === true ? 'No limit' : `${plan.reps} reps`
  return `${plan.lifterName.trim()} · ${load} · ${reps} · ${machine}. Go?`
}

/**
 * A weight change while a set runs: refused (with the reasons) when it is not a finite weight
 * above 0, is over `capKg` (the session cap, or the first-set cap during a first set), or raises
 * the load more than `limits.maxLiveStepKg` in one step. Lowering is always allowed.
 */
export function checkLiveStep(currentKg: number, nextKg: number, capKg: number, limits: SafetyLimits): string[] {
  const errors: string[] = []
  if (typeof nextKg !== 'number' || !Number.isFinite(nextKg) || nextKg <= 0) return ['kgPerCable must be a finite number above 0']
  if (nextKg > capKg + 1e-9) errors.push(`${nextKg} kg is over the ${capKg} kg per cable limit for this set`)
  if (nextKg - currentKg > limits.maxLiveStepKg + 1e-9) errors.push(`${nextKg} kg is more than ${limits.maxLiveStepKg} kg up from ${currentKg} kg in one step`)
  return errors
}

// ---------------------------------------------------------------------------------------------
// Stall detector: Cable's FailureDetector (clean-ui/.../logic/FailureDetector.kt, MIT), the
// "every set" rule only, for sets with a rep target. Open sets (no target) end on BottomRest below
// instead. Arms once a 50 mm range of motion was seen; then handles standing
// still (< 2.5 mm/s) for 5 s end the set; clear movement (> 10 mm/s) resets the countdown.

export const STALL = Object.freeze({ minRangeMm: 50, lowMmS: 2.5, highMmS: 10, seconds: 5 })

export class StallDetector {
  private minPos = Infinity
  private maxPos = -Infinity
  private lastPos: number | null = null
  private lastAt = 0
  private stallSince: number | null = null
  shouldStop = false

  reset(): void {
    this.minPos = Infinity; this.maxPos = -Infinity
    this.lastPos = null; this.lastAt = 0; this.stallSince = null; this.shouldStop = false
  }

  /** `positionMm`: the furthest-out cable. Returns seconds left before the stop, or null. */
  update(positionMm: number, nowMs: number): number | null {
    if (this.shouldStop) return 0
    this.minPos = Math.min(this.minPos, positionMm)
    this.maxPos = Math.max(this.maxPos, positionMm)
    const prev = this.lastPos
    const dt = nowMs - this.lastAt
    this.lastPos = positionMm
    this.lastAt = nowMs
    if (prev === null || dt <= 0) return null
    const velocity = Math.abs(positionMm - prev) / (dt / 1000)
    if (this.maxPos - this.minPos < STALL.minRangeMm) { this.stallSince = null; return null }
    if (velocity < STALL.lowMmS) { if (this.stallSince === null) this.stallSince = nowMs }
    else if (velocity > STALL.highMmS) this.stallSince = null
    if (this.stallSince === null) return null
    const left = STALL.seconds - (nowMs - this.stallSince) / 1000
    if (left <= 0) { this.shouldStop = true; return 0 }
    return Math.ceil(left)
  }
}

// ---------------------------------------------------------------------------------------------
// The end of an open set (no rep target): the handles back at the bottom and left there.
// workoutmachineappfree's Just Lift auto-stop (app.js:898-968, checkAutoStop): a handle within 5 %
// of the bottom of the learned range for 5 s sends the stop; leaving that band resets the timer.
// Cable's FailureDetector has the same rule with 2.5 s and a 10 mm bound; the mm bound is left out
// here because the position unit on his machine is unknown (reps.ts), so only the fraction is used.
// Releasing there is safe: the handles are down, so no one holds the load mid-rep.

export const REST = Object.freeze({ bottomFrac: 0.05, seconds: 5 })

export class BottomRest {
  private since: number | null = null
  shouldStop = false

  reset(): void { this.since = null; this.shouldStop = false }

  /** `atBottom`: the handles are in the bottom band now. Returns seconds left before the stop, or null. */
  update(atBottom: boolean, nowMs: number): number | null {
    if (this.shouldStop) return 0
    if (!atBottom) { this.since = null; return null }
    if (this.since === null) this.since = nowMs
    const left = REST.seconds - (nowMs - this.since) / 1000
    if (left <= 0) { this.shouldStop = true; return 0 }
    return Math.ceil(left)
  }
}
