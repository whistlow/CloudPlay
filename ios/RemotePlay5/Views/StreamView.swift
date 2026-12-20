// SPDX-License-Identifier: LicenseRef-AGPL-3.0-only-OpenSSL
// Stream screen matching Android's StreamActivity

import SwiftUI
import UIKit
import os.log

private let streamViewLog = OSLog(subsystem: "com.whistlow.remoteplay5", category: "StreamView")

enum DisplayMode: String, CaseIterable {
    case fit = "Fit"
    case zoom = "Zoom"
    case stretch = "Stretch"
}

struct StreamView: View {
    let connectInfo: StreamConnectInfo
    /// Called once when the stream is over, with whether the user wants to connect again.
    let ended: (_ reconnect: Bool) -> Void
    @StateObject private var session: StreamSession
    @State private var showOverlay = true
    @State private var displayMode: DisplayMode = .fit
    @State private var onScreenControls: Bool
    @State private var touchpadOnly: Bool
    @State private var showStats: Bool
    @State private var statsText: String = ""
    /// Previous cumulative dropped-frame total so the overlay can show drops *this tick*
    /// (per second) instead of a lifetime total. -1 = uninitialized.
    @State private var lastDroppedFrames: Int64 = -1
    @State private var showQuitAlert = false
    @State private var showErrorAlert = false
    @State private var errorMessage = ""
    @State private var showPinAlert = false
    @State private var pinIncorrect = false
    @State private var pinEntry = ""
    @State private var videoHostView: StreamVideoUIView?
    @State private var hideOverlayTask: Task<Void, Never>?
    @State private var pipClosedByUser = false
    @State private var pipIsPossible = false
    @State private var leaving: Task<Void, Never>?
    @State private var leavingTime = UIBackgroundTaskIdentifier.invalid
    @State private var endedByLeaving = false

    init(connectInfo: StreamConnectInfo, ended: @escaping (_ reconnect: Bool) -> Void) {
        self.connectInfo = connectInfo
        self.ended = ended
        let prefs = StreamPreferences.load()
        let tpOnly = prefs.touchpadOnlyEnabled
        let fullOn = prefs.onScreenControlsEnabled
        _onScreenControls = State(initialValue: tpOnly ? false : fullOn)
        _touchpadOnly = State(initialValue: tpOnly)
        _showStats = State(initialValue: prefs.streamStatsOverlayEnabled)
        _session = StateObject(wrappedValue: StreamSession(connectInfo: connectInfo, input: StreamInput()))
    }

    private func persistStreamOverlayPreferences() {
        var p = StreamPreferences.load()
        p.onScreenControlsEnabled = onScreenControls
        p.touchpadOnlyEnabled = touchpadOnly
        p.streamStatsOverlayEnabled = showStats
        p.save()
    }

    private var isConnected: Bool {
        if case .connected = session.state { return true }
        return false
    }

    /// Single compact top row with short labels, e.g.
    /// "4.7 Mbps • PL 1.1% • DF/s 0 • 60 FPS • 90 ms • 1280×720".
    private func updateStats() {
        // No native read unless the overlay is actually showing — zero cost when off.
        guard showStats, isConnected, let m = session.metrics() else { return }
        let drops: Int64 = lastDroppedFrames < 0 ? 0 : max(0, Int64(m.droppedFrames) - lastDroppedFrames)
        lastDroppedFrames = Int64(m.droppedFrames)
        var parts: [String] = []
        parts.append(String(format: "%.1f Mbps", m.bitrateMbps))
        parts.append(String(format: "PL %.1f%%", m.packetLoss * 100.0))
        parts.append("DF/s \(drops)")
        parts.append(String(format: "%.0f FPS", m.fps))
        if m.rttMs > 0 { parts.append(String(format: "%.0f ms", m.rttMs)) }
        parts.append("\(m.width)×\(m.height)")
        statsText = parts.joined(separator: "   •   ")
    }

    // In three parts, because the compiler gives up on all of it at once.
    var body: some View {
        running
        .alert("Stream ended", isPresented: $showQuitAlert) {
            Button("Reconnect") { ended(true) }
            Button("Close", role: .cancel) { ended(false) }
        } message: {
            Text(quitMessage)
        }
        .alert("Couldn't connect", isPresented: $showErrorAlert) {
            Button("Try again") { ended(true) }
            Button("Close", role: .cancel) { ended(false) }
        } message: {
            Text(errorMessage)
        }
        .onChange(of: pipClosedByUser) { closed in
            if closed { ended(false) }
        }
        .onReceive(session.pipManager.$isPossible) { possible in
            pipIsPossible = possible
        }
        .onReceive(NotificationCenter.default.publisher(for: UIApplication.didEnterBackgroundNotification)) { _ in left() }
        .onReceive(NotificationCenter.default.publisher(for: UIApplication.willEnterForegroundNotification)) { _ in cameBack() }
        .onReceive(NotificationCenter.default.publisher(for: UIApplication.willTerminateNotification)) { _ in
            session.pause()
            Thread.sleep(forTimeInterval: 1) // the app is gone after this, so the goodbye has to leave now
        }
    }

