// One phone driving one Vitruvian machine, with the safety rules enforced in code:
//
// - Nothing that loads the cables is sent without an explicit confirmation. prepareSet() checks
//   the plan and builds the exact frame into a single-use Confirmation ("Name · weight · mode ·
//   reps · machine. Go?"); confirm() is the coach's "Go" (on the trainer screen: the end of the
//   3-2-1 countdown); startSet() sends only that stored frame. The confirmation expires, and stop,
//   disconnect, backgrounding or a newer prepareSet() void it.
// - stop() is always available: no confirmation, no state precondition, never throws, and does
//   not wait behind a start in progress (it uses the transport's priority lane, writeUrgent, when
//   there is one). If the release cannot be delivered it says so loudly (an alarm).
// - Every way a set ends goes through stop(): target reps reached, stall, a status warning bit,
//   set too long, telemetry gone quiet, app backgrounded or locked, a write that failed mid-start,
//   and for an open set (no rep target) the handles left at the bottom.
// - Where in the rep a set ends on its own (owner field report, build 7: "the weight went off from
//   the wrong part"): never at the top. A set that reached its target releases once the handles are
//   back in the bottom band (5 % of the learned range, as workoutmachineappfree's bottom zone,
//   app.js:919-930), or COMPLETE_GRACE_MS after the last rep counted, whichever comes first. The
//   machine itself finishes a counted set at the bottom of the last rep ("the machine thinks the set
//   isn't finished until the bottom of the final rep", workoutmachineappfree app.js:1066).
// - Open sets (Just Lift with no limit, frame rep byte 0xFF): the machine never ends them, so the
//   session does, only with the handles down: 5 s in the bottom band after the calibration reps
//   (workoutmachineappfree app.js:898-968). No stall stop mid-range, and the time limit waits for
//   the bottom too (then it ends as at rest); only STOP, the faults (status bits, telemetry lost, link lost, backgrounded,
//   a failed write) and the hard backstop (OPEN_HARD_LIMIT_FACTOR × the time limit) release
//   anywhere else.
// - The protocol's own maximum on weight (100 kg per cable) and a step limit on a weight change
//   during a set (safety.ts). No per-person caps (owner, 2026-12-11).
// - A disconnect cannot release anything (the link is gone). It raises an alarm; what the
//   machine does with the load then is UNVERIFIED (docs/dev/vitruvian.md).
//
// The sequences follow workoutmachineappfree, the reference Michael has run on his own machine
// (device.js, app.js): on connect `0A 00 00 00`, 50 ms, the 34-byte init preset (sendInit,
// device.js:252-267); a set starts with its mode frame alone (startProgram / startEcho,
// device.js:282-345); it stops with `0A 00 00 00` (sendStopCommand, device.js:270-279). Every
// write is with response (device.js:221-234). Cable's web app differs: it sends the reset 50 ms
// before every mode frame (WebTrainerGateway.kt:506-512); `resetBeforeStart` gives that, off by
// default. The one Cable-only behaviour used is the weight change during the warm-up, which
// workoutmachineappfree does not have: reset, 50 ms, the new frame (WebTrainerGateway.kt:519).
import { assertVitruvianEnabled } from './flag.ts'
import { initPresetFrame, officialStopFrame, parseReps, parseSample, releaseFrame, resetFrame, toHex, type Mode, type Reps, type Sample } from './protocol.ts'
import { BottomRest, REST, StallDetector, checkLiveStep, checkPlan, confirmationSummary, resolveLimits, type SafetyLimits, type SetPlan } from './safety.ts'
import { PositionRepCounter, type RepTempo } from './reps.ts'
import type { VitruvianTransport } from './transport.ts'

export type SessionState = 'disconnected' | 'idle' | 'starting' | 'running' | 'faulted'

export type StopReason =
  | 'user' | 'complete' | 'stall' | 'deload' | 'status' | 'set-timeout' | 'telemetry-timeout'
  | 'backgrounded' | 'start-failed' | 'disconnect' | 'gate-lost'
  /** An open set (no rep target) ended with the handles left at the bottom. */
  | 'rest'

/**
 * After the last rep of a counted set: the longest the session waits for the handles to reach the
 * bottom band before it releases anyway (a slow eccentric, or a range it never learned).
 */
export const COMPLETE_GRACE_MS = 3_000
/** A sample counts toward the set's mean load from this load on, kg per cable (the slack between reps does not). */
export const LOADED_KG = 0.5
/** An open set past its time limit ends at the next bottom; past this many times the limit, anywhere. */
export const OPEN_HARD_LIMIT_FACTOR = 2

/** What the coach confirms. Frozen; only the object prepareSet() returned is accepted. */
export interface Confirmation {
  readonly id: string
  readonly summary: string
  readonly lifterId: string
  readonly lifterName: string
  readonly machine: string
  readonly mode: Mode
  /** null for Echo, which carries no weight. */
  readonly kgPerCable: number | null
  /** Working reps; null for an open set (no rep target). */
  readonly reps: number | null
  readonly warmupReps: number
  /** Hex of the exact frame startSet() will send, for the log and for review. */
  readonly frameHex: string
  readonly createdAt: number
  readonly expiresAt: number
}

export interface CommandLogEntry {
  at: number
  kind: 'init' | 'preset' | 'reset' | 'program' | 'release' | 'soft-stop'
  hex: string
  lifterId: string | null
  kgPerCable: number | null
  delivered: boolean
  error?: string
}

export interface Alarm {
  at: number
  kind: 'release-not-delivered' | 'link-lost' | 'link-lost-during-set' | 'telemetry-lost' | 'status-bit'
  message: string
  /** status-bit only: the names of the bits that were set. */
  bits?: string[]
}

export interface StopResult {
  /**
   * True when the transport's write of the release command resolved. That is not proof the cables
   * let go: with write-without-response it only means the bytes left the phone.
   */
  delivered: boolean
  reason: StopReason
}

