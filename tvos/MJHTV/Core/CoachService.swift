// Coach mode: the TV is paired as the coach, picks a member (first name only), shows that member's
// routines and recent workouts, runs their cable exercises with each slot's stored `vitruvian`
// settings, and saves a finished set into the member's history, only when the member turned on
// "My coach may log my workouts". Without that consent the set goes to the coach's own account
// and the TV says so.
//
// The server side is being built separately (docs/dev/coach-tv.md on its branch). Everything the
// TV needs from it is this protocol; HTTPCoachService holds the paths in one place, and
// FixtureCoachService stands in until they land. The TV shows no measurements, photos, notes or
// e-mails: none of those are in these types, so none can reach the screen.
import Foundation

struct CoachMember: Equatable, Identifiable, Codable {
    var id: String
    var firstName: String
    /// "My coach may log my workouts".
    var mayLog: Bool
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
}

enum CoachLogOutcome: Equatable {
    case savedToMember
    case alreadySaved
    /// 403: no consent. The caller saves to the coach's own account instead.
    case noConsent
}

protocol CoachService: AnyObject {
    func members() async throws -> [CoachMember]
    func plan(for member: CoachMember) async throws -> MemberPlan
    func log(_ body: AppendBody, for member: CoachMember) async throws -> CoachLogOutcome
}

/// The one place the coach endpoints are named. UNVERIFIED until docs/dev/coach-tv.md lands:
/// check these three against it and change them here only.
enum CoachEndpoints {
    static let members = "/api/trainer/tv/members"
    static func plan(_ id: String) -> String { "/api/trainer/tv/member?id=" + (id.addingPercentEncoding(withAllowedCharacters: .urlQueryAllowed) ?? id) }
    static let log = "/api/trainer/member/workouts"
}

final class HTTPCoachService: CoachService {
    let api: TrainingAPI
    let names: [String: String]
    init(api: TrainingAPI, names: [String: String]) { self.api = api; self.names = names }

    private func get(_ path: String) async throws -> [String: Any] {
        guard let t = api.tokens.load() else { throw APIError.notPaired }
        var req = URLRequest(url: api.url(path))
        req.setValue("Bearer \(t)", forHTTPHeaderField: "Authorization")
        req.setValue("application/json", forHTTPHeaderField: "Accept")
        let (data, resp) = try await api.session.data(for: req)
        let status = (resp as? HTTPURLResponse)?.statusCode ?? 0
        if status == 404 { throw APIError.forbidden("Coach mode isn't on this server yet.") }
        if status == 401 { throw APIError.unauthorized }
        if status == 403 { throw APIError.forbidden("This account is not a coach on the server.") }
        guard status == 200 else { throw APIError.http(status, "") }
        return (try? JSONSerialization.jsonObject(with: data)) as? [String: Any] ?? [:]
    }

    func members() async throws -> [CoachMember] {
        let o = try await get(CoachEndpoints.members)
        return Self.parseMembers(o)
    }

    /// Only the id, the first name and the consent flag are read, whatever else comes.
    static func parseMembers(_ o: [String: Any]) -> [CoachMember] {
        (o["members"] as? [[String: Any]] ?? []).compactMap { m in
            guard let id = m["id"] as? String else { return nil }
            let first = (m["firstName"] as? String ?? m["name"] as? String ?? "").split(separator: " ").first.map(String.init) ?? ""
            return CoachMember(id: id, firstName: first.isEmpty ? "Member" : first, mayLog: (m["mayLog"] as? Bool) == true)
        }
    }

    func plan(for member: CoachMember) async throws -> MemberPlan {
        let o = try await get(CoachEndpoints.plan(member.id))
        let routines = TrainingAPI.parseRoutines(["routines": o["routines"] ?? [], "customEx": o["customEx"] ?? []], names: names)
        let recent: [RecentWorkout] = (o["recent"] as? [[String: Any]] ?? []).compactMap { w in
            guard let id = w["id"] as? String else { return nil }
            return RecentWorkout(id: id, date: w["d"] as? String ?? "", name: w["name"] as? String ?? "Workout", sets: (w["sets"] as? NSNumber)?.intValue ?? 0)
        }
        return MemberPlan(routines: routines, recent: recent)
    }

    func log(_ body: AppendBody, for member: CoachMember) async throws -> CoachLogOutcome {
        guard let t = api.tokens.load() else { throw APIError.notPaired }
        var req = URLRequest(url: api.url(CoachEndpoints.log))
        req.httpMethod = "POST"
        req.setValue("Bearer \(t)", forHTTPHeaderField: "Authorization")
        req.setValue("application/json", forHTTPHeaderField: "Content-Type")
        var payload = try JSONSerialization.jsonObject(with: JSONEncoder().encode(body)) as? [String: Any] ?? [:]
        payload["member"] = member.id
        req.httpBody = try JSONSerialization.data(withJSONObject: payload)
        let (data, resp) = try await api.session.data(for: req)
        let status = (resp as? HTTPURLResponse)?.statusCode ?? 0
        let o = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any] ?? [:]
        switch status {
        case 200: return (o["added"] as? Bool) == false ? .alreadySaved : .savedToMember
        case 403: return .noConsent
        case 401: throw APIError.unauthorized
        case 404: throw APIError.notOnServer
        default: throw APIError.http(status, o["error"] as? String ?? "")
        }
    }
}

/// Stands in for the server until the coach endpoints land (and in the tests and previews).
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
                          recent: [RecentWorkout(id: "w1", date: "2026-12-08", name: "Pull", sets: 9)])
    }
    func log(_ body: AppendBody, for member: CoachMember) async throws -> CoachLogOutcome {
        guard member.mayLog else { return .noConsent }
        if logged.contains(where: { $0.0.id == body.id }) { return .alreadySaved }
        logged.append((body, member.id))
        return .savedToMember
    }
}
