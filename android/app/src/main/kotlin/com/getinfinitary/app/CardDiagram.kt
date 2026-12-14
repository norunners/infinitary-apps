package com.getinfinitary.app

import android.view.ViewGroup
import android.view.ViewGroup.LayoutParams.MATCH_PARENT
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.safeDrawingPadding
import androidx.compose.runtime.Composable
import androidx.compose.runtime.SideEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.Saver
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalView
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.viewinterop.AndroidView
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties
import androidx.compose.ui.window.DialogWindowProvider
import androidx.core.view.WindowCompat
import com.getinfinitary.kit.PhoneCard
import com.getinfinitary.kit.PhoneCardPlace
import com.getinfinitary.kit.PhoneMessages
import com.getinfinitary.kit.PhoneSession
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement

/**
 * One of a card's parts, such as the architecture map, live and filling the screen: the iPhone's Card diagram cover
 * (`docs/ios.md`, "Cards", INF-3881). It is a second host of the same body, opened where the part stood in the card; a
 * drag moves the part, a pinch zooms and a tap chooses, all the part's own. Done, Back or Escape closes it and hands
 * `onClose` where the part stands now, or null when it never said, so the card's part follows.
 */
@Composable
fun CardDiagramCover(card: PhoneCard, opened: PhoneCardPlace, session: PhoneSession, onClose: (PhoneCardPlace?) -> Unit) {
    val palette = LocalPalette.current
    val dark = LocalDark.current
    val colorTheme = LocalColorTheme.current
    val scope = rememberCoroutineScope()
    var place by rememberSaveable(stateSaver = CardPlaceSaver) { mutableStateOf<PhoneCardPlace?>(null) }
    val close = { onClose(place) }
    Dialog(onDismissRequest = close, properties = DialogProperties(usePlatformDefaultWidth = false, decorFitsSystemWindows = false)) {
        val window = (LocalView.current.parent as? DialogWindowProvider)?.window
        SideEffect { window?.let { WindowCompat.getInsetsController(it, it.decorView).isAppearanceLightStatusBars = !dark } }
        Column(Modifier.fillMaxSize().background(palette.background).safeDrawingPadding().then(escapeOrBackCloses(close)).testTag("card-diagram-cover")) {
            ViewerHead(PhoneMessages.`phoneMediaTitleDiagram`(), close)
            key(WebRenderer.generation) { AndroidView(
                modifier = Modifier.weight(1f).fillMaxWidth().testTag("card-diagram"),
                factory = { context ->
                    // The cover hears only where its part stands; it has no choices, draft, sound or viewer of its own.
                    val events = object : CardBody.Events {
                        override fun drawn(height: Int) {}
                        override fun answers(reading: JsonElement) {}
                        override fun draft(text: String) {}
                        override fun link(uri: android.net.Uri) {}
                        override fun notice(words: String) {}
                        override fun present(presentation: JsonElement) {}
                        override fun sound(clip: JsonElement) {}
                        override fun expand(stands: PhoneCardPlace) { place = stands }
                        override suspend fun action(id: String, value: JsonElement): JsonElement = throw IllegalStateException()
                    }
                    // Rebuilt after a turn of the phone, the cover opens where its part last stood.
                    CardBody(context, card, dark, colorTheme, JsonArray(emptyList()), events, scope, CardBody.assets(context, session), session, covering = place ?: opened)
                        // The part's frame fills the page, so the view fills the room under the head.
                        .apply { layoutParams = ViewGroup.LayoutParams(MATCH_PARENT, MATCH_PARENT) }
                },
                onRelease = { it.close() },
            ) }
        }
    }
}

/**
 * A part's place kept in the activity's saved state, so a cover and where its part stands outlive the activity's rebuild
 * on a turn of the phone or a change to dark, as the iPhone's cover does; a place's state is at most
 * [PhoneCardPlace.STATE_BYTES], small enough for it.
 */
internal val CardPlaceSaver: Saver<PhoneCardPlace?, Any> = Saver(
    save = { place -> place?.let { arrayListOf<Any>(it.index, it.state) } },
    restore = { saved -> (saved as? List<*>)?.let { PhoneCardPlace(it[0] as Int, it[1] as String) } },
)
