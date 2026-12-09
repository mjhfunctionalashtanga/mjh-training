// One phone driving one Vitruvian machine, with the safety rules enforced in code:
//
// - Nothing is sent without an explicit confirmation, except the release (stop) command.
//   prepareSet() checks the plan and builds the exact frame into a single-use Confirmation
//   ("Name · weight · mode · reps · machine. Go?"); confirm() is the coach's "Go" tap; startSet()
//   sends only that stored frame. The confirmation expires, and stop, disconnect, backgrounding
//   or a newer prepareSet() void it.
// - stop() is always available: no confirmation, no state precondition, never throws, and does
//   not wait behind a start in progress. If the release cannot be delivered it says so loudly
//   (an alarm) instead of resolving quietly.
// - Every way a set ends goes through stop(): target reps reached, stall, deload flag, set too
//   long, telemetry gone quiet, app backgrounded or locked, a write that failed mid-start.
// - Hard caps on weight and on the step up between a lifter's sets (safety.ts).
// - A disconnect cannot release anything (the link is gone). It raises an alarm; what the
//   machine does with the load then is UNVERIFIED (docs/dev/vitruvian.md).
//
// The set flow follows Cable's web app (WebTrainerGateway.kt lift(), MIT): reset, 50 ms, the mode
// frame; poll the sample one read at a time; always reset at the end.
// UNVERIFIED: whether the reset before each set is needed (Cable's Android app skips it), and
// whether the 500 ms keep-alive / 2 s heartbeat Cable's Android app sends is needed. Neither is
// required for safety here: the reset is a release, and a missing keep-alive would drop the link,
// which raises the disconnect alarm.
import { assertVitruvianEnabled } from './flag.ts'
import { parseReps, parseSample, releaseFrame, resetFrame, toHex, type Mode, type Reps, type Sample } from './protocol.ts'
import { StallDetector, checkPlan, confirmationSummary, resolveLimits, type SafetyLimits, type SetPlan } from './safety.ts'
import type { VitruvianTransport } from './transport.ts'

export type SessionState = 'disconnected' | 'idle' | 'starting' | 'running' | 'faulted'

export type StopReason =
  | 'user' | 'complete' | 'stall' | 'deload' | 'set-timeout' | 'telemetry-timeout'
  | 'backgrounded' | 'start-failed' | 'disconnect'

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
  readonly reps: number
  readonly warmupReps: number
  /** Hex of the exact frame startSet() will send, for the log and for review. */
  readonly frameHex: string
  readonly createdAt: number
  readonly expiresAt: number
}

export interface CommandLogEntry {
  at: number
  kind: 'reset' | 'program' | 'release'
  hex: string
  lifterId: string | null
  kgPerCable: number | null
  delivered: boolean
  error?: string
}

export interface Alarm {
  at: number
  kind: 'release-not-delivered' | 'link-lost' | 'link-lost-during-set'
  message: string
}

export interface StopResult {
  /**
   * True when the transport's write of the release command resolved. That is not proof the cables
   * let go: with write-without-response it only means the bytes left the phone.
   */
  delivered: boolean
  reason: StopReason
}

export interface SessionEvents {
  state: (s: SessionState) => void
  alarm: (a: Alarm) => void
  command: (c: CommandLogEntry) => void
  reps: (r: { warmup: number, working: number, target: number }) => void
  sample: (s: Sample) => void
  stopped: (r: StopResult) => void
}

export interface SessionOptions {
  limits?: Partial<SafetyLimits>
  /** Defaults to Date.now. */
  now?: () => number
  /** Gap between the reset and the mode frame (Cable-W: 50 ms). */
  resetGapMs?: number
  /** Gap between sample reads (Cable-W: 100 ms; Cable-A reads back to back). */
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

interface RunningSet {
  lifterId: string
  target: number
  warmupTarget: number
  warmup: number
  working: number
  lastReps: Reps | null
  startedAt: number
  lastTelemetryAt: number
  stall: StallDetector
}

const sleep = (ms: number): Promise<void> => new Promise(r => setTimeout(r, ms))

let nextId = 1

export class VitruvianSession {
  readonly limits: Readonly<SafetyLimits>
  private readonly t: VitruvianTransport
  private readonly now: () => number
  private readonly resetGapMs: number
  private readonly pollMs: number
  private readonly releaseTimeoutMs: number
  private _state: SessionState = 'disconnected'
  private pending = new WeakMap<Confirmation, Pending>()
  private current: Confirmation | null = null
  private set: RunningSet | null = null
  /** Bumped by every stop; a start in progress compares it to know it was stopped. */
  private stopGen = 0
  private lastKgByLifter = new Map<string, number>()
  private watchdog: ReturnType<typeof setInterval> | null = null
  private unsubs: Array<() => void> = []
  private listeners: { [K in keyof SessionEvents]: Set<SessionEvents[K]> } = {
    state: new Set(), alarm: new Set(), command: new Set(), reps: new Set(), sample: new Set(), stopped: new Set(),
  }
  /** Every command written or attempted, for incident review. */
  readonly log: CommandLogEntry[] = []

