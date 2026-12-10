// The live screen, read from across the room. Siri Remote: Play/Pause = STOP at any time;
// Menu/Back = STOP and leave.
import SwiftUI

struct RangeBar: View {
    let label: String
    let percent: Double
    let range: (Double, Double)?
    var body: some View {
        VStack(spacing: 14) {
            GeometryReader { g in
                ZStack(alignment: .bottom) {
                    RoundedRectangle(cornerRadius: 16).fill(Color.white.opacity(0.1))
                    if let r = range {
                        Rectangle().fill(Color.mjh.opacity(0.25))
                            .frame(height: max(4, g.size.height * CGFloat(max(0, r.1 - r.0)) / 100))
                            .offset(y: -g.size.height * CGFloat(r.0) / 100)
                    }
                    RoundedRectangle(cornerRadius: 16).fill(Color.mjh)
                        .frame(height: g.size.height * CGFloat(percent) / 100)
                }
            }
            .frame(width: 120)
            Text(label).font(.system(size: 40, weight: .bold))
            Text("\(Int(percent.rounded())) %").font(.system(size: 34).monospacedDigit()).foregroundColor(.secondary)
        }
    }
}

struct LiveView: View {
    @EnvironmentObject var model: AppModel
    @EnvironmentObject var session: SetSession
    @Environment(\.dismiss) private var dismiss
    @FocusState private var focused: Bool

    private var target: String {
        if session.plan.justLift { return "Just Lift" }
        return "of \(session.plan.reps)"
    }

    var body: some View {
        ZStack {
            Color.black.ignoresSafeArea()
            switch session.phase {
            case .countdown(let n):
                countdown(n)
            case .finished(let reason):
                summary(reason)
            case .idle:
                VStack(spacing: 40) {
                    Text(session.message ?? "Stopped").font(.system(size: 50, weight: .bold))
                    Button { dismiss() } label: { Text("Back") }.buttonStyle(BigButtonStyle(prominent: true))
                }
            default:
                live
            }
        }
        .focusable(true)
        .focused($focused)
        .onAppear { focused = true }
        .onPlayPauseCommand {
            if case .countdown = session.phase { session.cancelCountdown() }
            session.stop(.userStop)
        }
        .onExitCommand {
            session.stop(.leftScreen)
            session.reset()
            dismiss()
        }
    }

    private func countdown(_ n: Int) -> some View {
        VStack(spacing: 40) {
            Text("\(n)").font(.system(size: 400, weight: .heavy).monospacedDigit()).foregroundColor(.mjh)
            Text("Loading \(modeTitle) · \(weightTitle)").font(.system(size: 44, weight: .semibold))
            Text("Play/Pause or Menu cancels").font(.system(size: 32)).foregroundColor(.secondary)
        }
    }

    private var modeTitle: String {
        switch session.plan.kind {
        case .program(let m): return m.title
        case .echo(let l): return "Echo \(l.title)"
        }
    }
    private var weightTitle: String {
        session.plan.isEcho ? "eccentric \(session.plan.eccentricPct) %" : "\(Fmt.kg(session.plan.perCableKg)) kg per cable"
    }

    private var live: some View {
        HStack(alignment: .center, spacing: 70) {
            RangeBar(label: "A", percent: session.scale.percent(session.sample.posA), range: session.rangeA)
            VStack(spacing: 18) {
                Text("\(modeTitle) · \(weightTitle)").font(.system(size: 40, weight: .semibold)).foregroundColor(.secondary)
                Text(session.warmupReps < 3 ? "Warm-up \(session.warmupReps) of 3" : "Working")
                    .font(.system(size: 50, weight: .bold)).foregroundColor(session.warmupReps < 3 ? .secondary : .mjh)
                Text("\(session.workingReps)")
                    .font(.system(size: 380, weight: .heavy).monospacedDigit())
                    .minimumScaleFactor(0.5).lineLimit(1)
                Text(target).font(.system(size: 54, weight: .semibold))
                HStack(spacing: 60) {
                    stat("Up", session.stats.upSeconds.map { String(format: "%.1f s", $0) } ?? "–")
                    stat("Down", session.stats.downSeconds.map { String(format: "%.1f s", $0) } ?? "–")
                    stat("Peak", "\(Fmt.kg(session.stats.peakPerCableKg)) kg")
                    TimelineView(.periodic(from: .now, by: 1)) { ctx in
                        stat("Time", Fmt.clock(ctx.date.timeIntervalSince(session.startedAt ?? ctx.date)))
                    }
                }
                if session.plan.justLift && session.autoStopProgress > 0 {
                    Text("Ending in \(Int((5 * (1 - session.autoStopProgress)).rounded(.up))) s")
                        .font(.system(size: 44, weight: .bold)).foregroundColor(.red)
                }
                Text("Play/Pause = STOP").font(.system(size: 34, weight: .bold)).foregroundColor(.red.opacity(0.9))
            }
            .frame(maxWidth: .infinity)
            RangeBar(label: "B", percent: session.scale.percent(session.sample.posB), range: session.rangeB)
        }
        .padding(70)
    }

