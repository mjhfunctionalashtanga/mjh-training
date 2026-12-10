// Vertical TV: the whole app on a TV hung in portrait (docs/dev/mjh-tvos.md, "Vertical TV").
//
// One focusable view covers the screen. tvOS sends it every remote press: moves (clicks and
// swipes) go to VerticalFocus, Select to the highlighted row, Play/Pause to STOP on every screen,
// Menu back (or STOP and leave on the live screen). RemoteRouter in VerticalTV.swift is the table.
// No system button, list or sheet is used here, so nothing can be focused or presented outside
// the rotated canvas; the live screen is drawn inside it too (a fullScreenCover would not turn).
import SwiftUI

enum VScreen: Hashable {
    case home, connect, members, member, routines, history, settings
    /// The live screen's rows (the summary); only a key for its highlight.
    case live
}

@MainActor
final class VerticalNav: ObservableObject {
    @Published private(set) var stack: [VScreen] = [.home]
    @Published var focus: [VScreen: VerticalFocus] = [:]
    @Published var refusal: String? = nil

    var top: VScreen { stack.last ?? .home }
    var atRoot: Bool { stack.count <= 1 }

    func push(_ s: VScreen) { focus[s] = VerticalFocus(); stack.append(s) }
    func pop() { if stack.count > 1 { stack.removeLast() } }
    func popToRoot() { stack = [.home] }
    func index(_ s: VScreen) -> Int { focus[s]?.index ?? 0 }
}

/// Shows its label with no system focus effect: the rows draw their own highlight.
private struct BareButtonStyle: ButtonStyle {
    func makeBody(configuration: Configuration) -> some View { configuration.label }
}

struct VerticalRoot: View {
    @EnvironmentObject var model: AppModel
    @EnvironmentObject var session: SetSession
    @EnvironmentObject var ble: VitruvianBLE
    @StateObject private var nav = VerticalNav()
    @FocusState private var focused: Bool

    /// The live screen: from Start until Done / Back (as the landscape fullScreenCover), and
    /// whenever a set is counting down, loading, running or finished.
    private var live: Bool { model.showLive || session.phase != .idle }
    private var screenKey: VScreen { live ? .live : nav.top }

    var body: some View {
        Button { handle(.select) } label: {
            RotatedCanvas(degrees: model.screen.rotationDegrees ?? -90) { canvas }
        }
        .buttonStyle(BareButtonStyle())
        .focused($focused)
        .onAppear { focused = true }
        .onMoveCommand { d in handle(.move(Self.move(d))) }
        .onPlayPauseCommand { handle(.playPause) }
        // At the root (and not live), Menu is left to tvOS, which leaves the app as on any screen.
        .onExitCommand(perform: (live || !nav.atRoot) ? { handle(.menu) } : nil)
        .onChange(of: ble.status) { _, s in
            if case .connected = s, nav.top == .connect { nav.pop() }
        }
        .onChange(of: nav.top) { old, new in
            if old == .connect { ble.stopScan() }
            if new == .connect && !ble.isConnected { ble.scan() }
        }
        .onChange(of: model.plan) { _, _ in nav.refusal = nil; model.savePlan() }
        .task { if model.settings.coachMode && model.members.isEmpty { await model.loadMembers() } }
    }

    static func move(_ d: MoveCommandDirection) -> RemoteMove {
        switch d {
        case .up: return .up
        case .down: return .down
        case .left: return .left
        case .right: return .right
        @unknown default: return .up
        }
    }

    private func handle(_ command: RemoteCommand) {
        let action = RemoteRouter.action(for: command, setup: model.screen, live: live, atRoot: nav.atRoot)
        switch action {
        case .stop:
            RemoteStop.playPause(session)
        case .stopAndLeave:
            RemoteStop.leave(session)
            model.showLive = false
        case .focus(let m):
            let rows = currentRows
            var f = nav.focus[screenKey] ?? VerticalFocus()
            if case .adjust(let d) = f.handle(m, rows: rows.map(\.kind)), rows.indices.contains(f.index), rows[f.index].enabled {
                rows[f.index].adjust(d)
            }
            nav.focus[screenKey] = f
        case .activate:
            let rows = currentRows
            var f = nav.focus[screenKey] ?? VerticalFocus()
            f.clamp(count: rows.count)
            nav.focus[screenKey] = f
            if rows.indices.contains(f.index), rows[f.index].enabled { rows[f.index].perform() }
        case .back:
            nav.pop()
        case .system:
            break
        }
    }

