package com.getinfinitary.app

import android.app.Application
import android.view.KeyEvent
import android.view.View
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.size
import androidx.compose.ui.Modifier
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.unit.dp
import androidx.compose.ui.viewinterop.AndroidView
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/**
 * A card's viewers and sheets close on Back or Escape as their Done does (`docs/android.md`, "Cards and panels"). A tap
 * on a card's live map in its Card diagram cover puts the focus in the cover's web view, and from there the first Back
 * closed nothing (INF-11137): Compose spent it on moving the focus out to the viewer. Robolectric has no System WebView,
 * so a plain focusable view stands in for it: Compose treats every view inside it the same.
 */
@RunWith(RobolectricTestRunner::class)
@Config(application = Application::class, sdk = [35])
class CardViewerKeysTest {
    @get:Rule val compose = createComposeRule()

    @Test fun backClosesAViewerOnItsFirstPressWhileAViewInsideItHoldsTheFocus() {
        var closed = 0
        lateinit var inside: View
        compose.setContent {
            Column(Modifier.fillMaxSize().then(escapeOrBackCloses { closed += 1 })) {
                AndroidView({ View(it).apply { isFocusable = true; isFocusableInTouchMode = true }.also { view -> inside = view } }, Modifier.size(200.dp))
            }
        }
        compose.runOnIdle { assertTrue("The view inside takes the focus, as the web view does on a tap", inside.requestFocus() && inside.isFocused) }
        // The key goes in where the system delivers it, at the window's root, so it passes through Compose's focus.
        compose.runOnIdle {
            inside.rootView.dispatchKeyEvent(KeyEvent(KeyEvent.ACTION_DOWN, KeyEvent.KEYCODE_BACK))
            inside.rootView.dispatchKeyEvent(KeyEvent(KeyEvent.ACTION_UP, KeyEvent.KEYCODE_BACK))
        }
        compose.runOnIdle { assertEquals(1, closed) }
    }
}
