import SwiftUI

struct BigButtonStyle: ButtonStyle {
    var prominent = false
    func makeBody(configuration: Configuration) -> some View {
        BigButtonBody(configuration: configuration, prominent: prominent)
    }
    private struct BigButtonBody: View {
        let configuration: ButtonStyleConfiguration
        let prominent: Bool
        @Environment(\.isFocused) var focused
        var body: some View {
            configuration.label
                .font(.system(size: 36, weight: .semibold))
                .padding(.horizontal, 36).padding(.vertical, 20)
                .background(RoundedRectangle(cornerRadius: 18).fill(focused ? Color.mjh : (prominent ? Color.mjh.opacity(0.55) : Color.white.opacity(0.12))))
                .foregroundColor(.white)
                .scaleEffect(focused ? 1.06 : 1)
                .animation(.easeOut(duration: 0.12), value: focused)
        }
    }
}

struct Chip: View {
    let title: String
    let selected: Bool
    let action: () -> Void
    var body: some View {
        Button(action: action) {
            Text(title).overlay(alignment: .bottom) {
                if selected { Capsule().fill(Color.white).frame(height: 5).offset(y: 12) }
            }
        }
        .buttonStyle(BigButtonStyle(prominent: selected))
    }
}

struct Stepper2: View {
    let label: String
    let value: String
    let minus: () -> Void
    let plus: () -> Void
    var body: some View {
        HStack(spacing: 24) {
            Text(label).font(.system(size: 34)).foregroundColor(.secondary).frame(width: 300, alignment: .leading)
            Button(action: minus) { Image(systemName: "minus").frame(width: 50) }.buttonStyle(BigButtonStyle())
            Text(value).font(.system(size: 56, weight: .bold).monospacedDigit()).frame(minWidth: 260)
            Button(action: plus) { Image(systemName: "plus").frame(width: 50) }.buttonStyle(BigButtonStyle())
        }
    }
}

struct HomeView: View {
    @EnvironmentObject var model: AppModel
    @EnvironmentObject var session: SetSession
    @EnvironmentObject var ble: VitruvianBLE
    @State private var refusal: String? = nil

