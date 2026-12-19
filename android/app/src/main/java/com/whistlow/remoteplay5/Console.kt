// SPDX-License-Identifier: LicenseRef-AGPL-3.0-only-OpenSSL

package com.whistlow.remoteplay5

import android.content.Context
import com.metallic.chiaki.lib.Codec
import com.metallic.chiaki.lib.ConnectInfo
import com.metallic.chiaki.lib.ConnectVideoProfile
import org.json.JSONObject

/** The paired PS5: where it is, and the keys it gave us. */
data class Console(
    val name: String,
    /** 12 hex digits, tells it apart from any other console at the same address. */
    val mac: String,
    val home: String,
    /** A Tailscale address, or anything else that leads to it from outside. "" when not set up. */
    val away: String,
    val registKey: String,
    val rpKey: String,
) {
    fun toJson() = JSONObject(mapOf("name" to name, "mac" to mac, "home" to home, "away" to away,
        "registKey" to registKey, "rpKey" to rpKey)).toString()

    fun connectInfo(host: String, q: Quality, hevc: Boolean) = ConnectInfo(ps5 = true, host = host,
        registKey = hex(registKey), morning = hex(rpKey), videoProfile = q.profile(hevc))

    companion object {
        fun fromJson(s: String) = JSONObject(s).run {
            Console(getString("name"), getString("mac"), getString("home"), getString("away"),
                getString("registKey"), getString("rpKey"))
        }
    }
}

fun hex(s: String) = ByteArray(s.length / 2) { s.substring(it * 2, it * 2 + 2).toInt(16).toByte() }

/** Picture size and smoothness. kbps 0 is automatic. */
data class Quality(val height: Int, val fps: Int, val kbps: Int = 0) {
    val label get() = "${height}p at $fps"

    fun bitrate(hevc: Boolean): Int {
        if (kbps > 0) return kbps
        val full = when (height) {
            360 -> if (hevc) 4000 else 5000
            540 -> if (hevc) 6000 else 8000
            720 -> if (hevc) 8000 else 10000
            else -> if (hevc) 12000 else 15000
        }
        return if (fps == 30) full * 2 / 3 else full
    }

    /** Roughly what an hour of playing uses, in GB. */
    fun gbPerHour(hevc: Boolean) = bitrate(hevc) * 3600.0 / 8 / 1_000_000

    fun profile(hevc: Boolean) = ConnectVideoProfile(height * 16 / 9, height, fps, bitrate(hevc),
        if (hevc) Codec.CODEC_H265 else Codec.CODEC_H264)
}

class Store(context: Context) {
    private val prefs = context.getSharedPreferences("remoteplay5", Context.MODE_PRIVATE)

    var console: Console?
        get() = prefs.getString("console", null)?.let { runCatching { Console.fromJson(it) }.getOrNull() }
        set(v) = prefs.edit().putString("console", v?.toJson()).apply()

    var hevc: Boolean
        get() = prefs.getBoolean("hevc", true)
        set(v) = prefs.edit().putBoolean("hevc", v).apply()

    private fun quality(key: String, default: Quality) =
        Quality(prefs.getInt("${key}_height", default.height), prefs.getInt("${key}_fps", default.fps), prefs.getInt("${key}_kbps", 0))

    private fun put(key: String, q: Quality) =
        prefs.edit().putInt("${key}_height", q.height).putInt("${key}_fps", q.fps).putInt("${key}_kbps", q.kbps).apply()

    var homeQuality: Quality
        get() = quality("home", Quality(1080, 60))
        set(v) = put("home", v)

    var awayQuality: Quality
        get() = quality("away", Quality(720, 60))
        set(v) = put("away", v)
}
