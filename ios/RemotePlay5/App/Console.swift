// SPDX-License-Identifier: LicenseRef-AGPL-3.0-only-OpenSSL

import Foundation
import Security

/// The paired PS5: where it is, and the keys it gave us.
struct Console: Codable, Equatable {
    var name: String
    /// 12 hex digits, tells it apart from any other console at the same address.
    var mac: String
    var home: String
    /// A Tailscale address, or anything else that leads to it from outside. Empty when not set up.
    var away: String
    var registKey: String
    var rpKey: String

    func connectInfo(host: String, quality q: Quality, hevc: Bool) -> StreamConnectInfo {
        StreamConnectInfo(host: host, registKey: Data(hex: registKey), morning: Data(hex: rpKey),
                          videoWidth: UInt32(q.height * 16 / 9), videoHeight: UInt32(q.height), videoMaxFps: UInt32(q.fps),
                          videoBitrate: UInt32(q.bitrate(hevc)), videoCodec: hevc ? 1 : 0)
    }
}

extension Data {
    init(hex: String) {
        let digits = Array(hex.utf8)
        self.init(stride(from: 0, to: digits.count - digits.count % 2, by: 2).map {
            UInt8(String(decoding: digits[$0...$0 + 1], as: UTF8.self), radix: 16) ?? 0
        })
    }
}

/// Picture size and smoothness. kbps 0 is automatic.
struct Quality: Codable, Equatable {
    var height: Int
    var fps: Int
    var kbps = 0

    var label: String { "\(height)p at \(fps)" }

    func bitrate(_ hevc: Bool) -> Int {
        if kbps > 0 { return kbps }
        let full: Int
        switch height {
        case 360: full = hevc ? 4000 : 5000
        case 540: full = hevc ? 6000 : 8000
        case 720: full = hevc ? 8000 : 10000
        default: full = hevc ? 12000 : 15000
        }
        return fps == 30 ? full * 2 / 3 : full
    }

    /// Roughly what an hour of playing uses, in GB.
    func gbPerHour(_ hevc: Bool) -> Double { Double(bitrate(hevc)) * 3600 / 8 / 1_000_000 }
}

/// Where the motion data sent to the console comes from.
enum MotionSource { case auto, controller, phone, off }

/// What the stream screen asks about: controls, rumble and the overlay.
struct StreamPreferences: Codable, Equatable {
    var onScreenControlsEnabled = true
    var touchpadOnlyEnabled = false
    var touchHapticsEnabled = true
    var rumbleEnabled = true
    var adaptiveTriggersEnabled = true
    var motionEnabled = true
    var swapCrossMoon = false
    var streamStatsOverlayEnabled = false

    var rumbleIntensity: Int { 100 }
    var motionSource: MotionSource { motionEnabled ? .auto : .off }

    static func load() -> StreamPreferences { Store.read("stream") ?? StreamPreferences() }
    func save() {
        Store.write("stream", self)
        NotificationCenter.default.post(name: .streamPreferencesDidChange, object: nil)
    }
}

extension Notification.Name {
    static let streamPreferencesDidChange = Notification.Name("com.whistlow.remoteplay5.streamPreferencesDidChange")
}

/// Settings live with the app. The console's keys live in the keychain, or with the app when a signing
/// service left it without a keychain to use.
enum Store {
    static func read<T: Decodable>(_ key: String) -> T? {
        UserDefaults.standard.data(forKey: key).flatMap { try? JSONDecoder().decode(T.self, from: $0) }
    }

    static func write<T: Encodable>(_ key: String, _ value: T?) {
        UserDefaults.standard.set(value.flatMap { try? JSONEncoder().encode($0) }, forKey: key)
    }

    private static let item: [CFString: Any] = [kSecClass: kSecClassGenericPassword,
                                                kSecAttrService: "com.whistlow.remoteplay5", kSecAttrAccount: "console"]

    static var console: Console? {
        get {
            var out: AnyObject?
            let query = item.merging([kSecReturnData: true, kSecMatchLimit: kSecMatchLimitOne]) { $1 }
            if SecItemCopyMatching(query as CFDictionary, &out) == errSecSuccess, let d = out as? Data,
               let c = try? JSONDecoder().decode(Console.self, from: d) { return c }
            return read("console")
        }
        set {
            SecItemDelete(item as CFDictionary)
            UserDefaults.standard.removeObject(forKey: "console")
            guard let newValue, let d = try? JSONEncoder().encode(newValue) else { return }
            let add = item.merging([kSecValueData: d, kSecAttrAccessible: kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly]) { $1 }
            if SecItemAdd(add as CFDictionary, nil) != errSecSuccess { write("console", newValue) }
        }
    }
}
