// The app's state: the machine, the set, the settings, the history and the account.
import Foundation
import SwiftUI

struct RoutineRun: Equatable {
    var routine: RoutineLite
    var slotIndex: Int
    var setNumber: Int
    var slot: RoutineSlot { routine.slots[slotIndex] }
    var isLastSet: Bool { setNumber >= slot.sets }
    var hasNextSlot: Bool { slotIndex + 1 < routine.slots.count }
}

@MainActor
final class AppModel: ObservableObject, SetSaver {
    let ble: VitruvianBLE
    let session: SetSession
    let store: LocalStore
    let api: TrainingAPI
    let names: [String: String]
    var coach: CoachService

    @Published var settings: TVSettings {
        didSet {
            store.settings = settings
            session.limits = settings.limits
            api.base = URL(string: settings.server) ?? api.base
        }
    }
    @Published var plan: SetPlan
    /// Vertical TV, off by default (docs/dev/mjh-tvos.md).
    @Published var screen: ScreenSetup {
        didSet { store.screen = screen }
    }
    @Published private(set) var history: [HistoryRow]
    @Published private(set) var pendingCount: Int
    @Published var user: PairedUser?
    @Published var routines: [RoutineLite] = []
    @Published var members: [CoachMember] = []
    @Published var member: CoachMember? = nil
    @Published var memberPlan: MemberPlan? = nil
    @Published var run: RoutineRun? = nil
    @Published var banner: String? = nil
    @Published var showLive = false

    init(store: LocalStore = LocalStore(), tokens: TokenStore = KeychainTokenStore(), coach: CoachService? = nil) {
        self.store = store
        let s = store.settings
        self.settings = s
        self.plan = s.plan.plan
        self.screen = store.screen
        self.history = store.history
        self.pendingCount = store.pending.count
        self.user = store.pairedUser
        let ble = VitruvianBLE()
        self.ble = ble
        let api = TrainingAPI(base: URL(string: s.server) ?? URL(string: "https://training.mjh.yoga")!, tokens: tokens)
        self.api = api
        self.names = Self.loadNames()
        self.coach = coach ?? HTTPCoachService(api: api, names: Self.loadNames())
        self.session = SetSession(link: ble, limits: s.limits, devicesWithSets: store.devicesWithSets)
        session.exerciseId = s.exerciseId
        ble.onReady = { [weak self] in
            Task { @MainActor in
                do { try await self?.session.sendInit() }
                catch { self?.banner = "The machine did not take the init command: \(error)" }
            }
        }
        session.onFinished = { [weak self] r in self?.record(r) }
        session.onDevicesChanged = { [weak self] d in self?.store.devicesWithSets = d }
    }

    static func loadNames() -> [String: String] {
        guard let url = Bundle.main.url(forResource: "cable-exercises", withExtension: "json"),
              let d = try? Data(contentsOf: url),
              let o = try? JSONSerialization.jsonObject(with: d) as? [String: String] else { return ["0861": "cable seated row"] }
        return o
    }

    func exerciseName(_ id: String) -> String { ExerciseNames.title(names[id] ?? "Exercise \(id)") }

    // MARK: sets

    func savePlan() { settings.plan = StoredPlan(settings: VitruvianSettings(plan: plan)) }

    @discardableResult
    func start() -> SafetyRefusal? {
        savePlan()
        session.exerciseId = run?.slot.exerciseId ?? settings.exerciseId
        session.memberId = settings.coachMode ? member?.id : nil
        session.memberName = settings.coachMode ? member?.firstName : nil
        let r = session.start(plan)
        if r == nil { showLive = true }
        return r
    }

    /// The live screen's +: the next set, at most +2.5 kg.
    func stepUpNextSet() {
        plan.perCableKg = Safety.stepUp(from: plan.perCableKg, requested: plan.perCableKg + settings.limits.maxStepUpKg,
                                        limits: settings.limits, deviceHasRunSet: session.deviceHasRunSet)
        savePlan()
    }

    func stepDownNextSet() {
        plan.perCableKg = Safety.adjust(plan.perCableKg, by: -SafetyLimits.stepKg, limits: settings.limits)
        savePlan()
    }

