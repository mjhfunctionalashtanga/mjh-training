// Telemetry parsing and rep counting, ported from workoutmachineappfree:
//   device.js:444-494 parseMonitorData (the sample)
//   app.js:995-1148  handleRepNotification (the rep counters)
//   app.js:793-896   rolling top/bottom windows (the range bars)
//   app.js:898-968   checkAutoStop (Just Lift's 5 s at the bottom)
// One ADDITION, not in the reference: the status word at byte 16 of the sample (read by
// Cable-4-Vitruvian; docs/dev/vitruvian.md "Status bits"), so a deload warning stops the set.
import Foundation

struct MonitorSample: Equatable {
    var ticks: UInt32 = 0
    var posA: Int = 0
    var posB: Int = 0
    var loadA: Double = 0
    var loadB: Double = 0
    /// ADDITION: u16 at byte 16 when the sample is that long, else nil.
    var status: UInt16? = nil
}

/// device.js:444-494. Keeps the last good positions across samples, as the reference does.
struct MonitorParser {
    private(set) var lastGoodPosA = 0
    private(set) var lastGoodPosB = 0

    static func u16(_ d: [UInt8], _ o: Int) -> Int { Int(d[o]) | (Int(d[o + 1]) << 8) }

    mutating func parse(_ data: [UInt8]) -> MonitorSample {
        var s = MonitorSample()
        if data.count < 16 { return s }                      // device.js:455-457
        let f0 = Self.u16(data, 0), f1 = Self.u16(data, 2), f2 = Self.u16(data, 4)
        let f4 = Self.u16(data, 8), f5 = Self.u16(data, 10), f7 = Self.u16(data, 14)
        s.ticks = UInt32(truncatingIfNeeded: f0 + (f1 << 16))  // device.js:470
        var posA = f2, posB = f5
        if posA > 50000 { posA = lastGoodPosA } else { lastGoodPosA = posA }  // device.js:475-484
        if posB > 50000 { posB = lastGoodPosB } else { lastGoodPosB = posB }
        s.posA = posA; s.posB = posB
        s.loadA = Double(f4) / 100.0                          // device.js:490-491
        s.loadB = Double(f7) / 100.0
        if data.count >= 18 { s.status = UInt16(Self.u16(data, 16)) }
        return s
    }
}

/// ADDITION (not in workoutmachineappfree): the sample's status bits, meanings from
/// Cable-4-Vitruvian's log messages (docs/dev/vitruvian.md). Either warning bit stops the set.
enum StatusBits {
    static let deloadOccurred: UInt16 = 0x8000
    static let deloadWarning: UInt16 = 0x0040
    static let spotter: UInt16 = 0x0020
    static func isWarning(_ status: UInt16?) -> Bool {
        guard let s = status else { return false }
        return s & (deloadOccurred | deloadWarning) != 0
    }
}

/// app.js:995-1015: the rep notification as u16s; nil when shorter than 6 bytes.
struct RepCounters: Equatable {
    var top: Int
    var complete: Int
    static func parse(_ data: [UInt8]) -> RepCounters? {
        if data.count < 6 { return nil }
        return RepCounters(top: MonitorParser.u16(data, 0), complete: MonitorParser.u16(data, 4))
    }
}

enum RepEvent: Equatable {
    case top
    case warmupRep(Int)
    case workingRep(Int)
    /// app.js:1132-1141: target reached at the bottom of the last rep. The reference then calls
    /// completeWorkout() only, with no write: the machine ends the set by itself.
    case targetReached
}

/// The rep logic of app.js, one set at a time. Positions are the sample's raw units.
struct RepCounter {
    let warmupTarget = 3                 // app.js:1254 / 1360: always 3
    let targetReps: Int                  // 0 = no target (Just Lift)
    let justLift: Bool
    private(set) var warmupReps = 0
    private(set) var workingReps = 0
    private var lastTop: Int? = nil
    private var lastComplete: Int? = nil
    private(set) var topA: [Int] = [], topB: [Int] = [], bottomA: [Int] = [], bottomB: [Int] = []
    private(set) var completed = false

    init(targetReps: Int, justLift: Bool) {
        self.targetReps = justLift ? 0 : targetReps
        self.justLift = justLift
    }

    /// app.js:793-799
    var windowSize: Int { warmupReps + workingReps < warmupTarget ? 2 : 3 }

    /// app.js:1018-1023 wrap-around delta.
    static func delta(_ now: Int, _ last: Int) -> Int { now >= last ? now - last : 0xffff - last + now + 1 }

    private static func push(_ arr: inout [Int], _ v: Int, window: Int) {
        arr.append(v)
        if arr.count > window { arr.removeFirst() }
    }

