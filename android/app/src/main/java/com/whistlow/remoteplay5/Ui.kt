// SPDX-License-Identifier: LicenseRef-AGPL-3.0-only-OpenSSL
// Colors and building blocks shared by the screens.

package com.whistlow.remoteplay5

import androidx.compose.animation.core.LinearEasing
import androidx.compose.animation.core.RepeatMode
import androidx.compose.animation.core.animateFloat
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.infiniteRepeatable
import androidx.compose.animation.core.rememberInfiniteTransition
import androidx.compose.animation.core.tween
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.*
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.PathEffect
import androidx.compose.ui.graphics.PathMeasure
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp

object Ink {
    val ground = Color(0xFF0A0C10)
    val raised = Color(0xFF151920)
    val field = Color(0xFF1E242E)
    val line = Color(0x1FFFFFFF)
    val text = Color(0xFFF3F5F8)
    val dim = Color(0xFF9AA3B2)
    /** At home. */
    val near = Color(0xFF7FE0B8)
    /** Away from home. */
    val far = Color(0xFF8FB4FF)
    /** Not reachable. */
    val lost = Color(0xFFFFA583)
}

@Composable
fun AppTheme(content: @Composable () -> Unit) = MaterialTheme(
    colorScheme = darkColorScheme(
        primary = Ink.far, onPrimary = Ink.ground, background = Ink.ground, onBackground = Ink.text,
        surface = Ink.raised, onSurface = Ink.text, surfaceVariant = Ink.field, onSurfaceVariant = Ink.dim,
        surfaceContainerHigh = Ink.raised, surfaceContainerHighest = Ink.field, outline = Ink.dim,
        secondaryContainer = Ink.far, onSecondaryContainer = Ink.ground, error = Ink.lost),
    content = content)

@Composable
fun Title(s: String, modifier: Modifier = Modifier) =
    Text(s, modifier.semantics { heading() }, color = Ink.text, fontSize = 28.sp, lineHeight = 33.sp, fontWeight = FontWeight.SemiBold)

@Composable
fun Body(s: String, modifier: Modifier = Modifier, color: Color = Ink.dim) =
    Text(s, modifier, color = color, fontSize = 15.sp, lineHeight = 21.sp)

/** A screen below the first one: a way back, then scrolling content that stays readable on a wide window. */
@Composable
fun SubScreen(title: String, back: () -> Unit, content: @Composable ColumnScope.() -> Unit) {
    Column(Modifier.fillMaxSize().safeDrawingPadding().imePadding(), horizontalAlignment = Alignment.CenterHorizontally) {
        Column(Modifier.widthIn(max = 640.dp).fillMaxWidth()) {
            TextButton(back, Modifier.padding(start = 8.dp, top = 4.dp)) { Text("Back", color = Ink.far, fontSize = 16.sp) }
            Column(Modifier.verticalScroll(rememberScrollState()).padding(horizontal = 20.dp).padding(bottom = 32.dp)) {
                Title(title, Modifier.padding(bottom = 12.dp))
                content()
            }
        }
    }
}

@Composable
fun BigButton(text: String, onClick: () -> Unit, modifier: Modifier = Modifier, enabled: Boolean = true) = Button(
    onClick, modifier.fillMaxWidth().heightIn(min = 58.dp), enabled, RoundedCornerShape(18.dp),
    ButtonDefaults.buttonColors(Ink.text, Ink.ground, Ink.field, Ink.dim)) {
    Text(text, fontSize = 18.sp, fontWeight = FontWeight.SemiBold)
}

@Composable
fun QuietButton(text: String, onClick: () -> Unit, modifier: Modifier = Modifier, enabled: Boolean = true) = OutlinedButton(
    onClick, modifier.heightIn(min = 48.dp), enabled, RoundedCornerShape(14.dp),
    ButtonDefaults.outlinedButtonColors(contentColor = Ink.text), border = androidx.compose.foundation.BorderStroke(1.dp, Ink.line)) {
    Text(text, fontSize = 15.sp)
}

@Composable
fun Panel(modifier: Modifier = Modifier, content: @Composable ColumnScope.() -> Unit) = Column(
    modifier.fillMaxWidth().clip(RoundedCornerShape(18.dp)).background(Ink.raised).padding(18.dp), content = content)

