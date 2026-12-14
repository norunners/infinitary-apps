package com.getinfinitary.kit

import kotlinx.serialization.json.JsonElement
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test

/**
 * The phone takes back the captain's newest message within its minute, as the Mac does (docs/task-capture.md, "Taking
 * back a message"; docs/android.md, "The message box and the Conversation"). The iPhone's `PhoneTakeBackTests`, on the
 * same recording of the core's readings (`scripts/generate-phone-conversation.ts`): a conversation at rest, and one where
 * a message was replaced before any turn read it and the replacement was then taken back.
 */
class PhoneTakeBackTest {
    @Before fun words() = EnglishWords.use()

    private class Reading {
        private val json = iosFixture("PhoneConversation.generated.json")
        val lastTurnJson: JsonElement = json["lastTurn"]!!
        val lastTurn = PhoneLastTurn.read(lastTurnJson)
        val strip = PhoneConversationPage.read(json["strip"]!!)
        val takeBackJson: JsonElement = json["takeBack"]["lastTurn"]!!
        val takeBack = PhoneLastTurn.read(takeBackJson)
        val takeBackStrip = PhoneConversationPage.read(json["takeBack"]["strip"]!!)
    }

    private val reading by lazy { Reading() }

    private fun strip(turn: PhoneLastTurn, page: PhoneConversationPage) = PhoneConversation.strip(turn, page.rounds, turn)

    /** The window is `TAKE_BACK_WINDOW_MS` from when the computer accepted the message, inclusive of its last moment. */
    @Test fun theNewestMessageMayBeTakenBackForItsFirstMinuteOnly() {
        val rounds = strip(reading.lastTurn, reading.strip)
        val newest = rounds[0]
        val sentAt = newest.sentAt!!.toLong()
        assertEquals("ask-2", PhoneTakeBack.revertible(newest, sentAt))
        assertEquals("ask-2", PhoneTakeBack.revertible(newest, sentAt + 60_000))
        assertNull(PhoneTakeBack.revertible(newest, sentAt + 60_001))
        // The revert icon leaves the moment after the window's last one.
        assertEquals(60_001L, PhoneTakeBack.remainingMs(newest, sentAt))
        assertEquals(1L, PhoneTakeBack.remainingMs(newest, sentAt + 60_000))
        assertNull(PhoneTakeBack.remainingMs(newest, sentAt + 60_001))
        // A message from a computer that names no id or time is never offered.
        assertNull(PhoneTakeBack.revertible(newest.copy(askId = null), sentAt))
        assertNull(PhoneTakeBack.revertible(newest.copy(sentAt = null), sentAt))
        // A card round is no message to take back, even one naming a message's id and time, as a line typed under a card may.
        assertEquals(PhoneConversationRound.Kind.choice, rounds[1].kind)
        assertNull(PhoneTakeBack.revertible(rounds[1].copy(askId = newest.askId, sentAt = newest.sentAt), sentAt))
    }

    @Test fun aMessageTakenBackIsMarkedAndOffersNothingMore() {
        val back = reading.takeBack
        assertEquals(listOf("chart the open tasks by project", "chart the open tasks"), listOf(back.you, back.previous?.you))
        assertEquals(listOf(true, true), listOf(back.takenBack, back.previous?.takenBack))
        assertEquals("ask-edit", back.askId)
        // The Conversation draws the replacement as Edited and the one it replaced as Reverted.
        val rounds = strip(back, reading.takeBackStrip)
        assertEquals(listOf(true, true), rounds.map { it.takenBack })
        assertEquals("chart the open tasks", rounds[0].replaces)
        assertEquals("ask-edit", rounds[0].askId)
        assertNull(PhoneTakeBack.revertible(rounds[0], rounds[0].sentAt!!.toLong()))
    }