    private var programMode: ProgramMode? { if case .program(let m) = model.plan.kind { return m }; return nil }
    private var echoLevel: EchoLevel? { if case .echo(let l) = model.plan.kind { return l }; return nil }
    private var limits: SafetyLimits { model.settings.limits }

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 34) {
                header
                if let b = model.banner {
                    Text(b).font(.system(size: 30)).foregroundColor(.mjh)
                }
                if let run = model.run {
                    Text("\(run.routine.name) · \(run.slot.name) · set \(run.setNumber) of \(run.slot.sets)")
                        .font(.system(size: 34, weight: .semibold))
                } else {
                    Text(model.exerciseName(model.settings.exerciseId)).font(.system(size: 34, weight: .semibold))
                }
                modeRow
                if let level = echoLevel {
                    HStack(spacing: 20) {
                        ForEach(EchoLevel.allCases) { l in
                            Chip(title: l.title, selected: l == level) { model.plan.kind = .echo(l) }
                        }
                    }
                    Stepper2(label: "Eccentric", value: "\(model.plan.eccentricPct) %",
                             minus: { model.plan.eccentricPct = max(0, model.plan.eccentricPct - 5) },
                             plus: { model.plan.eccentricPct = min(150, model.plan.eccentricPct + 5) })
                } else {
                    Stepper2(label: "Per cable", value: "\(Fmt.kg(model.plan.perCableKg)) kg",
                             minus: { model.plan.perCableKg = Safety.adjust(model.plan.perCableKg, by: -SafetyLimits.stepKg, limits: limits) },
                             plus: { model.plan.perCableKg = Safety.adjust(model.plan.perCableKg, by: SafetyLimits.stepKg, limits: limits) })
                }
                HStack(spacing: 24) {
                    Chip(title: "Reps", selected: !model.plan.justLift) { model.plan.justLift = false }
                    Chip(title: "Just Lift", selected: model.plan.justLift) { model.plan.justLift = true; model.plan.progressionKg = 0 }
                }
                if !model.plan.justLift {
                    Stepper2(label: "Reps", value: "\(model.plan.reps)",
                             minus: { model.plan.reps = max(model.plan.isEcho ? 0 : 1, model.plan.reps - 1) },
                             plus: { model.plan.reps = min(model.plan.isEcho ? 30 : 100, model.plan.reps + 1) })
                    if !model.plan.isEcho {
                        Stepper2(label: "Progression", value: String(format: "%+.1f kg", model.plan.progressionKg),
                                 minus: { model.plan.progressionKg = max(-3, ((model.plan.progressionKg - 0.1) * 10).rounded() / 10) },
                                 plus: { model.plan.progressionKg = min(3, ((model.plan.progressionKg + 0.1) * 10).rounded() / 10) })
                    }
                }
                Text("Cap \(Fmt.kg(limits.hardCapKg)) kg per cable" + (session.deviceHasRunSet || !ble.isConnected ? "" : " · first set on this machine at most \(Fmt.kg(limits.firstSetCapKg)) kg"))
                    .font(.system(size: 26)).foregroundColor(.secondary)
                if let r = refusal { Text(r).font(.system(size: 32, weight: .semibold)).foregroundColor(.red) }
                Button {
                    refusal = model.start()?.description
                } label: {
                    Label("Start", systemImage: "play.fill").font(.system(size: 48, weight: .bold)).frame(width: 520)
                }
                .buttonStyle(BigButtonStyle(prominent: true))
                .disabled(!ble.isConnected)
                footer
            }
            .padding(60)
        }
        .onChange(of: model.plan) { _, _ in refusal = nil; model.savePlan() }
    }

    private var header: some View {
        HStack(spacing: 30) {
            Image("Logo").resizable().frame(width: 90, height: 90).clipShape(RoundedRectangle(cornerRadius: 18))
            Text("MJH Training").font(.system(size: 52, weight: .bold))
            Spacer()
            NavigationLink { ConnectView() } label: {
                Label(connectTitle, systemImage: ble.isConnected ? "dot.radiowaves.left.and.right" : "antenna.radiowaves.left.and.right")
            }
            .buttonStyle(BigButtonStyle(prominent: !ble.isConnected))
            if model.settings.coachMode {
                NavigationLink { CoachView() } label: { Label(model.member?.firstName ?? "Member", systemImage: "person.2") }
                    .buttonStyle(BigButtonStyle())
            }
        }
    }

    private var connectTitle: String {
        switch ble.status {
        case .connected(let n): return n
        case .connecting: return "Connecting…"
        case .scanning: return "Scanning…"
        default: return "Connect"
        }
    }

    private var modeRow: some View {
        HStack(spacing: 18) {
            ForEach(ProgramMode.allCases) { m in
                Chip(title: m == .eccentricOnly ? "Eccentric" : m.title, selected: programMode == m) {
                    model.plan.kind = .program(m)
                }
            }
            Chip(title: "Echo", selected: echoLevel != nil) {
                if echoLevel == nil { model.plan.kind = .echo(.hard); model.plan.progressionKg = 0; if model.plan.reps > 30 { model.plan.reps = 30 } }
            }
        }
    }

    private var footer: some View {
        HStack(spacing: 24) {
            if !model.settings.coachMode {
                NavigationLink { RoutinesView() } label: { Label("Routines", systemImage: "list.bullet") }.buttonStyle(BigButtonStyle())
            }
            NavigationLink { HistoryView() } label: {
                Label(model.pendingCount > 0 ? "History (\(model.pendingCount) to save)" : "History", systemImage: "clock")
            }.buttonStyle(BigButtonStyle())
            NavigationLink { SettingsView() } label: { Label("Settings", systemImage: "gearshape") }.buttonStyle(BigButtonStyle())
        }
    }
}
