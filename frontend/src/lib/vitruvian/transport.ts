// The thin link between the safety layer and a real BLE stack. The session (session.ts) only ever
// talks to this interface, so the same safety code runs over Web Bluetooth, a Capacitor BLE plugin
// or the fake below. A transport moves bytes and reports the link; it decides nothing.
import { assertVitruvianEnabled } from './flag.ts'
import { COMMAND_CHAR_UUID, DEVICE_NAME_PREFIX, REPS_CHAR_UUID, SAMPLE_CHAR_UUID, SERVICE_UUID, toHex } from './protocol.ts'

export interface VitruvianTransport {
  /** Whether the link is up right now. */
  readonly connected: boolean
  /** A label for the machine (its advertised name), shown in the pre-set confirmation. */
  readonly label: string
  connect(): Promise<void>
  disconnect(): Promise<void>
  /**
   * Writes one whole command frame to the command characteristic. Rejects on failure.
   * UNVERIFIED: with or without response (the references disagree), and whether a 96-byte frame
   * arrives in one write on iOS (no MTU request there; check maximumWriteValueLength).
   */
  write(frame: Uint8Array): Promise<void>
  /** One read of the sample characteristic (it does not notify). null when nothing came back. */
  readSample(): Promise<Uint8Array | null>
  /** Rep-counter notifications. Returns an unsubscribe function. */
  onReps(cb: (bytes: Uint8Array) => void): () => void
  /** Called once each time the link drops, whoever dropped it. Returns an unsubscribe function. */
  onDisconnect(cb: () => void): () => void
  /**
   * Optional priority lane for STOP: writes the release now, ahead of anything queued and without
   * waiting for a write or read in flight. The session uses it when present.
   */
  writeUrgent?(frame: Uint8Array): Promise<void>
  /** Optional: a transport that polls the sample itself pushes every reading here. */
  onSample?(cb: (bytes: Uint8Array) => void): () => void
}

/** One write the fake saw. */
export interface FakeWrite {
  hex: string
  bytes: Uint8Array
}

/**
 * An in-memory transport for tests. Records every write, and can fail writes, hang them, drop the
 * link, and feed samples and rep notifications. Sends nothing anywhere.
 */
export class FakeTransport implements VitruvianTransport {
  connected = false
  label: string
  writes: FakeWrite[] = []
  /** Samples handed out by readSample, oldest first; null once empty. */
  samples: Uint8Array[] = []
  /** When set, the next write rejects with this error (then the flag clears). */
  failNextWrite: Error | null = null
  /** When true, every write rejects. */
  failAllWrites = false
  /** When true, writes never settle until releaseHeld() is called. */
  holdWrites = false
  /** When true, only the next write is held (until releaseHeld()); later writes go straight through. */
  holdNextWrite = false
  private held: Array<() => void> = []
  private repSubs = new Set<(b: Uint8Array) => void>()
  private dropSubs = new Set<() => void>()

  constructor(label = 'Vee-fake') {
    this.label = label
  }

  async connect(): Promise<void> {
    this.connected = true
  }

  async disconnect(): Promise<void> {
    this.drop()
  }

  write(frame: Uint8Array): Promise<void> {
    if (!this.connected) return Promise.reject(new Error('not connected'))
    if (this.failAllWrites) return Promise.reject(new Error('write failed'))
    if (this.failNextWrite) {
      const e = this.failNextWrite
      this.failNextWrite = null
      return Promise.reject(e)
    }
    const bytes = frame.slice()
    let hex = ''
    for (const b of bytes) hex += b.toString(16).padStart(2, '0')
    if (this.holdWrites || this.holdNextWrite) {
      this.holdNextWrite = false
      return new Promise(resolve => {
        this.held.push(() => { this.writes.push({ hex, bytes }); resolve() })
      })
    }
    this.writes.push({ hex, bytes })
    return Promise.resolve()
  }

  /** Lets held writes land, in order. */
  releaseHeld(): void {
    const h = this.held
    this.held = []
    this.holdWrites = false
    for (const fn of h) fn()
  }

  async readSample(): Promise<Uint8Array | null> {
    if (!this.connected) throw new Error('not connected')
    return this.samples.shift() ?? null
  }

  onReps(cb: (b: Uint8Array) => void): () => void {
    this.repSubs.add(cb)
    return () => { this.repSubs.delete(cb) }
  }

  onDisconnect(cb: () => void): () => void {
    this.dropSubs.add(cb)
    return () => { this.dropSubs.delete(cb) }
  }

  /** Test helper: the machine sends a reps notification. */
  emitReps(bytes: Uint8Array): void {
    for (const cb of [...this.repSubs]) cb(bytes)
  }