    /// After a set in a routine: the next set, or the next exercise with its stored settings.
    func advanceRun() {
        guard var r = run else { return }
        if !r.isLastSet { r.setNumber += 1 }
        else if r.hasNextSlot { r.slotIndex += 1; r.setNumber = 1; apply(r.slot) }
        else { run = nil; banner = "Routine done."; return }
        run = r
    }

    func begin(_ routine: RoutineLite, at index: Int = 0) {
        guard routine.slots.indices.contains(index) else { return }
        run = RoutineRun(routine: routine, slotIndex: index, setNumber: 1)
        apply(routine.slots[index])
    }

    private func apply(_ slot: RoutineSlot) {
        if let v = slot.vitruvian { plan = v.plan(base: plan) }
        else if let reps = slot.reps, reps >= 1, reps <= 30 { plan.reps = reps; plan.justLift = false }
        // The caps still apply: a stored weight over the cap is brought down to it, and said so.
        if !plan.isEcho {
            let cap = session.deviceHasRunSet ? settings.limits.hardCapKg : min(settings.limits.hardCapKg, settings.limits.firstSetCapKg)
            if plan.perCableKg > cap {
                banner = "\(slot.name): \(Fmt.kg(plan.perCableKg)) kg per cable is over the cap here, so it starts at \(Fmt.kg(cap)) kg."
                plan.perCableKg = cap
            }
        }
        savePlan()
    }

    private func record(_ r: SetResult) {
        var status: SaveStatus
        if var body = AppendBody(result: r) {
            body.routineId = run?.routine.id
            body.name = run?.routine.name
            if api.isPaired {
                let target: SaveTarget = r.memberId.flatMap { id in member.flatMap { $0.id == id ? SaveTarget.member($0) : nil } } ?? .own
                var p = store.pending
                p.append(PendingSave(body: body, target: target))
                store.pending = p
                pendingCount = p.count
                status = .pending("Saving…")
            } else {
                status = .local
            }
        } else {
            status = .nothingToSave
        }
        var h = history
        h.insert(HistoryRow(result: r, status: status), at: 0)
        history = Array(h.prefix(LocalStore.historyCap))
        store.history = history
        Task { await flush() }
    }

    func flush() async {
        let pending = store.pending
        guard !pending.isEmpty, api.isPaired else { return }
        let (left, done) = await SaveQueue.flush(pending, saver: self)
        // Saves queued while this ran are kept.
        let tried = Set(pending.map(\.id))
        store.pending = left + store.pending.filter { !tried.contains($0.id) }
        pendingCount = store.pending.count
        history = history.map { row in
            guard let s = done[row.id] else { return row }
            var r = row; r.status = s; return r
        }
        store.history = history
        if let note = done.values.compactMap({ if case .savedToCoachInstead(let m) = $0 { return m }; return nil }).first { banner = note }
    }

    func appendOwn(_ body: AppendBody) async throws -> AppendOutcome { try await api.append(body) }
    func appendForMember(_ body: AppendBody, member: CoachMember) async throws -> CoachLogOutcome { try await coach.log(body, for: member) }

    // MARK: account

    func pair(server: String, code: String) async -> String? {
        settings.server = server
        do {
            let u = try await api.pair(code: code)
            user = u
            store.pairedUser = u
            await refreshAccount()
            return nil
        } catch {
            return (error as? APIError)?.description ?? error.localizedDescription
        }
    }

    func unpair() {
        api.unpair()
        user = nil
        store.pairedUser = nil
        routines = []; members = []; member = nil; memberPlan = nil
    }

    /// On launch and on return: renew the token, read the routines, send what is waiting.
    func refreshAccount() async {
        guard api.isPaired else { return }
        do {
            let u = try await api.me()
            user = u
            store.pairedUser = u
        } catch APIError.unauthorized {
            banner = APIError.unauthorized.description
            return
        } catch {}
        if settings.coachMode {
            await loadMembers()
        } else {
            routines = (try? await api.routines(names: names)) ?? routines
        }
        await flush()
    }

    func loadMembers() async {
        do { members = try await coach.members() }
        catch { banner = (error as? APIError)?.description ?? error.localizedDescription }
    }

    func choose(_ m: CoachMember) async {
        member = m
        memberPlan = nil
        do { memberPlan = try await coach.plan(for: m) }
        catch { banner = (error as? APIError)?.description ?? error.localizedDescription }
    }
}