/** Live numbers for the screen, sent with every sample during a set. */
export interface LiveStats {
  /** Each handle's place in its travel so far, 0..1 (null before it moved enough). Never a length. */
  rangeA: number | null
  rangeB: number | null
  /** The last rep's tempo, or null before the first. */
  tempo: RepTempo | null
  /** Highest load field seen on either cable during this set (parseSample: u16 / 100). */
  peakKg: number
  /** The kg per cable now on the machine (null for Echo). */
  kgPerCable: number | null
  /**
   * The load the machine measures on the cable carrying more, kg, this sample (parseSample: u16 / 100).
   * Echo sets its load itself, so this is the only weight there is to show (owner, 2026-12-11).
   */
  loadKg: number
  /** The highest load of the last rep counted (of the rep under way before the first), kg. */
  repPeakKg: number
}

/** How a set ended, for the screen and the workout log. */
export interface SetResult {
  reason: StopReason
  delivered: boolean
  lifterId: string
  mode: Mode
  /** The last kg per cable sent (after any change during the set); null for Echo. */
  kgPerCable: number | null
  warmup: number
  working: number
  /** The rep target; null for an open set. */
  target: number | null
  startedAt: number
  endedAt: number
  peakKg: number
  /** The mean measured load while the cables were loaded, kg per cable (0 with no loaded sample). */
  avgKg: number
  /** Where the counts came from: the machine's notifications or the positions. */
  repSource: 'machine' | 'position'
  /** Echo only: the level and eccentric percent it ran. */
  echoLevel?: string
  eccentricPct?: number
}

export interface SessionEvents {
  state: (s: SessionState) => void
  alarm: (a: Alarm) => void
  command: (c: CommandLogEntry) => void
  /** `range`: the machine's own learned range (24-byte notifications only; unit UNVERIFIED, cable-bars.ts). */
  reps: (r: { warmup: number, working: number, target: number | null, source: 'machine' | 'position', range?: { top: number, bottom: number } }) => void
  sample: (s: Sample) => void
  live: (l: LiveStats) => void
  stopped: (r: StopResult) => void
  finished: (r: SetResult) => void
}

export interface SessionOptions {
  limits?: Partial<SafetyLimits>
  /** Defaults to Date.now. */
  now?: () => number
  /** Send the reset 50 ms before each mode frame, as Cable's web app does. Off: workoutmachineappfree. */
  resetBeforeStart?: boolean
  /** Gap between the reset and the mode frame, and inside the init sequence (both references: 50 ms). */
  resetGapMs?: number
  /** Gap between sample reads, when the session polls (Cable-W and workoutmachineappfree: 100 ms). */
  pollMs?: number
  /** How long stop() waits for the release write before calling it not delivered. */
  releaseTimeoutMs?: number
}

interface Pending {
  frame: Uint8Array
  confirmed: boolean
  plan: SetPlan
  kgPerCable: number | null
}

/** Still in the calibration (form check) reps: fewer than the target counted, and no working rep yet. */
const calibrating = (s: { warmup: number, warmupTarget: number, working: number }): boolean => s.warmup < s.warmupTarget && s.working === 0

interface RunningSet {
  lifterId: string
  plan: SetPlan
  mode: Mode
  kgPerCable: number | null
  /** null: an open set, no rep target. */
  target: number | null
  warmupTarget: number
  warmup: number
  working: number
  lastReps: Reps | null
  machineReps: boolean
  counter: PositionRepCounter
  peakKg: number
  /** This rep's highest load so far, and the last counted rep's (LiveStats.repPeakKg). */
  repPeakNow: number
  lastRepPeak: number | null
  /** The loaded samples' sum and count, for the set's mean load. */
  loadSum: number
  loadN: number
  startedAt: number
  lastTelemetryAt: number
  stall: StallDetector
  /** Open sets: the handles left at the bottom. */
  rest: BottomRest
  /** When the target was reached (the release waits for the bottom band); null before. */
  endingAt: number | null
  /** Open sets past the time limit: ends at the next bottom. */
  overtime: boolean
  /** Set while a weight change is being sent, so a second one waits its turn. */
  changing: boolean
}

/** STOP: another release beside one with no answer yet, and the wait for telemetry showing the cables let go. */
export const RELEASE_RETRY_MS = 300
/** STOP: a release write that failed is tried again after this. */
const RELEASE_RETRY_FAILED_MS = 50
/** STOP: releases sent again at most this many times when no telemetry shows the cables let go. */
export const RELEASE_CONFIRM_TRIES = 2

const sleep = (ms: number): Promise<void> => new Promise(r => setTimeout(r, ms))

/** Why an idle handle watch ended (Auto's "Lift to start", watchHandles). */
export type HandleWatchEnd = 'stopped' | 'stop' | 'disconnect' | 'set' | 'hidden' | 'shutdown'
/** One idle handle watch: every sample while idle goes to `sample`; `end` once, when it ends for any reason but its own unwatch. */
export interface HandleWatcher {
  sample: (s: Sample, at: number) => void
  end?: (why: HandleWatchEnd) => void
}

let nextId = 1

/** Status bits that end a set (STATUS in protocol.ts; Cable-A VitruvianBleManager.kt:1490-1518). */
const STOP_BITS: ReadonlyArray<[keyof Sample, string]> = [['deloadOccurred', 'DELOAD'], ['deloadWarn', 'WARN'], ['spotterActive', 'SPOTTER']]

