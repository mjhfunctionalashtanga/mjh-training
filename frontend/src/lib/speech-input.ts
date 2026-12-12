// Speech recognition for the Vitruvian trainer's mic (MJH Training fork): hears what is said and
// hands the text back. It decides nothing; lib/vitruvian/voice-entry.ts reads the text.
//
// - iPhone app: WKWebView has no reliable SpeechRecognition, so the app's own SpeechInput plugin
//   (ios/App/App/SpeechInputPlugin.swift): SFSpeechRecognizer, on the phone where the phone can
//   (requiresOnDeviceRecognition), in an audio session that mixes with the music instead of stopping
//   it. `onDevice` says whether the audio stays on the phone; when it does not, Apple's speech service
//   hears it, and the screen says so once.
// - Browsers: SpeechRecognition / webkitSpeechRecognition. Chrome sends the audio to Google's speech
//   service; the screen says so once ("leaves the device").
// - Anywhere else (Android app, Firefox, an iPhone app without the plugin): no mic button.
import { registerPlugin } from '@capacitor/core'

export type SpeechInputKind = 'native' | 'web'
export type SpeechInputError = 'not-allowed' | 'unavailable' | 'no-speech' | 'failed'

export interface SpeechInputOptions {
  /** BCP 47, e.g. 'en-US'. */
  lang: string
  /** Keep listening across utterances (voice commands); one utterance otherwise. */
  continuous?: boolean
  /** Every result: the words of the current utterance, and whether they are final. */
  onResult: (text: string, final: boolean) => void
  /** Listening for real, or not. Never "listening" before the recogniser said so. `reason` (iPhone):
   *  'interrupted' when the audio around it changed (a call, a route change, another sound taking the
   *  session), 'backgrounded', 'done', 'failed', 'stopped'. `info.code`: the plugin's own code for an end
   *  that failed; `info.onDevice` with a start: whether the audio stays on the phone. */
  onState?: (listening: boolean, reason?: string, info?: SpeechStateInfo) => void
  /** iPhone: refuse ('unavailable') rather than send the audio to Apple's service. */
  onDeviceOnly?: boolean
  /** `code`: the plugin's (or browser's) own code, e.g. 'mic-denied', 'no-on-device', 'session', 'no-input'. */
  onError?: (e: SpeechInputError, code?: string) => void
}

export interface SpeechStateInfo { code?: string, onDevice?: boolean }

export interface SpeechListener {
  /** Resolves once listening (or rejects with a SpeechInputError). */
  start(): Promise<void>
  /** Stops; safe to call any time, more than once. */
  stop(): void
}

// ---------------------------------------------------------------------------------------------
// Which recogniser

interface CapacitorGlobal { getPlatform?(): string, isPluginAvailable?(name: string): boolean }
const capacitorGlobal = (): CapacitorGlobal | null => {
  try { return (globalThis as unknown as { Capacitor?: CapacitorGlobal }).Capacitor ?? null } catch { return null }
}
const PLUGIN_NAME = 'SpeechInput'

/** The iPhone app with the SpeechInput plugin in it. */
export function nativeSpeechInput(): boolean {
  // @ts-ignore: no Vite client types in tsconfig (see lib/vitruvian/flag.ts)
  if (import.meta.env.VITE_MOBILE !== '1') return false
  const cap = capacitorGlobal()
  try {
    return cap?.getPlatform?.() === 'ios' && typeof cap.isPluginAvailable === 'function' && cap.isPluginAvailable(PLUGIN_NAME)
  } catch { return false }
}

interface WebRecognitionResult { readonly isFinal: boolean, readonly length: number, [i: number]: { transcript: string } | undefined }
interface WebRecognitionEvent { readonly resultIndex: number, readonly results: { readonly length: number, [i: number]: WebRecognitionResult | undefined } }
interface WebRecognition {
  lang: string
  continuous: boolean
  interimResults: boolean
  maxAlternatives: number
  onresult: ((e: WebRecognitionEvent) => void) | null
  onerror: ((e: { error?: string }) => void) | null
  onend: (() => void) | null
  onstart: (() => void) | null
  start(): void
  stop(): void
  abort(): void
}
type WebRecognitionCtor = new () => WebRecognition
function webRecognition(): WebRecognitionCtor | null {
  try {
    const w = globalThis as unknown as { SpeechRecognition?: WebRecognitionCtor, webkitSpeechRecognition?: WebRecognitionCtor }
    return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null
  } catch { return null }
}

