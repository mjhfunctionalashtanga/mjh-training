// The Vitruvian settings shape every device on an account shares (the web app, the iPhone app,
// this TV): stored on a routine's exercise slot as `vitruvian`, and on a logged set row as `vit`
// next to `src: "vitruvian"`. Mirrors frontend/src/lib/vitruvian/settings-shape.ts
// (cleanVitruvianSettings): anything unknown is dropped, anything out of range makes it nil.
//
//   { "v": 1, "mode": "oldSchool", "kgPerCable": 5, "reps": 10 }
//   { "v": 1, "mode": "echo", "echoLevel": "hard", "eccentricPct": 75, "reps": 8 }
//   { "v": 1, "mode": "pump", "kgPerCable": 7.5, "justLift": true }
import Foundation

struct VitruvianSettings: Codable, Equatable {
    var v: Int = 1
    var mode: String
    var reps: Int? = nil
    var justLift: Bool? = nil
    var kgPerCable: Double? = nil
    var echoLevel: String? = nil
    var eccentricPct: Int? = nil
    var progressionKg: Double? = nil

    static let modes = ["oldSchool", "pump", "tut", "tutBeast", "eccentricOnly", "echo"]
    static let echoLevels = ["hard", "harder", "hardest", "epic"]

    static func modeName(_ m: ProgramMode) -> String { modes[m.rawValue] }
    static func echoName(_ l: EchoLevel) -> String { echoLevels[l.rawValue] }

    /// cleanVitruvianSettings over a decoded JSON value (JSONSerialization's Any).
    static func clean(_ x: Any?) -> VitruvianSettings? {
        guard let o = x as? [String: Any] else { return nil }
        if let v = o["v"], !(v is NSNull) { guard let n = num(v), n == 1 else { return nil } }
        guard let mode = o["mode"] as? String, modes.contains(mode) else { return nil }
        var out = VitruvianSettings(mode: mode)
        if (o["justLift"] as? Bool) == true && !isNumber(o["justLift"]) {
            out.justLift = true
        } else {
            guard let r = num(o["reps"]), r == r.rounded(), r >= 1, r <= 30 else { return nil }
            out.reps = Int(r)
        }
        if mode == "echo" {
            guard let level = o["echoLevel"] as? String, echoLevels.contains(level),
                  let ecc = num(o["eccentricPct"]), ecc == ecc.rounded(), ecc >= 0, ecc <= 150 else { return nil }
            out.echoLevel = level
            out.eccentricPct = Int(ecc)
        } else {
            guard let kg = num(o["kgPerCable"]), kg >= 0.5, kg <= 100, (kg * 2).rounded() == kg * 2 else { return nil }
            out.kgPerCable = kg
            if let p = num(o["progressionKg"]), p != 0 {
                if p < -3 || p > 3 { return nil }
                out.progressionKg = p
            }
        }
        return out
    }

    /// The settings a plan stands for.
    init(plan: SetPlan) {
        switch plan.kind {
        case .program(let m):
            mode = Self.modeName(m)
            kgPerCable = plan.perCableKg
            if plan.progressionKg != 0 { progressionKg = plan.progressionKg }
        case .echo(let l):
            mode = "echo"
            echoLevel = Self.echoName(l)
            eccentricPct = plan.eccentricPct
        }
        if plan.justLift { justLift = true } else { reps = plan.reps }
    }

    init(mode: String) { self.mode = mode }

    /// The plan these settings describe (on top of `base` for what they leave out).
    func plan(base: SetPlan = .default) -> SetPlan {
        var p = base
        if mode == "echo" {
            p.kind = .echo(EchoLevel(rawValue: Self.echoLevels.firstIndex(of: echoLevel ?? "hard") ?? 0) ?? .hard)
            p.eccentricPct = eccentricPct ?? 100
            p.progressionKg = 0
        } else {
            p.kind = .program(ProgramMode(rawValue: Self.modes.firstIndex(of: mode) ?? 0) ?? .oldSchool)
            p.perCableKg = kgPerCable ?? base.perCableKg
            p.progressionKg = progressionKg ?? 0
        }
        p.justLift = justLift == true
        if let r = reps { p.reps = r }
        return p
    }

    /// As a JSON object with only the keys that are set (the web writes the same).
    var json: [String: Any] {
        var o: [String: Any] = ["v": 1, "mode": mode]
        if let r = reps { o["reps"] = r }
        if justLift == true { o["justLift"] = true }
        if let k = kgPerCable { o["kgPerCable"] = k }
        if let l = echoLevel { o["echoLevel"] = l }
        if let e = eccentricPct { o["eccentricPct"] = e }
        if let p = progressionKg, p != 0 { o["progressionKg"] = p }
        return o
    }

    private static func isNumber(_ x: Any?) -> Bool {
        guard let n = x as? NSNumber else { return false }
        return CFGetTypeID(n) != CFBooleanGetTypeID()
    }
    private static func num(_ x: Any?) -> Double? {
        guard let n = x as? NSNumber, CFGetTypeID(n) != CFBooleanGetTypeID() else { return nil }
        let d = n.doubleValue
        return d.isFinite ? d : nil
    }
}
