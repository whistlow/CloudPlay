import UIKit
import Network

/// The debug log and report, in the same format as the Android app's, so reports from both read
/// the same way. A tag starting with ! marks a problem.
enum DebugLog {
    private static let queue = DispatchQueue(label: "cloudplay.log")
    private static var lines: [String] = []
    private static var lastTag = "", lastMsg = ""
    private static var repeats = 0
    private static var lastProblem = ""
    private static var network = "unknown"
    private static let monitor = NWPathMonitor()
    private static let maxLines = 1500

    private static let stamp: DateFormatter = {
        let f = DateFormatter()
        f.locale = Locale(identifier: "en_US_POSIX")
        f.dateFormat = "MM-dd HH:mm:ss.SSS"
        return f
    }()

    static func startNetworkWatch() {
        monitor.pathUpdateHandler = { path in
            let kind: String
            if path.status != .satisfied { kind = "offline" }
            else if path.usesInterfaceType(.wifi) { kind = "Wi-Fi" }
            else if path.usesInterfaceType(.wiredEthernet) { kind = "wired" }
            else if path.usesInterfaceType(.cellular) { kind = "cellular" }
            else { kind = "other" }
            Self.queue.async { Self.network = kind }
        }
        monitor.start(queue: DispatchQueue(label: "cloudplay.net"))
    }

    static func add(_ tag: String, _ message: String) {
        let now = Date()
        Self.queue.async {
            let msg = Self.scrub(String(message.prefix(300)))
            if tag == Self.lastTag && msg == Self.lastMsg {
                Self.repeats += 1
                return
            }
            Self.flushRepeats(now)
            let problem = tag.hasPrefix("!")
            let name = problem ? String(tag.dropFirst()) : tag
            let padded = name.count >= 7 ? name : name + String(repeating: " ", count: 7 - name.count)
            Self.append(Self.stamp.string(from: now) + " " + (problem ? "!" : " ") + " " + padded + " " + msg)
            Self.lastTag = tag
            Self.lastMsg = msg
            if problem { Self.lastProblem = name + ": " + msg }
        }
    }

    static func clear() {
        Self.queue.async { Self.lines.removeAll(); Self.lastTag = ""; Self.lastMsg = ""; Self.repeats = 0; Self.lastProblem = "" }
    }

    private static func flushRepeats(_ now: Date) {
        if repeats > 0 {
            append(stamp.string(from: now) + "  (same line repeated \(repeats) more time" + (repeats == 1 ? ")" : "s)"))
            repeats = 0
        }
    }

    private static func append(_ line: String) {
        lines.append(line)
        if lines.count > maxLines { lines.removeFirst(lines.count - maxLines) }
    }

    /// Email addresses and long tokens never go into the log.
    private static func scrub(_ s: String) -> String {
        var out = s.replacingOccurrences(of: "[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\\.[A-Za-z]{2,}", with: "[email]", options: .regularExpression)
        out = out.replacingOccurrences(of: "[A-Za-z0-9_\\-]{40,}", with: "[id]", options: .regularExpression)
        return out
    }

    static var modelIdentifier: String {
        var info = utsname()
        uname(&info)
        return withUnsafePointer(to: &info.machine) { ptr in
            ptr.withMemoryRebound(to: CChar.self, capacity: 1) { String(cString: $0) }
        }
    }

    /// The report the Debug log screen shows and copies. Call on the main thread.
    static func report() -> String {
        let info = Bundle.main.infoDictionary ?? [:]
        let version = (info["CFBundleShortVersionString"] as? String ?? "?") + " (" + (info["CFBundleVersion"] as? String ?? "?") + ")"
        // The screen the app is on (on iPhone Duo: the inner or the outer screen).
        let scene = UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }.first
        var px = "unknown"
        if let screen = scene?.screen {
            let size = screen.bounds.size
            px = "\(Int(size.width * screen.scale))x\(Int(size.height * screen.scale)) @ \(Int(screen.scale))x, \(screen.maximumFramesPerSecond) Hz"
        }
        if let w = scene?.windows.first {
            let i = w.safeAreaInsets
            px += ", app \(Int(w.bounds.width))x\(Int(w.bounds.height)) pt, safe area L\(Int(i.left)) R\(Int(i.right)) T\(Int(i.top)) B\(Int(i.bottom))"
        }
        if ProcessInfo.processInfo.isLowPowerModeEnabled { px += ", Low Power Mode on (30 fps)" }
        let os = UIDevice.current.systemName + " " + UIDevice.current.systemVersion
        var body = "", net = "", problem = ""
        Self.queue.sync {
            Self.flushRepeats(Date())
            body = Self.lines.joined(separator: "\n")
            net = Self.network
            problem = Self.lastProblem
        }
        return [
            "CloudPlay debug report",
            "App: " + version + " for iPhone",
            "Device: " + modelIdentifier + ", " + os,
            "WebView: WebKit (" + os + ")",
            "Screen: " + px,
            "Network: " + net,
            "Settings: " + Prefs.reportLine,
            "Latest problem: " + (problem.isEmpty ? "none" : problem),
            "----- log -----",
            body
        ].joined(separator: "\n")
    }
}