export class VitruvianSession {
  readonly limits: Readonly<SafetyLimits>
  private readonly t: VitruvianTransport
  private readonly now: () => number
  private readonly resetBeforeStart: boolean
  private readonly resetGapMs: number
  private readonly pollMs: number
  private readonly releaseTimeoutMs: number
  private _state: SessionState = 'disconnected'
  private pending = new WeakMap<Confirmation, Pending>()
  private current: Confirmation | null = null
  private set: RunningSet | null = null
  /** Bumped by every stop; a start in progress compares it to know it was stopped. */
  private stopGen = 0
  /** After a release: waiting for telemetry that shows the cables let go (watchRelease). */
  private releaseWatch: { gen: number, threshold: number, tries: number, timer: ReturnType<typeof setTimeout> | null } | null = null
  private watchdog: ReturnType<typeof setInterval> | null = null
  private unsubs: Array<() => void> = []
  private pushesSamples: boolean
  /** Auto's idle handle watches (watchHandles): samples while idle, no set loaded. */
  private watchers = new Set<HandleWatcher>()
  private watchGen = 0
  /** Releases written and not yet answered (a resend after a set may still be on its way). */
  private releasesInFlight = 0
  /** The range the last set learned from the positions (its bottom band), for the next "Lift to start". */
  private _lastRange: { bottom: number, top: number } | null = null
  private listeners: { [K in keyof SessionEvents]: Set<SessionEvents[K]> } = {
    state: new Set(), alarm: new Set(), command: new Set(), reps: new Set(), sample: new Set(), live: new Set(), stopped: new Set(), finished: new Set(),
  }
  /** Every command written or attempted, for incident review. */
  readonly log: CommandLogEntry[] = []

  /** Throws VitruvianDisabledError when the flag is off: nothing can be sent from a session that does not exist. */
  constructor(transport: VitruvianTransport, opts: SessionOptions = {}) {
    assertVitruvianEnabled()
    this.t = transport
    this.limits = resolveLimits(opts.limits)
    this.now = opts.now ?? Date.now
    this.resetBeforeStart = opts.resetBeforeStart === true
    this.resetGapMs = opts.resetGapMs ?? 50
    this.pollMs = opts.pollMs ?? 100
    this.releaseTimeoutMs = opts.releaseTimeoutMs ?? 1500
    this.unsubs.push(
      transport.onDisconnect(() => this.handleDisconnect()),
      transport.onReps(b => this.handleReps(b)),
    )
    // A transport that polls on its own (the Web Bluetooth control link) pushes every sample.
    this.pushesSamples = typeof transport.onSample === 'function'
    if (transport.onSample) this.unsubs.push(transport.onSample(b => this.handleSample(b)))
    if (transport.connected) this._state = 'idle'
  }

  get state(): SessionState { return this._state }

  /** The kg per cable on the machine now, or null when no weighted set runs. */
  get loadedKg(): number | null { return this.set?.kgPerCable ?? null }

  /** The range the last finished set learned from the handles (PositionRepCounter.learned), or null. */
  get lastRange(): { bottom: number, top: number } | null { return this._lastRange }

  /**
   * A release may still land: the watch after a stop is still checking the cables let go, or a
   * release write has not been answered. Auto never arms a new set while this holds, so a late
   * `0A 00 00 00` cannot meet the next frame.
   */
  get releaseBusy(): boolean { return this.releaseWatch !== null || this.releasesInFlight > 0 }

  /**
   * Auto's idle handle watch ("Lift to start"): while idle (connected, no set loaded, nothing
   * starting) and no release may still land, every sample goes to `w.sample`. Sends nothing. Ends
   * (with `w.end(why)`) on any stop, a set starting, a disconnect, the page hidden or a shutdown;
   * the returned function ends it quietly. A transport that does not push samples is polled while
   * a watch is on. Returns a no-op when the session is not idle.
   */
  watchHandles(w: HandleWatcher): () => void {
    if (this._state !== 'idle' || !this.t.connected) {
      try { w.end?.(this.t.connected ? 'set' : 'disconnect') } catch { /* the screen's own trouble */ }
      return () => {}
    }
    this.watchers.add(w)
    if (!this.pushesSamples && this.watchers.size === 1) void this.idlePoll(++this.watchGen)
    return () => { this.watchers.delete(w) }
  }

  /** Ends every idle handle watch (each hears why). */
  endHandleWatch(why: HandleWatchEnd): void {
    if (!this.watchers.size) return
    const ws = [...this.watchers]
    this.watchers.clear()
    this.watchGen++
    for (const w of ws) { try { w.end?.(why) } catch { /* the screen's own trouble */ } }
  }

  /** Whether an idle handle watch is on. */
  get watching(): boolean { return this.watchers.size > 0 }

  private async idlePoll(gen: number): Promise<void> {
    while (gen === this.watchGen && this.watchers.size && this._state === 'idle' && this.t.connected) {
      try {
        const b = await this.t.readSample()
        if (b && gen === this.watchGen) this.handleSample(b)
      } catch { /* a failed read: the next one */ }
      await sleep(this.pollMs)
    }
  }

  /** Whether the running set is still in its warm-up (when a weight change may be sent). */
  get inWarmup(): boolean { return !!this.set && calibrating(this.set) }

  on<K extends keyof SessionEvents>(event: K, cb: SessionEvents[K]): () => void {
    this.listeners[event].add(cb)
    return () => { this.listeners[event].delete(cb) }
  }

  private emit<K extends keyof SessionEvents>(event: K, arg: Parameters<SessionEvents[K]>[0]): void {
    for (const cb of [...this.listeners[event]]) {
      try { (cb as (a: typeof arg) => void)(arg) } catch { /* a listener's own trouble */ }
    }
  }

  private setState(s: SessionState): void {
    if (s === this._state) return
    this._state = s
    this.emit('state', s)
  }

  private alarm(kind: Alarm['kind'], message: string, bits?: string[]): void {
    this.emit('alarm', { at: this.now(), kind, message, ...(bits ? { bits } : {}) })
  }

  /** Connects the link. Sends nothing (initialize() is the reference's connect sequence). */
  async connect(): Promise<void> {
    await this.t.connect()
    if (this.t.connected && this._state === 'disconnected') this.setState('idle')
  }

