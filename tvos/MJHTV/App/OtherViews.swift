import SwiftUI

struct ConnectView: View {
    @EnvironmentObject var ble: VitruvianBLE
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        VStack(alignment: .leading, spacing: 30) {
            Text("Connect").font(.system(size: 60, weight: .bold))
            Text("Close Vitruvian's own app on every phone nearby: the machine takes one connection.")
                .font(.system(size: 30)).foregroundColor(.secondary)
            switch ble.status {
            case .unavailable(let why): Text(why).font(.system(size: 34)).foregroundColor(.red)
            case .connected(let n):
                Text("Connected to \(n)").font(.system(size: 40, weight: .semibold)).foregroundColor(.mjh)
                if let m = ble.maxWriteLength { Text("Largest write: \(m) bytes").font(.system(size: 26)).foregroundColor(.secondary) }
                Button("Disconnect") { ble.disconnect() }.buttonStyle(BigButtonStyle())
            default: EmptyView()
            }
            if !ble.isConnected {
                Button(ble.status == .scanning ? "Scanning…" : "Scan for the machine") { ble.scan() }
                    .buttonStyle(BigButtonStyle(prominent: true))
                ForEach(ble.found) { f in
                    Button { ble.connect(f.id) } label: {
                        HStack { Text(f.name); Spacer(); Text("\(f.rssi) dBm").foregroundColor(.secondary) }.frame(width: 900)
                    }
                    .buttonStyle(BigButtonStyle())
                }
            }
            Spacer()
        }
        .padding(60)
        .onAppear { if !ble.isConnected { ble.scan() } }
        .onDisappear { ble.stopScan() }
        .onChange(of: ble.status) { _, s in if case .connected = s { dismiss() } }
    }
}

struct SettingsView: View {
    @EnvironmentObject var model: AppModel
    @State private var server = ""
    @State private var code = ""
    @State private var pairError: String? = nil
    @State private var busy = false

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 30) {
                Text("Settings").font(.system(size: 60, weight: .bold))
                Stepper2(label: "Cap per cable", value: "\(Fmt.kg(model.settings.limits.hardCapKg)) kg",
                         minus: { model.settings.limits.hardCapKg = max(SafetyLimits.minKg, model.settings.limits.hardCapKg - 0.5) },
                         plus: { model.settings.limits.hardCapKg = min(SafetyLimits.ceilingKg, model.settings.limits.hardCapKg + 0.5) })
                Text("The first set on a machine is at most \(Fmt.kg(model.settings.limits.firstSetCapKg)) kg per cable; between sets the weight rises at most \(Fmt.kg(model.settings.limits.maxStepUpKg)) kg per press.")
                    .font(.system(size: 26)).foregroundColor(.secondary)
                Divider()
                Text("Screen").font(.system(size: 44, weight: .bold))
                HStack(spacing: 24) {
                    Chip(title: "Vertical TV", selected: model.screen.vertical) { model.screen.vertical.toggle() }
                    Chip(title: "Rotate left", selected: model.screen.turn == .left) { model.screen.turn = .left }
                    Chip(title: "Rotate right", selected: model.screen.turn == .right) { model.screen.turn = .right }
                }
                Text("For a TV hung on its side. Rotate left for a TV turned clockwise, rotate right for one turned counter-clockwise; if the picture comes out upside down, pick the other. Pair before turning it on: pairing needs the keyboard.")
                    .font(.system(size: 26)).foregroundColor(.secondary)
                Divider()
                Text("Account").font(.system(size: 44, weight: .bold))
                if let u = model.user {
                    Text("Paired as \(u.name.isEmpty ? "your account" : u.name) on \(model.settings.server)").font(.system(size: 32))
                    HStack(spacing: 24) {
                        Chip(title: "Coach mode", selected: model.settings.coachMode) {
                            model.settings.coachMode.toggle()
                            Task { await model.refreshAccount() }
                        }
                        Button("Unpair") { model.unpair() }.buttonStyle(BigButtonStyle())
                    }
                } else {
                    Text("Pair to save sets to your history. Without pairing, sets stay on this TV.")
                        .font(.system(size: 30)).foregroundColor(.secondary)
                    Text("On the web, signed in: Settings → Account → Pair the mobile app. Type the code here.")
                        .font(.system(size: 30)).foregroundColor(.secondary)
                    TextField("Server", text: $server).font(.system(size: 34)).frame(width: 900)
                    TextField("Pairing code", text: $code).font(.system(size: 34)).frame(width: 500)
                        .textInputAutocapitalization(.characters).autocorrectionDisabled()
                    Button(busy ? "Pairing…" : "Pair") {
                        busy = true
                        Task {
                            pairError = await model.pair(server: server, code: code)
                            busy = false
                        }
                    }
                    .buttonStyle(BigButtonStyle(prominent: true)).disabled(busy || code.isEmpty)
                    if let e = pairError { Text(e).font(.system(size: 30)).foregroundColor(.red) }
                }
                Divider()
                Text("Exercise for sets outside a routine").font(.system(size: 34, weight: .semibold))
                ScrollView(.horizontal) {
                    LazyHStack(spacing: 20) {
                        ForEach(model.names.sorted(by: { $0.value < $1.value }), id: \.key) { id, name in
                            Chip(title: ExerciseNames.title(name), selected: id == model.settings.exerciseId) { model.settings.exerciseId = id }
                        }
                    }.padding(20)
                }
                Divider()
                Text("The protocol is reverse-engineered and unofficial; Vitruvian does not support it.")
                    .font(.system(size: 24)).foregroundColor(.secondary)
            }
            .padding(60)
        }
        .onAppear { server = model.settings.server }
    }
}

