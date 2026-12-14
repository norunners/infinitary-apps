package com.getinfinitary.kit

import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.async
import kotlinx.coroutines.launch
import kotlinx.coroutines.channels.Channel
import kotlinx.coroutines.test.StandardTestDispatcher
import kotlinx.coroutines.test.TestScope
import kotlinx.coroutines.test.advanceTimeBy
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
import org.junit.Before
import org.junit.Test
import java.io.File

/**
 * The session's rules, ported from the iPhone's `ReadOnlySession` (`docs/ios.md`, "Reaching the computer"), against a
 * stand-in computer on virtual time: the hello and its first reads, the silence watch and Out of reach after the
 * patience, the replay of what was missed, a removed phone, and a change shown at the tap that the computer refuses.
 */
@OptIn(ExperimentalCoroutinesApi::class)
private typealias Computer = StandInComputer

class PhoneSessionTest {
    private val home = StandInComputer.home
    /** A card that arrives after the first read: the fixture's buoy card about its next step. */
    private val lights = JsonObject(home.list.single { it["id"].text == "c-buoys" } as JsonObject + mapOf(
        "id" to JsonPrimitive("c-lights"), "title" to JsonPrimitive("Three buoys need new lights"),
        "lifecycleId" to JsonPrimitive("life-lights-1"), "offerId" to JsonPrimitive("offer-lights-1"), "currentUpdateId" to JsonPrimitive("update-lights-1"),
    ))
    private val mac = JoinedMac(listOf("192.168.1.20:47623"), "a".repeat(43), "phone-1", "Studio")

    @Before fun words() = EnglishWords.use()

    private inner class Harness(val test: TestScope, val dials: MutableList<() -> PhoneSocket>) {
        val computers = mutableListOf<Computer>()
        val session = PhoneSession(
            mac = mac,
            dialer = { dials.removeFirstOrNull()?.invoke() ?: throw PhoneSocketEnded(null) },
            scope = test.backgroundScope,
            appVersion = "1.0.0",
            now = { test.testScheduler.currentTime },
            wall = { test.testScheduler.currentTime },
            random = { 1.0 },
            decoding = StandardTestDispatcher(test.testScheduler),
        )

        fun computer(): Computer = Computer().also { computers += it; dials += { it } }

        /** A computer whose Settings has its Notifications switch `on` or off. */
        fun switched(on: Boolean): Computer =
            Computer(mapOf(PhoneRequest.`notifications`.raw to JsonPrimitive(on))).also { computers += it; dials += { it } }

        fun answer(computer: Computer, cards: JsonElement = home) { computer.answer(cards); test.runCurrent() }

        fun welcome(computer: Computer, seq: Int, catchUp: String, access: String = "full") { computer.welcome(seq, catchUp, access); test.runCurrent() }
    }

    private fun TestScope.harness() = Harness(this, mutableListOf())

    @Test fun theHelloNamesAndroidAndTheFirstReadsBringTheComputerInReach() = runTest {
        val h = harness()
        val computer = h.computer()
        h.session.start()
        runCurrent()
        val hello = computer.sent.first()
        assertEquals("hello", hello["t"].text)
        assertEquals("view", hello["as"].text)
        assertEquals("android", hello["system"].text)
        assertNull("A first hello has nothing to replay from", hello["cursor"])
        assertEquals(PhoneReach.Reaching, h.session.reach.value)

        h.welcome(computer, seq = 0, catchUp = "reload")
        val reads = computer.invokes.map { it["channel"].text }.toSet()
        // A computer at contract 12 or later also answers the scene's observations, which the reach waits on as on the iPhone.
        assertEquals(setOf(PhoneContract.cards, PhoneContract.feed, PhoneRequest.`lastTurn`.raw, PhoneRequest.`firstRun`.raw,
            PhoneRequest.`conversationState`.raw, PhoneRequest.`computers`.raw, PhoneRequest.`board`.raw), reads)
        assertEquals("No words before every first read answers", PhoneReach.Reaching, h.session.reach.value)
        h.answer(computer)
        assertEquals(PhoneReach.InReach, h.session.reach.value)
        assertEquals(listOf("c-chart", "c-buoys", "c-tide"), h.session.cards.value.map { it.id })
        assertTrue(h.session.canChange)
        // The computer hears how long this catch-up took, by the phone's clock.
        assertEquals("shown", computer.sent.last()["t"].text)
    }

