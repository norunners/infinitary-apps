package com.getinfinitary.app

import android.annotation.SuppressLint
import android.content.Context
import android.view.MotionEvent
import android.webkit.WebView
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusDirection
import androidx.compose.ui.focus.focusProperties
import androidx.compose.ui.input.InputMode
import androidx.compose.ui.input.InputModeManager

/**
 * A WebView whose page counts the captain's own tap: a card's body and a panel's page let a press leave the page (a
 * link, a draft, a task opened, a file shown) only while the page holds focus. A WebView left to itself takes focus only
 * as the tap's click reaches the page, so a first tap while focus is elsewhere, such as the message field, can lose that
 * race and do nothing. Taking focus as the finger lifts, before the lift reaches the page, has the focus arrive first. A
 * scroll ends in a cancel, not a lift, so it leaves focus where it is. WebView performs its own clicks and accessibility
 * actions.
 */
open class PressWebView(context: Context) : WebView(context) {
    @SuppressLint("ClickableViewAccessibility")
    override fun onTouchEvent(event: MotionEvent): Boolean {
        if (event.actionMasked == MotionEvent.ACTION_UP && !isFocused) requestFocus()
        return super.onTouchEvent(event)
    }
}

/**
 * For the view holding a [PressWebView]: on a touch screen, focus leaves the page only for what the person presses. A
 * view that holds focus as it leaves the window, as a card's body does each time its card changes, makes Android ask the
 * window to focus again, and Compose 1.13, still holding focus on the page's view, searches down from it and focuses the
 * first field below, whose keyboard opens with nothing pressed (INF-13233). Compose's own fix for that order,
 * `ComposeUiFlags.isViewFocusFixEnabled`, is off by default. A press asks for focus with Enter and still takes it; a search
 * by direction otherwise comes only from arrow keys, which leave touch mode first, so they still move focus out.
 */
fun Modifier.focusLeavesPageOnPress(input: InputModeManager): Modifier = focusProperties {
    // The interop view's own focus group set its exit first; it runs for every exit this one lets through.
    val exit = onExit
    onExit = {
        val searched = when (requestedFocusDirection) {
            FocusDirection.Up, FocusDirection.Down, FocusDirection.Left, FocusDirection.Right -> true
            else -> false
        }
        if (searched && input.inputMode == InputMode.Touch) cancelFocusChange() else exit(this)
    }
}

/**
 * The one renderer process every WebView of the app shares. When Android ends it, every page in it is gone at once, and
 * any WebView whose client does not claim the loss ends the app; so every client claims it, and each host keys its view
 * on [generation] to draw it afresh in the renderer Android starts next. A panel's page draws itself afresh on its own.
 */
object WebRenderer {
    var generation by mutableIntStateOf(0)
        private set

    /** Called on the main thread once a client heard the renderer go. */
    fun gone() { generation += 1 }
}
