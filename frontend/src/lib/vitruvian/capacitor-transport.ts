// The control link on the iPhone app: the same link as control-transport.ts, over the native
// VitruvianBLE plugin (ios/App/App/VitruvianBLEPlugin.swift, CoreBluetooth) instead of Web
// Bluetooth, which WKWebView does not have. Only control.ts reaches it, with the gate's pass.
//
// The plugin is a byte pipe: it builds no frame. Everything that decides what reaches the machine
// stays here and in the files this one shares with the Web Bluetooth link:
// - the same write filter (controlWriteProblem: the reset, the init preset, a 96-byte program frame
//   within the cap, a 32-byte Echo frame), checked before any bridge call;
// - one GATT operation at a time, in one queue, as device.js:53-89 does (the plugin keeps its own
//   one-at-a-time queue as well);
// - the STOP lane, writeUrgent(): only the release, written at once with `urgent`, which makes the
//   plugin drop every queued write and send it ahead of them; queued work here waits for it;
// - polling from connect on, as workoutmachineappfree does it: the sample every 100 ms
//   (device.js:422) and the property keep-alive every 500 ms (device.js:385).
//
// iPhone only: while a set is loaded (a program or Echo frame was written and no STOP has landed
// since), the plugin holds the release and writes it by itself if the app leaves the screen, then
// drops the link. The page may already be suspended by then; the 'disconnected' event lands when it
// wakes, and a reconnect starts idle.
import { registerPlugin } from '@capacitor/core'
import { assertVitruvianEnabled } from './flag.ts'
import { COMMAND_CHAR_UUID, REPS_CHAR_UUID, SAMPLE_CHAR_UUID, resetFrame, toHex, PROTOCOL_LIMITS } from './protocol.ts'
import { PROPERTY_CHAR_UUID, type LinkEvent, type LinkState, type VitruvianTransport } from './transport.ts'
import { controlWriteProblem, ControlWriteRefusedError } from './control-transport.ts'

const RESET_HEX = '0a000000'
/** The soft stop `50 00` (officialStopFrame): only ever on the STOP lane, as the release's follow-up (session.ts). */
const SOFT_STOP_HEX = '5000'
const PLUGIN_NAME = 'VitruvianBLE'

export interface NativeDevice { id: string, name: string, rssi: number }
export interface NativeConnection {
  id: string
  name: string
  maxWriteWithResponse: number
  maxWriteWithoutResponse: number
  characteristics: Array<{ uuid: string, properties: string[] }>
}
interface Handle { remove(): Promise<void> | void }

/** The native plugin's surface (VitruvianBLEPlugin.swift). Bytes cross the bridge as base64. */
export interface VitruvianBlePlugin {
  scan(o: { timeoutMs?: number, settleMs?: number }): Promise<{ devices: NativeDevice[] }>
  connect(o: { id: string, timeoutMs?: number }): Promise<NativeConnection>
  disconnect(): Promise<void>
  startNotifications(o: { uuid: string }): Promise<void>
  write(o: { value: string, urgent?: boolean }): Promise<void>
  read(o: { uuid: string }): Promise<{ value: string }>
  setStopOnBackground(o: { value: string | null }): Promise<void>
  addListener(event: 'notify', cb: (e: { uuid: string, value: string }) => void): Promise<Handle> | Handle
  addListener(event: 'disconnected', cb: (e: { reason?: string, stopSent?: boolean }) => void): Promise<Handle> | Handle
  addListener(event: 'log', cb: (e: { message: string }) => void): Promise<Handle> | Handle
}

export interface CapacitorControlOptions {
  /** The native plugin. Defaults to the registered VitruvianBLE; tests pass a fake. */
  plugin?: VitruvianBlePlugin | null
  onEvent?: (e: LinkEvent) => void
  /** Wait after each completed sample read (ms). device.js polls every 100 ms. */
  sampleIntervalMs?: number
  /** How often to read the property characteristic (ms). device.js: 500 ms. */
  propertyIntervalMs?: number
  /** The most kg per cable a program frame may carry through this link (the admin cap). */
  maxKgPerCable: number
  /** How long a scan looks for a machine (ms). */
  scanTimeoutMs?: number
  /**
   * When more than one machine answers: which one. Without it, connect() refuses and names them,
   * rather than guess (there is no chooser on the iPhone as there is in Chrome).
   */
  chooseDevice?: (devices: NativeDevice[]) => Promise<NativeDevice | null> | NativeDevice | null
}

