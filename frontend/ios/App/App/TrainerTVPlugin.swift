import AVFoundation
import Capacitor
import CoreImage
import Foundation
import Photos
import UIKit

/**
 * The Vitruvian lift screen on a TV (MJH Training fork; lib/trainer-tv.ts, components/LiftCamera.jsx,
 * docs/dev/vitruvian.md "Camera mirror and the TV").
 *
 * When the iPhone mirrors to an Apple TV (Screen Mirroring), or a display is plugged in, iOS hands
 * the app a second scene for that screen (UIWindowSceneSessionRoleExternalDisplayNonInteractive,
 * iOS 16+; UIWindowSceneSessionRoleExternalDisplay before). A window put there replaces the mirror
 * on that screen ("Moving a UIWindow to this screen will disable mirroring", UIScreen.h
 * mirroredScreen); without one, the TV keeps mirroring. So the TV shows our own view only while
 * the lift screen is up and says so (`update` with active true), and the phone keeps its own UI and
 * STOP. The page sends what to draw at rep events; nothing here decides anything about a set.
 *
 * The camera: one capture session may hold a camera at a time (AVCaptureSession.h, "stolen away by
 * another AVCaptureSession"), and the web view's getUserMedia is one. So with a TV the page lets go
 * of its camera first and this plugin runs the only session: its preview layer on the TV, and a
 * movie file output for "Record". The phone then shows the count without the picture.
 *
 * Saving: stopRecording hands back the file; saveRecording puts it in Photos (add-only) once the
 * set is over, so the one-time Photos question never covers STOP. Nothing is uploaded.
 *
 * Sound: off unless the page asks. The session never configures the app's audio session itself
 * (automaticallyConfiguresApplicationAudioSession = false), so it does not take the speech
 * recogniser's (SpeechInputPlugin); with sound it records in the same mixing .playAndRecord.
 *
 * Teardown: the camera stops when the page says so, the TV goes away, or the app goes to the
 * background (the page may be asleep by then).
 */
@objc(TrainerTVPlugin)
public class TrainerTVPlugin: CAPPlugin, CAPBridgedPlugin {
    public let identifier = "TrainerTVPlugin"
    public let jsName = "TrainerTV"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "status", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "update", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "camera", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "startRecording", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "stopRecording", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "saveRecording", returnType: CAPPluginReturnPromise),
    ]

    override public func load() {
        TrainerTV.shared.onDisplay = { [weak self] connected in self?.notifyListeners("display", data: ["connected": connected]) }
        TrainerTV.shared.onCamera = { [weak self] state in self?.notifyListeners("camera", data: ["state": state]) }
    }

    @objc func status(_ call: CAPPluginCall) {
        DispatchQueue.main.async { call.resolve(["supported": true, "connected": TrainerTV.shared.connected]) }
    }

    @objc func update(_ call: CAPPluginCall) {
        let s = call.options as? [String: Any] ?? [:]
        DispatchQueue.main.async { TrainerTV.shared.apply(s); call.resolve() }
    }

    @objc func camera(_ call: CAPPluginCall) {
        let on = call.getBool("on") ?? false
        let facing = call.getString("facing") ?? "user"
        DispatchQueue.main.async {
            guard on else { TrainerTV.shared.stopCamera(); call.resolve(["on": false]); return }
            TrainerTV.shared.startCamera(facing: facing) { ok in call.resolve(["on": ok]) }
        }
    }

    @objc func startRecording(_ call: CAPPluginCall) {
        let audio = call.getBool("audio") ?? false
        TrainerTV.shared.camera.startRecording(audio: audio) { ok in
            if ok { call.resolve(["recording": true]) } else { call.reject("The camera is not running", "unavailable") }
        }
    }

    @objc func stopRecording(_ call: CAPPluginCall) {
        TrainerTV.shared.camera.stopRecording { url in call.resolve(url.map { ["path": $0.absoluteString] } ?? [:]) }
    }

    @objc func saveRecording(_ call: CAPPluginCall) {
        guard let path = call.getString("path"), let url = URL(string: path), url.isFileURL,
              url.path.hasPrefix(FileManager.default.temporaryDirectory.path) else {
            call.reject("path must be a recording of this plugin")
            return
        }
        SaveImagePlugin.addVideo(at: url) { ok, denied, message in
            try? FileManager.default.removeItem(at: url)
            if ok { call.resolve(["saved": true]) } else if denied { call.reject("Not allowed to add to Photos", "denied") } else { call.reject(message ?? "Could not save") }
        }
    }
}

// MARK: - The external display

/** The scene iOS makes for an external display (AppDelegate.configurationForConnecting). */
class ExternalDisplaySceneDelegate: UIResponder, UIWindowSceneDelegate {
    func scene(_ scene: UIScene, willConnectTo session: UISceneSession, options connectionOptions: UIScene.ConnectionOptions) {
        guard let ws = scene as? UIWindowScene else { return }
        TrainerTV.shared.attach(ws)
    }

    func sceneDidDisconnect(_ scene: UIScene) { TrainerTV.shared.detach(scene) }
}

/** The TV, on the main thread: its scene, our window on it (only while the page wants it), the camera. */
final class TrainerTV: NSObject {
    static let shared = TrainerTV()

    /// Both external-display roles: the iOS 16+ non-interactive one and the older one, by raw value.
    static func isExternal(_ role: UISceneSession.Role) -> Bool {
        role.rawValue.hasPrefix("UIWindowSceneSessionRoleExternalDisplay")
    }

    /// For screenshots only: `-MJHTrainerTVDemo off|left|right` shows a sample set on the TV
    /// without the page (no Bluetooth, no gate). Nothing but a launch argument sets it.
    static let demoRotation: String? = UserDefaults.standard.string(forKey: "MJHTrainerTVDemo")

    private(set) var scene: UIWindowScene?
    private var window: UIWindow?
    private var view: TrainerTVView?
    private var state: [String: Any] = [:]
    let camera = TrainerTVCamera()
    var onDisplay: ((Bool) -> Void)?
    var onCamera: ((String) -> Void)?

    var connected: Bool { scene != nil }
    private var active: Bool { (state["active"] as? Bool) == true }

