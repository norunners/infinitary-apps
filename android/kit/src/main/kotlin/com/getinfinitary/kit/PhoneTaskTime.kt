package com.getinfinitary.kit

import java.time.ZoneId
import kotlin.math.floor
import kotlin.math.max
import kotlinx.serialization.json.JsonElement

/**
 * A task record's Timeline tab (docs/android.md, "Tasks, Activity and the record"; the Mac's `TaskTimelineView` and
 * `taskTimeWords`, src/renderer/src/cards/): where the task's time went, as the detail read's `time` sends it. The
 * computer works the lanes out; the phone only draws them. The read stays raw JSON on `PhoneTask.time`, so a newer
 * computer's shape the phone cannot read leaves out the tab, never the record, and a lane the phone does not know is
 * left out of the tab. The iPhone's PhoneTaskTime.swift; PhoneRecordRulesTest replays the Mac's own words.
 */
class PhoneTaskTime private constructor(
    /** When the task was created. */
    val from: Double,
    /** When it closed, or when the computer read it while it is open. */
    val to: Double,
    /** Whether `to` is the read's now: the task is still open. */
    val open: Boolean,
    /** Every lane the phone knows, in the Mac's order. */
    val lanes: List<LaneRead>,
) {
    /** The lanes in the order the Mac draws them (`TASK_TIME_LANES`, src/shared/taskTime.ts). */
    enum class Lane(val raw: String) {
        working("working"), checks("checks"), review("review"), waitingOnYou("waiting-on-you"),
        waitingInLine("waiting-in-line"), merging("merging"), nothingRecorded("nothing-recorded");

        /** The lane's name (`laneWords`). */
        val words: String
            get() = when (this) {
                working -> PhoneMessages.taskTimeLaneWorking()
                checks -> PhoneMessages.taskTimeLaneChecks()
                review -> PhoneMessages.taskTimeLaneReview()
                waitingOnYou -> PhoneMessages.taskTimeLaneWaitingOnYou()
                waitingInLine -> PhoneMessages.taskTimeLaneWaitingInLine()
                merging -> PhoneMessages.taskTimeLaneMerging()
                nothingRecorded -> PhoneMessages.taskTimeLaneNothingRecorded()
            }
    }

    /** One stretch of a lane, in epoch milliseconds. */
    data class Span(val from: Double, val to: Double)

    data class LaneRead(val lane: Lane, val spans: List<Span>, val totalMs: Double)

    /** The whole's length from created to closed or now. */
    val wholeMs: Double get() = to - from

    /** The whole as the tab's first line says it, split where the length sits so the length can be drawn in mono. */
    val wholeWords: Triple<String, String, String>
        get() {
            val mark = "\u0000"
            val sentence = if (open) PhoneMessages.taskTimeWholeOpen(duration = mark) else PhoneMessages.taskTimeWholeClosed(duration = mark)
            val parts = sentence.split(mark)
            return Triple(parts.first(), length(wholeMs), parts.drop(1).joinToString(""))
        }

    /** A moment on the clock: the time alone when the whole is within a day, the month and day too past it. */
    fun moment(at: Double, zone: ZoneId = ZoneId.systemDefault()): String =
        if (wholeMs < DAY) PhoneFormats.time(at, zone) else PhoneFormats.monthDayTime(at, zone)

    /** The clock's right end: Now while the task is open. */
    fun end(zone: ZoneId = ZoneId.systemDefault()): String = if (open) PhoneMessages.taskTimeNow() else moment(to, zone)

    /** A lane's stretches, as the Mac lists them under the clock: `9:00 AM to 9:25 AM, 25m · …`. */
    fun stretches(lane: LaneRead, zone: ZoneId = ZoneId.systemDefault()): String =
        lane.spans.joinToString(" · ") { span ->
            PhoneMessages.taskTimeSpanRead(
                duration = length(span.to - span.from), from = moment(span.from, zone),
                to = if (open && span.to == to) PhoneMessages.taskTimeNow() else moment(span.to, zone),
            )
        }

    /** Where a stretch sits on the track, as fractions of the whole: its leading edge and its width. */
    fun place(span: Span): Pair<Double, Double> {
        val whole = max(1.0, wholeMs)
        return (span.from - from) / whole to (span.to - span.from) / whole
    }

    companion object {
        private const val DAY = 24.0 * 60 * 60 * 1000

        /** The detail read's `time`, or null when there is none the phone can read. */
        fun read(value: JsonElement?): PhoneTaskTime? {
            val from = value["from"].numeric ?: return null
            val to = value["to"].numeric ?: return null
            val open = value["open"].bool ?: return null
            val read = value["lanes"].list.mapNotNull { lane ->
                val kind = Lane.entries.firstOrNull { it.raw == lane["lane"].text } ?: return@mapNotNull null
                val total = lane["totalMs"].numeric ?: return@mapNotNull null
                val spans = lane["spans"].list.mapNotNull { span ->
                    val start = span["from"].numeric ?: return@mapNotNull null
                    val end = span["to"].numeric ?: return@mapNotNull null
                    Span(start, end)
                }
                LaneRead(kind, spans, total)
            }
            if (read.isEmpty()) return null
            return PhoneTaskTime(from, max(from, to), open, Lane.entries.mapNotNull { kind -> read.firstOrNull { it.lane == kind } })
        }

        /** A lane as a reader hears it: `Working, 25m`. */
        fun laneRead(lane: LaneRead): String = PhoneMessages.taskTimeLaneRead(duration = length(lane.totalMs), lane = lane.lane.words)

        /** A length of time in whole minutes, rounded down: `0m`, `under 1m`, `35m`, `3h 12m`, `2d 4h` (`timeWords`). */
        fun length(ms: Double): String {
            if (ms <= 0) return PhoneMessages.taskTimeMinutes(minutes = PhoneFormats.whole(0))
            val minutes = floor(ms / 60_000).toLong()
            if (minutes < 1) return PhoneMessages.taskTimeUnderMinute()
            if (minutes < 60) return PhoneMessages.taskTimeMinutes(minutes = PhoneFormats.whole(minutes))
            val hours = minutes / 60
            if (hours < 24) return PhoneMessages.taskTimeHoursMinutes(hours = PhoneFormats.whole(hours), minutes = PhoneFormats.whole(minutes % 60))
            return PhoneMessages.taskTimeDaysHours(days = PhoneFormats.whole(hours / 24), hours = PhoneFormats.whole(hours % 24))
        }
    }
}
