// SPDX-License-Identifier: LicenseRef-AGPL-3.0-only-OpenSSL

package com.whistlow.remoteplay5

import android.app.Application
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.lifecycle.AndroidViewModel
import androidx.lifecycle.viewModelScope
import com.metallic.chiaki.common.Preferences
import com.metallic.chiaki.lib.ConnectInfo
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

sealed class Reach {
    object Looking : Reach()
    object None : Reach()
    data class Found(val route: Route) : Reach()
}

enum class Screen { Home, Pair, Away, Settings, About }

class MainViewModel(app: Application) : AndroidViewModel(app) {
    val store = Store(app)
    val prefs = Preferences(app)

    var screen by mutableStateOf(Screen.Home)
    var console by mutableStateOf(store.console)
        private set
    var homeQuality by mutableStateOf(store.homeQuality)
        private set
    var awayQuality by mutableStateOf(store.awayQuality)
        private set
    var hevc by mutableStateOf(store.hevc)
        private set

    fun update(c: Console?) { console = c; store.console = c }
    fun setHome(q: Quality) { homeQuality = q; store.homeQuality = q }
    fun setAway(q: Quality) { awayQuality = q; store.awayQuality = q }
    fun setCodec(v: Boolean) { hevc = v; store.hevc = v }

    // Is it there?

    var reach by mutableStateOf<Reach>(Reach.Looking)
        private set
    private var watching: Job? = null

    /** Keeps looking for the console while the app is in front. */
    fun watch(on: Boolean) {
        watching?.cancel()
        watching = null
        if (!on) return
        watching = viewModelScope.launch {
            var misses = 0
            while (isActive) {
                val c = console
                if (c == null) {
                    reach = Reach.Looking
                } else if (starting == null) {
                    var r = withContext(Dispatchers.IO) { findRoute(c) }
                    if (r == null && misses == 1 && c.home.isNotEmpty())
                        r = movedAt(c)
                    misses = if (r == null) misses + 1 else 0
                    // One missed answer is no reason to say it is gone.
                    if (r != null) seen(r)
                    else if (misses > 1 || reach == Reach.Looking) reach = Reach.None
                }
                delay(4000)
            }
        }
    }

    /** At home, but the router gave the console another address. */
    private suspend fun movedAt(c: Console): Route? = withContext(Dispatchers.IO) {
        val n = scan().firstOrNull { it.id.equals(c.mac, true) } ?: return@withContext null
        val now = c.copy(home = n.host)
        withContext(Dispatchers.Main) { if (console == c) update(now) }
        findRoute(now)
    }

    private fun seen(r: Route) {
        reach = Reach.Found(r)
        val c = console ?: return
        if (r.name.isNotEmpty() && r.name != c.name) update(c.copy(name = r.name))
    }

    // Playing

    /** What is happening between Play and the first picture, or null. */
    var starting by mutableStateOf<String?>(null)
        private set
    var playError by mutableStateOf<String?>(null)
    private var playJob: Job? = null

    fun play(open: (ConnectInfo) -> Unit) {
        val c = console ?: return
        if (starting != null) return
        starting = "Looking for your PS5"
        playJob = viewModelScope.launch {
            var r = withContext(Dispatchers.IO) { findRoute(c) ?: findRoute(c, 4000) }
            if (r != null && r.resting) {
                starting = "Waking your PS5"
                val until = System.currentTimeMillis() + 60_000
                while (r == null || r.resting) {
                    if (System.currentTimeMillis() > until) {
                        fail("Your PS5 didn't wake up. Turn it on at the console, then try again.")
                        return@launch
                    }
                    r?.let { withContext(Dispatchers.IO) { Native.wake(it.host, c.registKey) } }
                    delay(1500)
                    r = withContext(Dispatchers.IO) { findRoute(c, 2000) }
                }
                delay(3000) // it answers a little before it can stream
            }
            if (r == null) {
                reach = Reach.None
                fail(null)
                return@launch
            }
            seen(r)
            starting = null
            open(c.connectInfo(r.host, if (r.away) awayQuality else homeQuality, hevc))
        }
    }

