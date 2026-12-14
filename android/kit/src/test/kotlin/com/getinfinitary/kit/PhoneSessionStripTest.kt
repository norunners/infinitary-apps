package com.getinfinitary.kit

import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.test.StandardTestDispatcher
import kotlinx.coroutines.test.TestScope
import kotlinx.coroutines.test.runCurrent
import kotlinx.coroutines.test.runTest
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Assert.fail
import org.junit.Before
import org.junit.Test

/**
 * INF-11857: the message area's rounds come from the conversation's newest page, as the iPhone's strip does (INF-6366),
 * so a card the captain answered stands as a round beside the messages. The session reads the page when it comes into
 * reach and again when a card, a card's thread or the last turn changes, or the project focus moves, against a stand-in
 * computer on virtual time replaying the core's own conversation recording (`scripts/generate-phone-conversation.ts`).
 */
@OptIn(ExperimentalCoroutinesApi::class)
class PhoneSessionStripTest {
    private val mac = JoinedMac(listOf("192.168.1.20:47623"), "a".repeat(43), "phone-1", "Studio")
    private val conversation = iosFixture("PhoneConversation.generated.json")
    private val lastTurn = conversation["lastTurn"]!!

    @Before fun words() = EnglishWords.use()

    private data class Joined(val session: PhoneSession, val computer: StandInComputer)

    /** A session in reach of a computer holding `turn` as its last turn, its first conversation read still out. */
    private fun TestScope.joined(turn: JsonElement = lastTurn): Joined {
        val computer = StandInComputer(mapOf(PhoneRequest.`lastTurn`.raw to turn))
        val session = PhoneSession(
            mac = mac, dialer = { computer }, scope = backgroundScope, appVersion = "1.0.0",
            now = { testScheduler.currentTime }, wall = { testScheduler.currentTime }, random = { 1.0 },
            decoding = StandardTestDispatcher(testScheduler),
        )
        session.start()
        runCurrent()
        computer.welcome(seq = 0, catchUp = "reload")
        runCurrent()
        computer.answer()
        runCurrent()
        assertEquals(PhoneReach.InReach, session.reach.value)
        return Joined(session, computer)
    }

    private fun StandInComputer.conversationReads(): List<JsonObject> =
        invokes.filter { it["channel"].text == PhoneRequest.`conversation`.raw }

    private fun TestScope.reply(computer: StandInComputer, read: JsonObject, value: JsonElement) {
        computer.frame("t" to "result", "id" to read["id"].whole, "ok" to true, "value" to value)
        runCurrent()
    }

    @Test fun aCardTheCaptainAnsweredStandsAsARoundBesideTheMessage() = runTest {
        val (session, computer) = joined()
        val read = computer.conversationReads().single()
        // As many rounds as the strip shows, for every project while no focus is held.
        assertEquals(2, read["args"].list[0]["limit"].whole)
        assertNull(read["args"].list[0]["projectId"])
        reply(computer, read, conversation["pages"].list[0])
        val strip = session.stripRounds.value
        assertEquals(listOf("also remind me to check usage on friday", "Got it"), strip.map { it.you })
        assertEquals("Usage this week", strip[1].card?.title)
        assertEquals("All set. I'll remind you Friday at 9:00 AM.", strip[0].reply?.text)
    }

    @Test fun aComputerThatRefusesTheReadShowsTheLastTurnAlone() = runTest {
        val (session, computer) = joined()
        // A computer from before the Conversation refuses the read, as it refuses any channel it does not know.
        val read = computer.conversationReads().single()
        computer.frame("t" to "result", "id" to read["id"].whole, "ok" to false,
            "error" to mapOf("message" to "Rejected ${PhoneRequest.`conversation`.raw}: unknown channel"))
        runCurrent()
        assertEquals(listOf("also remind me to check usage on friday", "move it to Monday"), session.stripRounds.value.map { it.you })
        assertTrue(session.stripRounds.value.none { it.card != null })
        // It is not asked again on this connection: a card's press reads nothing more.
        computer.frame("t" to "push", "seq" to 1, "channel" to "inf:cards", "payload" to JsonArray(StandInComputer.home.list.drop(1)))
        runCurrent()
        assertEquals(1, computer.conversationReads().size)
    }

    /**
     * The rules, in INF-6366's words for the strip ("read again when a card is answered or a turn lands") and the focus
     * the Conversation reads for (docs/project-focus.md): after any order of focus moves, card changes and page answers,
     * once every read is answered the strip shows a page read for the focus now held and asked after the last change;
     * and a page that lands after the focus moved from the one it was read for never shows, as the iPhone's strip drops
     * it. Every sequence of up to five steps runs on the real session; each page names the read that asked for it.
     */
    @Test fun theStripEndsOnAPageForTheFocusHeldReadAfterTheLastChange() {
        val steps = listOf("focus none", "focus p-a", "focus p-b", "card", "answer")
        var tried = 0
        fun every(sequence: List<String>) {
            replay(sequence); tried += 1
            if (sequence.size < 5) steps.forEach { every(sequence + it) }
        }
        every(emptyList())
        // 1 + 5 + 25 + 125 + 625 + 3125 sequences of up to five steps.
        assertEquals(3906, tried)
    }