    /**
     * The iPhone's approved plan: "A mark already shown stays even if the window ends while you edit". The draft keeps
     * replacing the newest message past the minute, and stops once that message is taken back or no longer newest.
     */
    @Test fun anEditMarkOutlivesTheMinuteWhileItsMessageIsNewest() {
        val rounds = strip(reading.lastTurn, reading.strip)
        val newest = rounds[0]
        assertEquals("ask-2", PhoneTakeBack.replaces("ask-2", newest))
        assertNull(PhoneTakeBack.replaces("ask-2", rounds[1].copy(askId = "ask-2")))
        assertNull(PhoneTakeBack.replaces("ask-2", PhoneConversationRound.held(reading.lastTurn.previous!!, "older")))
        assertNull(PhoneTakeBack.replaces("ask-edit", strip(reading.takeBack, reading.takeBackStrip)[0]))
        assertNull(PhoneTakeBack.replaces(null, newest))
        assertNull(PhoneTakeBack.replaces("ask-2", null))
    }

    /**
     * The revert icon's tap draws Reverted at once over the computer's last turn, and settles on the last turn that marks
     * it: the turn read before the tap lacks it, the marked one holds it, and one without the message voids it.
     */
    @Test fun aTakeBackShowsAtTheTapAndSettlesOnTheMarkedTurn() {
        val ledger = PhoneIntentLedger()
        ledger.add(PhoneIntent.Kind.TakeBack("ask-2"))
        val shown = PhoneLastTurn.read(PhoneIntentFold.lastTurn(reading.lastTurnJson, ledger.intents)!!)
        assertTrue(shown.takenBack == true && shown.askId == "ask-2")
        assertNotEquals(true, shown.previous?.takenBack)
        val marked = PhoneTakeBack.marking(reading.lastTurnJson, "ask-2")
        val kind = PhoneIntent.Kind.TakeBack("ask-2")
        assertEquals(IntentEvidence.Lacks, PhoneIntentLedger.evidence(kind, PhoneSnapshot.Turn(reading.lastTurnJson)))
        assertEquals(IntentEvidence.Holds, PhoneIntentLedger.evidence(kind, PhoneSnapshot.Turn(marked)))
        assertEquals(IntentEvidence.Void, PhoneIntentLedger.evidence(kind, PhoneSnapshot.Turn(reading.takeBackJson)))
        assertEquals(IntentEvidence.Lacks, PhoneIntentLedger.evidence(kind, PhoneSnapshot.Turn(null)))
        // The Conversation draws the newest round Reverted at the tap, though the page it read still shows it standing.
        assertFalse(reading.strip.rounds[0].takenBack)
        val drawn = PhoneConversation.strip(shown, reading.strip.rounds, reading.lastTurn)
        assertTrue(drawn[0].id == reading.strip.rounds[0].id && drawn[0].takenBack)
        assertTrue(ledger.saw(PhoneSnapshot.Turn(reading.lastTurnJson), 1).isEmpty() && ledger.intents.isNotEmpty())
        ledger.saw(PhoneSnapshot.Turn(marked), 1)
        assertTrue(ledger.intents.isEmpty())
    }

    /** The message an Edit replaces reads Reverted at the send's tap, standing as the older round under the new one. */
    @Test fun aReplacementMarksTheMessageItReplacesAtTheTap() {
        val ledger = PhoneIntentLedger()
        ledger.add(PhoneIntent.Kind.TakeBack("ask-2"))
        ledger.add(PhoneIntent.Kind.Send("also remind me on Monday", TurnMark.of(reading.lastTurnJson)))
        val shown = PhoneLastTurn.read(PhoneIntentFold.lastTurn(reading.lastTurnJson, ledger.intents)!!)
        assertTrue(shown.you == reading.lastTurn.you && shown.takenBack == true)
        assertNotEquals(true, shown.previous?.takenBack)
        // A mark names its message wherever it stands in the last turn, the older round included.
        val older = PhoneLastTurn.read(PhoneTakeBack.marking(reading.lastTurnJson, "under-card")!!)
        assertTrue(older.takenBack != true && older.previous?.takenBack == true)
    }

    @Test fun aRefusalIsHeldOnlyWhenTheMessageWasAlreadyTakenBack() {
        fun read(json: String) = PhoneTakeBackResult.read(PhoneJson.parse(json))
        assertTrue(read("""{"outcome":"withdrawn"}""").holds)
        assertTrue(read("""{"outcome":"stopping"}""").holds)
        assertTrue(read("""{"outcome":"undoing"}""").holds)
        assertTrue(read("""{"outcome":"refused","reason":"taken-back"}""").holds)
        assertFalse(read("""{"outcome":"refused","reason":"past-window"}""").holds)
    }
}
