// Speech recognition for the trainer's mic (speech-input.ts): which recogniser, the browser path over
// a fake SpeechRecognition, the iPhone path over a fake plugin, and the Swift plugin's wiring.
import { afterEach, describe, expect, it, vi } from 'vitest'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { speechInputKind, createSpeechListener, setSpeechInputPlugin, speechLeavesDevice } from './speech-input.ts'

const IOS = fileURLToPath(new URL('../../ios/App/', import.meta.url))
const read = p => readFileSync(IOS + p, 'utf8')

afterEach(() => {
  delete globalThis.SpeechRecognition
  delete globalThis.webkitSpeechRecognition
  delete globalThis.Capacitor
  vi.unstubAllEnvs()
  setSpeechInputPlugin(null)
})

function fakeRec() {
  const made = []
  class Rec {
    constructor() { made.push(this) }
    start() { queueMicrotask(() => this.onstart?.()) }
    abort() { this.aborted = true; this.onend?.() }
    stop() { this.onend?.() }
  }
  const result = (r, text, isFinal) => r.onresult({ resultIndex: 0, results: [Object.assign([{ transcript: text }], { isFinal })] })
  return { Rec, made, result }
}

describe('which recogniser', () => {
  it('a browser with (webkit)SpeechRecognition: web; without: none', () => {
    expect(speechInputKind()).toBeNull()
    globalThis.webkitSpeechRecognition = fakeRec().Rec
    expect(speechInputKind()).toBe('web')
  })

  it('the phone apps never use the page\'s recogniser; the iPhone app uses its plugin', () => {
    vi.stubEnv('VITE_MOBILE', '1')
    globalThis.SpeechRecognition = fakeRec().Rec
    globalThis.Capacitor = { getPlatform: () => 'android', isPluginAvailable: () => false }
    expect(speechInputKind()).toBeNull()
    globalThis.Capacitor = { getPlatform: () => 'ios', isPluginAvailable: n => n === 'SpeechInput' }
    expect(speechInputKind()).toBe('native')
  })

  it('a browser always sends the audio away; the iPhone only where it cannot recognise on the phone', async () => {
    expect(await speechLeavesDevice('web', 'en-US')).toBe(true)
    setSpeechInputPlugin({ available: async () => ({ available: true, onDevice: true }) })
    expect(await speechLeavesDevice('native', 'en-US')).toBe(false)
    setSpeechInputPlugin({ available: async () => ({ available: true, onDevice: false }) })
    expect(await speechLeavesDevice('native', 'en-US')).toBe(true)
  })
})

describe('the browser path', () => {
  it('listening only once the recogniser says so; interim and final results; stop aborts', async () => {
    const f = fakeRec()
    globalThis.SpeechRecognition = f.Rec
    const seen = [], states = []
    const l = createSpeechListener('web', { lang: 'en-US', onResult: (t, fin) => seen.push([t, fin]), onState: s => states.push(s) })
    const p = l.start()
    expect(states).toEqual([])
    await p
    expect(states).toEqual([true])
    const r = f.made[0]
    expect(r).toMatchObject({ lang: 'en-US', interimResults: true, continuous: false })
    f.result(r, 'twen', false)
    f.result(r, ' twenty kilos ', true)
    expect(seen).toEqual([['twen', false], ['twenty kilos', true]])
    l.stop()
    expect(r.aborted).toBe(true)
    expect(states).toEqual([true, false])
  })

  it('a refused microphone is "not-allowed"', async () => {
    const f = fakeRec()
    f.Rec.prototype.start = function () { queueMicrotask(() => { this.onerror?.({ error: 'not-allowed' }); this.onend?.() }) }
    globalThis.SpeechRecognition = f.Rec
    const errors = []
    await expect(createSpeechListener('web', { lang: 'en', onResult: () => {}, onError: e => errors.push(e) }).start()).rejects.toBe('not-allowed')
    expect(errors).toEqual(['not-allowed'])
  })
})

