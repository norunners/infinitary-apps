package com.getinfinitary.app

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.isImeVisible
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateMapOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.layout.LayoutCoordinates
import androidx.compose.ui.layout.onGloballyPositioned
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import com.getinfinitary.kit.PhoneChoiceCarry
import com.getinfinitary.kit.PhoneMessages
import com.getinfinitary.kit.get
import com.getinfinitary.kit.text
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject

/**
 * The photos waiting in each card's field, kept by the workspace as the iPhone's stage keeps its `fieldPhotos`, so a
 * card's photos stay while another card, Tasks or Activity shows. The card's queued notes are its draft's
 * (`PhoneCardDrafts.notes`), which the computer keeps for every screen; photos stay on this phone.
 */
class CardFieldPhotos {
    private val held = mutableStateMapOf<String, List<PhonePhoto>>()

    operator fun get(cardId: String): List<PhonePhoto> = held[cardId].orEmpty()

    operator fun set(cardId: String, photos: List<PhonePhoto>) {
        if (photos.isEmpty()) held.remove(cardId) else held[cardId] = photos
    }

    fun add(cardId: String, photo: PhonePhoto) { this[cardId] = this[cardId] + photo }

    /** A card the computer no longer holds takes its photos with it. */
    fun keepOnly(cardIds: Set<String>) {
        for (cardId in held.keys.filter { it !in cardIds }) held.remove(cardId)
    }
}

/**
 * What a press takes from a card's field besides its words, the iPhone's `PhoneCardHeld`: the photos and the queued
 * notes, which go in the press's value beside its answers (`choice-attachments`) and leave the field once the computer
 * accepts it.
 */
internal class CardHeld(val photos: List<PhonePhoto>, val notes: List<JsonElement>) {
    val isEmpty: Boolean get() = photos.isEmpty() && notes.isEmpty()

    fun addTo(value: MutableMap<String, JsonElement>) {
        if (photos.isNotEmpty()) value["images"] = JsonArray(photos.map { it.wire })
        if (notes.isNotEmpty()) value["notes"] = JsonArray(notes)
    }

    /** A footer press's value: its answers, with the photos and notes beside them. */
    fun value(answers: List<JsonElement>): JsonObject =
        JsonObject(buildMap { put("answers", JsonArray(answers)); addTo(this) })

    /** The field's photos once these went: whatever was added meanwhile. */
    fun photosLeft(now: List<PhonePhoto>): List<PhonePhoto> = now.filter { photo -> photos.none { it.id == photo.id } }

    fun notesLeft(now: List<JsonElement>): List<JsonElement> = now.filter { note -> notes.none { same(it, note) } }

    /** A refusal puts the photos it took back in the field, ahead of any added since. */
    fun photosBack(now: List<PhonePhoto>): List<PhonePhoto> = photos + photosLeft(now)

    /** A refusal puts back each note the queue lost meanwhile; one queued again on the same target since keeps its place. */
    fun notesBack(now: List<JsonElement>): List<JsonElement> = notes.fold(now) { queue, note -> if (queue.any { same(it, note) }) queue else queue + note }

    /**
     * What a reply carrying these reads as in its thread while it is sending, as the computer's plain lines read: its
     * words, then each note's label and comment, or the composer's words for a picture alone.
     */
    fun sending(words: String): String =
        (listOf(words) + notes.map { note ->
            PhoneCardWords.noteLabel(note["kind"].text.orEmpty(), note["excerpt"].text.orEmpty()) + "\n" +
                (note["comment"].text?.takeIf { it.isNotEmpty() } ?: PhoneCardWords.emptyNote)
        }).filter { it.isNotEmpty() }.joinToString("\n").ifEmpty { if (photos.isNotEmpty()) PhoneMessages.`phoneComposerPictureOnly`() else "" }

    companion object {
        val empty = CardHeld(emptyList(), emptyList())

        /** The Mac's sameNote: one part, or one range of words, is one note. */
        fun same(a: JsonElement, b: JsonElement): Boolean = a["key"] == b["key"] && a["start"] == b["start"] && a["span"] == b["span"]
    }
}

/**
 * The footer's line while a photo or note waits in a card's field (the iPhone's `PhoneCarryLine`): what goes with
 * whichever button is pressed, or, against a computer without `choice-attachments`, the Mac's words for why the buttons
 * wait.
 */
