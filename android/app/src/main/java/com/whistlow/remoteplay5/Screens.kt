// SPDX-License-Identifier: LicenseRef-AGPL-3.0-only-OpenSSL

package com.whistlow.remoteplay5

import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalClipboardManager
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalUriHandler
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import java.util.Locale

const val TAILSCALE_SOURCE = "https://raw.githubusercontent.com/neokuze/ps5-tailscale/main/payloads.json"
const val TAILSCALE_PLAY = "https://play.google.com/store/apps/details?id=com.tailscale.ipn"
const val SOURCE_CODE = "https://github.com/whistlow/CloudPlay/tree/remoteplay"

// ---------------------------------------------------------------------------------------------
// Home
// ---------------------------------------------------------------------------------------------

@Composable
fun HomeScreen(vm: MainViewModel, play: () -> Unit) = BoxWithConstraints(Modifier.fillMaxSize().safeDrawingPadding()) {
    val wide = maxWidth >= 600.dp
    val c = vm.console
    Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState())
        .padding(horizontal = if (wide) 32.dp else 20.dp, vertical = 12.dp)) {
        Row(Modifier.fillMaxWidth().heightIn(min = 48.dp), verticalAlignment = Alignment.CenterVertically) {
            Text("RemotePlay5", Modifier.weight(1f), color = Ink.dim, fontSize = 16.sp, fontWeight = FontWeight.Medium)
            TextButton({ vm.screen = Screen.Settings }) { Text("Settings", color = Ink.far, fontSize = 16.sp) }
        }
        if (c == null) {
            FindConsole(vm, wide)
        } else if (wide) {
            Row(Modifier.fillMaxWidth().heightIn(min = (this@BoxWithConstraints.maxHeight - 72.dp).coerceAtLeast(0.dp)), Arrangement.spacedBy(40.dp), Alignment.CenterVertically) {
                Column(Modifier.weight(1f)) { Status(vm, c, this@BoxWithConstraints.maxHeight < 420.dp) }
                Column(Modifier.weight(1f)) { Actions(vm, c, play) }
            }
        } else {
            Spacer(Modifier.height(28.dp))
            Status(vm, c)
            Spacer(Modifier.height(28.dp))
            Actions(vm, c, play)
        }
    }
}

@Composable
private fun Status(vm: MainViewModel, c: Console, low: Boolean = false) {
    val reach = vm.reach
    val route = (reach as? Reach.Found)?.route
    val (link, line) = when {
        route == null -> if (reach == Reach.None) Link.Lost to "Can't reach it" else Link.Looking to "Looking for it"
        route.resting -> (if (route.away) Link.Far else Link.Near) to "In rest mode"
        route.away -> Link.Far to "Ready, away from home"
        else -> Link.Near to "Ready, on your home network"
    }
    LinkPicture(link, Modifier.fillMaxWidth().height(if (low) 110.dp else 170.dp).semantics { contentDescription = "" })
    Title(c.name, Modifier.padding(top = 18.dp))
    Text(line, Modifier.padding(top = 4.dp).semantics { liveRegion = LiveRegionMode.Polite },
        color = when (link) { Link.Near -> Ink.near; Link.Far -> Ink.far; Link.Lost -> Ink.lost; Link.Looking -> Ink.dim }, fontSize = 17.sp)
    if (route != null && route.game.isNotEmpty()) Body("Running ${route.game}", Modifier.padding(top = 2.dp))
}

@Composable
private fun Actions(vm: MainViewModel, c: Console, play: () -> Unit) = Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
    val reach = vm.reach
    val starting = vm.starting
    if (starting != null) {
        Panel {
            Busy(starting)
            TextButton(vm::cancelPlay, Modifier.align(Alignment.End)) { Text("Cancel", color = Ink.far, fontSize = 15.sp) }
        }
    } else {
        BigButton(if ((reach as? Reach.Found)?.route?.resting == true) "Wake and play" else "Play", play)
    }
    if (reach == Reach.None && starting == null) Notice(if (c.away.isEmpty())
        "At home: check that your PS5 is on, and that this phone is on the same network.\n\nAway from home: that needs setting up once, while you're at home."
    else
        "Check three things:\n•  Your PS5 is on, not in rest mode.\n•  Tailscale is loaded on it. It stops whenever the PS5 restarts.\n•  Tailscale is connected on this phone.")
    LinkRow("Play away from home", if (c.away.isEmpty()) "Not set up yet" else "Set up for ${c.away}",
        { vm.screen = Screen.Away }, if (c.away.isEmpty()) Ink.lost else Ink.dim)
    LinkRow("Picture", "Home ${vm.homeQuality.label}, away ${vm.awayQuality.label}", { vm.screen = Screen.Settings })
}

