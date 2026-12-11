// The Web Bluetooth link that may LOAD the cables (Chrome and Edge on Mac, Windows and Android).
// Only the admin trainer screen reaches it, through control.ts (gate.test.js).
//
// It does what workoutmachineappfree's device.js does, the reference Michael has run on his own
// machine: pick a `Vee…` device, take the service's characteristics, subscribe to the ones that
// notify (device.js:178-218), write every command WITH response when the characteristic allows it
// (device.js:221-234; his machine's 6e400002 is write-with-response), one GATT operation at a time
// (device.js:53-89), and poll the sample every ~100 ms (device.js:422) and the property
// characteristic every 500 ms (device.js:385, the keep-alive both its program and Echo starts
// rely on). Unlike device.js the polling runs from connect on, so the screen sees the handles
// before a set, and one read at a time (a read starts when the last one ended), as Cable's
// Android app found necessary.
//
// Two things on top of the reference:
// - writeUrgent(): the STOP lane. The release does not join the queue: it is written at once, and
//   if the browser answers "operation already in progress" (a program frame still in flight on the
//   same characteristic) it is tried again every 20 ms until it lands. Queued work waits for it.
// - A narrow write filter: only the frames the trainer flow sends (the reset, the init preset,
//   a 96-byte program frame within the weight ceiling given at creation, a 32-byte Echo frame).
//   Anything else (LED colours, `50 00`, `03`/`05`, Cable-A's `00000000` heartbeat) is refused
//   before any Bluetooth call.
import { assertVitruvianEnabled } from './flag.ts'
import {
  COMMAND_CHAR_UUID, DEVICE_NAME_PREFIX, REPS_CHAR_UUID, SAMPLE_CHAR_UUID, SERVICE_UUID,
  initPresetFrame, toHex, PROTOCOL_LIMITS,
} from './protocol.ts'
import {
  navigatorBluetooth, PROPERTY_CHAR_UUID,
  type BleCharacteristic, type BleDevice, type BluetoothLike, type LinkEvent, type LinkState, type VitruvianTransport,
} from './transport.ts'

const RESET_HEX = '0a000000'
/** The soft stop `50 00` (officialStopFrame): only ever on the STOP lane, as the release's follow-up (session.ts). */
const SOFT_STOP_HEX = '5000'

/** Thrown when the control link refuses a frame (see controlWriteProblem). */
export class ControlWriteRefusedError extends Error {
  readonly hex: string
  constructor(hex: string, why: string) {
    super(`Vitruvian: refused to write ${hex.length / 2} bytes (${hex.slice(0, 16)}${hex.length > 16 ? '…' : ''}): ${why}`)
    this.name = 'ControlWriteRefusedError'
    this.hex = hex
  }
}
const PRESET_HEX = toHex(initPresetFrame())

export interface ControlOptions {
  /** Defaults to navigator.bluetooth. Tests pass a fake. */
  bluetooth?: BluetoothLike | null
  onEvent?: (e: LinkEvent) => void
  /** Wait after each completed sample read (ms). device.js polls every 100 ms. */
  sampleIntervalMs?: number
  /** How often to read the property characteristic (ms). device.js: 500 ms. */
  propertyIntervalMs?: number
  /** The most kg per cable a program frame may carry through this link (the admin cap). */
  maxKgPerCable: number
  /** Gap between tries of an urgent write the browser refused as busy. */
  urgentRetryMs?: number
  /** How long the urgent lane keeps trying. */
  urgentTimeoutMs?: number
}

/**
 * Whether the control link may write `bytes`, and why not. The program frame's two weight
 * fields (0x58 kg per cable, 0x54 = kg + 10) must both be within `maxKg`.
 */
export function controlWriteProblem(bytes: Uint8Array, maxKg: number): string | null {
  const hex = toHex(bytes)
  if (hex === RESET_HEX || hex === PRESET_HEX) return null
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  if (bytes.length === 96 && v.getUint32(0, true) === 0x04) {
    const kg = v.getFloat32(0x58, true)
    const eff = v.getFloat32(0x54, true)
    if (!Number.isFinite(kg) || kg < 0 || kg > maxKg + 1e-6) return `program frame carries ${kg} kg per cable, over the ${maxKg} kg cap`
    if (!Number.isFinite(eff) || Math.abs(eff - (kg + 10)) > 1e-3) return 'program frame weight fields disagree'
    if (v.getFloat32(0x5c, true) !== 0) return 'program frame carries progression'
    return null
  }
  if (bytes.length === 32 && v.getUint32(0, true) === 0x4e) return null
  return `not a trainer frame (${bytes.length} bytes, ${hex.slice(0, 8)})`
}