    override init() {
        super.init()
        camera.onState = { [weak self] s in
            DispatchQueue.main.async {
                self?.view?.cameraRunning = s == "on"
                self?.onCamera?(s)
            }
        }
        NotificationCenter.default.addObserver(self, selector: #selector(background), name: UIApplication.didEnterBackgroundNotification, object: nil)
    }

    func attach(_ s: UIWindowScene) {
        scene = s
        if let r = TrainerTV.demoRotation { state = TrainerTV.demoState(rotation: r) }
        refresh()
        onDisplay?(true)
    }

    func detach(_ s: UIScene) {
        guard s === scene else { return }
        tearDownWindow()
        scene = nil
        stopCamera()
        onDisplay?(false)
    }

    func apply(_ s: [String: Any]) {
        state = s
        refresh()
    }

    func startCamera(facing: String, done: @escaping (Bool) -> Void) {
        camera.start(facing: facing) { [weak self] ok in
            DispatchQueue.main.async {
                self?.view?.attach(session: ok ? self?.camera.session : nil)
                self?.view?.cameraRunning = ok
                done(ok)
            }
        }
    }

    func stopCamera() {
        camera.stop()
        view?.cameraRunning = false
    }

    @objc private func background() {
        guard camera.session.isRunning || camera.isRecording else { return }
        stopCamera()
        onCamera?("stopped")
    }

    private func refresh() {
        guard let scene = scene, active else { tearDownWindow(); return }
        if window == nil {
            let w = UIWindow(windowScene: scene)
            let v = TrainerTVView(frame: scene.coordinateSpace.bounds)
            let vc = UIViewController()
            vc.view = v
            w.rootViewController = vc
            w.isHidden = false
            window = w
            view = v
            if camera.session.isRunning { v.attach(session: camera.session); v.cameraRunning = true }
        }
        view?.apply(state)
    }

    /// Our window off the TV: iOS mirrors the phone there again.
    private func tearDownWindow() {
        window?.isHidden = true
        window?.rootViewController = nil
        window = nil
        view = nil
    }

    static func demoState(rotation: String) -> [String: Any] {
        var d: [String: Any] = [
            "active": true, "camera": true, "facing": "user", "rotation": rotation,
            "big": "7", "of": "/ 10", "line": "Reps 7/10", "kg": "12.5 kg per cable", "mode": "Old School",
            "who": "", "phase": "working", "color": "#30d158",
            "setStart": Date().timeIntervalSince1970 * 1000 - 42_000,
            "heart": ["text": "♥ 142", "color": "#ff9f0a", "live": true],
        ]
        if let v = UserDefaults.standard.string(forKey: "MJHTrainerTVDemoTogether") { d["together"] = demoTogether(view: v) }
        // `-MJHTrainerTVDemoJoin YES`: the join card while setting up.
        if UserDefaults.standard.bool(forKey: "MJHTrainerTVDemoJoin") {
            d["joinQr"] = ["title": "Scan to log your sets", "code": "K7Q2MX", "link": "https://example.org/#/together/K7Q2MX?where=studio", "names": ["Sam", "Alex"]] as [String: Any]
        }
        // `-MJHTrainerTVDemoUpNext YES`: the Up next card between sets, with a rest running.
        if UserDefaults.standard.bool(forKey: "MJHTrainerTVDemoUpNext") {
            d["big"] = "0:42"; d["of"] = ""; d["line"] = "Sam · ready in 0:42"; d["color"] = "#30d158"; d["kg"] = ""; d["mode"] = ""; d["who"] = "Sam · Left"
            d["upNext"] = ["name": "Bulgarian split squat", "who": "Sam · Left", "where": "", "setup": "Vitruvian · TUT · 12.5 kg per cable", "format": "All sets of one exercise, resting between sets.",
                           "explain": "The slower the better.",
                           "plan": "Straight sets · 3 × 8 · Rest 1:30 · About 6 min",
                           "cues": ["Back foot on the bench", "Drop straight down", "Drive through the front heel"], "image": ""] as [String: Any]
        }
        return d
    }

    /// `-MJHTrainerTVDemoTogether lift|turn|board` beside `-MJHTrainerTVDemo`: a sample session on the TV.
    static func demoTogether(view: String) -> [String: Any] {
        [
            "view": view, "title": view == "turn" ? "Lea’s turn" : view == "board" ? "Leaderboard" : "",
            "sub": "Class 12 · Circuit 2 of 3 · Up next: Lea",
            "turn": ["name": "Lea", "big": "6", "of": "/ 10", "line": "Reps", "kg": "12.5 kg per cable · Old School", "heart": ["text": "♥ 151", "color": "#ff9f0a"]],
            "tiles": [
                ["role": "lifter", "name": "Lea", "note": "Video comes in the next update"],
                ["role": "coach", "name": "Michael", "note": "Coach"],
                ["role": "partner", "name": "Tim", "note": "At home"],
                ["role": "partner", "name": "Sam", "note": "Up next"],
            ],
            "heads": ["name": "Name", "points": "Points", "reps": "Reps", "moved": "Moved", "echo": "Echo peak", "heart": "Heart",
                      "work": "Most work", "improved": "Most improved", "pct": "vs your best", "sets": "Sets"],
            "board": [
                ["rank": "1", "name": "Lea", "points": "41", "reps": "28", "moved": "1 240 kg", "echo": "42 kg", "heart": "12", "home": true],
                ["rank": "2", "name": "Andrea", "points": "35", "reps": "30", "moved": "900 kg", "echo": "", "heart": "8", "home": false],
                ["rank": "3", "name": "Tim", "points": "22", "reps": "20", "moved": "600 kg", "echo": "", "heart": "", "home": true],
            ],
            "clock": ["line": "Station 2 · Bench", "next": "next: Station 3 · Row", "phase": "work", "big": "0:42",
                      "endsAt": Date().timeIntervalSince1970 * 1000 + 42_000, "upFrom": 0, "paused": false, "round": "Round 1 of 3"],
            "where": [["name": "Lea", "at": "Vitruvian"], ["name": "Studio lifter 2", "at": "Station 2 · Bench"], ["name": "Tim", "at": "At home"]],
            "improved": [
                ["rank": "1", "name": "Studio lifter 2", "pct": "+12 %", "sets": "4", "home": false],
                ["rank": "2", "name": "Lea", "pct": "+5 %", "sets": "5", "home": true],
                ["rank": "3", "name": "Tim", "pct": "0 %", "sets": "3", "home": true],
            ],
        ]
    }
}

// MARK: - The camera (one AVCaptureSession, only for the TV)

final class TrainerTVCamera: NSObject, AVCaptureFileOutputRecordingDelegate {
    let session = AVCaptureSession()
    private let queue = DispatchQueue(label: "mjh.trainer-tv.camera")
    private var videoInput: AVCaptureDeviceInput?
    private var audioInput: AVCaptureDeviceInput?
    private let movie = AVCaptureMovieFileOutput()
    private var stopDone: ((URL?) -> Void)?
    private var lastFinished: URL?
    private var tookAudioSession = false
    private var coordinator: AnyObject?
    private var rotationObservation: NSKeyValueObservation?
    var onState: ((String) -> Void)?
    var isRecording: Bool { movie.isRecording }