struct HistoryView: View {
    @EnvironmentObject var model: AppModel
    var body: some View {
        List {
            if model.pendingCount > 0 {
                Button("Save \(model.pendingCount) waiting set\(model.pendingCount == 1 ? "" : "s") now") { Task { await model.flush() } }
            }
            ForEach(model.history) { row in
                HStack {
                    VStack(alignment: .leading, spacing: 6) {
                        Text("\(AppendBody.modeLabel(row.result.settings)) · \(row.result.workingReps) reps" +
                             (row.result.settings.kgPerCable.map { " · \(Fmt.kg($0)) kg" } ?? ""))
                            .font(.system(size: 32, weight: .semibold))
                        Text("\(row.result.startedAt.formatted(date: .abbreviated, time: .shortened))" +
                             (row.result.memberName.map { " · \($0)" } ?? "") + " · \(row.result.reason.text)")
                            .font(.system(size: 24)).foregroundColor(.secondary)
                    }
                    Spacer()
                    Text(label(row.status)).font(.system(size: 24)).foregroundColor(.secondary)
                }
            }
        }
        .navigationTitle("History")
    }
    private func label(_ s: SaveStatus) -> String {
        switch s {
        case .local: return "On this TV"
        case .pending: return "To save"
        case .saved: return "Saved"
        case .savedToCoachInstead: return "Saved (coach)"
        case .nothingToSave: return "–"
        case .failed: return "Not saved"
        }
    }
}

struct RoutinesView: View {
    @EnvironmentObject var model: AppModel
    @Environment(\.dismiss) private var dismiss
    var body: some View {
        RoutineList(routines: model.routines, empty: model.user == nil ? "Pair this TV to see your routines." : "No routine with a cable exercise yet.") { r, i in
            model.begin(r, at: i)
            dismiss()
        }
        .task { if model.user != nil { model.routines = (try? await model.api.routines(names: model.names)) ?? model.routines } }
        .navigationTitle("Routines")
    }
}

struct RoutineList: View {
    let routines: [RoutineLite]
    let empty: String
    let pick: (RoutineLite, Int) -> Void
    var body: some View {
        List {
            if routines.isEmpty { Text(empty).foregroundColor(.secondary) }
            ForEach(routines) { r in
                Section(r.name) {
                    ForEach(Array(r.slots.enumerated()), id: \.element.id) { i, s in
                        Button { pick(r, i) } label: {
                            HStack {
                                Text(s.name).font(.system(size: 32, weight: .semibold))
                                Spacer()
                                Text(slotDetail(s)).foregroundColor(.secondary)
                            }
                        }
                    }
                }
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
}

/// Coach mode: first names only, then that member's routines and recent workouts.
struct CoachView: View {
    @EnvironmentObject var model: AppModel
    @Environment(\.dismiss) private var dismiss
    var body: some View {
        HStack(alignment: .top, spacing: 40) {
            List {
                Section("Members") {
                    ForEach(model.members) { m in
                        Button { Task { await model.choose(m) } } label: {
                            HStack {
                                Text(m.firstName).font(.system(size: 34, weight: m.id == model.member?.id ? .bold : .regular))
                                Spacer()
                                if !m.mayLog { Image(systemName: "lock").foregroundColor(.secondary) }
                            }
                        }
                    }
                }
            }
            .frame(width: 520)
            VStack(alignment: .leading, spacing: 20) {
                if let m = model.member {
                    Text(m.firstName).font(.system(size: 56, weight: .bold))
                    Text(m.mayLog ? "Sets save to \(m.firstName)'s history." : "\(m.firstName) hasn't turned on \"My coach may log my workouts\": sets save to your own history.")
                        .font(.system(size: 28)).foregroundColor(m.mayLog ? .secondary : .mjh)
                    if let p = model.memberPlan {
                        RoutineList(routines: p.routines, empty: "No routine with a cable exercise.") { r, i in
                            model.begin(r, at: i)
                            dismiss()
                        }
                        if !p.recent.isEmpty {
                            Text("Recent").font(.system(size: 34, weight: .semibold))
                            ForEach(p.recent) { w in
                                Text("\(w.date) · \(w.name) · \(w.sets) sets").font(.system(size: 28)).foregroundColor(.secondary)
                            }
                        }
                    } else {
                        ProgressView()
                    }
                } else {
                    Text("Pick a member.").font(.system(size: 40)).foregroundColor(.secondary)
                }
            }
        }
        .padding(40)
        .task { if model.members.isEmpty { await model.loadMembers() } }
    }
}
