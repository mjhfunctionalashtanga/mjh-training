// The one door from the app into lib/vitruvian: the hidden "Vitruvian · read-only test" screen
// (views/VitruvianTest.jsx) imports this file and nothing else from the folder (gate.test.js).
//
// It exposes the read-only pieces only: the gate, the read-only Web Bluetooth link, the telemetry
// parsers and the log. No program, Echo or start frame builder, and no VitruvianSession, is
// exported from here, so the screen cannot reach them; and the link itself refuses any write that
// is not on READONLY_WRITE_ALLOWLIST (transport.ts), whoever calls it.
import { vitruvianEnabled } from './flag.ts'
import { parseReps, parseSample, resetFrame, toHex, REPS_CHAR_UUID, SAMPLE_CHAR_UUID, STATUS } from './protocol.ts'
import {
  navigatorBluetooth, webBluetoothTransport, PROPERTY_CHAR_UUID, READONLY_WRITE_ALLOWLIST, WriteRefusedError,
  type BluetoothLike, type LinkEvent, type ReadOnlyOptions, type WebBluetoothReadOnlyTransport,
} from './transport.ts'

export { vitruvianEnabled, parseReps, parseSample, toHex, REPS_CHAR_UUID, SAMPLE_CHAR_UUID, STATUS, PROPERTY_CHAR_UUID, READONLY_WRITE_ALLOWLIST, WriteRefusedError }
export type { LinkEvent, WebBluetoothReadOnlyTransport }

/** Whether this browser has Web Bluetooth (Chrome/Edge on Android and desktop, over https). */
export function bluetoothAvailable(): boolean {
  return navigatorBluetooth() !== null
}

/** Proof that the gate passed. Only readOnlyGate() makes one; a copy or a hand-made object is refused. */
export interface GatePass { readonly admin: true }
const passes = new WeakSet<object>()

/**
 * The screen's gate, all three or nothing: the build flag (VITE_VITRUVIAN=1), Web Bluetooth in this
 * browser, and a FRESH /api/me answer saying this user is an admin. The cached user in the store is
 * not trusted (it is in localStorage and can be stale or edited). Fails closed: any error, a missing
 * answer or `admin` anything but `true` is null. Touches no Bluetooth.
 */
export async function readOnlyGate(fetchMe: () => Promise<unknown>): Promise<GatePass | null> {
  if (!vitruvianEnabled()) return null
  if (!bluetoothAvailable()) return null
  let me: unknown
  try { me = await fetchMe() } catch { return null }
  const user = (me as { user?: { admin?: unknown } } | null | undefined)?.user
  if (!user || user.admin !== true) return null
  if (!vitruvianEnabled() || !bluetoothAvailable()) return null
  const pass: GatePass = Object.freeze({ admin: true as const })
  passes.add(pass)
  return pass
}

/** The read-only link. Needs the pass readOnlyGate() returned; touches no Bluetooth until connect(). */
export function openReadOnlyLink(pass: GatePass | null, opts: Omit<ReadOnlyOptions, 'bluetooth'> & { bluetooth?: BluetoothLike } = {}): WebBluetoothReadOnlyTransport {
  if (!pass || !passes.has(pass)) throw new Error('Vitruvian: the read-only screen is for admins in a Vitruvian build only')
  return webBluetoothTransport(opts)
}

/**
 * Writes the reset `0A 00 00 00`, the one allowlisted frame, used as "init" and as "release on
 * stop". UNVERIFIED (docs/dev/vitruvian.md). Gives up after `timeoutMs` so STOP never hangs on it.
 */
export function sendReset(link: WebBluetoothReadOnlyTransport, timeoutMs = 1500): Promise<void> {
  let timer: ReturnType<typeof setTimeout> | undefined
  const timeout = new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error(`no answer within ${timeoutMs} ms`)), timeoutMs) })
  return Promise.race([link.write(resetFrame()), timeout]).finally(() => clearTimeout(timer))
}

// ---------------------------------------------------------------------------------------------
// The log Michael copies back to us

export interface LogEntry {
  /** ISO time of the first occurrence. */
  t: string
  /** Milliseconds since the log started. */
  ms: number
  kind: LinkEvent['kind'] | 'note'
  uuid?: string
  hex?: string
  len?: number
  /** Identical consecutive reads of one characteristic are folded into one entry; this is how many. */
  n?: number
  /** Milliseconds of the last folded repeat. */
  lastMs?: number
  [k: string]: unknown
}

