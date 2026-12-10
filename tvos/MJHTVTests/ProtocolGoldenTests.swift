// Every frame Swift builds must equal, byte for byte, the frame workoutmachineappfree's unmodified
// protocol.js/modes.js build for the same input (Fixtures/frames.json, from tvos/golden/dump-frames.mjs).
import XCTest
@testable import MJHTV

final class ProtocolGoldenTests: XCTestCase {
    struct Fixture: Decodable {
        struct Row: Decodable {
            let kind: String
            let src: String
            let input: [String: AnyJSON]
            let hex: String
        }
        let count: Int
        let frames: [Row]
    }

    enum AnyJSON: Decodable {
        case num(Double), bool(Bool), str(String)
        init(from d: Decoder) throws {
            let c = try d.singleValueContainer()
            if let b = try? c.decode(Bool.self) { self = .bool(b) }
            else if let n = try? c.decode(Double.self) { self = .num(n) }
            else { self = .str(try c.decode(String.self)) }
        }
        // Bool and number are told apart by the key that is read, whichever way the decoder took them.
        var double: Double {
            switch self { case .num(let n): return n; case .bool(let b): return b ? 1 : 0; case .str: return .nan }
        }
        var int: Int { Int(double) }
        var bool: Bool {
            switch self { case .bool(let b): return b; case .num(let n): return n != 0; case .str: return false }
        }
        var string: String { if case .str(let s) = self { return s }; return "" }
    }

    static func loadFixture() throws -> Fixture {
        let url = try XCTUnwrap(Bundle(for: ProtocolGoldenTests.self).url(forResource: "frames", withExtension: "json"))
        return try JSONDecoder().decode(Fixture.self, from: Data(contentsOf: url))
    }

    func swiftFrame(_ row: Fixture.Row) -> [UInt8]? {
        let i = row.input
        switch row.kind {
        case "init": return VitruvianProtocol.initCommand()
        case "preset": return VitruvianProtocol.initPreset()
        case "program":
            guard let mode = ProgramMode(rawValue: i["mode"]!.int) else { return nil }
            return VitruvianProtocol.programFrame(mode: mode, perCableKg: i["perCableKg"]!.double, reps: i["reps"]!.int,
                                                  justLift: i["isJustLift"]!.bool, progressionKg: i["progressionKg"]!.double)
        case "echo":
            guard let level = EchoLevel(rawValue: i["level"]!.int) else { return nil }
            return VitruvianProtocol.echoFrame(level: level, eccentricPct: i["eccentricPct"]!.int, warmupReps: 3,
                                               targetReps: i["targetReps"]!.int, justLift: i["isJustLift"]!.bool)
        case "color":
            guard let s = VitruvianProtocol.colorSchemes[i["scheme"]!.string] else { return nil }
            return VitruvianProtocol.colorFrame(brightness: s.brightness, colors: s.colors)
        default: return nil
        }
    }

    func testEveryFixtureFrameIsByteIdentical() throws {
        let f = try Self.loadFixture()
        XCTAssertEqual(f.frames.count, f.count)
        XCTAssertGreaterThanOrEqual(f.count, 181)
        var checked = 0
        for row in f.frames {
            let frame = try XCTUnwrap(swiftFrame(row), "no Swift builder for \(row.kind)")
            XCTAssertEqual(SetSession.hex(frame), row.hex, "\(row.kind) \(row.input) differs (reference \(row.src))")
            checked += 1
        }
        XCTAssertEqual(checked, f.count)
        // Every kind the reference builds is covered.
        XCTAssertEqual(Set(f.frames.map(\.kind)), ["init", "preset", "program", "echo", "color"])
    }

    func testStopIsTheInitCommand() {
        // device.js:276: "Stop command is same as init command".
        XCTAssertEqual(VitruvianProtocol.stopCommand(), [0x0a, 0x00, 0x00, 0x00])
    }

    func testPlanBuildsTheReferenceFrame() {
        var p = SetPlan.default
        p.kind = .program(.pump); p.perCableKg = 7.5; p.reps = 8
        XCTAssertEqual(p.startFrame(), VitruvianProtocol.programFrame(mode: .pump, perCableKg: 7.5, reps: 8, justLift: false, progressionKg: 0))
        p.justLift = true
        // app.js:1209: Just Lift sends reps 0, and the frame says 0xFF.
        XCTAssertEqual(p.startFrame()[4], 0xff)
        p.kind = .echo(.harder); p.justLift = false; p.reps = 5; p.eccentricPct = 75
        XCTAssertEqual(p.startFrame(), VitruvianProtocol.echoFrame(level: .harder, eccentricPct: 75, warmupReps: 3, targetReps: 5, justLift: false))
    }
}