    @Test fun silencePastThePatienceCutsTheConnectionAndTheWordsSayOutOfReach() = runTest {
        val h = harness()
        val first = h.computer()
        h.session.start()
        runCurrent()
        h.welcome(first, 0, "reload")
        h.answer(first)
        assertEquals(PhoneReach.InReach, h.session.reach.value)

        // Pongs are the computer heard: they keep In reach on a quiet connection.
        repeat(3) { advanceTimeBy(PinnedTransport.PING_EVERY_MS); first.pongs += 1 }
        advanceTimeBy(2_000)
        assertNull(first.cancelled)
        assertEquals(PhoneReach.InReach, h.session.reach.value)

        // Nothing at all for the patience: the watch cuts the socket.
        advanceTimeBy(PhoneSession.PATIENCE_MS + 1_500)
        assertEquals(1001, first.cancelled)
        assertEquals(PhoneSession.Cut.Quiet, h.session.lastCut)
        // In reach stays until the computer was last heard the patience ago, then the words follow the lost contact.
        advanceTimeBy(PhoneSession.PATIENCE_MS)
        assertEquals(PhoneReach.Lost, h.session.reach.value)
        assertFalse(h.session.canChange)
    }

    @Test fun aReplayReadsOnlyWhatWasMissedAndNamesTheCatchUp() = runTest {
        val h = harness()
        val first = h.computer()
        h.session.start()
        runCurrent()
        h.welcome(first, 0, "reload")
        h.answer(first)
        // The computer goes away; after the patience the words say Out of reach, and the next round dials again.
        val second = h.computer()
        first.cancel(1001)
        advanceTimeBy(PhoneSession.PATIENCE_MS + 1)
        runCurrent()
        val hello = second.sent.first()
        assertEquals("e1", hello["cursor"]["epoch"].text)
        assertEquals(0, hello["cursor"]["seq"].whole)

        h.welcome(second, seq = 1, catchUp = "replay")
        assertEquals(PhoneReach.CatchingUp, h.session.reach.value)
        assertEquals(PhoneCatchUp.Replay, h.session.catchingUp.value)
        // The message area's rounds are read at each reach, as on the iPhone (INF-6366); no first read is sent again.
        assertEquals("A replay sends no first reads again", listOf(PhoneRequest.`conversation`.raw), second.invokes.map { it["channel"].text })
        val withoutChart = JsonArray(home.list.filter { it["id"].text != "c-chart" })
        second.frame("t" to "push", "seq" to 1, "channel" to "inf:cards", "payload" to withoutChart)
        runCurrent()
        assertEquals(PhoneReach.InReach, h.session.reach.value)
        assertNull(h.session.catchingUp.value)
        assertEquals(listOf("c-buoys", "c-tide"), h.session.cards.value.map { it.id })
    }

    @Test fun twoRefusalsAsAPhoneTheComputerNoLongerListsMeanRemoved() = runTest {
        val h = harness()
        var removed = false
        h.session.onRemoved = { removed = true }
        h.dials += { throw PhoneDialStatus(401) }
        h.dials += { throw PhoneDialStatus(401) }
        h.session.start()
        runCurrent()
        assertEquals(PhoneReach.Lost, h.session.reach.value)
        advanceTimeBy(PhoneSession.wait(1, 1.0) + 1)
        runCurrent()
        assertEquals(PhoneReach.Removed, h.session.reach.value)
        assertTrue(removed)
    }

    @Test fun theUnpairedFrameRemovesThePhone() = runTest {
        val h = harness()
        val computer = h.computer()
        h.session.start()
        runCurrent()
        h.welcome(computer, 0, "reload")
        h.answer(computer)
        computer.frame("t" to "unpaired")
        runCurrent()
        assertEquals(PhoneReach.Removed, h.session.reach.value)
        assertTrue(h.session.cards.value.isEmpty())
        assertEquals(1000, computer.cancelled)
    }

