import XCTest
@testable import MJHTV

final class TelemetryTests: XCTestCase {
    func testSampleParsingMatchesDeviceJs() {
        var p = MonitorParser()
        var w = FrameWriter(count: 16)
        w.u16(0, 0x1234); w.u16(2, 0x0001); w.u16(4, 812); w.u16(8, 1250); w.u16(10, 640); w.u16(14, 1310)
        let s = p.parse(w.bytes)
        XCTAssertEqual(s.ticks, 0x0001_1234)
        XCTAssertEqual(s.posA, 812); XCTAssertEqual(s.posB, 640)
        XCTAssertEqual(s.loadA, 12.5, accuracy: 1e-9); XCTAssertEqual(s.loadB, 13.1, accuracy: 1e-9)
        XCTAssertNil(s.status)                                  // 16 bytes: no status word
        // A spike (> 50000, e.g. a small negative read unsigned) keeps the last good position.
        w.u16(4, 65534); w.u16(10, 700)
        let s2 = p.parse(w.bytes)
        XCTAssertEqual(s2.posA, 812); XCTAssertEqual(s2.posB, 700)
        // Short samples give zeros, as device.js:455.
        XCTAssertEqual(p.parse([1, 2, 3]), MonitorSample())
    }

    func testStatusWord() {
        var p = MonitorParser()
        XCTAssertEqual(p.parse(sampleBytes(posA: 1, posB: 1, status: 0x8000)).status, 0x8000)
        XCTAssertTrue(StatusBits.isWarning(0x8000))
        XCTAssertTrue(StatusBits.isWarning(0x0040))
        XCTAssertFalse(StatusBits.isWarning(0x0020))
        XCTAssertFalse(StatusBits.isWarning(nil))
    }

    func testRepCountingWarmupsThenWorkingWithWrap() {
        var c = RepCounter(targetReps: 2, justLift: false)
        let s = MonitorSample(posA: 300, posB: 310)
        XCTAssertEqual(c.handle(RepCounters(top: 65534, complete: 65534), sample: s), [])  // baselines
        var events: [RepEvent] = []
        for (t, k) in [(65535, 65534), (65535, 65535), (0, 65535), (0, 0), (1, 0), (1, 1), (2, 1), (2, 2), (3, 2), (3, 3)] {
            events += c.handle(RepCounters(top: t, complete: k), sample: s)
        }
        XCTAssertEqual(events.filter { if case .warmupRep = $0 { return true }; return false }.count, 3)
        XCTAssertEqual(c.workingReps, 2)
        XCTAssertEqual(events.last, .targetReached)
        // After the target, nothing counts (completeWorkout cleared the workout).
        XCTAssertEqual(c.handle(RepCounters(top: 9, complete: 9), sample: s), [])
    }

    func testNoSampleNoCount() {
        var c = RepCounter(targetReps: 2, justLift: false)
        XCTAssertEqual(c.handle(RepCounters(top: 1, complete: 1), sample: nil), [])
    }

    func testJustLiftNeverReachesATarget() {
        var c = RepCounter(targetReps: 10, justLift: true)
        let s = MonitorSample(posA: 300, posB: 300)
        _ = c.handle(RepCounters(top: 0, complete: 0), sample: s)
        for n in 1...20 { XCTAssertFalse(c.handle(RepCounters(top: n, complete: n), sample: s).contains(.targetReached)) }
        XCTAssertEqual(c.workingReps, 17)
    }

    func testRepParsing() {
        XCTAssertNil(RepCounters.parse([1, 0, 2, 0, 3]))
        XCTAssertEqual(RepCounters.parse([1, 0, 2, 0, 3, 0]), RepCounters(top: 1, complete: 3))
    }

    func testRangeScaleGrowsPast1000() {
        var r = RangeScale()
        XCTAssertEqual(r.percent(500), 50)
        r.update(MonitorSample(posA: 1400, posB: 0))
        XCTAssertEqual(r.maxPos, 1500)
        XCTAssertEqual(r.percent(3000), 100)
    }
}

final class SafetyTests: XCTestCase {
    let limits = SafetyLimits()
    func plan(_ kg: Double, reps: Int = 10, prog: Double = 0, justLift: Bool = false) -> SetPlan {
        SetPlan(kind: .program(.oldSchool), perCableKg: kg, reps: reps, justLift: justLift, progressionKg: prog, eccentricPct: 100)
    }

