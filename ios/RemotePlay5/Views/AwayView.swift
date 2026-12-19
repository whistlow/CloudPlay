// SPDX-License-Identifier: LicenseRef-AGPL-3.0-only-OpenSSL

import SwiftUI

struct AwayView: View {
    @EnvironmentObject private var model: AppModel
    @Environment(\.openURL) private var open
    @State private var own = false
    @State private var address = ""

    var body: some View {
        ScrollView {
            if let c = model.console {
                VStack(alignment: .leading, spacing: 22) {
                    Text("Tailscale is a free private network. With it on your PS5 and on this iPhone, they find each other from anywhere, with nothing to change on your router.").quiet()
                    if c.away.isEmpty || isAwayAddress(c.away) {
                        Step(number: 1, title: "Tailscale on your PS5", done: onConsole(c)) { console(c) }
                        Step(number: 2, title: "Tailscale on this iPhone", done: model.awayTest == true) {
                            Text("Install it, log in with the same account, and leave it connected.").quiet()
                            QuietButton("Get Tailscale") { open(URL(string: "https://apps.apple.com/app/tailscale/id1470499037")!) }
                        }
                        Step(number: 3, title: "Check that it works", done: model.awayTest == true) { test(c) }
                    } else {
                        Panel {
                            Text("Using \(c.away)").font(.headline).foregroundStyle(Ink.text)
                            test(c)
                        }
                    }
                    Notice("Before you leave for work: leave your PS5 on, with rest mode turned off in its power saving settings. It can't be woken from outside, and Tailscale has to be loaded again after every restart.", color: Ink.far)
                    if own { other(c) } else { Button("Use another address") { own = true; address = c.away }.foregroundStyle(Ink.far) }
                }
                .padding(20).readable()
            }
        }
        .background(Backdrop())
        .navigationTitle("Play away from home")
        .navigationBarTitleDisplayMode(.large)
        .onAppear { model.watchAway(true) }
        .onDisappear { model.watchAway(false) }
    }

    private func onConsole(_ c: Console) -> Bool {
        switch model.tailscaleState {
        case .running: return true
        case .locked: return !c.away.isEmpty
        default: return false
        }
    }

    @ViewBuilder private func console(_ c: Console) -> some View {
        switch model.tailscaleState {
        case .unknown: Text("Checking").quiet()
        case .missing: LoadTailscale(host: c.home, missing: true)
        case .starting: Text("It's starting.").quiet()
        case .locked: Text("It's running, but its page has a password. Type the PS5's Tailscale address under Use another address.").quiet()
        case .needsLogin(let url):
            Text("It's running. Log it in to your Tailscale account.").quiet()
            QuietButton("Log in") { open(url) }
        case .running(let ip): Text("Running at \(ip).").quiet()
        }
    }

    @ViewBuilder private func test(_ c: Console) -> some View {
        if model.testing {
            Busy("Trying \(c.away)")
        } else if model.awayTest == true {
            Text("Your PS5 answered at \(c.away). You're set.").font(.subheadline).foregroundStyle(Ink.near)
        } else if model.awayTest == false {
            Text("No answer from \(c.away). Check that Tailscale is connected on this iPhone, with the same account.").font(.subheadline).foregroundStyle(Ink.lost)
        } else {
            Text(c.away.isEmpty ? "This can start once your PS5 is logged in." : "You can do this at home too.").quiet()
        }
        QuietButton(model.awayTest == nil ? "Test" : "Test again") { model.testAway() }.disabled(c.away.isEmpty || model.testing)
    }

    private func other(_ c: Console) -> some View {
        Panel {
            Text("Use another address").font(.headline).foregroundStyle(Ink.text)
            Text("For your own VPN, or ports you opened on your router. Those are TCP 9295 and UDP 9295, 9296, 9297 and 9302, all to \(c.home.isEmpty ? "your PS5" : c.home).").quiet()
            EntryField("Address or name", text: $address)
            QuietButton("Save") { model.setAway(address) }.disabled(address.trimmingCharacters(in: .whitespaces) == c.away)
            if address.isEmpty, !c.away.isEmpty { Text("Saving it empty goes back to Tailscale.").quiet() }
        }
    }
}
