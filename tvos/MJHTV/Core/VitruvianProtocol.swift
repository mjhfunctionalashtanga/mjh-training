// The Vitruvian command frames, ported byte for byte from workoutmachineappfree (protocol.js and
// modes.js), the plain-JS web app Michael ran on his machine on 2026-12-09, Echo included.
// Every builder names the reference lines it copies. MJHTVTests/ProtocolGoldenTests checks each
// one against frames dumped from the unmodified JS (tvos/golden/dump-frames.mjs).
//
// The protocol is reverse-engineered and unofficial: Vitruvian does not document or support it.
import Foundation

/// modes.js:4-10 ProgramMode. The raw value is the reference's number.
enum ProgramMode: Int, CaseIterable, Codable, Identifiable {
    case oldSchool = 0, pump = 1, tut = 2, tutBeast = 3, eccentricOnly = 4
    var id: Int { rawValue }
    /// modes.js:12-18 ProgramModeNames.
    var title: String {
        switch self {
        case .oldSchool: return "Old School"
        case .pump: return "Pump"
        case .tut: return "TUT"
        case .tutBeast: return "TUT Beast"
        case .eccentricOnly: return "Eccentric Only"
        }
    }
}

/// modes.js:21-33 EchoLevel. The raw value is the reference's 0-based level (app.js:1349 subtracts 1).
enum EchoLevel: Int, CaseIterable, Codable, Identifiable {
    case hard = 0, harder = 1, hardest = 2, epic = 3
    var id: Int { rawValue }
    var title: String {
        switch self {
        case .hard: return "Hard"
        case .harder: return "Harder"
        case .hardest: return "Hardest"
        case .epic: return "Epic"
        }
    }
}

/// Little-endian writes into a fixed-size frame, as DataView(…, true) does in the reference.
/// Integer writes wrap like DataView (and Uint8Array element assignment) do.
struct FrameWriter {
    private(set) var bytes: [UInt8]
    init(count: Int) { bytes = [UInt8](repeating: 0, count: count) }

    mutating func u8(_ offset: Int, _ value: Int) { bytes[offset] = UInt8(truncatingIfNeeded: value) }
    mutating func u16(_ offset: Int, _ value: Int) {
        let v = UInt16(truncatingIfNeeded: value)
        bytes[offset] = UInt8(v & 0xff)
        bytes[offset + 1] = UInt8(v >> 8)
    }
    mutating func i16(_ offset: Int, _ value: Int) { u16(offset, Int(Int16(truncatingIfNeeded: value)) & 0xffff) }
    mutating func u32(_ offset: Int, _ value: UInt32) {
        for i in 0..<4 { bytes[offset + i] = UInt8((value >> (8 * UInt32(i))) & 0xff) }
    }
    /// DataView.setFloat32: the JS number (a Double) rounded to the nearest Float32.
    mutating func f32(_ offset: Int, _ value: Double) { u32(offset, Float(value).bitPattern) }
    mutating func set(_ block: [UInt8], at offset: Int) {
        for (i, b) in block.enumerated() { bytes[offset + i] = b }
    }
}

struct EchoParams: Equatable {
    var eccentricPct: Int
    var concentricPct: Int
    var smoothing: Double
    var gain: Double
    var cap: Double
    var floor: Double
    var negLimit: Double
}

struct RGB: Equatable { var r: UInt8; var g: UInt8; var b: UInt8 }

enum VitruvianProtocol {
    /// protocol.js:4-6 buildInitCommand. Sent on connect (device.js:256) and, unchanged, as the
    /// STOP command (device.js:276, "Stop command is same as init command").
    static func initCommand() -> [UInt8] { [0x0a, 0x00, 0x00, 0x00] }

    /// device.js:270-279 sendStopCommand: the init command again, written with response.
    static func stopCommand() -> [UInt8] { initCommand() }

    /// protocol.js:9-46 buildInitPreset: 34 bytes (the LED colour frame, pink, brightness 0.4).
    static func initPreset() -> [UInt8] {
        [0x11, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00,
         0xcd, 0xcc, 0xcc, 0x3e,
         0xff, 0x00, 0x4c, 0xff, 0x23, 0x8c, 0xff, 0x8c, 0x8c,
         0xff, 0x00, 0x4c, 0xff, 0x23, 0x8c, 0xff, 0x8c, 0x8c]
    }

