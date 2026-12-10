// Coach mode: the TV is paired as the coach, picks a member (first name only), shows that member's
// routines and recent workouts, runs their cable exercises with each slot's stored `vitruvian`
// settings, and saves a finished set into the member's history, only when the member turned on
// "My coach may log my workouts" (`canLog`). Without it the set goes to the coach's own account and
// the TV says so.
//
// The server's contract is docs/dev/coach-tv.md:
//   GET  /api/trainer/tv/members?today=YYYY-MM-DD   the picker, with routines, week, workouts, exNames
//   POST /api/trainer/member/workouts                 {memberId, workout}, idempotent by workout.id
// The TV reads only what these types hold: no measurements, photos, notes or e-mails can reach the
// screen, whatever the server sends.
import Foundation

struct CoachMember: Equatable, Identifiable, Codable {
    var id: String
    var firstName: String
    /// "My coach may log my workouts" (`canLog`).
    var mayLog: Bool
    /// The member's profile unit; every weight logged for them is in it.
    var unit: String = "kg"
}

struct RecentWorkout: Equatable, Identifiable, Codable {
    var id: String
    var date: String
    var name: String
    var sets: Int
}

struct MemberPlan: Equatable {
    var routines: [RoutineLite]
    var recent: [RecentWorkout]
    var todayRoutineId: String?
}

enum CoachLogOutcome: Equatable {
    case savedToMember
    case alreadySaved
    /// 403 `level` (consent off) or `self`: the caller saves to the coach's own account instead.
    case noConsent
    /// Not to be sent again (409 `deleted`: the member removed it; 400/413: a bug). The reason.
    case refused(String)
}

protocol CoachService: AnyObject {
    func members() async throws -> [CoachMember]
    func plan(for member: CoachMember) async throws -> MemberPlan
    func log(_ body: AppendBody, for member: CoachMember) async throws -> CoachLogOutcome
}

/// The one place the coach endpoints are named (docs/dev/coach-tv.md).
enum CoachEndpoints {
    static func members(today: String) -> String { "/api/trainer/tv/members?today=" + today }
    static let log = "/api/trainer/member/workouts"
}

enum CoachWorkout {
    static let lbPerKg = 1 / 0.45359237

    /// The member's workout for one set, in the shape docs/dev/coach-tv.md takes. As the web
    /// trainer logs: `w` = kg per cable x 2 (the total, 0 for Echo), in the member's unit; the
    /// per-cable settings ride in the set's and the entry's `vitruvian` (the route keeps `vitruvian`
    /// and drops other unknown set keys, so the web's `vit` is not used here).
    static func payload(_ b: AppendBody, member: CoachMember, routineId: String? = nil, name: String = "Vitruvian", peakKg: Double? = nil) -> [String: Any] {
        let totalKg = ((b.kgPerCable ?? 0) * 2 * 10).rounded() / 10
        let w = member.unit == "lb" ? (totalKg * lbPerKg * 10).rounded() / 10 : totalKg
        var setVit = b.vit.json
        if let p = peakKg { setVit["peakKg"] = (p * 10).rounded() / 10 }
        let row: [String: Any] = ["w": w, "r": b.reps, "done": true, "src": "vitruvian", "vitruvian": setVit]
        var workout: [String: Any] = [
            "id": b.id, "d": b.d, "start": b.start, "end": b.end, "name": name, "note": b.note,
            "entries": [["id": b.exercise, "vitruvian": b.vit.json, "sets": [row]]],
        ]
        if let r = routineId { workout["routineIds"] = [r] }
        return ["memberId": member.id, "workout": workout]
    }
}

final class HTTPCoachService: CoachService {
    let api: TrainingAPI
    let names: [String: String]
    private var plans: [String: MemberPlan] = [:]
    var today: () -> String = {
        let f = DateFormatter(); f.calendar = Calendar(identifier: .gregorian); f.locale = Locale(identifier: "en_US_POSIX")
        f.dateFormat = "yyyy-MM-dd"; return f.string(from: Date())
    }

    init(api: TrainingAPI, names: [String: String]) { self.api = api; self.names = names }

