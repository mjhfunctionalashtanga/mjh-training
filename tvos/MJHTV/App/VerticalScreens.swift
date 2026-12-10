// Vertical TV: the portrait screens (1080 x 1920), drawn from plain data so they carry no focus of
// their own. VerticalRoot.swift owns the remote, the highlight and the rotation.
import SwiftUI

/// One row of a vertical screen. `.adjust` rows change with left / right on the remote.
struct VRow: Identifiable {
    let id: String
    var title: String
    var value: String? = nil
    var detail: String? = nil
    var kind: VerticalFocus.Row = .action
    var prominent = false
    var enabled = true
    var perform: () -> Void = {}
    var adjust: (Int) -> Void = { _ in }
}

struct VScreenContent {
    var title: String
    var subtitle: String? = nil
    var notes: [String] = []
    var rows: [VRow] = []
    var footer: [String] = []
}

/// The portrait canvas turned a quarter for a TV on its side: laid out at the landscape size with
/// its sides swapped, then rotated about the centre so it fills the landscape picture exactly.
struct RotatedCanvas<Content: View>: View {
    let degrees: Double
    @ViewBuilder var content: () -> Content
    var body: some View {
        GeometryReader { g in
            let c = ScreenSetup.canvas(landscapeWidth: g.size.width, height: g.size.height)
            content()
                .frame(width: c.width, height: c.height)
                .rotationEffect(.degrees(degrees))
                .frame(width: g.size.width, height: g.size.height)
        }
        .ignoresSafeArea()
    }
}

struct VRowView: View {
    let row: VRow
    let selected: Bool
    var body: some View {
        HStack(alignment: .center, spacing: 24) {
            if row.kind == .adjust {
                Image(systemName: "chevron.left").font(.system(size: 40, weight: .bold)).opacity(selected ? 1 : 0.25)
            }
            VStack(alignment: .leading, spacing: 6) {
                Text(row.title).font(.system(size: row.prominent ? 64 : 46, weight: .semibold))
                if let d = row.detail {
                    Text(d).font(.system(size: 30)).foregroundColor(selected ? .white.opacity(0.85) : .secondary)
                }
            }
            Spacer(minLength: 12)
            if let v = row.value {
                Text(v).font(.system(size: 64, weight: .bold).monospacedDigit()).lineLimit(1).minimumScaleFactor(0.5)
            }
            if row.kind == .adjust {
                Image(systemName: "chevron.right").font(.system(size: 40, weight: .bold)).opacity(selected ? 1 : 0.25)
            }
        }
        .padding(.horizontal, 36).padding(.vertical, row.prominent ? 34 : 24)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(RoundedRectangle(cornerRadius: 24).fill(selected ? Color.mjh : (row.prominent ? Color.mjh.opacity(0.35) : Color.white.opacity(0.08))))
        .foregroundColor(row.enabled ? .white : .white.opacity(0.4))
        .scaleEffect(selected ? 1.02 : 1)
    }
}

/// A list screen: title, notes, the rows (the highlighted one kept in view), the footer.
struct VerticalScreenView: View {
    let content: VScreenContent
    let selected: Int
    var header: Bool = false
    var connection: String? = nil
    /// false only for a still picture (ImageRenderer draws no ScrollView); the app always scrolls.
    var scrolls = true

    var body: some View {
        VStack(alignment: .leading, spacing: 28) {
            if header {
                HStack(spacing: 28) {
                    Image("Logo").resizable().frame(width: 110, height: 110).clipShape(RoundedRectangle(cornerRadius: 22))
                    VStack(alignment: .leading, spacing: 4) {
                        Text("MJH Training").font(.system(size: 64, weight: .bold))
                        if let c = connection { Text(c).font(.system(size: 32)).foregroundColor(.mjh) }
                    }
                }
            } else {
                Text(content.title).font(.system(size: 80, weight: .bold)).lineLimit(2).minimumScaleFactor(0.6)
            }
            if let s = content.subtitle {
                Text(s).font(.system(size: 40, weight: .semibold))
            }
            ForEach(Array(content.notes.enumerated()), id: \.offset) { _, n in
                Text(n).font(.system(size: 32)).foregroundColor(.mjh)
            }
            if !scrolls {
                rowStack
                Spacer(minLength: 0)
            } else {
                ScrollViewReader { proxy in
                    ScrollView(.vertical, showsIndicators: false) {
                        rowStack
                    }
                    .onChange(of: selected) { _, i in
                        if content.rows.indices.contains(i) {
                            withAnimation(.easeOut(duration: 0.15)) { proxy.scrollTo(content.rows[i].id, anchor: .center) }
                        }
                    }
                }
            }
        }
        .padding(.horizontal, 60).padding(.vertical, 80)
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
        .background(Color.black)
    }

    private var rowStack: some View {
        VStack(spacing: 18) {
            ForEach(Array(content.rows.enumerated()), id: \.element.id) { i, row in
                VRowView(row: row, selected: i == selected).id(row.id)
            }
            ForEach(Array(content.footer.enumerated()), id: \.offset) { _, f in
                Text(f).font(.system(size: 30)).foregroundColor(.secondary).frame(maxWidth: .infinity, alignment: .leading)
            }
        }
        .padding(.vertical, 12)
    }
}

/// What the live set shows, read off the session.
struct VLiveData {
    var title: String          // "Old School · 5 kg per cable"
    var weight: String         // "5 kg"
    var weightLabel: String    // "per cable"
    var phaseLine: String      // "Warm-up 2 of 3" / "Working"
    var warmup: Bool
    var reps: Int
    var target: String         // "of 10" / "Just Lift"
    var up: String
    var down: String
    var peak: String
    var startedAt: Date?
    var percentA: Double
    var percentB: Double
    var autoStop: String? = nil
}