// ---------------------------------------------------------------------------------------------
// Finding and pairing
// ---------------------------------------------------------------------------------------------

@Composable
private fun FindConsole(vm: MainViewModel, wide: Boolean) {
    DisposableEffect(Unit) { vm.scanWhile(true); onDispose { vm.scanWhile(false) } }
    var address by rememberSaveable("")
    val found = vm.nearby
    val choose = { n: Nearby -> vm.pairTarget = n; vm.screen = Screen.Pair }

    @Composable fun Top() {
        LinkPicture(Link.Looking, Modifier.fillMaxWidth().height(if (wide) 170.dp else 130.dp).semantics { contentDescription = "" })
        Title("Add your PS5", Modifier.padding(top = 16.dp, bottom = 6.dp))
        Body("Do this at home, on the same network as the PS5, with the PS5 on.")
    }

    @Composable fun List() = Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
        if (found.isNullOrEmpty()) Panel {
            Busy("Looking for your PS5")
            if (found != null) Body("Nothing yet. Check that Remote Play is on: Settings, System, Remote Play, Enable Remote Play.", Modifier.padding(top = 10.dp))
        }
        for (n in found.orEmpty()) LinkRow(n.name, n.host, { choose(n) })
        Panel {
            Field(address, "Or type its address", onChange = { address = it })
            QuietButton("Use this address", { choose(Nearby(address.trim(), "PS5", "", true)) }, Modifier.padding(top = 10.dp), address.isNotBlank())
        }
    }

    if (wide) Row(Modifier.fillMaxWidth().padding(top = 8.dp), Arrangement.spacedBy(40.dp)) {
        Column(Modifier.weight(1f)) { Top() }
        Column(Modifier.weight(1f).padding(top = 8.dp)) { List() }
    } else {
        Spacer(Modifier.height(12.dp))
        Top()
        Spacer(Modifier.height(20.dp))
        List()
    }
}

@Composable
private fun rememberSaveable(initial: String) = androidx.compose.runtime.saveable.rememberSaveable { mutableStateOf(initial) }

/** What went wrong with pairing, and what to do about it. */
fun pairProblem(f: PairStep.Failed): String = when (f.code) {
    "not-activated" -> "The user signed in on your PS5 has no activated account, and Remote Play needs one. Activate it offline (for example with OffAct), restart the PS5, sign in as that user, then try again."
    "device-limit" -> "Your PS5 is paired with too many devices. Remove one in Settings, System, Remote Play, then try again."
    "account" -> "Your PS5 didn't accept the account ID. It has to be the one of the user signed in on the PS5 right now."
    "pin" -> "Your PS5 didn't accept the PIN. PINs last five minutes, so get a new one and try again."
    "no-loader" -> "Tailscale is running on your PS5, but it couldn't make a PIN because no ELF loader is running. Load your jailbreak's ELF loader, then try again."
    "page-locked" -> "The Tailscale page on your PS5 has a password, so RemotePlay5 can't ask it for a PIN. Open the page, press Make a PIN, and type the PIN here."
    "page-old" -> "The Tailscale payload on your PS5 can't make PINs. Use the one from the source below, or type a PIN."
    "no-answer" -> "Your PS5 didn't answer. Check that it's on and that Remote Play is enabled in Settings, System, Remote Play."
    "console-timeout" -> "Your PS5 took too long to make a PIN. Try again."
    "pin-format" -> "The PIN has 8 digits."
    "account-format" -> "That isn't an account ID. It looks like 1a2b3c4d5e6f7a8b, or 12 letters and digits ending in =."
    "console" -> "Your PS5 couldn't make a PIN: ${f.detail}"
    else -> "Pairing didn't work" + if (f.detail.isEmpty()) ". Try again." else ": ${f.detail}"
}

