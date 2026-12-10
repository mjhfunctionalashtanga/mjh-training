// Vertical TV (VerticalTV.swift): the setting, the remote table, the highlight and STOP.
import XCTest
@testable import MJHTV

@MainActor
final class VerticalTVTests: XCTestCase {
    private var suite = ""

    private func freshDefaults() -> UserDefaults {
        suite = "mjhtv.tests.\(UUID().uuidString)"
        return UserDefaults(suiteName: suite)!
    }

    override func tearDown() {
        if !suite.isEmpty { UserDefaults().removePersistentDomain(forName: suite) }
    }

    static let setups: [ScreenSetup] = [ScreenSetup(), ScreenSetup(vertical: true, turn: .left), ScreenSetup(vertical: true, turn: .right)]
    static let vertical: [ScreenSetup] = [ScreenSetup(vertical: true, turn: .left), ScreenSetup(vertical: true, turn: .right)]

    // MARK: the setting

    func testOffByDefaultAndOlderSettingsKeepTheirValues() throws {
        let d = freshDefaults()
        // Settings saved by the build before Vertical TV existed.
        var old = TVSettings()
        old.coachMode = true
        old.limits.hardCapKg = 22.5
        old.exerciseId = "1234"
        d.set(try JSONEncoder().encode(old), forKey: "mjhtv.settings")
        let store = LocalStore(defaults: d)
        XCTAssertEqual(store.settings, old)
        XCTAssertEqual(store.screen, ScreenSetup())
        XCTAssertFalse(store.screen.vertical)
        XCTAssertNil(store.screen.rotationDegrees)
    }

    func testStaysOnAfterARestart() {
        let d = freshDefaults()
        LocalStore(defaults: d).screen = ScreenSetup(vertical: true, turn: .right)
        let again = LocalStore(defaults: d)           // a new launch reads the same defaults
        XCTAssertEqual(again.screen, ScreenSetup(vertical: true, turn: .right))
        XCTAssertEqual(again.screen.rotationDegrees, 90)
        XCTAssertEqual(again.settings, TVSettings())  // and touches nothing else
    }

    func testRotationAndPortraitCanvas() {
        XCTAssertEqual(ScreenSetup(vertical: true, turn: .left).rotationDegrees, -90)   // TV turned clockwise
        XCTAssertEqual(ScreenSetup(vertical: true, turn: .right).rotationDegrees, 90)   // TV turned counter-clockwise
        XCTAssertNil(ScreenSetup(vertical: false, turn: .right).rotationDegrees)
        let c = ScreenSetup.canvas(landscapeWidth: 1920, height: 1080)
        XCTAssertEqual(c.width, 1080)
        XCTAssertEqual(c.height, 1920)
    }

    // MARK: the remote

    func testLandscapeIsLeftToTheSystemAsBefore() {
        let off = ScreenSetup()
        for m in [RemoteMove.up, .down, .left, .right] {
            XCTAssertEqual(RemoteRouter.action(for: .move(m), setup: off, live: false, atRoot: true), .system)
            XCTAssertEqual(RemoteRouter.action(for: .move(m), setup: off, live: true, atRoot: true), .system)
        }
        XCTAssertEqual(RemoteRouter.action(for: .select, setup: off, live: false, atRoot: true), .system)
        XCTAssertEqual(RemoteRouter.action(for: .playPause, setup: off, live: true, atRoot: true), .stop)
        XCTAssertEqual(RemoteRouter.action(for: .playPause, setup: off, live: false, atRoot: true), .system)
        XCTAssertEqual(RemoteRouter.action(for: .menu, setup: off, live: true, atRoot: true), .stopAndLeave)
        XCTAssertEqual(RemoteRouter.action(for: .menu, setup: off, live: false, atRoot: false), .system)
    }

    /// The person presses up, the highlight goes to the row drawn above them, whichever way the TV
    /// is turned: the rows are laid out in the portrait screen, so no direction is swapped.
    func testUpIsTheRowAboveInBothTurns() {
        let rows: [VerticalFocus.Row] = [.action, .adjust, .adjust, .action, .action]
        for setup in Self.vertical {
            var f = VerticalFocus(index: 2)
            for (press, expected) in [(RemoteMove.up, 1), (.up, 0), (.up, 0), (.down, 1), (.down, 2), (.down, 3), (.down, 4), (.down, 4)] {
                guard case .focus(let m) = RemoteRouter.action(for: .move(press), setup: setup, live: false, atRoot: true) else {
                    return XCTFail("\(setup.turn): a move must drive the vertical highlight")
                }
                XCTAssertEqual(m, press, "\(setup.turn)")
                _ = f.handle(m, rows: rows)
                XCTAssertEqual(f.index, expected, "\(setup.turn) \(press)")
            }
            XCTAssertEqual(RemoteRouter.action(for: .select, setup: setup, live: false, atRoot: true), .activate)
        }
    }