  /** Test helper: the link drops (out of range, machine off, OS killed it). */
  drop(): void {
    if (!this.connected) return
    this.connected = false
    for (const cb of [...this.dropSubs]) cb()
  }

  /** Hex of every write so far, oldest first. */
  get hexes(): string[] {
    return this.writes.map(w => w.hex)
  }
}

// ---------------------------------------------------------------------------------------------
// Web Bluetooth, READ ONLY (first contact, docs/dev/vitruvian.md "Read-only session 1")
//
// Connects, lists the characteristics, subscribes to every one that notifies, and polls the sample
// (and the property/diagnostic characteristic) one read at a time. It can write exactly the bytes in
// READONLY_WRITE_ALLOWLIST and nothing else: every other frame, the program and Echo frames
// included, is refused (thrown, logged, raised as an alarm) before it reaches the Bluetooth stack.
// That is the one place this transport writes to the command characteristic.
//
// Follows Cable-4-Vitruvian's web app (WebBluetooth.kt, MIT): the name filters, the service, write
// with response when the characteristic allows it. Cross-checked, not copied, against
// workoutmachineappfree device.js (the extra notify characteristics, the property poll, one GATT
// operation at a time).
//
// Subscribing writes each characteristic's notification descriptor (CCCD). That is how Bluetooth
// turns notifications on, not a command to the machine, and the command characteristic is never
// subscribed to by name.

/** Property / diagnostic characteristic. Polled every 500 ms by workoutmachineappfree and Cable's Android app (a read). */
export const PROPERTY_CHAR_UUID = '5fa538ec-d041-42f6-bbd6-c30d475387b7'

/** This build is read-only. A constant on purpose: no option, environment variable or caller widens it. */
export const READ_ONLY = true

/**
 * The ONLY frames the read-only transport will write, as lowercase hex, compared byte for byte
 * (so length too). Default: nothing is sent; the screen sends this only on an explicit tick.
 *
 * `0a000000` is the reset. workoutmachineappfree sends it as its "init" on connect (followed by an
 * LED colour frame, which is not allowed here) and both references send it to end a set. With no
 * program loaded it should do nothing. UNVERIFIED on a real machine: whether telemetry needs it at
 * all (Cable's web app gets telemetry without any write), and what it does at rest.
 */
export const READONLY_WRITE_ALLOWLIST: readonly string[] = Object.freeze(['0a000000'])

/** Thrown when a frame outside READONLY_WRITE_ALLOWLIST is written. */
export class WriteRefusedError extends Error {
  readonly hex: string
  constructor(hex: string) {
    super(`Vitruvian read-only build: refused to write ${hex.length / 2} bytes (${hex.slice(0, 16)}${hex.length > 16 ? '…' : ''}); only ${READONLY_WRITE_ALLOWLIST.join(', ')} may be written`)
    this.name = 'WriteRefusedError'
    this.hex = hex
  }
}

/** Whether `bytes` is exactly one of the allowlisted frames. */
export function isAllowedReadOnlyWrite(bytes: Uint8Array): boolean {
  return READONLY_WRITE_ALLOWLIST.includes(toHex(bytes))
}

// The parts of the Web Bluetooth API used here. tsconfig has no DOM Bluetooth types ("types": []).
interface BleProperties {
  read?: boolean
  write?: boolean
  writeWithoutResponse?: boolean
  notify?: boolean
  indicate?: boolean
}
export interface BleCharacteristic {
  uuid: string
  properties: BleProperties
  value?: DataView | null
  readValue(): Promise<DataView>
  startNotifications(): Promise<unknown>
  writeValueWithResponse?(value: Uint8Array): Promise<void>
  writeValueWithoutResponse?(value: Uint8Array): Promise<void>
  addEventListener(type: string, cb: (e: unknown) => void): void
  removeEventListener(type: string, cb: (e: unknown) => void): void
}
interface BleService {
  getCharacteristics(): Promise<BleCharacteristic[]>
}
interface BleServer {
  connected: boolean
  getPrimaryService(uuid: string): Promise<BleService>
}
export interface BleDevice {
  id?: string
  name?: string
  gatt?: { connected: boolean, connect(): Promise<BleServer>, disconnect(): void }
  addEventListener(type: string, cb: () => void): void
  removeEventListener(type: string, cb: () => void): void
}
export interface BluetoothLike {
  requestDevice(options: unknown): Promise<BleDevice>
}