  /**
   * workoutmachineappfree's connect sequence (device.js sendInit:252-267, called by app.js
   * connect:1164): `0A 00 00 00`, 50 ms, the 34-byte init preset (which is the LED colour frame,
   * pink at 0.4: it loads nothing). Only while idle. Rejects when a write fails.
   */
  async initialize(): Promise<void> {
    if (!this.t.connected || this._state !== 'idle') throw new Error(`initialize: machine not ready (${this._state})`)
    const gen = this.stopGen
    await this.sendPlain('init', resetFrame())
    await sleep(this.resetGapMs)
    if (gen !== this.stopGen || this._state !== 'idle') return
    await this.sendPlain('preset', initPresetFrame())
  }

  /** Disconnects after releasing (best effort). */
  async disconnect(): Promise<void> {
    if (this.t.connected) await this.stop('user')
    await this.t.disconnect()
  }

  /**
   * Leaving: the page hidden or closed, the screen gone, the admin check lost. Sends the release
   * first when the link is up (bounded by the release timeout), THEN disconnects, so the stop is
   * not lost to the disconnect. Never throws. A later connect starts idle: no set ever resumes.
   */
  async shutdown(reason: StopReason): Promise<StopResult | null> {
    this.endHandleWatch('shutdown')
    let r: StopResult | null = null
    try { if (this.t.connected) r = await this.stop(reason) } catch { /* stop never throws */ }
    try { await this.t.disconnect() } catch { /* already gone */ }
    return r
  }

  /** Stop listening to the transport. Releases first if anything may be running. */
  async dispose(): Promise<void> {
    if (this.t.connected) await this.stop('user')
    for (const u of this.unsubs) u()
    this.unsubs = []
  }

  // -------------------------------------------------------------------------------------------
  // Confirmation

  /**
   * Checks the plan against the limits and returns the confirmation to show. Sends nothing.
   * Throws RangeError listing every reason when the plan is refused (over the protocol's maximum included: it is
   * refused here, before any frame is encoded). Voids any earlier one.
   */
  prepareSet(plan: SetPlan): Confirmation {
    this.current = null
    this.stopReleaseWatch()
    const check = checkPlan(plan, this.limits)
    if (!check.ok) throw new RangeError(`set refused: ${check.errors.join('; ')}`)
    const at = this.now()
    const c: Confirmation = Object.freeze({
      id: `vc${nextId++}`,
      summary: confirmationSummary(plan, this.t.label),
      lifterId: plan.lifterId,
      lifterName: plan.lifterName.trim(),
      machine: this.t.label,
      mode: plan.mode,
      kgPerCable: check.kgPerCable,
      reps: plan.open === true ? null : plan.reps,
      warmupReps: check.warmupReps,
      frameHex: toHex(check.frame),
      createdAt: at,
      expiresAt: at + this.limits.confirmTtlMs,
    })
    // The plan is copied so changing the caller's object afterwards changes nothing.
    this.pending.set(c, { frame: check.frame, confirmed: false, plan: { ...plan, warmupReps: check.warmupReps }, kgPerCable: check.kgPerCable })
    this.current = c
    return c
  }

  /** The coach's "Go". Returns false (and confirms nothing) for a stale, used or foreign confirmation. */
  confirm(c: Confirmation): boolean {
    const p = this.pending.get(c)
    if (!p || this.current !== c || this.now() > c.expiresAt) return false
    p.confirmed = true
    return true
  }

  /** Drops the confirmation on screen, if any. */
  cancelConfirmation(): void {
    this.current = null
  }

  // -------------------------------------------------------------------------------------------
  // The set

  /**
   * Starts the confirmed set: the confirmed frame, byte for byte (after a reset and a short gap
   * when `resetBeforeStart`). Throws (sending nothing) unless the link is up, no set runs, and `c`
   * is the current, confirmed, unexpired confirmation. Single use. If a write fails it stops and
   * rethrows.
   */
  async startSet(c: Confirmation): Promise<void> {
    const p = this.pending.get(c)
    if (!p || this.current !== c) throw new Error('startSet: not the current confirmation')
    if (!p.confirmed) throw new Error('startSet: not confirmed')
    if (this.now() > c.expiresAt) { this.current = null; throw new Error('startSet: confirmation expired') }
    if (!this.t.connected || this._state !== 'idle') throw new Error(`startSet: machine not ready (${this._state})`)
    // Single use from here on, whatever happens next.
    this.current = null
    this.pending.delete(c)

    const gen = this.stopGen
    // A set starting ends any "Lift to start" watch: it has done its job.
    this.endHandleWatch('set')
    this.setState('starting')
    try {
      if (this.resetBeforeStart) {
        await this.send('reset', resetFrame(), c.lifterId, null)
        if (gen !== this.stopGen) return
        await sleep(this.resetGapMs)
        if (gen !== this.stopGen) return
      }
      await this.send('program', p.frame, c.lifterId, c.kgPerCable)
      if (gen !== this.stopGen) {
        // A stop landed while the frame was in flight; its release may have gone out first.
        // Release again so the last word the machine heard is "let go".
        await this.stop('user')
        return
      }
    } catch (e) {
      if (gen === this.stopGen) await this.stop('start-failed')
      throw e
    }
    const at = this.now()
    this.set = {
      lifterId: c.lifterId, plan: p.plan, mode: c.mode, kgPerCable: p.kgPerCable,
      target: c.reps, warmupTarget: c.warmupReps, warmup: 0, working: 0,
      lastReps: null, machineReps: false, counter: new PositionRepCounter(), peakKg: 0, repPeakNow: 0, lastRepPeak: null, loadSum: 0, loadN: 0,
      startedAt: at, lastTelemetryAt: at, stall: new StallDetector(), rest: new BottomRest(), endingAt: null, overtime: false, changing: false,
    }
    this.setState('running')
    this.startWatchdog()
    if (!this.pushesSamples) void this.pollLoop(gen)
  }