    override init() {
        super.init()
        session.automaticallyConfiguresApplicationAudioSession = false
        let nc = NotificationCenter.default
        nc.addObserver(self, selector: #selector(interrupted), name: AVCaptureSession.wasInterruptedNotification, object: session)
        nc.addObserver(self, selector: #selector(resumed), name: AVCaptureSession.interruptionEndedNotification, object: session)
        nc.addObserver(self, selector: #selector(failed), name: AVCaptureSession.runtimeErrorNotification, object: session)
    }

    @objc private func interrupted() { onState?("interrupted") }
    @objc private func resumed() { onState?("on") }
    @objc private func failed() { onState?("interrupted") }

    func start(facing: String, done: @escaping (Bool) -> Void) {
        AVCaptureDevice.requestAccess(for: .video) { ok in
            guard ok else { done(false); return }
            self.queue.async {
                let s = self.session
                s.beginConfiguration()
                if s.canSetSessionPreset(.high) { s.sessionPreset = .high }
                if let old = self.videoInput { s.removeInput(old); self.videoInput = nil }
                let pos: AVCaptureDevice.Position = facing == "environment" ? .back : .front
                guard let dev = AVCaptureDevice.default(.builtInWideAngleCamera, for: .video, position: pos),
                      let input = try? AVCaptureDeviceInput(device: dev), s.canAddInput(input) else {
                    s.commitConfiguration()
                    done(false)
                    return
                }
                s.addInput(input)
                self.videoInput = input
                if !s.outputs.contains(self.movie), s.canAddOutput(self.movie) { s.addOutput(self.movie) }
                s.commitConfiguration()
                if !s.isRunning { s.startRunning() }
                DispatchQueue.main.async { self.followRotation(of: dev) }
                done(s.isRunning)
            }
        }
    }

    func stop() {
        queue.async {
            if self.movie.isRecording { self.movie.stopRecording() }
            if self.session.isRunning { self.session.stopRunning() }
            self.session.beginConfiguration()
            for i in self.session.inputs { self.session.removeInput(i) }
            self.session.commitConfiguration()
            self.videoInput = nil
            self.audioInput = nil
        }
        rotationObservation = nil
        coordinator = nil
    }

    func startRecording(audio: Bool, done: @escaping (Bool) -> Void) {
        queue.async {
            guard self.session.isRunning, !self.movie.isRecording else { done(false); return }
            if audio { self.addAudio() }
            let stamp = Int(Date().timeIntervalSince1970)
            let url = FileManager.default.temporaryDirectory.appendingPathComponent("mjh-set-\(stamp).mov")
            try? FileManager.default.removeItem(at: url)
            self.lastFinished = nil
            DispatchQueue.main.sync { self.applyRotation() }
            self.movie.startRecording(to: url, recordingDelegate: self)
            done(true)
        }
    }

    func stopRecording(done: @escaping (URL?) -> Void) {
        queue.async {
            if self.movie.isRecording {
                self.stopDone = done
                self.movie.stopRecording()
            } else {
                let u = self.lastFinished
                self.lastFinished = nil
                done(u)
            }
        }
    }

    func fileOutput(_ output: AVCaptureFileOutput, didFinishRecordingTo outputFileURL: URL, from connections: [AVCaptureConnection], error: Error?) {
        let finished = (error == nil) || ((error as NSError?)?.userInfo[AVErrorRecordingSuccessfullyFinishedKey] as? Bool == true)
        queue.async {
            self.removeAudio()
            let u: URL? = finished ? outputFileURL : nil
            if let d = self.stopDone { self.stopDone = nil; d(u) } else { self.lastFinished = u }
        }
    }

    /// The microphone into the recording, in a mixing .playAndRecord (the speech recogniser's own,
    /// when it is listening; then nothing changes).
    private func addAudio() {
        guard audioInput == nil, AVCaptureDevice.authorizationStatus(for: .audio) == .authorized,
              let mic = AVCaptureDevice.default(for: .audio), let input = try? AVCaptureDeviceInput(device: mic) else { return }
        let a = AVAudioSession.sharedInstance()
        if a.category != .playAndRecord {
            try? a.setCategory(.playAndRecord, mode: .default, options: [.mixWithOthers, .defaultToSpeaker, .allowBluetoothA2DP])
            try? a.setActive(true)
            tookAudioSession = true
        }
        session.beginConfiguration()
        if session.canAddInput(input) { session.addInput(input); audioInput = input }
        session.commitConfiguration()
    }

    private func removeAudio() {
        if let a = audioInput {
            session.beginConfiguration()
            session.removeInput(a)
            session.commitConfiguration()
            audioInput = nil
        }
        if tookAudioSession {
            tookAudioSession = false
            DispatchQueue.main.async { if !SpeechInputPlugin.holdsAudio { RestAlertPlugin.mixWithMusic() } }
        }
    }

    // The picture upright the way the phone stands (iOS 17+: by gravity, RotationCoordinator;
    // before: by the app's interface orientation). The TV's own turn is the view's, on top.
    private func followRotation(of device: AVCaptureDevice) {
        if #available(iOS 17.0, *) {
            let c = AVCaptureDevice.RotationCoordinator(device: device, previewLayer: nil)
            coordinator = c
            rotationObservation = c.observe(\.videoRotationAngleForHorizonLevelPreview, options: [.initial, .new]) { [weak self] _, _ in
                DispatchQueue.main.async { self?.applyRotation() }
            }
        } else {
            applyRotation()
        }
    }

    weak var previewLayer: AVCaptureVideoPreviewLayer?

    /// Main thread.
    func applyRotation() {
        let connections = [previewLayer?.connection, movie.connection(with: .video)].compactMap { $0 }
        if #available(iOS 17.0, *), let c = coordinator as? AVCaptureDevice.RotationCoordinator {
            for (i, conn) in connections.enumerated() {
                let angle = i == 0 && previewLayer != nil ? c.videoRotationAngleForHorizonLevelPreview : c.videoRotationAngleForHorizonLevelCapture
                if conn.isVideoRotationAngleSupported(angle) { conn.videoRotationAngle = angle }
            }
            return
        }
        let o = UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }
            .first(where: { $0.session.role == .windowApplication })?.interfaceOrientation ?? .portrait
        let vo: AVCaptureVideoOrientation = o == .landscapeLeft ? .landscapeLeft : o == .landscapeRight ? .landscapeRight : o == .portraitUpsideDown ? .portraitUpsideDown : .portrait
        for conn in connections where conn.isVideoOrientationSupported { conn.videoOrientation = vo }
    }
}

// MARK: - The view on the TV

/**
 * Full screen, readable across a room: the camera, and beside it (landscape) or under it (a portrait
 * canvas) the count, big, tinted by the phase, the line ("Reps 7/10"), the weight and mode, the
 * time in the set and the heart rate. "Vertical TV" turns the whole canvas a quarter turn and lays
 * it out for a portrait screen, so a TV hung on its side shows it upright and filled.
 */
final class TrainerTVView: UIView {
    private let canvas = UIView()
    private let videoBox = UIView()
    private var preview: AVCaptureVideoPreviewLayer?
    private let placeholder = UIImageView()
    private let placeholderLabel = UILabel()
    private let panel = UIView()
    private let phaseBar = UIView()
    private let whoLabel = UILabel()
    private let bigLabel = UILabel()
    private let ofLabel = UILabel()
    private let lineLabel = UILabel()
    private let metaLabel = UILabel()
    private let timeLabel = UILabel()
    private let heartLabel = UILabel()
    /// Group circuit, between turns: who is where, one person a line (the page's `where`).
    private let whereLabel = UILabel()
    /// The shared circuit clock of a together session (lib/together-clock.ts tvClock): "0:42 · Station 2 ·
    /// Bench · next: Station 3 · Row". The TV counts to `endsAt` (or up from `upFrom`) by itself.
    private let circuitLabel = UILabel()
    private var clockEnds: Double = 0
    private var clockUp: Double = 0
    private var clockBig = ""
    private var clockWords = ""
    /// The cable bars (left cable, right cable) on the canvas's edges, during a set.
    private let cableA = TrainerTVCableBar()
    private let cableB = TrainerTVCableBar()
    /// A together session (lib/together.ts tvTogether, docs/dev/partner-session.md): the tiles beside
    /// the main area (the coach always, the people at home; the lifter's own tile when someone at
    /// home lifts), and the leaderboard in the main area between sets. Absent: as before.
    private let strip = UIView()
    private var tiles: [TrainerTVTile] = []
    private let board = TrainerTVBoard()
    private var togetherView = ""
    private var rotation = "off"
    private var cameraWanted = false
    private var setStart: Double = 0
    private var clock: Timer?
    /// The Up next card between sets (MJH Training, owner 2026-12-18; lib/up-next.ts, the page's
    /// `upNext`): the exercise big, who and which side, the setup, the plan, the mode in a line and
    /// the cues, the rest counting down in `big` / `line`. The app's own still in the video's place
    /// when the page names one (its 180 px file in the app bundle); the moving demo stays on the phone.
    private var upOn = false
    private let upName = UILabel()
    private let upSetup = UILabel()
    private let upPlan = UILabel()
    private let upExplain = UILabel()
    /// The format and what it means ("Two exercises back to back, then rest."), for any exercise.
    private let upFormat = UILabel()
    private let upCues = UILabel()
    private let upImage = UIImageView()
    private var upImagePath = ""
    /// The join card while setting up (owner 2026-12-18: a QR "when setting up", never between sets):
    /// the page's `joinQr` { title, code, link, names }; null once training starts.
    private let joinCard = TrainerTVJoinCard()
    var cameraRunning = false { didSet { updatePlaceholder() } }

