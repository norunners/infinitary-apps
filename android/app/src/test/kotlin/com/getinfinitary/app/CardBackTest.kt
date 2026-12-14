package com.getinfinitary.app

import android.app.Application
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.semantics.getOrNull
import androidx.compose.ui.test.assertCountEquals
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.assertIsFocused
import androidx.compose.ui.test.assertIsNotFocused
import androidx.compose.ui.test.hasAnyAncestor
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onAllNodesWithTag
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import androidx.compose.ui.test.performTextInput
import androidx.compose.ui.test.performTouchInput
import androidx.test.core.app.ApplicationProvider
import com.getinfinitary.kit.JoinedMac
import com.getinfinitary.kit.PhoneCardRequest
import com.getinfinitary.kit.PhoneMessages
import com.getinfinitary.kit.PhoneReach
import com.getinfinitary.kit.PhoneSession
import com.getinfinitary.kit.PhoneWords
import com.getinfinitary.kit.StandInComputer
import com.getinfinitary.kit.StandInComputer.Companion.json
import com.getinfinitary.kit.get
import com.getinfinitary.kit.list
import com.getinfinitary.kit.text
import com.github.takahirom.roborazzi.captureRoboImage
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.serialization.json.JsonElement
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Before
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode
import org.robolectric.shadows.ShadowLooper
import java.io.File
import java.util.TimeZone
import java.util.concurrent.TimeUnit

/**
 * INF-13097, the captain: "ok we should start working on those missing features and then put the journeys back". A card's
 * back on Android as the iPhone's: each thread line names who wrote it and when, a card its author ended carries the app's
 * line in its thread, a live ask to keep a secret has a back that Chat turns to with the caret in its field, a caret in one
 * side's field goes on to the other side's as the card turns, and lines that come while a finger still drags the thread up
 * from its foot are counted on the jump down. Home reads a stand-in computer through the real session; each card is as the
 * computer writes it, and times read in UTC.
 *
 * Robolectric has no System WebView, so a card's body is not drawn here; the emulator's journeys show it.
 */
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(application = Application::class, sdk = [35], qualifiers = "w411dp-h891dp-xxhdpi")
class CardBackTest {
    @get:Rule val compose = createComposeRule()