    @Test fun aRefusedCloseReturnsTheCardWithTheComputersWords() = runTest {
        val h = harness()
        val computer = h.computer()
        h.session.start()
        runCurrent()
        h.welcome(computer, 0, "reload")
        h.answer(computer)
        val tap = backgroundScope.async {
            runCatching {
                h.session.change(
                    PhoneIntent.Kind.Close("c-chart", "life-chart-1", "offer-chart-1"),
                    PhoneCardRequest.`close`, listOf(JsonPrimitive("c-chart")),
                )
            }
        }
        runCurrent()
        assertEquals("The card leaves at the tap", listOf("c-buoys", "c-tide"), h.session.cards.value.map { it.id })
        val sent = computer.invokes.last()
        assertEquals(PhoneCardRequest.`close`.raw, sent["channel"].text)
        computer.frame("t" to "result", "id" to sent["id"].whole, "ok" to false, "error" to mapOf("message" to "The card changed."))
        runCurrent()
        assertTrue(tap.await().isFailure)
        assertEquals(listOf("c-chart", "c-buoys", "c-tide"), h.session.cards.value.map { it.id })
        assertEquals("The card changed.", h.session.changeNotice.value?.words)
        assertEquals("c-chart", h.session.changeNotice.value?.place)
    }

    /**
     * #426, "Critique on plan cards": Critique answers nothing, so its press goes as the card's `act` and the card stays on
     * the stage before and after the computer accepts it; a refusal says why at the card, which never left.
     */
    @Test fun aCritiquePressSendsItsActionAndLeavesTheCardOnTheStage() = runTest {
        val h = harness()
        val computer = h.computer()
        h.session.start()
        runCurrent()
        h.welcome(computer, 0, "reload")
        h.answer(computer)
        val critique = PhoneJson.obj("id" to JsonPrimitive("critique"), "label" to JsonPrimitive("Critique"), "critique" to JsonPrimitive(true))
        assertTrue(PhoneCard.isCritique(critique))
        assertFalse(PhoneCard.isCritique(PhoneJson.obj("id" to JsonPrimitive("approve"), "default" to JsonPrimitive(true))))

        fun press() = backgroundScope.async {
            runCatching { h.session.pressInPlace(PhoneCardRequest.`act`, listOf(JsonPrimitive("c-chart"), JsonPrimitive("critique")), "c-chart") }
        }
        val accepted = press()
        runCurrent()
        assertEquals("The card stays at the tap", listOf("c-chart", "c-buoys", "c-tide"), h.session.cards.value.map { it.id })
        val sent = computer.invokes.last()
        assertEquals(PhoneCardRequest.`act`.raw, sent["channel"].text)
        assertEquals(JsonArray(listOf(JsonPrimitive("c-chart"), JsonPrimitive("critique"))), sent["args"])
        computer.frame("t" to "result", "id" to sent["id"].whole, "ok" to true, "value" to null)
        runCurrent()
        assertTrue(accepted.await().isSuccess)
        assertEquals("The card stays once accepted", listOf("c-chart", "c-buoys", "c-tide"), h.session.cards.value.map { it.id })

        val refused = press()
        runCurrent()
        computer.frame("t" to "result", "id" to computer.invokes.last()["id"].whole, "ok" to false, "error" to mapOf("message" to "The card changed."))
        runCurrent()
        assertTrue(refused.await().isFailure)
        assertEquals(listOf("c-chart", "c-buoys", "c-tide"), h.session.cards.value.map { it.id })
        assertEquals("The card changed.", h.session.changeNotice.value?.words)
        assertEquals("c-chart", h.session.changeNotice.value?.place)
    }

