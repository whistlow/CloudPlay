// SPDX-License-Identifier: LicenseRef-AGPL-3.0-only-OpenSSL

import SwiftUI

@MainActor
final class AppModel: ObservableObject {
    enum Reach: Equatable { case looking, none, found(Route) }
    enum Screen: Hashable { case pair(Nearby), away, settings, about }

    @Published var path: [Screen] = []
    @Published private(set) var console: Console? = Store.console
    @Published var homeQuality: Quality = Store.read("homeQuality") ?? Quality(height: 1080, fps: 60) { didSet { Store.write("homeQuality", homeQuality) } }
    @Published var awayQuality: Quality = Store.read("awayQuality") ?? Quality(height: 720, fps: 60) { didSet { Store.write("awayQuality", awayQuality) } }
    @Published var hevc: Bool = Store.read("hevc") ?? true { didSet { Store.write("hevc", hevc) } }
    @Published var prefs = StreamPreferences.load() { didSet { if prefs != StreamPreferences.load() { prefs.save() } } }

    func update(_ c: Console?) {
        console = c
        Store.console = c
    }

    // MARK: Is it there?

    @Published private(set) var reach = Reach.looking
    var route: Route? { if case .found(let r) = reach { return r } else { return nil } }
    private var watching: Task<Void, Never>?

    /// Keeps looking for the console while the app is in front.
    func watch(_ on: Bool) {
        watching?.cancel()
        watching = nil
        guard on else { return }
        watching = Task {
            var misses = 0
            while !Task.isCancelled {
                if let c = console, starting == nil, stream == nil {
                    var r = await background { findRoute(c) }
                    if r == nil, misses == 1, !c.home.isEmpty { r = await moved(c) }
                    if Task.isCancelled { return }
                    misses = r == nil ? misses + 1 : 0
                    // One missed answer is no reason to say it is gone.
                    if let r { seen(r) } else if misses > 1 || reach == .looking { reach = .none }
                }
                try? await Task.sleep(nanoseconds: 4_000_000_000)
            }
        }
    }

    /// At home, but the router gave the console another address.
    private func moved(_ c: Console) async -> Route? {
        let near = await background { scanForConsoles() }
        guard let n = near.first(where: { $0.mac.caseInsensitiveCompare(c.mac) == .orderedSame }) else { return nil }
        var now = c
        now.home = n.host
        if console == c { update(now) }
        return await background { [now] in findRoute(now) }
    }

    private func seen(_ r: Route) {
        reach = .found(r)
        if var c = console, !r.name.isEmpty, r.name != c.name {
            c.name = r.name
            update(c)
        }
    }

    // MARK: Playing

    /// What is happening between Play and the stream screen, or nil.
    @Published private(set) var starting: String?
    @Published var playError: String?
    @Published var stream: StreamConnectInfo?
    private var playing: Task<Void, Never>?

    func play() {
        guard let c = console, starting == nil else { return }
        starting = "Looking for your PS5"
        playing = Task {
            await Closing.wait()
            if Task.isCancelled { return }
            var r = await background { findRoute(c) ?? findRoute(c, timeout: 4000) }
            if let asleep = r, asleep.resting {
                starting = "Waking your PS5"
                let until = Date().addingTimeInterval(60)
                while r == nil || r!.resting {
                    if Task.isCancelled { return }
                    if Date() > until {
                        starting = nil
                        playError = "Your PS5 didn't wake up. Turn it on at the console, then try again."
                        return
                    }
                    await background { rp5_wake(asleep.host, c.registKey) }
                    try? await Task.sleep(nanoseconds: 1_500_000_000)
                    r = await background { findRoute(c, timeout: 2000) }
                }
                try? await Task.sleep(nanoseconds: 3_000_000_000) // it answers a little before it can stream
            }
            if Task.isCancelled { return }
            starting = nil
            guard let r else {
                reach = .none
                return
            }
            seen(r)
            stream = c.connectInfo(host: r.host, quality: r.away ? awayQuality : homeQuality, hevc: hevc)
        }
    }

