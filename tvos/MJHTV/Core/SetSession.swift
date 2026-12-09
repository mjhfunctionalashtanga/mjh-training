// One set from Start to the end, over a VitruvianLink. The writes are workoutmachineappfree's:
//   connect:  init 0A 00 00 00, 50 ms, then the 34-byte preset (app.js:1164, device.js:252-267)
//   start:    the program or Echo frame alone, with response (device.js:282-346)
//   during:   no writes; the sample is polled every 100 ms and the property every 500 ms (device.js:372-432)
//   target:   nothing written; polling stops (app.js:1132-1141, completeWorkout app.js:746-778)
//   STOP:     0A 00 00 00 with response (device.js:270-279)
// What the TV adds in front (docs/dev/mjh-tvos.md, "Safety"): the caps, a cancellable 3-2-1, STOP
// ahead of every queued write, and an automatic STOP on a warning status bit, on 1.5 s without a
// sample while loaded, and when the app leaves the foreground. A disconnect ends the set for good.
import Foundation
import Combine

/// The Bluetooth side, as the session sees it (CoreBluetooth in BLE/, a fake in the tests).
protocol VitruvianLink: AnyObject {
    var isConnected: Bool { get }
    /// A stable name for the machine (the peripheral's identifier), for the first-set rule.
    var deviceKey: String? { get }
    var onMonitor: (([UInt8]) -> Void)? { get set }
    var onRep: (([UInt8]) -> Void)? { get set }
    var onDisconnect: (() -> Void)? { get set }
    /// A queued write to the command characteristic, with response (device.js:221-234).
    func write(_ bytes: [UInt8], label: String) async throws
    /// STOP: drops every queued write and writes the stop frame at once, ahead of anything else.
    func writeStopNow()
    func startPolling()
    func stopPolling()
}

enum EndReason: String, Codable, Equatable {
    case targetReached, userStop, leftScreen, justLiftAutoStop, statusWarning, telemetryLost, backgrounded, disconnected, startFailed

    var text: String {
        switch self {
        case .targetReached: return "Set complete"
        case .userStop: return "Stopped"
        case .leftScreen: return "Stopped"
        case .justLiftAutoStop: return "Just Lift ended at the bottom"
        case .statusWarning: return "Stopped: the machine flagged a warning"
        case .telemetryLost: return "Stopped: the machine went quiet"
        case .backgrounded: return "Stopped: the app left the screen"
        case .disconnected: return "The machine disconnected"
        case .startFailed: return "The set did not start"
        }
    }
}

struct SetResult: Codable, Equatable, Identifiable {
    var id: String
    var settings: VitruvianSettings
    var startedAt: Date
    var endedAt: Date
    var warmupReps: Int
    var workingReps: Int
    var peakKg: Double
    var reason: EndReason
    var exerciseId: String
    /// Whose history it goes to (nil = the paired account itself).
    var memberId: String?
    var memberName: String?
}

@MainActor
final class SetSession: ObservableObject {
    enum Phase: Equatable {
        case idle
        case countdown(Int)
        case starting
        case running
        case finished(EndReason)
    }

    @Published private(set) var phase: Phase = .idle
    @Published private(set) var plan: SetPlan = .default
    @Published private(set) var warmupReps = 0
    @Published private(set) var workingReps = 0
    @Published private(set) var sample = MonitorSample()
    @Published private(set) var rangeA: (Double, Double)? = nil
    @Published private(set) var rangeB: (Double, Double)? = nil
    @Published private(set) var autoStopProgress = 0.0
    @Published private(set) var stats = SetStats()
    @Published private(set) var startedAt: Date? = nil
    @Published private(set) var lastResult: SetResult? = nil
    @Published var message: String? = nil

    let link: VitruvianLink
    var limits: SafetyLimits
    var now: () -> Date
    /// Machines this TV has run a loaded set on (the first-set cap and the Echo rule).
    var devicesWithSets: Set<String>
    var onFinished: ((SetResult) -> Void)?
    var onDevicesChanged: ((Set<String>) -> Void)?
    var exerciseId = "0861"
    var memberId: String? = nil
    var memberName: String? = nil

