package com.getinfinitary.app

import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.runtime.snapshots.SnapshotStateMap
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import com.getinfinitary.kit.PhoneJson
import com.getinfinitary.kit.PhoneMessages
import com.getinfinitary.kit.PhoneSession
import com.getinfinitary.kit.PhoneTask
import com.getinfinitary.kit.PhoneTaskFiles
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonPrimitive

/**
 * A task record's Files tab (the iPhone's `PhoneTaskFilesView`, the Mac's `TaskFilesView` with Open in place of Save): one
 * group per card, newest card first, under a link that opens that card as its Cards row does; a group's files are the
 * card's rows with Open, its pictures and recordings thumbnails that open the picture viewer, whose arrows step through
 * every picture of the list, and its sound clips rows whose Listen plays in a strip under the row. Everything is read from
 * the detail read's card rows ([PhoneTaskFiles]) and each copy by its served name, as the card's body reads it.
 */
@Composable
fun TaskFilesContent(
    session: PhoneSession,
    task: PhoneTask,
    /** Held by the record, so they outlast this tab while another shows. */
    thumbnails: SnapshotStateMap<String, ImageBitmap>,
    openCard: (String) -> Unit,
) {
    val context = LocalContext.current
    val tall = with(LocalDensity.current) { TILE.roundToPx() }
    val cards = task.cards.orEmpty()
    val listing = PhoneTaskFiles.list(cards)
    val pictures = listing.pictures.map { it.item }
    var presentation by remember { mutableStateOf<JsonElement?>(null) }
    val assets = remember { CardBody.assets(context, session) }
    // The clips of one record share one sound place, apart from any card's.
    val soundKey = "task-files ${task.id}"
    // A clip plays only while its tab shows, as on the Mac.
    DisposableEffect(soundKey) { onDispose { CardSound.stop(soundKey) } }
    val posters = (listing.pictures + listing.recordings).map { it.item.src }
    LaunchedEffect(posters) {
        // Each picture and poster read once by its served name and drawn small; one that cannot be read keeps its blank
        // tile, which still opens the viewer.
        for (src in posters) {
            if (thumbnails.containsKey(src)) continue
            val bytes = try { assets.load(src).bytes } catch (error: CancellationException) { throw error } catch (_: Exception) { continue }
            withContext(Dispatchers.Default) { smallPicture(bytes, tall) }?.let { thumbnails[src] = it }
        }
    }
    Column(Modifier.fillMaxWidth().testTag("task-files"), verticalArrangement = Arrangement.spacedBy(PhoneTheme.space5)) {
        for (group in PhoneTaskFiles.groups(listing, cards)) {
            Column(Modifier.fillMaxWidth().testTag("task-files-card"), verticalArrangement = Arrangement.spacedBy(PhoneTheme.space3)) {
                Text(
                    group.card.title, style = PhoneFonts.headline, color = LocalPalette.current.accent,
                    modifier = Modifier.fillMaxWidth().heightIn(min = 44.dp).clickable(role = Role.Button) { openCard(group.card.id) }
                        .padding(vertical = PhoneTheme.space2).testTag("task-files-card-link"),
                )
                if (group.files.isNotEmpty()) CardFileRows(session, group.card.id, group.files, inset = false)
                if (group.pictures.isNotEmpty() || group.recordings.isNotEmpty()) {
                    Row(Modifier.horizontalScroll(rememberScrollState()), horizontalArrangement = Arrangement.spacedBy(PhoneTheme.space2)) {
                        for (entry in group.pictures) {
                            val picture = entry.picture
                            Tile(thumbnails[picture.src], PhoneMessages.`taskFilesOpenPicture`(picture.alt.ifEmpty { group.card.title }), "task-files-picture") {
                                presentation = PhoneJson.obj(
                                    "type" to JsonPrimitive("image"), "index" to JsonPrimitive(entry.index),
                                    "pictures" to PhoneJson.list(pictures.map(::viewerPicture)),
                                )
                            }
                        }
                        for (poster in group.recordings) {
                            val demo = poster.demo ?: continue
                            val caption = listOf(demo.caption, poster.alt, group.card.title).firstOrNull { it.isNotEmpty() }.orEmpty()
                            Tile(thumbnails[poster.src], PhoneMessages.`taskFilesPlayRecording`(caption), "task-files-recording", demo.durationMs) {
                                presentation = recording(poster, demo)
                            }
                        }
                    }
                }
                for (clip in group.sounds) SoundRow(session, soundKey, clip)
            }
        }
    }
    presentation?.let { CardPresentation(it, session) { presentation = null } }
}

