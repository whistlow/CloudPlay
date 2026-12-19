// SPDX-License-Identifier: LicenseRef-AGPL-3.0-only-OpenSSL
// lib/src/rp5_link.c, shared with the Android app. Everything here but Pairing.poll() can block.

import Foundation

/// Runs something that blocks on a thread of its own, off Swift's small pool.
func background<T>(_ work: @escaping () -> T) async -> T {
    await withCheckedContinuation { c in
        DispatchQueue.global(qos: .userInitiated).async { c.resume(returning: work()) }
    }
}

private func json(_ s: UnsafeMutablePointer<CChar>?) -> Any? {
    guard let s else { return nil }
    defer { rp5_string_free(s) }
    return try? JSONSerialization.jsonObject(with: Data(bytes: s, count: strlen(s)))
}

private func object(_ s: UnsafeMutablePointer<CChar>?) -> [String: Any] { json(s) as? [String: Any] ?? [:] }

private extension Dictionary where Key == String, Value == Any {
    func text(_ key: String) -> String { self[key] as? String ?? "" }
    func flag(_ key: String) -> Bool { self[key] as? Bool ?? false }
}

/// A console that answered a search of the home network.
struct Nearby: Identifiable, Hashable {
    var host: String
    var name: String
    var mac: String
    var id: String { host }
}

func scanForConsoles() -> [Nearby] {
    (json(rp5_scan(2500)) as? [[String: Any]] ?? []).filter { $0.flag("ps5") }.map {
        Nearby(host: $0.text("host"), name: $0.text("name").isEmpty ? "PS5" : $0.text("name"), mac: $0.text("id"))
    }
}

/// The way to the console that works right now.
struct Route: Equatable {
    var away: Bool
    var host: String
    var resting: Bool
    var name: String
    var game: String
}

func findRoute(_ c: Console, timeout: Int32 = 3000) -> Route? {
    let o = object(rp5_find(c.home, c.away, c.mac, timeout))
    guard o.flag("ok") else { return nil }
    return Route(away: o.text("route") == "away", host: o.text("host"), resting: o.text("state") == "standby",
                 name: o.text("name"), game: o.text("app"))
}

/// What the Tailscale payload on the console says about itself.
enum Tailscale: Equatable {
    case unknown            // not asked yet
    case missing            // nothing on port 8090 of the console
    case locked             // its page has a password, so all we know is that it runs
    case starting
    case needsLogin(URL)
    case running(String)
}

func tailscale(on host: String) -> Tailscale {
    guard !host.isEmpty else { return .missing }
    let o = object(rp5_away_status(host, 3000))
    if !o.flag("ok") { return .missing }
    if o.flag("locked") { return .locked }
    if o.text("state") == "Running", !o.text("ip").isEmpty { return .running(o.text("ip")) }
    if o.text("login").hasPrefix("https://"), let url = URL(string: o.text("login")) { return .needsLogin(url) }
    return .starting
}

enum PairStep: Equatable {
    case gettingPin
    case registering
    case done(Console)
    case failed(code: String, detail: String)
}

/// Pairing with one console. Without a PIN and account ID, the console is asked for them.
final class Pairing {
    private let host: String
    private let pair: OpaquePointer?

    init(host: String, pin: String = "", account: String = "") {
        self.host = host
        pair = rp5_pair_start(host, pin, account)
    }

    func poll() -> PairStep {
        guard let pair else { return .failed(code: "unknown", detail: "") }
        let o = object(rp5_pair_poll(pair))
        switch o.text("step") {
        case "pin": return .gettingPin
        case "register": return .registering
        case "done":
            let away = isAwayAddress(host)
            return .done(Console(name: o.text("name").isEmpty ? "PS5" : o.text("name"), mac: o.text("mac"),
                                 home: away ? "" : host, away: away ? host : "",
                                 registKey: o.text("regist_key"), rpKey: o.text("rp_key")))
        default: return .failed(code: o.text("error"), detail: o.text("detail"))
        }
    }

    /// Can take some seconds if the pairing is still running, so not on the main thread.
    deinit { if let pair { DispatchQueue.global().async { rp5_pair_free(pair) } } }
}

/// Tailscale hands out addresses from 100.64.0.0/10. Its names end in .ts.net.
func isAwayAddress(_ host: String) -> Bool {
    let p = host.split(separator: ".", omittingEmptySubsequences: false).map { Int($0) }
    return host.hasSuffix(".ts.net") || (p.count == 4 && p[0] == 100 && (64...127).contains(p[1] ?? 0))
}
