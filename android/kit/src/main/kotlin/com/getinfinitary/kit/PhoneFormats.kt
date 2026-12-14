package com.getinfinitary.kit

import java.time.Instant
import java.time.ZoneId
import java.time.chrono.IsoChronology
import java.time.format.DateTimeFormatter
import java.time.format.DateTimeFormatterBuilder
import java.time.format.FormatStyle
import java.util.Locale
import kotlin.math.floor
import kotlin.math.max
import kotlin.math.roundToLong

/**
 * Every date, time, age, duration and number the phone writes for a person (docs/i18n.md, "On the phone"), in the
 * phone's own locale, as the Mac's `src/shared/i18n/format.ts` writes the desktop's. The short unit forms (`5m`, `2h`,
 * `under 1m`) are the catalog's `phoneFormat…` messages, filled with numbers written here. Dates come from `java.time`;
 * a date without its year comes from the locale's own pattern for a skeleton (`skeletons`), as the iPhone's templates
 * do. Times are milliseconds since the epoch, as the computer sends them.
 */
object PhoneFormats {
    /**
     * The locale's own pattern for an ICU skeleton such as `MMMd`; the app gives Android's (`getBestDateTimePattern`).
     * A plain JVM before Java 19 has no skeletons, so there the medium pattern with its year taken out stands in: that
     * leaves a word that belonged to the year in some languages (Russian `г.`, Portuguese `de`), which skeletons never do.
     */
    @Volatile var skeletons: ((skeleton: String, locale: Locale) -> String)? = null

    private fun best(skeleton: String, medium: FormatStyle?, short: FormatStyle?): String =
        skeletons?.invoke(skeleton, locale)?.let(::periodsAsAmPm)?.takeIf(::usable)
            ?: withoutYear(DateTimeFormatterBuilder.getLocalizedDateTimePattern(medium, short, IsoChronology.INSTANCE, locale))

    /**
     * ICU answers `j` with a day period (`B`, "in the afternoon") in some locales, which Android's `java.time` does not
     * write; AM and PM say the same hour.
     */
    internal fun periodsAsAmPm(pattern: String): String {
        val out = StringBuilder()
        var quoted = false
        for (c in pattern) {
            if (c == '\'') quoted = !quoted
            val period = !quoted && (c == 'B' || c == 'b')
            // `BBBB` is one field, as `a` is.
            if (period && out.lastOrNull() == 'a') continue
            out.append(if (period) 'a' else c)
        }
        return out.toString()
    }

    private fun usable(pattern: String): Boolean = runCatching { DateTimeFormatter.ofPattern(pattern, locale) }.isSuccess

    /** The phone's own locale: its language and region from the system settings. */
    val locale: Locale get() = Locale.getDefault()

    /** A language named in itself, as the system settings list it: `English`, `日本語`, `العربية`. */
    fun languageName(tag: String): String {
        val own = Locale.forLanguageTag(tag)
        val name = own.getDisplayName(own)
        return if (name.isEmpty()) tag else name.replaceFirstChar { it.titlecase(own) }
    }

    /** A whole number with no grouping, as the Mac writes one inside an age or a duration. */
    internal fun whole(number: Long): String = number.toString()

    /** A short age beside a fact, as the feed writes it: `now`, `5m`, `2h`, `3d` (`feedRelativeAge`, src/shared/relativeAge.ts). */
    fun relativeAge(at: Double, now: Double): String {
        val seconds = floor(max(0.0, now - at) / 1000).toLong()
        if (seconds < 60) return PhoneMessages.phoneFormatNow()
        val minutes = seconds / 60
        if (minutes < 60) return PhoneMessages.phoneFormatMinutes(minutes = whole(minutes))
        val hours = minutes / 60
        return if (hours < 24) PhoneMessages.phoneFormatHours(hours = whole(hours)) else PhoneMessages.phoneFormatDays(days = whole(hours / 24))
    }