    override init(frame: CGRect) {
        super.init(frame: frame)
        backgroundColor = .black
        addSubview(canvas)
        canvas.backgroundColor = .black
        videoBox.backgroundColor = UIColor(white: 0.08, alpha: 1)
        videoBox.clipsToBounds = true
        canvas.addSubview(videoBox)
        placeholder.image = UIImage(systemName: "figure.strengthtraining.functional")
        placeholder.tintColor = UIColor(white: 0.3, alpha: 1)
        placeholder.contentMode = .scaleAspectFit
        videoBox.addSubview(placeholder)
        placeholderLabel.textColor = UIColor(white: 0.55, alpha: 1)
        placeholderLabel.textAlignment = .center
        placeholderLabel.adjustsFontSizeToFitWidth = true
        placeholderLabel.minimumScaleFactor = 0.4
        videoBox.addSubview(placeholderLabel)
        canvas.addSubview(panel)
        panel.addSubview(phaseBar)
        for l in [circuitLabel, whoLabel, upName, upSetup, bigLabel, ofLabel, lineLabel, metaLabel, timeLabel, heartLabel, upPlan, upFormat, upExplain, upCues, whereLabel] {
            l.textColor = .white
            l.textAlignment = .center
            l.adjustsFontSizeToFitWidth = true
            l.minimumScaleFactor = 0.3
            l.numberOfLines = 1
            panel.addSubview(l)
        }
        for bar in [cableA, cableB] { bar.isHidden = true; canvas.addSubview(bar) }
        whereLabel.numberOfLines = 0
        whereLabel.adjustsFontSizeToFitWidth = false
        whereLabel.textColor = UIColor(white: 0.9, alpha: 1)
        for l in [upExplain, upFormat, upCues] {
            l.numberOfLines = 0
            l.adjustsFontSizeToFitWidth = false
            l.lineBreakMode = .byWordWrapping
        }
        upCues.textAlignment = .left
        upSetup.textColor = UIColor(white: 0.92, alpha: 1)
        upPlan.textColor = UIColor(white: 0.8, alpha: 1)
        upExplain.textColor = UIColor(white: 0.75, alpha: 1)
        upFormat.textColor = UIColor(white: 0.65, alpha: 1)
        upImage.contentMode = .scaleAspectFit
        upImage.backgroundColor = .white
        upImage.layer.cornerRadius = 18
        upImage.clipsToBounds = true
        upImage.isHidden = true
        canvas.addSubview(upImage)
        canvas.addSubview(strip)
        canvas.addSubview(board)
        joinCard.isHidden = true
        canvas.addSubview(joinCard)
        strip.isHidden = true
        board.isHidden = true
        ofLabel.textColor = UIColor(white: 0.75, alpha: 1)
        circuitLabel.textColor = UIColor(red: 1, green: 0.62, blue: 0.04, alpha: 1)
        metaLabel.textColor = UIColor(white: 0.85, alpha: 1)
        clock = Timer.scheduledTimer(withTimeInterval: 1, repeats: true) { [weak self] _ in self?.tick() }
    }

    required init?(coder: NSCoder) { fatalError("not from a storyboard") }

    deinit { clock?.invalidate() }

    func attach(session: AVCaptureSession?) {
        preview?.removeFromSuperlayer()
        preview = nil
        guard let session = session else { return }
        let l = AVCaptureVideoPreviewLayer(session: session)
        l.videoGravity = .resizeAspect
        videoBox.layer.insertSublayer(l, at: 0)
        preview = l
        TrainerTV.shared.camera.previewLayer = l
        TrainerTV.shared.camera.applyRotation()
        setNeedsLayout()
    }

    func apply(_ s: [String: Any]) {
        let str = { (k: String) in s[k] as? String ?? "" }
        rotation = ["left", "right"].contains(str("rotation")) ? str("rotation") : "off"
        cameraWanted = (s["camera"] as? Bool) == true
        setStart = (s["setStart"] as? NSNumber)?.doubleValue ?? 0
        let color = TrainerTVView.color(str("color")) ?? .white
        whoLabel.text = str("who")
        bigLabel.text = str("big")
        bigLabel.textColor = color
        ofLabel.text = str("of")
        // A coaching cue ("Up!", "Too deep"; lib/vitruvian/coach-cues.ts) takes the count line's place
        // for the second it is flashed, in green; then the line comes back.
        let cue = str("cue")
        lineLabel.text = cue.isEmpty ? str("line") : cue
        lineLabel.textColor = cue.isEmpty ? .white : UIColor(red: 0.19, green: 0.82, blue: 0.35, alpha: 1)
        whereLabel.text = str("where")
        metaLabel.text = [str("kg"), str("mode")].filter { !$0.isEmpty }.joined(separator: "  ·  ")
        phaseBar.backgroundColor = color
        if let h = s["heart"] as? [String: Any], let text = h["text"] as? String, !text.isEmpty {
            heartLabel.isHidden = false
            heartLabel.text = text
            let live = (h["live"] as? Bool) == true
            heartLabel.textColor = live ? (TrainerTVView.color(h["color"] as? String ?? "") ?? .white) : UIColor(white: 0.7, alpha: 1)
            heartLabel.tag = live ? 1 : 0
        } else {
            heartLabel.isHidden = true
            heartLabel.text = nil
        }
        if let c = s["cables"] as? [String: Any] {
            let calibrated = (c["calibrated"] as? Bool) == true
            cableA.apply(c["a"] as? [String: Any], calibrated: calibrated)
            cableB.apply(c["b"] as? [String: Any], calibrated: calibrated)
            cableA.isHidden = false
            cableB.isHidden = false
        } else {
            cableA.isHidden = true
            cableB.isHidden = true
        }
        applyTogether(s["together"] as? [String: Any])
        applyUpNext(s["upNext"] as? [String: Any])
        joinCard.apply(s["joinQr"] as? [String: Any])
        tick()
        updatePlaceholder()
        setNeedsLayout()
    }

    /// Up next: the words, and the still when the page names one of the app's own files.
    private func applyUpNext(_ u: [String: Any]?) {
        let str = { (k: String) in u?[k] as? String ?? "" }
        upOn = u != nil && !str("name").isEmpty
        guard upOn else {
            for l in [upName, upSetup, upPlan, upFormat, upExplain, upCues] { l.text = nil }
            upImage.isHidden = true
            return
        }
        upName.text = str("name")
        upSetup.text = str("setup")
        upPlan.text = str("plan")
        upExplain.text = str("explain")
        upFormat.text = str("format")
        let cues = (u?["cues"] as? [String] ?? []).filter { !$0.isEmpty }.prefix(4)
        upCues.text = cues.isEmpty ? nil : cues.enumerated().map { "\($0.offset + 1)   \($0.element)" }.joined(separator: "\n")
        // The set's own lines are not shown between sets: the rest is in big / line.
        metaLabel.text = nil
        timeLabel.text = nil
        setStart = 0
        cableA.isHidden = true
        cableB.isHidden = true
        let path = str("image")
        if path != upImagePath {
            upImagePath = path
            upImage.image = TrainerTVView.bundledStill(path)
        }
        upImage.isHidden = upImage.image == nil
    }

    /// Only the app's own stills (exercise-media/still/<id>.webp in the web bundle), nothing else.
    static func bundledStill(_ path: String) -> UIImage? {
        guard path.range(of: "^exercise-media/still/[A-Za-z0-9_-]+\\.webp$", options: .regularExpression) != nil,
              let base = Bundle.main.resourceURL?.appendingPathComponent("public") else { return nil }
        return UIImage(contentsOfFile: base.appendingPathComponent(path).path)
    }