    func cancelPlay() {
        playing?.cancel()
        starting = nil
    }

    /// The stream screen closed. Wi-Fi to mobile and back changes the way to the console, so it is looked for again.
    func streamEnded(reconnect: Bool) {
        stream = nil
        if reconnect {
            Task {
                try? await Task.sleep(nanoseconds: 700_000_000) // until the stream screen is gone
                play()
            }
        }
    }

    // MARK: Adding it

    @Published private(set) var nearby: [Nearby]?
    @Published private(set) var pairStep: PairStep?
    private var pairing: Task<Void, Never>?
    private var scanning: Task<Void, Never>?

    func scan(_ on: Bool) {
        scanning?.cancel()
        guard on else { return }
        scanning = Task {
            while !Task.isCancelled {
                let found = await background { scanForConsoles() }
                if !found.isEmpty || nearby == nil { nearby = found }
                try? await Task.sleep(nanoseconds: 1_500_000_000)
            }
        }
    }

    func pair(host: String, pin: String = "", account: String = "") {
        pairing?.cancel()
        pairStep = pin.isEmpty ? .gettingPin : .registering
        pairing = Task {
            let p = Pairing(host: host, pin: pin, account: account)
            while !Task.isCancelled {
                let s = p.poll()
                pairStep = s
                if case .done(let c) = s { return await paired(c) }
                if case .failed = s { return }
                try? await Task.sleep(nanoseconds: 300_000_000)
            }
        }
    }

    private func paired(_ new: Console) async {
        // Pairing again with the same console keeps what was set up for playing away.
        let old = console.flatMap { $0.mac.caseInsensitiveCompare(new.mac) == .orderedSame ? $0 : nil }
        var c = new
        if c.home.isEmpty { c.home = old?.home ?? "" }
        if c.away.isEmpty { c.away = old?.away ?? "" }
        if c.away.isEmpty, case .running(let ip) = await background({ [c] in tailscale(on: c.home) }) { c.away = ip }
        update(c)
        reach = .looking
        pairStep = nil
        path = []
        watch(true)
    }

    func endPairing() {
        pairing?.cancel()
        pairStep = nil
    }

    func forget() {
        update(nil)
        nearby = nil
        reach = .looking
        path = []
    }

    // MARK: Playing away

    @Published private(set) var tailscaleState = Tailscale.unknown
    /// nil: not tested, else whether the console answered at its away address.
    @Published private(set) var awayTest: Bool?
    @Published private(set) var testing = false
    private var awayWatch: Task<Void, Never>?

    func watchAway(_ on: Bool) {
        awayWatch?.cancel()
        guard on else { return }
        awayTest = nil
        awayWatch = Task {
            while !Task.isCancelled, var c = console {
                let t = await background { [c] () -> Tailscale in
                    let t = tailscale(on: c.home)
                    return t == .missing && !c.away.isEmpty ? tailscale(on: c.away) : t
                }
                if Task.isCancelled { return }
                tailscaleState = t
                // An address the user typed is left alone.
                if case .running(let ip) = t, ip != c.away, c.away.isEmpty || isAwayAddress(c.away), !c.away.hasSuffix(".ts.net") {
                    c.away = ip
                    update(c)
                }
                try? await Task.sleep(nanoseconds: 3_000_000_000)
            }
        }
    }

    func testAway() {
        guard var c = console, !testing else { return }
        testing = true
        awayTest = nil
        c.home = ""
        Task {
            awayTest = await background { [c] in findRoute(c, timeout: 5000) } != nil
            testing = false
        }
    }

    func setAway(_ address: String) {
        guard var c = console else { return }
        c.away = address.trimmingCharacters(in: .whitespacesAndNewlines)
        update(c)
        awayTest = nil
    }
}