export const toBase64 = (b: Uint8Array): string => {
  let s = ''
  for (const x of b) s += String.fromCharCode(x)
  return btoa(s)
}
export const fromBase64 = (s: string): Uint8Array => Uint8Array.from(atob(s || ''), ch => ch.charCodeAt(0))

const errText = (e: unknown): string => (e instanceof Error ? `${e.name}: ${e.message}` : String(e))
const wait = (ms: number): Promise<void> => new Promise(r => setTimeout(r, ms))

interface CapacitorGlobal { getPlatform?(): string, isPluginAvailable?(name: string): boolean }
const capacitorGlobal = (): CapacitorGlobal | null => {
  try { return (globalThis as unknown as { Capacitor?: CapacitorGlobal }).Capacitor ?? null } catch { return null }
}

/**
 * Whether this is the iPhone app with the VitruvianBLE plugin in it: a MOBILE build, running in
 * the iOS shell, the plugin registered. Synchronous (window.Capacitor is there before the page).
 */
export function nativeVitruvianBle(): boolean {
  // @ts-ignore: no Vite client types in tsconfig (see flag.ts)
  if (import.meta.env.VITE_MOBILE !== '1') return false
  const cap = capacitorGlobal()
  try {
    return cap?.getPlatform?.() === 'ios' && (typeof cap.isPluginAvailable !== 'function' || cap.isPluginAvailable(PLUGIN_NAME))
  } catch { return false }
}

let registered: VitruvianBlePlugin | null = null
function registeredPlugin(): VitruvianBlePlugin | null {
  if (!nativeVitruvianBle()) return null
  // Once per page: Capacitor warns when a plugin is registered twice.
  registered ??= registerPlugin<VitruvianBlePlugin>(PLUGIN_NAME)
  return registered
}

export class CapacitorControlTransport implements VitruvianTransport {
  private ble: VitruvianBlePlugin
  private onEvent: (e: LinkEvent) => void
  private sampleIntervalMs: number
  private propertyIntervalMs: number
  private readonly maxKg: number
  private scanTimeoutMs: number
  private chooseDevice?: CapacitorControlOptions['chooseDevice']
  private name = ''
  private up = false
  private hasProperty = false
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
  /** Whether the plugin holds the release for the app leaving the screen (a set may be loaded). */
  private armed = false
  private handles: Array<Promise<Handle> | Handle> = []
  private repSubs = new Set<(b: Uint8Array) => void>()
  private sampleSubs = new Set<(b: Uint8Array) => void>()
  private dropSubs = new Set<() => void>()

  constructor(plugin: VitruvianBlePlugin, opts: CapacitorControlOptions) {
    this.ble = plugin
    this.onEvent = opts.onEvent ?? (() => {})
    this.sampleIntervalMs = opts.sampleIntervalMs ?? 100
    this.propertyIntervalMs = opts.propertyIntervalMs ?? 500
    const max = opts.maxKgPerCable
    if (typeof max !== 'number' || !Number.isFinite(max) || max <= 0 || max > PROTOCOL_LIMITS.maxKgPerCable) throw new RangeError(`maxKgPerCable must be > 0 and <= ${PROTOCOL_LIMITS.maxKgPerCable}`)
    this.maxKg = max
    this.scanTimeoutMs = opts.scanTimeoutMs ?? 10000
    this.chooseDevice = opts.chooseDevice
  }

  get connected(): boolean { return this.up }
  get label(): string { return this.name || 'Vitruvian' }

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

  private async pick(): Promise<NativeDevice> {
    const { devices = [] } = await this.ble.scan({ timeoutMs: this.scanTimeoutMs })
    if (!devices.length) throw new Error('no Vitruvian found nearby (is it on, and not connected to another phone?)')
    const [only] = devices
    if (devices.length === 1 && only) return only
    const chosen = this.chooseDevice ? await this.chooseDevice(devices) : null
    if (chosen && devices.some(d => d.id === chosen.id)) return chosen
    throw new Error(`more than one machine nearby (${devices.map(d => d.name).join(', ')}); switch the others off and connect again`)
  }