/** The browser's Web Bluetooth, or null (Safari, Firefox, the Android WebView, plain http). */
export function navigatorBluetooth(): BluetoothLike | null {
  const nav = (globalThis as unknown as { navigator?: { bluetooth?: BluetoothLike } }).navigator
  return nav?.bluetooth && typeof nav.bluetooth.requestDevice === 'function' ? nav.bluetooth : null
}

export type LinkState = 'idle' | 'connecting' | 'connected' | 'disconnected'

/** Everything the read-only link sees or does, for the screen and the log. */
export type LinkEvent =
  | { kind: 'state', state: LinkState, detail?: string }
  | { kind: 'device', name: string, id: string }
  | { kind: 'char', uuid: string, props: string[] }
  | { kind: 'subscribed', uuid: string }
  | { kind: 'notify', uuid: string, bytes: Uint8Array }
  | { kind: 'read', uuid: string, bytes: Uint8Array }
  | { kind: 'read-error', uuid: string, error: string }
  | { kind: 'write', hex: string, mode: 'with-response' | 'without-response' }
  | { kind: 'write-failed', hex: string, error: string }
  | { kind: 'refused', hex: string, length: number }
  | { kind: 'error', message: string }

export interface ReadOnlyOptions {
  /** Defaults to navigator.bluetooth. Tests pass a fake. */
  bluetooth?: BluetoothLike | null
  onEvent?: (e: LinkEvent) => void
  /** Wait after each completed sample read (ms). JS and Cable's web app poll every 100 ms. */
  sampleIntervalMs?: number
  /** How often to read the property characteristic (ms). */
  propertyIntervalMs?: number
}

const errText = (e: unknown): string => (e instanceof Error ? `${e.name}: ${e.message}` : String(e))
const bytesOf = (v: DataView): Uint8Array => new Uint8Array(v.buffer.slice(v.byteOffset, v.byteOffset + v.byteLength))
const propList = (p: BleProperties): string[] =>
  (['read', 'write', 'writeWithoutResponse', 'notify', 'indicate'] as const).filter(k => p[k])
const wait = (ms: number): Promise<void> => new Promise(r => setTimeout(r, ms))

/**
 * Web Bluetooth (Chrome/Edge on Android and desktop, Bluefy on iPhone), READ ONLY. Creating one
 * touches no Bluetooth; connect() opens the browser's device picker (so it must run from a tap).
 */
export class WebBluetoothReadOnlyTransport implements VitruvianTransport {
  readonly readOnly = READ_ONLY
  private bt: BluetoothLike
  private onEvent: (e: LinkEvent) => void
  private sampleIntervalMs: number
  private propertyIntervalMs: number
  private device: BleDevice | null = null
  private server: BleServer | null = null
  private command: BleCharacteristic | null = null
  private sample: BleCharacteristic | null = null
  private property: BleCharacteristic | null = null
  private listeners: Array<[BleCharacteristic, (e: unknown) => void]> = []
  private up = false
  private lastState: LinkState = 'idle'
  private pollGen = 0
  private connGen = 0
  private queueTail: Promise<unknown> = Promise.resolve()
  private repSubs = new Set<(b: Uint8Array) => void>()
  private dropSubs = new Set<() => void>()
  private onGone = (): void => { this.lost('the machine or the browser closed the link') }
  /** Frames refused so far (the screen shows an alarm when this is above 0). */
  refusedCount = 0

  constructor(bluetooth: BluetoothLike, opts: ReadOnlyOptions = {}) {
    this.bt = bluetooth
    this.onEvent = opts.onEvent ?? (() => {})
    this.sampleIntervalMs = opts.sampleIntervalMs ?? 100
    this.propertyIntervalMs = opts.propertyIntervalMs ?? 500
  }

  get connected(): boolean {
    return this.up && !!this.server?.connected
  }

  get label(): string {
    return this.device?.name || 'Vitruvian'
  }

  private emit(e: LinkEvent): void {
    if (e.kind === 'state') {
      if (e.state === this.lastState) return
      this.lastState = e.state
    }
    try { this.onEvent(e) } catch { /* a screen error must not break the link */ }
  }

  /** One GATT operation at a time (Chrome rejects overlapping ones; Cable found floods drop the link). */
  private queue<T>(op: () => Promise<T>): Promise<T> {
    const run = this.queueTail.then(op, op)
    this.queueTail = run.catch(() => {})
    return run
  }