@Composable
fun PairScreen(vm: MainViewModel) {
    val target = vm.pairTarget ?: return
    val step = vm.pairStep
    var byHand by androidx.compose.runtime.saveable.rememberSaveable { mutableStateOf(false) }
    var pin by rememberSaveable("")
    var account by rememberSaveable("")
    val busy = step == PairStep.GettingPin || step == PairStep.Registering
    SubScreen("Pair with ${target.name}", { vm.endPairing(); vm.screen = Screen.Home }) {
        Column(verticalArrangement = Arrangement.spacedBy(14.dp)) {
            Body("${target.host}. You only do this once. It doesn't use PSN.")
            val failed = step as? PairStep.Failed
            if (failed != null && failed.code != "no-page") Notice(pairProblem(failed))
            if (busy) {
                Panel { Busy(if (step == PairStep.GettingPin) "Getting a PIN from your PS5" else "Pairing") }
            } else if (!byHand) {
                if (failed?.code == "no-page" || failed?.code == "page-old") LoadTailscale(target.host, failed.code == "no-page")
                BigButton(if (failed == null) "Pair" else "Try again", { vm.pair(target.host) })
                QuietButton("I have a PIN", { byHand = true }, Modifier.fillMaxWidth())
            } else {
                Field(pin, "PIN, 8 digits", number = true) { pin = it }
                Field(account, "Account ID") { account = it }
                Body("Any PIN tool for jailbroken PS5s shows both. The account ID can be the 16 digit one from your activation tool, or the one ending in =.")
                BigButton("Pair", { vm.pair(target.host, pin, account) }, enabled = pin.isNotBlank() && account.isNotBlank())
                QuietButton("Get the PIN from my PS5 instead", { byHand = false }, Modifier.fillMaxWidth())
            }
        }
    }
}

/** How to get the Tailscale payload onto the console. It makes the PIN, and later the way in from outside. */
@OptIn(ExperimentalLayoutApi::class)
@Composable
fun LoadTailscale(host: String, missing: Boolean) = Panel {
    val clipboard = LocalClipboardManager.current
    val open = LocalUriHandler.current
    var copied by remember { mutableStateOf(false) }
    Text(if (missing) "Load Tailscale on your PS5 first" else "Get the newer Tailscale payload", color = Ink.text, fontSize = 17.sp, fontWeight = FontWeight.Medium)
    Body("It's a free homebrew payload. It gives RemotePlay5 the pairing PIN, and it's also how you'll reach your PS5 from work.", Modifier.padding(top = 4.dp))
    Body("1.  In Payload Manager, open Settings, Manage Sources, Add Source.\n2.  Paste this link and add it.\n3.  Load Tailscale (Remote Play), then come back.", Modifier.padding(top = 10.dp), Ink.text)
    Text(TAILSCALE_SOURCE, Modifier.padding(vertical = 10.dp), color = Ink.dim, fontSize = 12.sp, fontFamily = FontFamily.Monospace)
    FlowRow(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
        QuietButton(if (copied) "Copied" else "Copy link", { clipboard.setText(AnnotatedString(TAILSCALE_SOURCE)); copied = true })
        QuietButton("Open Payload Manager", { runCatching { open.openUri("http://$host:8084") } })
    }
}

// ---------------------------------------------------------------------------------------------
// Playing away from home
// ---------------------------------------------------------------------------------------------

