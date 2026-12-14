package com.getinfinitary.kit

import kotlinx.serialization.json.JsonObject
import java.io.File

/**
 * The kit's words in its tests: the English catalog itself, each `{fill}` put in place. A plural message picks its
 * `one` form for a count of 1 and its `other` form for any other, as English's plural rule does, and a list reads
 * `a, b and c` (`a, b or c` for choices), as English's own list form on the iPhone and the Mac (`PhoneFormats.list`, `formatList`).
 */
object EnglishWords : PhoneWords.Source {
    private class Message(val other: String, val one: String?)

    private val messages: Map<String, Message> by lazy {
        val folder = File(System.getProperty("infinitary.catalog") ?: error("The build names the English catalog folder"))
        folder.listFiles { file -> file.extension == "json" }.orEmpty().flatMap { file ->
            (PhoneJson.parse(file.readText()) as JsonObject).mapNotNull { (key, value) ->
                value.text?.let { return@mapNotNull key to Message(it, null) }
                val other = value["other"].text ?: return@mapNotNull null
                key to Message(other, value["one"].text)
            }
        }.toMap()
    }

    override fun format(name: String, fills: List<Any>, count: Int?): String {
        val message = messages[name] ?: error("The English catalog has no $name")
        var words = if (count == 1 && message.one != null) message.one else message.other
        // A count's digits are grouped, as the app's `ResourceWords` and the desktop's Intl write them.
        PhoneWords.fills(name).orEmpty().zip(fills).forEach { (fill, value) ->
            words = words.replace("{$fill}", if (value is Int) java.text.NumberFormat.getIntegerInstance(java.util.Locale.US).format(value) else value.toString())
        }
        return words
    }

    override fun list(items: List<String>, or: Boolean): String {
        if (items.size < 2) return items.joinToString("")
        return "${items.dropLast(1).joinToString(", ")} ${if (or) "or" else "and"} ${items.last()}"
    }

    fun use() { PhoneWords.source = this }
}