/** What can hear: the iPhone plugin, the browser's recogniser, or nothing (no mic button). */
export function speechInputKind(): SpeechInputKind | null {
  if (nativeSpeechInput()) return 'native'
  // In the phone apps the page's recogniser is not used: unreliable in WKWebView, absent on Android.
  // @ts-ignore: no Vite client types in tsconfig
  if (import.meta.env.VITE_MOBILE === '1') return null
  return webRecognition() ? 'web' : null
}

// ---------------------------------------------------------------------------------------------
// The iPhone plugin

interface PluginHandle { remove(): Promise<void> | void }
export type SpeechPermission = 'granted' | 'denied' | 'restricted' | 'prompt'
export interface SpeechPermissions { speech: SpeechPermission, microphone: SpeechPermission, available: boolean, onDevice: boolean }
export interface SpeechInputPlugin {
  available(o: { lang: string }): Promise<{ available: boolean, onDevice: boolean }>
  /** What iOS has decided, asking nothing (absent in builds before 15). */
  permissions?(o: { lang: string }): Promise<SpeechPermissions>
  /** The app's page in Settings (absent in builds before 15). */
  openSettings?(): Promise<void>
  start(o: { lang: string, continuous: boolean, silenceMs: number, maxMs: number, onDeviceOnly: boolean }): Promise<{ onDevice: boolean }>
  stop(): Promise<void>
  addListener(ev: 'result', fn: (e: { text: string, final: boolean }) => void): Promise<PluginHandle> | PluginHandle
  addListener(ev: 'state', fn: (e: { listening: boolean, reason?: string, code?: string, onDevice?: boolean }) => void): Promise<PluginHandle> | PluginHandle
}
let plugin: SpeechInputPlugin | null = null
/** Tests pass a fake; the app registers the real one once. */
export function setSpeechInputPlugin(p: SpeechInputPlugin | null): void { plugin = p }
const nativePlugin = (): SpeechInputPlugin => (plugin ??= registerPlugin<SpeechInputPlugin>(PLUGIN_NAME))

/**
 * Whether what is said leaves the device: always in a browser (Chrome's goes to Google); in the
 * iPhone app only where the phone cannot recognise this language itself (then Apple's service).
 */
export async function speechLeavesDevice(kind: SpeechInputKind | null, lang: string): Promise<boolean> {
  if (kind !== 'native') return true
  try { return !(await nativePlugin().available({ lang })).onDevice } catch { return true }
}

/**
 * What iOS has decided about speech recognition and the microphone, without asking; null where it
 * cannot be told (a browser, an app build without the call).
 */
export async function speechPermissions(kind: SpeechInputKind | null, lang: string): Promise<SpeechPermissions | null> {
  if (kind !== 'native') return null
  try {
    const p = nativePlugin()
    return typeof p.permissions === 'function' ? await p.permissions({ lang }) : null
  } catch { return null }
}

/** Opens the app's page in Settings (iPhone); false where it cannot. */
export async function openSpeechSettings(): Promise<boolean> {
  try {
    const p = nativePlugin()
    if (typeof p.openSettings !== 'function') return false
    await p.openSettings()
    return true
  } catch { return false }
}

/** The raw code of a failure, as the plugin or the browser gave it ('mic-denied', 'no-input', …). */
export const codeOf = (e: unknown): string => {
  if (typeof e === 'string') return e
  const o = e as { code?: unknown, error?: unknown, message?: unknown } | null
  return String(o?.code ?? o?.error ?? o?.message ?? e ?? '')
}

const errorOf = (e: unknown): SpeechInputError => {
  const s = codeOf(e)
  if (/not-allowed|denied|restricted|permission|service-not-allowed/i.test(s)) return 'not-allowed'
  if (/unavailable|no-on-device|not-supported|language/i.test(s)) return 'unavailable'
  if (/no-speech/i.test(s)) return 'no-speech'
  return 'failed'
}