  /**
   * Changes the weight of the running set, the way Cable's web app does (WebTrainerGateway.kt:519,
   * workoutmachineappfree has no such thing): only during the warm-up, by sending the reset, 50 ms,
   * and the same set's frame at the new weight; the warm-up and the counts start over. Refused
   * (RangeError, nothing sent) after the warm-up, for Echo, over the protocol's maximum, or more than
   * `maxLiveStepKg` up in one step. A stop during the change wins.
   */
  async changeWeight(kgPerCable: number): Promise<void> {
    const s = this.set
    if (!s || this._state !== 'running') throw new RangeError('changeWeight: no set is running')
    if (s.kgPerCable === null) throw new RangeError('changeWeight: Echo carries no weight')
    if (!calibrating(s)) throw new RangeError('changeWeight: only during the warm-up')
    if (s.changing) throw new RangeError('changeWeight: a change is already being sent')
    const errors = checkLiveStep(s.kgPerCable, kgPerCable, this.limits.maxKgPerCable, this.limits)
    if (errors.length) throw new RangeError(`weight change refused: ${errors.join('; ')}`)
    const check = checkPlan({ ...s.plan, kgPerCable }, this.limits)
    if (!check.ok) throw new RangeError(`weight change refused: ${check.errors.join('; ')}`)
    const gen = this.stopGen
    s.changing = true
    try {
      await this.send('reset', resetFrame(), s.lifterId, null)
      if (gen !== this.stopGen) return
      await sleep(this.resetGapMs)
      if (gen !== this.stopGen) return
      await this.send('program', check.frame, s.lifterId, kgPerCable)
      if (gen !== this.stopGen) { await this.stop('user'); return }
    } catch (e) {
      if (gen === this.stopGen) await this.stop('start-failed')
      throw e
    } finally {
      s.changing = false
    }
    s.kgPerCable = kgPerCable
    s.plan = { ...s.plan, kgPerCable }
    s.warmup = 0; s.working = 0; s.lastReps = null; s.machineReps = false
    s.counter = new PositionRepCounter(); s.stall.reset(); s.rest.reset()
    s.lastTelemetryAt = this.now()
    this.emit('reps', { warmup: 0, working: 0, target: s.target, source: 'position' })
  }

  /**
   * STOP. Always available, never throws, needs no confirmation. Voids any confirmation, ends any
   * set, and writes the release command, through the transport's priority lane when it has one
   * (so it does not wait behind a write or a read in flight). Resolves with whether the release
   * reached the machine; when it did not, an alarm is raised and the state is 'faulted' (or
   * 'disconnected').
   */
  async stop(reason: StopReason = 'user'): Promise<StopResult> {
    // Whether anything may be loaded: a set running, or a frame on its way (the watch is for those).
    const mayBeLoaded = this.set !== null || this._state === 'running' || this._state === 'starting'
    this.stopGen++
    this.current = null
    const ended = this.set
    this.set = null
    this.stopWatchdog()
    // STOP (any stop) ends "Lift to start": nothing arms after it on its own.
    this.endHandleWatch('stop')
    if (!this.t.connected) {
      this.setState('disconnected')
      this.alarm('release-not-delivered', 'The phone is not connected, so the release command could not be sent. Check the machine by hand.')
      const r = { delivered: false, reason }
      this.emit('stopped', r)
      if (ended) this.finish(ended, r)
      return r
    }
    const frame = releaseFrame()
    const { delivered, error } = await this.sendRelease(frame)
    this.record({ at: this.now(), kind: 'release', hex: toHex(frame), lifterId: null, kgPerCable: null, delivered, error })
    if (delivered) {
      this.setState('idle')
      if (mayBeLoaded) this.watchRelease(ended?.kgPerCable ?? null)
    } else {
      this.setState(this.t.connected ? 'faulted' : 'disconnected')
      this.alarm('release-not-delivered', `The release command did not reach the machine (${error}). Press STOP again or check the machine by hand.`)
    }
    const r = { delivered, reason }
    this.emit('stopped', r)
    if (ended) this.finish(ended, r)
    return r
  }

  /**
   * Writes the release through the priority lane and keeps at it: a failed write is tried again
   * at once (50 ms), and one with no answer within RELEASE_RETRY_MS gets another release sent beside
   * it (on the iPhone the plugin's own limit is 2 s; nothing waits that long for a STOP). The first
   * write that lands counts; after `releaseTimeoutMs` with none, it was not delivered.
   */
  private sendRelease(frame: Uint8Array): Promise<{ delivered: boolean, error?: string }> {
    this.releasesInFlight++
    return new Promise<{ delivered: boolean, error?: string }>(resolve => {
      let done = false
      let lastError = ''
      let retry: ReturnType<typeof setTimeout> | undefined
      const finish = (delivered: boolean, error?: string): void => {
        if (done) return
        done = true
        clearTimeout(retry); clearTimeout(deadline)
        resolve(delivered ? { delivered } : { delivered, error })
      }
      const again = (ms: number): void => { clearTimeout(retry); retry = setTimeout(fire, ms) }
      const fire = (): void => {
        if (done) return
        if (!this.t.connected) { finish(false, lastError || 'not connected'); return }
        let p: Promise<void>
        try { p = this.t.writeUrgent ? this.t.writeUrgent(frame) : this.t.write(frame) } catch (e) { p = Promise.reject(e) }
        p.then(() => finish(true), e => {
          lastError = e instanceof Error ? e.message : String(e)
          if (!done) again(RELEASE_RETRY_FAILED_MS)
        })
        again(RELEASE_RETRY_MS)
      }
      const deadline = setTimeout(() => finish(false, lastError || 'release timed out'), this.releaseTimeoutMs)
      fire()
    }).finally(() => { this.releasesInFlight-- })
  }