    /** Whole minutes as 2d 3h, 1h 35m or 4m (`formatDurationShort`, src/shared/quotaSignals.ts). */
    fun durationShort(ms: Double): String {
        // Half a minute rounds away from zero, as Swift's `.toNearestOrAwayFromZero` and JavaScript's Math.round agree on.
        val total = max(0L, (ms / 60_000).let { if (it >= 0) floor(it + 0.5) else -floor(-it + 0.5) }.toLong())
        val days = total / (60 * 24)
        val hours = (total % (60 * 24)) / 60
        val minutes = total % 60
        val d = whole(days); val h = whole(hours); val m = whole(minutes)
        if (days > 0) return if (hours > 0) PhoneMessages.phoneFormatDaysHours(days = d, hours = h) else PhoneMessages.phoneFormatDays(days = d)
        if (hours > 0) return if (minutes > 0) PhoneMessages.phoneFormatHoursMinutes(hours = h, minutes = m) else PhoneMessages.phoneFormatHours(hours = h)
        return PhoneMessages.phoneFormatMinutes(minutes = m)
    }

    /** A checks run's length: `under 1m`, `15m`, `1h 05m`. */
    fun checksDuration(ms: Double): String {
        val minutes = floor(max(0.0, ms) / 60_000).toLong()
        if (minutes < 1) return PhoneMessages.phoneFormatUnderMinute()
        if (minutes < 60) return PhoneMessages.phoneFormatMinutes(minutes = whole(minutes))
        return PhoneMessages.phoneFormatHoursMinutes(hours = whole(minutes / 60), minutes = (minutes % 60).toString().padStart(2, '0'))
    }

    /**
     * Items joined as one list (`formatList`, src/shared/i18n/format.ts): `a, b and c` in English, as the Mac has always
     * written them, and the app language's own form otherwise, which the words' source owns; `or` joins choices: `a, b or c`.
     */
    fun list(items: List<String>, or: Boolean = false): String = PhoneWords.list(items, or)

    /** The time of day: `3:12 PM`. */
    fun time(at: Double, zone: ZoneId = ZoneId.systemDefault()): String =
        DateTimeFormatter.ofLocalizedTime(FormatStyle.SHORT).withLocale(locale).format(instant(at).atZone(zone))

    /** The date and the time of day: `Oct 5, 2026, 3:12 PM`. */
    fun dateTime(at: Double, zone: ZoneId = ZoneId.systemDefault()): String =
        DateTimeFormatter.ofLocalizedDateTime(FormatStyle.MEDIUM, FormatStyle.SHORT).withLocale(locale).format(instant(at).atZone(zone))

    /** INF-4207 piece 2: the time of day, with the month and day in front when it is not today: `3:12 PM`, `Oct 5, 3:12 PM`. */
    fun since(at: Double, now: Double = System.currentTimeMillis().toDouble(), zone: ZoneId = ZoneId.systemDefault()): String =
        if (sameDay(at, now, zone)) time(at, zone) else pattern(monthDayTime(), at, zone)

    /** The month and day: `Oct 5`. */
    fun monthDay(at: Double, zone: ZoneId = ZoneId.systemDefault()): String =
        pattern(best("MMMd", FormatStyle.MEDIUM, null), at, zone)

    /** The time of day with its zone, and the date in front when it is not today, as the Mac's clock writes it. */
    fun clock(at: Double, now: Double, zone: ZoneId): String {
        val time = DateTimeFormatterBuilder.getLocalizedDateTimePattern(null, FormatStyle.SHORT, IsoChronology.INSTANCE, locale)
        return pattern((if (sameDay(at, now, zone)) time else monthDayTime()) + " z", at, zone)
    }

    private fun monthDayTime(): String = best("MMMdjmm", FormatStyle.MEDIUM, FormatStyle.SHORT)

    /** The month, the day and the time of day: `Oct 5, 3:12 PM`. */
    fun monthDayTime(at: Double, zone: ZoneId = ZoneId.systemDefault()): String = pattern(monthDayTime(), at, zone)

    /** A localized pattern with its year and the separator that joins it taken out: `MMM d, y, h:mm a` reads `MMM d, h:mm a`. */
    internal fun withoutYear(pattern: String): String =
        if (pattern.startsWith("y")) pattern.replace(Regex("^y+[^A-Za-z']*"), "")
        else pattern.replace(Regex("[\\s,./\\-]*y+"), "")

    private fun pattern(pattern: String, at: Double, zone: ZoneId): String =
        DateTimeFormatter.ofPattern(pattern, locale).format(instant(at).atZone(zone))

    private fun instant(at: Double): Instant = Instant.ofEpochMilli(at.roundToLong())

    private fun sameDay(a: Double, b: Double, zone: ZoneId): Boolean =
        instant(a).atZone(zone).toLocalDate() == instant(b).atZone(zone).toLocalDate()
}