    /// The together part: whose turn (someone at home lifting: their count in the panel, their tile's
    /// placeholder where the video goes), the leaderboard between sets, and the tiles.
    private func applyTogether(_ t: [String: Any]?) {
        let view = t?["view"] as? String ?? ""
        togetherView = ["lift", "turn", "board"].contains(view) ? view : ""
        let str = { (d: [String: Any]?, k: String) in d?[k] as? String ?? "" }
        if togetherView == "turn", let turn = t?["turn"] as? [String: Any] {
            whoLabel.text = str(t, "title")
            bigLabel.text = str(turn, "big")
            bigLabel.textColor = TrainerTVView.color("#30d158")
            phaseBar.backgroundColor = TrainerTVView.color("#30d158")
            ofLabel.text = str(turn, "of")
            lineLabel.text = str(turn, "line")
            metaLabel.text = str(turn, "kg")
            timeLabel.text = nil
            setStart = 0
            if let h = turn["heart"] as? [String: Any], let text = h["text"] as? String, !text.isEmpty {
                heartLabel.isHidden = false
                heartLabel.text = text
                heartLabel.textColor = TrainerTVView.color(h["color"] as? String ?? "") ?? .white
                heartLabel.tag = 1
            } else {
                heartLabel.isHidden = true
                heartLabel.text = nil
            }
            cableA.isHidden = true
            cableB.isHidden = true
        }
        // The shared clock: words now, the time each second in tick().
        if let c = t?["clock"] as? [String: Any] {
            clockEnds = (c["endsAt"] as? NSNumber)?.doubleValue ?? 0
            clockUp = (c["upFrom"] as? NSNumber)?.doubleValue ?? 0
            clockBig = str(c, "big")
            clockWords = [str(c, "line"), str(c, "next")].filter { !$0.isEmpty }.joined(separator: "  ·  ")
        } else {
            clockEnds = 0; clockUp = 0; clockBig = ""; clockWords = ""
        }
        // Who's where from the session (people at home have no rotation of their own); the
        // trainer's own rotation lines win when it sent some.
        if (whereLabel.text ?? "").isEmpty, let rows = t?["where"] as? [[String: Any]], !rows.isEmpty {
            whereLabel.text = rows.map { "\(str($0, "name")): \(str($0, "at"))" }.joined(separator: "\n")
        }
        tick()
        let list = (t?["tiles"] as? [[String: Any]]) ?? []
        while tiles.count < list.count { let v = TrainerTVTile(); tiles.append(v); strip.addSubview(v) }
        while tiles.count > list.count { tiles.removeLast().removeFromSuperview() }
        for (i, d) in list.enumerated() { tiles[i].apply(role: str(d, "role"), name: str(d, "name"), note: str(d, "note")) }
        // The lifter's own tile is the main area itself (the placeholder there), not one in the strip.
        for v in tiles { v.isHidden = v.role == "lifter" }
        strip.isHidden = togetherView.isEmpty || !tiles.contains { !$0.isHidden }
        board.isHidden = togetherView != "board"
        if togetherView == "board" { board.apply(title: str(t, "title"), sub: str(t, "sub"), heads: t?["heads"] as? [String: Any] ?? [:], rows: t?["board"] as? [[String: Any]] ?? [], improved: t?["improved"] as? [[String: Any]] ?? []) }
        if togetherView == "turn" { placeholderNote = list.first { ($0["role"] as? String) == "lifter" }?["note"] as? String ?? "" } else { placeholderNote = "" }
    }

    private var placeholderNote = ""

    private func updatePlaceholder() {
        // Someone at home lifts: the big tile is theirs (no video yet), never this phone's camera.
        let remoteTurn = togetherView == "turn"
        placeholder.isHidden = cameraRunning && !remoteTurn
        preview?.isHidden = remoteTurn
    }

    private func tick() {
        // The shared clock (with a together session only): its own time, never the set's.
        let nowMs = Date().timeIntervalSince1970 * 1000
        var clockTime = clockBig
        if clockEnds > 0 { let s = max(0, Int(ceil((clockEnds - nowMs) / 1000))); clockTime = String(format: "%d:%02d", s / 60, s % 60) }
        else if clockUp > 0 { let s = max(0, Int((nowMs - clockUp) / 1000)); clockTime = String(format: "%d:%02d", s / 60, s % 60) }
        let had = !(circuitLabel.text ?? "").isEmpty
        circuitLabel.text = clockWords.isEmpty && clockTime.isEmpty ? nil : [clockTime, clockWords].filter { !$0.isEmpty }.joined(separator: "  ·  ")
        board.setClock(time: clockWords.isEmpty && clockTime.isEmpty ? "" : clockTime, line: clockWords)
        if had != !(circuitLabel.text ?? "").isEmpty { setNeedsLayout() }
        guard setStart > 0 else { timeLabel.text = nil; return }
        let s = max(0, Int((Date().timeIntervalSince1970 * 1000 - setStart) / 1000))
        timeLabel.text = String(format: "%d:%02d", s / 60, s % 60)
    }

    override func layoutSubviews() {
        super.layoutSubviews()
        let b = bounds
        let turned = rotation != "off"
        canvas.transform = .identity
        canvas.bounds = CGRect(x: 0, y: 0, width: turned ? b.height : b.width, height: turned ? b.width : b.height)
        canvas.center = CGPoint(x: b.midX, y: b.midY)
        if turned { canvas.transform = CGAffineTransform(rotationAngle: rotation == "left" ? -.pi / 2 : .pi / 2) }
        layoutCanvas()
    }

