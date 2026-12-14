package com.getinfinitary.app

import android.content.Context
import android.content.pm.ApplicationInfo
import android.icu.text.NumberFormat
import android.icu.text.PluralRules
import android.util.LayoutDirection
import androidx.test.core.app.ApplicationProvider
import com.getinfinitary.kit.PhoneWords
import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.xmlpull.v1.XmlPullParser
import java.io.File
import java.util.Locale

/**
 * The approved Android plan (INF-10335, part 3): the Android app says what the desktop says, in every language the
 * catalog has. scripts/generate-messages.ts writes each language's strings.xml; these read them through Android's own
 * resources, compiled by Android's resource compiler, and word them as the desktop and the catalog do.
 */
@RunWith(RobolectricTestRunner::class)
class PhoneMessagesTest {
    private val context: Context = ApplicationProvider.getApplicationContext()
    private val catalogDir = File(System.getProperty("infinitary.catalog") ?: error("The build names the catalog folder"))

    private fun speak(tag: String) {
        RuntimeEnvironment.setQualifiers(qualifier(tag))
        PhoneWords.source = ResourceWords(context.resources, context.packageName)
    }

    /** Android's resource qualifier for a catalog language: a bare language as is, one with a script or region in BCP 47. */
    private fun qualifier(tag: String) = if ('-' in tag) "b+${tag.replace('-', '+')}" else tag

    /**
     * Every saved fact the desktop words in scripts/generate-messages.ts's fixture, its fills plain words or counts,
     * worded from the English resources exactly as the desktop's own `wordSaid` words it, digits grouped included.
     */
    @Test
    fun wordsEverySavedFactAsTheDesktopDoes() {
        speak("en")
        val cases = JSONArray(javaClass.classLoader!!.getResource("fixtures/PhoneWords.generated.json")!!.readText())
        for (at in 0 until cases.length()) {
            val case = cases.getJSONObject(at)
            val said = case.getJSONObject("said")
            val name = said.getString("m")
            val fills = PhoneWords.fills(name) ?: continue
            val given = said.optJSONObject("a") ?: JSONObject()
            if (fills.any { given.opt(it) !is String && given.opt(it) !is Number } || case.isNull("words")) continue
            val count = PhoneWords.count(name)
            val values = fills.map { blank -> if (blank == count) given.getInt(blank) else given.get(blank).toString() }
            assertEquals(name, case.getString("words"), PhoneWords.format(name, values, count?.let { given.getInt(it) }))
        }
    }

    /**
     * Every message in every catalog language, each blank filled apart and each plural at counts that pick each of the
     * language's forms, worded from that language's resources exactly as its catalog file writes it.
     */
    @Test
    fun wordsEveryMessageInEveryLanguageAsTheCatalogWritesIt() {
        val english = catalogMessages("en")
        for (tag in catalogTags()) {
            speak(tag)
            val locale = Locale.forLanguageTag(tag)
            val rules = PluralRules.forLocale(locale)
            val digits = NumberFormat.getIntegerInstance(locale)
            val messages = catalogMessages(tag)
            for ((name, source) in english) {
                val message = messages[name] ?: source
                val fills = PhoneWords.fills(name)!!
                val count = PhoneWords.count(name)
                for (n in if (count == null) listOf(0) else listOf(0, 1, 2, 3, 11, 100)) {
                    val template = if (message is JSONObject) message.optString(rules.select(n.toDouble()), message.getString("other")) else message as String
                    val expected = filled(template) { blank -> if (blank == count) digits.format(n) else "‹$blank›" }
                    val values = fills.map { blank -> if (blank == count) n else "‹$blank›" }
                    assertEquals("$tag $name $n", expected, PhoneWords.format(name, values, count?.let { n }))
                }
            }
        }
    }

    /**
     * INF-11906: the debug build these tests read carries Android's pseudo-language en-XA, so the languages journey
     * finds a word that skipped the catalog by its missing brackets. Every catalog message, each blank filled apart and
     * a plural at each of English's forms, reads bracketed.
     */
    @Test
    fun bracketsEveryMessageInThePseudoLanguage() {
        speak("en-XA")
        for (name in catalogMessages("en").keys) {
            val fills = PhoneWords.fills(name)!!
            val count = PhoneWords.count(name)
            for (n in if (count == null) listOf(0) else listOf(1, 2)) {
                val values = fills.map { blank -> if (blank == count) n else "‹$blank›" }
                val words = PhoneWords.format(name, values, count?.let { n })
                assertTrue("en-XA $name $n reads \"$words\"", words.startsWith("[") && words.endsWith("]"))
            }
        }
    }

    /** The languages the app offers Android's own language setting, its `locales_config`, are the catalog's, and Arabic lays the app out right to left. */
    @Test
    fun offersEveryCatalogLanguageAndReadsArabicRightToLeft() {
        val offered = mutableListOf<String>()
        context.resources.getXml(R.xml.locales_config).use { xml ->
            while (xml.next() != XmlPullParser.END_DOCUMENT) {
                if (xml.eventType == XmlPullParser.START_TAG && xml.name == "locale") offered += xml.getAttributeValue(ANDROID, "name")
            }
        }
        assertEquals(catalogTags(), offered)
        assertTrue(context.applicationInfo.flags and ApplicationInfo.FLAG_SUPPORTS_RTL != 0)
        speak("ar")
        assertEquals(LayoutDirection.RTL, context.resources.configuration.layoutDirection)
    }

    private companion object {
        const val ANDROID = "http://schemas.android.com/apk/res/android"
    }

    /** The catalog's languages, English first and the rest in name order, as scripts/generate-messages.ts reads them. */
    private fun catalogTags(): List<String> =
        listOf("en") + catalogDir.list()!!.filter { it != "en" }.sortedWith(compareBy { it })

    /** One language's messages by name, across its area files: a string, or an object of plural forms. */
    private fun catalogMessages(tag: String): Map<String, Any> =
        File(catalogDir, tag).listFiles()!!.filter { it.name.endsWith(".json") }.flatMap { file ->
            val messages = JSONObject(file.readText())
            messages.keys().asSequence().map { it to messages.get(it) }.toList()
        }.toMap()

    /** A catalog template with each `{blank}` filled and `{{` and `}}` written as one brace. */
    private fun filled(template: String, value: (String) -> String): String {
        val out = StringBuilder()
        var at = 0
        while (at < template.length) {
            val char = template[at]
            val next = template.getOrNull(at + 1)
            when {
                (char == '{' && next == '{') || (char == '}' && next == '}') -> { out.append(char); at += 2 }
                char == '{' -> {
                    val end = template.indexOf('}', at)
                    out.append(value(template.substring(at + 1, end)))
                    at = end + 1
                }
                else -> { out.append(char); at += 1 }
            }
        }
        return out.toString()
    }
}