    // MARK: what is drawn

    @ViewBuilder private var canvas: some View {
        if live {
            liveCanvas
        } else {
            VerticalScreenView(content: content(nav.top), selected: nav.index(nav.top),
                               header: nav.top == .home, connection: nav.top == .home ? connectionLine : nil)
        }
    }

    @ViewBuilder private var liveCanvas: some View {
        switch session.phase {
        case .countdown(let n):
            VerticalCountdownView(n: n, loading: "Loading \(modeTitle(session.plan)) · \(weightTitle(session.plan))")
        case .finished(let reason):
            summary(reason)
        case .idle:
            VerticalScreenView(content: VScreenContent(title: session.message ?? "Stopped", rows: liveRows), selected: nav.index(.live))
        default:
            VerticalLiveView(d: liveData)
        }
    }

    private var currentRows: [VRow] { live ? liveRows : content(nav.top).rows }

    private var connectionLine: String {
        switch ble.status {
        case .connected(let n): return "Connected to \(n)"
        case .connecting: return "Connecting…"
        case .scanning: return "Scanning…"
        case .unavailable(let why): return why
        default: return "Not connected"
        }
    }

    private func content(_ s: VScreen) -> VScreenContent {
        switch s {
        case .home, .live: return homeContent
        case .connect: return connectContent
        case .members: return membersContent
        case .member: return memberContent
        case .routines: return routinesContent
        case .history: return historyContent
        case .settings: return settingsContent
        }
    }

    // MARK: Home

    private var limits: SafetyLimits { model.settings.limits }

    private var homeContent: VScreenContent {
        var c = VScreenContent(title: "MJH Training")
        if let b = model.banner { c.notes.append(b) }
        if let run = model.run {
            c.subtitle = "\(run.routine.name) · \(run.slot.name) · set \(run.setNumber) of \(run.slot.sets)"
        } else {
            c.subtitle = model.exerciseName(model.settings.exerciseId)
        }
        var r: [VRow] = []
        r.append(VRow(id: "connect", title: ble.isConnected ? "Machine" : "Connect", value: ble.connectedName, perform: { nav.push(.connect) }))
        if model.settings.coachMode {
            r.append(VRow(id: "member", title: "Member", value: model.member?.firstName ?? "Pick", perform: { nav.push(.members) }))
        }
        let modes: [SetKind] = ProgramMode.allCases.map { .program($0) } + [.echo(.hard)]
        let modeIndex: Int = { if case .program(let m) = model.plan.kind { return m.rawValue }; return modes.count - 1 }()
        r.append(VRow(id: "mode", title: "Mode", value: modeTitle(model.plan), kind: .adjust, adjust: { d in
            let i = min(max(0, modeIndex + d), modes.count - 1)
            guard i != modeIndex else { return }
            if case .program = modes[i] { model.plan.kind = modes[i] }
            else { model.plan.kind = .echo(.hard); model.plan.progressionKg = 0; if model.plan.reps > 30 { model.plan.reps = 30 } }
        }))
        if case .echo(let level) = model.plan.kind {
            r.append(VRow(id: "level", title: "Echo level", value: level.title, kind: .adjust, adjust: { d in
                if let l = EchoLevel(rawValue: min(max(0, level.rawValue + d), EchoLevel.allCases.count - 1)) { model.plan.kind = .echo(l) }
            }))
            r.append(VRow(id: "ecc", title: "Eccentric", value: "\(model.plan.eccentricPct) %", kind: .adjust, adjust: { d in
                model.plan.eccentricPct = min(150, max(0, model.plan.eccentricPct + 5 * d))
            }))
        } else {
            r.append(VRow(id: "kg", title: "Per cable", value: "\(Fmt.kg(model.plan.perCableKg)) kg", kind: .adjust, adjust: { d in
                model.plan.perCableKg = Safety.adjust(model.plan.perCableKg, by: Double(d) * SafetyLimits.stepKg, limits: limits)
            }))
        }
        r.append(VRow(id: "target", title: "Target", value: model.plan.justLift ? "Just Lift" : "Reps", kind: .adjust, adjust: { _ in
            model.plan.justLift.toggle()
            if model.plan.justLift { model.plan.progressionKg = 0 }
        }))
        if !model.plan.justLift {
            r.append(VRow(id: "reps", title: "Reps", value: "\(model.plan.reps)", kind: .adjust, adjust: { d in
                model.plan.reps = min(model.plan.isEcho ? 30 : 100, max(model.plan.isEcho ? 0 : 1, model.plan.reps + d))
            }))
            if !model.plan.isEcho {
                r.append(VRow(id: "prog", title: "Progression", value: String(format: "%+.1f kg", model.plan.progressionKg), kind: .adjust, adjust: { d in
                    model.plan.progressionKg = min(3, max(-3, ((model.plan.progressionKg + 0.1 * Double(d)) * 10).rounded() / 10))
                }))
            }
        }
        r.append(VRow(id: "start", title: "Start", detail: nav.refusal ?? (ble.isConnected ? nil : "Connect to the machine first."),
                      prominent: true, enabled: ble.isConnected, perform: { nav.refusal = model.start()?.description }))
        if !model.settings.coachMode {
            r.append(VRow(id: "routines", title: "Routines", perform: {
                nav.push(.routines)
                if model.user != nil { Task { model.routines = (try? await model.api.routines(names: model.names)) ?? model.routines } }
            }))
        }
        r.append(VRow(id: "history", title: model.pendingCount > 0 ? "History (\(model.pendingCount) to save)" : "History", perform: { nav.push(.history) }))
        r.append(VRow(id: "settings", title: "Settings", perform: { nav.push(.settings) }))
        c.rows = r
        c.footer = ["Cap \(Fmt.kg(limits.hardCapKg)) kg per cable" + (session.deviceHasRunSet || !ble.isConnected ? "" : " · first set on this machine at most \(Fmt.kg(limits.firstSetCapKg)) kg"),
                    "Play/Pause is STOP on every screen."]
        return c
    }