    private func layoutCanvas() {
        let full = canvas.bounds
        let portrait = full.height > full.width
        // Multi-view (a together session): the tiles in a strip beside the main area, on the right of
        // a landscape TV, along the bottom of a portrait one (stacked); the main area is the rest.
        var c = full
        if !strip.isHidden {
            if portrait {
                let sh = full.height * 0.17
                strip.frame = CGRect(x: 0, y: full.height - sh, width: full.width, height: sh)
                c = CGRect(x: 0, y: 0, width: full.width, height: full.height - sh)
            } else {
                let sw = full.width * 0.2
                strip.frame = CGRect(x: full.width - sw, y: 0, width: sw, height: full.height)
                c = CGRect(x: 0, y: 0, width: full.width - sw, height: full.height)
            }
            layoutTiles(portrait: portrait)
        }
        let w = c.width, h = c.height
        board.frame = c
        let showBoard = togetherView == "board"
        panel.isHidden = showBoard
        upImage.isHidden = showBoard || !upOn || upImage.image == nil
        if showBoard {
            videoBox.isHidden = true
        } else if upOn {
            // Up next: the card is the screen; the camera comes back when the set starts.
            videoBox.isHidden = true
            if !upImage.isHidden {
                let m = min(w, h) * 0.04
                if portrait {
                    let ih = h * 0.3
                    upImage.frame = CGRect(x: c.minX + (w - ih) / 2, y: c.minY + m, width: ih, height: ih - m)
                    panel.frame = CGRect(x: c.minX, y: c.minY + ih, width: w, height: h - ih)
                } else {
                    let iw = w * 0.36
                    upImage.frame = CGRect(x: c.minX + m, y: c.minY + (h - (iw - 2 * m)) / 2, width: iw - 2 * m, height: iw - 2 * m)
                    panel.frame = CGRect(x: c.minX + iw, y: c.minY, width: w - iw, height: h)
                }
            } else {
                panel.frame = c
            }
        } else if cameraWanted || togetherView == "turn" {
            videoBox.isHidden = false
            if portrait {
                videoBox.frame = CGRect(x: c.minX, y: c.minY, width: w, height: h * 0.62)
                panel.frame = CGRect(x: c.minX, y: c.minY + h * 0.62, width: w, height: h * 0.38)
            } else {
                videoBox.frame = CGRect(x: c.minX, y: c.minY, width: w * 0.58, height: h)
                panel.frame = CGRect(x: c.minX + w * 0.58, y: c.minY, width: w * 0.42, height: h)
            }
        } else {
            videoBox.isHidden = true
            panel.frame = c
        }
        updatePlaceholder()
        CATransaction.begin()
        CATransaction.setDisableActions(true)
        preview?.frame = videoBox.bounds
        CATransaction.commit()
        // The cable bars: thin, on the canvas's left and right edges (they turn with it on a Vertical TV).
        let bw = max(10, min(w, h) * 0.022)
        let m = bw * 0.7
        cableA.frame = CGRect(x: m, y: h * 0.06, width: bw, height: h * 0.88)
        cableB.frame = CGRect(x: w - m - bw, y: h * 0.06, width: bw, height: h * 0.88)
        canvas.bringSubviewToFront(cableA)
        canvas.bringSubviewToFront(cableB)
        joinCard.frame = canvas.bounds
        canvas.bringSubviewToFront(joinCard)
        let vb = videoBox.bounds
        let ps = min(vb.width, vb.height) * 0.45
        placeholder.frame = CGRect(x: vb.midX - ps / 2, y: vb.midY - ps / 2, width: ps, height: ps)
        placeholderLabel.text = placeholderNote
        placeholderLabel.isHidden = placeholderNote.isEmpty || placeholder.isHidden
        placeholderLabel.font = UIFont.systemFont(ofSize: max(14, min(vb.width, vb.height) * 0.05), weight: .semibold)
        placeholderLabel.frame = CGRect(x: vb.minX + 12, y: placeholder.frame.maxY + 8, width: vb.width - 24, height: max(20, min(vb.width, vb.height) * 0.08))

        // The panel: a phase stripe, then the lines from the top, each sized to the panel.
        let p = panel.bounds
        let unit = min(p.width * (portrait ? 0.62 : 1), p.height) // the short side, for the type
        phaseBar.frame = portrait || !cameraWanted ? CGRect(x: 0, y: 0, width: p.width, height: max(8, unit * 0.025))
            : CGRect(x: 0, y: 0, width: max(8, unit * 0.025), height: p.height)
        let pad = unit * 0.06
        let inner = p.insetBy(dx: pad, dy: pad)
        let rows: [(UILabel, CGFloat, UIFont.Weight)] = [
            (circuitLabel, 0.075, .heavy), (whoLabel, 0.08, .heavy), (upName, 0.11, .heavy), (upSetup, 0.055, .bold), (upExplain, 0.045, .regular),
            (bigLabel, upOn ? 0.24 : 0.42, .black), (ofLabel, 0.09, .bold), (lineLabel, upOn ? 0.07 : 0.1, .bold),
            (metaLabel, 0.075, .semibold), (timeLabel, 0.1, .bold), (heartLabel, heartLabel.tag == 1 ? 0.13 : 0.07, .heavy),
            (upPlan, 0.05, .semibold), (upFormat, 0.04, .regular), (upCues, 0.065, .semibold),
            (whereLabel, 0.06, .semibold),
        ]
        let shown = rows.filter { !($0.0.text ?? "").isEmpty && !$0.0.isHidden }
        /// Who's where has one line a person; the cues and the mode's line wrap (measured at the
        /// size they would have); every other label is one line.
        let lines = { (l: UILabel) -> CGFloat in
            if l === self.whereLabel { return CGFloat(max(1, (l.text ?? "").components(separatedBy: "\n").count)) }
            guard l === self.upCues || l === self.upExplain || l === self.upFormat, let size = rows.first(where: { $0.0 === l })?.1, inner.width > 0 else { return 1 }
            let font = UIFont.systemFont(ofSize: unit * size, weight: .semibold)
            return (l.text ?? "").components(separatedBy: "\n").reduce(CGFloat(0)) { n, line in
                n + max(1, ceil((line as NSString).size(withAttributes: [.font: font]).width / inner.width))
            }
        }
        let wanted = shown.reduce(CGFloat(0)) { $0 + unit * $1.1 * 1.15 * lines($1.0) }
        let k = wanted > inner.height ? inner.height / wanted : 1
        var y = inner.minY + max(0, (inner.height - wanted * k) / 2)
        for (l, size, weight) in rows {
            guard shown.contains(where: { $0.0 === l }) else { l.frame = .zero; continue }
            let fs = unit * size * k
            l.font = l === bigLabel || l === timeLabel || l === circuitLabel
                ? UIFont.monospacedDigitSystemFont(ofSize: fs, weight: weight)
                : UIFont.systemFont(ofSize: fs, weight: weight)
            l.frame = CGRect(x: inner.minX, y: y, width: inner.width, height: fs * 1.15 * lines(l))
            y += fs * 1.15 * lines(l)
        }
    }

    /// The tiles in the strip, the coach first: a column on a landscape TV, a row on a portrait one.
    private func layoutTiles(portrait: Bool) {
        let shown = tiles.filter { !$0.isHidden }
        guard !shown.isEmpty else { return }
        let b = strip.bounds
        let gap = max(6, min(b.width, b.height) * 0.04)
        let n = CGFloat(shown.count)
        for (i, v) in shown.enumerated() {
            let k = CGFloat(i)
            if portrait {
                let tw = min((b.width - gap * (n + 1)) / n, b.height * 1.6)
                v.frame = CGRect(x: gap + k * (tw + gap), y: gap, width: tw, height: b.height - 2 * gap)
            } else {
                let th = min((b.height - gap * (n + 1)) / n, b.width * 0.8)
                v.frame = CGRect(x: gap, y: gap + k * (th + gap), width: b.width - 2 * gap, height: th)
            }
        }
    }

    static func color(_ hex: String) -> UIColor? {
        var s = hex.trimmingCharacters(in: .whitespaces)
        if s.hasPrefix("#") { s.removeFirst() }
        guard s.count == 6, let v = UInt32(s, radix: 16) else { return nil }
        return UIColor(red: CGFloat((v >> 16) & 0xff) / 255, green: CGFloat((v >> 8) & 0xff) / 255, blue: CGFloat(v & 0xff) / 255, alpha: 1)
    }
}

/**
 * One cable bar on the TV (frontend/src/lib/vitruvian/cable-bars.ts, cablesForTv): filled from the
 * bottom with how far the cable is out, the form check's range as a band, ticks at its ends once it
 * is learned, the fill in the colour the page chose (neutral, green at the top, amber outside).
 * Fractions of the bar; -1 for a band not known yet.
 */
final class TrainerTVCableBar: UIView {
    private let band = UIView()
    private let fill = UIView()
    private let tickTop = UIView()
    private let tickBottom = UIView()
    private var f: CGFloat = 0
    private var lo: CGFloat = -1
    private var hi: CGFloat = -1
    private var ticks = false

    override init(frame: CGRect) {
        super.init(frame: frame)
        isUserInteractionEnabled = false
        backgroundColor = UIColor(white: 0.5, alpha: 0.25)
        layer.cornerRadius = 4
        band.backgroundColor = UIColor(red: 48 / 255, green: 209 / 255, blue: 88 / 255, alpha: 0.22)
        fill.layer.cornerRadius = 4
        tickTop.backgroundColor = .white
        tickBottom.backgroundColor = .white
        for v in [band, fill, tickTop, tickBottom] { addSubview(v) }
    }

    required init?(coder: NSCoder) { fatalError("not from a storyboard") }

    func apply(_ c: [String: Any]?, calibrated: Bool) {
        let num = { (k: String) -> CGFloat in CGFloat((c?[k] as? NSNumber)?.doubleValue ?? -1) }
        f = max(0, min(1, num("f")))
        lo = num("lo")
        hi = num("hi")
        ticks = calibrated
        fill.backgroundColor = TrainerTVView.color(c?["color"] as? String ?? "") ?? UIColor(white: 0.56, alpha: 1)
        setNeedsLayout()
    }

