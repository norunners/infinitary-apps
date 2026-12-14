package com.getinfinitary.kit

import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.doubleOrNull

/**
 * A line the Mac saved as a fact (docs/i18n.md, "Saved facts"): a catalog message by name and what fills its blanks, so
 * the phone words it in its own language when it shows it. The Mac's `said.ts` owns the shape.
 */
data class PhoneSaid(val m: String, val a: Map<String, Fill>? = null) {
    /** A blank's fill: words shown as they are, a count, a time of day worded where it is shown, or another message. */
    sealed interface Fill {
        data class words(val words: String) : Fill
        data class count(val count: Double) : Fill
        data class time(val time: Double) : Fill
        data class part(val part: PhoneSaid) : Fill

        companion object {
            fun read(value: JsonElement): Fill {
                (value as? JsonPrimitive)?.let { primitive ->
                    if (primitive.isString) return words(primitive.content)
                    primitive.doubleOrNull?.let { return count(it) }
                }
                (value as? JsonObject)?.get("time")?.let { at ->
                    runCatching { PhoneFields.readDouble(at) }.getOrNull()?.let { return time(it) }
                }
                return part(PhoneSaid.read(value))
            }
        }
    }

    /**
     * The fact with each blank the Mac filled with itself named from the phone, as the Mac's `placesAs` names it on
     * another computer (src/shared/deviceNames.ts): this computer becomes the Mac's name, and here becomes on it.
     */
    fun placed(name: String): PhoneSaid {
        val given = a ?: return this
        val fills = given.toMutableMap()
        for ((blank, fill) in given) {
            val place = (fill as? Fill.part)?.part ?: continue
            if (place.m == PhoneContract.placeThis) fills[blank] = Fill.words(name)
            if (place.m == PhoneContract.placeHere) fills[blank] = Fill.part(PhoneSaid(PhoneContract.placeOn, mapOf("computer" to Fill.words(name))))
        }
        return if (fills == given) this else PhoneSaid(m, fills)
    }

    companion object {
        fun read(value: JsonElement): PhoneSaid {
            val fields = PhoneFields.of(value)
            return PhoneSaid(fields.string("m"), fields.mapOr("a", Fill::read))
        }
    }
}

/**
 * The catalog's words on Android (docs/android-build.md, "Words"): `PhoneMessages` names each message and its fills,
 * and the app's string resources word it in the app's language through `source`, which the app sets before it shows
 * anything. The kit itself never reads Android, so its tests run on any JVM.
 */
object PhoneWords {
    /** What words a message: the app's string resources, or a test's stand-in. */
    interface Source {
        /** One message in the app's language, its fills in the order `fills(name)` lists them; `count` picks a plural's form. */
        fun format(name: String, fills: List<Any>, count: Int?): String

        /** Items joined as one list, as the Mac's `formatList` joins them in the app's language; `or` joins choices. */
        fun list(items: List<String>, or: Boolean = false): String
    }

    @Volatile
    var source: Source? = null

    private fun words(): Source = source ?: error("PhoneWords.source is set by the app before any words are read")

    fun format(name: String, fills: List<Any>, count: Int? = null): String = words().format(name, fills, count)

    fun list(items: List<String>, or: Boolean = false): String = words().list(items, or)

    /**
     * Words led by a capital, as a heading reads the Mac's lowercase name of a group: its first letter in upper case,
     * and unchanged in a script with no case.
     */
    fun sentence(words: String): String = words.replaceFirstChar { it.uppercase() }

    /** A message's fills, its count included, in the order its format numbers them: the Mac's `MESSAGE_FILLS`. */
    fun fills(name: String): List<String>? = table[name]?.first

    /** The fill whose count picks a plural message's form, or null for a message with one form. */
    fun count(name: String): String? = table[name]?.second

    private val table: Map<String, Pair<List<String>, String?>> by lazy {
        val stream = PhoneWords::class.java.getResourceAsStream("PhoneMessageFills.generated.tsv")
            ?: error("The kit carries PhoneMessageFills.generated.tsv")
        stream.bufferedReader().useLines { lines ->
            lines.associate { line ->
                val (name, fills, count) = line.split('\t')
                name to Pair(if (fills.isEmpty()) emptyList() else fills.split(','), count.ifEmpty { null })
            }
        }
    }

