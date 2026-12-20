// SPDX-License-Identifier: LicenseRef-AGPL-3.0-only-OpenSSL
// Session lifecycle matching Android's StreamSession.kt exactly

import Combine
import Foundation
import UIKit
import os.log

private let sessionLog = OSLog(subsystem: "com.whistlow.remoteplay5", category: "StreamSession")

/// What a stream needs to know. The console is always a PS5.
struct StreamConnectInfo: Identifiable, Equatable {
    let id = UUID()
    var host: String
    var registKey: Data  // 16 bytes
    var morning: Data    // 16 bytes
    var videoWidth: UInt32
    var videoHeight: UInt32
    var videoMaxFps: UInt32
    var videoBitrate: UInt32
    var videoCodec: Int  // 0=H264, 1=H265
}

/// Snapshot of the live stream stats for the on-screen overlay. Every value is
/// computed in libchiaki (shared with Qt/Android) — the client only renders them.
struct StreamMetrics {
    let bitrateMbps: Double
    let packetLoss: Double // 0..1
    let droppedFrames: UInt64
    let fps: Double
    let rttMs: Double
    let width: Int
    let height: Int
}

@MainActor
final class StreamSession: ObservableObject {
    @Published private(set) var state: StreamState = .idle
    /// Shown on the connecting overlay (holepunch, STUN, session setup).
    @Published private(set) var connectionPhase: String = ""
    /// Bumped each time the OPTIONS+SHARE chord fires, so the view surfaces the in-stream menu.
    @Published private(set) var menuRequestToken: Int = 0

    let connectInfo: StreamConnectInfo
    let input: StreamInput
    let pipManager = PictureInPictureManager()
    private var sessionRef: ChiakiSessionRef?
    private var videoDecoder: PyluxVideoDecoder?
    /// Stored view so we can attach when decoder becomes available (matches Android's stored surface).
    private weak var pendingVideoView: StreamVideoUIView?
    private var eventReceiver: SessionEventReceiver?
    /// Set by shutdown(), cleared by resume(). Session creation runs detached (and
    /// chiaki_session_init can block in DNS for seconds); without this flag a shutdown
    /// landing in that window would let the freshly created session start and stream
    /// with no owner left to stop it.
    private var isShutDown = false
    /// Chiaki `CHIAKI_EVENT_RUMBLE` → Core Haptics (when `rumbleEnabled`).
    private var rumbleFeedback: StreamRumbleFeedback?
    /// Cached from `StreamPreferences` (refreshed on `resume()` and `.streamPreferencesDidChange`) — avoids keychain read on every rumble packet.
    private var rumbleEffectsEnabled: Bool
    /// Rumble strength percent (0–500, 100 = 1x), cached like `rumbleEffectsEnabled`.
    private var rumbleIntensity: Int
    /// Console-side DualSense intensity settings (HapticIntensity/TriggerIntensity
    /// events), applied like Qt: rumble amplitude is scaled, trigger effects are
    /// scaled and fully skipped when the console says Off.
    private var consoleRumbleScale: Float = 1.0
    private var consoleTriggerScale: Float = 1.0

    /// Qt's multipliers for ChiakiDualSenseEffectIntensity (0=Off,1=Strong,2=Medium,3=Weak).
    private static func intensityScale(_ raw: Int32) -> Float {
        switch raw {
        case 0: return 0
        case 2: return 0.5
        case 3: return 0.33
        default: return 1.0
        }
    }
    private var adaptiveTriggersEnabled: Bool
    private var streamPrefsObserver: NSObjectProtocol?

    init(connectInfo: StreamConnectInfo, input: StreamInput) {
        self.connectInfo = connectInfo
        self.input = input
        let prefs = StreamPreferences.load()
        rumbleEffectsEnabled = prefs.rumbleEnabled
        rumbleIntensity = prefs.rumbleIntensity
        adaptiveTriggersEnabled = prefs.adaptiveTriggersEnabled
        input.controllerStateChangedCallback = { [weak self] statePtr in
            guard let self = self, let ref = self.sessionRef else { return }
            _ = chiaki_session_bridge_set_controller_state(ref, statePtr)
        }
        streamPrefsObserver = NotificationCenter.default.addObserver(
            forName: .streamPreferencesDidChange,
            object: nil,
            queue: .main
        ) { [weak self] _ in
            Task { @MainActor [weak self] in
                let prefs = StreamPreferences.load()
                self?.rumbleEffectsEnabled = prefs.rumbleEnabled
                self?.rumbleIntensity = prefs.rumbleIntensity
                let triggers = prefs.adaptiveTriggersEnabled
                if self?.adaptiveTriggersEnabled == true && !triggers {
                    StreamTriggerFeedback.reset(controller: self?.input.currentController) // don't leave a resistance latched
                }
                self?.adaptiveTriggersEnabled = triggers
            }
        }
    }

