package com.getinfinitary.kit

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test

/**
 * The iPhone kit's `PhoneCrewReadTests`, replayed on Android: the captain's choice on the long Crewmate tab, whose read
 * each second carries lines only when the transcript changed. The record names the revision it draws, and the home
 * answers that it still stands with no lines (`crewmate-transcript-held`); the shapes are the published contract's
 * answers to `inf:tasks:crewmate`.
 */
class PhoneCrewReadTest {
    @Before fun words() = EnglishWords.use()

    private fun read(value: Map<String, Any?>): PhoneCrewRead = PhoneCrewRead.read(json(value))

    @Test fun anUnmovedTranscriptReadsAsStillStanding() {
        val answer = read(mapOf("taskId" to "t-buoys", "revision" to "s1.jsonl:4|s0:0|r0|i0|open", "unchanged" to true))
        assertEquals(PhoneCrewRead.unchanged, answer)
    }

    @Test fun aMovedTranscriptReadsWholeWithItsRevision() {
        val answer = read(mapOf(
            "taskId" to "t-buoys", "earlier" to 0, "revision" to "s1.jsonl:5|s0:0|r0|i0|open",
            "lines" to listOf(mapOf("id" to "brief", "kind" to "brief", "at" to 1, "text" to "Count the buoys.")),
        ))
        val crew = (answer as? PhoneCrewRead.crew)?.crew
        assertNotNull("A transcript decoded as unchanged", crew)
        assertEquals("s1.jsonl:5|s0:0|r0|i0|open", crew!!.revision)
        assertEquals(listOf("Count the buoys."), crew.lines.map { it.words })
    }

    /**
     * The review of the held read: a steer lost to a dropped connection, which the home never took, is taken back on
     * the first read after reconnecting (`docs/ios.md`), even when that read answers that the transcript did not move.
     */
    @Test fun aLostSteerIsTakenBackOnAnUnchangedAnswer() {
        val held = read(mapOf(
            "taskId" to "t-buoys", "earlier" to 0, "revision" to "s1.jsonl:5|s0:0|r0|i0|open",
            "lines" to listOf(mapOf("id" to "brief", "kind" to "brief", "at" to 1, "text" to "Count the buoys.")),
        )).standing(null)!!
        val ledger = PhoneIntentLedger()
        ledger.add(PhoneIntent.Kind.Steer("t-buoys", "Count the ones by the breakwater first.", PhoneIntentLedger.captainSteers(held)))
        ledger.lose(ledger.intents[0].id, welcome = 1)
        val unchanged = read(mapOf("taskId" to "t-buoys", "revision" to "s1.jsonl:5|s0:0|r0|i0|open", "unchanged" to true))
        val standing = unchanged.standing(held)!!
        assertEquals(1, ledger.saw(PhoneSnapshot.Crew(standing), welcome = 2).size)
        assertTrue(ledger.intents.isEmpty())
    }

    /**
     * The plan's transcript tails (`crewmate-transcript-tails`): a working crewmate's new line costs the phone about its
     * own bytes, and the held transcript with the new lines applied is the whole transcript at the new revision.
     */
    @Test fun aTailAppliesToTheHeldTranscript() {
        val held = read(mapOf(
            "taskId" to "t-buoys", "earlier" to 1, "revision" to "s1.jsonl:5|s0:0|r0|i0|open",
            "lines" to listOf(
                mapOf("id" to "brief", "kind" to "brief", "at" to 1, "text" to "Count the buoys."),
                mapOf("id" to "said-1", "kind" to "said", "at" to 2, "text" to "Reading the chart."),
                mapOf("id" to "call-1", "kind" to "tool", "at" to 3, "name" to "Read", "target" to "chart.md", "reading" to "Read the chart"),
            ),
        )).standing(null)!!
        // The cut moved by one and the call answered: the lines from the call on cross, after the one kept line.
        val tail = read(mapOf(
            "taskId" to "t-buoys", "base" to "s1.jsonl:5|s0:0|r0|i0|open", "earlier" to 2, "from" to 1,
            "revision" to "s1.jsonl:7|s0:0|r0|i0|open",
            "lines" to listOf(
                mapOf("id" to "call-1", "kind" to "tool", "at" to 3, "name" to "Read", "target" to "chart.md", "reading" to "Read the chart",
                    "result" to mapOf("ref" to "s1.jsonl#r4", "preview" to "12 buoys", "lines" to 1, "error" to false, "pictures" to emptyList<Any>())),
                mapOf("id" to "said-2", "kind" to "said", "at" to 5, "text" to "Twelve buoys."),
            ),
        ))
        val applied = tail.standing(held)!!
        assertEquals(2, applied.earlier)
        assertEquals("s1.jsonl:7|s0:0|r0|i0|open", applied.revision)
        assertEquals(listOf("said-1", "call-1", "said-2"), applied.lines.map { it.id })
        assertEquals("12 buoys", applied.lines[1].result?.preview)
    }

    /** A tail for a transcript the record does not hold is not applied, so the record reads the whole one again. */
    @Test fun aTailOfAnotherBaseDoesNotApply() {
        val held = read(mapOf(
            "taskId" to "t-buoys", "earlier" to 0, "revision" to "s1.jsonl:5|s0:0|r0|i0|open",
            "lines" to listOf(mapOf("id" to "brief", "kind" to "brief", "at" to 1, "text" to "Count the buoys.")),
        )).standing(null)!!
        val tail = read(mapOf(
            "taskId" to "t-buoys", "base" to "s1.jsonl:4|s0:0|r0|i0|open", "earlier" to 0, "from" to 1,
            "revision" to "s1.jsonl:6|s0:0|r0|i0|open",
            "lines" to listOf(mapOf("id" to "said-1", "kind" to "said", "at" to 2, "text" to "Reading the chart.")),
        ))
        assertNull(tail.standing(held))
    }
}
