// What the TV keeps on itself: the settings, the last plan, the machines it has run a set on, the
// set history and the sets still to save. tvOS has no durable file storage for an app and caps
// UserDefaults at about 500 KB, so both lists are capped.
import Foundation

struct TVSettings: Codable, Equatable {
    var limits = SafetyLimits()
    var plan = StoredPlan()
    var server = "https://training.mjh.yoga"
    var exerciseId = "0861"
    var coachMode = false
}

/// SetPlan as stored (SetKind is not Codable on its own).
struct StoredPlan: Codable, Equatable {
    var settings = VitruvianSettings(plan: .default)
    var plan: SetPlan { settings.plan(base: .default) }
}

enum SaveTarget: Codable, Equatable {
    case own
    case member(CoachMember)
}

struct PendingSave: Codable, Equatable, Identifiable {
    var id: String { body.id }
    var body: AppendBody
    var target: SaveTarget
    var lastError: String?
}

enum SaveStatus: Codable, Equatable {
    case local            // not paired: kept on the TV only
    case pending(String)  // waiting to be saved (the reason)
    case saved
    case savedToCoachInstead(String) // member had not consented; saved to the coach's account
    case nothingToSave    // no working rep
    case failed(String)   // refused for good (the member removed it, or a bug); not sent again
}

struct HistoryRow: Codable, Equatable, Identifiable {
    var id: String { result.id }
    var result: SetResult
    var status: SaveStatus
}

final class LocalStore {
    static let historyCap = 200
    static let pendingCap = 100
    let defaults: UserDefaults
    init(defaults: UserDefaults = .standard) { self.defaults = defaults }

    private func load<T: Decodable>(_ key: String, _ fallback: T) -> T {
        guard let d = defaults.data(forKey: key), let v = try? JSONDecoder().decode(T.self, from: d) else { return fallback }
        return v
    }
    private func save<T: Encodable>(_ key: String, _ v: T) {
        if let d = try? JSONEncoder().encode(v) { defaults.set(d, forKey: key) }
    }

    var settings: TVSettings {
        get { load("mjhtv.settings", TVSettings()) }
        set { save("mjhtv.settings", newValue) }
    }
    var devicesWithSets: Set<String> {
        get { Set(load("mjhtv.devices", [String]())) }
        set { save("mjhtv.devices", Array(newValue).sorted()) }
    }
    var history: [HistoryRow] {
        get { load("mjhtv.history", [HistoryRow]()) }
        set { save("mjhtv.history", Array(newValue.prefix(Self.historyCap))) }
    }
    var pending: [PendingSave] {
        get { load("mjhtv.pending", [PendingSave]()) }
        set { save("mjhtv.pending", Array(newValue.suffix(Self.pendingCap))) }
    }
    /// Vertical TV (VerticalTV.swift): its own keys, so it survives a restart (Single App Mode
    /// wakes straight into it) and older saved settings are untouched.
    var screen: ScreenSetup {
        get { ScreenSetup(defaults: defaults) }
        set { newValue.save(to: defaults) }
    }
    var pairedUser: PairedUser? {
        get { load("mjhtv.user", PairedUser?.none) }
        set { save("mjhtv.user", newValue) }
    }
}

/// The two ways a set is saved, for the queue (TrainingAPI and CoachService behind it).
protocol SetSaver: AnyObject {
    func appendOwn(_ body: AppendBody) async throws -> AppendOutcome
    func appendForMember(_ body: AppendBody, member: CoachMember) async throws -> CoachLogOutcome
}

enum SaveQueue {
    /// Tries every pending save once, oldest first. A save that fails stays queued with its reason;
    /// one that the server already has counts as saved (the id makes the append idempotent).
    static func flush(_ pending: [PendingSave], saver: SetSaver) async -> (left: [PendingSave], done: [String: SaveStatus]) {
        var left: [PendingSave] = []
        var done: [String: SaveStatus] = [:]
        for var p in pending {
            do {
                switch p.target {
                case .own:
                    _ = try await saver.appendOwn(p.body)
                    done[p.id] = .saved
                case .member(let m):
                    switch try await saver.appendForMember(p.body, member: m) {
                    case .savedToMember, .alreadySaved:
                        done[p.id] = .saved
                    case .refused(let why):
                        done[p.id] = .failed(why)
                    case .noConsent:
                        _ = try await saver.appendOwn(p.body)
                        done[p.id] = .savedToCoachInstead("\(m.firstName) hasn't turned on \"My coach may log my workouts\", so this set is in your own history.")
                    }
                }
            } catch {
                p.lastError = (error as? APIError)?.description ?? error.localizedDescription
                left.append(p)
                done[p.id] = .pending(p.lastError ?? "")
            }
        }
        return (left, done)
    }
}