    private var parser = MonitorParser()
    private var counter = RepCounter(targetReps: 0, justLift: false)
    private var autoStop = JustLiftAutoStop()
    private(set) var scale = RangeScale()
    private var lastSampleAt: Date? = nil
    private var stopRequested = false
    private var countdownTask: Task<Void, Never>? = nil
    private var watchdogTask: Task<Void, Never>? = nil
    private var setId = ""
    /// The command log, for review after a session (newest last, capped).
    @Published private(set) var log: [String] = []

    init(link: VitruvianLink, limits: SafetyLimits = SafetyLimits(), devicesWithSets: Set<String> = [], now: @escaping () -> Date = Date.init) {
        self.link = link
        self.limits = limits
        self.devicesWithSets = devicesWithSets
        self.now = now
        link.onMonitor = { [weak self] d in Task { @MainActor in self?.handleMonitor(d) } }
        link.onRep = { [weak self] d in Task { @MainActor in self?.handleRep(d) } }
        link.onDisconnect = { [weak self] in Task { @MainActor in self?.handleDisconnect() } }
    }

    var isLoaded: Bool { phase == .starting || phase == .running }
    var deviceHasRunSet: Bool { link.deviceKey.map { devicesWithSets.contains($0) } ?? false }

    private func note(_ s: String) {
        log.append("\(ISO8601DateFormatter().string(from: now())) \(s)")
        if log.count > 300 { log.removeFirst(log.count - 300) }
    }

    /// app.js:1150-1170: right after connecting, init then the preset 50 ms later (device.js:252-267).
    func sendInit() async throws {
        note("-> init 0a000000")
        try await link.write(VitruvianProtocol.initCommand(), label: "Init command")
        try await Task.sleep(nanoseconds: 50_000_000)
        note("-> init preset")
        try await link.write(VitruvianProtocol.initPreset(), label: "Init preset")
    }

    /// The safety check for a plan, without starting anything.
    func refusal(for plan: SetPlan) -> SafetyRefusal? {
        Safety.check(plan, limits: limits, deviceHasRunSet: deviceHasRunSet)
    }

    /// Start: the checks, then a cancellable 3-2-1, then the frame. Returns the refusal if any.
    @discardableResult
    func start(_ plan: SetPlan, countdown: Int = SafetyLimits.countdownSeconds) -> SafetyRefusal? {
        guard phase == .idle || isFinished else { return .badValue("A set is already running.") }
        guard link.isConnected else { return .badValue("Connect to the machine first.") }
        if let r = refusal(for: plan) { message = r.description; return r }
        self.plan = plan
        message = nil
        stopRequested = false
        if countdown <= 0 { Task { await load() }; return nil }
        phase = .countdown(countdown)
        countdownTask = Task { [weak self] in
            var n = countdown
            while n > 0 {
                try? await Task.sleep(nanoseconds: 1_000_000_000)
                guard let self = self, !Task.isCancelled, case .countdown = self.phase else { return }
                n -= 1
                if n > 0 { self.phase = .countdown(n) }
            }
            guard let self = self, !Task.isCancelled, case .countdown = self.phase else { return }
            await self.load()
        }
        return nil
    }

    var isFinished: Bool { if case .finished = phase { return true }; return false }

    /// Cancels the countdown. Nothing was written; nothing is.
    func cancelCountdown() {
        guard case .countdown = phase else { return }
        countdownTask?.cancel()
        countdownTask = nil
        phase = .idle
        note("countdown cancelled")
    }

    /// The load goes on: reset the counters (app.js:1254-1262) and write the start frame.
    func load() async {
        guard link.isConnected else { phase = .finished(.disconnected); return }
        counter = RepCounter(targetReps: plan.reps, justLift: plan.justLift)
        autoStop = JustLiftAutoStop()
        stats = SetStats()
        scale = RangeScale()
        warmupReps = 0; workingReps = 0; autoStopProgress = 0
        rangeA = nil; rangeB = nil
        setId = "tv" + UUID().uuidString.replacingOccurrences(of: "-", with: "").prefix(16).lowercased()
        phase = .starting
        startedAt = now()
        lastSampleAt = now()
        let frame = plan.startFrame()
        note("-> start \(frame.count) bytes \(Self.hex(frame))")
        do {
            try await link.write(frame, label: plan.isEcho ? "Echo control" : "Program params")
        } catch {
            note("start write failed: \(error)")
            if phase == .starting { stop(.startFailed) }
            return
        }
        // A STOP while the frame was in flight: the stop went out at once, and it goes again now
        // the frame has landed, so the frame can never be the last word.
        if stopRequested {
            link.writeStopNow()
            note("-> stop again after the start frame landed")
            return
        }
        guard phase == .starting else { return }
        if let key = link.deviceKey, !devicesWithSets.contains(key) {
            devicesWithSets.insert(key)
            onDevicesChanged?(devicesWithSets)
        }
        phase = .running
        link.startPolling()
        startWatchdog()
    }