    private fun fail(message: String?) {
        starting = null
        playError = message
    }

    fun cancelPlay() {
        playJob?.cancel()
        starting = null
    }

    // Adding it

    var nearby by mutableStateOf<List<Nearby>?>(null)
        private set
    var pairTarget by mutableStateOf<Nearby?>(null)
    var pairStep by mutableStateOf<PairStep?>(null)
        private set
    private var pairJob: Job? = null
    private var scanJob: Job? = null

    fun scanWhile(on: Boolean) {
        scanJob?.cancel()
        if (!on) return
        scanJob = viewModelScope.launch {
            while (isActive) {
                val found = withContext(Dispatchers.IO) { scan() }
                if (found.isNotEmpty() || nearby == null) nearby = found
                delay(1500)
            }
        }
    }

    fun pair(host: String, pin: String = "", account: String = "") {
        pairJob?.cancel()
        pairStep = if (pin.isEmpty()) PairStep.GettingPin else PairStep.Registering
        pairJob = viewModelScope.launch {
            val p = Pairing(host, pin, account)
            try {
                while (true) {
                    val s = p.poll()
                    pairStep = s
                    if (s is PairStep.Done) {
                        paired(s.console)
                        break
                    }
                    if (s is PairStep.Failed) break
                    delay(300)
                }
            } finally {
                Thread { p.close() }.start()
            }
        }
    }

    private suspend fun paired(new: Console) {
        // Pairing again with the same console keeps what was set up for playing away.
        val old = console?.takeIf { it.mac.equals(new.mac, true) }
        var c = new.copy(home = new.home.ifEmpty { old?.home ?: "" }, away = new.away.ifEmpty { old?.away ?: "" })
        if (c.away.isEmpty())
            (withContext(Dispatchers.IO) { tailscaleOn(c.home) } as? Tailscale.Running)?.let { c = c.copy(away = it.ip) }
        update(c)
        reach = Reach.Looking
        endPairing()
        screen = Screen.Home
        watch(true)
    }

    fun endPairing() {
        pairJob?.cancel()
        pairStep = null
        pairTarget = null
    }

    fun forget() {
        update(null)
        nearby = null
        reach = Reach.Looking
        screen = Screen.Home
    }

    // Playing away

    var tailscale by mutableStateOf<Tailscale>(Tailscale.Unknown)
        private set
    /** null: not tested, else whether the console answered at its away address. */
    var awayTest by mutableStateOf<Boolean?>(null)
        private set
    var testing by mutableStateOf(false)
        private set
    private var awayJob: Job? = null

    fun watchAway(on: Boolean) {
        awayJob?.cancel()
        if (!on) return
        awayTest = null
        awayJob = viewModelScope.launch {
            while (isActive) {
                val c = console ?: break
                val t = withContext(Dispatchers.IO) {
                    tailscaleOn(c.home).let { if (it == Tailscale.Missing && c.away.isNotEmpty()) tailscaleOn(c.away) else it }
                }
                tailscale = t
                // An address the user typed is left alone.
                if (t is Tailscale.Running && t.ip != c.away && (c.away.isEmpty() || isAwayAddress(c.away)) && !c.away.endsWith(".ts.net"))
                    update(c.copy(away = t.ip))
                delay(3000)
            }
        }
    }

    fun testAway() {
        val c = console ?: return
        if (testing) return
        testing = true
        awayTest = null
        viewModelScope.launch {
            awayTest = withContext(Dispatchers.IO) { findRoute(c.copy(home = ""), 5000) } != null
            testing = false
        }
    }

    fun setAwayAddress(address: String) {
        val c = console ?: return
        update(c.copy(away = address.trim()))
        awayTest = null
    }
}
