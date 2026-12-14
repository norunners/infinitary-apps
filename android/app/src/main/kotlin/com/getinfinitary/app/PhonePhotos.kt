package com.getinfinitary.app

import android.content.ContentResolver
import android.graphics.Bitmap
import android.graphics.ImageDecoder
import android.net.Uri
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Icon
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import com.getinfinitary.kit.PhoneLimits
import com.getinfinitary.kit.PhoneMessages
import com.getinfinitary.kit.PhonePictureBudget
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import java.io.ByteArrayOutputStream
import java.util.Base64
import java.util.UUID
import kotlin.math.max
import kotlin.math.min
import kotlin.math.roundToInt

/**
 * A photo the person adds to a message or a steer: scaled to at most 2,048 pixels on its long side and sent as a JPEG,
 * as the iPhone's `PhonePhoto` is. A chip keeps a small copy rather than the whole decoded picture.
 */
class PhonePhoto private constructor(val data: ByteArray, val chip: Bitmap) {
    val id: String = UUID.randomUUID().toString()
    val wire: JsonObject
        get() = JsonObject(mapOf(
            "mimeType" to JsonPrimitive("image/jpeg"),
            "data" to JsonPrimitive(Base64.getEncoder().encodeToString(data)),
            "name" to JsonPrimitive("Photo.jpg"),
        ))

    class Refused(message: String) : Exception(message)

    companion object {
        /** The longest side a photo is sent at, in pixels. */
        const val LONGEST = 2048
        /** One photo's JPEG bytes at most, as the iPhone keeps them. */
        const val MOST_BYTES = 5 * 1024 * 1024

        /** Reads a picked photo, as the Photo Picker hands it, already turned upright by the decoder. */
        suspend fun read(resolver: ContentResolver, uri: Uri): PhonePhoto = withContext(Dispatchers.IO) {
            val source = ImageDecoder.createSource(resolver, uri)
            val bitmap = runCatching {
                ImageDecoder.decodeBitmap(source) { decoder, info, _ ->
                    val (width, height) = fitted(info.size.width, info.size.height)
                    decoder.setTargetSize(width, height)
                    // A hardware bitmap cannot be read back to compress it.
                    decoder.allocator = ImageDecoder.ALLOCATOR_SOFTWARE
                }
            }.getOrElse { throw Refused(PhoneMessages.`phoneComposerPhotoFailed`()) }
            of(bitmap)
        }

        /** The size a picture of `width` by `height` is sent at: its own, or scaled so the long side is [LONGEST]. */
        fun fitted(width: Int, height: Int): Pair<Int, Int> {
            val long = max(width, height)
            if (long <= LONGEST) return width to height
            val scale = LONGEST.toDouble() / long
            return max(1, (width * scale).roundToInt()) to max(1, (height * scale).roundToInt())
        }

        fun of(bitmap: Bitmap): PhonePhoto {
            val out = ByteArrayOutputStream()
            bitmap.compress(Bitmap.CompressFormat.JPEG, 85, out)
            val data = out.toByteArray()
            if (data.size > MOST_BYTES || (data.size + 2) / 3 * 4 > PhoneLimits.imageBase64) {
                throw Refused(PhoneMessages.`phoneComposerPhotoTooLarge`())
            }
            val side = 132.0 / max(1, min(bitmap.width, bitmap.height))
            val chip = if (side >= 1) bitmap else Bitmap.createScaledBitmap(
                bitmap, max(1, (bitmap.width * side).roundToInt()), max(1, (bitmap.height * side).roundToInt()), true,
            )
            return PhonePhoto(data, chip)
        }
    }
}

/** The words for a photo past a box's budget: the Mac's words for a whole set, or the box's own. */
fun picturesBudgetWords(sets: Boolean, failed: String): String =
    if (sets) PhoneMessages.`composerPicturesBudget`(`max` = (PhonePictureBudget.SET_BYTES / 1_000_000).toString()) else failed

/**
 * Adds picked photos to a box in order, each read only once the one before it was weighed (`PhonePictureBudget`), so a
 * budget already spent reads no more. Returns what to say under the box, or null.
 */
suspend fun addPickedPhotos(
    resolver: ContentResolver,
    picked: List<Uri>,
    held: () -> List<PhonePhoto>,
    add: (PhonePhoto) -> Unit,
    sets: Boolean,
    failed: String,
): String? {
    var problem: String? = null
    for (uri in picked) {
        if (!PhonePictureBudget.hasRoom(held().map { it.data.size }, sets)) return picturesBudgetWords(sets, failed)
        val photo = try { PhonePhoto.read(resolver, uri) } catch (refused: PhonePhoto.Refused) { problem = refused.message; continue }
        if (!PhonePictureBudget.takes(photo.data.size, held().map { it.data.size }, sets)) {
            problem = picturesBudgetWords(sets, failed)
            continue
        }
        add(photo)
    }
    return problem
}

/** A box's photos as removable chips in one row that scrolls sideways, as the message box draws them. */
@Composable
fun PhotoChips(photos: List<PhonePhoto>, tag: String, remove: (PhonePhoto) -> Unit) {
    val palette = LocalPalette.current
    Row(Modifier.horizontalScroll(rememberScrollState()), horizontalArrangement = Arrangement.spacedBy(PhoneTheme.space2)) {
        for (photo in photos) {
            Box(
                Modifier.size(48.dp).clickable { remove(photo) }.testTag(tag)
                    .semantics { contentDescription = PhoneMessages.`phoneCommonRemovePhoto`() },
            ) {
                Image(
                    photo.chip.asImageBitmap(), contentDescription = null, contentScale = ContentScale.Crop,
                    modifier = Modifier.size(44.dp).align(Alignment.Center).clip(RoundedCornerShape(8.dp)),
                )
                Icon(
                    PhoneIcons.close, contentDescription = null, tint = palette.text,
                    modifier = Modifier.align(Alignment.TopEnd).size(16.dp).background(palette.surface, CircleShape).padding(2.dp),
                )
            }
        }
    }
}