    /// STOP, from any state, at any time: the stop frame goes first, then everything else.
    func stop(_ reason: EndReason = .userStop) {
        link.writeStopNow()
        note("-> STOP (\(reason.rawValue))")
        stopRequested = true
        countdownTask?.cancel(); countdownTask = nil
        switch phase {
        case .countdown, .idle:
            phase = .idle
        case .starting, .running:
            finish(reason)
        case .finished:
            break
        }
    }

    /// The app left the foreground (scene phase): STOP.
    func appBackgrounded() {
        if phase != .idle || isLoaded { stop(.backgrounded) }
    }

    /// Back to Home after a finished set.
    func reset() {
        if isLoaded { return }
        phase = .idle
    }

    private func finish(_ reason: EndReason) {
        watchdogTask?.cancel(); watchdogTask = nil
        link.stopPolling()                                   // app.js:752-754
        let end = now()
        let result = SetResult(id: setId, settings: VitruvianSettings(plan: plan), startedAt: startedAt ?? end, endedAt: end,
                               warmupReps: counter.warmupReps, workingReps: counter.workingReps, peakKg: stats.peakPerCableKg,
                               reason: reason, exerciseId: exerciseId, memberId: memberId, memberName: memberName)
        phase = .finished(reason)
        message = reason.text
        lastResult = result
        onFinished?(result)
    }

    private func startWatchdog() {
        watchdogTask?.cancel()
        watchdogTask = Task { [weak self] in
            while !Task.isCancelled {
                try? await Task.sleep(nanoseconds: 250_000_000)
                guard let self = self else { return }
                self.checkWatchdog()
            }
        }
    }

    /// 1.5 s without a sample while loaded: STOP.
    func checkWatchdog() {
        guard isLoaded, let last = lastSampleAt else { return }
        if now().timeIntervalSince(last) > SafetyLimits.telemetryTimeout { stop(.telemetryLost) }
    }

    func handleMonitor(_ data: [UInt8]) {
        let s = parser.parse(data)
        guard isLoaded else { sample = s; return }
        lastSampleAt = now()
        sample = s
        scale.update(s)
        stats.sample(s)
        if StatusBits.isWarning(s.status) { stop(.statusWarning); return }
        if plan.justLift && phase == .running {
            let r = autoStop.check(s, counter: counter, now: now())
            autoStopProgress = r.progress
            if r.shouldStop { stop(.justLiftAutoStop) }
        }
    }

    func handleRep(_ data: [UInt8]) {
        guard phase == .running || phase == .starting, let c = RepCounters.parse(data) else { return }
        let events = counter.handle(c, sample: sample)
        let t = now()
        for e in events { stats.event(e, at: t) }
        warmupReps = counter.warmupReps
        workingReps = counter.workingReps
        if let lo = counter.minA, let hi = counter.maxA { rangeA = (scale.percent(lo), scale.percent(hi)) }
        if let lo = counter.minB, let hi = counter.maxB { rangeB = (scale.percent(lo), scale.percent(hi)) }
        if events.contains(.targetReached) {
            note("target reached: the machine ends the set itself (no write, as app.js:1132-1141)")
            finish(.targetReached)
        }
    }

    /// A disconnect ends the set for good: nothing resumes after a reconnect.
    func handleDisconnect() {
        countdownTask?.cancel(); countdownTask = nil
        if isLoaded { finish(.disconnected) }
        else if case .countdown = phase { phase = .idle }
        message = "The machine disconnected."
        note("disconnected")
    }

    nonisolated static func hex(_ b: [UInt8]) -> String { b.map { String(format: "%02x", $0) }.joined() }
}