    private fun replay(sequence: List<String>) = runTest {
        val (session, computer) = joined()
        // The workspace sets the focus as Home first draws, before the board names any project.
        session.focusConversation(null)
        runCurrent()
        var focus: String? = null
        var answered = 0
        // Reads asked before this many reads were made predate the last change.
        var changedAt = 0
        var seq = 0
        val cards = StandInComputer.home.list
        fun answerNext() {
            val read = computer.conversationReads()[answered]
            answered += 1
            reply(computer, read, page(answered - 1))
            if (session.stripRounds.value.firstOrNull()?.id == "read-${answered - 1}")
                assertEquals("$sequence: read $answered landed for a project the strip had left", focus, read["args"].list[0]["projectId"].text)
        }
        for (step in sequence) {
            when (step) {
                "focus none" -> focus = null
                "focus p-a" -> focus = "p-a"
                "focus p-b" -> focus = "p-b"
            }
            when (step) {
                "card" -> {
                    changedAt = computer.conversationReads().size
                    seq += 1
                    // A press takes the card off the stack; the next brings the stack back as it was.
                    val payload = JsonArray(if (seq % 2 == 1) cards.drop(1) else cards)
                    computer.frame("t" to "push", "seq" to seq, "channel" to "inf:cards", "payload" to payload)
                    runCurrent()
                }
                "answer" -> if (answered < computer.conversationReads().size) answerNext()
                else -> { session.focusConversation(focus); runCurrent() }
            }
        }
        var rounds = 0
        while (answered < computer.conversationReads().size) {
            if (++rounds > 20) fail("$sequence: the strip never stopped reading")
            answerNext()
        }
        val shown = session.stripRounds.value.firstOrNull()?.id
        val index = shown?.removePrefix("read-")?.toIntOrNull() ?: run {
            fail("$sequence: the strip shows no page once every read is answered: ${session.stripRounds.value.map { it.id }}")
            return@runTest
        }
        val asked = computer.conversationReads()[index]["args"].list[0]["projectId"].text
        assertEquals("$sequence: the page shown was read for another project", focus, asked)
        assertFalse("$sequence: the page shown, read ${index + 1}, was asked before the last change", index < changedAt)
    }

    /**
     * INF-13078's rule, as the iPhone's `conversationRevision` keeps it: an open Conversation is told to read again each
     * time the message area takes a newest page unlike the one it showed, and at no other step, whatever order card
     * changes, focus moves and answers come in. Every sequence of up to five steps runs on the real session, with the
     * recording's own strip on each side of the captain's Got it on a note; a focus is answered the same rounds, since
     * none of them is about a project.
     */
    @Test fun anOpenConversationIsToldToReadAgainExactlyWhenTheStripTakesAnotherPage() {
        val steps = listOf("card", "answer before", "answer after", "focus p-a", "focus none")
        var tried = 0
        fun every(sequence: List<String>) {
            replayRevision(sequence); tried += 1
            if (sequence.size < 5) steps.forEach { every(sequence + it) }
        }
        every(emptyList())
        assertEquals(3906, tried)
    }

    private fun replayRevision(sequence: List<String>) = runTest {
        val pressed = conversation["notePressed"]
        val (session, computer) = joined(pressed["before"]["lastTurn"]!!)
        var answered = 0
        var seq = 0
        var rounds = session.stripRounds.value
        var revision = session.conversationRevision.value
        for (step in sequence) {
            when (step) {
                "card" -> {
                    seq += 1
                    computer.frame("t" to "push", "seq" to seq, "channel" to "inf:cards", "payload" to pressed["after"]["cards"])
                    runCurrent()
                }
                "answer before", "answer after" -> if (answered < computer.conversationReads().size) {
                    val side = pressed[step.removePrefix("answer ")]
                    reply(computer, computer.conversationReads()[answered], side["strip"]!!)
                    answered += 1
                }
                "focus p-a" -> { session.focusConversation("p-a"); runCurrent() }
                "focus none" -> { session.focusConversation(null); runCurrent() }
            }
            val changed = session.stripRounds.value != rounds
            assertEquals("$sequence, at $step: the strip's rounds ${if (changed) "changed" else "stayed"}",
                if (changed) 1 else 0, session.conversationRevision.value - revision)
            rounds = session.stripRounds.value
            revision = session.conversationRevision.value
        }
    }

    /** The recording's card round, as the page answering read `index` holds it: the round's id names the read. */
    private fun page(index: Int): JsonElement {
        val choice = conversation["pages"].list[0]["rounds"].list.first { it["kind"].text == "choice" } as JsonObject
        val round = JsonObject(choice + mapOf("id" to JsonPrimitive("read-$index")))
        return JsonObject(mapOf("rounds" to JsonArray(listOf(round)), "more" to JsonPrimitive(false)))
    }
}