  /**
   * After a release landed: the samples the link keeps pushing should show the cables let go (each
   * under half the set's weight, 1 kg at least). Without that within RELEASE_RETRY_MS, the release
   * is sent again, up to RELEASE_CONFIRM_TRIES times. What the machine reads once released is
   * UNVERIFIED, so a resend is only ever one more `0A 00 00 00`, never an alarm on its own.
   */
  private watchRelease(kgPerCable: number | null): void {
    this.stopReleaseWatch()
    const w = { gen: this.stopGen, threshold: Math.max(1, (kgPerCable ?? 0) / 2), tries: 0, timer: null as ReturnType<typeof setTimeout> | null }
    const tick = (): void => {
      if (this.releaseWatch !== w) return
      w.timer = null
      // Never once a next set is armed (Start tapped): a late release must not meet its frame.
      if (w.gen !== this.stopGen || !this.t.connected || this.current || this._state === 'running' || this._state === 'starting') { this.releaseWatch = null; return }
      if (w.tries >= RELEASE_CONFIRM_TRIES) { this.releaseWatch = null; return }
      w.tries++
      const frame = releaseFrame()
      void this.sendRelease(frame).then(async r => {
        this.record({ at: this.now(), kind: 'release', hex: toHex(frame), lifterId: null, kgPerCable: null, delivered: r.delivered, error: r.error ?? 'resent: no telemetry showed the cables let go' })
        await this.softStopFollowUp(w)
        if (this.releaseWatch === w && w.gen === this.stopGen) w.timer = setTimeout(tick, RELEASE_RETRY_MS)
      })
    }
    this.releaseWatch = w
    w.timer = setTimeout(tick, RELEASE_RETRY_MS)
  }

  /**
   * The soft stop `50 00` after a resent release, when the telemetry still did not show the cables
   * let go. Phoenix described it as "releases tension and clears the blinking red light fault
   * state"; smart-fitness stops with it. UNVERIFIED on Michael's machine, so it only ever FOLLOWS
   * `0A 00 00 00` (the stop all three references send), never replaces it, and goes only through the
   * STOP lane (a link without one sends nothing). Never once the next set is armed.
   */
  private async softStopFollowUp(w: { gen: number }): Promise<void> {
    if (this.releaseWatch !== w || w.gen !== this.stopGen || this.current || !this.t.connected || !this.t.writeUrgent) return
    if (this._state === 'running' || this._state === 'starting') return
    const frame = officialStopFrame()
    let delivered = false
    let error: string | undefined
    try { await this.t.writeUrgent(frame); delivered = true } catch (e) { error = e instanceof Error ? e.message : String(e) }
    this.record({ at: this.now(), kind: 'soft-stop', hex: toHex(frame), lifterId: null, kgPerCable: null, delivered, ...(error ? { error } : {}) })
  }

  private stopReleaseWatch(): void {
    if (this.releaseWatch?.timer) clearTimeout(this.releaseWatch.timer)
    this.releaseWatch = null
  }

  /** A sample after a release: the cables let go (both under the threshold) ends the watch. */
  private checkReleased(bytes: Uint8Array): void {
    const w = this.releaseWatch
    if (!w) return
    const sample = parseSample(bytes)
    if (sample && Math.max(sample.loadA, sample.loadB) <= w.threshold) this.stopReleaseWatch()
  }

  private finish(s: RunningSet, r: StopResult): void {
    if (s.counter.learned) this._lastRange = { ...s.counter.learned }
    this.emit('finished', {
      reason: r.reason, delivered: r.delivered, lifterId: s.lifterId, mode: s.mode, kgPerCable: s.kgPerCable,
      warmup: s.warmup, working: s.working, target: s.target, startedAt: s.startedAt, endedAt: this.now(),
      peakKg: s.peakKg, avgKg: s.loadN ? s.loadSum / s.loadN : 0, repSource: s.machineReps ? 'machine' : 'position',
      ...(s.mode === 'echo' ? { echoLevel: s.plan.echoLevel, eccentricPct: s.plan.eccentricPct } : {}),
    })
  }

  // -------------------------------------------------------------------------------------------
  // Lifecycle hooks

  /**
   * Call when the app goes to the background, the screen locks or the page is hidden. A WebView
   * stalls there (polling and the watchdog stop running), so the set is stopped now, while JS
   * still runs. The trainer screen uses bindControlLifecycle (stop whenever the link is up, then
   * disconnect) instead.
   */
  appBackgrounded(): Promise<StopResult> | null {
    this.current = null
    this.endHandleWatch('hidden')
    if (this._state === 'running' || this._state === 'starting') return this.stop('backgrounded')
    return null
  }

  private handleDisconnect(): void {
    const wasActive = this._state === 'running' || this._state === 'starting'
    const ended = this.set
    this.stopGen++
    this.current = null
    this.set = null
    this.stopWatchdog()
    this.endHandleWatch('disconnect')
    this.setState('disconnected')
    if (wasActive) {
      this.alarm('link-lost-during-set', 'The connection dropped during a set. The release could not be sent. Check the machine by hand before anyone lifts.')
      const r = { delivered: false, reason: 'disconnect' as const }
      this.emit('stopped', r)
      if (ended) this.finish(ended, r)
    } else {
      this.alarm('link-lost', 'The connection to the machine dropped.')
    }
  }

  // -------------------------------------------------------------------------------------------
  // Telemetry

  /** Reps notifications (also callable directly by a transport that polls them). */
  handleReps(bytes: Uint8Array): void {
    const s = this.set
    if (!s || this._state !== 'running') return
    const r = parseReps(bytes)
    if (!r) return
    s.lastTelemetryAt = this.now()
    // The machine counts: from now on its numbers win over the positions.
    if (!s.machineReps) { s.machineReps = true; s.lastReps = s.lastReps ?? null }
    // The last rep is in: the counts stay where they are until the release.
    if (s.endingAt !== null) { s.lastReps = r; return }
    const before = s.warmup + s.working
    if (r.isLegacy) {
      // Legacy firmware: count the BOTTOM (rep complete) counter, warm-ups first, as
      // workoutmachineappfree does (app.js:1070-1141, u16[2]). Cable counts the top counter
      // (`up`), which put the count, the cue and the release at the top of the rep.
      const prev = s.lastReps?.down ?? r.down
      const downs = r.down >= prev ? r.down - prev : 0xffff - prev + r.down + 1
      for (let i = 0; i < downs; i++) { if (s.warmup < s.warmupTarget) s.warmup++; else s.working++ }
    } else {
      // A working rep counted means the calibration is over, whatever romCount says (build 15: a
      // romCount that stopped short left "Form check" on while the working reps counted).
      s.working = r.setCount
      s.warmup = s.working > 0 ? s.warmupTarget : Math.min(r.romCount, s.warmupTarget)
    }
    s.lastReps = r
    if (s.warmup + s.working > before) this.repDone(s)
    const range = !r.isLegacy && Number.isFinite(r.rangeTop) && Number.isFinite(r.rangeBottom) && r.rangeTop > r.rangeBottom ? { top: r.rangeTop, bottom: r.rangeBottom } : undefined
    this.emit('reps', { warmup: s.warmup, working: s.working, target: s.target, source: 'machine', ...(range ? { range } : {}) })
    this.reachedTarget(s)
  }