@Composable
fun AwayScreen(vm: MainViewModel) {
    val c = vm.console ?: return
    val open = LocalUriHandler.current
    val context = LocalContext.current
    DisposableEffect(Unit) { vm.watchAway(true); onDispose { vm.watchAway(false) } }
    var own by androidx.compose.runtime.saveable.rememberSaveable { mutableStateOf(false) }
    var address by rememberSaveable(c.away)
    val ts = vm.tailscale
    val usesTailscale = c.away.isEmpty() || isAwayAddress(c.away)

    SubScreen("Play away from home", { vm.screen = Screen.Home }) {
        Body("Tailscale is a free private network. With it on your PS5 and on this phone, they find each other from anywhere, with nothing to change on your router.")
        Spacer(Modifier.height(8.dp))
        if (usesTailscale) {
            Step(1, "Tailscale on your PS5", ts is Tailscale.Running || ts == Tailscale.Locked && c.away.isNotEmpty()) {
                when (ts) {
                    Tailscale.Unknown -> Body("Checking")
                    Tailscale.Missing -> LoadTailscale(c.home, true)
                    Tailscale.Starting -> Body("It's starting.")
                    Tailscale.Locked -> Body("It's running, but its page has a password. Type the PS5's Tailscale address under Use another address.")
                    is Tailscale.NeedsLogin -> {
                        Body("It's running. Log it in to your Tailscale account.")
                        QuietButton("Log in", { runCatching { open.openUri(ts.link) } }, Modifier.padding(top = 8.dp))
                    }
                    is Tailscale.Running -> Body("Running at ${ts.ip}.")
                }
            }
            Step(2, "Tailscale on this phone", vm.awayTest == true) {
                Body("Install it, log in with the same account, and leave it connected.")
                val installed = remember { context.packageManager.getLaunchIntentForPackage("com.tailscale.ipn") }
                QuietButton(if (installed != null) "Open Tailscale" else "Get Tailscale", {
                    if (installed != null) context.startActivity(installed) else runCatching { open.openUri(TAILSCALE_PLAY) }
                }, Modifier.padding(top = 8.dp))
            }
            Step(3, "Check that it works", vm.awayTest == true) { Test(vm, c) }
        } else {
            Panel {
                Text("Using ${c.away}", color = Ink.text, fontSize = 17.sp, fontWeight = FontWeight.Medium)
                Spacer(Modifier.height(8.dp))
                Test(vm, c)
            }
        }
        Spacer(Modifier.height(14.dp))
        Notice("Before you leave for work: leave your PS5 on, with rest mode turned off in its power saving settings. It can't be woken from outside, and Tailscale has to be loaded again after every restart.", color = Ink.far)
        Spacer(Modifier.height(14.dp))
        if (!own) TextButton({ own = true }) { Text("Use another address", color = Ink.far, fontSize = 15.sp) }
        else Panel {
            Text("Use another address", color = Ink.text, fontSize = 17.sp, fontWeight = FontWeight.Medium)
            Body("For your own VPN, or ports you opened on your router. Those are TCP 9295 and UDP 9295, 9296, 9297 and 9302, all to ${c.home.ifEmpty { "your PS5" }}.", Modifier.padding(vertical = 8.dp))
            Field(address, "Address or name") { address = it }
            QuietButton("Save", { vm.setAwayAddress(address) }, Modifier.padding(top = 10.dp), address.trim() != c.away)
            if (address.isBlank() && c.away.isNotEmpty()) Body("Saving it empty goes back to Tailscale.", Modifier.padding(top = 8.dp))
        }
    }
}

@Composable
private fun Test(vm: MainViewModel, c: Console) {
    when {
        vm.testing -> Busy("Trying ${c.away}")
        vm.awayTest == true -> Body("Your PS5 answered at ${c.away}. You're set.", color = Ink.near)
        vm.awayTest == false -> Body("No answer from ${c.away}. Check that Tailscale is connected on this phone, with the same account.", color = Ink.lost)
        c.away.isEmpty() -> Body("This can start once your PS5 is logged in.")
        else -> Body("You can do this at home too.")
    }
    QuietButton(if (vm.awayTest == null) "Test" else "Test again", vm::testAway, Modifier.padding(top = 8.dp), c.away.isNotEmpty() && !vm.testing)
}

// ---------------------------------------------------------------------------------------------
// Settings
// ---------------------------------------------------------------------------------------------

@Composable
private fun QualityPanel(title: String, q: Quality, hevc: Boolean, note: String?, set: (Quality) -> Unit) = Panel {
    Text(title, color = Ink.text, fontSize = 17.sp, fontWeight = FontWeight.Medium)
    Spacer(Modifier.height(12.dp))
    Choice(listOf(360, 540, 720, 1080).map { it to "${it}p" }, q.height) { set(q.copy(height = it)) }
    Spacer(Modifier.height(8.dp))
    Choice(listOf(30 to "30 fps", 60 to "60 fps"), q.fps) { set(q.copy(fps = it)) }
    Spacer(Modifier.height(12.dp))
    val mbps = q.bitrate(hevc) / 1000f
    Row(verticalAlignment = Alignment.CenterVertically) {
        Text(String.format(Locale.US, if (q.kbps == 0) "Automatic, %.0f Mbps" else "%.0f Mbps", mbps), Modifier.weight(1f), color = Ink.text, fontSize = 15.sp)
        if (q.kbps != 0) TextButton({ set(q.copy(kbps = 0)) }) { Text("Automatic", color = Ink.far) }
    }
    Slider(mbps, { set(q.copy(kbps = (it.toInt() * 1000).coerceIn(2000, 30000))) }, valueRange = 2f..30f, steps = 27,
        modifier = Modifier.semantics { contentDescription = "$title, data rate" },
        colors = SliderDefaults.colors(Ink.text, Ink.far, Ink.far, Ink.field, Ink.field))
    if (note != null) Body(note)
}

