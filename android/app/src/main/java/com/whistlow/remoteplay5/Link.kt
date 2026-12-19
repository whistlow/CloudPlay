// SPDX-License-Identifier: LicenseRef-AGPL-3.0-only-OpenSSL

package com.whistlow.remoteplay5

import org.json.JSONArray
import org.json.JSONObject

/** lib/src/rp5_link.c, shared with the iPhone app. find, scan, awayStatus and pairFree block. */
object Native {
    init { System.loadLibrary("chiaki-jni") }
    external fun find(home: String, away: String, id: String, timeoutMs: Int): ByteArray?
    external fun scan(timeoutMs: Int): ByteArray?
    external fun awayStatus(host: String, timeoutMs: Int): ByteArray?
    external fun pairStart(host: String, pin: String, account: String): Long
    external fun pairPoll(pair: Long): ByteArray?
    external fun pairFree(pair: Long)
    external fun wake(host: String, registKey: String)
    external fun quitText(reason: Int): String
}

private fun ByteArray?.json() = this?.let { runCatching { JSONObject(String(it)) }.getOrNull() } ?: JSONObject()

/** A console that answered a search of the home network. */
data class Nearby(val host: String, val name: String, val id: String, val ps5: Boolean)

fun scan(): List<Nearby> {
    val a = Native.scan(2500)?.let { runCatching { JSONArray(String(it)) }.getOrNull() } ?: return emptyList()
    return (0 until a.length()).map { a.getJSONObject(it) }.map {
        Nearby(it.optString("host"), it.optString("name").ifEmpty { "PS5" }, it.optString("id"), it.optBoolean("ps5"))
    }.filter { it.ps5 }
}

/** The way to the console that works right now. */
data class Route(val away: Boolean, val host: String, val resting: Boolean, val name: String, val game: String)

fun findRoute(c: Console, timeoutMs: Int = 3000): Route? {
    val o = Native.find(c.home, c.away, c.mac, timeoutMs).json()
    if (!o.optBoolean("ok")) return null
    return Route(o.optString("route") == "away", o.optString("host"), o.optString("state") == "standby",
        o.optString("name"), o.optString("app"))
}

/** What the Tailscale payload on the console says about itself. */
sealed class Tailscale {
    /** Not asked yet. */
    object Unknown : Tailscale()
    /** Nothing on port 8090 of the console. */
    object Missing : Tailscale()
    /** Its page has a password, so all we know is that it runs. */
    object Locked : Tailscale()
    object Starting : Tailscale()
    data class NeedsLogin(val link: String) : Tailscale()
    data class Running(val ip: String) : Tailscale()
}

fun tailscaleOn(host: String): Tailscale {
    if (host.isEmpty()) return Tailscale.Missing
    val o = Native.awayStatus(host, 3000).json()
    val ip = o.optString("ip")
    return when {
        !o.optBoolean("ok") -> Tailscale.Missing
        o.optBoolean("locked") -> Tailscale.Locked
        o.optString("state") == "Running" && ip.isNotEmpty() -> Tailscale.Running(ip)
        o.optString("login").startsWith("https://") -> Tailscale.NeedsLogin(o.optString("login"))
        else -> Tailscale.Starting
    }
}

sealed class PairStep {
    object GettingPin : PairStep()
    object Registering : PairStep()
    data class Done(val console: Console) : PairStep()
    data class Failed(val code: String, val detail: String) : PairStep()
}

/** Pairing with one console. Without a PIN and account ID, the console is asked for them. */
class Pairing(private val host: String, pin: String = "", account: String = "") {
    private val ptr = Native.pairStart(host, pin, account)

    fun poll(): PairStep {
        val o = Native.pairPoll(ptr).json()
        return when (o.optString("step")) {
            "pin" -> PairStep.GettingPin
            "register" -> PairStep.Registering
            "done" -> PairStep.Done(Console(
                name = o.optString("name").ifEmpty { "PS5" }, mac = o.optString("mac"),
                home = if (isAwayAddress(host)) "" else host, away = if (isAwayAddress(host)) host else "",
                registKey = o.optString("regist_key"), rpKey = o.optString("rp_key")))
            else -> PairStep.Failed(o.optString("error"), o.optString("detail"))
        }
    }

    /** Can take some seconds if the pairing is still running. */
    fun close() = Native.pairFree(ptr)
}

/** Tailscale hands out addresses from 100.64.0.0/10. Its names end in .ts.net. */
fun isAwayAddress(host: String): Boolean {
    val p = host.split(".").map { it.toIntOrNull() }
    return host.endsWith(".ts.net") || (p.size == 4 && p[0] == 100 && (p[1] ?: 0) in 64..127)
}
