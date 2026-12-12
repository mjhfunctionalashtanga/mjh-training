// The write sequence on a fake link: exactly workoutmachineappfree's writes, plus the TV's STOPs.
import XCTest
@testable import MJHTV

final class FakeLink: VitruvianLink {
    var isConnected = true
    var deviceKey: String? = "machine-1"
    var onMonitor: (([UInt8]) -> Void)?
    var onRep: (([UInt8]) -> Void)?
    var onDisconnect: (() -> Void)?
    /// "w:<hex>" for a queued write, "STOP" for writeStopNow, "poll+", "poll-".
    var events: [String] = []
    /// When set, a queued write waits until `release()` (a frame in flight).
    var hold = false
    private var held: [CheckedContinuation<Void, Never>] = []
    var queuedDropped = 0

    func write(_ bytes: [UInt8], label: String) async throws {
        events.append("w:" + SetSession.hex(bytes))
        if hold { await withCheckedContinuation { held.append($0) } }
    }
    func release() { let h = held; held = []; h.forEach { $0.resume() } }
    func writeStopNow() { events.append("STOP") }
    func startPolling() { events.append("poll+") }
    func stopPolling() { events.append("poll-") }
}

/// A 18-byte sample: ticks, posA, loadA*100, posB, loadB*100, status.
func sampleBytes(posA: Int, posB: Int, loadA: Double = 5, loadB: Double = 5, status: UInt16 = 0) -> [UInt8] {
    var w = FrameWriter(count: 18)
    w.u16(4, posA); w.u16(8, Int(loadA * 100)); w.u16(10, posB); w.u16(14, Int(loadB * 100)); w.u16(16, Int(status))
    return w.bytes
}
func repBytes(top: Int, complete: Int) -> [UInt8] {
    var w = FrameWriter(count: 6)
    w.u16(0, top); w.u16(4, complete)
    return w.bytes
}

@MainActor
final class SessionTests: XCTestCase {
    var link: FakeLink!
    var clock = Date(timeIntervalSince1970: 1_800_000_000)
    var session: SetSession!

    override func setUp() async throws {
        link = FakeLink()
        clock = Date(timeIntervalSince1970: 1_800_000_000)
        session = SetSession(link: link, limits: SafetyLimits(), devicesWithSets: ["machine-1"], now: { [unowned self] in self.clock })
    }

    func plan(_ kg: Double = 5, reps: Int = 2) -> SetPlan {
        var p = SetPlan.default; p.perCableKg = kg; p.reps = reps; return p
    }

    /// Starts with no countdown and waits until the frame is written.
    func startNow(_ p: SetPlan) async {
        XCTAssertNil(session.start(p, countdown: 0))
        for _ in 0..<50 where session.phase != .running { await Task.yield() }
    }

    func testInitIsInitThenPresetWithAGap() async throws {
        let t0 = Date()
        try await session.sendInit()
        XCTAssertEqual(link.events, ["w:0a000000", "w:" + SetSession.hex(VitruvianProtocol.initPreset())])
        XCTAssertGreaterThanOrEqual(Date().timeIntervalSince(t0), 0.045)   // device.js:260 sleep(50)
    }

    func testStartWritesTheFrameAloneThenPolls() async {
        let p = plan(5, reps: 3)
        await startNow(p)
        XCTAssertEqual(session.phase, .running)
        XCTAssertEqual(link.events, ["w:" + SetSession.hex(p.startFrame()), "poll+"])
    }

    func testTargetReachedWritesNothing() async {
        await startNow(plan(5, reps: 2))
        link.events = []
        session.handleMonitor(sampleBytes(posA: 100, posB: 100))
        session.handleRep(repBytes(top: 0, complete: 0))          // baseline (app.js:1077-1080)
        for n in 1...5 {                                         // 3 warm-ups, 2 working
            session.handleRep(repBytes(top: n, complete: n - 1))
            session.handleRep(repBytes(top: n, complete: n))
        }
        XCTAssertEqual(session.phase, .finished(.targetReached))
        XCTAssertEqual(session.warmupReps, 3)
        XCTAssertEqual(session.workingReps, 2)
        XCTAssertEqual(link.events, ["poll-"])                   // no write: the machine ends the set
        XCTAssertEqual(session.lastResult?.workingReps, 2)
    }

    func testStopGoesFirstAndEndsTheSet() async {
        await startNow(plan())
        link.events = []
        session.stop()
        XCTAssertEqual(link.events.first, "STOP")
        XCTAssertEqual(session.phase, .finished(.userStop))
    }

    func testStopDuringTheStartFrameStopsAgainAfterIt() async {
        link.hold = true
        XCTAssertNil(session.start(plan(), countdown: 0))
        for _ in 0..<20 where link.events.isEmpty { await Task.yield() }
        XCTAssertEqual(session.phase, .starting)
        session.stop()
        link.release()
        for _ in 0..<20 { await Task.yield() }
        XCTAssertEqual(link.events.filter { $0 == "STOP" }.count, 2)
        XCTAssertEqual(link.events.last, "STOP")
        XCTAssertFalse(link.events.contains("poll+"))
    }