    deinit {
        if let obs = streamPrefsObserver {
            NotificationCenter.default.removeObserver(obs)
        }
    }

    func resume() {
        guard state == .idle else { return }
        isShutDown = false
        let resumePrefs = StreamPreferences.load()
        rumbleEffectsEnabled = resumePrefs.rumbleEnabled
        rumbleIntensity = resumePrefs.rumbleIntensity
        state = .connecting
        connectionPhase = "Connecting to your PS5"
        let info = connectInfo
        Task { [weak self] in
            try? await Task.sleep(nanoseconds: 6_000_000_000)
            guard let self, self.state == .connecting else { return }
            self.connectionPhase = "Still connecting. Your PS5 may be closing your last session."
        }
        Task.detached(priority: .userInitiated) { [weak self] in
            await self?.createAndStartSession(connectInfo: info)
        }
    }

    func pause() {
        shutdown()
    }

    func shutdown() {
        os_log(.default, log: sessionLog, "%{public}s", "[StreamSession] shutdown: session=\(sessionRef != nil)")
        isShutDown = true
        pipManager.tearDown()
        rumbleFeedback?.shutdown()
        rumbleFeedback = nil
        if let ref = sessionRef {
            sessionRef = nil
            // Stop signals the session thread to exit. The owning join task (started in
            // createAndStartSession) will unblock and handle free.
            Closing.begin(ref)
            chiaki_session_bridge_stop(ref)
        } else {
            eventReceiver?.invalidate()
        }
        eventReceiver = nil
        // Do NOT nil videoDecoder here: session callback may still run until chiaki_session_bridge_join
        // completes. The join task (started in createAndStartSession) will nil it.
        connectionPhase = ""
        state = .idle
    }

    func sendLoginPin(_ pin: String) {
        guard let ref = sessionRef else { return }
        let pinBytes = Array(pin.utf8)
        _ = chiaki_session_bridge_set_login_pin(ref, pinBytes, pinBytes.count)
    }

    /// Latest live stream metrics for the stats overlay, or nil if no session is active.
    func metrics() -> StreamMetrics? {
        guard let ref = sessionRef else { return nil }
        var m = ChiakiSessionBridgeMetrics()
        chiaki_session_bridge_get_metrics(ref, &m)
        return StreamMetrics(
            bitrateMbps: m.bitrate_mbps,
            packetLoss: m.packet_loss,
            droppedFrames: m.dropped_frames,
            fps: m.fps,
            rttMs: m.rtt_ms,
            width: Int(m.width),
            height: Int(m.height)
        )
    }

    /// Attach display layer for video output. Call when view is ready and again when session connects.
    /// Stores view so we can attach when decoder becomes available (matches Android's stored surface).
    func attachToView(_ view: StreamVideoUIView) {
        pendingVideoView = view
        let layer = view.videoDisplayLayer
        let bounds = layer?.bounds ?? .zero
        os_log(.default, log: sessionLog, "[StreamSession] attachToView decoder=%{public}@ layer=%{public}@ view.bounds=%.0fx%.0f",
               videoDecoder != nil ? "set" : "nil", layer != nil ? "ok" : "nil", bounds.width, bounds.height)
        videoDecoder?.setDisplayLayer(layer)
        if let layer = layer {
            pipManager.configure(with: layer)
        }
    }

    // MARK: - Session event handling