const errText = (e: unknown): string => (e instanceof Error ? `${e.name}: ${e.message}` : String(e))
const bytesOf = (v: DataView): Uint8Array => new Uint8Array(v.buffer.slice(v.byteOffset, v.byteOffset + v.byteLength))
const wait = (ms: number): Promise<void> => new Promise(r => setTimeout(r, ms))
const propList = (p: BleCharacteristic['properties']): string[] =>
  (['read', 'write', 'writeWithoutResponse', 'notify', 'indicate'] as const).filter(k => p[k])

interface BleServerLike { connected: boolean, getPrimaryService(uuid: string): Promise<{ getCharacteristics(): Promise<BleCharacteristic[]> }> }

export class WebBluetoothControlTransport implements VitruvianTransport {
  private bt: BluetoothLike
  private onEvent: (e: LinkEvent) => void
  private sampleIntervalMs: number
  private propertyIntervalMs: number
  private readonly maxKg: number
  private urgentRetryMs: number
  private urgentTimeoutMs: number
  private device: BleDevice | null = null
  private server: BleServerLike | null = null
  private command: BleCharacteristic | null = null
  private sample: BleCharacteristic | null = null
  private property: BleCharacteristic | null = null
  private listeners: Array<[BleCharacteristic, (e: unknown) => void]> = []
  private up = false
  private lastState: LinkState = 'idle'
  private pollGen = 0
  private connGen = 0
  private queueTail: Promise<unknown> = Promise.resolve()
  /**
   * The urgent writes under way; queued operations wait until there are none. A set, not one
   * "current" gate: two overlapping STOPs that finished in order used to leave the first one's
   * settled gate behind, and `while (gate) await gate` then spun forever in microtasks and froze
   * the page (a double tap on STOP, Space held down, a stop during a start).
   */
  private urgents = new Set<Promise<void>>()
  private repSubs = new Set<(b: Uint8Array) => void>()
  private sampleSubs = new Set<(b: Uint8Array) => void>()
  private dropSubs = new Set<() => void>()
  private onGone = (): void => { this.lost('the machine or the browser closed the link') }

  constructor(bluetooth: BluetoothLike, opts: ControlOptions) {
    this.bt = bluetooth
    this.onEvent = opts.onEvent ?? (() => {})
    this.sampleIntervalMs = opts.sampleIntervalMs ?? 100
    this.propertyIntervalMs = opts.propertyIntervalMs ?? 500
    const max = opts.maxKgPerCable
    if (typeof max !== 'number' || !Number.isFinite(max) || max <= 0 || max > PROTOCOL_LIMITS.maxKgPerCable) throw new RangeError(`maxKgPerCable must be > 0 and <= ${PROTOCOL_LIMITS.maxKgPerCable}`)
    this.maxKg = max
    this.urgentRetryMs = opts.urgentRetryMs ?? 20
    this.urgentTimeoutMs = opts.urgentTimeoutMs ?? 1500
  }

  get connected(): boolean { return this.up && !!this.server?.connected }
  get label(): string { return this.device?.name || 'Vitruvian' }

  private emit(e: LinkEvent): void {
    if (e.kind === 'state') {
      if (e.state === this.lastState) return
      this.lastState = e.state
    }
    try { this.onEvent(e) } catch { /* a screen error must not break the link */ }
  }

  /** One GATT operation at a time; an urgent write in progress goes first. */
  private queue<T>(op: () => Promise<T>): Promise<T> {
    const go = async (): Promise<T> => {
      while (this.urgents.size) await Promise.all([...this.urgents])
      return op()
    }
    const run = this.queueTail.then(go, go)
    this.queueTail = run.catch(() => {})
    return run
  }