    func testCountdownCancelWritesNothing() {
        XCTAssertNil(session.start(plan()))
        XCTAssertEqual(session.phase, .countdown(3))
        session.cancelCountdown()
        XCTAssertEqual(session.phase, .idle)
        XCTAssertTrue(link.events.isEmpty)
    }

    func testStopDuringCountdownNeverLoads() async throws {
        XCTAssertNil(session.start(plan(), countdown: 1))
        session.stop()
        try await Task.sleep(nanoseconds: 1_300_000_000)
        XCTAssertEqual(session.phase, .idle)
        XCTAssertEqual(link.events, ["STOP"])
    }

    func testWarningStatusBitStops() async {
        await startNow(plan())
        link.events = []
        session.handleMonitor(sampleBytes(posA: 10, posB: 10, status: 0x0040))
        XCTAssertEqual(link.events.first, "STOP")
        XCTAssertEqual(session.phase, .finished(.statusWarning))
    }

    func testSpotterBitAloneDoesNotStop() async {
        await startNow(plan())
        session.handleMonitor(sampleBytes(posA: 10, posB: 10, status: 0x0020))
        XCTAssertEqual(session.phase, .running)
    }

    func testSilenceWhileLoadedStops() async {
        await startNow(plan())
        session.handleMonitor(sampleBytes(posA: 10, posB: 10))
        clock = clock.addingTimeInterval(1.4)
        session.checkWatchdog()
        XCTAssertEqual(session.phase, .running)
        clock = clock.addingTimeInterval(0.2)
        session.checkWatchdog()
        XCTAssertEqual(session.phase, .finished(.telemetryLost))
        XCTAssertTrue(link.events.contains("STOP"))
    }

    func testBackgroundStops() async {
        await startNow(plan())
        session.appBackgrounded()
        XCTAssertEqual(session.phase, .finished(.backgrounded))
        XCTAssertTrue(link.events.contains("STOP"))
    }

    func testDisconnectEndsTheSetAndNothingResumes() async {
        await startNow(plan())
        link.isConnected = false
        session.handleDisconnect()
        XCTAssertEqual(session.phase, .finished(.disconnected))
        link.isConnected = true
        link.events = []
        // A reconnect sends init (the app does), and nothing else: no frame, no polling.
        for _ in 0..<20 { await Task.yield() }
        XCTAssertTrue(link.events.isEmpty)
        XCTAssertEqual(session.phase, .finished(.disconnected))
    }

    func testOverTheMachineMaximumIsRefusedBeforeAnythingIsSent() {
        XCTAssertEqual(session.start(plan(100.5)), .overHardCap(100))
        XCTAssertTrue(link.events.isEmpty)
    }

    func testNoFirstSetCapAndEchoMayBeFirst() {
        // No per-person caps since 2026-12-11: a new machine takes any weight up to 100, and Echo.
        let fresh = SetSession(link: link, limits: SafetyLimits(), devicesWithSets: [])
        XCTAssertNil(Safety.check(plan(40), limits: SafetyLimits(), deviceHasRunSet: false))
        var echo = plan(); echo.kind = .echo(.hard)
        XCTAssertNil(Safety.check(echo, limits: SafetyLimits(), deviceHasRunSet: false))
        XCTAssertFalse(fresh.deviceHasRunSet)
    }

    func testFirstLoadedSetMarksTheMachine() async {
        let fresh = SetSession(link: link, limits: SafetyLimits(), devicesWithSets: [])
        var marked: Set<String> = []
        fresh.onDevicesChanged = { marked = $0 }
        XCTAssertNil(fresh.start(plan(5), countdown: 0))
        for _ in 0..<50 where fresh.phase != .running { await Task.yield() }
        XCTAssertEqual(marked, ["machine-1"])
        XCTAssertTrue(fresh.deviceHasRunSet)
    }

    func testJustLiftEndsAfterFiveSecondsAtTheBottom() async {
        var p = plan(); p.justLift = true
        await startNow(p)
        session.handleRep(repBytes(top: 0, complete: 0))
        // Two reps between 100 and 600 to learn the range.
        for n in 1...2 {
            session.handleMonitor(sampleBytes(posA: 600, posB: 600)); session.handleRep(repBytes(top: n, complete: n - 1))
            session.handleMonitor(sampleBytes(posA: 100, posB: 100)); session.handleRep(repBytes(top: n, complete: n))
        }
        session.handleMonitor(sampleBytes(posA: 110, posB: 110))
        XCTAssertEqual(session.phase, .running)
        clock = clock.addingTimeInterval(5.1)
        session.handleMonitor(sampleBytes(posA: 110, posB: 110))
        XCTAssertEqual(session.phase, .finished(.justLiftAutoStop))
        XCTAssertTrue(link.events.contains("STOP"))
    }
}