/// The set in progress, for a tall screen read from across the room: the rep count as large as the
/// width allows, the weight under it, then tempo, peak, time and both handles.
struct VerticalLiveView: View {
    let d: VLiveData
    var now: Date? = nil

    var body: some View {
        VStack(spacing: 26) {
            Text(d.title).font(.system(size: 40, weight: .semibold)).foregroundColor(.secondary).lineLimit(1).minimumScaleFactor(0.6)
            Text(d.phaseLine).font(.system(size: 60, weight: .bold)).foregroundColor(d.warmup ? .secondary : .mjh)
            Text("\(d.reps)")
                .font(.system(size: 560, weight: .heavy).monospacedDigit())
                .lineLimit(1).minimumScaleFactor(0.4)
                .frame(height: 560)
            Text(d.target).font(.system(size: 70, weight: .semibold))
            HStack(alignment: .firstTextBaseline, spacing: 18) {
                Text(d.weight).font(.system(size: 150, weight: .heavy).monospacedDigit()).foregroundColor(.mjh)
                Text(d.weightLabel).font(.system(size: 44, weight: .semibold)).foregroundColor(.secondary)
            }
            Grid(horizontalSpacing: 40, verticalSpacing: 26) {
                GridRow { stat("Up", d.up); stat("Down", d.down) }
                GridRow {
                    stat("Peak", d.peak)
                    if let t = now {
                        stat("Time", Fmt.clock(t.timeIntervalSince(d.startedAt ?? t)))
                    } else {
                        TimelineView(.periodic(from: .now, by: 1)) { ctx in
                            stat("Time", Fmt.clock(ctx.date.timeIntervalSince(d.startedAt ?? ctx.date)))
                        }
                    }
                }
            }
            VStack(spacing: 18) {
                bar("A", d.percentA)
                bar("B", d.percentB)
            }
            if let a = d.autoStop {
                Text(a).font(.system(size: 54, weight: .bold)).foregroundColor(.red)
            }
            Spacer(minLength: 0)
            Text("Play/Pause = STOP").font(.system(size: 50, weight: .heavy)).foregroundColor(.red.opacity(0.9))
        }
        .padding(.horizontal, 60).padding(.vertical, 80)
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .background(Color.black)
    }

    private func stat(_ label: String, _ value: String) -> some View {
        VStack(spacing: 4) {
            Text(value).font(.system(size: 84, weight: .bold).monospacedDigit()).lineLimit(1).minimumScaleFactor(0.5)
            Text(label).font(.system(size: 34)).foregroundColor(.secondary)
        }
        .frame(maxWidth: .infinity)
    }

    private func bar(_ label: String, _ pct: Double) -> some View {
        HStack(spacing: 24) {
            Text(label).font(.system(size: 44, weight: .bold)).frame(width: 50)
            GeometryReader { g in
                ZStack(alignment: .leading) {
                    RoundedRectangle(cornerRadius: 14).fill(Color.white.opacity(0.1))
                    RoundedRectangle(cornerRadius: 14).fill(Color.mjh)
                        .frame(width: g.size.width * CGFloat(min(100, max(0, pct))) / 100)
                }
            }
            .frame(height: 44)
            Text("\(Int(pct.rounded())) %").font(.system(size: 38).monospacedDigit()).foregroundColor(.secondary).frame(width: 130, alignment: .trailing)
        }
    }
}

/// The 3-2-1 before the frame goes out.
struct VerticalCountdownView: View {
    let n: Int
    let loading: String
    var body: some View {
        VStack(spacing: 50) {
            Spacer()
            Text("\(n)").font(.system(size: 700, weight: .heavy).monospacedDigit()).foregroundColor(.mjh)
                .lineLimit(1).minimumScaleFactor(0.5)
            Text(loading).font(.system(size: 52, weight: .semibold)).multilineTextAlignment(.center)
            Spacer()
            Text("Play/Pause or Menu cancels").font(.system(size: 44, weight: .bold)).foregroundColor(.red.opacity(0.9))
        }
        .padding(.horizontal, 60).padding(.vertical, 80)
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .background(Color.black)
    }
}

/// The finished set: the reps big, then the rows (next set's weight, Again / next, Done).
struct VerticalSummaryView: View {
    let headline: String
    let headlineAccent: Bool
    let reps: Int
    let lines: [String]
    let warnings: [String]
    let rows: [VRow]
    let selected: Int

    var body: some View {
        VStack(spacing: 30) {
            Text(headline).font(.system(size: 70, weight: .bold)).foregroundColor(headlineAccent ? .mjh : .white)
                .multilineTextAlignment(.center)
            Text("\(reps)").font(.system(size: 420, weight: .heavy).monospacedDigit()).lineLimit(1).minimumScaleFactor(0.5)
            Text(reps == 1 ? "rep" : "reps").font(.system(size: 60, weight: .semibold)).foregroundColor(.secondary)
            ForEach(Array(lines.enumerated()), id: \.offset) { _, l in
                Text(l).font(.system(size: 40)).foregroundColor(.secondary).multilineTextAlignment(.center)
            }
            ForEach(Array(warnings.enumerated()), id: \.offset) { _, w in
                Text(w).font(.system(size: 40, weight: .semibold)).foregroundColor(.red).multilineTextAlignment(.center)
            }
            Spacer(minLength: 0)
            VStack(spacing: 18) {
                ForEach(Array(rows.enumerated()), id: \.element.id) { i, row in
                    VRowView(row: row, selected: i == selected)
                }
            }
            Text("Play/Pause = STOP").font(.system(size: 40, weight: .bold)).foregroundColor(.red.opacity(0.9))
        }
        .padding(.horizontal, 60).padding(.vertical, 80)
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .background(Color.black)
    }
}