    /**
     * A saved fact in the app's language, as the Mac's `wordSaid` words it, or null when this catalog cannot word it - a
     * message it does not have, or a blank the fact never filled - so the caller shows the English saved beside it.
     */
    fun word(said: PhoneSaid): String? {
        val blanks = fills(said.m) ?: return null
        val count = count(said.m)
        val filled = mutableListOf<Any>()
        var counted: Int? = null
        for (blank in blanks) {
            val fill = said.a?.get(blank) ?: return null
            if (blank == count) {
                val number = (fill as? PhoneSaid.Fill.count)?.count ?: return null
                if (number % 1.0 != 0.0) return null
                counted = number.toInt()
                filled += number.toInt()
                continue
            }
            filled += when (fill) {
                is PhoneSaid.Fill.words -> fill.words
                // A number in a blank that is not a count shows as the Mac's template writes it.
                is PhoneSaid.Fill.count -> if (fill.count % 1.0 == 0.0) fill.count.toLong().toString() else fill.count.toString()
                is PhoneSaid.Fill.time -> PhoneFormats.time(fill.time)
                is PhoneSaid.Fill.part ->
                    (if (fill.part.m == PhoneContract.saidList) list(fill.part) else word(fill.part)) ?: return null
            }
        }
        return format(said.m, filled, counted)
    }

    /**
     * A list fill in the app's language, as the Mac's `saidList` shapes it and `formatList` words it: the listed messages
     * under "0", "1" and on, each with no blanks of its own, or null when any is not one this catalog words.
     */
    private fun list(part: PhoneSaid): String? {
        val given = part.a.orEmpty()
        val items = (0 until given.size).map { at ->
            val name = (given[at.toString()] as? PhoneSaid.Fill.words)?.words ?: return null
            word(PhoneSaid(name)) ?: return null
        }
        return if (items.isEmpty()) null else PhoneFormats.list(items)
    }

    /**
     * A card's saved title or button label in the app's language, when its body carries the fact it was saved from, as
     * the Mac's `wordedCardText` words it; otherwise, or when the phone cannot word that fact, the words as saved.
     */
    fun cardText(text: String, body: String?): String {
        if (body == null) return text
        val mark = "${PhoneContract.cardWordsMark}=\""
        val start = body.indexOf(mark).takeIf { it >= 0 }?.plus(mark.length) ?: return text
        val end = body.indexOf('"', start).takeIf { it >= 0 } ?: return text
        val raw = body.substring(start, end)
            .replace("&quot;", "\"").replace("&#39;", "'").replace("&lt;", "<").replace("&gt;", ">").replace("&amp;", "&")
        val words = runCatching {
            (PhoneJson.parse(raw) as JsonArray).map { PhoneFields.readString(it["text"]!!) to PhoneSaid.read(it["said"]!!) }
        }.getOrNull() ?: return text
        val saved = words.firstOrNull { it.first == text } ?: return text
        return word(saved.second) ?: text
    }

    /**
     * A saved line as the phone shows it (docs/i18n.md, "Saved facts"): its fact in the app's language, or the English
     * the Mac saved beside it when the phone cannot word the fact. A line in the Mac's own words (`here`) names that Mac
     * where it says this computer, as the Mac's own view of another computer does (src/main/view/namedHere.ts): a fact's
     * places are named first, and words that still say this computer keep their English with the Mac's name in it.
     */
    fun line(text: String, said: PhoneSaid?, here: Boolean, home: String?): String {
        if (!here || home == null) return said?.let(::word) ?: text
        val named = PhoneContract.hereWords.fold(text) { words, mark -> words.replace(mark, home) }
        if (said == null) return named
        val placed = said.placed(home)
        if (placed != said) return word(placed) ?: named
        return if (named == text) word(said) ?: text else named
    }

    /**
     * A saved line's words as a reader decodes them: `text`, worded from `said` and named by `saidHere` beside it. `home`
     * is the Mac's name, which the iPhone hands its decoder as `phoneHome`; a fact or mark of a shape this phone does not
     * know is passed over, as the iPhone's `try?` does.
     */
    internal fun line(fields: PhoneFields, home: String?, text: String = "text", said: String = "said", here: String = "saidHere"): String {
        val english = fields.string(text)
        val fact = runCatching { fields.objOr(said, PhoneSaid::read) }.getOrNull()
        val mine = runCatching { fields.boolOr(here) }.getOrNull() == true
        return line(english, fact, mine, home)
    }
}
