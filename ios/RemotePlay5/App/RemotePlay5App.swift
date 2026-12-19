// SPDX-License-Identifier: LicenseRef-AGPL-3.0-only-OpenSSL

import SwiftUI

@main
struct RemotePlay5App: App {
    @UIApplicationDelegateAdaptor(AppDelegate.self) private var delegate
    @StateObject private var model = AppModel()
    @Environment(\.scenePhase) private var phase

    var body: some Scene {
        WindowGroup {
            RootView()
                .environmentObject(model)
                .preferredColorScheme(.dark)
                .tint(Ink.far)
                .onChange(of: phase) { p in
                    if p == .active { model.watch(true) } else if p == .background { model.watch(false) }
                }
        }
    }
}

/// Games are wide, so a stream turns a phone on its side. A big screen (an unfolded iPhone Duo, an iPad) shows
/// one well whichever way it is held, and asking it to turn would only put bars around the app.
final class AppDelegate: NSObject, UIApplicationDelegate {
    static var streaming = false { didSet { if streaming != oldValue { turn() } } }

    func application(_ application: UIApplication, didFinishLaunchingWithOptions options: [UIApplication.LaunchOptionsKey: Any]? = nil) -> Bool {
        chiaki_session_bridge_init()
        UIDevice.current.beginGeneratingDeviceOrientationNotifications()
        return true
    }

    func application(_ application: UIApplication, supportedInterfaceOrientationsFor window: UIWindow?) -> UIInterfaceOrientationMask {
        Self.streaming && !Self.isBig(window) ? .landscape : .all
    }

    private static func isBig(_ window: UIWindow?) -> Bool {
        let size = (window?.windowScene?.screen ?? UIScreen.main).bounds.size
        return min(size.width, size.height) >= 560
    }

    /// Also called when the phone is folded or unfolded during a game.
    static func turn() {
        DispatchQueue.main.async {
            for scene in UIApplication.shared.connectedScenes.compactMap({ $0 as? UIWindowScene }) {
                let big = isBig(scene.windows.first)
                // Back from a stream, a phone that is not held sideways goes upright again by itself.
                let mask: UIInterfaceOrientationMask = big ? .all : streaming ? .landscape
                    : UIDevice.current.orientation.isLandscape ? .all : .portrait
                for window in scene.windows {
                    var vc = window.rootViewController
                    while let v = vc {
                        v.setNeedsUpdateOfSupportedInterfaceOrientations()
                        vc = v.presentedViewController
                    }
                }
                scene.requestGeometryUpdate(.iOS(interfaceOrientations: mask)) { _ in }
            }
        }
    }
}