    /// `quitReasonStr` arrives separately because `event.quit_reason_str` is a
    /// borrowed C pointer only valid during the callback — the receiver block
    /// copies it into a String before hopping to the main actor.
    private func handleSessionEvent(_ event: ChiakiSessionBridgeEvent, quitReasonStr: String?) {
        switch event.type.rawValue {
        case 0: // ChiakiSessionBridgeEventConnected
            os_log(.default, log: sessionLog, "[StreamSession] Session connected — video starting")
            connectionPhase = ""
            state = .connected
            input.resendMergedControllerStateIfNeeded()
            rumbleFeedback?.shutdown()
            rumbleFeedback = StreamRumbleFeedback(input: input)
            rumbleFeedback?.prepare()
        case 16: // ChiakiSessionBridgeEventPsChord -> surface the in-stream menu
            os_log(.default, log: sessionLog, "[StreamSession] PS chord fired -> requesting in-stream menu")
            menuRequestToken &+= 1
        case 8: // ChiakiSessionBridgeEventRumble
            rumbleFeedback?.applyRumble(
                left: event.rumble_left,
                right: event.rumble_right,
                rumbleEnabled: rumbleEffectsEnabled,
                intensityPercent: Int(Float(rumbleIntensity) * consoleRumbleScale)
            )
        case 10: // ChiakiSessionBridgeEventTriggerEffects
            // Mirror Qt: skip entirely when the console's trigger intensity is Off.
            if adaptiveTriggersEnabled && consoleTriggerScale > 0 {
                let l = withUnsafeBytes(of: event.trigger_left) { Array($0) }
                let r = withUnsafeBytes(of: event.trigger_right) { Array($0) }
                StreamTriggerFeedback.apply(controller: input.currentController,
                                            typeLeft: event.trigger_type_left, left: l,
                                            typeRight: event.trigger_type_right, right: r,
                                            intensityScale: consoleTriggerScale)
            }
        case 14: // ChiakiSessionBridgeEventHapticIntensity (console setting)
            consoleRumbleScale = Self.intensityScale(event.effect_intensity)
        case 15: // ChiakiSessionBridgeEventTriggerIntensity (console setting)
            consoleTriggerScale = Self.intensityScale(event.effect_intensity)
            if consoleTriggerScale == 0 {
                StreamTriggerFeedback.reset(controller: input.currentController)
            }
        case 9: // ChiakiSessionBridgeEventQuit
            rumbleFeedback?.shutdown()
            rumbleFeedback = nil
            StreamTriggerFeedback.reset(controller: input.currentController)
            let quitMsg = quitReasonStr ?? String(format: "reason=0x%08x", event.quit_reason)
            os_log(.error, log: sessionLog, "[StreamSession] Session quit: %{public}s", quitMsg)
            state = .quit(reason: event.quit_reason, reasonString: quitReasonStr)
        case 1: // ChiakiSessionBridgeEventLoginPinRequest
            connectionPhase = ""
            state = .loginPinRequest(pinIncorrect: event.login_pin_incorrect)
        default:
            break
        }
    }

    /// Shared receiver setup: copy the C event struct and hand it to
    /// handleSessionEvent on the main actor.
    private nonisolated func makeSessionEventReceiver() -> SessionEventReceiver {
        let receiver = SessionEventReceiver()
        receiver.eventBlock = { [weak self] eventPtr in
            guard let self = self, let eventPtr = eventPtr else { return }
            let event = eventPtr.assumingMemoryBound(to: ChiakiSessionBridgeEvent.self).pointee
            // quit_reason_str points into memory the lib frees right after this
            // callback returns — copy it NOW, before the async hop.
            let quitReasonStr = event.quit_reason_str.map { String(cString: $0) }
            Task { @MainActor in
                self.handleSessionEvent(event, quitReasonStr: quitReasonStr)
            }
        }
        return receiver
    }

    // MARK: - Create and start native session

