package com.getinfinitary.kit

import com.getinfinitary.kit.PhoneConversationRound.Kind
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test

/**
 * INF-6337's plan, on the phone (INF-6366): the conversation holds everything the captain did directly - messages,
 * presses of a card's own buttons, lines typed under cards - with what came back; the strip shows the last couple of
 * rounds, and the Conversation is the place to find recent cards. Each test replays the core's own readings
 * (`scripts/generate-phone-conversation.ts`). The iPhone's `PhoneConversationTests`, on the same recording.
 */
class PhoneConversationTest {
    @Before fun words() = EnglishWords.use()

    private class Reading {
        private val json = iosFixture("PhoneConversation.generated.json")
        val lastTurn = PhoneLastTurn.read(json["lastTurn"]!!)
        val whole = PhoneConversationPage.read(json["whole"]!!)
        val pages = json["pages"].list.map(PhoneConversationPage::read)
        val strip = PhoneConversationPage.read(json["strip"]!!)
        val cards = PhoneCard.list(json["cards"]!!)
    }

    private val reading by lazy { Reading() }

    @Test fun eachActReadsAsItsRound() {
        val rounds = reading.whole.rounds
        assertEquals(listOf(Kind.message, Kind.choice, Kind.reply, Kind.reply, Kind.choice, Kind.message), rounds.map { it.kind })
        assertEquals(listOf(
            "also remind me to check usage on friday", "Got it", "move it to Monday", "use bars, not lines",
            "Approve and build", "can a panel track my backlog?",
        ), rounds.map { it.you })
        assertEquals(listOf(null, "Usage this week", "Your reminders", "Which chart reads best?", "A panel that charts your backlog", null),
            rounds.map { it.card?.title })
        // A line typed under the first mate's own card was also a message; one under a crewmate's card was not.
        assertEquals(listOf(true, false, true, false, false, true), rounds.map { it.sentAsMessage })
        assertEquals("Moved to Monday.", rounds[2].reply?.text)
        assertEquals("Moved to Monday at 9:00 AM.", rounds[2].answer?.text)
        assertEquals("Bars it is.", rounds[3].answer?.text)
        assertNull(rounds[3].reply)
    }

    @Test fun pagesReadBackwardsMeetTheWholeConversationOnce() {
        var kept = emptyList<PhoneConversationRound>()
        for (page in reading.pages) kept = PhoneConversation.merged(kept, page.rounds)
        assertEquals(reading.whole.rounds.map { it.id }, kept.map { it.id })
        assertEquals(listOf(true, false), reading.pages.map { it.more })
        // The newest page read again after older pages keeps every round, still once each.
        assertEquals(kept.map { it.id }, PhoneConversation.merged(kept, reading.pages[0].rounds).map { it.id })
    }

    @Test fun theStripShowsTheLastTwoRoundsWithTheLastTurnsReply() {
        val strip = PhoneConversation.strip(reading.lastTurn, reading.strip.rounds, reading.lastTurn)
        assertEquals(reading.strip.rounds.map { it.id }, strip.map { it.id })
        assertEquals(listOf(PhoneConversationRound.Kind.message, PhoneConversationRound.Kind.choice), strip.map { it.kind })
        assertEquals("All set.\nI'll remind you Friday at 9:00 AM.", strip[0].reply?.words)
        assertEquals("Usage this week", strip[1].card?.title)
    }

    @Test fun aLiveReplyReachesTheStripBeforeThePageReadsAgain() {
        val turn = PhoneLastTurn("also remind me to check usage on friday",
            PhoneLastTurn.Reply("Setting it up", null, "pending", null), reading.lastTurn.previous)
        val strip = PhoneConversation.strip(turn, reading.strip.rounds, reading.lastTurn)
        assertEquals("Setting it up", strip[0].reply?.text)
        assertNull(PhoneConversation.fadeKey(strip[0]))
    }