  async connect(): Promise<void> {
    if (this.up) return
    const gen = ++this.connGen
    const still = (): void => { if (gen !== this.connGen) throw new Error('connect cancelled by disconnect') }
    this.emit({ kind: 'state', state: 'connecting' })
    try {
      const device = await this.bt.requestDevice({
        filters: [{ namePrefix: DEVICE_NAME_PREFIX }, { namePrefix: 'Vitruvian' }],
        optionalServices: [SERVICE_UUID],
      })
      still()
      this.device = device
      this.emit({ kind: 'device', name: device.name || '', id: device.id || '' })
      if (!device.gatt) throw new Error('this device has no GATT server')
      device.addEventListener('gattserverdisconnected', this.onGone)
      this.server = await device.gatt.connect() as unknown as BleServerLike
      still()
      const service = await this.server.getPrimaryService(SERVICE_UUID)
      still()
      const chars = await service.getCharacteristics()
      still()
      let reps: BleCharacteristic | null = null
      for (const c of chars) {
        const uuid = c.uuid.toLowerCase()
        this.emit({ kind: 'char', uuid, props: propList(c.properties) })
        if (uuid === COMMAND_CHAR_UUID) this.command = c
        else if (uuid === SAMPLE_CHAR_UUID) this.sample = c
        else if (uuid === PROPERTY_CHAR_UUID) this.property = c
        else if (uuid === REPS_CHAR_UUID) reps = c
      }
      if (!this.command) throw new Error(`command characteristic ${COMMAND_CHAR_UUID} not found`)
      if (!this.sample) throw new Error(`sample characteristic ${SAMPLE_CHAR_UUID} not found`)
      this.up = true
      const notifying = chars.filter(c => (c.properties.notify || c.properties.indicate) && c !== this.command)
      notifying.sort((a, b) => (a === reps ? -1 : b === reps ? 1 : 0))
      for (const c of notifying) { await this.subscribe(c, c === reps); still() }
      this.emit({ kind: 'state', state: 'connected' })
      this.startPolling()
    } catch (e) {
      this.emit({ kind: 'error', message: 'connect: ' + errText(e) })
      await this.disconnect()
      throw e
    }
  }

  private async subscribe(c: BleCharacteristic, isReps: boolean): Promise<void> {
    const uuid = c.uuid.toLowerCase()
    const handler = (): void => {
      const v = c.value
      if (!v) return
      const bytes = bytesOf(v)
      this.emit({ kind: 'notify', uuid, bytes })
      if (isReps) for (const cb of [...this.repSubs]) { try { cb(bytes) } catch { /* ignore */ } }
    }
    try {
      c.addEventListener('characteristicvaluechanged', handler)
      this.listeners.push([c, handler])
      await this.queue(() => c.startNotifications())
      this.emit({ kind: 'subscribed', uuid })
    } catch (e) {
      this.emit({ kind: 'error', message: `subscribe ${uuid}: ${errText(e)}` })
    }
  }

  private startPolling(): void {
    const gen = ++this.pollGen
    let lastProperty = 0
    const loop = async (): Promise<void> => {
      while (gen === this.pollGen && this.connected) {
        let failed = false
        if (this.sample) {
          const b = await this.readOne(this.sample)
          failed = b === null
          if (b && gen === this.pollGen) for (const cb of [...this.sampleSubs]) { try { cb(b) } catch { /* ignore */ } }
        }
        if (gen !== this.pollGen) return
        if (this.property && Date.now() - lastProperty >= this.propertyIntervalMs) {
          lastProperty = Date.now()
          await this.readOne(this.property)
        }
        await wait(this.sampleIntervalMs + (failed ? 50 : 0))
      }
    }
    loop().catch(e => this.emit({ kind: 'error', message: 'poll: ' + errText(e) }))
  }

  private async readOne(c: BleCharacteristic): Promise<Uint8Array | null> {
    const uuid = c.uuid.toLowerCase()
    try {
      const v = await this.queue(() => c.readValue())
      const bytes = bytesOf(v)
      this.emit({ kind: 'read', uuid, bytes })
      return bytes
    } catch (e) {
      if (this.connected) this.emit({ kind: 'read-error', uuid, error: errText(e) })
      return null
    }
  }

  private check(frame: Uint8Array): Uint8Array {
    const bytes = Uint8Array.from(frame)
    const problem = controlWriteProblem(bytes, this.maxKg)
    if (problem) {
      const hex = toHex(bytes)
      console.error(`[vitruvian] REFUSED write: ${problem}`)
      this.emit({ kind: 'refused', hex, length: bytes.length })
      throw new ControlWriteRefusedError(hex, problem)
    }
    return bytes
  }

  private rawWrite(c: BleCharacteristic, bytes: Uint8Array): Promise<void> {
    const withResponse = !!c.properties.write && typeof c.writeValueWithResponse === 'function'
    return withResponse ? c.writeValueWithResponse!(bytes) : c.writeValueWithoutResponse!(bytes)
  }

