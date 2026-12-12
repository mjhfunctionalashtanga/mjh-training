import AVFoundation
import Capacitor
import Foundation
import os
import Speech
import UIKit

/**
 * Speech recognition for the Vitruvian trainer's mic (MJH Training fork; lib/speech-input.ts, docs/dev/vitruvian.md
 * "Voice"). WKWebView has no reliable SpeechRecognition, so the page asks this plugin instead. It hears and hands
 * back text; it decides nothing. What the words mean (a weight, an exercise, "start set", "stop") is read on the
 * page, and every rule about sets stays there.
 *
 * - SFSpeechRecognizer with requiresOnDeviceRecognition wherever the phone can recognise the language itself, so
 *   the audio stays on the phone. Where it cannot, Apple's service hears it; `available` and `start` say which
 *   (`onDevice`), and the page says so once.
 * - The music keeps playing. The session is .playAndRecord with:
 *     .mixWithOthers       never interrupts another app's audio (without it, activating the session stops Spotify
 *                          or Apple Music);
 *     .defaultToSpeaker    our own sounds (rep tones, the voice) come out of the speaker, not the earpiece that
 *                          .playAndRecord picks by default;
 *     .allowBluetoothA2DP  headphones stay on their music profile (A2DP) and the iPhone's own mic listens. NOT
 *                          .allowBluetooth (hands-free): that would take the AirPods' mic and drop them into the
 *                          call profile, which turns the music into mono phone-call sound for as long as we listen.
 *   When it stops, the session is let go with .notifyOthersOnDeactivation and goes back to the app's resting
 *   .ambient (RestAlertPlugin.mixWithMusic()). While it listens, RestAlertPlugin leaves the session alone
 *   (`holdsAudio`): a rep cue then plays in this mixing session instead of switching the category away, which
 *   would cut the mic off mid-set.
 * - Stops by itself when the app resigns active or goes to the background (the page may be asleep by then), and
 *   on an audio interruption (a call, Siri). The page gets `state { listening: false, reason }` every time.
 *
 * Usage from JS (lib/speech-input.ts):
 *   const S = registerPlugin('SpeechInput')
 *   await S.available({ lang })                                  // { available, onDevice }
 *   await S.start({ lang, continuous, silenceMs, maxMs })         // { onDevice }; asks for speech + mic the first time
 *   await S.stop()
 *   S.addListener('result', ({ text, final }) => …)               // the current utterance; final after a pause
 *   S.addListener('state', ({ listening, reason, code }) => …)    // reason: 'stopped' | 'done' | 'backgrounded' | 'interrupted' | 'failed'
 *   await S.permissions({ lang })   // { speech, microphone: 'granted'|'denied'|'restricted'|'prompt', available, onDevice }; asks nothing
 *   await S.openSettings()          // the app's page in Settings (after a "Don't Allow", only it can turn them on)
 * A refused start rejects with its own code: 'speech-denied', 'speech-restricted', 'mic-denied', 'unavailable'
 * (no recogniser right now), 'no-on-device' (onDeviceOnly and the phone cannot), 'session' (the audio session would
 * not record), 'no-input' (the microphone gave no audio), 'engine' (it would not start). Every state change is logged
 * (subsystem yoga.mjh.training, category SpeechInput: Console.app on a Mac with the phone attached).
 * `continuous`: a pause ends the utterance with what was heard (final) and the next one starts at once on the
 * same running microphone; otherwise it waits for the recogniser's final text and ends. `onDeviceOnly`: refuse
 * ('no-on-device') where the phone cannot recognise the language itself. Otherwise, where the language cannot be
 * recognised on the phone but en-US can (an English variant), en-US on the phone is used; only then Apple's
 * service (`onDevice: false`, which the page says). `silenceMs`: a pause this long after some words ends the utterance. `maxMs` (one-shot): the
 * most it listens, 0 for no limit.
 */