    // MARK: Connect

    private var connectContent: VScreenContent {
        var c = VScreenContent(title: "Connect")
        c.notes = ["Close Vitruvian's own app on every phone nearby: the machine takes one connection."]
        if case .unavailable(let why) = ble.status { c.notes.append(why) }
        if ble.isConnected {
            c.subtitle = connectionLine
            c.rows = [VRow(id: "disconnect", title: "Disconnect", perform: { ble.disconnect() })]
        } else {
            c.rows = [VRow(id: "scan", title: ble.status == .scanning ? "Scanning…" : "Scan for the machine", prominent: true, perform: { ble.scan() })]
            c.rows += ble.found.map { f in VRow(id: f.id.uuidString, title: f.name, value: "\(f.rssi) dBm", perform: { ble.connect(f.id) }) }
        }
        return c
    }

    // MARK: Coach mode

    private var membersContent: VScreenContent {
        var c = VScreenContent(title: "Members")
        c.rows = model.members.map { m in
            VRow(id: m.id, title: m.firstName, value: m.id == model.member?.id ? "✓" : nil,
                 detail: m.mayLog ? nil : "Sets save to your own history",
                 perform: { Task { await model.choose(m) }; nav.push(.member) })
        }
        if c.rows.isEmpty { c.notes = ["No members yet."] }
        return c
    }

    private var memberContent: VScreenContent {
        guard let m = model.member else { return VScreenContent(title: "Pick a member.") }
        var c = VScreenContent(title: m.firstName)
        c.subtitle = m.mayLog ? "Sets save to \(m.firstName)'s history." : "\(m.firstName) hasn't turned on \"My coach may log my workouts\": sets save to your own history."
        if let p = model.memberPlan {
            c.rows = slotRows(p.routines)
            if c.rows.isEmpty { c.notes = ["No routine with a cable exercise."] }
            if !p.recent.isEmpty { c.footer = ["Recent"] + p.recent.map { "\($0.date) · \($0.name) · \($0.sets) sets" } }
        } else {
            c.notes = ["Loading…"]
        }
        return c
    }

    private var routinesContent: VScreenContent {
        var c = VScreenContent(title: "Routines")
        c.rows = slotRows(model.routines)
        if c.rows.isEmpty { c.notes = [model.user == nil ? "Pair this TV to see your routines." : "No routine with a cable exercise yet."] }
        return c
    }

    private func slotRows(_ routines: [RoutineLite]) -> [VRow] {
        routines.flatMap { r in
            r.slots.enumerated().map { i, s in
                VRow(id: "\(r.id)/\(s.id)", title: s.name, detail: "\(r.name) · \(slotDetail(s))", perform: {
                    model.begin(r, at: i)
                    nav.popToRoot()
                })
            }
        }
    }