    override func layoutSubviews() {
        super.layoutSubviews()
        let b = bounds
        let y = { (x: CGFloat) -> CGFloat in b.height * (1 - max(0, min(1, x))) }
        fill.frame = CGRect(x: 0, y: y(f), width: b.width, height: b.height - y(f))
        let known = lo >= 0 && hi >= 0
        band.isHidden = !known
        tickTop.isHidden = !(known && ticks)
        tickBottom.isHidden = tickTop.isHidden
        guard known else { return }
        let o = b.width * 0.35
        band.frame = CGRect(x: -o, y: y(hi), width: b.width + 2 * o, height: max(0, y(lo) - y(hi)))
        let th = max(2, b.width * 0.3)
        tickTop.frame = CGRect(x: -o, y: y(hi) - th / 2, width: b.width + 2 * o, height: th)
        tickBottom.frame = CGRect(x: -o, y: y(lo) - th / 2, width: b.width + 2 * o, height: th)
    }
}

/**
 * One tile in a together session's strip (the coach, someone at home): a dark box where the video
 * goes in phase 2, a placeholder figure until then, the name and a short note. Words from the page.
 */
final class TrainerTVTile: UIView {
    private let icon = UIImageView()
    private let name = UILabel()
    private let note = UILabel()
    private(set) var role = ""

    override init(frame: CGRect) {
        super.init(frame: frame)
        isUserInteractionEnabled = false
        backgroundColor = UIColor(white: 0.1, alpha: 1)
        layer.cornerRadius = 12
        clipsToBounds = true
        icon.tintColor = UIColor(white: 0.3, alpha: 1)
        icon.contentMode = .scaleAspectFit
        for l in [name, note] {
            l.textColor = .white
            l.textAlignment = .center
            l.adjustsFontSizeToFitWidth = true
            l.minimumScaleFactor = 0.4
        }
        note.textColor = UIColor(white: 0.7, alpha: 1)
        for v in [icon, name, note] { addSubview(v) }
    }

    required init?(coder: NSCoder) { fatalError("not from a storyboard") }

    func apply(role: String, name n: String, note t: String) {
        self.role = role
        icon.image = UIImage(systemName: role == "coach" ? "person.wave.2" : "figure.strengthtraining.functional")
        layer.borderWidth = role == "coach" ? 2 : 0
        layer.borderColor = UIColor(white: 0.35, alpha: 1).cgColor
        name.text = n
        note.text = t
        setNeedsLayout()
    }

    override func layoutSubviews() {
        super.layoutSubviews()
        let b = bounds
        let s = min(b.width, b.height)
        icon.frame = CGRect(x: b.midX - s * 0.2, y: b.height * 0.1, width: s * 0.4, height: s * 0.4)
        name.font = UIFont.systemFont(ofSize: max(12, s * 0.16), weight: .heavy)
        note.font = UIFont.systemFont(ofSize: max(10, s * 0.11), weight: .semibold)
        name.frame = CGRect(x: 6, y: b.height * 0.56, width: b.width - 12, height: s * 0.2)
        note.frame = CGRect(x: 6, y: name.frame.maxY, width: b.width - 12, height: s * 0.15)
    }
}

/**
 * The leaderboards between sets (owner, 2026-12-11: both): "Most work" (rank, name, points, reps,
 * moved, Echo peak, heart points) and "Most improved" (rank, name, % against their own best, sets).
 * Side by side on a landscape TV, stacked on a vertical one. Until someone has a "Most improved"
 * number (no set yet), "Most work" alone takes the area with every column. Every word and number comes from the page
 * (lib/together.ts tvTogether); this only lays out.
 */
final class TrainerTVBoard: UIView {
    private let title = UILabel()
    private let sub = UILabel()
    /// The shared circuit clock, big at the top right, and its station line under the title.
    private let clockTime = UILabel()
    private let clockLine = UILabel()
    /// One table: its heading, then a header line and one line a person.
    private final class Table {
        let heading = UILabel()
        var rows: [[UILabel]] = []
        var keys: [String] = []
        var widths: [CGFloat] = []
        var accent = 2
    }
    private let work = Table()
    private let improved = Table()
    private var both = false
    private static let workKeys = ["rank", "name", "points", "reps", "moved", "echo", "heart"]
    private static let workWidths: [CGFloat] = [0.07, 0.3, 0.13, 0.1, 0.16, 0.14, 0.1]
    /// Half the width beside "Most improved": the Echo peak and heart columns give way.
    private static let workKeysHalf = ["rank", "name", "points", "reps", "moved"]
    private static let workWidthsHalf: [CGFloat] = [0.1, 0.4, 0.18, 0.14, 0.18]
    private static let improvedKeys = ["rank", "name", "pct", "sets"]
    private static let improvedWidths: [CGFloat] = [0.1, 0.46, 0.26, 0.18]

    override init(frame: CGRect) {
        super.init(frame: frame)
        isUserInteractionEnabled = false
        backgroundColor = .black
        for l in [title, sub, work.heading, improved.heading, clockTime, clockLine] {
            l.textColor = .white
            l.adjustsFontSizeToFitWidth = true
            l.minimumScaleFactor = 0.4
            addSubview(l)
        }
        sub.textColor = UIColor(white: 0.75, alpha: 1)
        clockTime.textAlignment = .right
        clockTime.textColor = UIColor(red: 1, green: 0.62, blue: 0.04, alpha: 1)
        clockLine.textColor = UIColor(red: 1, green: 0.62, blue: 0.04, alpha: 1)
        work.heading.textColor = UIColor(white: 0.85, alpha: 1)
        improved.heading.textColor = UIColor(white: 0.85, alpha: 1)
    }

    required init?(coder: NSCoder) { fatalError("not from a storyboard") }

    func apply(title t: String, sub s: String, heads: [String: Any], rows list: [[String: Any]], improved imp: [[String: Any]] = []) {
        title.text = t
        sub.text = s
        // Both boards once someone has a "Most improved" number; until then "Most work" alone, every column.
        both = imp.contains { !((($0["pct"] as? String) ?? "").isEmpty) }
        work.keys = both ? TrainerTVBoard.workKeysHalf : TrainerTVBoard.workKeys
        work.widths = both ? TrainerTVBoard.workWidthsHalf : TrainerTVBoard.workWidths
        improved.keys = TrainerTVBoard.improvedKeys
        improved.widths = TrainerTVBoard.improvedWidths
        work.heading.text = both ? heads["work"] as? String ?? "" : ""
        improved.heading.text = both ? heads["improved"] as? String ?? "" : ""
        var h = heads
        h["rank"] = "#"
        fill(work, head: h, list: list)
        fill(improved, head: h, list: both ? imp : [])
        improved.heading.isHidden = !both
        work.heading.isHidden = !both
        setNeedsLayout()
    }

    /// Each second from the TV's tick: the clock's time and words ("" for none).
    func setClock(time: String, line: String) {
        let had = !(clockTime.text ?? "").isEmpty || !(clockLine.text ?? "").isEmpty
        clockTime.text = time.isEmpty ? nil : time
        clockLine.text = line.isEmpty ? nil : line
        if had != (!time.isEmpty || !line.isEmpty) { setNeedsLayout() }
    }

    private func fill(_ tb: Table, head: [String: Any], list: [[String: Any]]) {
        for r in tb.rows { for l in r { l.removeFromSuperview() } }
        tb.rows = []
        guard !list.isEmpty else { return }
        let line = { (d: [String: Any], isHead: Bool) -> [UILabel] in
            tb.keys.enumerated().map { i, k in
                let l = UILabel()
                l.text = d[k] as? String ?? ""
                l.textColor = isHead ? UIColor(white: 0.6, alpha: 1) : (i == tb.accent ? UIColor(red: 48 / 255, green: 209 / 255, blue: 88 / 255, alpha: 1) : .white)
                l.textAlignment = i == 1 ? .left : .right
                l.adjustsFontSizeToFitWidth = true
                l.minimumScaleFactor = 0.4
                l.tag = isHead ? 1 : 0
                self.addSubview(l)
                return l
            }
        }
        tb.rows.append(line(head, true))
        for d in list.prefix(12) {
            var r = d
            if (d["home"] as? Bool) == true, let n = d["name"] as? String { r["name"] = n + "  ⌂" }
            tb.rows.append(line(r, false))
        }
    }

