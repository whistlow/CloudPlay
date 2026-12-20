// SPDX-License-Identifier: LicenseRef-AGPL-3.0-only-OpenSSL

import SwiftUI

struct SettingsView: View {
    @EnvironmentObject private var model: AppModel
    @State private var forget = false

    var body: some View {
        Form {
            quality("Picture at home", $model.homeQuality, note: nil)
            quality("Picture away from home", $model.awayQuality,
                    note: String(format: "About %.1f GB an hour. On cellular, that counts against your plan.", model.awayQuality.gbPerHour(model.hevc)))
            Section {
                Toggle("Better picture for the same data", isOn: $model.hevc)
            } footer: { Text("Uses H.265. Turn it off if the picture stays black.") }
            Section {
                Toggle("Buttons on the screen", isOn: $model.prefs.onScreenControlsEnabled)
                Toggle("Feel the on-screen buttons", isOn: $model.prefs.touchHapticsEnabled)
            } footer: { Text("Turn the buttons off when you play with a controller.") }
            Section {
                Toggle("Rumble", isOn: $model.prefs.rumbleEnabled)
                Toggle("DualSense trigger effects", isOn: $model.prefs.adaptiveTriggersEnabled)
                Toggle("Motion controls", isOn: $model.prefs.motionEnabled)
                Toggle("Swap ✕ and ○", isOn: $model.prefs.swapCrossMoon)
            } header: { Text("Controller") } footer: { Text("Create and Options together (Select and Start on other controllers) are the PS button.") }
            Section {
                NavigationLink("About", value: AppModel.Screen.about)
                if model.console != nil { Button("Forget this PS5", role: .destructive) { forget = true } }
            }
        }
        .scrollContentBackground(.hidden)
        .background(Backdrop())
        .navigationTitle("Settings")
        .onAppear { model.prefs = .load() } // the stream screen changes some of them too
        .confirmationDialog("Forget \(model.console?.name ?? "this PS5")?", isPresented: $forget, titleVisibility: .visible) {
            Button("Forget", role: .destructive) { model.forget() }
        } message: {
            Text("You'll have to pair with it again, at home or over Tailscale.")
        }
    }

    private func quality(_ title: String, _ q: Binding<Quality>, note: String?) -> some View {
        Section {
            Picker("Resolution", selection: q.height) {
                ForEach([360, 540, 720, 1080], id: \.self) { Text(verbatim: "\($0)p").tag($0) }
            }
            Picker("Smoothness", selection: q.fps) {
                Text("30 fps").tag(30)
                Text("60 fps").tag(60)
            }
            VStack(alignment: .leading) {
                HStack {
                    Text(q.wrappedValue.kbps == 0 ? "Automatic, \(q.wrappedValue.bitrate(model.hevc) / 1000) Mbps" : "\(q.wrappedValue.kbps / 1000) Mbps")
                    Spacer()
                    if q.wrappedValue.kbps != 0 { Button("Automatic") { q.wrappedValue.kbps = 0 }.buttonStyle(.borderless) }
                }
                Slider(value: Binding(get: { Double(q.wrappedValue.bitrate(model.hevc)) / 1000 },
                                      set: { q.wrappedValue.kbps = Int($0) * 1000 }), in: 2...30, step: 1) { Text("Data rate") }
            }
        } header: { Text(title) } footer: { if let note { Text(note) } }
    }
}

struct AboutView: View {
    @State private var license: String?
    @Environment(\.openURL) private var open

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 16) {
                Text("RemotePlay5 \(Bundle.main.infoDictionary?["CFBundleShortVersionString"] as? String ?? ""), made by Whistlow.").foregroundStyle(Ink.text)
                Text("The streaming comes from open source: Chiaki by Florian Märkl, chiaki-ng by Street Pea and contributors, and Pylux by ForWard Technologies. Reaching and pairing with a jailbroken PS5 relies on ps5-tailscale by holdmysocks and neokuze, which is loaded on the PS5 separately.").quiet()
                Text("RemotePlay5 is free software under the GNU Affero General Public License, version 3, with an exception for OpenSSL. You may use, change and share it under the same terms. It comes with no warranty.").quiet()
                Text("Not made or endorsed by Sony Interactive Entertainment. PlayStation and PS5 are its trademarks.").quiet()
                QuietButton("Source code", wide: true) { open(URL(string: "https://github.com/whistlow/CloudPlay/tree/remoteplay")!) }
                if let license {
                    Text(license).font(.system(size: 10, design: .monospaced)).foregroundStyle(Ink.dim)
                } else {
                    QuietButton("Read the license", wide: true) {
                        license = Bundle.main.url(forResource: "license", withExtension: "txt").flatMap { try? String(contentsOf: $0, encoding: .utf8) } ?? ""
                    }
                }
            }
            .padding(20).readable()
        }
        .background(Backdrop())
        .navigationTitle("About")
    }
}