    private func slotDetail(_ s: RoutineSlot) -> String {
        var t = "\(s.sets) set\(s.sets == 1 ? "" : "s")"
        if let v = s.vitruvian {
            t += " · " + AppendBody.modeLabel(v)
            if let k = v.kgPerCable { t += " · \(Fmt.kg(k)) kg" }
            t += v.justLift == true ? " · Just Lift" : " · \(v.reps ?? 0) reps"
        } else if let r = s.reps { t += " · \(r) reps" }
        return t
    }

    // MARK: History, Settings

    private var historyContent: VScreenContent {
        var c = VScreenContent(title: "History")
        if model.pendingCount > 0 {
            c.rows.append(VRow(id: "flush", title: "Save \(model.pendingCount) waiting set\(model.pendingCount == 1 ? "" : "s") now", prominent: true,
                               perform: { Task { await model.flush() } }))
        }
        c.rows += model.history.prefix(50).map { row in
            VRow(id: row.id,
                 title: "\(AppendBody.modeLabel(row.result.settings)) · \(row.result.workingReps) reps" + (row.result.settings.kgPerCable.map { " · \(Fmt.kg($0)) kg" } ?? ""),
                 value: historyLabel(row.status),
                 detail: "\(row.result.startedAt.formatted(date: .abbreviated, time: .shortened))" + (row.result.memberName.map { " · \($0)" } ?? "") + " · \(row.result.reason.text)")
        }
        if c.rows.isEmpty { c.notes = ["No sets yet."] }
        return c
    }

    private func historyLabel(_ s: SaveStatus) -> String {
        switch s {
        case .local: return "On this TV"
        case .pending: return "To save"
        case .saved: return "Saved"
        case .savedToCoachInstead: return "Saved (coach)"
        case .nothingToSave: return "–"
        case .failed: return "Not saved"
        }
    }

    private var settingsContent: VScreenContent {
        var c = VScreenContent(title: "Settings")
        var r: [VRow] = []
        r.append(VRow(id: "vertical", title: "Vertical TV", value: "On", detail: "Select to go back to a landscape TV", perform: {
            model.screen.vertical = false
        }))
        r.append(VRow(id: "turn", title: "Rotation", value: model.screen.turn == .left ? "Rotate left" : "Rotate right",
                      detail: "If the picture is upside down, pick the other", kind: .adjust, adjust: { d in
            model.screen.turn = d < 0 ? .left : .right
        }))
        r.append(VRow(id: "cap", title: "Cap per cable", value: "\(Fmt.kg(limits.hardCapKg)) kg", kind: .adjust, adjust: { d in
            model.settings.limits.hardCapKg = min(SafetyLimits.ceilingKg, max(SafetyLimits.minKg, model.settings.limits.hardCapKg + 0.5 * Double(d)))
        }))
        if model.user != nil {
            r.append(VRow(id: "coach", title: "Coach mode", value: model.settings.coachMode ? "On" : "Off", perform: {
                model.settings.coachMode.toggle()
                Task { await model.refreshAccount() }
            }))
        }
        let names = model.names.sorted(by: { $0.value < $1.value })
        let ni = names.firstIndex(where: { $0.key == model.settings.exerciseId }) ?? 0
        r.append(VRow(id: "exercise", title: "Exercise", value: model.exerciseName(model.settings.exerciseId),
                      detail: "For sets outside a routine", kind: .adjust, adjust: { d in
            guard !names.isEmpty else { return }
            model.settings.exerciseId = names[min(max(0, ni + d), names.count - 1)].key
        }))
        c.rows = r
        if let u = model.user {
            c.notes = ["Paired as \(u.name.isEmpty ? "your account" : u.name) on \(model.settings.server)"]
        } else {
            c.notes = ["To pair this TV, turn Vertical TV off: pairing needs the on-screen keyboard."]
        }
        c.footer = ["The first set on a machine is at most \(Fmt.kg(limits.firstSetCapKg)) kg per cable; between sets the weight rises at most \(Fmt.kg(limits.maxStepUpKg)) kg per press.",
                    "The protocol is reverse-engineered and unofficial; Vitruvian does not support it."]
        return c
    }

    // MARK: live

