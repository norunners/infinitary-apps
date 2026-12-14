package com.getinfinitary.app

import android.content.Context
import androidx.compose.ui.graphics.Color
import com.getinfinitary.kit.PhoneLook as LookChoice
import com.getinfinitary.kit.PhoneOwnTheme
import com.getinfinitary.kit.PhoneOwnThemes
import com.getinfinitary.kit.PhoneSaved
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive

/** The app's own preferences file, where the phone keeps what it never sends to the computer. */
class PreferencesSaved(context: Context) : PhoneSaved {
    private val preferences = context.getSharedPreferences("phone", Context.MODE_PRIVATE)
    override fun read(key: String): String? = preferences.getString(key, null)
    override fun write(key: String, value: String?) { preferences.edit().apply { if (value == null) remove(key) else putString(key, value) }.apply() }
}

/**
 * The one owner of this phone's look, as the iPhone's `PhoneAppearance`: the choice is saved at once, so it survives a
 * relaunch and an update, and never reaches the computer. It also keeps each kept computer's own themes by its pin.
 */
class PhoneAppearance(private val saved: PhoneSaved) {
    private val _look = MutableStateFlow(LookChoice.saved(saved))
    val look: StateFlow<LookChoice> = _look.asStateFlow()
    private var lists: Map<String, List<PhoneOwnTheme>> = PhoneOwnThemes.saved(saved)
    private var heardFrom: String? = null
    private val _ownThemes = MutableStateFlow(PhoneOwnThemes.together(lists))
    /** Every kept computer's own themes together, as Yours lists them. */
    val ownThemes: StateFlow<List<PhoneOwnTheme>> = _ownThemes.asStateFlow()

    fun choose(look: LookChoice) {
        _look.value = look
        look.save(saved)
    }

    /** Every choice in the order Settings lists them: Device, Dark, Light, the built-in themes, then Yours. */
    val looks: List<LookChoice> get() = LookChoice.all + _ownThemes.value.map { LookChoice.Own(it.id) }

    /** The next choice before (-1) or after (1) the current one, kept at the ends, as the arrow keys move it. */
    fun step(offset: Int) {
        val looks = looks
        val at = looks.indexOf(_look.value)
        if (at >= 0 && at + offset in looks.indices) choose(looks[at + offset])
    }

    /**
     * The computer with `pin` sent its own themes again. Another kept computer's list stays, so a pick from it survives
     * showing this one; a pick no kept computer lists any longer goes back to its base, as the computer's window does.
     */
    fun heard(themes: List<PhoneOwnTheme>, pin: String) {
        heardFrom = pin
        keep(lists + (pin to themes))
    }

    /** The kept computers changed: a forgotten one's own themes leave Yours with it. */
    fun kept(pins: Set<String>) = keep(lists.filterKeys { it in pins })

    private fun keep(next: Map<String, List<PhoneOwnTheme>>) {
        if (next != lists) { lists = next; PhoneOwnThemes.save(next, saved) }
        val together = PhoneOwnThemes.together(next, heardFrom)
        if (together == _ownThemes.value) return
        val current = _look.value
        val base = (current as? LookChoice.Own)?.let { own -> _ownThemes.value.firstOrNull { it.id == own.id } }
        _ownThemes.value = together
        if (current is LookChoice.Own && together.none { it.id == current.id }) {
            choose(when { base == null -> LookChoice.Device; base.isDark -> LookChoice.Dark; else -> LookChoice.Light })
        }
    }

    /** Whether `look` draws dark, given the system's own setting for Device. */
    fun dark(look: LookChoice, systemDark: Boolean): Boolean = when (look) {
        LookChoice.Device -> systemDark
        LookChoice.Dark -> true
        LookChoice.Light -> false
        is LookChoice.Theme -> look.theme.isDark
        is LookChoice.Own -> _ownThemes.value.firstOrNull { it.id == look.id }?.isDark ?: systemDark
    }

    /** The palette `look` draws. */
    fun palette(look: LookChoice, systemDark: Boolean): PhonePalette {
        val plain = if (dark(look, systemDark)) PhonePalette.Dark else PhonePalette.Light
        return when (look) {
            is LookChoice.Theme -> look.theme.palette
            is LookChoice.Own -> _ownThemes.value.firstOrNull { it.id == look.id }
                ?.let { PhonePalette.of(it.tokens, plain, ::cssColor) } ?: plain
            else -> plain
        }
    }

    /** What a card's page takes as `colorTheme`: a built-in theme's id, an own theme's tokens, or null. */
    fun frameValue(look: LookChoice): JsonElement = when (look) {
        is LookChoice.Theme -> JsonPrimitive(look.theme.raw)
        is LookChoice.Own -> _ownThemes.value.firstOrNull { it.id == look.id }
            ?.let { theme -> JsonObject(theme.tokens.mapValues { JsonPrimitive(it.value) }) } ?: JsonNull
        else -> JsonNull
    }
}

/** A CSS color as the computer writes its tokens: `#rgb`, `#rrggbb`, `#rrggbbaa` or `rgb()`/`rgba()`; else none. */
fun cssColor(text: String): Color? {
    val value = text.trim()
    if (value.startsWith("#")) {
        val hex = value.drop(1)
        val full = when (hex.length) {
            3 -> hex.map { "$it$it" }.joinToString("") + "ff"
            6 -> hex + "ff"
            8 -> hex
            else -> return null
        }
        val number = full.toLongOrNull(16) ?: return null
        return Color(
            red = ((number shr 24) and 0xff) / 255f, green = ((number shr 16) and 0xff) / 255f,
            blue = ((number shr 8) and 0xff) / 255f, alpha = (number and 0xff) / 255f,
        )
    }
    val match = Regex("""^rgba?\(\s*([\d.]+)[\s,]+([\d.]+)[\s,]+([\d.]+)(?:[\s,/]+([\d.]+%?))?\s*\)$""").find(value) ?: return null
    val (r, g, b) = match.destructured
    val alpha = match.groupValues[4].let { a ->
        when {
            a.isEmpty() -> 1f
            a.endsWith("%") -> a.dropLast(1).toFloatOrNull()?.div(100f)
            else -> a.toFloatOrNull()
        }
    } ?: return null
    val red = r.toFloatOrNull() ?: return null
    val green = g.toFloatOrNull() ?: return null
    val blue = b.toFloatOrNull() ?: return null
    return Color(red / 255f, green / 255f, blue / 255f, alpha.coerceIn(0f, 1f))
}