describe('the iPhone path (SpeechInput plugin)', () => {
  it('starts with the language and mode, passes results, and stops', async () => {
    const ls = {}
    const plugin = {
      start: vi.fn(async () => { ls.state?.({ listening: true }); return { onDevice: true } }),
      stop: vi.fn(async () => {}),
      addListener: (ev, fn) => { ls[ev] = fn; return { remove: () => { delete ls[ev] } } },
    }
    setSpeechInputPlugin(plugin)
    const seen = [], states = []
    const l = createSpeechListener('native', { lang: 'en-GB', continuous: true, onResult: (t, fin) => seen.push([t, fin]), onState: s => states.push(s) })
    await l.start()
    expect(plugin.start).toHaveBeenCalledWith(expect.objectContaining({ lang: 'en-GB', continuous: true }))
    ls.result({ text: 'stop', final: false })
    expect(seen).toEqual([['stop', false]])
    l.stop()
    await Promise.resolve(); await Promise.resolve()
    expect(plugin.stop).toHaveBeenCalled()
    expect(states).toEqual([true, false])
  })

  it('a refusal is passed on and nothing says it is listening', async () => {
    setSpeechInputPlugin({ start: async () => { throw Object.assign(new Error('no'), { code: 'not-allowed' }) }, stop: async () => {}, addListener: () => ({ remove() {} }) })
    const states = [], errors = []
    await expect(createSpeechListener('native', { lang: 'en', onResult: () => {}, onState: s => states.push(s), onError: e => errors.push(e) }).start()).rejects.toBe('not-allowed')
    expect(states).toEqual([false])
    expect(errors).toEqual(['not-allowed'])
  })
})

describe('the Swift plugin and how the app builds it', () => {
  const swift = read('App/SpeechInputPlugin.swift')

  it('is SpeechInput, on the phone where it can, in a session that mixes with the music', () => {
    expect(swift).toMatch(/jsName = "SpeechInput"/)
    expect(swift).toMatch(/requiresOnDeviceRecognition = true/)
    expect(swift).toMatch(/setCategory\(\.playAndRecord, mode: \.default, options: \[\.mixWithOthers, \.defaultToSpeaker, \.allowBluetoothA2DP\]\)/)
    // Hands-free Bluetooth would drop headphones into the call profile.
    const code = swift.split('\n').filter(l => !/^\s*(\*|\/\/|\/\*\*)/.test(l)).join('\n')
    expect(code).not.toMatch(/\.allowBluetooth[\],\s]/)
    expect(swift).toMatch(/notifyOthersOnDeactivation/)
    expect(swift).toMatch(/willResignActiveNotification/)
  })

  it('is registered with the bridge and compiled into the App target', () => {
    expect(read('App/MainViewController.swift')).toMatch(/registerPluginInstance\(SpeechInputPlugin\(\)\)/)
    const pbx = read('App.xcodeproj/project.pbxproj')
    expect(pbx.match(/SpeechInputPlugin\.swift/g)).toHaveLength(6)
    expect(pbx).toMatch(/AA7B1F000000000000000002 \/\* SpeechInputPlugin\.swift in Sources \*\/,/)
  })

  it('the rest alert leaves the mic\'s session alone while it listens', () => {
    const rest = read('App/RestAlertPlugin.swift')
    // apply's activation and letGo; mixWithMusic is then never reached while it listens.
    expect(rest.match(/if SpeechInputPlugin\.holdsAudio \{ ledger\.did(FailActivation|Deactivate)\(\); return \}/g)).toHaveLength(2)
  })

  it('Info.plist says what the mic and speech recognition are for', () => {
    const plist = read('App/Info.plist')
    expect(plist).toMatch(/<key>NSSpeechRecognitionUsageDescription<\/key>\s*<string>[^<]*Vitruvian trainer[^<]*<\/string>/)
    expect(plist).toMatch(/<key>NSMicrophoneUsageDescription<\/key>\s*<string>[^<]*Vitruvian trainer[^<]*<\/string>/)
  })
})