  /** Throws VitruvianDisabledError when the flag is off: nothing can be sent from a session that does not exist. */
  constructor(transport: VitruvianTransport, opts: SessionOptions = {}) {
    assertVitruvianEnabled()
    this.t = transport
    this.limits = resolveLimits(opts.limits)
    this.now = opts.now ?? Date.now
    this.resetGapMs = opts.resetGapMs ?? 50
    this.pollMs = opts.pollMs ?? 100
    this.releaseTimeoutMs = opts.releaseTimeoutMs ?? 1500
    this.unsubs.push(
      transport.onDisconnect(() => this.handleDisconnect()),
      transport.onReps(b => this.handleReps(b)),
    )
    if (transport.connected) this._state = 'idle'
  }

  get state(): SessionState { return this._state }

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

  private alarm(kind: Alarm['kind'], message: string): void {
    this.emit('alarm', { at: this.now(), kind, message })
  }

  /** Connects the link. Sends nothing. */
  async connect(): Promise<void> {
    await this.t.connect()
    if (this.t.connected && this._state === 'disconnected') this.setState('idle')
  }

  /** Disconnects after releasing (best effort). */
  async disconnect(): Promise<void> {
    if (this.t.connected) await this.stop('user')
    await this.t.disconnect()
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
   * Throws RangeError listing every reason when the plan is refused. Voids any earlier one.
   */
  prepareSet(plan: SetPlan): Confirmation {
    this.current = null
    const prev = typeof plan?.lifterId === 'string' ? this.lastKgByLifter.get(plan.lifterId) ?? null : null
    const check = checkPlan(plan, this.limits, prev)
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
      reps: plan.reps,
      warmupReps: check.warmupReps,
      frameHex: toHex(check.frame),
      createdAt: at,
      expiresAt: at + this.limits.confirmTtlMs,
    })
    // The plan is copied so changing the caller's object afterwards changes nothing.
    this.pending.set(c, { frame: check.frame, confirmed: false, plan: { ...plan }, kgPerCable: check.kgPerCable })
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
   * Starts the confirmed set: reset, a short gap, then the confirmed frame, byte for byte.
   * Throws (sending nothing) unless the link is up, no set runs, and `c` is the current,
   * confirmed, unexpired confirmation. Single use. If a write fails it stops and rethrows.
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
    this.setState('starting')
    try {
      await this.send('reset', resetFrame(), c)
      if (gen !== this.stopGen) return
      await sleep(this.resetGapMs)
      if (gen !== this.stopGen) return
      await this.send('program', p.frame, c)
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
    if (p.kgPerCable !== null) this.lastKgByLifter.set(c.lifterId, p.kgPerCable)
    const at = this.now()
    this.set = {
      lifterId: c.lifterId, target: c.reps, warmupTarget: c.warmupReps, warmup: 0, working: 0,
      lastReps: null, startedAt: at, lastTelemetryAt: at, stall: new StallDetector(),
    }
    this.setState('running')
    this.startWatchdog()
    void this.pollLoop(gen)
  }

