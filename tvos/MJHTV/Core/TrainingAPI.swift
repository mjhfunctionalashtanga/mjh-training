// training.mjh.yoga from the TV: pairing (POST /api/pair/redeem, as the phone does, lib/api.js
// pairRedeem), the token's renewal (GET /api/me), reading routines (GET /api/data, read only), and
// saving a finished set (POST /api/workouts/append, the server-side append; docs/dev/mjh-tvos.md
// "Saving sets"). The TV never PUTs /api/data: Foundation cannot keep the document's key order,
// and the server's stamps compare JSON text (api/sync-stamps.js), so a round trip through Swift
// would read as an edit of every record.
import Foundation

protocol TokenStore: AnyObject {
    func load() -> String?
    func save(_ token: String?)
}

final class MemoryTokenStore: TokenStore {
    private var token: String?
    init(_ token: String? = nil) { self.token = token }
    func load() -> String? { token }
    func save(_ token: String?) { self.token = token }
}

struct PairedUser: Codable, Equatable {
    var id: String
    var name: String
}

enum APIError: Error, Equatable, CustomStringConvertible {
    case notPaired
    case badCode
    case unauthorized
    case notOnServer
    case noProfileYet
    case forbidden(String)
    case http(Int, String)
    case transport(String)

    var description: String {
        switch self {
        case .notPaired: return "This TV is not paired."
        case .badCode: return "That code didn't work. Codes last 5 minutes and work once, so grab a fresh one."
        case .unauthorized: return "The pairing ended. Pair this TV again."
        case .notOnServer: return "The server doesn't take sets from the TV yet."
        case .noProfileYet: return "This profile has no synced data yet. Open MJH Training on a phone or the web once."
        case .forbidden(let s): return s
        case .http(let s, let m): return "The server answered \(s)\(m.isEmpty ? "" : ": " + m)."
        case .transport(let m): return "Could not reach the server: \(m)"
        }
    }
}

/// A routine slot the TV can run: its exercise and, when another device stored them, the settings.
struct RoutineSlot: Equatable, Identifiable {
    var id: String { "\(index)-\(exerciseId)" }
    var index: Int
    var exerciseId: String
    var name: String
    var sets: Int
    var reps: Int?
    var vitruvian: VitruvianSettings?
}

struct RoutineLite: Equatable, Identifiable {
    var id: String
    var name: String
    var slots: [RoutineSlot]
}

/// A finished set as the server's append route takes it. The server builds the workout from it
/// (one entry, one set row marked `src: "vitruvian"` with `vit`), in the shape the web logs.
struct AppendBody: Codable, Equatable {
    var id: String
    var d: String
    var start: Int64
    var end: Int64
    var exercise: String
    var reps: Int
    /// kg per cable; nil for Echo (no set weight, logged as 0).
    var kgPerCable: Double?
    var vit: VitruvianSettings
    var note: String
    // Coach logging only (the own-account route ignores them): the routine it ran from, the peak.
    var routineId: String? = nil
    var name: String? = nil
    var peakKg: Double? = nil

    /// nil when there is nothing to log (no working rep), as the web's setLogInput.
    init?(result r: SetResult, timeZone: TimeZone = .current) {
        guard r.workingReps >= 1 else { return nil }
        id = r.id
        let cal: Calendar = { var c = Calendar(identifier: .gregorian); c.timeZone = timeZone; return c }()
        let dc = cal.dateComponents([.year, .month, .day, .hour, .minute, .second], from: r.startedAt)
        d = String(format: "%04d-%02d-%02d", dc.year ?? 0, dc.month ?? 0, dc.day ?? 0)
        start = Int64((r.startedAt.timeIntervalSince1970 * 1000).rounded())
        end = Int64((r.endedAt.timeIntervalSince1970 * 1000).rounded())
        exercise = r.exerciseId
        reps = r.workingReps
        kgPerCable = r.settings.mode == "echo" ? nil : r.settings.kgPerCable
        vit = r.settings
        let mode = Self.modeLabel(r.settings)
        let what = kgPerCable.map { "Vitruvian · \(mode) · \(Fmt.kg($0)) kg per cable" } ?? "Vitruvian · \(mode)"
        note = what + String(format: " · %02d:%02d:%02d", dc.hour ?? 0, dc.minute ?? 0, dc.second ?? 0)
        peakKg = r.peakKg > 0 ? r.peakKg : nil
    }

    static func modeLabel(_ s: VitruvianSettings) -> String {
        if s.mode == "echo" {
            let i = VitruvianSettings.echoLevels.firstIndex(of: s.echoLevel ?? "") ?? 0
            return "Echo " + (EchoLevel(rawValue: i)?.title ?? "")
        }
        let i = VitruvianSettings.modes.firstIndex(of: s.mode) ?? 0
        return ProgramMode(rawValue: i)?.title ?? s.mode
    }
}

enum AppendOutcome: Equatable {
    case saved(rev: Int?)
    case alreadySaved
}

final class TrainingAPI {
    var base: URL
    let tokens: TokenStore
    let session: URLSession

    init(base: URL, tokens: TokenStore, session: URLSession = .shared) {
        self.base = base
        self.tokens = tokens
        self.session = session
    }

