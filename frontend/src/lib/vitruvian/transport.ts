// The thin link between the safety layer and a real BLE stack. The session (session.ts) only ever
// talks to this interface, so the same safety code runs over Web Bluetooth, a Capacitor BLE plugin
// or the fake below. A transport moves bytes and reports the link; it decides nothing.
import { assertVitruvianEnabled } from './flag.ts'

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

/**
 * Web Bluetooth (Chrome/Edge, Bluefy on iPhone). STUB.
 * TODO: requestDevice({ filters: [{ namePrefix: DEVICE_NAME_PREFIX }], optionalServices: [SERVICE_UUID] }),
 * get the command, sample and reps characteristics, startNotifications on reps, poll the sample one
 * read at a time (Cable-A found fixed-interval reads flooded the BLE queue), listen for
 * 'gattserverdisconnected', and hold a screen wake lock during a set. Writes one at a time.
 */
export function webBluetoothTransport(): VitruvianTransport {
  assertVitruvianEnabled()
  throw new Error('Vitruvian: the Web Bluetooth transport is not built yet')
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