    /**
     * The design skill's Android section: the soft tap plays on the iPhone's moments only, a footer choice or reply the
     * computer accepted; a refused choice and a seen update play none.
     */
    @Test fun anAcceptedChoiceTapsOnceAndARefusedChoiceOrSeenChangeTapsNone() = runTest {
        val h = harness()
        val computer = h.computer()
        h.session.start()
        runCurrent()
        h.welcome(computer, 0, "reload")
        h.answer(computer)
        var taps = 0
        backgroundScope.launch { h.session.taps.collect { taps += 1 } }
        runCurrent()

        fun answerLast(ok: Boolean = true) {
            val id = computer.invokes.last()["id"].whole
            if (ok) computer.frame("t" to "result", "id" to id, "ok" to true, "value" to null)
            else computer.frame("t" to "result", "id" to id, "ok" to false, "error" to mapOf("message" to "The card changed."))
            runCurrent()
        }
        fun choose(taps: Boolean) {
            backgroundScope.launch {
                runCatching {
                    h.session.change(PhoneIntent.Kind.Choose("c-chart", "life-chart-1", "offer-chart-1"), PhoneCardRequest.`act`,
                        listOf(JsonPrimitive("c-chart"), JsonPrimitive("publish")), taps = taps)
                }
            }
            runCurrent()
        }
        backgroundScope.launch {
            runCatching {
                h.session.change(PhoneIntent.Kind.Seen("c-chart", "life-chart-1", "u-1"), PhoneCardRequest.`seenUpdate`,
                    listOf(JsonPrimitive("c-chart"), JsonPrimitive("life-chart-1"), JsonPrimitive("u-1")))
            }
        }
        runCurrent()
        answerLast()
        assertEquals("Showing an updated card plays no tap", 0, taps)

        choose(taps = true)
        assertEquals("No tap before the computer answers", 0, taps)
        answerLast(ok = false)
        assertEquals("A refused choice plays no tap", 0, taps)

        choose(taps = true)
        answerLast()
        assertEquals("An accepted choice plays one tap", 1, taps)
    }

    /**
     * The desktop takes `inf:cards:seen-update` as card, lifecycle and update (src/shared/channels/cards.ts); the live
     * proof showed it refusing any other shape. A sighting it refuses leaves the card new and says nothing, as on the
     * iPhone.
     */
    @Test fun readingACardSendsItsSightingInTheDesktopsShapeAndARefusalSaysNothing() = runTest {
        val h = harness()
        val computer = h.computer()
        h.session.start()
        runCurrent()
        h.welcome(computer, 0, "reload")
        h.answer(computer)

        h.session.markSeen(h.session.cards.value.first { it.id == "c-chart" })
        runCurrent()
        val sighting = computer.invokes.last()
        assertEquals(PhoneCardRequest.`seenUpdate`.raw, sighting["channel"].text)
        assertEquals("The sighting names card, lifecycle and update",
            JsonArray(listOf(JsonPrimitive("c-chart"), JsonPrimitive("life-chart-1"), JsonPrimitive("update-chart-1"))), sighting["args"])

        computer.frame("t" to "result", "id" to sighting["id"].whole, "ok" to false, "error" to mapOf("message" to "Rejected inf:cards:seen-update: malformed request"))
        runCurrent()
        assertNull("A refused sighting says nothing", h.session.changeNotice.value)
    }

    /**
     * INF-11813, as the iPhone's `owedSightings`: a sighting the computer refused is sent again once a reconnect brings it
     * back in reach, so a card the person read does not stay new; one for a card the computer has marked since is let go.
     */
    @Test fun aRefusedSightingIsSentAgainOnceTheComputerIsBackInReach() = runTest {
        val h = harness()
        val first = h.computer()
        h.session.start()
        runCurrent()
        h.welcome(first, 0, "reload")
        h.answer(first)
        fun sightings(computer: Computer) = computer.invokes.filter { it["channel"].text == PhoneCardRequest.`seenUpdate`.raw }
        fun refuse(computer: Computer) {
            computer.frame("t" to "result", "id" to sightings(computer).last()["id"].whole, "ok" to false, "error" to mapOf("message" to "This home does not take the sighting"))
            runCurrent()
        }
        h.session.markSeen(h.session.cards.value.first { it.id == "c-chart" })
        runCurrent()
        refuse(first)
        h.session.markSeen(h.session.cards.value.first { it.id == "c-buoys" })
        runCurrent()
        refuse(first)
        assertFalse("A refused card stays new", h.session.cards.value.first { it.id == "c-chart" }.currentUpdateSeen)
        assertEquals(2, sightings(first).size)

        // The computer marked the buoys card seen while the phone was away, as when the person read it there.
        val buoysMarked = JsonArray(home.list.map { card ->
            if (card["id"].text == "c-buoys") JsonObject(card as JsonObject + ("currentUpdateSeen" to JsonPrimitive(true))) else card
        })
        val second = h.computer()
        first.cancel(1001)
        advanceTimeBy(PhoneSession.PATIENCE_MS + 1)
        runCurrent()
        h.welcome(second, 0, "reload")
        assertTrue("Nothing goes before the computer is back in reach", sightings(second).isEmpty())
        h.answer(second, buoysMarked)
        assertEquals(PhoneReach.InReach, h.session.reach.value)
        assertEquals("Only the chart's sighting is owed",
            listOf(JsonArray(listOf(JsonPrimitive("c-chart"), JsonPrimitive("life-chart-1"), JsonPrimitive("update-chart-1")))),
            sightings(second).map { it["args"] })
    }

