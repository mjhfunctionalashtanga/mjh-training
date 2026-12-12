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
    expect(code).toMatch(/private func engineChanged\(\) \{[\s\S]*try startEngine\(\)[\s\S]*finish\(reason: "interrupted"/)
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

// Builds 13/14 on the phone (owner, 2026-12-11: "It says not listening right now and it does not use
// voice"): the native listener said "not listening" before it passed on why a start failed, the keeper
// re-armed on that end, and the error that followed was ignored. A refused permission or no recogniser
// then looked exactly like a quiet re-arm, forever. These run the keeper over a fake plugin.
describe('the keeper over the iPhone plugin (a mocked SpeechInput)', () => {
  const fake = (startImpl) => {
    const fns = { result: new Set(), state: new Set() }
    const p = {
      start: vi.fn(async o => startImpl(o, fns)),
      stop: vi.fn(async () => {}),
      addListener: (ev, fn) => { fns[ev].add(fn); return { remove() { fns[ev].delete(fn) } } },
      emit: (ev, e) => { for (const f of [...fns[ev]]) f(e) },
    }
    return p
  }
  const run = p => {
    vi.useFakeTimers()
    setSpeechInputPlugin(p)
    const log = { states: [], errors: [], failures: [], starting: 0 }
    const k = keepListening('native', {
      lang: 'en-US', onResult: () => {},
      onState: (on, reason, info) => log.states.push([on, reason ?? null, info?.code ?? null, info?.onDevice ?? null]),
      onError: (e, code) => log.errors.push([e, code]),
      onFailure: code => log.failures.push(code),
      onStarting: () => { log.starting++ },
    }, null)
    return { k, log }
  }
  afterEach(() => vi.useRealTimers())

  for (const [code, err] of [['speech-denied', 'not-allowed'], ['mic-denied', 'not-allowed'], ['speech-restricted', 'not-allowed'], ['not-allowed', 'not-allowed'], ['unavailable', 'unavailable'], ['no-on-device', 'unavailable']]) {
    it(`a start refused with "${code}" ends it for good and says "${err}" with the code`, async () => {
      const p = fake(() => { throw Object.assign(new Error('no'), { code }) })
      const { log } = run(p)
      await vi.advanceTimersByTimeAsync(60_000)
      expect(p.start).toHaveBeenCalledTimes(1)
      expect(log.errors).toEqual([[err, code]])
      expect(log.states.every(s => s[0] === false)).toBe(true)
    })
  }

  for (const code of ['no-input', 'session', 'engine']) {
    it(`a start failing with "${code}" is not fatal: said as a failure with its code, then tried again`, async () => {
      const p = fake(() => { throw Object.assign(new Error('x'), { code }) })
      const { log } = run(p)
      await vi.advanceTimersByTimeAsync(0)
      expect(log.failures).toEqual([code])
      expect(log.errors).toEqual([])
      await vi.advanceTimersByTimeAsync(300)
      expect(p.start).toHaveBeenCalledTimes(2)
      expect(log.starting).toBe(2)
    })
  }

  it('listens on the phone where it can, else Apple\'s service: never refused for being off the phone, and says which', async () => {
    const p = fake((o, fns) => { for (const f of fns.state) f({ listening: true, onDevice: false }); return { onDevice: false } })
    const { log } = run(p)
    await vi.advanceTimersByTimeAsync(0)
    expect(p.start.mock.calls[0][0]).toMatchObject({ continuous: true, onDeviceOnly: false })
    expect(log.states).toEqual([[true, null, null, false]])
  })

  it('an end with a code (a task error, the session lost) is a failure with that code, and it re-arms', async () => {
    const p = fake((o, fns) => { for (const f of fns.state) f({ listening: true, onDevice: true }); return { onDevice: true } })
    const { log } = run(p)
    await vi.advanceTimersByTimeAsync(0)
    p.emit('state', { listening: false, reason: 'failed', code: 'task 1101' })
    expect(log.failures).toEqual(['task 1101'])
    await vi.advanceTimersByTimeAsync(300)
    expect(p.start).toHaveBeenCalledTimes(2)
  })

  it('an interruption comes back at once, without the backoff growing', async () => {
    const p = fake((o, fns) => { for (const f of fns.state) f({ listening: true }); return { onDevice: true } })
    run(p)
    await vi.advanceTimersByTimeAsync(0)
    for (let i = 0; i < 4; i++) { p.emit('state', { listening: false, reason: 'interrupted' }); await vi.advanceTimersByTimeAsync(300) }
    expect(p.start).toHaveBeenCalledTimes(5)
  })

  it('stop() during a pending start (iOS still asking) lets go and never re-arms', async () => {
    let answer
    const p = fake(() => new Promise((_, rej) => { answer = rej }))
    const { k } = run(p)
    await vi.advanceTimersByTimeAsync(0)
    k.stop()
    answer(Object.assign(new Error('x'), { code: 'no-input' }))
    await vi.advanceTimersByTimeAsync(60_000)
    expect(p.start).toHaveBeenCalledTimes(1)
  })

  it('permissions and Open Settings reach the plugin; an older app build without them is no error', async () => {
    const { speechPermissions, openSpeechSettings } = await import('./speech-input.ts')
    const p = { permissions: vi.fn(async () => ({ speech: 'granted', microphone: 'denied', available: true, onDevice: true })), openSettings: vi.fn(async () => {}) }
    setSpeechInputPlugin(p)
    expect(await speechPermissions('native', 'en-US')).toMatchObject({ microphone: 'denied' })
    expect(await speechPermissions('web', 'en-US')).toBeNull()
    expect(await openSpeechSettings()).toBe(true)
    setSpeechInputPlugin({})
    expect(await speechPermissions('native', 'en-US')).toBeNull()
    expect(await openSpeechSettings()).toBe(false)
  })
})

describe('the Swift plugin: says why, and logs every change', () => {
  const swift = read('App/SpeechInputPlugin.swift')
  it('each refusal and failure has its own code', () => {
    for (const c of ['speech-denied', 'speech-restricted', 'mic-denied', 'no-on-device', 'session', 'no-input', 'engine', 'unavailable']) expect(swift).toContain(`"${c}"`)
  })
  it('logs with os Logger, and exposes permissions and openSettings', () => {
    expect(swift).toMatch(/Logger\(subsystem: "yoga\.mjh\.training", category: "SpeechInput"\)/)
    expect(swift).toMatch(/CAPPluginMethod\(name: "permissions"/)
    expect(swift).toMatch(/CAPPluginMethod\(name: "openSettings"/)
    expect((swift.match(/SpeechInputPlugin\.log\./g) || []).length).toBeGreaterThanOrEqual(12)
  })
  // Seen on the iOS 26.5 simulator with both permissions granted: supportsOnDeviceRecognition true, then
  // every task ended at once with kLSRErrorDomain 300 "Failed to initialize recognizer"; five of those
  // and it stopped, over and over ("Not listening right now"). Now it moves to Apple's service, once.
  it('an on-device recogniser that will not start (kLSRErrorDomain 300) moves to Apple\'s service and says so', () => {
    expect(swift).toMatch(/ns\.domain == "kLSRErrorDomain" && ns\.code == 300 && request\?\.requiresOnDeviceRecognition == true \{\s*SpeechInputPlugin\.onDeviceBroken = true\s*onDevice = false/)
    expect(swift).toMatch(/notifyListeners\("state", data: \["listening": true, "onDevice": false\]\)\s*newUtterance\(\)/)
    expect(swift).toMatch(/supportsOnDeviceRecognition && !SpeechInputPlugin\.onDeviceBroken \{ req\.requiresOnDeviceRecognition = true \}/)
  })
  it('falls back to en-US on the phone for any English before Apple\'s service', () => {
    expect(swift).toMatch(/hasPrefix\("en"\), let us = SFSpeechRecognizer\(locale: Locale\(identifier: "en-US"\)\), us\.supportsOnDeviceRecognition/)
  })
})
