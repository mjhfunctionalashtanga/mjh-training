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
  /** Listening for real, or not (any reason). Never "listening" before the recogniser said so. */
  onState?: (listening: boolean) => void
  onError?: (e: SpeechInputError) => void
}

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
export interface SpeechInputPlugin {
  available(o: { lang: string }): Promise<{ available: boolean, onDevice: boolean }>
  start(o: { lang: string, continuous: boolean, silenceMs: number, maxMs: number }): Promise<{ onDevice: boolean }>
  stop(): Promise<void>
  addListener(ev: 'result', fn: (e: { text: string, final: boolean }) => void): Promise<PluginHandle> | PluginHandle
  addListener(ev: 'state', fn: (e: { listening: boolean, reason?: string }) => void): Promise<PluginHandle> | PluginHandle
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

const errorOf = (e: unknown): SpeechInputError => {
  const s = String((e as { code?: unknown, error?: unknown, message?: unknown })?.code ?? (e as { error?: unknown })?.error ?? (e as { message?: unknown })?.message ?? e)
  if (/not-allowed|denied|permission|service-not-allowed/i.test(s)) return 'not-allowed'
  if (/unavailable|not-supported|language/i.test(s)) return 'unavailable'
  if (/no-speech/i.test(s)) return 'no-speech'
  return 'failed'
}

function nativeListener(o: SpeechInputOptions): SpeechListener {
  const handles: Array<Promise<PluginHandle> | PluginHandle> = []
  let live = false
  const drop = () => { for (const h of handles.splice(0)) void Promise.resolve(h).then(x => x?.remove?.(), () => {}) }
  return {
    async start() {
      const p = nativePlugin()
      live = true
      handles.push(p.addListener('result', e => { if (live) o.onResult(String(e?.text ?? ''), e?.final === true) }))
      handles.push(p.addListener('state', e => {
        if (!live) return
        o.onState?.(e?.listening === true)
        if (e?.listening !== true) { live = false; drop() }
      }))
      try {
        await p.start({ lang: o.lang, continuous: !!o.continuous, silenceMs: o.continuous ? 900 : 1300, maxMs: o.continuous ? 0 : 8000 })
      } catch (e) {
        live = false; drop()
        o.onState?.(false)
        const err = errorOf(e)
        o.onError?.(err)
        throw err
      }
    },
    stop() {
      const was = live
      live = false
      drop()
      void Promise.resolve().then(() => nativePlugin().stop()).catch(() => {})
      if (was) o.onState?.(false)
    },
  }
}

// ---------------------------------------------------------------------------------------------
// The browser's recogniser

function webListener(o: SpeechInputOptions): SpeechListener {
  const Ctor = webRecognition()
  let rec: WebRecognition | null = null
  let listening = false
  const set = (v: boolean) => { if (listening !== v) { listening = v; o.onState?.(v) } }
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
          if (rec === r && ev?.error !== 'aborted') o.onError?.(err)
          if (!started) reject(err)
        }
        r.onend = () => { if (rec === r) { rec = null; set(false) } if (!started) reject('failed' as SpeechInputError) }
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
