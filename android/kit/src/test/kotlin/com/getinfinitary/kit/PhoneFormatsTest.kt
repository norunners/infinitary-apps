package com.getinfinitary.kit

import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Test
import java.time.ZoneOffset
import java.time.chrono.IsoChronology
import java.time.format.DateTimeFormatterBuilder
import java.util.Locale

/**
 * The phone writes a date without its year from the locale's own pattern for a skeleton, as the iPhone's templates do,
 * never by cutting the year out of a full pattern, which leaves the year's own word behind in Russian (`г.`) and
 * Portuguese (`de`). The skeletons here are the JDK's CLDR answers, which Android's ICU gives the app the same way.
 */
class PhoneFormatsTest {
    private val saved = Locale.getDefault()

    @After fun restore() { Locale.setDefault(saved); PhoneFormats.skeletons = null }

    // Java 19's template lookup, found by name since the kit compiles for Java 17.
    private val template = DateTimeFormatterBuilder::class.java.getMethod(
        "getLocalizedDateTimePattern", String::class.java, java.time.chrono.Chronology::class.java, Locale::class.java,
    )

    private fun cldr(skeleton: String, locale: Locale): String = template.invoke(null, skeleton, IsoChronology.INSTANCE, locale) as String

    // 5 October 2026, 15:12 UTC. The JDK resolves date skeletons such as `MMMd` but not one joined to a time, so the
    // month and day are the part read here; the time beside them is the locale's own short time either way.
    private val at = 1_791_213_120_000.0

    private fun monthDay(tag: String): String {
        Locale.setDefault(Locale.forLanguageTag(tag))
        PhoneFormats.skeletons = ::cldr
        return PhoneFormats.monthDay(at, ZoneOffset.UTC)
    }

    @Test fun aRussianDateWithoutItsYearKeepsNoWordOfTheYear() {
        assertEquals("5 окт.", monthDay("ru-RU"))
    }

    @Test fun aPortugueseDateWithoutItsYearKeepsNoWordOfTheYear() {
        assertEquals("5 de out.", monthDay("pt-BR"))
    }

    /** ICU answers `j` with a day period in some locales, which `java.time` on Android does not write; AM or PM stands in. */
    @Test fun aDayPeriodReadsAsAmOrPm() {
        assertEquals("h:mm a", PhoneFormats.periodsAsAmPm("h:mm B"))
        assertEquals("a h:mm", PhoneFormats.periodsAsAmPm("BBBB h:mm"))
        assertEquals("h:mm a", PhoneFormats.periodsAsAmPm("h:mm b"))
        assertEquals("h:mm 'Bb'", PhoneFormats.periodsAsAmPm("h:mm 'Bb'"))
    }
}
