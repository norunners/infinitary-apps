package com.getinfinitary.app

import android.graphics.Bitmap
import android.graphics.BitmapFactory
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateMapOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.PathEffect
import androidx.compose.ui.graphics.asAndroidBitmap
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import com.getinfinitary.kit.PhoneJson
import com.getinfinitary.kit.PhoneLogSize
import com.getinfinitary.kit.PhoneMessages
import com.getinfinitary.kit.PhoneSentFile
import com.getinfinitary.kit.PhoneSentPictures
import com.getinfinitary.kit.PhoneSession
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import kotlinx.serialization.json.JsonPrimitive
import java.io.ByteArrayOutputStream
import java.util.Base64
import kotlin.math.max

/**
 * What the captain sent beside their words, as the Mac draws it (the iPhone's `PhoneSentRows`; docs/composer.md, "Pictures
 * you sent" and "Files you sent"): each picture small and opened large on a press, each text file by its name and size.
 */
@Composable
fun SentRows(session: PhoneSession, sent: PhoneSentPictures?, files: List<PhoneSentFile>) {
    if (sent != null) SentPictureRow(session, sent)
    if (files.isNotEmpty()) SentFileRow(files)
}

internal val TILE = 60.dp

/** The name a tile says, or the app's own words for a picture sent with none. */
private fun shownName(name: String): String = name.trim().ifEmpty { PhoneMessages.`sentPictureUnnamed`() }

@Composable
private fun SentPictureRow(session: PhoneSession, sent: PhoneSentPictures) {
    val palette = LocalPalette.current
    val tall = with(LocalDensity.current) { TILE.roundToPx() }
    // Each picture read so far, drawn small: the row keeps no full picture, which only its open viewer reads.
    val shown = remember(sent) { mutableStateMapOf<Int, ImageBitmap>() }
    val gone = remember(sent) { mutableStateMapOf<Int, Boolean>() }
    var open by remember(sent) { mutableStateOf<Int?>(null) }
    // Read once the row is drawn, and again each time contact comes back In reach, for a picture whose read failed; a
    // read a reconnect cuts off waits for the next reach inside `sentPicture`.
    val reachCount by session.reachCount.collectAsState()
    LaunchedEffect(sent, reachCount) {
        for (index in sent.pictures.indices) {
            if (shown.containsKey(index) || gone.containsKey(index)) continue
            // Only the computer's word that a copy is gone or changed draws it gone; a read that failed stays unread.
            val read = session.sentPicture(sent, index + 1) ?: continue
            // A picture that cannot be drawn small draws gone too: the row never keeps the picture sent.
            val small = read.image?.let { withContext(Dispatchers.Default) { smallPicture(it, tall) } }
            if (small != null) shown[index] = small else gone[index] = true
        }
    }
    Row(
        Modifier.horizontalScroll(rememberScrollState()).testTag("sent-pictures"),
        horizontalArrangement = Arrangement.spacedBy(PhoneTheme.space2),
    ) {
        val shape = RoundedCornerShape(PhoneTheme.controlRadius)
        sent.pictures.forEachIndexed { index, picture ->
            val name = shownName(picture.name)
            if (gone[index] == true) {
                Column(
                    // The tag goes before clearAndSetSemantics, which clears whatever follows it.
                    Modifier.testTag("sent-picture-gone").width(TILE * 2).height(TILE)
                        .drawBehind {
                            drawRoundRect(
                                palette.line, cornerRadius = CornerRadius(PhoneTheme.controlRadius.toPx()),
                                style = Stroke(1.dp.toPx(), pathEffect = PathEffect.dashPathEffect(floatArrayOf(4.dp.toPx(), 3.dp.toPx()))),
                            )
                        }
                        .padding(horizontal = PhoneTheme.space2)
                        .clearAndSetSemantics { contentDescription = "$name. ${PhoneMessages.`sentPictureGone`()}" },
                    verticalArrangement = Arrangement.Center,
                ) {
                    Text(name, style = PhoneFonts.micro, color = palette.secondary, maxLines = 1, overflow = TextOverflow.Ellipsis)
                    Text(PhoneMessages.`sentPictureGone`(), style = PhoneFonts.micro, color = palette.muted, maxLines = 2)
                }
            } else {
                val image = shown[index]
                Box(
                    Modifier.testTag("sent-picture-${index + 1}")
                        .height(TILE).widthIn(min = TILE, max = TILE * 4).clip(shape).border(1.dp, palette.line, shape)
                        .background(palette.surface)
                        .clickable(enabled = image != null, role = Role.Button) { open = index }
                        // One node says the tile's name with its press: without it a reader found the name on a node
                        // inside the tile, apart from the press.
                        .clearAndSetSemantics { contentDescription = name },
                ) {
                    if (image != null) {
                        Image(image, contentDescription = null, contentScale = ContentScale.Fit, modifier = Modifier.height(TILE))
                    } else Box(Modifier.size(TILE))
                }
            }
        }
    }
    open?.let { at ->
        SentPictureViewer(session, sent, small = shown.toMap(), showing = at, onGone = { gone[it] = true; shown.remove(it) }) { open = null }
    }
}