    func testTheOneCeilingIsTheProtocolMaximum() {
        // No per-person cap and no first-set cap (owner, 2026-12-11).
        XCTAssertEqual(limits.hardCapKg, 100)
        XCTAssertNil(Safety.check(plan(100), limits: limits, deviceHasRunSet: true))
        XCTAssertNil(Safety.check(plan(40), limits: limits, deviceHasRunSet: false))
        XCTAssertEqual(Safety.check(plan(100.5), limits: limits, deviceHasRunSet: true), .overHardCap(100))
        XCTAssertEqual(Safety.check(plan(100.5), limits: limits, deviceHasRunSet: false), .overHardCap(100))
    }

    func testAnOldStoredCapIsIgnored() throws {
        let old = #"{"hardCapKg":15,"firstSetCapKg":5,"maxStepUpKg":2.5}"#.data(using: .utf8)!
        let l = try JSONDecoder().decode(SafetyLimits.self, from: old)
        XCTAssertEqual(l.hardCapKg, 100)
        XCTAssertNil(Safety.check(plan(15.5), limits: l, deviceHasRunSet: false))
    }

    func testProgressionCountsTowardsTheMaximum() {
        // 90 kg + 1 x (10 + 3) = 103 > 100
        XCTAssertEqual(Safety.check(plan(90, prog: 1), limits: limits, deviceHasRunSet: true), .overHardCap(100))
        XCTAssertEqual(Safety.check(plan(90, prog: -1), limits: limits, deviceHasRunSet: true), .overHardCap(100))
        XCTAssertNil(Safety.check(plan(90, prog: 0.5), limits: limits, deviceHasRunSet: true))
        XCTAssertEqual(Safety.check(plan(5, prog: 0.1, justLift: true), limits: limits, deviceHasRunSet: true), .progressionWithJustLift)
    }

    func testEchoMayBeTheFirstSetAndKeeps150() {
        var e = plan(0); e.kind = .echo(.epic); e.reps = 5
        XCTAssertNil(Safety.check(e, limits: limits, deviceHasRunSet: false))
        XCTAssertNil(Safety.check(e, limits: limits, deviceHasRunSet: true))
        e.eccentricPct = 155
        XCTAssertNotNil(Safety.check(e, limits: limits, deviceHasRunSet: true))
    }

    func testStepUpIsAtMostTwoAndAHalf() {
        XCTAssertEqual(Safety.stepUp(from: 5, requested: 12, limits: limits, deviceHasRunSet: true), 7.5)
        XCTAssertEqual(Safety.stepUp(from: 14, requested: 16.5, limits: limits, deviceHasRunSet: true), 16.5)
        XCTAssertEqual(Safety.stepUp(from: 4, requested: 6.5, limits: limits, deviceHasRunSet: false), 6.5)
        XCTAssertEqual(Safety.stepUp(from: 99, requested: 101.5, limits: limits, deviceHasRunSet: true), 100)
        XCTAssertEqual(Safety.stepUp(from: 10, requested: 8, limits: limits, deviceHasRunSet: true), 8)   // drops are fine
    }

    func testHomeStepsAreHalfKilos() {
        XCTAssertEqual(Safety.adjust(5, by: 0.5, limits: limits), 5.5)
        XCTAssertEqual(Safety.adjust(15, by: 0.5, limits: limits), 15.5)
        XCTAssertEqual(Safety.adjust(100, by: 0.5, limits: limits), 100)
        XCTAssertEqual(Safety.adjust(0.5, by: -0.5, limits: limits), 0.5)
    }
}

final class SharedShapeTests: XCTestCase {
    /// Echo eccentric starts at 100 % (owner, 2026-12-11), the same as the phone's trainer
    /// (control.ts ECHO_ECC_DEFAULT): a new plan, and Echo settings that do not say.
    func testEchoEccentricDefaultsTo100() {
        XCTAssertEqual(SetPlan.default.eccentricPct, 100)
        var s = VitruvianSettings(mode: "echo")
        s.echoLevel = "hard"
        XCTAssertEqual(s.plan().eccentricPct, 100)
    }

