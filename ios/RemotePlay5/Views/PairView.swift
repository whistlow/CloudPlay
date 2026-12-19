// SPDX-License-Identifier: LicenseRef-AGPL-3.0-only-OpenSSL

import SwiftUI

let tailscaleSource = "https://raw.githubusercontent.com/neokuze/ps5-tailscale/main/payloads.json"

/// What went wrong with pairing, and what to do about it.
private func problem(_ code: String, _ detail: String) -> String {
    switch code {
    case "not-activated": return "The user signed in on your PS5 has no activated account, and Remote Play needs one. Activate it offline (for example with OffAct), restart the PS5, sign in as that user, then try again."
    case "device-limit": return "Your PS5 is paired with too many devices. Remove one in Settings, System, Remote Play, then try again."
    case "account": return "Your PS5 didn't accept the account ID. It has to be the one of the user signed in on the PS5 right now."
    case "pin": return "Your PS5 didn't accept the PIN. PINs last five minutes, so get a new one and try again."
    case "no-loader": return "Tailscale is running on your PS5, but it couldn't make a PIN because no ELF loader is running. Load your jailbreak's ELF loader, then try again."
    case "page-locked": return "The Tailscale page on your PS5 has a password, so RemotePlay5 can't ask it for a PIN. Open the page, press Make a PIN, and type the PIN here."
    case "page-old": return "The Tailscale payload on your PS5 can't make PINs. Use the one from the source below, or type a PIN."
    case "no-answer": return "Your PS5 didn't answer. Check that it's on and that Remote Play is enabled in Settings, System, Remote Play."
    case "console-timeout": return "Your PS5 took too long to make a PIN. Try again."
    case "pin-format": return "The PIN has 8 digits."
    case "account-format": return "That isn't an account ID. It looks like 1a2b3c4d5e6f7a8b, or 12 letters and digits ending in =."
    case "console": return "Your PS5 couldn't make a PIN: \(detail)"
    default: return detail.isEmpty ? "Pairing didn't work. Try again." : "Pairing didn't work: \(detail)"
    }
}

struct PairView: View {
    let target: Nearby
    @EnvironmentObject private var model: AppModel
    @State private var byHand = false
    @State private var pin = ""
    @State private var account = ""

    private var failure: (code: String, detail: String)? {
        if case .failed(let code, let detail) = model.pairStep { return (code, detail) } else { return nil }
    }

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 16) {
                Text("\(target.host). You only do this once. It doesn't use PSN.").quiet()
                if let f = failure, f.code != "no-page" { Notice(problem(f.code, f.detail)) }
                if model.pairStep == .gettingPin || model.pairStep == .registering {
                    Panel { Busy(model.pairStep == .gettingPin ? "Getting a PIN from your PS5" : "Pairing") }
                } else if !byHand {
                    if let f = failure, f.code == "no-page" || f.code == "page-old" { LoadTailscale(host: target.host, missing: f.code == "no-page") }
                    BigButton(failure == nil ? "Pair" : "Try again") { model.pair(host: target.host) }
                    QuietButton("I have a PIN", wide: true) { byHand = true }
                } else {
                    Panel {
                        Text("PIN").font(.subheadline).foregroundStyle(Ink.dim)
                        EntryField("8 digits", text: $pin, digits: true)
                        Text("Account ID").font(.subheadline).foregroundStyle(Ink.dim)
                        EntryField("1a2b3c4d5e6f7a8b", text: $account)
                        Text("Any PIN tool for jailbroken PS5s shows both. The account ID can be the 16 digit one from your activation tool, or the one ending in =.").quiet()
                    }
                    BigButton("Pair") { model.pair(host: target.host, pin: pin, account: account) }.disabled(pin.isEmpty || account.isEmpty)
                    QuietButton("Get the PIN from my PS5 instead", wide: true) { byHand = false }
                }
            }
            .padding(20).readable()
        }
        .background(Backdrop())
        .navigationTitle("Pair with \(target.name)")
        .navigationBarTitleDisplayMode(.large)
        .onDisappear { model.endPairing() }
    }
}

/// How to get the Tailscale payload onto the console. It makes the PIN, and later the way in from outside.
struct LoadTailscale: View {
    let host: String
    let missing: Bool
    @State private var copied = false
    @Environment(\.openURL) private var open

    var body: some View {
        Panel {
            Text(missing ? "Load Tailscale on your PS5 first" : "Get the newer Tailscale payload").font(.headline).foregroundStyle(Ink.text)
            Text("It's a free homebrew payload. It gives RemotePlay5 the pairing PIN, and it's also how you'll reach your PS5 from work.").quiet()
            Text("1.  In Payload Manager, open Settings, Manage Sources, Add Source.\n2.  Paste this link and add it.\n3.  Load Tailscale (Remote Play), then come back.")
                .font(.subheadline).foregroundStyle(Ink.text).fixedSize(horizontal: false, vertical: true)
            Text(tailscaleSource).font(.caption.monospaced()).foregroundStyle(Ink.dim).textSelection(.enabled)
            ViewThatFits(in: .horizontal) {
                HStack { buttons }
                VStack(alignment: .leading) { buttons }
            }
        }
    }

    @ViewBuilder private var buttons: some View {
        QuietButton(copied ? "Copied" : "Copy link") { UIPasteboard.general.string = tailscaleSource; copied = true }
        QuietButton("Open Payload Manager") { if let u = URL(string: "http://\(host):8084") { open(u) } }
    }
}