/**
 * The viewer a press on a sent picture opens: it pages the pictures the row drew, in the order sent, opened at the one
 * pressed, and reads each in full only while open, the pressed one first. A picture whose full read fails stays on its
 * page drawn from its thumbnail, and one the computer says is gone or changed says so there; the row draws it gone once
 * the viewer closes, so the pages never move under the one shown.
 */
@Composable
private fun SentPictureViewer(
    session: PhoneSession,
    sent: PhoneSentPictures,
    small: Map<Int, ImageBitmap>,
    showing: Int,
    onGone: (Int) -> Unit,
    onClose: () -> Unit,
) {
    val context = LocalContext.current
    // The pages as the viewer opened, so they never move under the one shown; a picture read after it opened joins the
    // next time it opens.
    val opened = remember { small.keys.sorted() }
    val full = remember { mutableStateMapOf<Int, String>() }
    val gone = remember { mutableStateMapOf<Int, Boolean>() }
    LaunchedEffect(Unit) {
        for (index in listOf(showing) + opened.filter { it != showing }) {
            val answer = session.sentPicture(sent, index + 1) ?: continue
            val data = answer.image
            if (data != null) full[index] = "data:${sent.pictures[index].mimeType};base64,${Base64.getEncoder().encodeToString(data)}"
            else gone[index] = true
        }
    }
    val thumbnails = remember { mutableStateMapOf<Int, String>() }
    LaunchedEffect(Unit) {
        // Each page shows the row's small copy until its full picture arrives, encoded once.
        for (index in opened) small[index]?.let { thumbnails[index] = withContext(Dispatchers.Default) { png(it) } }
    }
    val pictures = opened.map { index ->
        val name = shownName(sent.pictures[index].name)
        PhoneJson.obj(
            "key" to JsonPrimitive(index.toString()),
            "src" to JsonPrimitive(full[index] ?: thumbnails[index] ?: ""),
            "alt" to JsonPrimitive(if (gone[index] == true) "$name. ${PhoneMessages.`sentPictureGone`()}" else name),
        )
    }
    val presentation = PhoneJson.obj(
        "type" to JsonPrimitive("pictures"), "pictures" to PhoneJson.list(pictures),
        "index" to JsonPrimitive(max(0, opened.indexOf(showing))),
    )
    val assets = remember { CardBody.assets(context, session) }
    CardPictureViewer(presentation, assets, onClose = {
        for (index in gone.keys) onGone(index)
        onClose()
    }, title = PhoneMessages.`sentPicturesViewerTitle`())
}

@Composable
private fun SentFileRow(files: List<PhoneSentFile>) {
    val palette = LocalPalette.current
    val shape = RoundedCornerShape(PhoneTheme.controlRadius)
    Column(verticalArrangement = Arrangement.spacedBy(PhoneTheme.space2)) {
        files.forEachIndexed { index, file ->
            Row(
                Modifier.heightIn(min = 40.dp).background(palette.surface, shape).border(1.dp, palette.line, shape)
                    .padding(PhoneTheme.space2).semantics(mergeDescendants = true) {}.testTag("sent-file-${index + 1}"),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(PhoneTheme.space2),
            ) {
                Icon(PhoneIcons.fileText, contentDescription = null, tint = palette.muted, modifier = Modifier.size(16.dp))
                Column {
                    Text(file.shownName, style = PhoneFonts.caption, color = palette.text, maxLines = 1, overflow = TextOverflow.Ellipsis)
                    Text(PhoneLogSize.words(file.bytes.toLong()), style = PhoneFonts.micro, color = palette.muted)
                }
            }
        }
    }
}

/**
 * A picture fitted within a tile [tall] pixels high and four times as wide, decoded straight to about that size, so the
 * row holds a small copy, never the picture sent; null when it cannot be read as a picture.
 */
internal fun smallPicture(data: ByteArray, tall: Int): ImageBitmap? {
    val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
    BitmapFactory.decodeByteArray(data, 0, data.size, bounds)
    if (bounds.outWidth <= 0 || bounds.outHeight <= 0) return null
    var sample = 1
    while (bounds.outHeight / (sample * 2) >= tall && bounds.outWidth / (sample * 2) >= tall) sample *= 2
    val options = BitmapFactory.Options().apply { inSampleSize = sample }
    return BitmapFactory.decodeByteArray(data, 0, data.size, options)?.asImageBitmap()
}

private fun png(image: ImageBitmap): String {
    val out = ByteArrayOutputStream()
    image.asAndroidBitmap().compress(Bitmap.CompressFormat.PNG, 100, out)
    return "data:image/png;base64,${Base64.getEncoder().encodeToString(out.toByteArray())}"
}
