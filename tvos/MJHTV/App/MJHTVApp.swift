import SwiftUI
import UIKit

extension Color {
    /// MJH accent #e47b02.
    static let mjh = Color(red: 0xe4 / 255.0, green: 0x7b / 255.0, blue: 0x02 / 255.0)
}

@main
struct MJHTVApp: App {
    @StateObject private var model = AppModel()
    @Environment(\.scenePhase) private var scenePhase

    var body: some Scene {
        WindowGroup {
            RootView()
                .environmentObject(model)
                .environmentObject(model.session)
                .environmentObject(model.ble)
                .tint(.mjh)
                .preferredColorScheme(.dark)
                .task { await model.refreshAccount() }
        }
        .onChange(of: scenePhase) { _, phase in
            // Leaving the foreground ends a set: STOP first.
            if phase != .active { model.session.appBackgrounded() }
            if phase == .active { Task { await model.refreshAccount() } }
        }
    }
}

struct RootView: View {
    @EnvironmentObject var model: AppModel
    @EnvironmentObject var ble: VitruvianBLE

    var body: some View {
        Group {
            // Vertical TV (VerticalRoot.swift): its own portrait screens. Off, the app is as before.
            if model.screen.vertical {
                VerticalRoot()
            } else {
                NavigationStack {
                    HomeView()
                }
                .fullScreenCover(isPresented: $model.showLive) {
                    LiveView()
                }
            }
        }
        .onChange(of: ble.status) { _, s in
            // No screensaver while a machine is connected: it would background the app mid-set.
            if case .connected = s { UIApplication.shared.isIdleTimerDisabled = true }
            else { UIApplication.shared.isIdleTimerDisabled = false }
        }
    }
}
