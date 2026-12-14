package com.getinfinitary.kit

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

        /** Items joined as one list, as the Mac's `formatList` joins them in the app's language. */
        fun list(items: List<String>): String
    }

    @Volatile
    var source: Source? = null

    private fun words(): Source = source ?: error("PhoneWords.source is set by the app before any words are read")

    fun format(name: String, fills: List<Any>, count: Int? = null): String = words().format(name, fills, count)

    fun list(items: List<String>): String = words().list(items)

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
}