    private static func code(_ data: Data) -> (String, String) {
        let o = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any] ?? [:]
        return (o["code"] as? String ?? "", o["error"] as? String ?? "")
    }

    func members() async throws -> [CoachMember] {
        guard let t = api.tokens.load() else { throw APIError.notPaired }
        var req = URLRequest(url: api.url(CoachEndpoints.members(today: today())))
        req.setValue("Bearer \(t)", forHTTPHeaderField: "Authorization")
        req.setValue("application/json", forHTTPHeaderField: "Accept")
        let data: Data, resp: URLResponse
        do { (data, resp) = try await api.session.data(for: req) } catch { throw APIError.transport(error.localizedDescription) }
        let status = (resp as? HTTPURLResponse)?.statusCode ?? 0
        switch status {
        case 200: break
        case 401: throw APIError.unauthorized
        case 404: throw APIError.forbidden(Self.code(data).0 == "trainers-off" ? "Trainers are off on this server." : "Coach mode isn't on this server yet.")
        case 429: throw APIError.forbidden("Too many requests; try again in a minute.")
        default: throw APIError.http(status, Self.code(data).1)
        }
        let o = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any] ?? [:]
        let (members, plans) = Self.parse(o, names: names)
        self.plans = plans
        return members
    }

    /// Only the id, the first name, the unit, the consent and the plan are read, whatever else comes.
    static func parse(_ o: [String: Any], names: [String: String]) -> ([CoachMember], [String: MemberPlan]) {
        var members: [CoachMember] = []
        var plans: [String: MemberPlan] = [:]
        for m in o["members"] as? [[String: Any]] ?? [] {
            guard let id = m["id"] as? String else { continue }
            let first = (m["firstName"] as? String ?? "").split(separator: " ").first.map(String.init) ?? ""
            members.append(CoachMember(id: id, firstName: first.isEmpty ? "Member" : first, mayLog: (m["canLog"] as? Bool) == true,
                                       unit: (m["unit"] as? String) == "lb" ? "lb" : "kg"))
            var own: [[String: Any]] = []
            for (k, v) in m["exNames"] as? [String: Any] ?? [:] { if let n = v as? String { own.append(["id": k, "n": n]) } }
            let routines = TrainingAPI.parseRoutines(["routines": m["routines"] ?? [], "customEx": own], names: names)
            let recent: [RecentWorkout] = (m["workouts"] as? [[String: Any]] ?? []).compactMap { w in
                guard let wid = w["id"] as? String else { return nil }
                return RecentWorkout(id: wid, date: w["d"] as? String ?? "", name: w["name"] as? String ?? "Workout", sets: (w["sets"] as? NSNumber)?.intValue ?? 0)
            }
            plans[id] = MemberPlan(routines: routines, recent: recent, todayRoutineId: m["todayRoutineId"] as? String)
        }
        return (members, plans)
    }

    func plan(for member: CoachMember) async throws -> MemberPlan {
        if plans[member.id] == nil { _ = try await members() }
        return plans[member.id] ?? MemberPlan(routines: [], recent: [], todayRoutineId: nil)
    }

    func log(_ body: AppendBody, for member: CoachMember) async throws -> CoachLogOutcome {
        guard let t = api.tokens.load() else { throw APIError.notPaired }
        var req = URLRequest(url: api.url(CoachEndpoints.log))
        req.httpMethod = "POST"
        req.setValue("Bearer \(t)", forHTTPHeaderField: "Authorization")
        req.setValue("application/json", forHTTPHeaderField: "Content-Type")
        req.httpBody = try JSONSerialization.data(withJSONObject: CoachWorkout.payload(body, member: member, routineId: body.routineId, name: body.name ?? "Vitruvian", peakKg: body.peakKg))
        let data: Data, resp: URLResponse
        do { (data, resp) = try await api.session.data(for: req) } catch { throw APIError.transport(error.localizedDescription) }
        let status = (resp as? HTTPURLResponse)?.statusCode ?? 0
        let (code, message) = Self.code(data)
        return try Self.outcome(status: status, code: code, message: message, data: data)
    }

    /// docs/dev/coach-tv.md "Errors", as the TV acts on them.
    static func outcome(status: Int, code: String, message: String, data: Data = Data()) throws -> CoachLogOutcome {
        switch (status, code) {
        case (200, _):
            let o = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any] ?? [:]
            return (o["duplicate"] as? Bool) == true ? .alreadySaved : .savedToMember
        case (403, "level"), (403, "self"): return .noConsent
        case (403, "not-shared"): throw APIError.forbidden("The connection with this member ended.")
        case (409, "deleted"): return .refused("The member removed this set from their history; it is not sent again.")
        case (409, "not-synced"): throw APIError.forbidden("The member has never synced; ask them to open MJH Training once.")
        case (400, _), (413, _): return .refused("The server refused the set (\(code.isEmpty ? String(status) : code)): \(message)")
        case (401, _): throw APIError.unauthorized
        case (404, _): throw APIError.forbidden(code == "trainers-off" ? "Trainers are off on this server." : "That member is not connected to you.")
        default: throw APIError.http(status, message)
        }
    }
}

/// Stands in for the server in the tests and previews.
final class FixtureCoachService: CoachService {
    var logged: [(AppendBody, String)] = []
    let fixtureMembers = [
        CoachMember(id: "m-ana", firstName: "Ana", mayLog: true),
        CoachMember(id: "m-ben", firstName: "Ben", mayLog: false),
    ]
    func members() async throws -> [CoachMember] { fixtureMembers }
    func plan(for member: CoachMember) async throws -> MemberPlan {
        let row = RoutineSlot(index: 0, exerciseId: "0861", name: "Cable seated row", sets: 3, reps: 10,
                              vitruvian: VitruvianSettings.clean(["v": 1, "mode": "oldSchool", "kgPerCable": 5, "reps": 10]))
        return MemberPlan(routines: [RoutineLite(id: "r1", name: "Pull", slots: [row])],
                          recent: [RecentWorkout(id: "w1", date: "2026-12-08", name: "Pull", sets: 9)], todayRoutineId: "r1")
    }
    func log(_ body: AppendBody, for member: CoachMember) async throws -> CoachLogOutcome {
        guard member.mayLog else { return .noConsent }
        if logged.contains(where: { $0.0.id == body.id }) { return .alreadySaved }
        logged.append((body, member.id))
        return .savedToMember
    }
}
