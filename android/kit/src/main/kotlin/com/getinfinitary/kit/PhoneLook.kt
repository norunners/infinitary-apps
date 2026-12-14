package com.getinfinitary.kit

import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive

/**
 * What this phone keeps of its own, apart from the computer: a few words under a key, as the iPhone keeps them in its
 * app defaults. The app gives the kit its own preferences file; the tests give a map.
 */
interface PhoneSaved {
    fun read(key: String): String?
    fun write(key: String, value: String?)
}

/**
 * The phone's own theme, as the iPhone's `PhoneLook`: match the device, Dark, Light, a built-in color theme or one of
 * the person's own themes (`own-` ids). The choice is saved on the phone only, so Leave, Forget and joining another
 * computer keep it, and it never reaches the computer. Nothing saved, or a value this version does not know, reads as
 * matching the device.
 */
sealed class PhoneLook {
    data object Device : PhoneLook()
    data object Dark : PhoneLook()
    data object Light : PhoneLook()
    data class Theme(val theme: PhoneColorTheme) : PhoneLook()
    data class Own(val id: String) : PhoneLook()

    /** What the phone-theme key saves: device, dark, light, a built-in theme's id as the computer names it, or an own id. */
    val raw: String
        get() = when (this) {
            Device -> "device"
            Dark -> "dark"
            Light -> "light"
            is Theme -> theme.raw
            is Own -> id
        }

    /** Device, Dark and Light as short as the computer's; a built-in theme under its maker's name in every language. */
    val words: String
        get() = when (this) {
            Device -> PhoneMessages.`phoneLookDevice`()
            Dark -> PhoneMessages.`phoneLookDark`()
            Light -> PhoneMessages.`phoneLookLight`()
            is Theme -> theme.title
            is Own -> id
        }

    /** The built-in theme this choice draws, if any. */
    val colorTheme: PhoneColorTheme? get() = (this as? Theme)?.theme

    fun save(saved: PhoneSaved) = saved.write(KEY, raw)

    companion object {
        const val KEY = "phone-theme"

        /** Device, Dark and Light first, then the built-in themes in the computer's order. */
        val all: List<PhoneLook> get() = listOf(Device, Dark, Light) + PhoneColorTheme.entries.map(::Theme)

        fun of(raw: String): PhoneLook? = when {
            raw == "device" -> Device
            raw == "dark" -> Dark
            raw == "light" -> Light
            raw.startsWith("own-") -> Own(raw)
            else -> PhoneColorTheme.of(raw)?.let(::Theme)
        }

        fun saved(saved: PhoneSaved): PhoneLook = saved.read(KEY)?.let(::of) ?: Device
    }
}

/**
 * One of the person's own color themes as the computer worked it out (`inf:settings:own-themes:get`): its id and name,
 * the base it sits on and every color token, so the phone draws it with none of the math.
 */
data class PhoneOwnTheme(val id: String, val name: String, val base: String, val tokens: Map<String, String>) {
    val isDark: Boolean get() = base == "dark"

    val json: JsonObject
        get() = JsonObject(mapOf(
            "id" to JsonPrimitive(id), "name" to JsonPrimitive(name), "base" to JsonPrimitive(base),
            "tokens" to JsonObject(tokens.mapValues { JsonPrimitive(it.value) }),
        ))

    companion object {
        /** A theme as the read answers it; one missing its id, name or base is none. */
        fun of(value: JsonElement?): PhoneOwnTheme? {
            val id = value["id"].text ?: return null
            val name = value["name"].text ?: return null
            val base = value["base"].text ?: return null
            val tokens = (value["tokens"] as? JsonObject)?.mapNotNull { (key, token) -> token.text?.let { key to it } }?.toMap() ?: emptyMap()
            return PhoneOwnTheme(id, name, base, tokens)
        }
    }
}

/**
 * The last list of own themes the phone read from each kept computer, by that computer's pin, kept beside the phone's
 * theme, so Yours and a pick among them survive a relaunch, a computer that cannot answer the read and showing another.
 */
object PhoneOwnThemes {
    const val KEY = "phone-own-themes"

    /** The read's answer: its themes, each one the phone can draw. */
    fun answer(value: JsonElement?): List<PhoneOwnTheme> = value["themes"].list.mapNotNull(PhoneOwnTheme::of)

    fun saved(saved: PhoneSaved): Map<String, List<PhoneOwnTheme>> {
        val read = saved.read(KEY)?.let { runCatching { PhoneJson.parse(it) }.getOrNull() } as? JsonObject ?: return emptyMap()
        return read.mapValues { (_, list) -> list.list.mapNotNull(PhoneOwnTheme::of) }
    }

    fun save(lists: Map<String, List<PhoneOwnTheme>>, saved: PhoneSaved) =
        saved.write(KEY, PhoneJson.write(JsonObject(lists.mapValues { (_, themes) -> JsonArray(themes.map { it.json }) })))

    /**
     * Every kept computer's themes as one list under Yours: `first`'s own, then the others' by pin, a theme whose id an
     * earlier list already gave left out, since a pick names only the id.
     */
    fun together(lists: Map<String, List<PhoneOwnTheme>>, first: String? = null): List<PhoneOwnTheme> {
        val seen = mutableSetOf<String>()
        val pins = lists.keys.sortedWith { a, b -> if (a == b) 0 else if (a == first || (b != first && a < b)) -1 else 1 }
        return pins.flatMap { lists[it].orEmpty() }.filter { seen.add(it.id) }
    }
}

/**
 * What one box on the phone takes in pictures - the message box and a task's steer box - as the Mac's
 * `takeWithinBudget` decides it (src/shared/pictureSets.ts). A home that lists `message-picture-sets` takes pictures up
 * to [SET_BYTES] together, with no count of their own; any other takes `PhoneLimits.images`.
 * Sizes are the pictures' bytes before base64, as the home weighs them.
 */
object PhonePictureBudget {
    /**
     * A set's bytes on Android: less than the home's `PhoneLimits.messagePictures`, because the set goes as base64, a
     * third larger, in one message no longer than `PhoneSocket.MOST_BYTES`, with room left for the words.
     */
    const val SET_BYTES = 12_000_000

    /** How many the Photo Picker may hand over at once: no count where the home takes whole sets, else the room left. */
    fun selectionLimit(held: List<Int>, sets: Boolean): Int? = if (sets) null else maxOf(1, PhoneLimits.images - held.size)

    fun hasRoom(held: List<Int>, sets: Boolean): Boolean =
        if (sets) held.sum() < SET_BYTES else held.size < PhoneLimits.images

    fun takes(bytes: Int, held: List<Int>, sets: Boolean): Boolean =
        if (sets) held.sum() + bytes <= SET_BYTES else held.size < PhoneLimits.images

    /** The pictures a box keeps from `items`, in order, each that still fits after those before it. */
    fun <Item> kept(items: List<Item>, sets: Boolean, bytes: (Item) -> Int): List<Item> {
        val held = mutableListOf<Int>()
        return items.filter { item ->
            val size = bytes(item)
            takes(size, held, sets).also { if (it) held += size }
        }
    }
}
