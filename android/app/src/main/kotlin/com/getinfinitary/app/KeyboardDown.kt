package com.getinfinitary.app

import androidx.compose.foundation.background
import androidx.compose.foundation.gestures.awaitEachGesture
import androidx.compose.foundation.gestures.awaitFirstDown
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.input.pointer.PointerEventPass
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.platform.LocalFocusManager
import androidx.compose.ui.platform.LocalSoftwareKeyboardController
import androidx.compose.ui.platform.LocalView
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.Dp
import androidx.core.view.ViewCompat
import androidx.core.view.WindowInsetsCompat
import com.getinfinitary.kit.PhoneMessages
import kotlin.math.abs

/**
 * The workspace's own focus target. Compose hands key events only to a focused node and its ancestors, so the workspace
 * takes the focus a field gives up as the keyboard goes down, and its shortcuts keep working.
 */
internal val LocalWorkspaceFocus = staticCompositionLocalOf<FocusRequester?> { null }

/**
 * Puts the software keyboard down and takes the focus off the field that held it, as the iPhone's resigning does: INF-3106
 * direction B's ways down from Home (`PhoneHideKeyboard.swift`, docs/ios.md), the keyboard-down button inside the card's
 * reply and the message box, a flick or pull down on the card and a tap on its head, beside Android's own Back.
 */
@Composable
internal fun rememberKeyboardDown(): () -> Unit {
    val keyboard = LocalSoftwareKeyboardController.current
    val focus = LocalFocusManager.current
    val workspace = LocalWorkspaceFocus.current
    return remember(keyboard, focus, workspace) {
        {
            keyboard?.hide()
            if (workspace == null || runCatching { workspace.requestFocus() }.isFailure) focus.clearFocus()
        }
    }
}

/**
 * Whether the software keyboard is up at this moment, read from the window's own insets when a gesture asks. Compose's
 * `isImeVisible` reaches the composition a frame or more after the window's insets already hold the keyboard, and on a
 * phone with animations off only once the keyboard is wholly up, so a tap or flick in that moment would miss it.
 */
@Composable
internal fun rememberKeyboardUp(): () -> Boolean {
    val view = LocalView.current
    return remember(view) { { ViewCompat.getRootWindowInsets(view)?.isVisible(WindowInsetsCompat.Type.ime()) == true } }
}

/**
 * The keyboard-down button, drawn inside a field just before its send circle while that field holds the software
 * keyboard: a neutral circle `circle` wide, send's own size, since send is the field's one accent, in a touch area of
 * `width` by `height`. Its caller places it beside send on send's center line.
 */
@Composable
internal fun HideKeyboardButton(circle: Dp, width: Dp, height: Dp) {
    val palette = LocalPalette.current
    val down = rememberKeyboardDown()
    IconButton(
        onClick = down,
        modifier = Modifier.size(width, height).testTag("hide-keyboard")
            .semantics { contentDescription = PhoneMessages.`phoneHideKeyboard`() },
    ) {
        Box(Modifier.size(circle).background(palette.line, CircleShape), contentAlignment = Alignment.Center) {
            Icon(PhoneIcons.keyboardDown, contentDescription = null, tint = palette.secondary, modifier = Modifier.size(circle / 2))
        }
    }
}

/**
 * While `up()` reads the keyboard up, a finger that starts moving up or down on this element, more up or down than
 * sideways, puts it down at once: a flick that scrolls the card, or a pull down anywhere on it, its head included, and on
 * a card that fits whole above the keyboard, where no scroll starts. It only watches, so the scroll and the presses under
 * it go on as before.
 *
 * A finger held still past the long-press time before it moves is a long press, such as one choosing words in the reply,
 * never a pull. A sideways drag pages the row and leaves the keyboard up.
 */
internal fun Modifier.dragPutsKeyboardDown(up: () -> Boolean, down: () -> Unit): Modifier = pointerInput(up, down) {
    awaitEachGesture {
        val first = awaitFirstDown(requireUnconsumed = false, pass = PointerEventPass.Initial)
        val slop = viewConfiguration.touchSlop
        val pressed = viewConfiguration.longPressTimeoutMillis
        while (true) {
            val change = awaitPointerEvent(PointerEventPass.Initial).changes.firstOrNull { it.id == first.id } ?: break
            if (!change.pressed) break
            val moved = change.position - first.position
            if (abs(moved.y) > slop && abs(moved.y) > abs(moved.x)) {
                if (change.uptimeMillis - first.uptimeMillis < pressed && up()) down()
                break
            }
            if (abs(moved.x) > slop) break
        }
    }
}

/**
 * A tap on this element while `up()` reads the keyboard up puts it down; a button inside it keeps its own tap, which it
 * takes first. The detector stays on with the keyboard down too, since adding it only once the composition hears the
 * keyboard is up would miss a tap in the moment before.
 */
internal fun Modifier.tapPutsKeyboardDown(up: () -> Boolean, down: () -> Unit): Modifier =
    pointerInput(up, down) { detectTapGestures { if (up()) down() } }