function nativeListener(o: SpeechInputOptions): SpeechListener {
  const handles: Array<Promise<PluginHandle> | PluginHandle> = []
  let live = false
  /** This listener's own start has been sent and has not answered yet. */
  let starting = false
  const drop = () => { for (const h of handles.splice(0)) void Promise.resolve(h).then(x => x?.remove?.(), () => {}) }
  return {
    async start() {
      const p = nativePlugin()
      live = true
      starting = true
      handles.push(p.addListener('result', e => { if (live) o.onResult(String(e?.text ?? ''), e?.final === true) }))
      handles.push(p.addListener('state', e => {
        if (!live) return
        // A "not listening" while our own start is pending is the end of the listener before us (its
        // stop() reaches the plugin first and its "stopped" can reach this listener's fresh handle).
        // Taking it as ours dropped the handles, so this listener never heard its own start or any
        // result: listening on the phone, deaf on the page. Our start's own outcome decides instead.
        if (starting && e?.listening !== true) return
        const info: SpeechStateInfo = {}
        if (typeof e?.code === 'string' && e.code) info.code = e.code
        if (typeof e?.onDevice === 'boolean') info.onDevice = e.onDevice
        o.onState?.(e?.listening === true, typeof e?.reason === 'string' ? e.reason : undefined, info)
        if (e?.listening !== true) { live = false; drop() }
      }))
      try {
        await p.start({ lang: o.lang, continuous: !!o.continuous, silenceMs: o.continuous ? 900 : 1300, maxMs: o.continuous ? 0 : 8000, onDeviceOnly: !!o.onDeviceOnly })
        starting = false
      } catch (e) {
        starting = false
        live = false; drop()
        const err = errorOf(e)
        // The error first, then "not listening": a keeper must see why before it hears the end
        // (build 13/14: the end came first, the keeper re-armed, and a refusal was never said).
        o.onError?.(err, codeOf(e))
        o.onState?.(false, 'failed', { code: codeOf(e) })
        throw err
      }
    },
    stop() {
      const was = live
      live = false
      drop()
      // Sent at once, not later: a listener started right after this (the mic button taking over from
      // the voice commands) must reach the plugin after this stop, never before it.
      try { void nativePlugin().stop().catch(() => {}) } catch { /* no plugin: nothing to stop */ }
      if (was) o.onState?.(false, 'stopped')
    },
  }
}

// ---------------------------------------------------------------------------------------------
// The browser's recogniser

function webListener(o: SpeechInputOptions): SpeechListener {
  const Ctor = webRecognition()
  let rec: WebRecognition | null = null
  let listening = false
  const set = (v: boolean, reason?: string) => { if (listening !== v) { listening = v; if (reason) o.onState?.(v, reason); else o.onState?.(v) } }
  return {
    start() {
      return new Promise<void>((resolve, reject) => {
        if (!Ctor) { reject('unavailable' as SpeechInputError); return }
        const r = new Ctor()
        rec = r
        r.lang = o.lang
        r.continuous = !!o.continuous
        r.interimResults = true
        r.maxAlternatives = 1
        let started = false
        r.onstart = () => { started = true; set(true); resolve() }
        r.onresult = e => {
          // The utterance this event is about: the newest result (continuous mode keeps the old ones).
          const res = e.results[e.results.length - 1]
          const text = res?.[0]?.transcript ?? ''
          if (rec === r) o.onResult(String(text).trim(), !!res?.isFinal)
        }
        r.onerror = ev => {
          const err = errorOf(ev)
          if (rec === r && ev?.error !== 'aborted') o.onError?.(err, codeOf(ev))
          if (!started) reject(err)
        }
        r.onend = () => { if (rec === r) { rec = null; set(false, 'ended') } if (!started) reject('failed' as SpeechInputError) }
        try { r.start() } catch (e) { rec = null; reject(errorOf(e)) }
      })
    },
    stop() {
      const r = rec
      rec = null
      set(false)
      try { r?.abort() } catch { /* already over */ }
    },
  }
}

/** A recogniser for `kind` (speechInputKind()). */
export function createSpeechListener(kind: SpeechInputKind, o: SpeechInputOptions): SpeechListener {
  return kind === 'native' ? nativeListener(o) : webListener(o)
}

// ---------------------------------------------------------------------------------------------
// Listening on and on (the trainer's voice commands): re-armed after every end, with a backoff

/** How long to wait before listening again after the `n`-th end in a row (n from 1): 0.3 s, then doubling to 30 s. */
export const rearmDelay = (n: number): number => Math.min(30_000, 300 * 2 ** Math.max(0, n - 1))
/** Listening this long (or hearing anything) counts as working: the backoff starts over. */
const SETTLED_MS = 10_000

interface DocLike { readonly visibilityState?: string, addEventListener(t: string, f: () => void): void, removeEventListener(t: string, f: () => void): void }

