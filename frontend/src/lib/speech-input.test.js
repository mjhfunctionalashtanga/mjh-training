// Speech recognition for the trainer's mic (speech-input.ts): which recogniser, the browser path over
// a fake SpeechRecognition, the iPhone path over a fake plugin, and the Swift plugin's wiring.
import { afterEach, describe, expect, it, vi } from 'vitest'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { speechInputKind, createSpeechListener, setSpeechInputPlugin, speechLeavesDevice, keepListening, rearmDelay } from './speech-input.ts'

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

  // Build 10 never listened: start() ran finish() first, and finish() read engine.inputNode while the
  // session was still the resting .ambient. An engine whose input node is made then keeps a 0 Hz input
  // format after .playAndRecord (seen on the iOS 26.5 simulator), so every start threw "No microphone
  // input". Now the engine is made fresh in begin(), after the session records, and nothing else makes one.
  it('never touches the microphone before the session records: a fresh engine after setActive', () => {
    const code = swift.split('\n').filter(l => !/^\s*(\*|\/\/|\/\*\*)/.test(l)).join('\n')
    expect(code).not.toMatch(/let engine = AVAudioEngine\(\)/)
    expect(code.match(/AVAudioEngine\(\)/g)).toHaveLength(1)
    const begin = code.slice(code.indexOf('private func begin('), code.indexOf('private func newUtterance('))
    expect(begin.indexOf('setActive(true)')).toBeGreaterThan(0)
    expect(begin.indexOf('try startEngine()')).toBeGreaterThan(begin.indexOf('setActive(true)'))
    // inputNode is read only on an engine that exists: in startEngine and dropEngine (guarded).
    expect(code.match(/\.inputNode/g)).toHaveLength(2)
    expect(code).toMatch(/guard let e = engine else \{ return \}\s*engine = nil\s*if e\.isRunning \{ e\.stop\(\) \}\s*e\.inputNode\.removeTap/)
    // finish() never makes an engine
    const finish = code.slice(code.indexOf('private func finish('), code.indexOf('@objc private func resignActive'))
    expect(finish).not.toMatch(/inputNode|AVAudioEngine\(\)/)
    // A configuration change restarts in place before it gives up.
    expect(code).toMatch(/private func engineChanged\(\) \{[\s\S]*try startEngine\(\)[\s\S]*finish\(reason: "interrupted"\)/)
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

describe('listening on and on (keepListening)', () => {
  const doc = () => {
    const ls = new Set()
    return { visibilityState: 'visible', addEventListener: (_, f) => ls.add(f), removeEventListener: (_, f) => ls.delete(f), fire() { for (const f of ls) f() }, ls }
  }
  afterEach(() => vi.useRealTimers())

  it('the backoff: 0.3 s, doubling, at most 30 s', () => {
    expect([1, 2, 3, 4, 10, 20].map(rearmDelay)).toEqual([300, 600, 1200, 2400, 30000, 30000])
  })

  it('re-arms after each end with a growing wait; a result starts the backoff over', async () => {
    vi.useFakeTimers()
    const f = fakeRec()
    globalThis.SpeechRecognition = f.Rec
    const states = [], seen = []
    const k = keepListening('web', { lang: 'en', onResult: (t, fin) => seen.push([t, fin]), onState: s => states.push(s) }, doc())
    await vi.advanceTimersByTimeAsync(0)
    expect(f.made).toHaveLength(1)
    expect(f.made[0].continuous).toBe(true)
    f.made[0].onend()
    await vi.advanceTimersByTimeAsync(299)
    expect(f.made).toHaveLength(1)
    await vi.advanceTimersByTimeAsync(1)
    expect(f.made).toHaveLength(2)
    f.made[1].onend()
    await vi.advanceTimersByTimeAsync(599)
    expect(f.made).toHaveLength(2)
    await vi.advanceTimersByTimeAsync(1)
    expect(f.made).toHaveLength(3)
    f.result(f.made[2], 'stop', false)
    expect(seen).toEqual([['stop', false]])
    f.made[2].onend()
    await vi.advanceTimersByTimeAsync(300)
    expect(f.made).toHaveLength(4)
    expect(states.filter(Boolean)).toHaveLength(4)
    k.stop()
    expect(f.made[3].aborted).toBe(true)
    await vi.advanceTimersByTimeAsync(60_000)
    expect(f.made).toHaveLength(4)
    expect(states.at(-1)).toBe(false)
  })

  it('a refused permission ends it for good and says so', async () => {
    vi.useFakeTimers()
    const f = fakeRec()
    f.Rec.prototype.start = function () { queueMicrotask(() => { this.onerror?.({ error: 'not-allowed' }); this.onend?.() }) }
    globalThis.SpeechRecognition = f.Rec
    const errors = [], states = []
    keepListening('web', { lang: 'en', onResult: () => {}, onError: e => errors.push(e), onState: s => states.push(s) }, doc())
    await vi.advanceTimersByTimeAsync(60_000)
    expect(f.made).toHaveLength(1)
    expect(errors).toEqual(['not-allowed'])
    expect(states).toEqual([false])
  })

  it('the page hidden stops it; visible again, it listens afresh; stop() lets go of the page', async () => {
    vi.useFakeTimers()
    const f = fakeRec()
    globalThis.SpeechRecognition = f.Rec
    const d = doc()
    const k = keepListening('web', { lang: 'en', onResult: () => {} }, d)
    await vi.advanceTimersByTimeAsync(0)
    d.visibilityState = 'hidden'; d.fire()
    expect(f.made[0].aborted).toBe(true)
    await vi.advanceTimersByTimeAsync(60_000)
    expect(f.made).toHaveLength(1)
    d.visibilityState = 'visible'; d.fire()
    await vi.advanceTimersByTimeAsync(0)
    expect(f.made).toHaveLength(2)
    k.stop()
    expect(d.ls.size).toBe(0)
  })
})