    /// app.js:995-1148. `sample` is the latest monitor sample; nil means none yet (ignored, as there).
    mutating func handle(_ counters: RepCounters, sample: MonitorSample?) -> [RepEvent] {
        guard let sample = sample, !completed else { return [] }
        var events: [RepEvent] = []
        if let last = lastTop {
            if Self.delta(counters.top, last) > 0 {
                let w = windowSize; Self.push(&topA, sample.posA, window: w); Self.push(&topB, sample.posB, window: w)   // recordTopPosition
                lastTop = counters.top
                events.append(.top)
            }
        } else {
            lastTop = counters.top
        }
        guard let lastC = lastComplete else {
            lastComplete = counters.complete
            return events
        }
        if Self.delta(counters.complete, lastC) > 0 {
            let w = windowSize; Self.push(&bottomA, sample.posA, window: w); Self.push(&bottomB, sample.posB, window: w) // recordBottomPosition
            let total = warmupReps + workingReps + 1
            if total <= warmupTarget {
                warmupReps += 1
                events.append(.warmupRep(warmupReps))
            } else {
                workingReps += 1
                events.append(.workingRep(workingReps))
                if !justLift && targetReps > 0 && workingReps >= targetReps {
                    completed = true
                    events.append(.targetReached)
                }
            }
        }
        lastComplete = counters.complete
        return events
    }

    /// app.js:839-844 calculateAverage (Math.round).
    static func average(_ a: [Int]) -> Int? {
        if a.isEmpty { return nil }
        return Int((Double(a.reduce(0, +)) / Double(a.count)).rounded(.toNearestOrAwayFromZero))
    }
    var minA: Int? { Self.average(bottomA) }
    var maxA: Int? { Self.average(topA) }
    var minB: Int? { Self.average(bottomB) }
    var maxB: Int? { Self.average(topB) }
}

/// app.js:898-968 checkAutoStop, for Just Lift: 5 s at or below 5 % of the learnt range ends the set.
struct JustLiftAutoStop {
    static let seconds = 5.0
    private(set) var dangerSince: Date? = nil

    /// Returns progress 0...1; `shouldStop` when it reached 1.
    mutating func check(_ sample: MonitorSample, counter: RepCounter, now: Date) -> (progress: Double, shouldStop: Bool) {
        // app.js:900 `!this.minRepPosA && !this.minRepPosB`: a 0 counts as missing there too.
        let minA = counter.minA ?? 0, minB = counter.minB ?? 0
        if minA == 0 && minB == 0 { return (0, false) }
        let rangeA = (counter.maxA ?? 0) - minA
        let rangeB = (counter.maxB ?? 0) - minB
        // JS arithmetic on a null average is arithmetic on 0, so nil counts as 0 here too.
        let checkA = rangeA > 50
        let checkB = rangeB > 50
        if !checkA && !checkB { return (0, false) }
        var danger = false
        if checkA && Double(sample.posA) <= Double(minA) + Double(rangeA) * 0.05 { danger = true }
        if checkB && Double(sample.posB) <= Double(minB) + Double(rangeB) * 0.05 { danger = true }
        guard danger else { dangerSince = nil; return (0, false) }
        if dangerSince == nil { dangerSince = now }
        let elapsed = now.timeIntervalSince(dangerSince!)
        return (min(elapsed / Self.seconds, 1), elapsed >= Self.seconds)
    }
}

/// app.js:410-430: the bars share one scale that grows past 1000 (maxPos = current max + 100).
struct RangeScale {
    private(set) var maxPos = 1000
    mutating func update(_ s: MonitorSample) {
        let m = max(s.posA, s.posB)
        if m > maxPos { maxPos = m + 100 }
    }
    func percent(_ pos: Int) -> Double { min(max(Double(pos) / Double(maxPos) * 100, 0), 100) }
}

/// The live screen's numbers: tempo from top/bottom times, the peak load, the set timer.
struct SetStats {
    private(set) var peakTotalKg = 0.0
    private(set) var peakPerCableKg = 0.0
    private(set) var lastTopAt: Date? = nil
    private(set) var lastBottomAt: Date? = nil
    /// Seconds from the last bottom to the next top (lifting) and from that top to the bottom (lowering).
    private(set) var upSeconds: Double? = nil
    private(set) var downSeconds: Double? = nil

    mutating func sample(_ s: MonitorSample) {
        peakTotalKg = max(peakTotalKg, s.loadA + s.loadB)
        peakPerCableKg = max(peakPerCableKg, max(s.loadA, s.loadB))
    }
    mutating func event(_ e: RepEvent, at now: Date) {
        switch e {
        case .top:
            if let b = lastBottomAt { upSeconds = now.timeIntervalSince(b) }
            lastTopAt = now
        case .warmupRep, .workingRep:
            if let t = lastTopAt { downSeconds = now.timeIntervalSince(t) }
            lastBottomAt = now
        case .targetReached: break
        }
    }
}