  private mode(c: BleCharacteristic): 'with-response' | 'without-response' {
    return c.properties.write && typeof c.writeValueWithResponse === 'function' ? 'with-response' : 'without-response'
  }

  /** A command frame, in turn. Refused before any Bluetooth call unless it is a trainer frame within the cap. */
  async write(frame: Uint8Array): Promise<void> {
    const bytes = this.check(frame)
    const hex = toHex(bytes)
    const c = this.command
    if (!c || !this.connected) throw new Error('not connected')
    try {
      await this.queue(() => this.rawWrite(c, bytes))
      this.emit({ kind: 'write', hex, mode: this.mode(c) })
    } catch (e) {
      this.emit({ kind: 'write-failed', hex, error: errText(e) })
      throw e
    }
  }

  /**
   * The STOP lane: only the release `0A 00 00 00`. Written at once, not behind the queue; a busy
   * answer (a write still in flight) is retried every urgentRetryMs until it lands or
   * urgentTimeoutMs passes. Queued reads and writes wait until it is done.
   */
  async writeUrgent(frame: Uint8Array): Promise<void> {
    const bytes = Uint8Array.from(frame)
    const hex = toHex(bytes)
    if (hex !== RESET_HEX && hex !== SOFT_STOP_HEX) {
      this.emit({ kind: 'refused', hex, length: bytes.length })
      throw new ControlWriteRefusedError(hex, 'only the release (and its soft-stop follow-up) goes through the STOP lane')
    }
    const c = this.command
    if (!c || !this.connected) throw new Error('not connected')
    let done!: () => void
    const gate = new Promise<void>(r => { done = r })
    this.urgents.add(gate)
    const deadline = Date.now() + this.urgentTimeoutMs
    try {
      for (;;) {
        try {
          await this.rawWrite(c, bytes)
          this.emit({ kind: 'write', hex, mode: this.mode(c) })
          return
        } catch (e) {
          if (!this.connected || Date.now() >= deadline) {
            this.emit({ kind: 'write-failed', hex, error: errText(e) })
            throw e
          }
          await wait(this.urgentRetryMs)
        }
      }
    } finally {
      this.urgents.delete(gate)
      done()
    }
  }

  async readSample(): Promise<Uint8Array | null> {
    const c = this.sample
    if (!c || !this.connected) throw new Error('not connected')
    const v = await this.queue(() => c.readValue())
    return v ? bytesOf(v) : null
  }

  onReps(cb: (b: Uint8Array) => void): () => void {
    this.repSubs.add(cb)
    return () => { this.repSubs.delete(cb) }
  }

  onSample(cb: (b: Uint8Array) => void): () => void {
    this.sampleSubs.add(cb)
    return () => { this.sampleSubs.delete(cb) }
  }

  onDisconnect(cb: () => void): () => void {
    this.dropSubs.add(cb)
    return () => { this.dropSubs.delete(cb) }
  }

  /** Stops polling, drops the listeners and closes the link. Never throws. Sends nothing. */
  async disconnect(): Promise<void> {
    this.pollGen++
    this.connGen++
    try { this.device?.gatt?.disconnect() } catch { /* already gone */ }
    this.lost('disconnected from this screen')
  }

  private lost(detail: string): void {
    this.pollGen++
    for (const [c, h] of this.listeners) { try { c.removeEventListener('characteristicvaluechanged', h) } catch { /* ignore */ } }
    this.listeners = []
    try { this.device?.removeEventListener('gattserverdisconnected', this.onGone) } catch { /* ignore */ }
    this.command = this.sample = this.property = null
    this.server = null
    this.queueTail = Promise.resolve()
    this.urgents.clear()
    const wasUp = this.up
    this.up = false
    this.emit({ kind: 'state', state: 'disconnected', detail })
    if (wasUp) for (const cb of [...this.dropSubs]) { try { cb() } catch { /* ignore */ } }
  }
}

/**
 * The control link. Throws with the flag off, or when the browser has no Web Bluetooth. Touches no
 * Bluetooth until connect(). Only control.ts calls it, with the gate's pass (gate.test.js).
 */
export function webBluetoothControlTransport(opts: ControlOptions): WebBluetoothControlTransport {
  assertVitruvianEnabled()
  const bt = opts.bluetooth === undefined ? navigatorBluetooth() : opts.bluetooth
  if (!bt) throw new Error('Vitruvian: Web Bluetooth is not available in this browser')
  return new WebBluetoothControlTransport(bt, opts)
}