/** A line that leads somewhere: what it is, and how it stands. */
@Composable
fun LinkRow(title: String, detail: String, onClick: () -> Unit, detailColor: Color = Ink.dim) = Row(
    Modifier.fillMaxWidth().clip(RoundedCornerShape(18.dp)).background(Ink.raised)
        .clickable(role = Role.Button, onClick = onClick).padding(horizontal = 18.dp, vertical = 15.dp),
    verticalAlignment = Alignment.CenterVertically) {
    Column(Modifier.weight(1f)) {
        Text(title, color = Ink.text, fontSize = 16.sp, fontWeight = FontWeight.Medium)
        Text(detail, Modifier.padding(top = 2.dp), color = detailColor, fontSize = 14.sp, lineHeight = 19.sp)
    }
    Canvas(Modifier.padding(start = 12.dp).size(8.dp, 14.dp)) {
        val p = Path().apply { moveTo(0f, 0f); lineTo(size.width, size.height / 2); lineTo(0f, size.height) }
        drawPath(p, Ink.dim, style = Stroke(2.dp.toPx(), cap = StrokeCap.Round))
    }
}

@Composable
fun SwitchRow(title: String, on: Boolean, detail: String? = null, set: (Boolean) -> Unit) = Row(
    Modifier.fillMaxWidth().clickable(role = Role.Switch) { set(!on) }.padding(vertical = 10.dp),
    verticalAlignment = Alignment.CenterVertically) {
    Column(Modifier.weight(1f).padding(end = 12.dp)) {
        Text(title, color = Ink.text, fontSize = 16.sp)
        if (detail != null) Text(detail, color = Ink.dim, fontSize = 13.sp, lineHeight = 18.sp)
    }
    Switch(on, set, colors = SwitchDefaults.colors(checkedTrackColor = Ink.far, checkedThumbColor = Ink.ground,
        uncheckedTrackColor = Ink.field, uncheckedThumbColor = Ink.dim, uncheckedBorderColor = Ink.line))
}

/** One of a few choices. */
@Composable
fun <T> Choice(options: List<Pair<T, String>>, selected: T, modifier: Modifier = Modifier, pick: (T) -> Unit) = Row(
    modifier.fillMaxWidth().clip(RoundedCornerShape(12.dp)).background(Ink.field).padding(3.dp)) {
    for ((value, label) in options) {
        val on = value == selected
        Box(Modifier.weight(1f).clip(RoundedCornerShape(10.dp)).background(if (on) Ink.text else Color.Transparent)
            .clickable(role = Role.RadioButton) { pick(value) }.heightIn(min = 42.dp), contentAlignment = Alignment.Center) {
            Text(label, color = if (on) Ink.ground else Ink.text, fontSize = 14.sp, fontWeight = if (on) FontWeight.SemiBold else FontWeight.Normal)
        }
    }
}

@Composable
fun Field(value: String, label: String, modifier: Modifier = Modifier, number: Boolean = false, onChange: (String) -> Unit) = OutlinedTextField(
    value, onChange, modifier.fillMaxWidth(), label = { Text(label) }, singleLine = true, shape = RoundedCornerShape(14.dp),
    keyboardOptions = androidx.compose.foundation.text.KeyboardOptions(
        autoCorrect = false,
        keyboardType = if (number) androidx.compose.ui.text.input.KeyboardType.Number else androidx.compose.ui.text.input.KeyboardType.Uri),
    colors = OutlinedTextFieldDefaults.colors(focusedBorderColor = Ink.far, unfocusedBorderColor = Ink.line,
        focusedContainerColor = Ink.raised, unfocusedContainerColor = Ink.raised, focusedLabelColor = Ink.far, cursorColor = Ink.far))

enum class Link { Looking, Near, Far, Lost }

/**
 * This phone on the left, the console on the right, and the way between them: straight across the room at
 * home, over the horizon when away, broken when there is none.
 */