@Composable
fun SettingsScreen(vm: MainViewModel) {
    val p = vm.prefs
    // Preferences are plain storage; this makes the switches follow them.
    var turn by remember { mutableIntStateOf(0) }
    @Composable fun flag(title: String, detail: String? = null, get: () -> Boolean, set: (Boolean) -> Unit) =
        key(title) { SwitchRow(title, turn.let { get() }, detail) { set(it); turn++ } }
    var forget by remember { mutableStateOf(false) }

    SubScreen("Settings", { vm.screen = Screen.Home }) {
        Column(verticalArrangement = Arrangement.spacedBy(14.dp)) {
            QualityPanel("Picture at home", vm.homeQuality, vm.hevc, null, vm::setHome)
            QualityPanel("Picture away from home", vm.awayQuality, vm.hevc,
                String.format(Locale.US, "About %.1f GB an hour. On cellular, that counts against your plan.", vm.awayQuality.gbPerHour(vm.hevc)), vm::setAway)
            Panel {
                flag("Better picture for the same data", "Uses H.265. Turn it off if the picture stays black.", { vm.hevc }, vm::setCodec)
                flag("Buttons on the screen", "Turn this off when you play with a controller. Select and Start together are the PS button.", { p.onScreenControlsEnabled }, { p.onScreenControlsEnabled = it })
                flag("Feel the on-screen buttons", null, { p.buttonHapticEnabled }, { p.buttonHapticEnabled = it })
                flag("Controller rumble", null, { p.rumbleEnabled }, { p.rumbleEnabled = it })
                flag("Motion controls", null, { p.motionEnabled }, { p.motionEnabled = it })
                flag("Swap ✕ and ○", null, { p.swapCrossMoon }, { p.swapCrossMoon = it })
                flag("Select button is the touchpad", "For controllers without a touchpad.", { p.mapSelectToTouchpad }, { p.mapSelectToTouchpad = it })
                flag("Keep playing in a small window", "When you switch to another app.", { p.pipEnabled }, { p.pipEnabled = it })
            }
            LinkRow("About", "Credits, license and source code", { vm.screen = Screen.About })
            if (vm.console != null) QuietButton("Forget this PS5", { forget = true }, Modifier.fillMaxWidth())
        }
    }
    if (forget) AlertDialog({ forget = false }, containerColor = Ink.raised,
        title = { Text("Forget ${vm.console?.name}?") },
        text = { Text("You'll have to pair with it again, at home or over Tailscale.") },
        confirmButton = { TextButton({ forget = false; vm.forget() }) { Text("Forget", color = Ink.lost) } },
        dismissButton = { TextButton({ forget = false }) { Text("Keep", color = Ink.far) } })
}

@Composable
fun AboutScreen(vm: MainViewModel) {
    val open = LocalUriHandler.current
    val context = LocalContext.current
    var license by remember { mutableStateOf<String?>(null) }
    SubScreen("About", { vm.screen = Screen.Settings }) {
        Column(verticalArrangement = Arrangement.spacedBy(14.dp)) {
            Body("RemotePlay5 ${BuildConfig.VERSION_NAME}, made by Whistlow.", color = Ink.text)
            Body("The streaming comes from open source: Chiaki by Florian Märkl, chiaki-ng by Street Pea and contributors, and Pylux by ForWard Technologies. Reaching and pairing with a jailbroken PS5 relies on ps5-tailscale by holdmysocks and neokuze, which is loaded on the PS5 separately.")
            Body("RemotePlay5 is free software under the GNU Affero General Public License, version 3, with an exception for OpenSSL. You may use, change and share it under the same terms. It comes with no warranty.")
            Body("Not made or endorsed by Sony Interactive Entertainment. PlayStation and PS5 are its trademarks.")
            QuietButton("Source code", { runCatching { open.openUri(SOURCE_CODE) } }, Modifier.fillMaxWidth())
            if (license == null) QuietButton("Read the license", {
                license = context.resources.openRawResource(R.raw.agpl_license).bufferedReader().readText()
            }, Modifier.fillMaxWidth())
            license?.let { Text(it, color = Ink.dim, fontSize = 11.sp, lineHeight = 15.sp, fontFamily = FontFamily.Monospace) }
        }
    }
}
