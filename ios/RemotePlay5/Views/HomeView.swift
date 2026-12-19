// SPDX-License-Identifier: LicenseRef-AGPL-3.0-only-OpenSSL

import SwiftUI

struct RootView: View {
    @EnvironmentObject private var model: AppModel

    var body: some View {
        NavigationStack(path: $model.path) {
            HomeView()
                .navigationDestination(for: AppModel.Screen.self) { screen in
                    switch screen {
                    case .pair(let console): PairView(target: console)
                    case .away: AwayView()
                    case .settings: SettingsView()
                    case .about: AboutView()
                    }
                }
        }
        .fullScreenCover(item: $model.stream) { info in
            StreamView(connectInfo: info) { model.streamEnded(reconnect: $0) }
        }
        .alert("RemotePlay5", isPresented: Binding(get: { model.playError != nil }, set: { if !$0 { model.playError = nil } })) {
            Button("OK") {}
        } message: {
            Text(model.playError ?? "")
        }
    }
}

struct HomeView: View {
    @EnvironmentObject private var model: AppModel

    private var link: LinkPicture.Link {
        guard model.console != nil else { return .looking }
        switch model.reach {
        case .looking: return .looking
        case .none: return .lost
        case .found(let r): return r.away ? .far : .near
        }
    }

    var body: some View {
        GeometryReader { g in
            let wide = g.size.width >= 600
            ScrollView {
                Group {
                    if let c = model.console {
                        if wide {
                            HStack(alignment: .center, spacing: 44) {
                                status(c, low: g.size.height < 420).frame(maxWidth: .infinity)
                                actions(c).frame(maxWidth: .infinity)
                            }
                        } else {
                            VStack(alignment: .leading, spacing: 30) { status(c); actions(c) }
                        }
                    } else {
                        FindView(wide: wide)
                    }
                }
                .padding(.horizontal, wide ? 32 : 20).padding(.vertical, 16)
                .frame(maxWidth: 1100).frame(maxWidth: .infinity)
                .frame(minHeight: model.console != nil && wide ? g.size.height : nil)
            }
            .scrollBounceBehaviorIfPossible()
        }
        .background(Backdrop(glow: LinkPicture.color(link)))
        .navigationTitle("RemotePlay5")
        .navigationBarTitleDisplayMode(.inline)
        .toolbar {
            ToolbarItem(placement: .topBarTrailing) {
                Button { model.path = [.settings] } label: { Image(systemName: "gearshape") }.accessibilityLabel("Settings")
            }
        }
    }

    /// low: a phone on its side, where a big picture would push the words off the screen
    private func status(_ c: Console, low: Bool = false) -> some View {
        let line: String
        switch model.reach {
        case .looking: line = "Looking for it"
        case .none: line = "Can't reach it"
        case .found(let r): line = r.resting ? "In rest mode" : r.away ? "Ready, away from home" : "Ready, on your home network"
        }
        return VStack(alignment: .leading, spacing: 4) {
            LinkPicture(link: link).frame(height: low ? 110 : 170).padding(.bottom, low ? 4 : 14)
            Text(c.name).font(.largeTitle.weight(.semibold)).foregroundStyle(Ink.text).accessibilityAddTraits(.isHeader)
            Text(line).font(.title3).foregroundStyle(LinkPicture.color(link))
            if let game = model.route?.game, !game.isEmpty { Text("Running \(game)").quiet() }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }

    private func actions(_ c: Console) -> some View {
        VStack(spacing: 12) {
            if let starting = model.starting {
                Panel {
                    HStack {
                        Busy(starting)
                        Spacer()
                        Button("Cancel") { model.cancelPlay() }.foregroundStyle(Ink.far)
                    }
                }
            } else {
                BigButton(model.route?.resting == true ? "Wake and play" : "Play") { model.play() }
            }
            if model.reach == .none, model.starting == nil {
                Notice(c.away.isEmpty
                    ? "At home: check that your PS5 is on, and that this iPhone is on the same Wi-Fi. RemotePlay5 also needs Local Network turned on in its iPhone settings.\n\nAway from home: that needs setting up once, while you're at home."
                    : "Check three things:\n•  Your PS5 is on, not in rest mode.\n•  Tailscale is loaded on it. It stops whenever the PS5 restarts.\n•  Tailscale is connected on this iPhone.")
            }
            LinkRow(title: "Play away from home", detail: c.away.isEmpty ? "Not set up yet" : "Set up for \(c.away)",
                    detailColor: c.away.isEmpty ? Ink.lost : Ink.dim) { model.path = [.away] }
            LinkRow(title: "Picture", detail: "Home \(model.homeQuality.label), away \(model.awayQuality.label)") { model.path = [.settings] }
        }
    }
}

private extension View {
    @ViewBuilder func scrollBounceBehaviorIfPossible() -> some View {
        if #available(iOS 16.4, *) { scrollBounceBehavior(.basedOnSize) } else { self }
    }
}

private struct FindView: View {
    let wide: Bool
    @EnvironmentObject private var model: AppModel
    @State private var address = ""

    var body: some View {
        Group {
            if wide {
                HStack(alignment: .top, spacing: 44) { intro.frame(maxWidth: .infinity); list.frame(maxWidth: .infinity) }
            } else {
                VStack(alignment: .leading, spacing: 22) { intro; list }
            }
        }
        .onAppear { model.scan(true) }
        .onDisappear { model.scan(false) }
    }

    private var intro: some View {
        VStack(alignment: .leading, spacing: 6) {
            LinkPicture(link: .looking).frame(height: wide ? 170 : 130).padding(.bottom, 12)
            Text("Add your PS5").font(.largeTitle.weight(.semibold)).foregroundStyle(Ink.text).accessibilityAddTraits(.isHeader)
            Text("Do this at home, on the same Wi-Fi as the PS5, with the PS5 on.").quiet()
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }

    private var list: some View {
        VStack(spacing: 12) {
            if (model.nearby ?? []).isEmpty {
                Panel {
                    Busy("Looking for your PS5")
                    if model.nearby != nil {
                        Text("Nothing yet. If your iPhone asked about finding devices on your local network, allow it. On the PS5, check that Remote Play is on: Settings, System, Remote Play, Enable Remote Play.").quiet()
                    }
                }
            }
            ForEach(model.nearby ?? []) { n in
                LinkRow(title: n.name, detail: n.host) { model.path = [.pair(n)] }
            }
            Panel {
                Text("Or type its address").font(.subheadline).foregroundStyle(Ink.dim)
                EntryField("192.168.1.20", text: $address)
                QuietButton("Use this address") {
                    model.path = [.pair(Nearby(host: address.trimmingCharacters(in: .whitespaces), name: "PS5", mac: ""))]
                }
                .disabled(address.trimmingCharacters(in: .whitespaces).isEmpty)
            }
        }
    }
}

struct EntryField: View {
    let prompt: String
    @Binding var text: String
    var digits = false
    @FocusState private var focused: Bool
    init(_ prompt: String, text: Binding<String>, digits: Bool = false) { self.prompt = prompt; _text = text; self.digits = digits }

    var body: some View {
        TextField(prompt, text: $text)
            .focused($focused)
            .keyboardType(digits ? .numberPad : .URL).textInputAutocapitalization(.never).autocorrectionDisabled()
            .padding(.horizontal, 14).frame(minHeight: 48)
            .background(Ink.field.opacity(0.7), in: RoundedRectangle(cornerRadius: 14, style: .continuous))
            .contentShape(Rectangle())
            .onTapGesture { focused = true } // the whole box, not only its line of text
    }
}