    /// The app was left or the phone locked. A short look elsewhere keeps the stream; otherwise it ends
    /// properly, before iOS freezes the app and the console waits for someone who is not there.
    private func left() {
        leaving?.cancel()
        stopLeavingTime()
        leavingTime = UIApplication.shared.beginBackgroundTask(withName: "Leaving the stream") {
            endedByLeaving = true
            session.pause()
            stopLeavingTime()
        }
        leaving = Task {
            try? await Task.sleep(nanoseconds: 5_000_000_000)
            if Task.isCancelled { return }
            if !session.pipManager.isActive {
                endedByLeaving = true
                session.pause()
            }
            stopLeavingTime()
        }
    }

    private func cameBack() {
        leaving?.cancel()
        stopLeavingTime()
        // Picks up where it was, without asking.
        if endedByLeaving { ended(true) }
    }

    private func stopLeavingTime() {
        if leavingTime != .invalid { UIApplication.shared.endBackgroundTask(leavingTime) }
        leavingTime = .invalid
    }

    private var quitMessage: String {
        guard case .quit(let reason, let detail) = session.state else { return "The stream stopped." }
        let text = String(cString: rp5_quit_text(reason))
        if let detail, !detail.isEmpty { return text + "\n" + detail }
        return text
    }

    private var picture: some View {
        ZStack {
            Color.black.ignoresSafeArea()

            // Full-screen video bounds; fit/zoom/stretch come only from AVLayerVideoGravity (matches Android
            // SurfaceView in a full-screen AspectRatioFrameLayout — a fixed 16:9 SwiftUI box made fit≈zoom for 16:9 streams).
            StreamVideoView(
                aspectRatio: CGFloat(connectInfo.videoWidth) / CGFloat(max(connectInfo.videoHeight, 1)),
                displayMode: displayMode
            ) { view in
                videoHostView = view
                session.attachToView(view)
            }
            .frame(maxWidth: .infinity, maxHeight: .infinity)
            .ignoresSafeArea()
            .clipped()

            // Always show at least PS when full/touchpad controls are off (no tap-to-show overlay anymore).
            StreamTouchControlsOverlayRepresentable(
                mode: touchpadOnly ? .touchpadOnly : (onScreenControls ? .full : .psOnly),
                streamInput: session.input,
                onPSButtonPressed: {
                    showOverlay = true
                    scheduleHideOverlay()
                }
            )
            .frame(maxWidth: .infinity, maxHeight: .infinity)
            .ignoresSafeArea()
            .allowsHitTesting(true)

            // Performance stats overlay: single top-centered row. Stays visible while
            // toggled on and connected, independent of the auto-hiding control bar.
            if showStats, isConnected {
                VStack {
                    Text(statsText)
                        .font(.system(size: 12, weight: .regular, design: .monospaced))
                        .foregroundColor(.white)
                        .lineLimit(1)
                        .fixedSize()
                        .padding(.horizontal, 12)
                        .padding(.vertical, 5)
                        .background(Color.black.opacity(0.4))
                        .cornerRadius(6)
                        .padding(.top, 1)
                        .allowsHitTesting(false)
                    Spacer()
                }
                .transition(.opacity)
            }

            // Bottom overlay bar (matches Android's stream overlay)
            if showOverlay {
                VStack {
                    Spacer()
                    overlayBar
                }
                .transition(.move(edge: .bottom))
            }

            if case .connecting = session.state {
                VStack(spacing: 18) {
                    ProgressView().controlSize(.large).tint(.white)
                    Text(session.connectionPhase.isEmpty ? "Connecting" : session.connectionPhase)
                        .font(.headline)
                        .foregroundColor(.white)
                        .multilineTextAlignment(.center)
                    Button("Cancel") {
                        session.pause()
                        ended(false)
                    }
                    .foregroundColor(Ink.far)
                }
                .frame(maxWidth: .infinity, maxHeight: .infinity)
                .background(Color.black.opacity(0.7))
            }

            // PIN entry in-stream (not .alert TextField, not fullScreenCover): those paths use separate UIKit
            // controllers that can force portrait and fight AppOrientationLock, then crash when rotating back.
            if showPinAlert {
                LoginPinEntryView(
                    pinIncorrect: pinIncorrect,
                    pinEntry: $pinEntry,
                    onSubmit: {
                        let pin = pinEntry
                        pinEntry = ""
                        showPinAlert = false
                        session.sendLoginPin(pin)
                    },
                    onCancel: {
                        pinEntry = ""
                        showPinAlert = false
                        session.pause()
                        ended(false)
                    }
                )
                .zIndex(20_000)
                .allowsHitTesting(true)
            }
        }
    }