    var isPaired: Bool { tokens.load() != nil }

    func url(_ path: String) -> URL { URL(string: path, relativeTo: base)!.absoluteURL }

    private func request(_ method: String, _ path: String, body: Any? = nil, auth: Bool = true) async throws -> (Int, [String: Any]) {
        var req = URLRequest(url: url(path))
        req.httpMethod = method
        req.timeoutInterval = 20
        req.setValue("application/json", forHTTPHeaderField: "Accept")
        if let body = body {
            req.setValue("application/json", forHTTPHeaderField: "Content-Type")
            req.httpBody = try JSONSerialization.data(withJSONObject: body)
        }
        if auth {
            guard let t = tokens.load() else { throw APIError.notPaired }
            req.setValue("Bearer \(t)", forHTTPHeaderField: "Authorization")
        }
        let data: Data, resp: URLResponse
        do { (data, resp) = try await session.data(for: req) }
        catch { throw APIError.transport(error.localizedDescription) }
        let status = (resp as? HTTPURLResponse)?.statusCode ?? 0
        let obj = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any] ?? [:]
        if status == 401 && auth { throw APIError.unauthorized }
        return (status, obj)
    }

    /// POST /api/pair/redeem: the code from Settings → Account → "Pair the mobile app".
    func pair(code: String) async throws -> PairedUser {
        let clean = code.trimmingCharacters(in: .whitespacesAndNewlines).uppercased()
        let (status, obj) = try await request("POST", "/api/pair/redeem", body: ["code": clean], auth: false)
        if status == 400 { throw APIError.badCode }
        guard status == 200, let token = obj["token"] as? String, !token.isEmpty,
              let user = obj["user"] as? [String: Any], let id = user["id"] as? String else {
            throw APIError.http(status, obj["error"] as? String ?? "")
        }
        tokens.save(token)
        return PairedUser(id: id, name: user["name"] as? String ?? "")
    }

    /// GET /api/me: who this TV is paired as. A token past half its life comes back renewed
    /// (server.js 'GET /api/me') and replaces the stored one.
    func me() async throws -> PairedUser {
        let (status, obj) = try await request("GET", "/api/me")
        guard status == 200, let user = obj["user"] as? [String: Any], let id = user["id"] as? String else {
            throw APIError.http(status, obj["error"] as? String ?? "")
        }
        if let t = obj["token"] as? String, !t.isEmpty { tokens.save(t) }
        return PairedUser(id: id, name: user["name"] as? String ?? "")
    }

    func unpair() { tokens.save(nil) }

    /// POST /api/workouts/append. Idempotent by `id`: a retry of a set already saved is "already saved".
    func append(_ body: AppendBody) async throws -> AppendOutcome {
        let json = try JSONSerialization.jsonObject(with: JSONEncoder().encode(body))
        let (status, obj) = try await request("POST", "/api/workouts/append", body: json)
        switch status {
        case 200: return (obj["added"] as? Bool) == false ? .alreadySaved : .saved(rev: obj["rev"] as? Int)
        case 404, 405: throw APIError.notOnServer
        case 409: throw APIError.noProfileYet
        default: throw APIError.http(status, obj["error"] as? String ?? "")
        }
    }

    /// GET /api/data, read only: the routines and their slots. Nothing is ever written back.
    func routines(names: [String: String]) async throws -> [RoutineLite] {
        let (status, obj) = try await request("GET", "/api/data")
        guard status == 200 else { throw APIError.http(status, obj["error"] as? String ?? "") }
        return Self.parseRoutines(obj["state"] as? [String: Any] ?? [:], names: names)
    }

    static func parseRoutines(_ state: [String: Any], names: [String: String]) -> [RoutineLite] {
        var custom: [String: String] = [:]
        for c in state["customEx"] as? [[String: Any]] ?? [] {
            if let id = c["id"] as? String, let n = c["n"] as? String { custom[id] = n }
        }
        var out: [RoutineLite] = []
        for r in state["routines"] as? [[String: Any]] ?? [] {
            guard let id = r["id"] as? String else { continue }
            var slots: [RoutineSlot] = []
            for (i, s) in (r["ex"] as? [[String: Any]] ?? []).enumerated() {
                guard let ex = s["id"] as? String else { continue }
                let vit = VitruvianSettings.clean(s["vitruvian"])
                // The TV runs cable work: slots with stored settings, or a cable exercise.
                guard vit != nil || names[ex] != nil else { continue }
                slots.append(RoutineSlot(index: i, exerciseId: ex, name: ExerciseNames.title(custom[ex] ?? names[ex] ?? "Exercise \(ex)"),
                                         sets: max(1, (s["sets"] as? NSNumber)?.intValue ?? 1),
                                         reps: (s["reps"] as? NSNumber)?.intValue, vitruvian: vit))
            }
            if !slots.isEmpty { out.append(RoutineLite(id: id, name: r["name"] as? String ?? "Routine", slots: slots)) }
        }
        return out
    }
}

enum ExerciseNames {
    /// "cable seated row" → "Cable seated row".
    static func title(_ s: String) -> String { s.prefix(1).uppercased() + s.dropFirst() }
}