    override func layoutSubviews() {
        super.layoutSubviews()
        let b = bounds.insetBy(dx: bounds.width * 0.04, dy: bounds.height * 0.05)
        let portrait = bounds.height > bounds.width
        let unit = min(b.width * (portrait ? 1 : 0.6), b.height * (portrait ? 0.6 : 1))
        let hasClock = !(clockTime.text ?? "").isEmpty
        let tw = hasClock ? b.width * 0.3 : 0
        title.font = UIFont.systemFont(ofSize: unit * 0.1, weight: .black)
        title.frame = CGRect(x: b.minX, y: b.minY, width: b.width - tw, height: unit * 0.12)
        clockTime.font = UIFont.monospacedDigitSystemFont(ofSize: unit * 0.16, weight: .black)
        clockTime.frame = hasClock ? CGRect(x: b.maxX - tw, y: b.minY - unit * 0.02, width: tw, height: unit * 0.18) : .zero
        sub.font = UIFont.systemFont(ofSize: unit * 0.05, weight: .semibold)
        sub.frame = CGRect(x: b.minX, y: title.frame.maxY, width: b.width - tw, height: (sub.text ?? "").isEmpty ? 0 : unit * 0.07)
        let lineH = (clockLine.text ?? "").isEmpty ? 0 : unit * 0.07
        clockLine.font = UIFont.systemFont(ofSize: unit * 0.055, weight: .heavy)
        clockLine.frame = CGRect(x: b.minX, y: max(sub.frame.maxY, clockTime.frame.maxY), width: b.width, height: lineH)
        let top = clockLine.frame.maxY + unit * 0.03
        let area = CGRect(x: b.minX, y: top, width: b.width, height: max(0, b.maxY - top))
        guard both else { place(work, in: area, unit: unit); return }
        let gap = unit * 0.05
        if portrait {
            let half = (area.height - gap) / 2
            place(work, in: CGRect(x: area.minX, y: area.minY, width: area.width, height: half), unit: unit)
            place(improved, in: CGRect(x: area.minX, y: area.minY + half + gap, width: area.width, height: half), unit: unit)
        } else {
            let half = (area.width - gap) / 2
            place(work, in: CGRect(x: area.minX, y: area.minY, width: half, height: area.height), unit: unit)
            place(improved, in: CGRect(x: area.minX + half + gap, y: area.minY, width: half, height: area.height), unit: unit)
        }
    }

    private func place(_ tb: Table, in a: CGRect, unit: CGFloat) {
        var y = a.minY
        if !tb.heading.isHidden {
            tb.heading.font = UIFont.systemFont(ofSize: unit * 0.06, weight: .heavy)
            tb.heading.frame = CGRect(x: a.minX, y: y, width: a.width, height: unit * 0.08)
            y += unit * 0.09
        }
        let n = CGFloat(max(1, tb.rows.count))
        let rh = min(unit * 0.11, max(0, a.maxY - y) / n)
        for (j, r) in tb.rows.enumerated() {
            var x = a.minX
            for (i, l) in r.enumerated() {
                let w = a.width * tb.widths[i]
                l.font = l.tag == 1 ? UIFont.systemFont(ofSize: rh * 0.42, weight: .semibold)
                    : UIFont.monospacedDigitSystemFont(ofSize: rh * 0.62, weight: i == 1 || i == tb.accent ? .heavy : .bold)
                l.frame = CGRect(x: x, y: y + CGFloat(j) * rh, width: w - 8, height: rh)
                x += w
            }
        }
    }
}

/// The join card on the TV while setting up (MJH Training, owner 2026-12-18): "Scan to log your
/// sets", the live session's join link as a QR (drawn here with CoreImage, never fetched), its
/// 6-character code, and who is in so far. Hidden when the page sends no `joinQr`.
final class TrainerTVJoinCard: UIView {
    private let title = UILabel()
    private let qr = UIImageView()
    private let code = UILabel()
    private let names = UILabel()
    private var link = ""

    override init(frame: CGRect) {
        super.init(frame: frame)
        backgroundColor = .black
        qr.backgroundColor = .white
        qr.contentMode = .scaleAspectFit
        qr.layer.magnificationFilter = .nearest
        qr.layer.cornerRadius = 16
        qr.clipsToBounds = true
        addSubview(qr)
        for l in [title, code, names] {
            l.textColor = .white
            l.textAlignment = .center
            l.adjustsFontSizeToFitWidth = true
            l.minimumScaleFactor = 0.3
            addSubview(l)
        }
        names.numberOfLines = 3
        names.textColor = UIColor(white: 0.8, alpha: 1)
    }

    required init?(coder: NSCoder) { fatalError("not from a storyboard") }

    func apply(_ j: [String: Any]?) {
        let str = { (k: String) in j?[k] as? String ?? "" }
        let l = str("link")
        isHidden = j == nil || l.isEmpty
        guard !isHidden else { link = ""; qr.image = nil; return }
        title.text = str("title")
        code.text = str("code")
        names.text = (j?["names"] as? [String] ?? []).filter { !$0.isEmpty }.joined(separator: ", ")
        if l != link { link = l; qr.image = TrainerTVJoinCard.qrImage(l) }
        setNeedsLayout()
    }

    /// The link as a QR, sharp at any size (scaled up as whole modules).
    static func qrImage(_ text: String) -> UIImage? {
        guard let f = CIFilter(name: "CIQRCodeGenerator") else { return nil }
        f.setValue(Data(text.utf8), forKey: "inputMessage")
        f.setValue("M", forKey: "inputCorrectionLevel")
        guard let out = f.outputImage?.transformed(by: CGAffineTransform(scaleX: 12, y: 12)),
              let cg = CIContext().createCGImage(out, from: out.extent) else { return nil }
        // A white quiet zone round it, so a phone camera finds it on a dark screen.
        let m = CGFloat(cg.width) * 0.08
        let size = CGSize(width: CGFloat(cg.width) + 2 * m, height: CGFloat(cg.height) + 2 * m)
        let r = UIGraphicsImageRenderer(size: size)
        return r.image { ctx in
            UIColor.white.setFill()
            ctx.fill(CGRect(origin: .zero, size: size))
            ctx.cgContext.interpolationQuality = .none
            UIImage(cgImage: cg).draw(in: CGRect(x: m, y: m, width: CGFloat(cg.width), height: CGFloat(cg.height)))
        }
    }

    override func layoutSubviews() {
        super.layoutSubviews()
        let w = bounds.width, h = bounds.height
        let portrait = h > w
        let side = min(w * (portrait ? 0.72 : 0.4), h * (portrait ? 0.45 : 0.62))
        title.font = .systemFont(ofSize: max(20, min(w, h) * 0.07), weight: .heavy)
        code.font = .monospacedDigitSystemFont(ofSize: max(24, min(w, h) * 0.1), weight: .heavy)
        names.font = .systemFont(ofSize: max(16, min(w, h) * 0.045), weight: .semibold)
        if portrait {
            title.frame = CGRect(x: w * 0.06, y: h * 0.08, width: w * 0.88, height: h * 0.08)
            qr.frame = CGRect(x: (w - side) / 2, y: h * 0.19, width: side, height: side)
            code.frame = CGRect(x: w * 0.06, y: qr.frame.maxY + h * 0.03, width: w * 0.88, height: h * 0.1)
            names.frame = CGRect(x: w * 0.06, y: code.frame.maxY + h * 0.02, width: w * 0.88, height: h * 0.14)
        } else {
            qr.frame = CGRect(x: w * 0.08, y: (h - side) / 2, width: side, height: side)
            let x = qr.frame.maxX + w * 0.05, tw = w - x - w * 0.06
            title.frame = CGRect(x: x, y: h * 0.2, width: tw, height: h * 0.14)
            code.frame = CGRect(x: x, y: h * 0.38, width: tw, height: h * 0.18)
            names.frame = CGRect(x: x, y: h * 0.6, width: tw, height: h * 0.2)
        }
    }
}