  async connect(): Promise<void> {
    if (this.up) return
    const gen = ++this.connGen
    // STOP pressed while connecting wins: every step after an await checks it is still wanted.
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
      this.server = await device.gatt.connect()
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
      if (!this.sample) this.emit({ kind: 'error', message: `sample characteristic ${SAMPLE_CHAR_UUID} not found` })
      if (!reps) this.emit({ kind: 'error', message: `reps characteristic ${REPS_CHAR_UUID} not found` })
      this.up = true
      // Reps first, then every other characteristic that notifies, each on its own: one refusing
      // must not cost the rest. Never the command characteristic.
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

  /** Reads the sample (and now and then the property characteristic), one read at a time, until disconnect. */
  private startPolling(): void {
    const gen = ++this.pollGen
    let lastProperty = 0
    const loop = async (): Promise<void> => {
      while (gen === this.pollGen && this.connected) {
        let failed = false
        if (this.sample) failed = !(await this.pollOne(this.sample))
        if (gen !== this.pollGen) return
        if (this.property && Date.now() - lastProperty >= this.propertyIntervalMs) {
          lastProperty = Date.now()
          await this.pollOne(this.property)
        }
        // Cable's Android app waits 50 ms after a failed read; we wait the normal gap plus that.
        await wait(this.sampleIntervalMs + (failed ? 50 : 0))
      }
    }
    loop().catch(e => this.emit({ kind: 'error', message: 'poll: ' + errText(e) }))
  }

  private async pollOne(c: BleCharacteristic): Promise<boolean> {
    const uuid = c.uuid.toLowerCase()
    try {
      const v = await this.queue(() => c.readValue())
      this.emit({ kind: 'read', uuid, bytes: bytesOf(v) })
      return true
    } catch (e) {
      if (this.connected) this.emit({ kind: 'read-error', uuid, error: errText(e) })
      return false
    }
  }

  /**
   * THE write path, and the hard block. The frame is copied first, so nothing can change it after
   * the check; anything not exactly on READONLY_WRITE_ALLOWLIST is refused before any Bluetooth
   * call: thrown as WriteRefusedError, logged to the console, and raised as a 'refused' event.
   */
  async write(frame: Uint8Array): Promise<void> {
    const bytes = Uint8Array.from(frame)
    const hex = toHex(bytes)
    if (!READ_ONLY || !isAllowedReadOnlyWrite(bytes)) {
      this.refusedCount++
      console.error(`[vitruvian] REFUSED write of ${bytes.length} bytes: ${hex}`)
      this.emit({ kind: 'refused', hex, length: bytes.length })
      throw new WriteRefusedError(hex)
    }
    const c = this.command
    if (!c || !this.connected) throw new Error('not connected')
    const withResponse = !!c.properties.write && typeof c.writeValueWithResponse === 'function'
    const mode = withResponse ? 'with-response' : 'without-response'
    try {
      await this.queue(() => (withResponse ? c.writeValueWithResponse!(bytes) : c.writeValueWithoutResponse!(bytes)))
      this.emit({ kind: 'write', hex, mode })
    } catch (e) {
      this.emit({ kind: 'write-failed', hex, error: errText(e) })
      throw e
    }
  }

  /** One read of the sample characteristic, outside the poll loop. */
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

  onDisconnect(cb: () => void): () => void {
    this.dropSubs.add(cb)
    return () => { this.dropSubs.delete(cb) }
  }

  /** Stops polling, drops the listeners and closes the link. Never throws. */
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
    // An operation that never settled on the old link must not hold up the next one.
    this.queueTail = Promise.resolve()
    const wasUp = this.up
    this.up = false
    this.emit({ kind: 'state', state: 'disconnected', detail })
    if (wasUp) for (const cb of [...this.dropSubs]) { try { cb() } catch { /* ignore */ } }
  }
}

/**
 * The read-only Web Bluetooth transport. Throws with the flag off, or when the browser has no Web
 * Bluetooth. Touches no Bluetooth until connect().
 */
export function webBluetoothTransport(opts: ReadOnlyOptions = {}): WebBluetoothReadOnlyTransport {
  assertVitruvianEnabled()
  const bt = opts.bluetooth === undefined ? navigatorBluetooth() : opts.bluetooth
  if (!bt) throw new Error('Vitruvian: Web Bluetooth is not available in this browser')
  return new WebBluetoothReadOnlyTransport(bt, opts)
}

/**
 * Capacitor BLE plugin (CoreBluetooth on iOS, Android BLE). STUB.
 * TODO: no BLE plugin is in the app yet and none is added here (no new dependencies). The notes
 * suggest @capacitor-community/bluetooth-le; check its Capacitor 8 support, write-without-response,
 * and MTU 247 on Android. Consider moving the stall/stop watchdog native if the WebView stalls.
 */
export function capacitorBleTransport(): VitruvianTransport {
  assertVitruvianEnabled()
  throw new Error('Vitruvian: the Capacitor BLE transport is not built yet')
}