  /** The target is in: mark the set as ending (the release waits for the bottom band, handleSample). */
  private reachedTarget(s: RunningSet): void {
    if (s.target !== null && s.endingAt === null && s.working >= s.target) s.endingAt = this.now()
  }

  /** A rep was counted: its peak load is kept for the screen, and the next rep's starts. */
  private repDone(s: RunningSet): void {
    s.lastRepPeak = s.repPeakNow
    s.repPeakNow = 0
  }

  /** One sample reading (the poll loop or the transport feeds this; exposed for tests). */
  handleSample(bytes: Uint8Array): void {
    this.checkReleased(bytes)
    const s = this.set
    if (!s || this._state !== 'running') {
      // Idle: only an Auto handle watch reads it, and never while a release may still land.
      if (!s && this.watchers.size && this._state === 'idle' && !this.releaseBusy) {
        const idle = parseSample(bytes)
        if (idle) { const at = this.now(); for (const w of [...this.watchers]) { try { w.sample(idle, at) } catch { /* the screen's own trouble */ } } }
      }
      return
    }
    const sample = parseSample(bytes)
    if (!sample) return
    const at = this.now()
    s.lastTelemetryAt = at
    this.emit('sample', sample)
    // Any warning bit ends the set. Meanings UNVERIFIED (Cable-A only reads them).
    const bits = STOP_BITS.filter(([k]) => sample[k]).map(([, name]) => name)
    if (bits.length) {
      this.alarm('status-bit', `The machine raised ${bits.join(' + ')}. The set was stopped.`, bits)
      void this.stop(sample.deloadOccurred ? 'deload' : 'status')
      return
    }
    const loadKg = Math.max(sample.loadA, sample.loadB)
    s.peakKg = Math.max(s.peakKg, loadKg)
    s.repPeakNow = Math.max(s.repPeakNow, loadKg)
    if (loadKg >= LOADED_KG) { s.loadSum += loadKg; s.loadN++ }
    const u = s.counter.update(sample.positionA, sample.positionB, at)
    const f = s.counter.fractions(sample.positionA, sample.positionB)
    const bottom = s.counter.atBottom(sample.positionA, sample.positionB, REST.bottomFrac)
    this.emit('live', { rangeA: f.a, rangeB: f.b, tempo: s.counter.lastTempo, peakKg: s.peakKg, kgPerCable: s.kgPerCable, loadKg, repPeakKg: s.lastRepPeak ?? s.repPeakNow })
    if (u.rep && !s.machineReps && s.endingAt === null) {
      if (s.warmup < s.warmupTarget) s.warmup++
      else s.working++
      this.repDone(s)
      this.emit('reps', { warmup: s.warmup, working: s.working, target: s.target, source: 'position' })
      this.reachedTarget(s)
    }
    // The target is in: release with the handles down, or after the grace whatever.
    if (s.endingAt !== null) {
      if (bottom || at - s.endingAt >= COMPLETE_GRACE_MS) void this.stop('complete')
      return
    }
    if (s.target === null) {
      // Open set: it ends only with the handles down (never mid-rep on its own). Past the time
      // limit it ends at the next bottom, as a normal end (the finish cue, the set logged).
      if (s.overtime && bottom) { void this.stop('rest'); return }
      // Armed after the calibration reps, or once any working rep was counted (a machine whose
      // calibration count never shows still ends at rest).
      if (!calibrating(s)) {
        s.rest.update(bottom, at)
        if (s.rest.shouldStop) void this.stop('rest')
      }
      return
    }
    if (!calibrating(s)) {
      s.stall.update(Math.max(sample.positionA, sample.positionB), at)
      if (s.stall.shouldStop) void this.stop('stall')
    }
  }

  /**
   * One read at a time while this set runs, for a transport that does not poll on its own. Every
   * stop bumps stopGen, so a loop from an earlier set retires on its own (even one stuck in a read
   * that never settles) and never blocks the next.
   */
  private async pollLoop(gen: number): Promise<void> {
    while (gen === this.stopGen && this._state === 'running' && this.t.connected) {
      try {
        const b = await this.t.readSample()
        if (b && gen === this.stopGen) this.handleSample(b)
      } catch { /* a failed read; the telemetry watchdog decides */ }
      await sleep(this.pollMs)
    }
  }

  private startWatchdog(): void {
    this.stopWatchdog()
    const every = Math.max(50, Math.min(250, this.limits.telemetryTimeoutMs / 4))
    this.watchdog = setInterval(() => this.checkWatchdog(), every)
  }

  private stopWatchdog(): void {
    if (this.watchdog !== null) clearInterval(this.watchdog)
    this.watchdog = null
  }

