import AVFoundation
import Capacitor
import Foundation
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
 *   S.addListener('state', ({ listening, reason }) => …)          // reason: 'stopped' | 'done' | 'backgrounded' | 'interrupted' | 'failed'
 * `continuous`: a pause ends the utterance with what was heard (final) and the next one starts at once on the
 * same running microphone; otherwise it waits for the recogniser's final text and ends. `onDeviceOnly`: refuse
 * ('unavailable') where the phone cannot recognise the language itself (voice start and stop listens on and on,
 * and only on the phone). `silenceMs`: a pause this long after some words ends the utterance. `maxMs` (one-shot): the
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
    ]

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

    override public func load() {
        let nc = NotificationCenter.default
        nc.addObserver(self, selector: #selector(resignActive), name: UIApplication.willResignActiveNotification, object: nil)
        nc.addObserver(self, selector: #selector(resignActive), name: UIApplication.didEnterBackgroundNotification, object: nil)
        nc.addObserver(self, selector: #selector(audioInterrupted(_:)), name: AVAudioSession.interruptionNotification, object: nil)
    }

    deinit { NotificationCenter.default.removeObserver(self) }

    // MARK: the calls

    @objc func available(_ call: CAPPluginCall) {
        let r = SFSpeechRecognizer(locale: Locale(identifier: call.getString("lang") ?? "en-US"))
        call.resolve(["available": r?.isAvailable ?? false, "onDevice": r?.supportsOnDeviceRecognition ?? false])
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
        askSpeech { speechOK in
            guard speechOK else { call.reject("Speech recognition is not allowed", "not-allowed"); return }
            self.askMicrophone { micOK in
                guard micOK else { call.reject("The microphone is not allowed", "not-allowed"); return }
                DispatchQueue.main.async {
                    // A session still running is replaced quietly: its page listener has let go already,
                    // and the new one must not hear the old one's "stopped".
                    self.finish(reason: "replaced", notify: false)
                    do {
                        try self.begin(lang: lang, continuous: continuous, silenceMs: silence, maxMs: maxMs, onDeviceOnly: onDeviceOnly)
                        call.resolve(["onDevice": self.onDevice])
                    } catch let e as StartError {
                        self.finish(reason: "failed")
                        call.reject(e.message, e.code)
                    } catch {
                        self.finish(reason: "failed")
                        call.reject("Could not start listening: \(error.localizedDescription)", "failed")
                    }
                }
            }
        }
    }

    // MARK: permissions (each asked once by iOS; after a "no" only Settings can change it)

    private func askSpeech(_ done: @escaping (Bool) -> Void) {
        switch SFSpeechRecognizer.authorizationStatus() {
        case .authorized: done(true)
        case .notDetermined: SFSpeechRecognizer.requestAuthorization { done($0 == .authorized) }
        default: done(false)
        }
    }

    private func askMicrophone(_ done: @escaping (Bool) -> Void) {
        if #available(iOS 17.0, *) {
            switch AVAudioApplication.shared.recordPermission {
            case .granted: done(true)
            case .undetermined: AVAudioApplication.requestRecordPermission { done($0) }
            default: done(false)
            }
        } else {
            let s = AVAudioSession.sharedInstance()
            switch s.recordPermission {
            case .granted: done(true)
            case .undetermined: s.requestRecordPermission { done($0) }
            default: done(false)
            }
        }
    }

    // MARK: listening

    private struct StartError: Error { let code: String; let message: String }

    private func begin(lang: String, continuous: Bool, silenceMs: Int, maxMs: Int, onDeviceOnly: Bool) throws {
        guard let r = SFSpeechRecognizer(locale: Locale(identifier: lang)) ?? SFSpeechRecognizer(locale: Locale(identifier: "en-US")),
              r.isAvailable else {
            throw StartError(code: "unavailable", message: "Speech recognition is not available right now")
        }
        // Listening on and on (voice start and stop) only where the audio stays on the phone.
        if onDeviceOnly && !r.supportsOnDeviceRecognition {
            throw StartError(code: "unavailable", message: "This iPhone cannot recognise speech on the phone")
        }
        recognizer = r
        onDevice = r.supportsOnDeviceRecognition
        self.continuous = continuous
        self.silenceMs = silenceMs
        quickErrors = 0

        let session = AVAudioSession.sharedInstance()
        SpeechInputPlugin.holdsAudio = true
        try session.setCategory(.playAndRecord, mode: .default, options: [.mixWithOthers, .defaultToSpeaker, .allowBluetoothA2DP])
        try session.setActive(true)

        try startEngine()
        listening = true
        newUtterance()
        notifyListeners("state", data: ["listening": true])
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
        guard format.sampleRate > 0, format.channelCount > 0 else {
            dropEngine()
            throw StartError(code: "no-input", message: "No microphone input")
        }
        let box = self.box
        input.installTap(onBus: 0, bufferSize: 1024, format: format) { buffer, _ in box.append(buffer) }
        e.prepare()
        do { try e.start() } catch { dropEngine(); throw error }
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
        if recognizer.supportsOnDeviceRecognition { req.requiresOnDeviceRecognition = true }
        request = req
        box.set(req)
        lastText = ""
        sentFinal = false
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
        if error != nil {
            // "No speech" and the like end a task; in continuous mode a new one starts, unless they come
            // one after another (then the page re-arms later, with its own backoff).
            if !lastText.isEmpty && !sentFinal { notifyListeners("result", data: ["text": lastText, "final": true]); sentFinal = true }
            quickErrors += 1
            if continuous && quickErrors < 5 {
                DispatchQueue.main.asyncAfter(deadline: .now() + .milliseconds(300 * quickErrors)) { [weak self] in
                    guard let self = self, gen == self.generation, self.listening else { return }
                    self.newUtterance()
                }
            } else {
                finish(reason: continuous ? "failed" : "done")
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
    private func finish(reason: String, notify: Bool = true) {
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
        if was && notify { notifyListeners("state", data: ["listening": false, "reason": reason]) }
    }

    // MARK: the app and the audio around it

    @objc private func resignActive() {
        DispatchQueue.main.async { if self.listening { self.finish(reason: "backgrounded") } }
    }

    @objc private func audioInterrupted(_ note: Notification) {
        guard let raw = note.userInfo?[AVAudioSessionInterruptionTypeKey] as? UInt,
              AVAudioSession.InterruptionType(rawValue: raw) == .began else { return }
        DispatchQueue.main.async { if self.listening { self.finish(reason: "interrupted") } }
    }

    /// The route or format changed under the engine (headphones in or out, another sound changing the
    /// session): it has stopped. The session is set again and a new engine starts in place, with the same
    /// utterance going on; only if that fails does it end (the page starts again if it still wants to).
    private func engineChanged() {
        guard listening, let e = engine, !e.isRunning else { return }
        do {
            let session = AVAudioSession.sharedInstance()
            if session.category != .playAndRecord {
                try session.setCategory(.playAndRecord, mode: .default, options: [.mixWithOthers, .defaultToSpeaker, .allowBluetoothA2DP])
            }
            try session.setActive(true)
            try startEngine()
        } catch {
            finish(reason: "interrupted")
        }
    }
}