    func testCleanMatchesTheWebShape() throws {
        let a = try XCTUnwrap(VitruvianSettings.clean(["v": 1, "mode": "oldSchool", "kgPerCable": 5, "reps": 10, "future": "x"]))
        XCTAssertEqual(a.plan().kind, .program(.oldSchool))
        XCTAssertEqual(a.plan().perCableKg, 5)
        let e = try XCTUnwrap(VitruvianSettings.clean(["mode": "echo", "echoLevel": "hardest", "eccentricPct": 75, "reps": 8]))
        XCTAssertEqual(e.plan().kind, .echo(.hardest))
        XCTAssertEqual(e.plan().eccentricPct, 75)
        let j = try XCTUnwrap(VitruvianSettings.clean(["v": 1, "mode": "pump", "kgPerCable": 7.5, "justLift": true]))
        XCTAssertTrue(j.plan().justLift)
        XCTAssertNil(VitruvianSettings.clean(["v": 2, "mode": "pump", "kgPerCable": 5, "reps": 5]))
        XCTAssertNil(VitruvianSettings.clean(["mode": "pump", "kgPerCable": 5.2, "reps": 5]))
        XCTAssertNil(VitruvianSettings.clean(["mode": "pump", "kgPerCable": 5, "reps": 31]))
        XCTAssertNil(VitruvianSettings.clean(["mode": "zumba", "kgPerCable": 5, "reps": 5]))
        XCTAssertNil(VitruvianSettings.clean(["mode": "echo", "echoLevel": "hard", "eccentricPct": 151, "reps": 5]))
        XCTAssertNil(VitruvianSettings.clean("nope"))
    }

    func testRoundTripThroughAPlan() {
        var p = SetPlan.default
        p.kind = .program(.tutBeast); p.perCableKg = 12.5; p.reps = 6; p.progressionKg = 0.5
        let s = VitruvianSettings(plan: p)
        XCTAssertEqual(s.json["mode"] as? String, "tutBeast")
        XCTAssertEqual(VitruvianSettings.clean(s.json), s)
        XCTAssertEqual(s.plan(), p)
    }
}

final class SavingTests: XCTestCase {
    func result(working: Int, echo: Bool = false) -> SetResult {
        var p = SetPlan.default; p.perCableKg = 7.5; p.reps = 8
        if echo { p.kind = .echo(.hard); p.eccentricPct = 75 }
        return SetResult(id: "tvabc", settings: VitruvianSettings(plan: p), startedAt: Date(timeIntervalSince1970: 1_800_000_000),
                         endedAt: Date(timeIntervalSince1970: 1_800_000_090), warmupReps: 3, workingReps: working, peakKg: 8,
                         reason: .targetReached, exerciseId: "0861", memberId: nil, memberName: nil)
    }

    func testAppendBodyIsTheWebsSet() throws {
        let utc = TimeZone(identifier: "UTC")!
        let b = try XCTUnwrap(AppendBody(result: result(working: 8), timeZone: utc))
        XCTAssertEqual(b.d, "2027-01-15")
        XCTAssertEqual(b.start, 1_800_000_000_000)
        XCTAssertEqual(b.reps, 8)
        XCTAssertEqual(b.kgPerCable, 7.5)
        XCTAssertEqual(b.note, "Vitruvian · Old School · 7.5 kg per cable · 08:00:00")
        let echo = try XCTUnwrap(AppendBody(result: result(working: 4, echo: true), timeZone: utc))
        XCTAssertNil(echo.kgPerCable)
        XCTAssertEqual(echo.note, "Vitruvian · Echo Hard · 08:00:00")
        XCTAssertNil(AppendBody(result: result(working: 0)))
        // The JSON has no null kgPerCable and the settings in the shared shape.
        let json = try JSONSerialization.jsonObject(with: JSONEncoder().encode(echo)) as! [String: Any]
        XCTAssertNil(json["kgPerCable"])
        XCTAssertEqual((json["vit"] as? [String: Any])?["mode"] as? String, "echo")
    }

    final class FakeSaver: SetSaver {
        var own: [String] = []
        var member: [String] = []
        var failOwn = false
        func appendOwn(_ body: AppendBody) async throws -> AppendOutcome {
            if failOwn { throw APIError.notOnServer }
            own.append(body.id); return .saved(rev: 1)
        }
        func appendForMember(_ body: AppendBody, member m: CoachMember) async throws -> CoachLogOutcome {
            if !m.mayLog { return .noConsent }
            member.append(body.id); return .savedToMember
        }
    }