  async connect(): Promise<void> {
    if (this.up) return
    const gen = ++this.connGen
    const still = (): void => { if (gen !== this.connGen) throw new Error('connect cancelled by disconnect') }
    this.emit({ kind: 'state', state: 'connecting' })
    try {
      this.listen(gen)
      const device = await this.pick()
      still()
      this.emit({ kind: 'device', name: device.name || '', id: device.id || '' })
      const conn = await this.ble.connect({ id: device.id })
      still()
      this.name = conn.name || device.name || ''
      const chars = (conn.characteristics || []).map(c => ({ uuid: String(c.uuid).toLowerCase(), props: c.properties || [] }))
      for (const c of chars) this.emit({ kind: 'char', uuid: c.uuid, props: c.props })
      console.info(`[vitruvian] ${this.label}: max write ${conn.maxWriteWithResponse} bytes with response, ${conn.maxWriteWithoutResponse} without`)
      if (!chars.some(c => c.uuid === COMMAND_CHAR_UUID)) throw new Error(`command characteristic ${COMMAND_CHAR_UUID} not found`)
      if (!chars.some(c => c.uuid === SAMPLE_CHAR_UUID)) throw new Error(`sample characteristic ${SAMPLE_CHAR_UUID} not found`)
      if (Number(conn.maxWriteWithResponse) > 0 && conn.maxWriteWithResponse < 96) {
        throw new Error(`this link takes ${conn.maxWriteWithResponse} bytes a write; a program frame needs 96`)
      }
      this.hasProperty = chars.some(c => c.uuid === PROPERTY_CHAR_UUID)
      this.up = true
      const notifying = chars.filter(c => (c.props.includes('notify') || c.props.includes('indicate')) && c.uuid !== COMMAND_CHAR_UUID)
      notifying.sort((a, b) => (a.uuid === REPS_CHAR_UUID ? -1 : b.uuid === REPS_CHAR_UUID ? 1 : 0))
      for (const c of notifying) {
        try {
          await this.queue(() => this.ble.startNotifications({ uuid: c.uuid }))
          this.emit({ kind: 'subscribed', uuid: c.uuid })
        } catch (e) {
          this.emit({ kind: 'error', message: `subscribe ${c.uuid}: ${errText(e)}` })
        }
        still()
      }
      this.emit({ kind: 'state', state: 'connected' })
      this.startPolling()
    } catch (e) {
      this.emit({ kind: 'error', message: 'connect: ' + errText(e) })
      await this.disconnect()
      throw e
    }
  }

  /** The plugin's events, for this connection only (an older one's late events are dropped). */
  private listen(gen: number): void {
    this.unlisten()
    const mine = (): boolean => gen === this.connGen
    this.handles.push(this.ble.addListener('notify', e => {
      if (!mine() || !this.up) return
      const uuid = String(e?.uuid || '').toLowerCase()
      const bytes = fromBase64(e?.value || '')
      this.emit({ kind: 'notify', uuid, bytes })
      if (uuid === REPS_CHAR_UUID) for (const cb of [...this.repSubs]) { try { cb(bytes) } catch { /* ignore */ } }
    }))
    this.handles.push(this.ble.addListener('disconnected', e => {
      // Not before this connection is up: the plugin dropping a link an earlier page left behind
      // (before its scan) must not cancel the connect in progress.
      if (!mine() || !this.up) return
      const why = e?.reason === 'backgrounded'
        ? `the app left the screen${e.stopSent ? ' (release sent first)' : ''}`
        : e?.reason === 'idle' ? 'the app was in the background for 10 minutes with no set'
          : 'the machine or the phone closed the link'
      this.lost(why)
    }))
    this.handles.push(this.ble.addListener('log', e => {
      if (mine()) console.info('[vitruvian] native: ' + String(e?.message ?? ''))
    }))
  }

  private unlisten(): void {
    for (const h of this.handles.splice(0)) {
      Promise.resolve(h).then(x => x?.remove?.()).catch(() => {})
    }
  }

  private startPolling(): void {
    const gen = ++this.pollGen
    let lastProperty = 0
    const loop = async (): Promise<void> => {
      while (gen === this.pollGen && this.up) {
        const b = await this.readOne(SAMPLE_CHAR_UUID)
        if (b && gen === this.pollGen) for (const cb of [...this.sampleSubs]) { try { cb(b) } catch { /* ignore */ } }
        if (gen !== this.pollGen) return
        if (this.hasProperty && Date.now() - lastProperty >= this.propertyIntervalMs) {
          lastProperty = Date.now()
          await this.readOne(PROPERTY_CHAR_UUID)
        }
        await wait(this.sampleIntervalMs + (b === null ? 50 : 0))
      }
    }
    loop().catch(e => this.emit({ kind: 'error', message: 'poll: ' + errText(e) }))
  }