@Composable
private fun Tile(image: ImageBitmap?, label: String, tag: String, durationMs: Double? = null, onOpen: () -> Unit) {
    val palette = LocalPalette.current
    val shape = RoundedCornerShape(PhoneTheme.controlRadius)
    Box(
        Modifier.height(TILE).widthIn(min = TILE, max = TILE * 4).clip(shape).border(1.dp, palette.line, shape).background(palette.surface)
            .clickable(role = Role.Button, onClick = onOpen).semantics { contentDescription = label }.testTag(tag),
        contentAlignment = Alignment.Center,
    ) {
        if (image != null) Image(image, contentDescription = null, contentScale = ContentScale.Fit, modifier = Modifier.height(TILE))
        else Box(Modifier.size(TILE))
        if (durationMs != null) {
            Box(Modifier.background(Color.Black.copy(alpha = 0.55f), CircleShape).padding(PhoneTheme.space2)) {
                Icon(PhoneIcons.play, contentDescription = null, tint = Color.White, modifier = Modifier.size(14.dp))
            }
            Text(
                CardSound.clock(durationMs / 1000), style = PhoneFonts.micro, color = Color.White,
                modifier = Modifier.align(Alignment.BottomEnd).padding(4.dp)
                    .background(Color.Black.copy(alpha = 0.55f), RoundedCornerShape(3.dp)).padding(horizontal = 4.dp),
            )
        }
    }
}

@Composable
private fun SoundRow(session: PhoneSession, soundKey: String, clip: PhoneTaskFiles.Sound) {
    val palette = LocalPalette.current
    val context = LocalContext.current
    Column(Modifier.fillMaxWidth().testTag("task-files-sound"), verticalArrangement = Arrangement.spacedBy(PhoneTheme.space2)) {
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(PhoneTheme.space3)) {
            Text(PhoneMessages.`cardSoundWord`().uppercase(), style = PhoneFonts.micro, color = palette.muted, maxLines = 1)
            Text(clip.caption, style = PhoneFonts.caption, color = palette.text, maxLines = 2, modifier = Modifier.weight(1f))
            Text(CardSound.clock(clip.durationMs / 1000), style = PhoneFonts.mono, color = palette.muted, maxLines = 1)
            PhoneButton(PhoneMessages.`taskFilesListen`(), tag = "task-files-listen") {
                CardSound.play(context, soundKey, PhoneJson.obj(
                    "src" to JsonPrimitive(clip.src), "caption" to JsonPrimitive(clip.caption), "durationMs" to JsonPrimitive(clip.durationMs),
                ), CardBody.assets(context, session))
            }
        }
        val playing = CardSound.clip
        if (playing != null && playing.cardId == soundKey && playing.src == clip.src) CardSoundStrip()
    }
}

private fun viewerPicture(picture: PhoneTaskFiles.Picture): JsonElement = PhoneJson.obj(
    "src" to JsonPrimitive(picture.src), "alt" to JsonPrimitive(picture.alt), "width" to JsonPrimitive(picture.width),
    "height" to JsonPrimitive(picture.height), "key" to JsonPrimitive(picture.src),
)

private fun recording(poster: PhoneTaskFiles.Picture, demo: PhoneTaskFiles.Demo): JsonElement = PhoneJson.obj(
    "type" to JsonPrimitive("demo"), "src" to JsonPrimitive(demo.src), "play" to JsonPrimitive(true), "sound" to JsonPrimitive(demo.sound),
    "durationMs" to JsonPrimitive(demo.durationMs), "caption" to JsonPrimitive(demo.caption),
    "poster" to PhoneJson.obj(
        "src" to JsonPrimitive(poster.src), "alt" to JsonPrimitive(poster.alt),
        "width" to JsonPrimitive(poster.width), "height" to JsonPrimitive(poster.height),
    ),
)