    func testQueueKeepsFailuresAndFallsBackWithoutConsent() async throws {
        let b = try XCTUnwrap(AppendBody(result: result(working: 8)))
        var b2 = b; b2.id = "tv2"
        var b3 = b; b3.id = "tv3"
        let saver = FakeSaver()
        let pending = [PendingSave(body: b, target: .own),
                       PendingSave(body: b2, target: .member(CoachMember(id: "m1", firstName: "Ana", mayLog: true))),
                       PendingSave(body: b3, target: .member(CoachMember(id: "m2", firstName: "Ben", mayLog: false)))]
        let (left, done) = await SaveQueue.flush(pending, saver: saver)
        XCTAssertTrue(left.isEmpty)
        XCTAssertEqual(saver.member, ["tv2"])
        XCTAssertEqual(saver.own, ["tvabc", "tv3"])
        if case .savedToCoachInstead(let m)? = done["tv3"] { XCTAssertTrue(m.contains("Ben")) } else { XCTFail("tv3 \(String(describing: done["tv3"]))") }
        saver.failOwn = true
        let (left2, done2) = await SaveQueue.flush([pending[0]], saver: saver)
        XCTAssertEqual(left2.map(\.id), ["tvabc"])
        XCTAssertEqual(done2["tvabc"], .pending(APIError.notOnServer.description))
    }

    func testRoutinesKeepCableSlotsAndStoredSettings() {
        let state: [String: Any] = [
            "customEx": [["id": "mc1", "n": "My cable thing"]],
            "routines": [
                ["id": "r1", "name": "Pull", "ex": [
                    ["id": "0861", "sets": 3, "reps": 10],
                    ["id": "0001", "sets": 3],   // not a cable exercise, no settings: left out
                    ["id": "mc1", "sets": 2, "vitruvian": ["v": 1, "mode": "pump", "kgPerCable": 7.5, "reps": 12]],
                ]],
                ["id": "r2", "name": "Legs", "ex": [["id": "0001", "sets": 3]]],
            ],
            "measurements": ["secret": 1],
        ]
        let r = TrainingAPI.parseRoutines(state, names: ["0861": "cable seated row"])
        XCTAssertEqual(r.map(\.id), ["r1"])
        XCTAssertEqual(r[0].slots.map(\.exerciseId), ["0861", "mc1"])
        XCTAssertEqual(r[0].slots[0].name, "Cable seated row")
        XCTAssertEqual(r[0].slots[1].name, "My cable thing")
        XCTAssertEqual(r[0].slots[1].vitruvian?.plan().kind, .program(.pump))
    }

    /// docs/dev/coach-tv.md's example answer, plus fields the TV must never show.
    func testCoachPickerReadsOnlyWhatItShows() {
        let o: [String: Any] = ["today": "2026-12-09", "members": [
            ["id": "u_lea", "firstName": "Lea Marie", "lastName": "Secret", "email": "lea@example.com", "unit": "lb",
             "levels": ["plans": "view", "workouts": "view", "workoutlog": "apply"], "canLog": true,
             "routines": [["id": "r1", "name": "Cable day", "emoji": "💪",
                           "ex": [["id": "c_cable", "sets": 3, "reps": 10, "restSec": 90,
                                   "vitruvian": ["v": 1, "mode": "oldSchool", "kgPerCable": 12, "reps": 10]],
                                  ["id": "barbell-bench-press", "sets": 3, "reps": 5]]]],
             "week": ["1": ["r1"]], "todayRoutineId": "r1",
             "workouts": [["id": "w0", "d": "2026-12-08", "name": "Cable day", "sets": 3, "volume": 720]],
             "exNames": ["c_cable": "Cable row", "barbell-bench-press": "Bench Press"]],
            ["id": "u_ben", "firstName": "Ben", "canLog": false],
        ]]
        let (members, plans) = HTTPCoachService.parse(o, names: [:])
        XCTAssertEqual(members, [CoachMember(id: "u_lea", firstName: "Lea", mayLog: true, unit: "lb"),
                                 CoachMember(id: "u_ben", firstName: "Ben", mayLog: false, unit: "kg")])
        let p = try! XCTUnwrap(plans["u_lea"])
        XCTAssertEqual(p.todayRoutineId, "r1")
        XCTAssertEqual(p.routines.first?.slots.map(\.name), ["Cable row"])   // bench press: no cable, no settings
        XCTAssertEqual(p.routines.first?.slots.first?.vitruvian?.kgPerCable, 12)
        XCTAssertEqual(p.recent.map(\.id), ["w0"])
        XCTAssertEqual(plans["u_ben"]?.routines, [])
    }