    @Test fun aMessageThePageHasNotReadComesFirst() {
        val turn = PhoneLastTurn("and the weekly report", null, PhoneLastRound(reading.lastTurn.you, reading.lastTurn.reply))
        val strip = PhoneConversation.strip(turn, reading.strip.rounds, reading.lastTurn)
        assertEquals(listOf("and the weekly report", "also remind me to check usage on friday"), strip.map { it.you })
        assertNull(strip[0].reply)
    }

    /**
     * The review of INF-6366: two card acts after a message, as the conversation stood once "Approve and build" and the
     * line under the crewmate's chart card were the newest rounds and the newest message was the one before them.
     */
    @Test fun twoCardActsAfterAMessageAreTheStripsTwoRounds() {
        val whole = reading.whole.rounds
        val message = whole[5]
        val turn = PhoneLastTurn(message.you, null, null)
        val page = listOf(whole[3], whole[4])
        val strip = PhoneConversation.strip(turn, page, turn)
        assertEquals(listOf("use bars, not lines", "Approve and build"), strip.map { it.you })
        assertEquals(listOf(PhoneConversationRound.Kind.reply, PhoneConversationRound.Kind.choice), strip.map { it.kind })
        // A message sent after that read comes first, above the newer card act.
        val sent = PhoneLastTurn("and chart the open tasks too", null, PhoneLastRound(message.you, null))
        val after = PhoneConversation.strip(sent, page, turn)
        assertEquals(listOf("and chart the open tasks too", "use bars, not lines"), after.map { it.you })
    }

    /**
     * The captain's ask that a project focus scope the conversation (docs/project-focus.md): a page read for one project
     * left out the newest message, about another project. The strip shows the page's rounds alone, and the page's
     * message is the last turn's earlier one, sent at its time, with its id for a take back.
     */
    @Test fun aPageReadForOneProjectLeavesTheLastTurnsOtherMessageOut() {
        val whole = reading.whole.rounds
        val page = listOf(whole[1], whole[2])
        val strip = PhoneConversation.strip(reading.lastTurn, page, reading.lastTurn)
        assertEquals(listOf("Got it", "move it to Monday"), strip.map { it.you })
        assertEquals("under-card", strip[1].askId)
        assertEquals("Moved to Monday.", strip[1].reply?.text)
    }

    @Test fun withoutCardRoundsTheStripShowsMessagesAlone() {
        val strip = PhoneConversation.strip(reading.lastTurn, reading.whole.rounds, reading.lastTurn, cardRounds = false)
        assertEquals(listOf("also remind me to check usage on friday", "move it to Monday"), strip.map { it.you })
    }

    @Test fun aComputerThatCannotReadItShowsTheLastTurnAsBefore() {
        val strip = PhoneConversation.strip(reading.lastTurn, null, null)
        assertEquals(listOf("also remind me to check usage on friday", "move it to Monday"), strip.map { it.you })
        assertEquals(listOf(PhoneConversationRound.Kind.message, PhoneConversationRound.Kind.message), strip.map { it.kind })
        assertEquals("Moved to Monday.", strip[1].reply?.text)
        assertTrue(PhoneConversation.strip(null, null, null).isEmpty())
    }

    @Test fun aRoundMayDissolveOnceItIsComplete() {
        val rounds = reading.whole.rounds
        assertNotNull(PhoneConversation.fadeKey(rounds[0]))
        assertEquals(rounds[1].id, PhoneConversation.fadeKey(rounds[1]))
        assertNotEquals(PhoneConversation.fadeKey(rounds[5]), PhoneConversation.fadeKey(rounds[0]))
    }

    @Test fun cardsListWaitingThenAnsweredEachOnce() {
        val waiting = PhoneConversation.waiting(reading.cards)
        assertEquals(listOf("Which project goes first?", "Your reminders", "Which chart reads best?"), waiting.map { it.title })
        val answered = PhoneConversation.answered(reading.whole.rounds, waiting.map { it.id }.toSet())
        assertEquals(listOf("Usage this week", "A panel that charts your backlog"), answered.map { it.card.title })
        assertEquals(listOf("Got it", "Approve and build"), answered.map { it.round.you })
    }
}
