package com.getinfinitary.kit

import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject

/**
 * One of a panel's cards on the phone's Home, as the desktop's stack holds one (`PanelCardEntry`,
 * src/renderer/src/app/stack.ts): put up by the panel's `cards.emit` or a header button, drawn by the panel's own card
 * view, held on this phone only and never saved. The iPhone kit's `PhonePanelCardEntry`.
 */
data class PhonePanelCardEntry(
    val panel: String,
    /** The card's own id inside its panel. */
    val id: String,
    val view: String,
    val title: String,
    val width: String,
    /** "content" follows its page's height; "fill" takes the stage's. */
    val height: String,
    val data: JsonElement,
    /** The times it was put up, from 1, so its view hears each press that names it even with the same data. */
    val revision: Int,
    /** Its place, as its page last kept it (`card.keep`), handed to the next page it is born into. */
    val kept: JsonElement,
) {
    /** The stack entry's id, as the desktop names it (`panelCardEntryId`). */
    val entryId: String get() = entryId(panel, id)

    /** What its page hears as view state: its data, revision and kept place (`FramedCard`'s `state.card`). */
    val state: JsonObject get() = PhoneJson.obj("data" to data, "kept" to kept, "revision" to PhoneJson.of(revision))

    companion object {
        fun entryId(panel: String, id: String): String = "panel-card:$panel/$id"
    }
}

/**
 * The panel cards Home holds, with the desktop's rules (`emitPanelCard` and its siblings in
 * src/renderer/src/app/stackActions.ts): a card the captain asked for comes to the front; one put up otherwise waits
 * behind the card being read, marked new; an open id is revised in place, keeping its place; and a panel may have
 * `PhonePanelWords.openCardsMax` cards open at once.
 */
class PhonePanelCards {
    var entries: List<PhonePanelCardEntry> = emptyList()
        private set

    /** The entries put up behind the card being read and not yet shown. */
    var unread: Set<String> = emptySet()
        private set

    /** The card is up: show it now, or leave it where it waits. */
    data class Up(val id: String, val show: Boolean)

    /**
     * Puts up one of [panel]'s cards from a `cards.emit` value the parent page already checked against the desktop's
     * schema and the panel's card views, or revises its open one, and answers its id.
     */
    fun emit(panel: String, card: JsonElement?, front: Boolean): Up {
        val view = card["view"].text ?: throw PhoneError.Refused(NOT_A_CARD)
        val title = card["title"].text ?: throw PhoneError.Refused(NOT_A_CARD)
        val open = entries.filter { it.panel == panel }
        val id = card["id"].text ?: freshId(open)
        val at = entries.indexOfFirst { it.panel == panel && it.id == id }.takeIf { it >= 0 }
        if (at == null && open.size >= PhonePanelWords.openCardsMax) throw PhoneError.Refused(full)
        val entry = PhonePanelCardEntry(
            panel = panel, id = id, view = view, title = title,
            width = card["width"].text ?: PhonePanelWords.defaultCardWidth,
            height = card["height"].text ?: PhonePanelWords.defaultCardHeight,
            data = card["data"] ?: JsonNull,
            revision = (at?.let { entries[it].revision } ?: 0) + 1,
            // A revision is the same card: its place stays until Hide.
            kept = at?.let { entries[it].kept } ?: JsonNull,
        )
        entries = if (at != null) entries.toMutableList().also { it[at] = entry } else entries + entry
        if (front) {
            unread = unread - entry.entryId
            return Up(id, true)
        }
        if (at == null) unread = unread + entry.entryId
        return Up(id, false)
    }

    /**
     * A card a header button names, put up by the app itself on the captain's tap, so it comes to the front. Its id is its
     * name, so a second press brings the same card forward; the button's data stands in for the card's own.
     */
    fun emitNamed(panel: PhonePanel, name: String, data: JsonElement?): String? {
        val declared = panel.cards[name] ?: return null
        if (declared.view !in panel.cardViews) return null
        val card = PhoneJson.obj(
            "id" to PhoneJson.of(name), "view" to PhoneJson.of(declared.view), "title" to PhoneJson.of(declared.title),
            "width" to declared.width?.let(PhoneJson::of), "height" to declared.height?.let(PhoneJson::of),
            "data" to (data ?: declared.data),
        )
        val up = runCatching { emit(panel.id, card, front = true) }.getOrNull() ?: return null
        return PhonePanelCardEntry.entryId(panel.id, up.id)
    }

    fun close(panel: String, id: String) {
        entries = entries.filterNot { it.panel == panel && it.id == id }
        unread = unread - PhonePanelCardEntry.entryId(panel, id)
    }

    /** Takes every card of the panels not in [kept] off Home: a panel that left the computer's list takes its cards. */
    fun keepOnly(kept: Set<String>) {
        entries = entries.filter { it.panel in kept }
        unread = unread.filter { id -> entries.any { it.entryId == id } }.toSet()
    }

    /** Keeps the place of one of [panel]'s open cards, until Hide. */
    fun keep(panel: String, id: String, value: JsonElement?) {
        val at = entries.indexOfFirst { it.panel == panel && it.id == id }.takeIf { it >= 0 } ?: return
        entries = entries.toMutableList().also { it[at] = it[at].copy(kept = value ?: JsonNull) }
    }

    /** The card showed on Home: it is no longer new. */
    fun seen(entryId: String) { unread = unread - entryId }

    /** [panel]'s open cards, as `cards.open` answers them, newest first, saying which one Home shows. */
    fun open(panel: String, shown: String?): JsonArray = JsonArray(entries.filter { it.panel == panel }.reversed().map { entry ->
        PhoneJson.obj(
            "id" to PhoneJson.of(entry.id), "view" to PhoneJson.of(entry.view), "title" to PhoneJson.of(entry.title),
            "width" to PhoneJson.of(entry.width), "height" to PhoneJson.of(entry.height), "shown" to PhoneJson.of(entry.entryId == shown),
        )
    })

    fun entry(entryId: String): PhonePanelCardEntry? = entries.firstOrNull { it.entryId == entryId }

    companion object {
        /** The desktop's `freshPanelCardId`: `card-<n>`, the first number past the open count that no open card takes. */
        internal fun freshId(open: List<PhonePanelCardEntry>): String {
            val taken = open.map { it.id }.toSet()
            var n = open.size + 1
            while ("card-$n" in taken) n += 1
            return "card-$n"
        }

        // i18n-exempt: an author-facing refusal at the panel's call, in the desktop's own words (stackActions.ts)
        internal const val NOT_A_CARD = "cards.emit: not a card"

        // i18n-exempt: an author-facing refusal at the panel's call, in the desktop's own words (stackActions.ts)
        internal val full: String get() = "this panel already has ${PhonePanelWords.openCardsMax} cards open; close one with cards.close first"
    }
}
