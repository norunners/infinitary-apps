package com.getinfinitary.kit

/**
 * The iPhone kit's `PhoneChoiceCarry` (`choice-attachments`, docs/card-authoring.md "The card's one field"): what a
 * card's choice or a note's own button does with the photos and queued notes waiting in the card's field, as the Mac's
 * footer decides it.
 */
sealed interface PhoneChoiceCarry {
    /** Only words wait, or nothing: the button sends as it always has. */
    data object None : PhoneChoiceCarry

    /** The computer takes them with a press: the button carries them, and the footer names what goes. */
    data class Carries(val line: String) : PhoneChoiceCarry

    /**
     * The computer does not list the change and would refuse a press that carries them: the buttons wait until they go
     * as a reply, with the Mac's words, the notes' first, so nothing is lost.
     */
    data class Holds(val notesFirst: Boolean) : PhoneChoiceCarry

    /** Whether the buttons wait. */
    val holds: Boolean get() = this is Holds

    companion object {
        fun reading(photos: Int, notes: Int, homeTakes: Boolean): PhoneChoiceCarry = when {
            photos <= 0 && notes <= 0 -> None
            !homeTakes -> Holds(notesFirst = notes > 0)
            else -> Carries(line(photos, notes))
        }

        /** The Mac's `carriedWithChoiceWords`: what goes with whichever button is pressed, by kind and count. */
        fun line(photos: Int, notes: Int): String {
            val items = buildList {
                if (photos > 0) add(PhoneMessages.`cardCarriedPictures`(`count` = photos))
                if (notes > 0) add(PhoneMessages.`cardCarriedNotes`(`count` = notes))
            }
            return PhoneMessages.`cardCarriedWithChoice`(`count` = photos + notes, `items` = PhoneFormats.list(items))
        }
    }
}
