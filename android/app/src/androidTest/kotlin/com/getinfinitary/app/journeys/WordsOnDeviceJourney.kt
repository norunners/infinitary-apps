package com.getinfinitary.app.journeys

import android.content.Context
import android.content.res.Configuration
import android.util.LayoutDirection
import androidx.test.core.app.ApplicationProvider
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.getinfinitary.app.ResourceWords
import com.getinfinitary.kit.PhoneMessages
import com.getinfinitary.kit.PhoneWords
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Test
import org.junit.runner.RunWith
import java.util.Locale

/**
 * The installed app words a count as the desktop shows it, on Android's own ICU rather than the JVM's: Latin digits,
 * grouped, in Arabic as in English (the Arabic digits defect INF-10373 fixed), and Arabic lays the app out right to
 * left. The `words` part of the Android check (scripts/android-test-plan.ts).
 */
@RunWith(AndroidJUnit4::class)
class WordsOnDeviceJourney {
    private val app: Context = ApplicationProvider.getApplicationContext()

    private fun speak(tag: String): Context {
        val config = Configuration(app.resources.configuration).apply { setLocale(Locale.forLanguageTag(tag)) }
        return app.createConfigurationContext(config).also { PhoneWords.source = ResourceWords(it.resources, it.packageName) }
    }

    // The words are the process's own, and the journeys of one request share a process: a later journey reads the
    // app's words as the app set them, never this journey's Arabic.
    @After fun speakAsTheApp() { PhoneWords.source = ResourceWords(app.resources, app.packageName) }

    @Test
    fun wordsACountInLatinDigitsInEnglishAndArabic() {
        speak("en")
        assertEquals("Add 1,234 shown", PhoneMessages.`accountsCustomApiAddShown`(1234))
        val arabic = speak("ar")
        assertEquals("أضف النماذج المعروضة (1,234)", PhoneMessages.`accountsCustomApiAddShown`(1234))
        assertEquals(LayoutDirection.RTL, arabic.resources.configuration.layoutDirection)
    }
}