  /** Runs the timeouts once (the interval calls it; exposed for tests). */
  checkWatchdog(): void {
    const s = this.set
    if (!s || this._state !== 'running') return
    const at = this.now()
    const over = at - s.startedAt > this.limits.maxSetMs
    if (s.endingAt !== null && at - s.endingAt >= COMPLETE_GRACE_MS) void this.stop('complete')
    else if (over && (s.target !== null || at - s.startedAt > this.limits.maxSetMs * OPEN_HARD_LIMIT_FACTOR)) void this.stop('set-timeout')
    else if (at - s.lastTelemetryAt > this.limits.telemetryTimeoutMs) {
      this.alarm('telemetry-lost', `No reading from the machine for ${Math.round((at - s.lastTelemetryAt) / 100) / 10} s while loaded. Stop sent.`)
      void this.stop('telemetry-timeout')
    } else if (over) s.overtime = true
  }

  // -------------------------------------------------------------------------------------------

  private async send(kind: 'reset' | 'program', frame: Uint8Array, lifterId: string, kgPerCable: number | null): Promise<void> {
    const entry: CommandLogEntry = { at: this.now(), kind, hex: toHex(frame), lifterId, kgPerCable: kind === 'program' ? kgPerCable : null, delivered: false }
    try {
      await this.t.write(frame.slice())
      entry.delivered = true
    } catch (e) {
      entry.error = e instanceof Error ? e.message : String(e)
      throw e
    } finally {
      this.record(entry)
    }
  }

  private async sendPlain(kind: 'init' | 'preset', frame: Uint8Array): Promise<void> {
    const entry: CommandLogEntry = { at: this.now(), kind, hex: toHex(frame), lifterId: null, kgPerCable: null, delivered: false }
    try {
      await this.t.write(frame.slice())
      entry.delivered = true
    } catch (e) {
      entry.error = e instanceof Error ? e.message : String(e)
      throw e
    } finally {
      this.record(entry)
    }
  }

  private record(e: CommandLogEntry): void {
    this.log.push(e)
    this.emit('command', e)
  }
}

/** The flag-gated way in. Throws VitruvianDisabledError while the flag is off. */
export function createVitruvianSession(transport: VitruvianTransport, opts?: SessionOptions): VitruvianSession {
  return new VitruvianSession(transport, opts)
}

/**
 * Stops the session's set when the page is hidden, frozen or unloaded (screen lock, app switch,
 * tab change). Not on window blur: a notification banner should not drop a load mid-rep.
 * Returns the unbind function.
 */
export function bindPageLifecycle(session: VitruvianSession, doc: Document = document, win: Window = window): () => void {
  const onHide = (): void => { void session.appBackgrounded() }
  const onVis = (): void => { if (doc.visibilityState === 'hidden') onHide() }
  doc.addEventListener('visibilitychange', onVis)
  doc.addEventListener('freeze', onHide)
  win.addEventListener('pagehide', onHide)
  return () => {
    doc.removeEventListener('visibilitychange', onVis)
    doc.removeEventListener('freeze', onHide)
    win.removeEventListener('pagehide', onHide)
  }
}

/**
 * The trainer screen's rule: the page hidden (tab switch, screen lock, app switch), frozen or
 * closed sends the stop whenever the link is up, loaded or not, THEN disconnects
 * (session.shutdown), and calls `onGone` so the screen drops back to "not connected". A reconnect
 * starts idle; nothing resumes. Returns the unbind function.
 */
export function bindControlLifecycle(session: VitruvianSession, onGone: () => void = () => {}, doc: Document = document, win: Window = window): () => void {
  let busy = false
  const leave = (): void => {
    if (busy) return
    busy = true
    void session.shutdown('backgrounded').finally(() => { busy = false; try { onGone() } catch { /* the screen's own trouble */ } })
  }
  const onVis = (): void => { if (doc.visibilityState === 'hidden') leave() }
  doc.addEventListener('visibilitychange', onVis)
  doc.addEventListener('freeze', leave)
  win.addEventListener('pagehide', leave)
  return () => {
    doc.removeEventListener('visibilitychange', onVis)
    doc.removeEventListener('freeze', leave)
    win.removeEventListener('pagehide', leave)
  }
}

/** How long a connected, idle link is kept while the page is hidden before it is let go. */
export const HIDDEN_IDLE_MS = 10 * 60_000

/**
 * The kept link's rule (owner, 2026-12-12: "stay connected until I tap Disconnect"): the page
 * hidden stops a set or a countdown's start at once (the release, as before), but keeps the link;
 * still hidden after `idleMs` (10 minutes), it lets go (shutdown) so the machine is free for the
 * next phone. Shown again before that, the timer is cleared. The page closed or frozen (the app
 * killed) lets go at once. `onGone` runs after a let-go. Returns the unbind function.
 */
export function bindKeptLifecycle(session: VitruvianSession, onGone: () => void = () => {}, { idleMs = HIDDEN_IDLE_MS, onHidden = () => {}, doc = document as Document, win = window as Window }: { idleMs?: number, onHidden?: () => void, doc?: Document, win?: Window } = {}): () => void {
  let timer: ReturnType<typeof setTimeout> | null = null
  let gone = false
  const clear = (): void => { if (timer) { clearTimeout(timer); timer = null } }
  const letGo = (): void => {
    clear()
    if (gone) return
    gone = true
    void session.shutdown('backgrounded').finally(() => { try { onGone() } catch { /* the screen's own trouble */ } })
  }
  const onVis = (): void => {
    if (doc.visibilityState === 'hidden') {
      // A countdown on the screen never fires while hidden (the screen cancels it here).
      try { onHidden() } catch { /* the screen's own trouble */ }
      // Auto's "Lift to start" ends too, and is never resumed when the page comes back.
      session.endHandleWatch('hidden')
      if (session.state === 'running' || session.state === 'starting') void session.stop('backgrounded')
      clear()
      timer = setTimeout(letGo, idleMs)
    } else clear()
  }
  doc.addEventListener('visibilitychange', onVis)
  doc.addEventListener('freeze', letGo)
  win.addEventListener('pagehide', letGo)
  return () => {
    clear()
    doc.removeEventListener('visibilitychange', onVis)
    doc.removeEventListener('freeze', letGo)
    win.removeEventListener('pagehide', letGo)
  }
}
