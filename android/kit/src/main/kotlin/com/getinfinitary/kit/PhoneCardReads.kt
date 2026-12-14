package com.getinfinitary.kit

import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject

/**
 * What a card's own script may read live (docs/ui-plugins.md, "A card's reads"; docs/android.md, "Home"), the iPhone's
 * `CardWebHost.liveReads` and its `ask`: the reads and views the card's crewmate declared, only while the card is neither
 * past nor ended and never in a cover, and an ask only on a read's channel. The page holds the grant per read and view;
 * native code holds it to reads.
 */
object PhoneCardReads {
    /**
     * The reads and views a body's script may subscribe to now, as the `reads` and `sql` fields its mount carries; an empty
     * object grants nothing.
     */
    fun granted(card: PhoneCard, cover: Boolean): JsonObject {
        if (cover || card.isPast || !card.value["ended"].isNull) return JsonObject(emptyMap())
        val fields = mutableMapOf<String, JsonElement>()
        for (key in listOf("reads", "sql")) {
            val names = card.value[key].list.filter { it.text != null }
            if (names.isNotEmpty()) fields[key] = JsonArray(names)
        }
        return JsonObject(fields)
    }

    /** The channel a body's ask may go on, or null when it may not: a read's channel, while [granted] grants any. */
    fun allows(channel: String?, granted: JsonObject): PhonePanelRequest? {
        if (granted.isEmpty()) return null
        return channel?.let(PhonePanelRequest::of)?.takeIf { it in PhonePanelRequest.cardReads }
    }
}