    /**
     * INF-11856, the iPhone's new-card notice (`docs/ios.md`, "Notifications"): the cards of the first read are learned,
     * not announced; a card that arrives later is named by the notice once the computer's Notifications switch reads on,
     * and reading that card takes the notice down.
     */
    @Test fun aCardThatArrivesAfterTheFirstReadRaisesTheNoticeUntilItIsRead() = runTest {
        val h = harness()
        val computer = h.switched(on = true)
        h.session.start()
        runCurrent()
        h.welcome(computer, 0, "reload")
        h.answer(computer)
        assertNull("The first read's cards are learned, not announced", h.session.notice.value)

        computer.frame("t" to "push", "seq" to 1, "channel" to "inf:cards", "payload" to JsonArray(home.list + lights))
        runCurrent()
        assertTrue("The arrival reads the Notifications switch", computer.invokes.any { it["channel"].text == PhoneRequest.`notifications`.raw })
        h.answer(computer)
        assertEquals(PhoneNotice("c-lights", "Three buoys need new lights"), h.session.notice.value)

        h.session.markSeen(h.session.cards.value.first { it.id == "c-lights" })
        assertNull("Reading the card takes its notice down", h.session.notice.value)
    }

    /** The iPhone's rule: with the computer's Notifications switch off, a card that arrives raises no notice. */
    @Test fun aCardThatArrivesWhileNotificationsAreOffRaisesNoNotice() = runTest {
        val h = harness()
        val computer = h.switched(on = false)
        h.session.start()
        runCurrent()
        h.welcome(computer, 0, "reload")
        h.answer(computer)

        computer.frame("t" to "push", "seq" to 1, "channel" to "inf:cards", "payload" to JsonArray(home.list + lights))
        runCurrent()
        h.answer(computer)
        assertTrue("The arrival reads the Notifications switch", computer.invokes.any { it["channel"].text == PhoneRequest.`notifications`.raw })
        assertNull(h.session.notice.value)
    }

    /**
     * A card's picture asked while the first reads are still out waits for In reach instead of failing for good, and
     * one a reconnect fails is asked again on the next reach, as the iPhone's card files are (`docs/ios.md`, "Cards").
     */
    @Test fun aCardFileWaitsForInReachAndIsAskedAgainAfterAReconnect() = runTest {
        val h = harness()
        val first = h.computer()
        h.session.start()
        runCurrent()
        h.welcome(first, 0, "reload")
        val picture = backgroundScope.async { runCatching { h.session.readCardFile(PhoneCardRequest.`picture`, listOf(JsonPrimitive(PICTURE))) } }
        runCurrent()
        fun asked(computer: Computer) = computer.invokes.filter { it["channel"].text == PhoneCardRequest.`picture`.raw }
        assertTrue("Nothing is asked before In reach", asked(first).isEmpty())

        h.answer(first)
        assertEquals(PhoneReach.InReach, h.session.reach.value)
        assertEquals(JsonArray(listOf(JsonPrimitive(PICTURE))), asked(first).single()["args"])

        // The connection drops with the read out: it fails with the socket and waits for the next reach.
        val second = h.computer()
        first.cancel(1001)
        advanceTimeBy(PhoneSession.PATIENCE_MS + 1)
        runCurrent()
        h.welcome(second, 0, "reload")
        assertTrue("The read waits while the second connection catches up", asked(second).isEmpty())
        assertFalse(picture.isCompleted)
        h.answer(second)
        val again = asked(second).single()
        val file = PhoneJson.obj("data" to JsonPrimitive("iVBORw0KGgo="), "contentType" to JsonPrimitive("image/png"))
        second.frame("t" to "result", "id" to again["id"].whole, "ok" to true, "value" to file)
        runCurrent()
        assertEquals(file, picture.await().getOrThrow())
    }