@Composable
internal fun CarriedLine(carry: PhoneChoiceCarry) {
    val palette = LocalPalette.current
    val (words, tag) = when (carry) {
        is PhoneChoiceCarry.Carries -> carry.line to "carried-line"
        is PhoneChoiceCarry.Holds -> (if (carry.notesFirst) PhoneMessages.`shellCardNotesFirst`() else PhoneCardWords.filesFirst) to "carried-hold"
        PhoneChoiceCarry.None -> null to null
    }
    if (words == null || tag == null) return
    Text(
        words, style = PhoneFonts.caption, color = palette.secondary,
        modifier = Modifier.fillMaxWidth().padding(horizontal = PhoneTheme.space4).padding(top = PhoneTheme.space2).testTag(tag),
    )
}

/**
 * The card's one field, the iPhone's `replyField`: the photos waiting in it as removable chips, then one capsule with
 * Add photos inside its leading end and the send circle inside its trailing end, muted until words, a photo or a note
 * can go, and the line under it while photos are read or one could not be added. `onAddPhotos` is null where the field
 * takes no photos. `onFocus` hears whether the field holds the focus and `onPlaced` where the capsule lies, which the card
 * rests while it types; `room` caps the field's height, past which it scrolls its own lines. While the field holds the
 * software keyboard, the keyboard-down button sits just before send, the two on one center line however many lines the
 * reply grows to.
 */
@OptIn(ExperimentalLayoutApi::class)
@Composable
internal fun CardField(
    words: String,
    refusal: String?,
    photos: List<PhonePhoto>,
    canSend: Boolean,
    onType: (String) -> Unit,
    onSend: () -> Unit,
    onAddPhotos: (() -> Unit)?,
    addsPhotos: Boolean,
    onRemovePhoto: (PhonePhoto) -> Unit,
    line: String? = null,
    lineWarns: Boolean = false,
    focus: FocusRequester? = null,
    onFocus: (Boolean) -> Unit = {},
    onPlaced: (LayoutCoordinates) -> Unit = {},
    room: Dp = Dp.Infinity,
) {
    val palette = LocalPalette.current
    val open = refusal == null
    var focused by remember { mutableStateOf(false) }
    val hides = focused && WindowInsets.isImeVisible
    // A field that leaves with its side tells no focus change of its own.
    DisposableEffect(Unit) { onDispose { onFocus(false) } }
    Column(Modifier.fillMaxWidth().padding(horizontal = PhoneTheme.space3)) {
        if (photos.isNotEmpty()) {
            PhotoChips(photos, "reply-photo-chip", onRemovePhoto)
            Spacer(Modifier.size(PhoneTheme.space2))
        }
        Box(Modifier.alpha(if (open) 1f else 0.5f).onGloballyPositioned(onPlaced)) {
            // The words keep clear of the controls inside the capsule's ends.
            PhoneField(
                words, onType, PhoneMessages.`cardReplyHint`(), tag = "card-reply", enabled = open, shape = RoundedCornerShape(22.dp),
                leading = if (onAddPhotos != null) 44.dp else 0.dp, trailing = if (hides) 92.dp else 48.dp,
                modifier = (if (focus != null) Modifier.focusRequester(focus) else Modifier).heightIn(max = room)
                    .onFocusChanged { focused = it.isFocused; onFocus(it.hasFocus) },
            )
            if (onAddPhotos != null) IconButton(
                onClick = onAddPhotos, enabled = open && addsPhotos,
                modifier = Modifier.align(Alignment.CenterStart).size(44.dp).testTag("reply-photos")
                    .semantics { contentDescription = PhoneMessages.`phoneCardsAddPhotos`() },
            ) { Icon(PhoneIcons.image, contentDescription = null, tint = palette.secondary, modifier = Modifier.size(18.dp)) }
            val lit = open && canSend
            Row(Modifier.align(Alignment.CenterEnd), verticalAlignment = Alignment.CenterVertically) {
                if (hides) HideKeyboardButton(circle = 32.dp, width = 44.dp, height = 48.dp)
                IconButton(
                    onClick = onSend, enabled = lit,
                    modifier = Modifier.size(48.dp).testTag("card-send")
                        .semantics { contentDescription = PhoneMessages.`phoneCardsSendReply`() },
                ) {
                    Box(
                        Modifier.size(32.dp).background(if (lit) palette.accent else palette.line, CircleShape),
                        contentAlignment = Alignment.Center,
                    ) { Icon(PhoneIcons.send, contentDescription = null, tint = if (lit) palette.onAccent else palette.muted, modifier = Modifier.size(16.dp)) }
                }
            }
        }
        line?.let { Text(it, style = PhoneFonts.caption, color = if (lineWarns) palette.warning else palette.secondary, modifier = Modifier.padding(top = 4.dp).testTag("reply-line")) }
        refusal?.let { Text(it, style = PhoneFonts.caption, color = palette.secondary, modifier = Modifier.padding(top = 4.dp).testTag("changes-off")) }
    }
}