    func testCoachWorkoutIsTotalWeightInTheMembersUnit() throws {
        var r = result(working: 8)
        r.settings.kgPerCable = 10
        var b = try XCTUnwrap(AppendBody(result: r))
        b.kgPerCable = 10
        let lea = CoachMember(id: "u_lea", firstName: "Lea", mayLog: true, unit: "kg")
        let p = CoachWorkout.payload(b, member: lea, routineId: "r1", name: "Cable day", peakKg: 10.44)
        XCTAssertEqual(p["memberId"] as? String, "u_lea")
        let w = try XCTUnwrap(p["workout"] as? [String: Any])
        XCTAssertEqual(w["id"] as? String, "tvabc")
        XCTAssertEqual(w["routineIds"] as? [String], ["r1"])
        let e = try XCTUnwrap((w["entries"] as? [[String: Any]])?.first)
        let set = try XCTUnwrap((e["sets"] as? [[String: Any]])?.first)
        XCTAssertEqual(set["w"] as? Double, 20)                   // kg per cable x 2
        XCTAssertEqual(set["r"] as? Int, 8)
        XCTAssertEqual(set["src"] as? String, "vitruvian")
        XCTAssertEqual((set["vitruvian"] as? [String: Any])?["kgPerCable"] as? Double, 10)
        XCTAssertEqual((set["vitruvian"] as? [String: Any])?["peakKg"] as? Double, 10.4)
        XCTAssertTrue(JSONSerialization.isValidJSONObject(p))
        XCTAssertLessThan(try JSONSerialization.data(withJSONObject: set["vitruvian"]!).count, 4096)
        var lb = lea; lb.unit = "lb"
        let pl = CoachWorkout.payload(b, member: lb)
        let wl = ((((pl["workout"] as? [String: Any])?["entries"] as? [[String: Any]])?.first?["sets"]) as? [[String: Any]])?.first?["w"] as? Double
        XCTAssertEqual(wl, 44.1)
    }

    func testCoachErrorsAreActedOnAsTheContractSays() throws {
        XCTAssertEqual(try HTTPCoachService.outcome(status: 200, code: "", message: "", data: Data(#"{"ok":true,"duplicate":true}"#.utf8)), .alreadySaved)
        XCTAssertEqual(try HTTPCoachService.outcome(status: 200, code: "", message: "", data: Data(#"{"ok":true,"duplicate":false}"#.utf8)), .savedToMember)
        XCTAssertEqual(try HTTPCoachService.outcome(status: 403, code: "level", message: ""), .noConsent)
        XCTAssertEqual(try HTTPCoachService.outcome(status: 403, code: "self", message: ""), .noConsent)
        if case .refused = try HTTPCoachService.outcome(status: 409, code: "deleted", message: "") {} else { XCTFail("deleted is never resent") }
        if case .refused = try HTTPCoachService.outcome(status: 413, code: "too-big", message: "") {} else { XCTFail("too-big is not retried") }
        for (s, c) in [(429, "rate-limited"), (503, "state-unreadable"), (409, "not-synced"), (403, "not-shared"), (401, "")] {
            XCTAssertThrowsError(try HTTPCoachService.outcome(status: s, code: c, message: ""), "\(s) \(c) stays queued")
        }
    }

    func testTokenStoreInMemory() {
        let t = MemoryTokenStore()
        let api = TrainingAPI(base: URL(string: "https://training.mjh.yoga")!, tokens: t)
        XCTAssertFalse(api.isPaired)
        t.save("abc")
        XCTAssertTrue(api.isPaired)
        XCTAssertEqual(api.url("/api/workouts/append").absoluteString, "https://training.mjh.yoga/api/workouts/append")
        api.unpair()
        XCTAssertNil(t.load())
    }
}