@objc(SpeechInputPlugin)
public class SpeechInputPlugin: CAPPlugin, CAPBridgedPlugin {
    public let identifier = "SpeechInputPlugin"
    public let jsName = "SpeechInput"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "available", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "start", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "stop", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "permissions", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "openSettings", returnType: CAPPluginReturnPromise),
    ]

    private static let log = Logger(subsystem: "yoga.mjh.training", category: "SpeechInput")

    /// True while the mic holds the audio session (main thread). RestAlertPlugin then plays its cues in it and
    /// does not change the category or deactivate it.
    static private(set) var holdsAudio = false

    /// The request the microphone tap feeds; swapped between utterances, read on the audio thread.
    private final class RequestBox {
        private let lock = NSLock()
        private var request: SFSpeechAudioBufferRecognitionRequest?
        func set(_ r: SFSpeechAudioBufferRecognitionRequest?) { lock.lock(); request = r; lock.unlock() }
        func append(_ b: AVAudioPCMBuffer) { lock.lock(); let r = request; lock.unlock(); r?.append(b) }
    }

    /// A fresh engine for every start, made only once the session records (begin). An engine whose
    /// inputNode was first touched while the session was still the resting .ambient keeps a 0 Hz input
    /// format for good, even after .playAndRecord (build 10: every start failed with "No microphone
    /// input", so voice never listened). So nothing reads inputNode before the session is set.
    private var engine: AVAudioEngine?
    private var engineObserver: NSObjectProtocol?
    private let box = RequestBox()
    private var recognizer: SFSpeechRecognizer?
    private var request: SFSpeechAudioBufferRecognitionRequest?
    private var task: SFSpeechRecognitionTask?
    private var continuous = false
    private var silenceMs = 1000
    private var silenceTimer: DispatchWorkItem?
    private var finalTimer: DispatchWorkItem?
    private var maxTimer: DispatchWorkItem?
    private var lastText = ""
    private var sentFinal = false
    /// Bumped by every stop and every new utterance: a late callback of an older one is ignored.
    private var generation = 0
    private var listening = false
    private var quickErrors = 0
    private var onDevice = false
    private var utteranceStarted = Date()
    /// The phone said it recognises the language itself, but its recogniser would not start
    /// (kLSRErrorDomain 300 "Failed to initialize recognizer": the on-device model missing or not yet
    /// downloaded; seen on the iOS 26.5 simulator, which has no speech asset at all. Whether builds 13/14 hit
    /// this on the phone is not known yet: the code on the status line will say).
    /// For the rest of this run of the app it listens through Apple's service instead, and says so.
    static private var onDeviceBroken = false
    private var lastErrorCode = ""

    override public func load() {
        let nc = NotificationCenter.default
        nc.addObserver(self, selector: #selector(resignActive), name: UIApplication.willResignActiveNotification, object: nil)
        nc.addObserver(self, selector: #selector(resignActive), name: UIApplication.didEnterBackgroundNotification, object: nil)
        nc.addObserver(self, selector: #selector(audioInterrupted(_:)), name: AVAudioSession.interruptionNotification, object: nil)
    }

    deinit { NotificationCenter.default.removeObserver(self) }

    // MARK: the calls

    @objc func available(_ call: CAPPluginCall) {
        let r = pickRecognizer(lang: call.getString("lang") ?? "en-US")
        call.resolve(["available": r?.isAvailable ?? false, "onDevice": (r?.supportsOnDeviceRecognition ?? false) && !SpeechInputPlugin.onDeviceBroken])
    }

    /// What iOS has decided, asking nothing: the page says what is missing before a start fails.
    @objc func permissions(_ call: CAPPluginCall) {
        let speech: String
        switch SFSpeechRecognizer.authorizationStatus() {
        case .authorized: speech = "granted"
        case .denied: speech = "denied"
        case .restricted: speech = "restricted"
        default: speech = "prompt"
        }
        var mic = "prompt"
        if #available(iOS 17.0, *) {
            switch AVAudioApplication.shared.recordPermission {
            case .granted: mic = "granted"
            case .denied: mic = "denied"
            default: mic = "prompt"
            }
        } else {
            switch AVAudioSession.sharedInstance().recordPermission {
            case .granted: mic = "granted"
            case .denied: mic = "denied"
            default: mic = "prompt"
            }
        }
        let r = pickRecognizer(lang: call.getString("lang") ?? "en-US")
        SpeechInputPlugin.log.info("permissions speech=\(speech, privacy: .public) mic=\(mic, privacy: .public) available=\(r?.isAvailable ?? false) onDevice=\(r?.supportsOnDeviceRecognition ?? false)")
        call.resolve(["speech": speech, "microphone": mic, "available": r?.isAvailable ?? false, "onDevice": r?.supportsOnDeviceRecognition ?? false])
    }

    @objc func openSettings(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            if let url = URL(string: UIApplication.openSettingsURLString) { UIApplication.shared.open(url) }
            call.resolve()
        }
    }

    /// The recogniser for `lang`: on the phone if it can; else en-US on the phone for any English (the
    /// commands are English); else `lang` (or en-US) through Apple's service. Nil when none exists.
    private func pickRecognizer(lang: String) -> SFSpeechRecognizer? {
        let mine = SFSpeechRecognizer(locale: Locale(identifier: lang))
        if let r = mine, r.supportsOnDeviceRecognition { return r }
        if lang.lowercased().hasPrefix("en"), let us = SFSpeechRecognizer(locale: Locale(identifier: "en-US")), us.supportsOnDeviceRecognition { return us }
        return mine ?? SFSpeechRecognizer(locale: Locale(identifier: "en-US"))
    }

    @objc func stop(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            self.finish(reason: "stopped")
            call.resolve()
        }
    }

    @objc func start(_ call: CAPPluginCall) {
        let lang = call.getString("lang") ?? "en-US"
        let continuous = call.getBool("continuous") ?? false
        let silence = max(400, min(5000, call.getInt("silenceMs") ?? 1000))
        let maxMs = max(0, min(60_000, call.getInt("maxMs") ?? 8000))
        let onDeviceOnly = call.getBool("onDeviceOnly") ?? false
        SpeechInputPlugin.log.info("start lang=\(lang, privacy: .public) continuous=\(continuous) onDeviceOnly=\(onDeviceOnly)")
        askSpeech { speech in
            guard speech == nil else {
                SpeechInputPlugin.log.error("start refused: \(speech!, privacy: .public)")
                call.reject(speech == "speech-restricted" ? "Speech recognition is restricted on this iPhone" : "Speech recognition is not allowed", speech!)
                return
            }
            self.askMicrophone { micOK in
                guard micOK else {
                    SpeechInputPlugin.log.error("start refused: mic-denied")
                    call.reject("The microphone is not allowed", "mic-denied")
                    return
                }
                DispatchQueue.main.async {
                    // A session still running is replaced quietly: its page listener has let go already,
                    // and the new one must not hear the old one's "stopped".
                    self.finish(reason: "replaced", notify: false)
                    do {
                        try self.begin(lang: lang, continuous: continuous, silenceMs: silence, maxMs: maxMs, onDeviceOnly: onDeviceOnly)
                        call.resolve(["onDevice": self.onDevice])
                    } catch let e as StartError {
                        SpeechInputPlugin.log.error("start failed: \(e.code, privacy: .public) \(e.message, privacy: .public)")
                        self.finish(reason: "failed", code: e.code)
                        call.reject(e.message, e.code)
                    } catch {
                        let ns = error as NSError
                        SpeechInputPlugin.log.error("start failed: engine \(ns.domain, privacy: .public) \(ns.code)")
                        self.finish(reason: "failed", code: "engine")
                        call.reject("Could not start listening: \(error.localizedDescription) (\(ns.domain) \(ns.code))", "engine")
                    }
                }
            }
        }
    }

    // MARK: permissions (each asked once by iOS; after a "no" only Settings can change it)

    /// nil when allowed, else the code: asks iOS (its alert) only while it is undecided.
    private func askSpeech(_ done: @escaping (String?) -> Void) {
        let code: (SFSpeechRecognizerAuthorizationStatus) -> String? = { s in
            switch s {
            case .authorized: return nil
            case .restricted: return "speech-restricted"
            default: return "speech-denied"
            }
        }
        let now = SFSpeechRecognizer.authorizationStatus()
        if now == .notDetermined {
            SpeechInputPlugin.log.info("asking for speech recognition")
            SFSpeechRecognizer.requestAuthorization { s in
                SpeechInputPlugin.log.info("speech recognition answer: \(s.rawValue)")
                done(code(s))
            }
        } else {
            done(code(now))
        }
    }

    private func askMicrophone(_ done: @escaping (Bool) -> Void) {
        if #available(iOS 17.0, *) {
            switch AVAudioApplication.shared.recordPermission {
            case .granted: done(true)
            case .undetermined:
                SpeechInputPlugin.log.info("asking for the microphone")
                AVAudioApplication.requestRecordPermission { ok in SpeechInputPlugin.log.info("microphone answer: \(ok)"); done(ok) }
            default: done(false)
            }
        } else {
            let s = AVAudioSession.sharedInstance()
            switch s.recordPermission {
            case .granted: done(true)
            case .undetermined:
                SpeechInputPlugin.log.info("asking for the microphone")
                s.requestRecordPermission { ok in SpeechInputPlugin.log.info("microphone answer: \(ok)"); done(ok) }
            default: done(false)
            }
        }
    }

    // MARK: listening

    private struct StartError: Error { let code: String; let message: String }

    private func begin(lang: String, continuous: Bool, silenceMs: Int, maxMs: Int, onDeviceOnly: Bool) throws {
        guard let r = pickRecognizer(lang: lang) else {
            throw StartError(code: "unavailable", message: "No speech recogniser for \(lang)")
        }
        guard r.isAvailable else {
            throw StartError(code: "unavailable", message: "Speech recognition is not available right now (\(r.locale.identifier), onDevice \(r.supportsOnDeviceRecognition))")
        }
        if onDeviceOnly && !r.supportsOnDeviceRecognition {
            throw StartError(code: "no-on-device", message: "This iPhone cannot recognise \(r.locale.identifier) on the phone")
        }
        recognizer = r
        onDevice = r.supportsOnDeviceRecognition && !SpeechInputPlugin.onDeviceBroken
        SpeechInputPlugin.log.info("recogniser \(r.locale.identifier, privacy: .public) onDevice=\(r.supportsOnDeviceRecognition)")
        self.continuous = continuous
        self.silenceMs = silenceMs
        quickErrors = 0

        let session = AVAudioSession.sharedInstance()
        SpeechInputPlugin.holdsAudio = true
        do {
            try session.setCategory(.playAndRecord, mode: .default, options: [.mixWithOthers, .defaultToSpeaker, .allowBluetoothA2DP])
            try session.setActive(true)
        } catch {
            let ns = error as NSError
            throw StartError(code: "session", message: "The audio session would not record (\(ns.domain) \(ns.code)): \(ns.localizedDescription)")
        }

        try startEngine()
        listening = true
        newUtterance()
        SpeechInputPlugin.log.info("listening (\(r.locale.identifier, privacy: .public), onDevice=\(self.onDevice))")
        notifyListeners("state", data: ["listening": true, "onDevice": onDevice])
        if maxMs > 0 && !continuous {
            let w = DispatchWorkItem { [weak self] in self?.endUtterance() }
            maxTimer = w
            DispatchQueue.main.asyncAfter(deadline: .now() + .milliseconds(maxMs), execute: w)
        }
    }

    /// A new engine on the recording session: the tap on the microphone, started. Throws if the
    /// microphone gives no audio.
    private func startEngine() throws {
        dropEngine()
        let e = AVAudioEngine()
        engine = e
        engineObserver = NotificationCenter.default.addObserver(forName: .AVAudioEngineConfigurationChange, object: e, queue: .main) { [weak self] _ in
            self?.engineChanged()
        }
        let input = e.inputNode
        let format = input.outputFormat(forBus: 0)
        SpeechInputPlugin.log.info("input format \(format.sampleRate) Hz \(format.channelCount) ch")
        guard format.sampleRate > 0, format.channelCount > 0 else {
            dropEngine()
            throw StartError(code: "no-input", message: "No microphone input (\(format.sampleRate) Hz, \(format.channelCount) ch)")
        }
        let box = self.box
        input.installTap(onBus: 0, bufferSize: 1024, format: format) { buffer, _ in box.append(buffer) }
        e.prepare()
        do { try e.start() } catch {
            dropEngine()
            let ns = error as NSError
            throw StartError(code: "engine", message: "The microphone would not start (\(ns.domain) \(ns.code))")
        }
    }

    /// Stops and forgets the engine, if there is one; never creates one.
    private func dropEngine() {
        if let o = engineObserver { NotificationCenter.default.removeObserver(o); engineObserver = nil }
        guard let e = engine else { return }
        engine = nil
        if e.isRunning { e.stop() }
        e.inputNode.removeTap(onBus: 0)
    }

    /// A fresh request and task on the running microphone.
    private func newUtterance() {
        guard listening, let recognizer = recognizer else { return }
        generation += 1
        let gen = generation
        task?.cancel()
        request?.endAudio()
        let req = SFSpeechAudioBufferRecognitionRequest()
        req.shouldReportPartialResults = true
        if recognizer.supportsOnDeviceRecognition && !SpeechInputPlugin.onDeviceBroken { req.requiresOnDeviceRecognition = true }
        request = req
        box.set(req)
        lastText = ""
        sentFinal = false
        utteranceStarted = Date()
        cancelTimers(keepMax: true)
        task = recognizer.recognitionTask(with: req) { [weak self] result, error in
            DispatchQueue.main.async { self?.handle(result: result, error: error, gen: gen) }
        }
    }

    private func handle(result: SFSpeechRecognitionResult?, error: Error?, gen: Int) {
        guard gen == generation, listening else { return }
        if let result = result {
            quickErrors = 0
            let text = result.bestTranscription.formattedString
            if text != lastText || result.isFinal {
                lastText = text
                if !text.isEmpty { notifyListeners("result", data: ["text": text, "final": result.isFinal]) }
                if result.isFinal { sentFinal = !text.isEmpty }
            }
            if result.isFinal { utteranceDone(); return }
            if !text.isEmpty { armSilence() }
            return
        }
        if let error = error {
            // "No speech" and the like end a task; in continuous mode a new one starts, unless they come
            // one after another (then the page re-arms later, with its own backoff). A quiet room is not a
            // failure: "no speech" after a real listen (2 s or more) starts the next one and counts nothing.
            let ns = error as NSError
            let code = "\(ns.domain) \(ns.code)"
            lastErrorCode = "task \(ns.code)"
            let quiet = ns.code == 1110 && Date().timeIntervalSince(utteranceStarted) >= 2
            SpeechInputPlugin.log.info("task ended: \(code, privacy: .public) \(ns.localizedDescription, privacy: .public) quiet=\(quiet)")
            if !lastText.isEmpty && !sentFinal { notifyListeners("result", data: ["text": lastText, "final": true]); sentFinal = true }
            if continuous && quiet { quickErrors = 0; newUtterance(); return }
            // The on-device recogniser would not start: once, over to Apple's service, on the same microphone.
            if ns.domain == "kLSRErrorDomain" && ns.code == 300 && request?.requiresOnDeviceRecognition == true {
                SpeechInputPlugin.onDeviceBroken = true
                onDevice = false
                SpeechInputPlugin.log.error("on-device recogniser failed to initialise; listening through Apple's service")
                notifyListeners("state", data: ["listening": true, "onDevice": false])
                newUtterance()
                return
            }
            quickErrors += 1
            if continuous && quickErrors < 5 {
                DispatchQueue.main.asyncAfter(deadline: .now() + .milliseconds(300 * quickErrors)) { [weak self] in
                    guard let self = self, gen == self.generation, self.listening else { return }
                    self.newUtterance()
                }
            } else {
                finish(reason: continuous ? "failed" : "done", code: lastErrorCode)
            }
        }
    }

    /// A pause after some words: the utterance is over. Ask for the final text, and take what was heard if
    /// the recogniser never sends it.
    private func armSilence() {
        silenceTimer?.cancel()
        let gen = generation
        let w = DispatchWorkItem { [weak self] in
            guard let self = self, gen == self.generation else { return }
            self.endUtterance()
        }
        silenceTimer = w
        DispatchQueue.main.asyncAfter(deadline: .now() + .milliseconds(silenceMs), execute: w)
    }

    private func endUtterance() {
        // Continuous: what was heard is the utterance, at once, and the next one starts on the same
        // microphone right away, so nothing said meanwhile falls into an ended request.
        if continuous {
            if !lastText.isEmpty && !sentFinal { notifyListeners("result", data: ["text": lastText, "final": true]) }
            sentFinal = true
            newUtterance()
            return
        }
        let gen = generation
        request?.endAudio()
        finalTimer?.cancel()
        let w = DispatchWorkItem { [weak self] in
            guard let self = self, gen == self.generation, self.listening else { return }
            if !self.lastText.isEmpty && !self.sentFinal { self.notifyListeners("result", data: ["text": self.lastText, "final": true]) }
            self.sentFinal = true
            self.utteranceDone()
        }
        finalTimer = w
        DispatchQueue.main.asyncAfter(deadline: .now() + 1.2, execute: w)
    }

    private func utteranceDone() {
        if continuous { newUtterance() } else { finish(reason: "done") }
    }

    private func cancelTimers(keepMax: Bool = false) {
        silenceTimer?.cancel(); silenceTimer = nil
        finalTimer?.cancel(); finalTimer = nil
        if !keepMax { maxTimer?.cancel(); maxTimer = nil }
    }

    /// Stops everything and gives the audio back; tells the page if it was listening. Safe to call any time.
    private func finish(reason: String, notify: Bool = true, code: String = "") {
        generation += 1
        cancelTimers()
        task?.cancel(); task = nil
        request?.endAudio(); request = nil
        box.set(nil)
        dropEngine()
        let was = listening
        listening = false
        if SpeechInputPlugin.holdsAudio {
            SpeechInputPlugin.holdsAudio = false
            // Mixed all along, so nobody's music was stopped; let go and go back to the resting .ambient.
            try? AVAudioSession.sharedInstance().setActive(false, options: [.notifyOthersOnDeactivation])
            RestAlertPlugin.mixWithMusic()
        }
        if was || reason != "replaced" { SpeechInputPlugin.log.info("stopped: \(reason, privacy: .public) \(code, privacy: .public) wasListening=\(was)") }
        if was && notify { notifyListeners("state", data: ["listening": false, "reason": reason, "code": code]) }
    }

    // MARK: the app and the audio around it

    @objc private func resignActive() {
        DispatchQueue.main.async { if self.listening { self.finish(reason: "backgrounded") } }
    }

    @objc private func audioInterrupted(_ note: Notification) {
        guard let raw = note.userInfo?[AVAudioSessionInterruptionTypeKey] as? UInt,
              AVAudioSession.InterruptionType(rawValue: raw) == .began else { return }
        SpeechInputPlugin.log.info("audio interruption began")
        DispatchQueue.main.async { if self.listening { self.finish(reason: "interrupted") } }
    }

    /// The route or format changed under the engine (headphones in or out, another sound changing the
    /// session): it has stopped. The session is set again and a new engine starts in place, with the same
    /// utterance going on; only if that fails does it end (the page starts again if it still wants to).
    private func engineChanged() {
        guard listening, let e = engine, !e.isRunning else { return }
        SpeechInputPlugin.log.info("engine configuration changed; restarting in place")
        do {
            let session = AVAudioSession.sharedInstance()
            if session.category != .playAndRecord {
                try session.setCategory(.playAndRecord, mode: .default, options: [.mixWithOthers, .defaultToSpeaker, .allowBluetoothA2DP])
            }
            try session.setActive(true)
            try startEngine()
        } catch {
            let ns = error as NSError
            SpeechInputPlugin.log.error("restart after a configuration change failed: \(ns.domain, privacy: .public) \(ns.code)")
            finish(reason: "interrupted", code: "session")
        }
    }
}