    private func modeTitle(_ p: SetPlan) -> String {
        switch p.kind {
        case .program(let m): return m.title
        case .echo(let l): return "Echo \(l.title)"
        }
    }
    private func weightTitle(_ p: SetPlan) -> String {
        p.isEcho ? "eccentric \(p.eccentricPct) %" : "\(Fmt.kg(p.perCableKg)) kg per cable"
    }

    private var liveData: VLiveData {
        let p = session.plan
        return VLiveData(
            title: "\(modeTitle(p)) · \(weightTitle(p))",
            weight: p.isEcho ? "\(p.eccentricPct) %" : "\(Fmt.kg(p.perCableKg)) kg",
            weightLabel: p.isEcho ? "eccentric" : "per cable",
            phaseLine: session.warmupReps < 3 ? "Warm-up \(session.warmupReps) of 3" : "Working",
            warmup: session.warmupReps < 3,
            reps: session.workingReps,
            target: p.justLift ? "Just Lift" : "of \(p.reps)",
            up: session.stats.upSeconds.map { String(format: "%.1f s", $0) } ?? "–",
            down: session.stats.downSeconds.map { String(format: "%.1f s", $0) } ?? "–",
            peak: "\(Fmt.kg(session.stats.peakPerCableKg)) kg",
            startedAt: session.startedAt,
            percentA: session.scale.percent(session.sample.posA),
            percentB: session.scale.percent(session.sample.posB),
            autoStop: p.justLift && session.autoStopProgress > 0 ? "Ending in \(Int((5 * (1 - session.autoStopProgress)).rounded(.up))) s" : nil)
    }

    private func leaveLive() {
        session.reset()
        model.showLive = false
        nav.focus[.live] = VerticalFocus()
    }

    /// The summary's rows (also Back on the stopped screen), the landscape summary's buttons.
    private var liveRows: [VRow] {
        guard case .finished = session.phase else {
            if session.phase == .idle { return [VRow(id: "back", title: "Back", prominent: true, perform: { leaveLive() })] }
            return []
        }
        var r: [VRow] = []
        if !session.plan.isEcho {
            r.append(VRow(id: "next", title: "Next set", value: "\(Fmt.kg(model.plan.perCableKg)) kg", detail: "Left lowers, right adds 2.5 kg at most", kind: .adjust, adjust: { d in
                if d > 0 { model.stepUpNextSet() } else { model.stepDownNextSet() }
            }))
        }
        if let run = model.run {
            r.append(VRow(id: "advance", title: run.isLastSet ? (run.hasNextSlot ? "Next exercise" : "Finish routine") : "Set \(run.setNumber + 1) of \(run.slot.sets)",
                          prominent: true, perform: {
                let finishing = run.isLastSet && !run.hasNextSlot
                model.advanceRun()
                session.reset()
                nav.focus[.live] = VerticalFocus()
                if finishing { model.showLive = false } else { _ = model.start() }
            }))
        } else {
            r.append(VRow(id: "again", title: "Again", prominent: true, perform: {
                session.reset()
                nav.focus[.live] = VerticalFocus()
                _ = model.start()
            }))
        }
        r.append(VRow(id: "done", title: "Done", perform: { leaveLive() }))
        return r
    }

    private func summary(_ reason: EndReason) -> some View {
        let res = session.lastResult
        var lines = ["Peak \(Fmt.kg(res?.peakKg ?? 0)) kg · \(Fmt.clock((res?.endedAt ?? Date()).timeIntervalSince(res?.startedAt ?? Date())))"]
        if let s = model.history.first(where: { $0.id == res?.id })?.status { lines.append(saveText(s)) }
        var warnings: [String] = []
        if let m = session.message, m != reason.text { warnings.append(m) }
        if reason == .disconnected { warnings.append("Reconnect from Home. Nothing resumes by itself.") }
        return VerticalSummaryView(headline: reason.text, headlineAccent: reason == .targetReached, reps: res?.workingReps ?? 0,
                                   lines: lines, warnings: warnings, rows: liveRows, selected: nav.index(.live))
    }

    private func saveText(_ s: SaveStatus) -> String {
        switch s {
        case .local: return "Kept on this TV (not paired)."
        case .pending(let why): return why == "Saving…" ? "Saving…" : "Not saved yet: \(why)"
        case .saved: return session.lastResult?.memberName.map { "Saved to \($0)'s history." } ?? "Saved to your history."
        case .savedToCoachInstead(let m): return m
        case .nothingToSave: return "No working reps, nothing to save."
        case .failed(let m): return "Not saved: \(m)"
        }
    }
}