const shortUuid = (u: string): string => u.slice(0, 8)

/**
 * Everything the link reported, time-stamped, as JSON to paste back. Identical consecutive reads
 * of one characteristic are folded (`n`), and it stops growing at `max` entries (counted in
 * `dropped`), so a long session still fits on the clipboard.
 */
export class ReadOnlyLog {
  readonly started: number
  readonly entries: LogEntry[] = []
  dropped = 0
  private max: number
  private lastRead = new Map<string, LogEntry>()
  private now: () => number

  constructor(max = 30000, now: () => number = Date.now) {
    this.max = max
    this.now = now
    this.started = now()
  }

  add(e: LinkEvent | { kind: 'note', text: string }): void {
    const at = this.now()
    const ms = at - this.started
    const base = { t: new Date(at).toISOString(), ms }
    let entry: LogEntry
    switch (e.kind) {
      case 'read':
      case 'notify': {
        const hex = toHex(e.bytes)
        const key = e.kind + e.uuid
        const prev = this.lastRead.get(key)
        // The sample starts with a tick counter (bytes 0-3) that changes on every read, so a sample
        // is folded when everything after it is unchanged (handles still); `lastHex` keeps the last one.
        const same = (a: string, b: string): boolean => (e.uuid === SAMPLE_CHAR_UUID && a.length > 8 ? a.length === b.length && a.slice(8) === b.slice(8) : a === b)
        const tail = this.entries[this.entries.length - 1]
        if (prev && tail && prev.hex !== undefined && same(prev.hex, hex) && (tail === prev || (tail.kind === 'read' && tail.uuid !== prev.uuid && this.entries[this.entries.length - 2] === prev))) {
          prev.n = (prev.n ?? 1) + 1
          prev.lastMs = ms
          if (hex !== prev.hex) prev.lastHex = hex
          return
        }
        entry = { ...base, kind: e.kind, uuid: shortUuid(e.uuid), hex, len: e.bytes.byteLength }
        if (e.uuid === REPS_CHAR_UUID) entry.reps = parseReps(e.bytes)
        this.lastRead.set(key, entry)
        break
      }
      case 'state': entry = { ...base, kind: e.kind, state: e.state, ...(e.detail ? { detail: e.detail } : {}) }; break
      case 'device': entry = { ...base, kind: e.kind, name: e.name, id: e.id }; break
      case 'char': entry = { ...base, kind: e.kind, uuid: e.uuid, props: e.props }; break
      case 'subscribed': entry = { ...base, kind: e.kind, uuid: e.uuid }; break
      case 'read-error': entry = { ...base, kind: e.kind, uuid: shortUuid(e.uuid), error: e.error }; break
      case 'write': entry = { ...base, kind: e.kind, hex: e.hex, mode: e.mode }; break
      case 'write-failed': entry = { ...base, kind: e.kind, hex: e.hex, error: e.error }; break
      case 'refused': entry = { ...base, kind: e.kind, hex: e.hex, len: e.length }; break
      case 'error': entry = { ...base, kind: e.kind, message: e.message }; break
      case 'note': entry = { ...base, kind: 'note', text: e.text }; break
    }
    if (this.entries.length >= this.max) { this.dropped++; return }
    this.entries.push(entry)
  }

  /** The whole log as pretty JSON, with what it is and how to read it at the top. */
  toJSON(meta: Record<string, unknown> = {}): string {
    return JSON.stringify({
      what: 'Vitruvian read-only session log (MJH Training)',
      started: new Date(this.started).toISOString(),
      userAgent: (globalThis as { navigator?: { userAgent?: string } }).navigator?.userAgent ?? '',
      allowlist: READONLY_WRITE_ALLOWLIST,
      uuids: { sample: SAMPLE_CHAR_UUID, reps: REPS_CHAR_UUID, property: PROPERTY_CHAR_UUID },
      note: 'uuid in read/notify entries is the first 8 hex digits. Samples are raw: parse with protocol.ts parseSample.',
      ...meta,
      dropped: this.dropped,
      entries: this.entries,
    })
  }
}