    /// modes.js:87-169 getModeProfile: the 32-byte block at 0x30 of the program frame.
    static func modeProfile(_ mode: ProgramMode) -> [UInt8] {
        var w = FrameWriter(count: 32)
        // (u16 0x00, u16 0x02, f32 0x04, u16 0x08, u16 0x0a, f32 0x0c, i16 0x10, i16 0x12, f32 0x14, i16 0x18, i16 0x1a, f32 0x1c)
        let v: (Int, Int, Double, Int, Int, Double, Int, Int, Double, Int, Int, Double)
        switch mode {
        case .oldSchool:     v = (0, 20, 3.0, 75, 600, 50.0, -1300, -1200, 100.0, -260, -110, 0.0)  // modes.js:92-105
        case .pump:          v = (50, 450, 10.0, 500, 600, 50.0, -700, -550, 1.0, -100, -50, 1.0)   // modes.js:107-120
        case .tut:           v = (250, 350, 7.0, 450, 600, 50.0, -900, -700, 70.0, -100, -50, 14.0) // modes.js:122-135
        case .tutBeast:      v = (150, 250, 7.0, 350, 450, 50.0, -900, -700, 70.0, -100, -50, 28.0) // modes.js:137-150
        case .eccentricOnly: v = (50, 550, 50.0, 650, 750, 10.0, -900, -700, 70.0, -100, -50, 20.0) // modes.js:152-165
        }
        w.u16(0x00, v.0); w.u16(0x02, v.1); w.f32(0x04, v.2)
        w.u16(0x08, v.3); w.u16(0x0a, v.4); w.f32(0x0c, v.5)
        w.i16(0x10, v.6); w.i16(0x12, v.7); w.f32(0x14, v.8)
        w.i16(0x18, v.9); w.i16(0x1a, v.10); w.f32(0x1c, v.11)
        return w.bytes
    }

    /// protocol.js:49-119 buildProgramParams: the 96-byte program frame. Writing it starts the set
    /// (device.js:282-318). `effectiveKg` is per cable + 10 (app.js:1246).
    static func programFrame(mode: ProgramMode, perCableKg: Double, reps: Int, justLift: Bool, progressionKg: Double) -> [UInt8] {
        var w = FrameWriter(count: 96)
        w.u8(0, 0x04)                                    // protocol.js:55-58
        w.u8(0x04, justLift ? 0xff : reps + 3)           // protocol.js:62-66 (reps + 3 warm-ups)
        w.u8(5, 0x03); w.u8(6, 0x03); w.u8(7, 0x00)      // protocol.js:69-71
        w.f32(0x08, 5.0); w.f32(0x0c, 5.0); w.f32(0x1c, 5.0)  // protocol.js:74-76
        let pattern: [UInt8] = [0xfa, 0x00, 0xfa, 0x00, 0xc8, 0x00, 0x1e, 0x00]
        w.set(pattern, at: 0x14)                         // protocol.js:79-86
        w.set(pattern, at: 0x24)                         // protocol.js:89-96
        w.set([0xfa, 0x00, 0x50, 0x00], at: 0x2c)        // protocol.js:98-101
        w.set(modeProfile(mode), at: 0x30)               // protocol.js:105-107 (Just Lift: the base mode)
        w.f32(0x54, perCableKg + 10.0)                   // protocol.js:110, effectiveKg (app.js:1246)
        w.f32(0x58, perCableKg)                          // protocol.js:113
        w.f32(0x5c, progressionKg)                       // protocol.js:116 (progressionKg || 0)
        return w.bytes
    }

    /// modes.js:52-84 getEchoParams.
    static func echoParams(level: EchoLevel, eccentricPct: Int) -> EchoParams {
        var p = EchoParams(eccentricPct: eccentricPct, concentricPct: 50, smoothing: 0.1, gain: 1.0, cap: 50.0, floor: 0.0, negLimit: -100.0)
        switch level {
        case .hard: p.gain = 1.0; p.cap = 50.0
        case .harder: p.gain = 1.25; p.cap = 40.0
        case .hardest: p.gain = 1.667; p.cap = 30.0
        case .epic: p.gain = 3.333; p.cap = 15.0
        }
        return p
    }

    /// protocol.js:122-168 buildEchoControl: the 32-byte Echo frame. Writing it starts the set
    /// (device.js:327-340). The reference always passes 3 warm-ups (app.js:1351).
    static func echoFrame(level: EchoLevel, eccentricPct: Int, warmupReps: Int = 3, targetReps: Int, justLift: Bool) -> [UInt8] {
        var w = FrameWriter(count: 32)
        w.u32(0x00, 0x4e)                                       // protocol.js:128
        w.u8(0x04, warmupReps == 0 ? 3 : warmupReps)            // protocol.js:131 (warmupReps || 3)
        w.u8(0x05, justLift ? 0xff : targetReps)                // protocol.js:134-138
        w.u16(0x06, 0)                                          // protocol.js:141
        let p = echoParams(level: level, eccentricPct: eccentricPct)
        w.u16(0x08, p.eccentricPct)                             // protocol.js:147
        w.u16(0x0a, p.concentricPct)                            // protocol.js:150
        w.f32(0x0c, p.smoothing)                                // protocol.js:153
        w.f32(0x10, p.gain)                                     // protocol.js:156
        w.f32(0x14, p.cap)                                      // protocol.js:159
        w.f32(0x18, p.floor)                                    // protocol.js:162
        w.f32(0x1c, p.negLimit)                                 // protocol.js:165
        return w.bytes
    }