  private async readOne(uuid: string): Promise<Uint8Array | null> {
    try {
      const r = await this.queue(() => this.ble.read({ uuid }))
      const bytes = fromBase64(r?.value || '')
      this.emit({ kind: 'read', uuid, bytes })
      return bytes
    } catch (e) {
      if (this.up) this.emit({ kind: 'read-error', uuid, error: errText(e) })
      this.goneIf(e)
      return null
    }
  }

  /**
   * The plugin says the link is gone while this side thinks it is up: its 'disconnected' event was
   * missed (fired while the page was suspended). Treat it as the drop it was.
   */
  private goneIf(e: unknown): void {
    if (this.up && /not connected|disconnected/i.test(errText(e))) this.lost('the link was already gone')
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

  /** A command frame, in turn. Refused before any bridge call unless it is a trainer frame within the cap. */
  async write(frame: Uint8Array): Promise<void> {
    const bytes = this.check(frame)
    const hex = toHex(bytes)
    if (!this.up) throw new Error('not connected')
    try {
      // A frame that loads the cables (96-byte program, 32-byte Echo): the plugin holds the release
      // first, so the app leaving the screen mid-set stops the machine even if this page is asleep.
      if (bytes.length === 96 || bytes.length === 32) await this.arm(true)
      await this.queue(() => this.ble.write({ value: toBase64(bytes) }))
      this.emit({ kind: 'write', hex, mode: 'with-response' })
    } catch (e) {
      this.emit({ kind: 'write-failed', hex, error: errText(e) })
      this.goneIf(e)
      throw e
    }
  }

  private async arm(on: boolean): Promise<void> {
    if (this.armed === on) return
    await this.ble.setStopOnBackground({ value: on ? toBase64(resetFrame()) : null })
    this.armed = on
  }

  /**
   * The STOP lane: only the release `0A 00 00 00`. Written at once with `urgent` (the plugin drops
   * its queued writes and sends this ahead of them); queued reads and writes here wait until it is done.
   */
  async writeUrgent(frame: Uint8Array): Promise<void> {
    const bytes = Uint8Array.from(frame)
    const hex = toHex(bytes)
    if (hex !== RESET_HEX && hex !== SOFT_STOP_HEX) {
      this.emit({ kind: 'refused', hex, length: bytes.length })
      throw new ControlWriteRefusedError(hex, 'only the release (and its soft-stop follow-up) goes through the STOP lane')
    }
    if (!this.up) throw new Error('not connected')
    let done!: () => void
    const gate = new Promise<void>(r => { done = r })
    this.urgents.add(gate)
    try {
      await this.ble.write({ value: toBase64(bytes), urgent: true })
      this.emit({ kind: 'write', hex, mode: 'with-response' })
      this.arm(false).catch(() => {})
    } catch (e) {
      this.emit({ kind: 'write-failed', hex, error: errText(e) })
      this.goneIf(e)
      throw e
    } finally {
      this.urgents.delete(gate)
      done()
    }
  }

  async readSample(): Promise<Uint8Array | null> {
    if (!this.up) throw new Error('not connected')
    const r = await this.queue(() => this.ble.read({ uuid: SAMPLE_CHAR_UUID }))
    return r?.value ? fromBase64(r.value) : null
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
    try { await this.ble.disconnect() } catch { /* already gone */ }
    this.lost('disconnected from this screen')
  }

  private lost(detail: string): void {
    this.pollGen++
    this.connGen++
    this.unlisten()
    this.queueTail = Promise.resolve()
    this.urgents.clear()
    this.armed = false
    this.hasProperty = false
    const wasUp = this.up
    this.up = false
    this.emit({ kind: 'state', state: 'disconnected', detail })
    if (wasUp) for (const cb of [...this.dropSubs]) { try { cb() } catch { /* ignore */ } }
  }
}

/**
 * The iPhone's control link. Throws with the flag off, or outside the iPhone app. Touches no
 * Bluetooth until connect(). Only control.ts calls it, with the gate's pass (gate.test.js).
 */
export function capacitorBleTransport(opts: CapacitorControlOptions): CapacitorControlTransport {
  assertVitruvianEnabled()
  const plugin = opts.plugin === undefined ? registeredPlugin() : opts.plugin
  if (!plugin) throw new Error('Vitruvian: the VitruvianBLE plugin is not available (only in the iPhone app)')
  return new CapacitorControlTransport(plugin, opts)
}