@Composable
fun LinkPicture(link: Link, modifier: Modifier = Modifier) {
    val lift by animateFloatAsState(if (link == Link.Far) 1f else 0f, tween(700), label = "lift")
    val t = rememberInfiniteTransition(label = "pulse")
    val phase by t.animateFloat(0f, 1f, infiniteRepeatable(tween(if (link == Link.Far) 2600 else 1700, easing = LinearEasing), RepeatMode.Restart), label = "phase")
    val color = when (link) { Link.Near -> Ink.near; Link.Far -> Ink.far; Link.Lost -> Ink.lost; Link.Looking -> Ink.dim }
    Canvas(modifier) {
        val base = size.height * 0.72f
        val phone = Size(26.dp.toPx(), 46.dp.toPx())
        val box = Size(30.dp.toPx(), 66.dp.toPx())
        val edge = 12.dp.toPx()
        val a = Offset(edge + phone.width + 12.dp.toPx(), base)
        val b = Offset(size.width - edge - box.width - 12.dp.toPx(), base)

        // The ground between here and there, seen once it is far
        if (lift > 0f) drawPath(Path().apply {
            moveTo(a.x - 12.dp.toPx(), base + 26.dp.toPx())
            quadraticBezierTo(size.width / 2, base + 26.dp.toPx() - size.height * 0.34f * lift, b.x + 12.dp.toPx(), base + 26.dp.toPx())
        }, Ink.line.copy(alpha = 0.16f * lift), style = Stroke(1.5.dp.toPx()))

        val way = Path().apply {
            moveTo(a.x, a.y)
            quadraticBezierTo(size.width / 2, base - size.height * 1.15f * lift, b.x, b.y)
        }
        val known = link == Link.Near || link == Link.Far
        drawPath(way, color.copy(alpha = if (known) 0.45f else 0.5f), style = Stroke(2.5.dp.toPx(), cap = StrokeCap.Round,
            pathEffect = if (known) null else PathEffect.dashPathEffect(floatArrayOf(2.dp.toPx(), 11.dp.toPx()),
                if (link == Link.Looking) -phase * 13.dp.toPx() * 2 else 0f)))
        if (known) {
            val m = PathMeasure().apply { setPath(way, false) }
            val trail = Path()
            m.getSegment(m.length * (phase - 0.16f).coerceAtLeast(0f), m.length * phase, trail, true)
            drawPath(trail, color, style = Stroke(3.5.dp.toPx(), cap = StrokeCap.Round))
        }

        val ink = Ink.text
        val here = Offset(edge, base - phone.height / 2)
        drawRoundRect(ink, here, phone, CornerRadius(6.dp.toPx()), style = Stroke(2.dp.toPx()))
        drawLine(ink, here + Offset(phone.width * 0.36f, phone.height - 5.dp.toPx()), here + Offset(phone.width * 0.64f, phone.height - 5.dp.toPx()), 2.dp.toPx(), StrokeCap.Round)
        val there = Offset(size.width - edge - box.width, base - box.height + phone.height / 2)
        drawRoundRect(ink, there, box, CornerRadius(5.dp.toPx()), style = Stroke(2.dp.toPx()))
        drawCircle(if (known) color else Ink.dim, 3.dp.toPx(), there + Offset(box.width / 2, 12.dp.toPx()))
    }
}

/** Busy, with words that say with what. */
@Composable
fun Busy(text: String, modifier: Modifier = Modifier) = Row(modifier, verticalAlignment = Alignment.CenterVertically) {
    CircularProgressIndicator(Modifier.size(20.dp), Ink.far, 2.5.dp)
    Text(text, Modifier.padding(start = 12.dp), color = Ink.text, fontSize = 16.sp)
}

@Composable
fun Notice(text: String, modifier: Modifier = Modifier, color: Color = Ink.lost) = Text(text,
    modifier.fillMaxWidth().clip(RoundedCornerShape(14.dp)).border(1.dp, color.copy(alpha = 0.4f), RoundedCornerShape(14.dp)).padding(14.dp),
    color = Ink.text, fontSize = 15.sp, lineHeight = 21.sp)

@Composable
fun Step(number: Int, title: String, done: Boolean, content: @Composable ColumnScope.() -> Unit) = Row(Modifier.fillMaxWidth().padding(vertical = 10.dp)) {
    Box(Modifier.size(28.dp).clip(RoundedCornerShape(14.dp)).background(if (done) Ink.near else Ink.field), contentAlignment = Alignment.Center) {
        if (done) Canvas(Modifier.size(12.dp, 10.dp)) {
            drawPath(Path().apply { moveTo(0f, size.height * 0.5f); lineTo(size.width * 0.38f, size.height); lineTo(size.width, 0f) },
                Ink.ground, style = Stroke(2.5.dp.toPx(), cap = StrokeCap.Round))
        } else Text("$number", color = Ink.text, fontSize = 14.sp, fontWeight = FontWeight.SemiBold)
    }
    Column(Modifier.padding(start = 14.dp, top = 3.dp).weight(1f)) {
        Text(title, Modifier.padding(bottom = 4.dp), color = Ink.text, fontSize = 17.sp, fontWeight = FontWeight.Medium)
        content()
    }
}