    private var running: some View {
        picture
        // NavigationStack / fullScreenCover still propose safe-area-inset size to children; expand to physical edges
        // so zoom (resizeAspectFill) can use full width (Android SurfaceView is match_parent).
        .ignoresSafeArea()
        .statusBar(hidden: true)
        .persistentSystemOverlays(.hidden)
        .defersSystemGestures(on: .all)
        .background(GeometryReader { g in
            Color.clear.onChange(of: g.size) { _ in AppDelegate.turn() }
        })
        .onAppear {
            // Match Android StreamActivity userLandscape (async so presentation from parent is committed).
            DispatchQueue.main.async { AppDelegate.streaming = true }
            session.pipManager.pipClosedByUser = { [weak session] in
                session?.pause()
                pipClosedByUser = true
            }
            UIApplication.shared.isIdleTimerDisabled = true // a controller does not keep the screen on
            session.resume()
            scheduleHideOverlay()
        }
        .onChange(of: onScreenControls) { on in
            if on { touchpadOnly = false }
            if !on && !touchpadOnly { session.input.clearTouchOverlayState() }
            persistStreamOverlayPreferences()
        }
        .onChange(of: touchpadOnly) { on in
            if on { onScreenControls = false }
            if !on && !onScreenControls { session.input.clearTouchOverlayState() }
            persistStreamOverlayPreferences()
        }
        .onChange(of: showStats) { on in
            if on { lastDroppedFrames = -1 } // first tick reads 0, not the lifetime total
            persistStreamOverlayPreferences()
        }
        // Refresh the overlay once per second to match libchiaki's CONNECTIONQUALITY
        // cadence. The closure no-ops (no native read) unless the overlay is showing.
        .onReceive(Timer.publish(every: 1, on: .main, in: .common).autoconnect()) { _ in
            updateStats()
        }
        .onDisappear {
            session.input.clearTouchOverlayState()
            AppDelegate.streaming = false
            UIApplication.shared.isIdleTimerDisabled = false
            if !session.pipManager.isActive {
                session.pause()
            }
        }
        .onChange(of: session.menuRequestToken) { _ in
            // OPTIONS+SHARE chord fired -> surface the in-stream menu (auto-hides), same as a tap.
            showOverlay = true
            scheduleHideOverlay()
        }
        .onChange(of: session.state) { newState in
            switch newState {
            case .connected:
                if let view = videoHostView {
                    session.attachToView(view)
                }
                lastDroppedFrames = -1 // reset stats baseline for the new session
            case .quit(_, _):
                showQuitAlert = true
            case .createError(let code, let message):
                errorMessage = message ?? "The stream couldn't start (code \(code))."
                showErrorAlert = true
            case .loginPinRequest(let incorrect):
                pinIncorrect = incorrect
                pinEntry = ""
                showPinAlert = true
            default:
                break
            }
        }
    }

    // MARK: - Overlay bar (matches Android's stream overlay: controls, display mode, disconnect)

    private var overlayBar: some View {
        HStack(spacing: 0) {
            ScrollView(.horizontal, showsIndicators: false) {
                HStack(spacing: 16) {
                    barToggle("Buttons", $onScreenControls)
                    barToggle("Touchpad only", $touchpadOnly)
                    barToggle("Stats", $showStats)
                    HStack(spacing: 0) {
                        displayModeButton(.fit, icon: "rectangle.arrowtriangle.2.inward")
                        displayModeButton(.zoom, icon: "arrow.up.left.and.arrow.down.right")
                        displayModeButton(.stretch, icon: "arrow.left.and.right")
                    }
                    if pipIsPossible {
                        Button { session.pipManager.startIfPossible() } label: {
                            Image(systemName: "pip.enter").frame(width: 44, height: 44)
                        }
                        .accessibilityLabel("Play in a small window")
                    }
                }
                .padding(.leading, 20)
                .padding(.trailing, 12)
            }
            // Outside the scrolling part, so it's never off the edge.
            Button("Disconnect") {
                session.pause()
                ended(false)
            }
            .font(.system(size: 15, weight: .semibold))
            .fixedSize()
            .frame(minHeight: 44)
            .padding(.leading, 12)
            .padding(.trailing, 20)
        }
        .foregroundColor(.white)
        .fixedSize(horizontal: false, vertical: true)
        .padding(.vertical, 4)
        .padding(.bottom, 8)
        .background(Color.black.opacity(0.65))
    }