    private val context: Application = ApplicationProvider.getApplicationContext()
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Main)
    private val pictures = File("build/outputs/roborazzi")
    private val mac = JoinedMac(listOf("192.168.1.20:47623"), "a".repeat(43), "phone-1", "Studio")
    private val zone = TimeZone.getDefault()

    @Before fun words() {
        PhoneWords.source = ResourceWords(context.resources, context.packageName)
        TimeZone.setDefault(TimeZone.getTimeZone("UTC"))
    }

    @After fun end() {
        scope.cancel()
        TimeZone.setDefault(zone)
    }

    private fun until(condition: () -> Boolean) = compose.waitUntil(5_000) {
        ShadowLooper.idleMainLooper(50, TimeUnit.MILLISECONDS)
        condition()
    }

    private fun shows(tag: String) = compose.onAllNodesWithTag(tag).fetchSemanticsNodes().isNotEmpty()

    private fun picture(name: String) = compose.onRoot().captureRoboImage(File(pictures, "$name.png").path)

    private fun inReach(computer: StandInComputer, cards: JsonElement): PhoneSession {
        val session = PhoneSession(mac, { computer }, scope, "1.0.0")
        compose.setContent { PhoneLook(dark = false) { PhoneWorkspace(PhoneHome(context, scope, "1.0.0"), session, null) } }
        session.start()
        until { computer.sent.isNotEmpty() }
        computer.welcome(seq = 0, catchUp = "reload")
        until { computer.answer(cards); session.reach.value == PhoneReach.InReach }
        // The shown card reads its thread once it is in reach.
        until { computer.answer(cards); computer.invokes.any { it["channel"].text == PhoneCardRequest.`thread`.raw } }
        computer.answer(cards)
        return session
    }

    private fun line(who: String, text: String, at: Long) = mapOf("who" to who, "text" to text, "at" to at)

    private fun turnToBack() {
        until { shows("thread-cue") }
        compose.onNodeWithTag("thread-cue").performScrollTo().performClick()
        backShows()
    }

    /** The turn to the back has finished: the face, and its title with it, has left a screen reader and the keys. */
    private fun backShows() {
        compose.waitForIdle()
        until { shows("card-back") && !shows("card-title") }
    }

    /** The turn to the face has finished: the back has left. */
    private fun faceShows() {
        compose.waitForIdle()
        until { !shows("card-back") }
    }

    private fun inThread(text: String, substring: Boolean = false) =
        compose.onNode(hasText(text, substring = substring) and hasAnyAncestor(hasTestTag("card-thread")))

    /** The fixture's first mate card alone, so its face is the only one beside its back. */
    private val chart: JsonElement get() = json(listOf(StandInComputer.home.list.first { it["id"].text == "c-chart" }))

    /** Its thread: a question, the captain's answer and a crewmate's line. */
    private val chartThread = json(mapOf("cardId" to "c-chart", "messages" to listOf(
        line("firstmate", "Should the chart mark the new buoy at the bar?", 1_793_000_100_000),
        line("captain", "Yes, mark it with its light.", 1_793_000_160_000),
        line("crewmate", "Added the buoy and its light to the chart.", 1_793_000_400_000),
    )))

    @Test fun eachThreadLineNamesWhoWroteItAndWhen() {
        inReach(StandInComputer(mapOf(PhoneCardRequest.`thread`.raw to chartThread)), chart)
        turnToBack()
        // 2026-10-26 at 07:35, 07:36 and 07:40 UTC.
        for ((who, time) in listOf(
            PhoneMessages.`cardThreadWhoFirstmate`() to "7:35", PhoneMessages.`cardThreadWhoCaptain`() to "7:36",
            PhoneMessages.`cardThreadWhoCrewmate`() to "7:40",
        )) {
            inThread(who).assertIsDisplayed()
            inThread(time, substring = true).assertIsDisplayed()
        }
        picture("card-back-thread-lines")
    }

    @Test fun anEndedCardsThreadCarriesTheAppsLine() {
        val ended = "Your first mate ended this card: The crewmate on this task answered it under its own card. Nothing on it waits on you."
        val card = mapOf(
            "id" to "meter-plan", "title" to "The meter reads kWh", "author" to "firstmate",
            "body" to "<p>The meter reads kilowatt-hours.</p>", "actions" to emptyList<Any>(),
            "noteDone" to mapOf("label" to "Close", "restWords" to "Close · nothing on it waits on you", "closesTask" to false),
            "ended" to mapOf("by" to "firstmate", "reason" to "The crewmate on this task answered it under its own card.",
                "at" to 1_793_000_300_000, "line" to ended),
            "lifecycleId" to "life-meter-1", "offerId" to "offer-meter-1",
        )
        val thread = json(mapOf("cardId" to "meter-plan", "messages" to listOf(
            line("captain", "Do the bills read kWh too?", 1_793_000_100_000),
            line("firstmate", "I asked the crewmate on the meter task.", 1_793_000_200_000),
        )))
        inReach(StandInComputer(mapOf(PhoneCardRequest.`thread`.raw to thread)), json(listOf(card)))
        turnToBack()
        inThread(ended).assertIsDisplayed()
        inThread(PhoneMessages.`cardThreadWhoHost`()).assertIsDisplayed()
        picture("card-back-ended-line")
    }

    @Test fun anAskToKeepASecretTakesItsReplyOnItsBackThroughChat() {
        val fields = """{"fields":[{"id":"s1","name":"Stripe test key","place":"Test"}]}"""
        val ask = mapOf(
            "id" to "card-secrets-ask-t1", "title" to "Add Stripe test key to Secrets?", "author" to "host",
            "body" to "<p>A crewmate asks to keep a secret.</p>",
            "actions" to listOf(
                mapOf("id" to "pass-1", "label" to "Save secret", "effect" to mapOf("kind" to "host", "op" to "secrets-keep", "arg" to fields)),
                mapOf("id" to "dont", "label" to "Don’t save", "effect" to mapOf("kind" to "host", "op" to "secrets-decision", "arg" to "{}")),
            ),
            "lifecycleId" to "life-ask-1", "offerId" to "offer-ask-1",
        )
        val computer = StandInComputer(mapOf(PhoneCardRequest.`thread`.raw to json(mapOf("cardId" to "card-secrets-ask-t1", "messages" to emptyList<Any>()))))
        inReach(computer, json(listOf(ask)))
        until { shows("card-chat") }
        // No plain field sits beside the masked one, and with no thread yet the face has no latest line to turn it.
        compose.onAllNodesWithTag("card-reply").assertCountEquals(0)
        compose.onAllNodesWithTag("thread-cue").assertCountEquals(0)
        picture("secret-ask-face")

        compose.onNodeWithTag("card-chat").performScrollTo().performClick()
        backShows()
        compose.onNodeWithTag("card-reply").assertIsFocused()
        // Save secret stays with its field on the face; Don't save is the back's too.
        compose.onAllNodes(hasTestTag("card-action-pass-1") and hasAnyAncestor(hasTestTag("card-back"))).assertCountEquals(0)
        compose.onNode(hasTestTag("card-action-dont") and hasAnyAncestor(hasTestTag("card-back"))).assertIsDisplayed()
        picture("secret-ask-back")

        val question = "Which Stripe account should this key come from?"
        compose.onNodeWithTag("card-reply").performTextInput(question)
        compose.onNodeWithTag("card-send").performClick()
        until { computer.invokes.any { it["channel"].text == PhoneCardRequest.`reply`.raw } }
        val sent = computer.invokes.last { it["channel"].text == PhoneCardRequest.`reply`.raw }["args"].list
        assertEquals("card-secrets-ask-t1", sent[0].text)
        assertEquals(question, sent[1]["text"].text)
        // The reply shows on the back, marked sending where its time will be, with the keyboard down.
        until { compose.onAllNodes(hasText(question) and hasAnyAncestor(hasTestTag("card-thread"))).fetchSemanticsNodes().isNotEmpty() }
        compose.onNodeWithTag("thread-sending").assertIsDisplayed()
        compose.onNodeWithTag("card-reply").assertIsNotFocused()

        compose.onNodeWithTag("thread-return").performClick()
        faceShows()
        compose.onNodeWithTag("secret-ask-s1").assertIsDisplayed()
    }

    @Test fun aCaretInOneSidesFieldGoesOnToTheOthersAsTheCardTurns() {
        inReach(StandInComputer(mapOf(PhoneCardRequest.`thread`.raw to chartThread)), chart)
        until { shows("thread-cue") }
        compose.onNodeWithTag("card-reply").performScrollTo().performClick()
        compose.onNodeWithTag("card-reply").assertIsFocused()
        turnToBack()
        compose.onNode(hasTestTag("card-reply") and hasAnyAncestor(hasTestTag("card-back"))).assertIsFocused()

        compose.onNodeWithTag("thread-return").performClick()
        faceShows()
        compose.onNodeWithTag("card-reply").assertIsFocused()
    }

    @Test fun aTouchTurnWithNoCaretLeavesTheKeyboardDown() {
        inReach(StandInComputer(mapOf(PhoneCardRequest.`thread`.raw to chartThread)), chart)
        turnToBack()
        compose.onNodeWithTag("card-reply").assertIsNotFocused()
    }

    @Test fun linesThatComeWhileAFingerDragsTheThreadUpFromItsFootAreCounted() {
        val said = listOf(
            "firstmate" to "Here is the whole plan for the move, from the first check to the release itself.",
            "captain" to "walk me through it, step by step",
        ) + (1..12).map {
            "firstmate" to "Step $it: the long check runs again on the newest version, and the release waits for its result before anything moves on to the next part of the plan."
        }
        val lines = said.mapIndexed { index, (who, text) -> line(who, text, 1_793_000_000_000 + index * 60_000L) }
        val card = mapOf(
            "id" to "phone-place", "title" to "The release window moves to Thursday", "author" to "firstmate",
            "body" to "<p>The release window moves to Thursday, after the long check finishes.</p>",
            "actions" to listOf(mapOf("id" to "wait", "label" to "Wait for Thursday", "default" to true), mapOf("id" to "now", "label" to "Release today")),
            "lifecycleId" to "life-place-1", "offerId" to "offer-place-1",
        )
        val computer = StandInComputer(mapOf(PhoneCardRequest.`thread`.raw to json(mapOf("cardId" to "phone-place", "messages" to lines))))
        inReach(computer, json(listOf(card)))
        turnToBack()
        compose.onAllNodesWithTag("thread-jump").assertCountEquals(0)

        // The finger goes down at the thread's foot and drags it up a few lines, and stays down.
        compose.onNodeWithTag("card-thread").performTouchInput { down(center); moveBy(Offset(0f, 120f)); moveBy(Offset(0f, 120f)) }
        compose.waitForIdle()
        val more = lines + listOf(
            line("firstmate", "The long check passed on the newest version.", 1_793_000_900_000),
            line("firstmate", "One more thing: the notes for the release are ready for you to read.", 1_793_000_960_000),
        )
        computer.frame("t" to "push", "seq" to 1, "channel" to PhoneCardRequest.`thread`.raw, "payload" to mapOf("cardId" to "phone-place", "messages" to more))
        until { jump() == "↓ 2 NEW" }
        picture("card-back-held-drag")
        compose.onNodeWithTag("card-thread").performTouchInput { up() }
        compose.waitForIdle()
        assertEquals("↓ 2 NEW", jump())
    }

    private fun jump(): String? = compose.onAllNodesWithTag("thread-jump").fetchSemanticsNodes().singleOrNull()
        ?.config?.getOrNull(SemanticsProperties.Text)?.joinToString { it.text }
}
