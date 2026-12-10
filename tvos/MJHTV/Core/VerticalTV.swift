// Vertical TV (docs/dev/mjh-tvos.md, "Vertical TV"): the studio TV hangs in portrait, and an Apple
// TV only sends a landscape picture. With the switch on, the app draws a portrait screen
// (1080 x 1920 points, the landscape frame with width and height swapped) and turns it a quarter
// turn so it reads upright on the turned TV.
//
// The remote. Under a rotated picture, the system focus engine would look for the next button in
// the panel's own landscape space, so "up" on the remote would jump sideways on the wall. Vertical
// mode therefore keeps one focusable view (the whole screen) and moves its own highlight through a
// list of rows (VerticalFocus), from the remote's move commands. The remote's directions are the
// person's directions, and the rows are laid out in the portrait screen the person sees, so "up"
// is the row drawn above in either turn: no axis swap is needed anywhere. RemoteRouter is the one
// table of what each remote press does, in both modes.
//
// This file is UI-free so the tests can drive it.
import Foundation

/// The screen setting, kept in UserDefaults under its own keys (not in TVSettings, so older saved
/// settings decode exactly as before).
struct ScreenSetup: Equatable {
    enum Turn: String, CaseIterable {
        /// The picture turned a quarter left (counter-clockwise): for a TV turned clockwise.
        case left
        /// The picture turned a quarter right (clockwise): for a TV turned counter-clockwise.
        case right
    }

    var vertical = false
    var turn: Turn = .left

    /// SwiftUI's rotationEffect angle for the portrait canvas (positive = clockwise); nil when off.
    var rotationDegrees: Double? {
        guard vertical else { return nil }
        return turn == .left ? -90 : 90
    }

    /// The canvas the screens are laid out on: the landscape size with its sides swapped.
    static func canvas(landscapeWidth w: Double, height h: Double) -> (width: Double, height: Double) { (h, w) }

    static let verticalKey = "mjhtv.verticalTV"
    static let turnKey = "mjhtv.verticalTurn"

    init(vertical: Bool = false, turn: Turn = .left) { self.vertical = vertical; self.turn = turn }

    init(defaults: UserDefaults) {
        vertical = defaults.bool(forKey: Self.verticalKey)
        turn = defaults.string(forKey: Self.turnKey).flatMap(Turn.init(rawValue:)) ?? .left
    }

    func save(to defaults: UserDefaults) {
        defaults.set(vertical, forKey: Self.verticalKey)
        defaults.set(turn.rawValue, forKey: Self.turnKey)
    }
}

/// A direction from the Siri Remote (click or swipe), in the person's terms.
enum RemoteMove: Equatable {
    case up, down, left, right
}

enum RemoteCommand: Equatable {
    case move(RemoteMove)
    case select
    case playPause
    case menu
}

enum RemoteAction: Equatable {
    /// Let tvOS handle it (focus engine, or Menu leaving the app from the root screen).
    case system
    /// STOP (Play/Pause): cancels a countdown and writes the stop frame first.
    case stop
    /// STOP and leave the live screen (Menu on it).
    case stopAndLeave
    /// Vertical mode's own highlight, in the portrait screen's directions.
    case focus(RemoteMove)
    case activate
    /// Back one screen (vertical mode).
    case back
}

enum RemoteRouter {
    /// What a press does. `live` is the live screen (countdown, set, summary) being shown;
    /// `atRoot` is the vertical home screen, where Menu leaves the app as tvOS expects.
    static func action(for command: RemoteCommand, setup: ScreenSetup, live: Bool, atRoot: Bool) -> RemoteAction {
        guard setup.vertical else {
            // Landscape: exactly the app as it was. Buttons and the focus engine do the rest;
            // the live screen catches Play/Pause and Menu itself.
            switch command {
            case .playPause: return live ? .stop : .system
            case .menu: return live ? .stopAndLeave : .system
            case .move, .select: return .system
            }
        }
        switch command {
        // STOP on every vertical screen, whatever is highlighted: the whole screen is the one
        // focused view, so the press always reaches it.
        case .playPause: return .stop
        case .menu: return live ? .stopAndLeave : (atRoot ? .system : .back)
        // The rows are laid out in the portrait screen the person reads, so the remote's own
        // direction is the one to move in, for either turn.
        case .move(let m): return .focus(m)
        case .select: return .activate
        }
    }
}

/// The highlight on a vertical screen: up/down step through the rows, left/right change the value
/// of a row that has one (weight, reps, mode...). Clamped at both ends, never wraps.
struct VerticalFocus: Equatable {
    enum Row: Equatable {
        case action
        case adjust
    }
    enum Effect: Equatable {
        case none
        case moved(Int)
        case adjust(Int)   // -1 or +1
    }

    var index = 0

    mutating func clamp(count: Int) {
        index = count == 0 ? 0 : min(max(0, index), count - 1)
    }

    mutating func handle(_ move: RemoteMove, rows: [Row]) -> Effect {
        clamp(count: rows.count)
        guard !rows.isEmpty else { return .none }
        switch move {
        case .up:
            guard index > 0 else { return .none }
            index -= 1
            return .moved(index)
        case .down:
            guard index < rows.count - 1 else { return .none }
            index += 1
            return .moved(index)
        case .left, .right:
            guard rows[index] == .adjust else { return .none }
            return .adjust(move == .left ? -1 : 1)
        }
    }
}

/// The STOP handlers, the same code for the landscape live screen and every vertical screen.
@MainActor
enum RemoteStop {
    /// Play/Pause: a countdown is cancelled (nothing was sent), then STOP is written in any state.
    static func playPause(_ session: SetSession) {
        if case .countdown = session.phase { session.cancelCountdown() }
        session.stop(.userStop)
    }

    /// Menu on the live screen: STOP, then back to the start.
    static func leave(_ session: SetSession) {
        session.stop(.leftScreen)
        session.reset()
    }

    static func perform(_ action: RemoteAction, session: SetSession) {
        switch action {
        case .stop: playPause(session)
        case .stopAndLeave: leave(session)
        default: break
        }
    }
}