  /**
   * STOP. Always available, never throws, needs no confirmation. Voids any confirmation, ends any
   * set, and writes the release command. Resolves with whether the release reached the machine;
   * when it did not, an alarm is raised and the state is 'faulted' (or 'disconnected').
   */
  async stop(reason: StopReason = 'user'): Promise<StopResult> {
    this.stopGen++
    this.current = null
    this.set = null
    this.stopWatchdog()
    if (!this.t.connected) {
      this.setState('disconnected')
      this.alarm('release-not-delivered', 'The phone is not connected, so the release command could not be sent. Check the machine by hand.')
      const r = { delivered: false, reason }
      this.emit('stopped', r)
      return r
    }
    let delivered = false
    let error: string | undefined
    const frame = releaseFrame()
    try {
      let timer: ReturnType<typeof setTimeout> | undefined
      const timeout = new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error('release timed out')), this.releaseTimeoutMs) })
      try {
        await Promise.race([this.t.write(frame), timeout])
      } finally {
        clearTimeout(timer)
      }
      delivered = true
    } catch (e) {
      error = e instanceof Error ? e.message : String(e)
    }
    this.record({ at: this.now(), kind: 'release', hex: toHex(frame), lifterId: null, kgPerCable: null, delivered, error })
    if (delivered) {
      this.setState('idle')
    } else {
      this.setState(this.t.connected ? 'faulted' : 'disconnected')
      this.alarm('release-not-delivered', `The release command did not reach the machine (${error}). Press STOP again or check the machine by hand.`)
    }
    const r = { delivered, reason }
    this.emit('stopped', r)
    return r
  }

  // -------------------------------------------------------------------------------------------
  // Lifecycle hooks

  /**
   * Call when the app goes to the background, the screen locks or the page is hidden. A WebView
   * stalls there (polling and the watchdog stop running), so the set is stopped now, while JS
   * still runs. See bindPageLifecycle for the web events; on the phones also call this from
   * Capacitor's App 'pause' event (TODO when the transport is wired; @capacitor/app is already a
   * dependency).
   */
  appBackgrounded(): Promise<StopResult> | null {
    this.current = null
    if (this._state === 'running' || this._state === 'starting') return this.stop('backgrounded')
    return null
  }

  private handleDisconnect(): void {
    const wasActive = this._state === 'running' || this._state === 'starting'
    this.stopGen++
    this.current = null
    this.set = null
    this.stopWatchdog()
    this.setState('disconnected')
    if (wasActive) {
      this.alarm('link-lost-during-set', 'The connection dropped during a set. The release could not be sent. Check the machine by hand before anyone lifts.')
      this.emit('stopped', { delivered: false, reason: 'disconnect' })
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
    if (r.isLegacy) {
      // Legacy firmware: count top-counter steps, warm-ups first (Cable-W lift()).
      const ups = Math.max(0, r.up - (s.lastReps?.up ?? r.up))
      for (let i = 0; i < ups; i++) { if (s.warmup < s.warmupTarget) s.warmup++; else s.working++ }
    } else {
      s.warmup = Math.min(r.romCount, s.warmupTarget)
      s.working = r.setCount
    }
    s.lastReps = r
    this.emit('reps', { warmup: s.warmup, working: s.working, target: s.target })
    if (s.working >= s.target) void this.stop('complete')
  }

  /** One sample reading (the poll loop feeds this; exposed for transports and tests). */
  handleSample(bytes: Uint8Array): void {
    const s = this.set
    if (!s || this._state !== 'running') return
    const sample = parseSample(bytes)
    if (!sample) return
    const at = this.now()
    s.lastTelemetryAt = at
    this.emit('sample', sample)
    // UNVERIFIED meaning (Cable-A only). Cable-A sends a stop on it; so do we.
    if (sample.deloadOccurred) { void this.stop('deload'); return }
    if (s.warmup >= s.warmupTarget) {
      s.stall.update(Math.max(sample.positionA, sample.positionB), at)
      if (s.stall.shouldStop) void this.stop('stall')
    }
  }

  /**
   * One read at a time while this set runs. Every stop bumps stopGen, so a loop from an earlier
   * set retires on its own (even one stuck in a read that never settles) and never blocks the next.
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
    if (at - s.startedAt > this.limits.maxSetMs) void this.stop('set-timeout')
    else if (at - s.lastTelemetryAt > this.limits.telemetryTimeoutMs) void this.stop('telemetry-timeout')
  }

  // -------------------------------------------------------------------------------------------

  private async send(kind: 'reset' | 'program', frame: Uint8Array, c: Confirmation): Promise<void> {
    const entry: CommandLogEntry = { at: this.now(), kind, hex: toHex(frame), lifterId: c.lifterId, kgPerCable: kind === 'program' ? c.kgPerCable : null, delivered: false }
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