    func testLeftRightChangeAValueOnlyOnAdjustRows() {
        let rows: [VerticalFocus.Row] = [.action, .adjust]
        var f = VerticalFocus(index: 1)
        XCTAssertEqual(f.handle(.left, rows: rows), .adjust(-1))
        XCTAssertEqual(f.handle(.right, rows: rows), .adjust(1))
        XCTAssertEqual(f.index, 1)
        f.index = 0
        XCTAssertEqual(f.handle(.left, rows: rows), .none)
        XCTAssertEqual(f.handle(.right, rows: rows), .none)
        var empty = VerticalFocus(index: 7)
        XCTAssertEqual(empty.handle(.down, rows: []), .none)
        XCTAssertEqual(empty.index, 0)
        var shrunk = VerticalFocus(index: 9)            // a list that got shorter
        XCTAssertEqual(shrunk.handle(.up, rows: rows), .moved(0))
    }

    func testMenuGoesBackThenLeavesTheAppFromTheRoot() {
        for setup in Self.vertical {
            XCTAssertEqual(RemoteRouter.action(for: .menu, setup: setup, live: false, atRoot: false), .back)
            XCTAssertEqual(RemoteRouter.action(for: .menu, setup: setup, live: false, atRoot: true), .system)
            XCTAssertEqual(RemoteRouter.action(for: .menu, setup: setup, live: true, atRoot: true), .stopAndLeave)
            XCTAssertEqual(RemoteRouter.action(for: .menu, setup: setup, live: true, atRoot: false), .stopAndLeave)
        }
    }

    // MARK: STOP

    private func session(_ link: FakeLink) -> SetSession {
        SetSession(link: link, limits: SafetyLimits(), devicesWithSets: ["machine-1"])
    }

    private func plan() -> SetPlan { var p = SetPlan.default; p.perCableKg = 5; p.reps = 2; return p }

    private enum Phase: CaseIterable { case idle, countdown, running, finished }

    private func put(_ s: SetSession, _ link: FakeLink, in phase: Phase) async {
        switch phase {
        case .idle: break
        case .countdown:
            XCTAssertNil(s.start(plan()))
        case .running:
            XCTAssertNil(s.start(plan(), countdown: 0))
            for _ in 0..<50 where s.phase != .running { await Task.yield() }
        case .finished:
            XCTAssertNil(s.start(plan(), countdown: 0))
            for _ in 0..<50 where s.phase != .running { await Task.yield() }
            s.stop()
        }
        link.events = []
    }

    /// Play/Pause is STOP in every state of a set, in landscape on the live screen and in both
    /// vertical turns on any screen: the stop frame is written first, a countdown writes nothing else.
    func testPlayPauseStopsInEveryPhaseAndOrientation() async {
        for setup in Self.setups {
            for phase in Phase.allCases {
                for live in setup.vertical ? [true, false] : [true] {
                    for atRoot in [true, false] {
                        let link = FakeLink()
                        let s = session(link)
                        await put(s, link, in: phase)
                        let action = RemoteRouter.action(for: .playPause, setup: setup, live: live, atRoot: atRoot)
                        XCTAssertEqual(action, .stop, "\(setup) \(phase)")
                        RemoteStop.perform(action, session: s)
                        let tag = "\(setup.vertical ? setup.turn.rawValue : "landscape") \(phase) live=\(live)"
                        XCTAssertEqual(link.events.first, "STOP", tag)
                        XCTAssertFalse(link.events.contains { $0.hasPrefix("w:") }, tag)
                        switch phase {
                        case .idle, .countdown: XCTAssertEqual(s.phase, .idle, tag)
                        case .running: XCTAssertEqual(s.phase, .finished(.userStop), tag)
                        case .finished: XCTAssertEqual(s.phase, .finished(.userStop), tag)
                        }
                    }
                }
            }
        }
    }

    func testCountdownStoppedNeverSendsTheFrame() async throws {
        for setup in Self.vertical {
            let link = FakeLink()
            let s = session(link)
            await put(s, link, in: .countdown)
            RemoteStop.perform(RemoteRouter.action(for: .playPause, setup: setup, live: true, atRoot: true), session: s)
            try await Task.sleep(nanoseconds: 1_300_000_000)   // past where the next tick would be
            XCTAssertEqual(link.events, ["STOP"], "\(setup.turn)")
            XCTAssertEqual(s.phase, .idle)
        }
    }

    func testMenuOnTheLiveScreenStopsAndLeaves() async {
        for setup in Self.setups {
            for phase in [Phase.countdown, .running] {
                let link = FakeLink()
                let s = session(link)
                await put(s, link, in: phase)
                let action = RemoteRouter.action(for: .menu, setup: setup, live: true, atRoot: true)
                XCTAssertEqual(action, .stopAndLeave)
                RemoteStop.perform(action, session: s)
                XCTAssertEqual(link.events.first, "STOP")
                XCTAssertEqual(s.phase, .idle, "\(setup) \(phase)")
            }
        }
    }
}
