package com.getinfinitary.app

import android.content.res.Resources
import android.os.Build
import android.icu.text.ListFormatter
import android.icu.text.NumberFormat
import com.getinfinitary.kit.PhoneWords
import java.util.concurrent.ConcurrentHashMap

/**
 * The catalog's words from the app's string resources, which scripts/generate-messages.ts writes for every language
 * the catalog has (docs/android-build.md, "Words"). A message is found by its name, since the kit cannot see `R`.
 */
class ResourceWords(private val resources: Resources, private val packageName: String) : PhoneWords.Source {
    private val ids = ConcurrentHashMap<String, Int>()

    private fun id(name: String, type: String): Int =
        ids.getOrPut("$type/$name") {
            // getIdentifier answers 0 for a name the resources lack, and every catalog message has one.
            @Suppress("DiscouragedApi")
            resources.getIdentifier(name, type, packageName).also { check(it != 0) { "No $type named $name" } }
        }

    override fun format(name: String, fills: List<Any>, count: Int?): String {
        // A number's digits come from ICU, as the desktop's Intl writes them: Arabic in Latin digits, grouped.
        val digits = NumberFormat.getIntegerInstance(resources.configuration.locales[0])
        val values = fills.map { if (it is Int) digits.format(it) else it }.toTypedArray()
        return if (count == null) {
            resources.getString(id(name, "string"), *values)
        } else {
            resources.getQuantityString(id(name, "plurals"), count, *values)
        }
    }

    override fun list(items: List<String>, or: Boolean): String {
        val locale = resources.configuration.locales[0]
        // The Mac's English list has no comma before its last item, where ICU's English writes one.
        if (locale.language == "en") return if (items.size < 2) items.joinToString("") else "${items.dropLast(1).joinToString(", ")} ${if (or) "or" else "and"} ${items.last()}" // i18n-exempt: English's own list form, as formatList writes it
        if (!or) return ListFormatter.getInstance(locale).format(items)
        // ICU's choice list arrives in Android 13; before it a choice list keeps the language's plain separator, never its "and".
        return if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU)
            ListFormatter.getInstance(locale, ListFormatter.Type.OR, ListFormatter.Width.WIDE).format(items)
        else items.joinToString(", ")
    }
}