    /// protocol.js:171-198 buildColorScheme: 34 bytes, three colours written twice.
    static func colorFrame(brightness: Double, colors: [RGB]) -> [UInt8] {
        var w = FrameWriter(count: 34)
        w.u32(0, 0x11)
        w.f32(12, brightness)
        var o = 16
        for _ in 0..<2 {
            for c in colors {
                w.u8(o, Int(c.r)); w.u8(o + 1, Int(c.g)); w.u8(o + 2, Int(c.b))
                o += 3
            }
        }
        return w.bytes
    }

    /// modes.js:172-236 PredefinedColorSchemes.
    static let colorSchemes: [String: (name: String, brightness: Double, colors: [RGB])] = [
        "blue": ("Blue", 0.4, [RGB(r: 0x00, g: 0xa8, b: 0xdd), RGB(r: 0x00, g: 0xcf, b: 0xfc), RGB(r: 0x5d, g: 0xdf, b: 0xfc)]),
        "green": ("Green", 0.4, [RGB(r: 0x7d, g: 0xc1, b: 0x47), RGB(r: 0xa1, g: 0xd8, b: 0x6a), RGB(r: 0xba, g: 0xe0, b: 0x94)]),
        "teal": ("Teal", 0.4, [RGB(r: 0x3e, g: 0x9a, b: 0xb7), RGB(r: 0x83, g: 0xbe, b: 0xd1), RGB(r: 0xc2, g: 0xdf, b: 0xe8)]),
        "yellow": ("Yellow", 0.4, [RGB(r: 0xff, g: 0x90, b: 0x51), RGB(r: 0xff, g: 0xd6, b: 0x47), RGB(r: 0xff, g: 0xb7, b: 0x00)]),
        "pink": ("Pink", 0.4, [RGB(r: 0xff, g: 0x00, b: 0x4c), RGB(r: 0xff, g: 0x23, b: 0x8c), RGB(r: 0xff, g: 0x8c, b: 0x8c)]),
        "red": ("Red", 0.4, [RGB(r: 0xff, g: 0x00, b: 0x00), RGB(r: 0xff, g: 0x55, b: 0x55), RGB(r: 0xff, g: 0xaa, b: 0xaa)]),
        "purple": ("Purple", 0.4, [RGB(r: 0x88, g: 0x00, b: 0xff), RGB(r: 0xaa, g: 0x55, b: 0xff), RGB(r: 0xdd, g: 0xaa, b: 0xff)]),
    ]
}

/// device.js:3-21: the GATT service and characteristics.
enum VitruvianUUID {
    static let nusService = "6e400001-b5a3-f393-e0a9-e50e24dcca9e"
    /// Command characteristic, written WITH response (device.js:221-234).
    static let rx = "6e400002-b5a3-f393-e0a9-e50e24dcca9e"
    /// Sample (position/load), polled every 100 ms (device.js:406-432).
    static let monitor = "90e991a6-c548-44ed-969b-eb541014eae3"
    /// Property, polled every 500 ms (device.js:372-394).
    static let property = "5fa538ec-d041-42f6-bbd6-c30d475387b7"
    /// Rep counters, notify (device.js:194-201).
    static let repNotify = "8308f2a6-0875-4a94-a86f-5c5c5e1b068a"
    /// Every characteristic the reference subscribes to (device.js:13-21).
    static let notify: [String] = [
        "383f7276-49af-4335-9072-f01b0f8acad6",
        "74e994ac-0e80-4c02-9cd0-76cb31d3959b",
        "67d0dae0-5bfc-4ea2-acc9-ac784dee7f29",
        repNotify,
        "c7b73007-b245-4503-a1ed-9e4e97eb9802",
        "36e6c2ee-21c7-404e-aa9b-f74ca4728ad4",
        "ef0e485a-8749-4314-b1be-01e57cd1712e",
    ]
    /// device.js:111 filters on "Vee"; Cable-4-Vitruvian also accepts "Vitruvian".
    static let namePrefixes = ["Vee", "Vitruvian"]
}
