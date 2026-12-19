// SPDX-License-Identifier: LicenseRef-AGPL-3.0-only-OpenSSL

package com.metallic.chiaki.common

import android.content.Context
import android.content.SharedPreferences

/** What the stream screen asks about: controls, rumble and the overlay. */
class Preferences(context: Context)
{
	private val store = context.applicationContext.getSharedPreferences("stream", Context.MODE_PRIVATE)

	private class Pref<T>(val get: SharedPreferences.() -> T, val set: SharedPreferences.Editor.(T) -> Unit)
	private operator fun <T> Pref<T>.getValue(p: Preferences, k: kotlin.reflect.KProperty<*>): T = store.get()
	private operator fun <T> Pref<T>.setValue(p: Preferences, k: kotlin.reflect.KProperty<*>, v: T) = store.edit().also { it.set(v) }.apply()
	private fun flag(key: String, default: Boolean) = Pref({ getBoolean(key, default) }, { putBoolean(key, it) })

	var onScreenControlsEnabled by flag("buttons", true)
	var touchpadOnlyEnabled by flag("touchpad_only", false)
	var buttonHapticEnabled by flag("button_haptics", true)
	var rumbleEnabled by flag("rumble", true)
	var swapCrossMoon by flag("swap_cross_moon", false)
	var mapSelectToTouchpad by flag("select_is_touchpad", false)
	var pipEnabled by flag("pip", true)
	var streamStatsOverlayEnabled by flag("stats", false)
	var motionEnabled by flag("motion", true)

	val rumbleIntensity get() = 100
	val logVerbose get() = false

	enum class MotionSource { AUTO, CONTROLLER, PHONE, OFF }
	val motionSource get() = if(motionEnabled) MotionSource.AUTO else MotionSource.OFF

	// A D-pad shortcut for moving on the touchpad exists upstream. It is easy to set off by accident.
	val dpadTouchEnabled get() = false
	val dpadTouchIncrement get() = 30
	val dpadTouchShortcut1 get() = 9
	val dpadTouchShortcut2 get() = 10
	val dpadTouchShortcut3 get() = 7
	val dpadTouchShortcut4 get() = 0
}
