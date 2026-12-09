// The TV's own safety rules. None of these is in workoutmachineappfree; they sit in front of it.
// Pure, so MJHTVTests/SafetyTests covers every rule.
import Foundation

struct SafetyLimits: Codable, Equatable {
    /// Hard cap per cable, a setting (default 15 kg). Never above `ceilingKg`.
    var hardCapKg: Double = 15
    /// The first set on a device (a machine this TV has not run a set on) is at most this.
    var firstSetCapKg: Double = 5
    /// One + step during or after a set raises the next set by at most this.
    var maxStepUpKg: Double = 2.5

    static let ceilingKg = 100.0          // app.js:1214: the reference refuses over 100 kg
    static let minKg = 0.5
    static let stepKg = 0.5
    /// 1.5 s without a sample while loaded ends the set.
    static let telemetryTimeout: TimeInterval = 1.5
    static let countdownSeconds = 3

    var clamped: SafetyLimits {
        var c = self
        c.hardCapKg = min(max(hardCapKg, Self.minKg), Self.ceilingKg)
        return c
    }
}

enum SetKind: Equatable {
    case program(ProgramMode)
    case echo(EchoLevel)
}

/// Everything one set needs, in the TV's own terms.
struct SetPlan: Equatable {
    var kind: SetKind
    /// kg per cable (programs only; Echo has no set weight).
    var perCableKg: Double
    /// Working reps (warm-ups not counted). Ignored when justLift.
    var reps: Int
    var justLift: Bool
    /// kg per rep, -3...3 (app.js:1226-1231). Only 0 with Just Lift.
    var progressionKg: Double
    /// Echo only, 0...150 (app.js:1355).
    var eccentricPct: Int

    static let `default` = SetPlan(kind: .program(.oldSchool), perCableKg: 5, reps: 10, justLift: false, progressionKg: 0, eccentricPct: 100)

    var isEcho: Bool { if case .echo = kind { return true }; return false }

    /// The frame that starts this set (protocol.js), or nil for an Echo set.
    func startFrame() -> [UInt8] {
        switch kind {
        case .program(let mode):
            return VitruvianProtocol.programFrame(mode: mode, perCableKg: perCableKg, reps: justLift ? 0 : reps, justLift: justLift, progressionKg: progressionKg)
        case .echo(let level):
            return VitruvianProtocol.echoFrame(level: level, eccentricPct: eccentricPct, warmupReps: 3, targetReps: justLift ? 0 : reps, justLift: justLift)
        }
    }

    /// The highest per-cable load the plan can reach: progression adds (or, unverified, removes)
    /// kg per rep, so the cap is checked on weight + |progression| x reps.
    var worstCaseKg: Double {
        perCableKg + abs(progressionKg) * Double(justLift ? 0 : reps + 3)
    }
}

enum SafetyRefusal: Equatable, Error, CustomStringConvertible {
    case overHardCap(Double)
    case overFirstSetCap(Double)
    case echoBeforeWeightedSet
    case progressionWithJustLift
    case badValue(String)

    var description: String {
        switch self {
        case .overHardCap(let c): return "Over the cap of \(Fmt.kg(c)) kg per cable."
        case .overFirstSetCap(let c): return "The first set on this machine is at most \(Fmt.kg(c)) kg per cable."
        case .echoBeforeWeightedSet: return "Echo sets no weight of its own: run one weighted set on this machine first."
        case .progressionWithJustLift: return "Progression needs a rep target; Just Lift runs without one."
        case .badValue(let s): return s
        }
    }
}

enum Safety {
    /// Whether this plan may be sent. `deviceHasRunSet`: a set already ran on this machine from this TV.
    static func check(_ plan: SetPlan, limits: SafetyLimits, deviceHasRunSet: Bool) -> SafetyRefusal? {
        let l = limits.clamped
        // The reference's own input checks (app.js:1211-1231 and 1354-1366).
        if !plan.perCableKg.isFinite || plan.perCableKg < 0 { return .badValue("Weight must be 0 or more.") }
        if !plan.justLift {
            switch plan.kind {
            case .program: if plan.reps < 1 || plan.reps > 100 { return .badValue("Reps must be 1 to 100.") }
            case .echo: if plan.reps < 0 || plan.reps > 30 { return .badValue("Echo reps must be 0 to 30.") }
            }
        }
        if !plan.progressionKg.isFinite || plan.progressionKg < -3 || plan.progressionKg > 3 { return .badValue("Progression must be -3 to 3 kg.") }
        if plan.eccentricPct < 0 || plan.eccentricPct > 150 { return .badValue("Eccentric must be 0 to 150 %.") }
        if plan.justLift && plan.progressionKg != 0 { return .progressionWithJustLift }
        if plan.isEcho {
            if !deviceHasRunSet { return .echoBeforeWeightedSet }
            return nil
        }
        if plan.worstCaseKg > l.hardCapKg + 1e-9 { return .overHardCap(l.hardCapKg) }
        if !deviceHasRunSet && plan.worstCaseKg > l.firstSetCapKg + 1e-9 { return .overFirstSetCap(l.firstSetCapKg) }
        return nil
    }

    /// One press of + from the live screen: at most +2.5 kg per step, never over the cap (or the
    /// first-set cap). The reference never changes the load inside a set, so this sets the NEXT
    /// set's weight; nothing is sent mid-set.
    static func stepUp(from kg: Double, requested: Double, limits: SafetyLimits, deviceHasRunSet: Bool) -> Double {
        let l = limits.clamped
        let cap = deviceHasRunSet ? l.hardCapKg : min(l.hardCapKg, l.firstSetCapKg)
        let wanted = min(requested, kg + l.maxStepUpKg)
        return roundHalf(min(max(wanted, 0), cap))
    }

    /// Home's +/-: 0.5 kg steps inside 0.5...cap.
    static func adjust(_ kg: Double, by delta: Double, limits: SafetyLimits) -> Double {
        roundHalf(min(max(kg + delta, SafetyLimits.minKg), limits.clamped.hardCapKg))
    }

    static func roundHalf(_ kg: Double) -> Double { (kg * 2).rounded() / 2 }
}

enum Fmt {
    static func kg(_ v: Double) -> String {
        let r = (v * 10).rounded() / 10
        return r == r.rounded() ? String(Int(r)) : String(format: "%.1f", r)
    }
    static func clock(_ seconds: TimeInterval) -> String {
        let s = max(0, Int(seconds))
        return String(format: "%d:%02d", s / 60, s % 60)
    }
}