    private func barToggle(_ title: String, _ on: Binding<Bool>) -> some View {
        Toggle(title, isOn: on).toggleStyle(.switch).font(.system(size: 14)).fixedSize()
    }

    private func displayModeButton(_ mode: DisplayMode, icon: String) -> some View {
        Button {
            displayMode = mode
        } label: {
            Image(systemName: icon)
                .font(.system(size: 14))
                .foregroundColor(displayMode == mode ? .accentColor : .white.opacity(0.7))
                .frame(width: 44, height: 44)
        }
        .accessibilityLabel(mode.rawValue)
    }

    private func scheduleHideOverlay() {
        hideOverlayTask?.cancel()
        hideOverlayTask = Task {
            try? await Task.sleep(nanoseconds: 4_000_000_000) // 4 seconds, matches Android
            if !Task.isCancelled {
                withAnimation { showOverlay = false }
            }
        }
    }
}

// MARK: - Login PIN entry (in-stream overlay; avoids UIAlertController and fullScreenCover)

private struct LoginPinEntryView: View {
    let pinIncorrect: Bool
    @Binding var pinEntry: String
    let onSubmit: () -> Void
    let onCancel: () -> Void
    @State private var keyboardBottomInset: CGFloat = 0

    var body: some View {
        ZStack {
            Color.black.opacity(0.92)
                .ignoresSafeArea()
            VStack(spacing: 18) {
                Text(pinIncorrect ? "That passcode was wrong" : "Enter your PS5 passcode")
                    .font(.title2.bold())
                    .foregroundStyle(.white)
                    .multilineTextAlignment(.center)
                Text(
                    pinIncorrect
                        ? "Try again with the passcode of your PS5 user."
                        : "It's the one you use to sign in to your user on the PS5."
                )
                .font(.body)
                .foregroundStyle(.white.opacity(0.88))
                .multilineTextAlignment(.center)
                TextField("Passcode", text: $pinEntry)
                    .keyboardType(.numberPad)
                    .textContentType(.oneTimeCode)
                    .multilineTextAlignment(.center)
                    .font(.system(size: 26, weight: .medium, design: .monospaced))
                    .padding(.vertical, 12)
                    .padding(.horizontal, 16)
                    .background(RoundedRectangle(cornerRadius: 12).fill(Color.white.opacity(0.15)))
                    .foregroundStyle(.white)
                    .frame(maxWidth: 280)
                    .onChange(of: pinEntry) { newValue in
                        let digits = String(newValue.filter(\.isNumber).prefix(4))
                        if digits != newValue {
                            pinEntry = digits
                        }
                    }
                HStack(spacing: 24) {
                    Button("Cancel", role: .cancel, action: onCancel)
                        .foregroundStyle(.white)
                    Button("Continue", action: onSubmit)
                        .buttonStyle(.borderedProminent)
                        .disabled(pinEntry.count != 4)
                }
            }
            .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .top)
            .padding(.horizontal, 28)
            .padding(.top, 52)
            .padding(.bottom, 20 + keyboardBottomInset)
        }
        .onReceive(NotificationCenter.default.publisher(for: UIResponder.keyboardWillChangeFrameNotification)) { note in
            guard let frame = note.userInfo?[UIResponder.keyboardFrameEndUserInfoKey] as? CGRect else { return }
            let duration = (note.userInfo?[UIResponder.keyboardAnimationDurationUserInfoKey] as? Double) ?? 0.25
            let inset = keyboardBottomOverlap(keyboardFrameScreen: frame)
            withAnimation(.easeOut(duration: duration)) {
                keyboardBottomInset = inset
            }
        }
        .onReceive(NotificationCenter.default.publisher(for: UIResponder.keyboardWillHideNotification)) { note in
            let duration = (note.userInfo?[UIResponder.keyboardAnimationDurationUserInfoKey] as? Double) ?? 0.25
            withAnimation(.easeOut(duration: duration)) {
                keyboardBottomInset = 0
            }
        }
    }

    private func keyboardBottomOverlap(keyboardFrameScreen: CGRect) -> CGFloat {
        guard let window = UIApplication.shared.connectedScenes
            .compactMap({ $0 as? UIWindowScene })
            .flatMap({ $0.windows })
            .first(where: { $0.isKeyWindow })
        else {
            return max(0, UIScreen.main.bounds.height - keyboardFrameScreen.minY)
        }
        let kbInWindow = window.convert(keyboardFrameScreen, from: nil)
        return max(0, window.bounds.maxY - kbInWindow.minY)
    }
}
