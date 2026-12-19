// SPDX-License-Identifier: LicenseRef-AGPL-3.0-only-OpenSSL

package com.whistlow.remoteplay5

import android.content.Intent
import android.graphics.Color
import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.SystemBarStyle
import androidx.activity.compose.BackHandler
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.activity.result.ActivityResultLauncher
import androidx.activity.result.contract.ActivityResultContracts
import androidx.activity.viewModels
import androidx.compose.animation.Crossfade
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.ui.Modifier
import com.metallic.chiaki.lib.ConnectInfo
import com.metallic.chiaki.stream.StreamActivity

class MainActivity : ComponentActivity() {
    private val vm: MainViewModel by viewModels()

    private val stream: ActivityResultLauncher<Intent> = registerForActivityResult(ActivityResultContracts.StartActivityForResult()) {
        // Wi-Fi to mobile and back changes the way to the console, so it is looked for again.
        if (it.resultCode == StreamActivity.RESULT_RECONNECT) vm.play(::open)
    }

    private fun open(info: ConnectInfo) {
        stream.launch(Intent(this, StreamActivity::class.java).putExtra(StreamActivity.EXTRA_CONNECT_INFO, info))
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        enableEdgeToEdge(SystemBarStyle.dark(Color.TRANSPARENT), SystemBarStyle.dark(Color.TRANSPARENT))
        setContent {
            AppTheme {
                Box(Modifier.fillMaxSize().background(Ink.ground)) {
                    BackHandler(vm.screen != Screen.Home) {
                        if (vm.screen == Screen.Pair) vm.endPairing()
                        vm.screen = if (vm.screen == Screen.About) Screen.Settings else Screen.Home
                    }
                    Crossfade(vm.screen, label = "screen") {
                        when (it) {
                            Screen.Home -> HomeScreen(vm) { vm.play(::open) }
                            Screen.Pair -> PairScreen(vm)
                            Screen.Away -> AwayScreen(vm)
                            Screen.Settings -> SettingsScreen(vm)
                            Screen.About -> AboutScreen(vm)
                        }
                    }
                    vm.playError?.let { message ->
                        AlertDialog({ vm.playError = null }, containerColor = Ink.raised, text = { Text(message) },
                            confirmButton = { TextButton({ vm.playError = null }) { Text("OK", color = Ink.far) } })
                    }
                }
            }
        }
    }

    override fun onStart() {
        super.onStart()
        vm.watch(true)
    }

    override fun onStop() {
        super.onStop()
        vm.watch(false)
    }
}
