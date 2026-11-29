import Foundation

/// The app's settings. They use the same names as the Android app's settings, so cloudplay.js
/// gets the same window.__CP_CFG it gets on Android (see MainActivity.buildConfig there).
enum Prefs {
    static let store = UserDefaults.standard
    private static let prefix = "cp."

    enum Kind { case string, bool, int }

    /// Setting name, type and default.
    static let defaults: [String: (Kind, Any)] = [
        "resolution": (.string, "1080p"),
        "codec": (.string, "auto"),
        "max_bitrate": (.string, "0"),
        "region": (.string, "auto"),
        "video_fit": (.string, "contain"),
        "show_stats": (.bool, false),
        "engine": (.string, "cloudplay"),
        "touch_mode": (.string, "auto"),
        "touch_opacity": (.int, 60),
        "touch_size": (.int, 100),
        "touch_layout": (.string, ""),
        "low_latency": (.bool, false),
        "clarity_preset": (.string, "off"),
        "clarity_algo": (.string, "sharpen"),
        "sharpness": (.int, 0),
        "saturation": (.int, 100),
        "contrast": (.int, 100),
        "brightness": (.int, 100),
        "remote_play_mode": (.string, "auto"),
        "fast_art": (.bool, true),
        "rp_resolution": (.string, "auto"),
        "rp_sharpen": (.string, "medium"),
        "rp_upscaler": (.string, "fsr"),
        "frame_gen": (.string, "motion"),
        "rp_buffer": (.string, "slight"),
        "rp_color": (.string, "off"),
        "volume": (.int, 100),
        "latency_mode": (.string, "balanced"),
        "button_layout": (.string, "xbox"),
        "deadzone": (.int, 5),
        "invert_y": (.bool, false),
        "floating_gear": (.string, "always"),
        "settings_button_pos": (.string, "bottom_right"),
        "edge_to_edge": (.bool, false),
        "start_url": (.string, "https://www.xbox.com/en-us/play")
    ]

    static func string(_ key: String) -> String {
        if let v = store.object(forKey: prefix + key) {
            if let s = v as? String { return s }
            if let n = v as? NSNumber { return n.stringValue }
        }
        if let d = defaults[key] { return "\(d.1)" }
        return ""
    }

    static func bool(_ key: String) -> Bool {
        if let v = store.object(forKey: prefix + key) {
            if let s = v as? String { return s == "true" || s == "1" }
            if let n = v as? NSNumber { return n.boolValue }
        }
        if let d = defaults[key], let b = d.1 as? Bool { return b }
        return false
    }

    static func int(_ key: String) -> Int {
        if let v = store.object(forKey: prefix + key) {
            if let s = v as? String { return Int(s) ?? Int(Double(s) ?? 0) }
            if let n = v as? NSNumber { return n.intValue }
        }
        if let d = defaults[key], let i = d.1 as? Int { return i }
        return 0
    }

    static func setString(_ key: String, _ value: String) { store.set(value, forKey: prefix + key) }
    static func setBool(_ key: String, _ value: Bool) { store.set(value, forKey: prefix + key) }
    static func setInt(_ key: String, _ value: Int) { store.set(value, forKey: prefix + key) }

    /// A setting saved by the page (setPrefTyped): type "b" bool, "i" number, anything else text.
    static func set(_ key: String, _ value: String, type: String) {
        let kind = defaults[key]?.0
        if type == "b" || kind == .bool {
            setBool(key, value == "true" || value == "1")
        } else if type == "i" || kind == .int {
            setInt(key, Int(value) ?? Int(Double(value) ?? 0))
        } else {
            setString(key, value)
        }
    }

    static func reset() {
        for key in store.dictionaryRepresentation().keys where key.hasPrefix(prefix) && key != prefix + "known_regions" {
            store.removeObject(forKey: key)
        }
    }

    static var knownRegions: [String] {
        return (store.array(forKey: prefix + "known_regions") as? [String]) ?? []
    }

    static func addRegions(_ json: String) {
        guard let data = json.data(using: .utf8),
              let list = (try? JSONSerialization.jsonObject(with: data, options: [])) as? [String] else { return }
        var all = Set(knownRegions)
        for r in list { all.insert(r) }
        store.set(Array(all).sorted(), forKey: prefix + "known_regions")
    }

    /// Clarity boost presets, the same values as on Android.
    static func videoConfig() -> [String: Any] {
        // algorithm, sharpness, saturation, contrast, brightness
        let v: (String, Int, Int, Int, Int)
        switch string("clarity_preset") {
        case "low": v = ("unsharp", 3, 100, 102, 100)
        case "medium": v = ("unsharp", 5, 105, 105, 100)
        case "high": v = ("sharpen", 7, 108, 108, 100)
        case "vivid": v = ("unsharp", 4, 125, 110, 102)
        case "custom": v = (string("clarity_algo"), int("sharpness"), int("saturation"), int("contrast"), int("brightness"))
        default: v = ("sharpen", 0, 100, 100, 100)
        }
        return ["clarityAlgo": v.0, "sharpness": v.1, "saturation": v.2, "contrast": v.3, "brightness": v.4]
    }

    static func config(startUrl: String) -> [String: Any] {
        var c: [String: Any] = [
            "resolution": string("resolution"),
            "codec": string("codec"),
            "maxBitrate": Int(string("max_bitrate")) ?? 0,
            "region": string("region"),
            "videoFit": string("video_fit"),
            "showStats": bool("show_stats"),
            "engine": string("engine"),
            "rumble": "off",
            "touchMode": string("touch_mode"),
            "touchOpacity": int("touch_opacity"),
            "touchSize": int("touch_size"),
            "touchLayout": string("touch_layout"),
            "controllerInput": "auto",
            "lowLatency": bool("low_latency"),
            "clarityPreset": string("clarity_preset"),
            "remotePlayMode": string("remote_play_mode"),
            "fastArt": bool("fast_art"),
            "rpResolution": string("rp_resolution"),
            "rpSharpen": string("rp_sharpen"),
            "rpUpscaler": string("rp_upscaler"),
            "frameGen": string("frame_gen"),
            "rpBuffer": string("rp_buffer"),
            "rpColor": string("rp_color"),
            "keepAlive": false,
            "volume": int("volume"),
            "latencyMode": string("latency_mode"),
            "buttonLayout": string("button_layout"),
            "deadzone": int("deadzone"),
            "invertY": bool("invert_y"),
            "rumbleStrength": 100,
            "regions": knownRegions,
            "bgAudio": false,
            "startUrl": startUrl,
            "platform": "ios"
        ]
        for (k, v) in videoConfig() { c[k] = v }
        return c
    }

    static func json(_ object: Any) -> String {
        guard JSONSerialization.isValidJSONObject(object),
              let data = try? JSONSerialization.data(withJSONObject: object, options: []),
              let s = String(data: data, encoding: .utf8) else { return "{}" }
        // Two characters JSON allows but JavaScript strings don't.
        return s.replacingOccurrences(of: "\u{2028}", with: "\\u2028").replacingOccurrences(of: "\u{2029}", with: "\\u2029")
    }

    /// The settings line in the debug report, in the Android report's order.
    static var reportLine: String {
        let keys = ["engine", "frame_gen", "remote_play_mode", "rp_resolution", "rp_upscaler", "rp_buffer",
                    "resolution", "codec", "max_bitrate", "region", "low_latency", "video_fit", "floating_gear"]
        return keys.map { k -> String in
            if let d = defaults[k], d.0 == .bool { return k + "=" + (bool(k) ? "true" : "false") }
            return k + "=" + string(k)
        }.joined(separator: " ")
    }
}