    /**
     * A sent picture's read cut by a quick reconnect is asked again on the next reach, though the words never left In
     * reach: the iPhone's rows read again on its contact, not its words (`PhoneSentRows.swift`).
     */
    @Test fun aSentPictureCutByAQuickReconnectIsAskedAgain() = runTest {
        val h = harness()
        val first = h.computer()
        h.session.start()
        runCurrent()
        h.welcome(first, 0, "reload")
        h.answer(first)
        val sent = PhoneSentPictures(JsonPrimitive("ask-1"), listOf(PhoneSentPictures.Picture("p1", "buoy-survey.png", "image/png", 8)))
        val picture = backgroundScope.async { h.session.sentPicture(sent, 1) }
        runCurrent()
        fun asked(computer: Computer) = computer.invokes.filter { it["channel"].text == PhoneRequest.`sentPicture`.raw }
        assertEquals(JsonArray(listOf(JsonPrimitive("ask-1"), JsonPrimitive(1))), asked(first).single()["args"])
        val reachedBefore = h.session.reachCount.value

        val second = h.computer()
        first.cancel(1001)
        runCurrent()
        h.welcome(second, 0, "reload")
        h.answer(second)
        assertEquals(PhoneReach.InReach, h.session.reach.value)
        // The count a row keys its reads again on rises though the words never left In reach.
        assertEquals(reachedBefore + 1, h.session.reachCount.value)
        assertFalse(picture.isCompleted)
        val again = asked(second).single()
        val ready = PhoneJson.obj("state" to JsonPrimitive("ready"), "mimeType" to JsonPrimitive("image/png"), "data" to JsonPrimitive("iVBORw0KGgo="))
        second.frame("t" to "result", "id" to again["id"].whole, "ok" to true, "value" to ready)
        runCurrent()
        assertEquals(PhoneSentPictureRead("ready", "image/png", "iVBORw0KGgo="), picture.await())
    }

    @Test fun aRemovedPhoneEndsACardFilesWait() = runTest {
        val h = harness()
        val computer = h.computer()
        h.session.start()
        runCurrent()
        h.welcome(computer, 0, "reload")
        val picture = backgroundScope.async { runCatching { h.session.readCardFile(PhoneCardRequest.`picture`, listOf(JsonPrimitive(PICTURE))) } }
        runCurrent()
        computer.frame("t" to "unpaired")
        runCurrent()
        assertEquals(PhoneReach.Removed, h.session.reach.value)
        assertEquals(PhoneError.Unavailable, picture.await().exceptionOrNull())
    }

    /**
     * The captain's cap on Android's photo set: a message longer than OkHttp sends would close the connection and be
     * lost, so it is refused before anything is sent, the box gets its message back and the connection stays up.
     */
    @Test fun aMessageTooLongToSendIsRefusedBeforeSendingAndPutBack() = runTest {
        val h = harness()
        val computer = h.computer()
        h.session.start()
        runCurrent()
        h.welcome(computer, 0, "reload")
        h.answer(computer)
        val sentBefore = computer.invokes.size
        var restored = false
        val words = "a".repeat(16 * 1024 * 1024)
        val refused = runCatching {
            h.session.change(PhoneIntent.Kind.Send(words, null), PhoneRequest.`converse`, listOf(JsonPrimitive(words)), restore = { restored = true })
        }.exceptionOrNull()
        assertTrue(refused is PhoneError.Refused)
        assertEquals(sentBefore, computer.invokes.size)
        assertTrue("The box gets its message back", restored)
        assertEquals(PhoneMessages.`phoneComposerTooLong`(), h.session.changeNotice.value?.words)
        assertEquals(PhoneReach.InReach, h.session.reach.value)
    }