    private nonisolated func createAndStartSession(connectInfo: StreamConnectInfo) async {
        let receiver = makeSessionEventReceiver()

        let decoder = PyluxVideoDecoder(
            width: Int32(connectInfo.videoWidth),
            height: Int32(connectInfo.videoHeight),
            codec: PyluxVideoCodec(rawValue: connectInfo.videoCodec == 1 ? 1 : 0)!
        )

        var cInfo = ChiakiSessionBridgeConnectInfo()
        var err: Int32 = 0

        let ref: ChiakiSessionRef? = connectInfo.host.withCString { hostPtr in
            cInfo.host = hostPtr
            cInfo.ps5 = true
            cInfo.video_width = connectInfo.videoWidth
            cInfo.video_height = connectInfo.videoHeight
            cInfo.video_max_fps = connectInfo.videoMaxFps
            cInfo.video_bitrate = connectInfo.videoBitrate
            cInfo.video_codec = Int32(connectInfo.videoCodec)
            // Always true: a PS5 sends rumble ONLY as DualSense haptic audio (a DualShock4-declared
            // client gets no motor data at all). The haptics sink below converts the haptic audio
            // back to normal rumble events.
            cInfo.enable_dualsense = true
            _ = withUnsafeMutableBytes(of: &cInfo.regist_key) { buf in
                connectInfo.registKey.copyBytes(to: buf, count: min(16, connectInfo.registKey.count))
            }
            _ = withUnsafeMutableBytes(of: &cInfo.morning) { buf in
                connectInfo.morning.copyBytes(to: buf, count: min(16, connectInfo.morning.count))
            }
            return withUnsafeMutablePointer(to: &cInfo) { ptr in
                chiaki_session_bridge_create(ptr, pylux_session_event_callback, receiver.retainedOpaquePointer(), &err)
            }
        }

        guard let ref = ref else {
            let capturedErr = err
            receiver.invalidate() // the create call already took the self-retain
            await MainActor.run { [weak self] in
                self?.connectionPhase = ""
                self?.state = .createError(errorCode: capturedErr != 0 ? capturedErr : 1, message: nil)
            }
            return
        }

        chiaki_session_bridge_set_ps_chord(ref, true, 0) // always on: safe, no user toggle
        // Unconditional (matching enable_dualsense above): the console delivers rumble
        // as DualSense haptic-audio; convert it back to rumble events for whatever
        // controller is (or later becomes) attached.
        chiaki_session_bridge_enable_haptics_rumble(ref)

        // Publish, unless shutdown() ran while the session was being created (the create
        // call above can block for seconds in DNS): then the session was never started
        // and nobody owns it, so free it here instead of letting it stream unowned.
        let published = await MainActor.run { [weak self] () -> Bool in
            guard let self, !self.isShutDown else { return false }
            self.sessionRef = ref
            self.videoDecoder = decoder
            self.eventReceiver = receiver
            // Attach stored view immediately (matches Android: setSurface when session created)
            if let view = self.pendingVideoView, let layer = view.videoDisplayLayer {
                let b = layer.bounds
                os_log(.default, log: sessionLog, "[StreamSession] attaching stored view to new decoder layer.bounds=%.0fx%.0f", b.width, b.height)
                decoder.setDisplayLayer(layer)
            } else {
                os_log(.default, log: sessionLog, "[StreamSession] no stored view to attach (pendingVideoView=%{public}@)", self.pendingVideoView != nil ? "set" : "nil")
            }
            return true
        }
        if !published {
            os_log(.default, log: sessionLog, "%{public}s", "[StreamSession] shut down during session creation; discarding unstarted session")
            chiaki_session_bridge_free(ref) // never started -> free directly, no join needed
            receiver.invalidate()
            return
        }

        // Now safe to set callbacks - decoder/receiver are retained by self
        chiaki_session_bridge_set_video_sample_cb(ref, PyluxVideoDecoderVideoSampleCallback, Unmanaged.passUnretained(decoder).toOpaque())

        let startErr = chiaki_session_bridge_start(ref)
        if startErr != 0 {
            // Retire the published refs BEFORE freeing: metrics() and the controller
            // callback read sessionRef on the main actor, so clearing there first
            // (main is serial) means nothing can reach the session once free runs.
            await MainActor.run { [weak self] in
                self?.connectionPhase = ""
                self?.sessionRef = nil
                self?.videoDecoder = nil
                self?.eventReceiver = nil
                self?.state = .createError(errorCode: startErr, message: nil)
            }
            chiaki_session_bridge_free(ref)
            receiver.invalidate() // matches the sync path; without it each failed start leaks a receiver
            return
        }

        // Single ownership: this background task is the sole place that joins and frees.
        // shutdown() only calls stop() to signal exit; it does NOT queue its own join+free.
        let joinRef = ref
        DispatchQueue.global(qos: .userInitiated).async { [weak self] in
            _ = chiaki_session_bridge_join(joinRef)
            // Retire the published refs BEFORE freeing (previously free ran first,
            // leaving a window where the 1 Hz metrics poll or a controller-state
            // callback on main could reach the freed session on a console-initiated
            // quit). Main is serial: once this sync block returns, any reader that
            // grabbed the ref has already finished its call.
            DispatchQueue.main.sync { [weak self] in
                self?.rumbleFeedback?.shutdown()
                self?.rumbleFeedback = nil
                if self?.sessionRef == nil {
                    self?.videoDecoder = nil
                    self?.eventReceiver?.invalidate()
                    self?.eventReceiver = nil
                } else {
                    self?.sessionRef = nil
                    self?.videoDecoder = nil
                    self?.eventReceiver?.invalidate()
                    self?.eventReceiver = nil
                    if self?.state == .connected {
                        self?.connectionPhase = ""
                        self?.state = .idle
                    }
                }
            }
            chiaki_session_bridge_free(joinRef)
            DispatchQueue.main.async { Closing.end(joinRef) }
            // Release THIS session's receiver directly (idempotent): after join+free no
            // callback can fire, and self.eventReceiver may already point elsewhere.
            receiver.invalidate()
        }
    }
}

/// Sessions that are saying goodbye to the console. iOS freezes an app soon after the user leaves it, and a
/// console that never got the goodbye keeps Remote Play "in use", so this asks iOS for the time it takes.
@MainActor
enum Closing {
    private static var tasks: [ChiakiSessionRef: UIBackgroundTaskIdentifier] = [:]

    static func begin(_ ref: ChiakiSessionRef) {
        guard tasks[ref] == nil else { return }
        tasks[ref] = UIApplication.shared.beginBackgroundTask(withName: "Ending the stream") { end(ref) }
    }

    static func end(_ ref: ChiakiSessionRef) {
        guard let id = tasks.removeValue(forKey: ref) else { return }
        if id != .invalid { UIApplication.shared.endBackgroundTask(id) }
    }

    /// Until the last session is gone, but not forever.
    static func wait() async {
        for _ in 0..<40 where !tasks.isEmpty { try? await Task.sleep(nanoseconds: 100_000_000) }
    }
}