    private func stat(_ label: String, _ value: String) -> some View {
        VStack(spacing: 6) {
            Text(value).font(.system(size: 64, weight: .bold).monospacedDigit())
            Text(label).font(.system(size: 30)).foregroundColor(.secondary)
        }
    }

    private func summary(_ reason: EndReason) -> some View {
        let r = session.lastResult
        let status = model.history.first(where: { $0.id == r?.id })?.status
        return VStack(spacing: 34) {
            Text(reason.text).font(.system(size: 60, weight: .bold)).foregroundColor(reason == .targetReached ? .mjh : .white)
            Text("\(r?.workingReps ?? 0) reps").font(.system(size: 200, weight: .heavy).monospacedDigit())
            Text("Peak \(Fmt.kg(r?.peakKg ?? 0)) kg · \(Fmt.clock((r?.endedAt ?? Date()).timeIntervalSince(r?.startedAt ?? Date())))")
                .font(.system(size: 44)).foregroundColor(.secondary)
            if let s = status { Text(saveText(s)).font(.system(size: 34)).foregroundColor(.secondary) }
            if let m = session.message, m != reason.text {
                Text(m).font(.system(size: 36, weight: .semibold)).foregroundColor(.red)
            }
            if reason == .disconnected {
                Text("Reconnect from Home. Nothing resumes by itself.").font(.system(size: 34)).foregroundColor(.red)
            }
            if !session.plan.isEcho {
                HStack(spacing: 30) {
                    Button { model.stepDownNextSet() } label: { Image(systemName: "minus").frame(width: 50) }.buttonStyle(BigButtonStyle())
                    Text("Next set \(Fmt.kg(model.plan.perCableKg)) kg").font(.system(size: 44, weight: .semibold).monospacedDigit())
                    Button { model.stepUpNextSet() } label: { Label("2.5", systemImage: "plus") }.buttonStyle(BigButtonStyle())
                }
            }
            HStack(spacing: 30) {
                if let run = model.run {
                    Button {
                        let finishing = run.isLastSet && !run.hasNextSlot
                        model.advanceRun()
                        session.reset()
                        if finishing { dismiss() } else { _ = model.start() }
                    } label: {
                        Text(run.isLastSet ? (run.hasNextSlot ? "Next exercise" : "Finish routine") : "Set \(run.setNumber + 1) of \(run.slot.sets)")
                    }.buttonStyle(BigButtonStyle(prominent: true))
                } else {
                    Button { session.reset(); _ = model.start() } label: { Text("Again") }.buttonStyle(BigButtonStyle(prominent: true))
                }
                Button { session.reset(); dismiss() } label: { Text("Done") }.buttonStyle(BigButtonStyle())
            }
        }
    }

    private func saveText(_ s: SaveStatus) -> String {
        switch s {
        case .local: return "Kept on this TV (not paired)."
        case .pending(let why): return why == "Saving…" ? "Saving…" : "Not saved yet: \(why)"
        case .saved: return r_member.map { "Saved to \($0)'s history." } ?? "Saved to your history."
        case .savedToCoachInstead(let m): return m
        case .nothingToSave: return "No working reps, nothing to save."
        case .failed(let m): return "Not saved: \(m)"
        }
    }
    private var r_member: String? { session.lastResult?.memberName }
}