    @Test fun aChangeWhileOutOfReachIsRefusedWithTheReachWords() = runTest {
        val h = harness()
        h.session.start()
        runCurrent()
        val refused = runCatching { h.session.change(PhoneCardRequest.`close`, listOf(JsonPrimitive("c-chart"))) }.exceptionOrNull()
        assertEquals(PhoneError.Unavailable, refused)
        assertEquals(PhoneMessages.`phoneSessionOutOfReach`(), h.session.changeRefusal)
    }

    /**
     * INF-11839: a card's choice tapped once the computer is out of reach comes back with the words that say changes
     * are off, as the iPhone's `settle` takes an unavailable change back, and never the join screen's words.
     */
    @Test fun aChoiceTappedOutOfReachComesBackWithTheChangesOffWords() = runTest {
        val h = harness()
        val computer = h.computer()
        h.session.start()
        runCurrent()
        h.welcome(computer, 0, "reload")
        h.answer(computer)
        computer.cancel(1001)
        advanceTimeBy(PhoneSession.PATIENCE_MS + 1)
        runCurrent()
        assertEquals(PhoneReach.Lost, h.session.reach.value)
        var restored = false
        val refused = runCatching {
            h.session.change(
                PhoneIntent.Kind.Choose("c-chart", "life-chart-1", "offer-chart-1"), PhoneCardRequest.`act`,
                listOf(JsonPrimitive("c-chart"), JsonPrimitive("approve")), restore = { restored = true },
            )
        }.exceptionOrNull()
        assertEquals(PhoneError.Unavailable, refused)
        assertEquals(PhoneMessages.`phoneSessionOutOfReach`(), h.session.changeNotice.value?.words)
        assertEquals("c-chart", h.session.changeNotice.value?.place)
        assertEquals("The card comes back to the stage", listOf("c-chart", "c-buoys", "c-tide"), h.session.cards.value.map { it.id })
        assertTrue("The reply's words come back", restored)
    }

    /** Review finding: a dial that opened just after the round's limit closed its channel crashed the app. */
    @Test fun aDialThatOpensAfterTheRoundsLimitIsClosedAndNothingCrashes() = runTest {
        val late = Computer()
        val session = PhoneSession(
            mac = mac.copy(addresses = listOf("192.168.1.20:47623", "192.168.1.21:47623")),
            dialer = { address ->
                if (address.startsWith("192.168.1.20")) throw PhoneSocketEnded(null)
                // Opens at the limit's own moment, but after the limit's turn: the channel is closed by then.
                kotlinx.coroutines.delay(PhoneSession.DIAL_LIMIT_MS)
                kotlinx.coroutines.yield()
                late
            },
            scope = backgroundScope,
            appVersion = "1.0.0",
            now = { testScheduler.currentTime },
            wall = { testScheduler.currentTime },
            random = { 1.0 },
            decoding = StandardTestDispatcher(testScheduler),
        )
        session.start()
        advanceTimeBy(PhoneSession.DIAL_LIMIT_MS + 1)
        runCurrent()
        assertEquals("The late socket is closed, never kept", 1001, late.cancelled)
        assertTrue(late.sent.isEmpty())
        assertEquals(PhoneReach.Lost, session.reach.value)
    }

    @Test fun roundsWaitLongerEachTimeUpToFourteenSeconds() {
        assertEquals(2_000, PhoneSession.wait(1, 1.0))
        assertEquals(8_000, PhoneSession.wait(3, 1.0))
        assertEquals(10_000, PhoneSession.wait(3, 1.25))
        assertEquals(14_000, PhoneSession.wait(5, 1.0))
        assertEquals(14_000, PhoneSession.wait(40, 1.25))
    }

    private companion object {
        /** A card picture's minted name, as the computer's `cardPictures.ts` mints it. */
        const val PICTURE = "8e3f395c-0f9a1c2e4b6d8f00a1b2c3d4e5f60718.png"
    }
}
