package com.getinfinitary.kit

import org.junit.Assert.assertEquals
import org.junit.Test
import kotlinx.serialization.json.JsonElement

/**
 * The lines a card's back shows, as the iPhone's `PhoneCardPane.messages` reads them: INF-3071, a card its author ended
 * after the captain saw it carries the computer's app line in its thread, among the messages by when it ended, as on the
 * Mac. The ended fact is as `CardService` writes it (src/shared/endedCard.ts), its line as `endedLineWords` words it.
 */
class PhoneCardMessagesTest {
    private val question = mapOf("who" to "crewmate", "text" to "Should the meter read kWh or MWh?", "at" to 1_793_000_001_000)
    private val reply = mapOf("who" to "captain", "text" to "kWh, as the bills do.", "at" to 1_793_000_002_000)
    private val later = mapOf("who" to "crewmate", "text" to "Started the kWh change on the meter page.", "at" to 1_793_000_004_000)
    private val line = "Your first mate ended this card: The crewmate on this task answered it under its own card. Nothing on it waits on you."
    private val thread = json(mapOf("cardId" to "meter-plan", "messages" to listOf(question, reply, later)))

    private fun card(extra: Map<String, Any?>) = PhoneCard.read(json(mapOf(
        "id" to "meter-plan", "title" to "The meter reads kWh", "author" to "crewmate", "taskId" to "t-meter",
        "body" to "<p>The meter page reads kWh.</p>", "actions" to emptyList<Any>(),
    ) + extra))

    @Test fun anEndedCardsLineReadsAmongItsThreadByWhenItEnded() {
        val ended = card(mapOf("ended" to mapOf("by" to "firstmate", "at" to 1_793_000_003_000, "line" to line)))
        assertEquals(
            json(listOf(question, reply, mapOf("who" to "host", "text" to line, "at" to 1_793_000_003_000), later)).list,
            ended.messages(thread),
        )
    }

    /**
     * A bounded check of the same rule: every thread of up to [LONGEST] lines in the order the computer keeps them, each
     * line from any writer written before, at or after the moment the card ended. The thread's own lines keep their order,
     * the app's line joins them once, and every line above it was written by then and every line below it after.
     */
    @Test fun everyShortThreadReadsTheEndedLineWhereItsTimeFalls() {
        val endedAt = 1_793_000_003_000L
        val ended = card(mapOf("ended" to mapOf("by" to "firstmate", "at" to endedAt, "line" to line)))
        val writers = listOf("captain", "crewmate", "firstmate", "host")
        val times = listOf(endedAt - 60_000, endedAt - 1, endedAt, endedAt + 1, endedAt + 60_000)
        fun threads(left: Int, from: Int): List<List<Long>> =
            if (left == 0) listOf(emptyList()) else listOf(emptyList<Long>()) + times.indices.drop(from).flatMap { index ->
                threads(left - 1, index).map { listOf(times[index]) + it }
            }
        var cases = 0
        for (said in threads(LONGEST, 0).distinct()) {
            val lines = said.mapIndexed { index, at -> mapOf("who" to writers[index % writers.size], "text" to "Line ${index + 1}.", "at" to at) }
            val shown = ended.messages(json(mapOf("cardId" to "meter-plan", "messages" to lines)))
            val app = shown.indices.filter { shown[it]["text"].text == line }
            assertEquals("The app's line joins once, in $said", 1, app.size)
            assertEquals("The app's line is the host's at the end, in $said", json(mapOf("who" to "host", "text" to line, "at" to endedAt)), shown[app[0]])
            assertEquals("The thread's own lines keep their order, in $said", json(lines).list, shown.filterIndexed { index, _ -> index != app[0] })
            val at = { message: JsonElement -> message["at"].numeric!!.toLong() }
            assertEquals("Lines above the app's were written by the end, in $said", true, shown.take(app[0]).all { at(it) <= endedAt })
            assertEquals("Lines below the app's were written after the end, in $said", true, shown.drop(app[0] + 1).all { at(it) > endedAt })
            cases++
        }
        // Every way to keep up to five lines in time order among five moments: the sum over n of C(n + 4, 4).
        assertEquals(252, cases)
    }

    @Test fun aCardNoOneEndedShowsItsThreadAndAPastCardItsOwnLines() {
        assertEquals(json(listOf(question, reply, later)).list, card(emptyMap()).messages(thread))
        // A past card's lines are its own, kept with its ending; the computer's thread no longer speaks for it.
        val past = card(mapOf("ending" to mapOf("by" to "captain", "at" to 1_793_000_005_000), "messages" to listOf(question)))
        assertEquals(json(listOf(question)).list, past.messages(thread))
    }

    private companion object {
        const val LONGEST = 5
    }
}