/**
 * Keeps a continuous recogniser running: whenever it ends (silence, an error, the recogniser's own
 * time limit, the iPhone plugin stopping on a call), it is started again after rearmDelay. A refused
 * microphone or speech permission, or no recogniser at all, ends it for good (onError). The page
 * hidden stops it; visible again, it starts afresh. `onState` is the recogniser's real state, so the
 * screen never says "listening" while it is not. stop() ends everything.
 */
export interface KeepListeningOptions extends Omit<SpeechInputOptions, 'continuous' | 'onDeviceOnly'> {
  /** A start is being tried (on the iPhone the first one may be showing iOS's permission questions). */
  onStarting?: () => void
  /** A start or a listen that failed without being fatal: the raw code; it tries again after the backoff. */
  onFailure?: (code: string) => void
}

export function keepListening(kind: SpeechInputKind, o: KeepListeningOptions, doc: DocLike | null = typeof document !== 'undefined' ? document : null): { stop(): void } {
  let stopped = false
  let ends = 0
  let timer: ReturnType<typeof setTimeout> | null = null
  let current: SpeechListener | null = null
  let since = 0
  const hidden = () => doc?.visibilityState === 'hidden'
  const clear = () => { if (timer) { clearTimeout(timer); timer = null } }
  const fatal = (e: SpeechInputError) => e === 'not-allowed' || e === 'unavailable'
  /** `quick`: the audio around it changed (not the recogniser failing): back at once, no backoff. */
  const later = (quick = false) => {
    if (stopped || timer || hidden()) return
    if (since && Date.now() - since >= SETTLED_MS) ends = 0
    since = 0
    if (quick) { timer = setTimeout(() => { timer = null; arm() }, rearmDelay(1)); return }
    ends++
    timer = setTimeout(() => { timer = null; arm() }, rearmDelay(ends))
  }
  const arm = () => {
    if (stopped || hidden() || current) return
    // While a start is pending its outcome is decided by the start itself (resolve or reject), never by an
    // end the listener reports on the way: the native path says "not listening" when a start fails, and a
    // re-arm from that swallowed a refused permission for good (builds 13/14: "Not listening right now").
    let pending = true
    let failCode = ''
    const l = createSpeechListener(kind, {
      lang: o.lang,
      continuous: true,
      // On the iPhone the plugin picks the phone's own recogniser where it can (en-US for any English) and
      // only then Apple's service; the screen says which (onDevice), for as long as it listens.
      onDeviceOnly: false,
      onResult: (text, final) => { if (current === l) { ends = 0; o.onResult(text, final) } },
      onState: (on, reason, info) => {
        if (current !== l) return
        if (!on && pending) return
        o.onState?.(on, reason, info)
        if (on) since = Date.now()
        else {
          current = null
          if (info?.code) o.onFailure?.(info.code)
          // Back at once when the audio around it changed or the app was only inactive for a moment
          // (Control Center, a banner, the AirPlay picker: the plugin stops on resign active).
          later(reason === 'interrupted' || reason === 'backgrounded')
        }
      },
      onError: (e, code) => {
        failCode = code || e
        if (current !== l || pending) return
        if (fatal(e)) { stopped = true; clear(); current = null; o.onState?.(false); o.onError?.(e, code) }
      },
    })
    current = l
    o.onStarting?.()
    l.start().then(() => { pending = false }, (e: unknown) => {
      pending = false
      if (current !== l) return
      current = null
      const err = (typeof e === 'string' ? e : errorOf(e)) as SpeechInputError
      const code = failCode || codeOf(e)
      if (fatal(err)) { if (!stopped) { stopped = true; clear(); o.onState?.(false); o.onError?.(err, code) } return }
      o.onState?.(false, 'failed', { code })
      o.onFailure?.(code)
      later()
    })
  }
  const onVisibility = () => {
    if (stopped) return
    if (hidden()) { clear(); const l = current; current = null; l?.stop(); o.onState?.(false, 'hidden') } else { ends = 0; arm() }
  }
  doc?.addEventListener('visibilitychange', onVisibility)
  arm()
  return {
    stop() {
      if (stopped && !current) { doc?.removeEventListener('visibilitychange', onVisibility); return }
      stopped = true
      clear()
      doc?.removeEventListener('visibilitychange', onVisibility)
      const l = current
      current = null
      l?.stop()
      o.onState?.(false, 'off')
    },
  }
}
