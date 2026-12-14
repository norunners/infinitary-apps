package com.getinfinitary.app.journeys

import android.graphics.Bitmap
import android.graphics.Color
import android.graphics.Rect
import android.os.SystemClock
import android.view.InputDevice
import android.view.KeyEvent
import android.view.MotionEvent
import android.view.accessibility.AccessibilityWindowInfo
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.uiautomator.By
import androidx.test.uiautomator.BySelector
import androidx.test.uiautomator.Direction
import androidx.test.uiautomator.UiObject2
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import java.util.regex.Pattern
import kotlin.math.abs
import kotlin.math.max
import kotlin.math.min

/**
 * The `cards-media` part (scripts/android-test-plan.ts), what the iPhone's `testCardMediaAndBody` checks: a staged
 * choice is put aside with no question; scrolling a long card leaves the message box where it is; a tapped or held
 * picture opens the picture viewer; a tapped diagram opens with its caption, a double-tap enlarges it, a second fits it
 * again and a swipe down while fitted closes it; a proof log opens in the log reader with its text drawn; the body's
 * Play plays a recording to its end and Play again plays it once more; a clip plays in the strip under the body only on
 * its Listen press, holds on Pause and pauses when the app leaves; a reply turns the card over to its thread on the back,
 * where the first mate's answer joins it, and an answer that lands while the face shows neither moves nor turns the card;
 * out of reach the card's own controls are off, the body's choice is refused and
 * nothing is replayed; a body choice leaves at the tap; a refused put-aside brings the card back with the computer's
 * words; a note's Got it closes it; a picture card that arrived while the phone was away asks for its picture once in
 * reach; the body follows the system's dark theme; the choices sit at the trailing edge with the default last; and a
 * card minimized on the computer waits in Tasks, whose row brings it back on Home and on the computer.
 *
 * Data: the disposable test home's cards fixture (the harbour choice, the chart card with its picture, diagram, demo,
 * clip and log, and the tide note), its late picture card and its hero card. Completion: the computer records the
 * chart's body choice by the frame with no replayed write, the note closed with nothing leaked, and the hero card
 * restored on the computer.
 */
@RunWith(AndroidJUnit4::class)
class CardsMediaJourney : Journey() {
    // One test: the join link works once, so every step reads the one home the first step joined.
    @Test fun cardMediaAndBody() {
        launchFresh()
        join()
        cardTitle("Your phone is reading your Mac")
        val fixture = home("cards-fixture")
        val choice = fixture.getString("choice")
        val chart = fixture.getString("conversation")
        val note = fixture.getString("note")
        val chartColumn = By.res("card-${cardId(chart)}")

        putAsideWithNoQuestion(choice)
        showCard(chart)
        keepTheMessageBoxWhileScrolling()
        openThePicture()
        zoomAndCloseTheDiagram()
        readTheLog(fixture.getString("log"))
        playTheDemo()
        playTheClip()
        replyInTheThread(chart, fixture.getString("replyAnswer"))
        refuseOutOfReach()
        chooseFromTheBody(chartColumn)
        refuseThePutAside(note)
        closeTheNote(note)
        askForTheLatePicture()

        val hero = home("hero-card").getString("title")
        val heroId = home("hero-state", method = "GET").getJSONObject("card").getString("id")
        followTheSystemTheme(By.res("card-$heroId"))
        keepTheChoicesAtTheTrailingEdge(By.res("card-$heroId"))
        restoreFromTasks(hero, heroId)
    }

    private fun putAsideWithNoQuestion(choice: String) {
        showCard(choice)
        val windows = appWindows()
        assertTrue("The app's windows are readable\n${dump()}", windows >= 1)
        tap(By.res("card-aside"))
        assertTrue("The minus puts the choice aside\n${dump()}", waitForGone(By.res("card-title").text(choice)))
        assertEquals("Putting a card aside never asks to discard its staged settings\n${dump()}", windows, appWindows())
    }

    private fun keepTheMessageBoxWhileScrolling() {
        val box = requireVisible(By.res("message-box"), "the message box").visibleBounds
        assertTrue("The chart card scrolls\n${dump()}", scrollCard(Direction.DOWN))
        val after = requireVisible(By.res("message-box"), "the message box after the scroll").visibleBounds
        assertEquals("Scrolling a card does not move the message box", box.top.toDouble(), after.top.toDouble(), 1.0)
        assertEquals("Scrolling a card does not narrow the message box", box.width().toDouble(), after.width().toDouble(), 1.0)
        picture("card-scrolled")
        toTop()
        requireVisible(By.res("card-aside"), "the minus back at the card's top")
    }

    private fun openThePicture() {
        reveal("the body's picture", By.text(PICTURE), By.desc(PICTURE)).click()
        requireVisible(By.text(PICTURE_TITLE), "the picture viewer")
        picture("picture-viewer")
        tap(By.text(DONE))
        assertTrue("Done closes the picture viewer\n${dump()}", waitForGone(By.text(PICTURE_TITLE)))
        // A finger held past the browser's own press moment can reach the page with no click (INF-1337).
        reveal("the body's picture", By.text(PICTURE), By.desc(PICTURE)).click(HELD_PRESS_MS)
        requireVisible(By.text(PICTURE_TITLE), "A held press on the picture opened no viewer")
        picture("picture-viewer-after-a-held-press")
        tap(By.text(DONE))
        assertTrue("Done closes the picture viewer\n${dump()}", waitForGone(By.text(PICTURE_TITLE)))
    }

    private fun zoomAndCloseTheDiagram() {
        reveal("the body's diagram", By.text(DIAGRAM), By.desc(DIAGRAM)).click()
        requireVisible(By.text(DIAGRAM_TITLE), "the diagram viewer")
        requireVisible(By.text(DIAGRAM_CAPTION).clazz(TEXT_VIEW), "the diagram's caption under it")
        picture("diagram-viewer")
        // A swipe down closes the viewer only while the diagram is fitted, so each double-tap is read by the swipe after it.
        diagramArea().let { doubleTap(it.centerX(), it.centerY()) }
        device.waitForIdle()
        flingDown(diagramArea())
        assertFalse("A double-tap enlarges the diagram, so a swipe down keeps the viewer\n${dump()}",
            waitForGone(By.text(DIAGRAM_TITLE), 2_000))
        picture("diagram-enlarged")
        diagramArea().let { doubleTap(it.centerX(), it.centerY()) }
        device.waitForIdle()
        flingDown(diagramArea())
        assertTrue("A second double-tap fits the diagram again, and a swipe down while fitted closes the viewer\n${dump()}",
            waitForGone(By.text(DIAGRAM_TITLE)))
    }

    private fun readTheLog(log: String) {
        reveal("the body's log line", By.text(log), By.desc(log)).click()
        requireVisible(logBlock(), "the log reader's first block", LOG_MS)
        requireVisible(By.text(log).clazz(TEXT_VIEW), "the log reader titled with the log's name")
        device.waitForIdle()
        // A whole half-megabyte log in one text once left the reader blank, so the block's drawn pixels are read.
        assertTrue("The log reader's first block draws its text\n${dump()}", drawsInk(requireVisible(logBlock(), "the first block").visibleBounds))
        picture("log-reader")
        tap(By.text(DONE))
        assertTrue("Done closes the log reader\n${dump()}", waitForGone(logBlock()))
    }

    private fun playTheDemo() {
        reveal("the body's demo", By.text(DEMO), By.desc(DEMO)).click()
        requireVisible(By.text(RECORDING_TITLE), "the recording sheet")
        requireVisible(By.text(FINISHED), "The body's Play plays the recording to its end", PLAYER_MS)
        tap(By.text(PLAY_AGAIN))
        assertTrue("Play again plays the recording once more\n${dump()}", waitForGone(By.text(FINISHED)))
        requireVisible(By.text(FINISHED), "The recording played to its end again", PLAYER_MS)
        picture("recording-playing")
        tap(By.text(DONE))
        assertTrue("Done closes the recording sheet\n${dump()}", waitForGone(By.text(RECORDING_TITLE)))
    }

    /** The captain's plan for sound in cards ("Sound clips", docs/card-authoring.md), as the iPhone's `verifyCardSound`. */
    private fun playTheClip() {
        if (revealOrNull(listOf(soundStrip())) != null) throw AssertionError("Nothing plays before a press\n${dump()}")
        val listen = reveal("the clip's Listen button", By.text(LISTEN), By.desc(LISTEN))
        val said = listOf(listen.text, listen.contentDescription)
        assertTrue("The button says the clip's length the home wrote: $said", LISTEN_LABEL in said)
        listen.click()
        reveal("the sound strip's toggle", soundToggle(), timeout = PLAYER_MS)
        toggleReads(PAUSE, "The press plays the clip", PLAYER_MS)
        // The time shares the strip's second line with the toggle; on a card a round under the stage shortens, that line
        // can rest below the card's edge, where it is drawn but not on screen.
        reveal("the clip's time", By.res("card-sound-time"))
        val time = eventually("The clip's time moves while it plays") {
            device.findObject(By.res("card-sound-time"))?.text?.takeIf { !it.startsWith("0:00") }
        }
        assertTrue("The strip reads the clip's own length: $time", time.endsWith(" / 0:20"))
        assertEquals("The strip carries the clip's caption", SOUND_CAPTION, requireVisible(By.res("card-sound-caption"), "the strip's caption").text)
        picture("card-sound-playing")
        requireVisible(soundToggle(), "the strip's toggle").click()
        toggleReads(PLAY, "Pause holds the clip")
        requireVisible(soundToggle(), "the strip's toggle").click()
        toggleReads(PAUSE, "Play goes on with the clip")
        device.pressHome()
        waitForStop()
        bringBack()
        reveal("the strip's toggle after coming back", soundToggle())
        toggleReads(PLAY, "Leaving the app stopped the clip")
    }

    private fun replyInTheThread(chart: String, answer: String) {
        reveal("the reply field", By.res("card-reply")).text = REPLY
        // Send takes a press only once the card's draft holds the words, a recomposition after the field shows them.
        reveal("the lit send button", By.res("card-send").enabled(true)).click()
        reveal("the reply in the card's thread", By.res("card-thread").hasDescendant(By.text(REPLY)))
        // The reply wakes the first mate, whose answer joins the thread a turn later.
        reveal("the first mate's answer in the thread", By.res("card-thread").hasDescendant(By.text(answer)), timeout = LOG_MS)
        eventually("The computer's thread holds the reply") { threadHolds("captain", REPLY) }
        // The send turned the card over to its thread on the back, as the iPhone's does (INF-1919).
        requireVisible(By.res("card-back"), "the card's back, which the send turned to")
        picture("card-thread-sent")
        // Ctrl+backslash turns it back to its face, as Command-backslash does in the iPhone's journey; on this short card
        // the back's head, with its Card button, sits above the card's top edge. An answer that lands while the face shows
        // only lights the latest line.
        turnTheCard()
        assertTrue("The face hides the back\n${dump()}", waitForGone(By.res("card-back")))
        val answered = home("thread-answer")
        val line = By.res("card-thread").hasDescendant(By.text(answered.getString("threadAnswer")))
        reveal("the thread's latest line on the face", By.res("thread-cue"))
        toTop()
        requireVisible(By.res("card-title").text(chart), "A landing reply never moves the card")
        assertFalse("A landing reply never turns the card\n${dump()}", device.hasObject(By.res("card-back")))
        requireVisible(By.res("card-aside"), "the chart's minus")
        reveal("the thread's latest line on the face", By.res("thread-cue")).click()
        reveal("the answer that landed in the thread", line)
        picture("card-thread")
        // Back to the face, where the body and its choice are.
        turnTheCard()
        assertTrue("The face hides the back\n${dump()}", waitForGone(By.res("card-back")))
    }

    private fun turnTheCard() = device.pressKeyCode(KeyEvent.KEYCODE_BACKSLASH, KeyEvent.META_CTRL_ON or KeyEvent.META_CTRL_LEFT_ON)

    private fun refuseOutOfReach() {
        home("offline")
        eventually("The phone never said it is out of reach", REACH_CHANGE_MS) {
            device.findObject(By.res("reach-line"))?.let { textOf(it) }?.startsWith(OUT_OF_REACH)
        }
        toTop()
        assertFalse("Out of reach, the minus is off\n${dump()}", requireVisible(By.res("card-aside"), "the minus").isEnabled)
        assertFalse("Out of reach, the card's choice is off\n${dump()}", reveal("the card's default choice", By.res("card-action-body")).isEnabled)
        val atDisconnect = actWrites()
        // The refusal's words show the tap reached the body's choice and not the log line above it.
        reveal("the body's choice", By.text(BODY_CHOICE)).click()
        val refusal = eventually("The phone never answered the body's choice out of reach with a notice") {
            device.findObject(By.res("change-notice"))?.let { textOf(it) }
        }
        assertEquals("The body's choice out of reach\n${dump()}", OUT_OF_REACH_WORDS, refusal)
        picture("card-out-of-reach")
        home("online")
        if (!waitForGone(By.res("reach-line"), REACH_CHANGE_MS)) throw AssertionError("The phone is not back in reach ${readings()}\n${dump()}")
        assertEquals("An offline body action is never replayed", atDisconnect, actWrites())
    }

    /** The captain: "the card leaves at the tap and the next card is up at once" (INF-2553). */
    private fun chooseFromTheBody(chartColumn: BySelector) {
        val before = actWrites()
        home("hold-card-action")
        requireVisible(chartColumn, "the chart card on the stage")
        reveal("the body's choice", By.text(BODY_CHOICE)).click()
        home("card-action-held")
        assertTrue("A body choice shows at the tap, before the computer answers\n${dump()}", waitForGone(chartColumn))
        picture("card-choice-at-tap")
        home("release-card-action")
        requireAbsent(chartColumn, "The computer's answer leaves the choice as shown")
        val ending = eventually("The computer recorded the body's choice") {
            cardState().optJSONObject("conversation")?.optJSONObject("ending")
        }
        assertEquals("The choice sends one change", before + 1, actWrites())
        assertEquals("body", ending.getString("actionId"))
        assertEquals("A script's choice is not credited to the captain", "frame", ending.getString("by"))
        home("script-choice-heard")
    }

    /** The captain: "to its place in the stack, with a short notice where you are" (INF-2553). */
    private fun refuseThePutAside(note: String) {
        showCard(note)
        home("refuse-next-change", body = """{"channel":"$MINIMIZE","words":"$REFUSAL"}""")
        tap(By.res("card-aside"))
        noticeReads(REFUSAL, "A refused put-aside says the computer's words")
        requireVisible(By.res("card-title").text(note), "A refused put-aside puts the card back")
        picture("card-close-refused")
        assertTrue("The notice clears\n${dump()}", waitForGone(By.res("change-notice")))
    }

    private fun closeTheNote(note: String) {
        val gotIt = reveal("the note's own button", By.res("note-done"))
        assertEquals("The note's own button reads Got it", "Got it", textOf(gotIt))
        picture("note-got-it")
        gotIt.click()
        assertTrue("Got it closes the note\n${dump()}", waitForGone(By.res("card-title").text(note)))
        val closed = eventually("The computer recorded the note closed") { cardState().takeIf { !it.isNull("note") } }
        assertEquals("Nothing left a card's body", 0, closed.getInt("leaks"))
        picture("cards-answered-and-closed")
    }

    /**
     * A picture card already in the stack when the phone comes back is drawn from the first cards read while the board
     * read is still out, so its picture is asked for once the computer is in reach (INF-1059). The home's offline answers
     * once the phone's connection is closed, so the late card reaches the phone only after it comes back.
     */
    private fun askForTheLatePicture() {
        home("offline")
        val late = home("late-picture-card")
        val title = late.getString("title")
        val column = By.res("card-${cardId(title)}")
        home("online")
        eventually("The late card never came to the stage", REACH_CHANGE_MS) { pageTo(column) }
        cardTitle(title)
        reveal("the late card's words", By.text(late.getString("words")))
        home("board-read-held")
        home("release-board-read")
        if (!waitForGone(By.res("reach-line"), REACH_CHANGE_MS)) throw AssertionError("The phone is not back in reach ${readings()}\n${dump()}")
        home("late-picture-asked")
        picture("card-picture-after-reaching")
        toTop()
        eventually("Back in reach, the late card's minus stayed off") { device.findObject(By.res("card-aside"))?.isEnabled }
        putAside(column)?.let { throw AssertionError("The minus left the late card in place; $it\n${dump()}") }
    }

    /**
     * Presses the shown card's minus and waits for the card to leave; what the computer and the screen showed when it
     * stays, or null. The card leaves at the press and a refusal brings it back with a notice that clears on its own,
     * so the notice is read while the card is still awaited.
     */
    private fun putAside(column: BySelector): String? {
        val asked = minimizeWrites()
        val readBefore = readings()
        val noticeAtTap = device.findObject(By.res("change-notice"))?.let { found -> runCatching { textOf(found) }.getOrNull() }
        tap(By.res("card-aside"))
        var notice: String? = null
        var minusOff = 0
        val deadline = SystemClock.uptimeMillis() + WAIT_MS
        while (device.hasObject(column) && SystemClock.uptimeMillis() < deadline) {
            device.findObject(By.res("change-notice"))?.let { found -> runCatching { textOf(found) }.getOrNull()?.let { notice = it } }
            if (runCatching { device.findObject(By.res("card-aside"))?.isEnabled == false }.getOrDefault(false)) minusOff += 1
            SystemClock.sleep(POLL_MS)
        }
        if (!device.hasObject(column)) return null
        return "put-asides the computer heard: $asked before the press, ${minimizeWrites()} after; notice at the press: " +
            "$noticeAtTap, after it: $notice; readings the minus found off after the press: $minusOff; before the press " +
            "$readBefore, after ${readings()}"
    }

    /** The app follows the system's theme, and the card's body follows the app's. */
    private fun followTheSystemTheme(heroColumn: BySelector) {
        eventually("The hero card never came to the stage") { pageTo(heroColumn) }
        reveal("the body's daylight words", By.text(DAY_WORDS))
        picture("cards-hero-light")
        try {
            device.executeShellCommand("cmd uimode night yes")
            // The activity starts again for the new theme, so each reading pages and finds the words afresh.
            eventually("The card's body never turned to the night chart") {
                pageTo(heroColumn) && revealOrNull(listOf(By.text(NIGHT_WORDS))) != null
            }
            picture("cards-hero-dark")
        } finally {
            device.executeShellCommand("cmd uimode night no")
        }
        eventually("The card's body never came back to the daylight chart") {
            pageTo(heroColumn) && revealOrNull(listOf(By.text(DAY_WORDS))) != null
        }
    }

    /** The Mac's row: the default last at the trailing edge, every choice keeping Android's 48 dp touch area (INF-944). */
    private fun keepTheChoicesAtTheTrailingEdge(heroColumn: BySelector) {
        reveal("the default choice", By.res("card-action-keep"))
        // A node's bounds are cut where the card's scroll cuts it, so the row is read whole from the card's foot, where
        // the choices sit above the reply.
        for (step in 0 until MOST_SCROLLS) if (!scrollCard(Direction.DOWN)) break
        val keep = requireVisible(By.res("card-action-keep"), "the default choice").visibleBounds
        val wait = requireVisible(By.res("card-action-wait"), "the other choice").visibleBounds
        if (abs(keep.centerY() - wait.centerY()) < 1) {
            assertTrue("The default is drawn last: $wait, then $keep\n${dump()}", wait.right < keep.left)
        } else {
            assertTrue("The default is drawn last: $wait, then $keep\n${dump()}", keep.top > wait.top)
            assertEquals("Each line sits at the trailing edge: $wait, then $keep\n${dump()}", keep.right.toDouble(), wait.right.toDouble(), 1.0)
        }
        assertTrue("The default keeps a 48 dp touch area: ${keep.height()} px", keep.height() >= dp(48) - 1)
        val card = requireVisible(heroColumn, "the hero card").visibleBounds
        // On the 320-pixel emulator the default's own words take more than half the card, so a choice stretched across
        // the row is told apart at three quarters of the card's width.
        assertTrue("A choice keeps its own width: ${keep.width()} of ${card.width()} px", keep.width() < card.width() * 3 / 4)
    }

    /** The captain's picks (INF-1517): the card waits in Tasks under Waiting on you, and a tap brings it back. */
    private fun restoreFromTasks(hero: String, heroId: String) {
        home("minimize-hero")
        assertTrue("A card minimized on the computer leaves the phone's stack\n${dump()}", waitForGone(By.res("card-$heroId")))
        assertTrue("Home shows no Minimized menu\n${dump()}", waitForGone(By.res("card-pager")))
        tab("tasks")
        val row = requireVisible(By.res("aside-$heroId"), "the minimized card's row in Tasks")
        assertEquals("The row names the card", hero, textOf(row))
        val header = requireVisible(By.res("group-waiting"), "Waiting on you").visibleBounds
        assertTrue("It is listed under Waiting on you\n${dump()}", header.top < requireVisible(By.res("aside-$heroId"), "the row").visibleBounds.top)
        picture("tasks-minimized")
        tap(By.res("aside-$heroId"))
        cardTitle(hero)
        eventually("Its row turns the bar to Home") { device.findObject(By.res("tab-home"))?.isChecked }
        eventually("The phone brings the card back on the computer too") {
            home("hero-state", method = "GET").optJSONObject("card")?.let { !it.optBoolean("minimized", false) }
        }
    }

    private fun cardState(): JSONObject = home("card-state", method = "GET")

    /** The id the computer gives the live card with this title; the phone tags the card's page `card-<id>`. */
    private fun cardId(title: String): String {
        val cards = cardState().getJSONArray("cards")
        for (index in 0 until cards.length()) {
            val card = cards.getJSONObject(index)
            if (card.optString("title") == title) return card.getString("id")
        }
        throw AssertionError("The computer lists no card titled $title: $cards")
    }

    /** The card choices the phone sent the computer. */
    private fun minimizeWrites(): Int {
        val calls = cardState().getJSONArray("calls")
        return (0 until calls.length()).count { calls.getJSONObject(it).optString("channel") == MINIMIZE }
    }

    private fun actWrites(): Int {
        val calls = cardState().getJSONArray("calls")
        return (0 until calls.length()).count { calls.getJSONObject(it).optString("channel") == ACT }
    }

    private fun threadHolds(who: String, text: String): Boolean {
        val messages = cardState().getJSONObject("thread").getJSONArray("messages")
        return (0 until messages.length()).map { messages.getJSONObject(it) }.any { it.optString("who") == who && it.optString("text") == text }
    }

    /** The app's own windows on the screen: a dialog or sheet adds one. */
    private fun appWindows(): Int = instrumentation.uiAutomation.windows.count { window ->
        window.type == AccessibilityWindowInfo.TYPE_APPLICATION && runCatching { window.root?.packageName?.toString() == PACKAGE }.getOrDefault(false)
    }

    /** A node's words: its own, or those of the first part under it that has any. */
    private fun textOf(node: UiObject2): String? =
        node.text?.takeIf { it.isNotEmpty() } ?: node.findObject(By.text(ANY_WORDS))?.text

    private fun noticeReads(words: String, why: String) {
        eventually("$why: the notice never read \"$words\"") {
            device.findObject(By.res("change-notice"))?.let { textOf(it) == words }
        }
    }

    private fun toggleReads(word: String, why: String, timeout: Long = WAIT_MS) {
        eventually("$why: the strip's toggle never read $word", timeout) {
            device.findObject(soundToggle())?.contentDescription == word
        }
    }

    private fun dp(value: Int): Int = (value * instrumentation.targetContext.resources.displayMetrics.density).toInt()

    /** One step towards the card whose page matches: true once it is on the stage. The pager's chevrons wrap. */
    private fun pageTo(column: BySelector): Boolean {
        if (exists(column)) return true
        runCatching { device.findObject(By.res("card-pager"))?.children?.lastOrNull { it.isClickable }?.click() }
        device.waitForIdle()
        return exists(column)
    }

    /**
     * Finds what matches on the shown card, scrolling the card down and then up until it shows, and fails with the
     * screen's contents. Something arriving later, such as an answer, is looked for again until `timeout`.
     */
    private fun reveal(why: String, vararg selectors: BySelector, timeout: Long = WAIT_MS): UiObject2 {
        val deadline = SystemClock.uptimeMillis() + timeout
        while (true) {
            revealOrNull(selectors.toList())?.let { return it }
            if (SystemClock.uptimeMillis() >= deadline) break
            SystemClock.sleep(POLL_MS)
        }
        throw AssertionError("Never showed on the card: $why\n${dump()}")
    }

    /** A vertical scroll never pages the row, so the card is scrolled only up and down. */
    private fun revealOrNull(selectors: List<BySelector>): UiObject2? {
        onTheCard(selectors)?.let { return it }
        for (direction in listOf(Direction.DOWN, Direction.UP)) {
            for (step in 0 until MOST_SCROLLS) {
                if (!scrollCard(direction)) break
                onTheCard(selectors)?.let { return it }
            }
        }
        return null
    }

    /**
     * Scrolls the shown card half its height, true when the words on it moved. The drag runs slowly down the card's own
     * edge, outside its body: Chromium sets a range input to wherever a touch lands, and a quick drag would fling.
     */
    private fun scrollCard(direction: Direction): Boolean {
        val column = shownColumn() ?: return false
        val bounds = column.visibleBounds
        val before = shownWords(column)
        val x = bounds.left + dp(6)
        val low = bounds.top + bounds.height() * 3 / 4
        val high = bounds.top + bounds.height() / 4
        if (direction == Direction.DOWN) device.swipe(x, low, x, high, SCROLL_STEPS) else device.swipe(x, high, x, low, SCROLL_STEPS)
        device.waitForIdle()
        return shownWords(shownColumn() ?: return false) != before
    }

    private fun shownWords(column: UiObject2): List<String> = runCatching {
        column.findObjects(By.text(ANY_WORDS)).map { "${it.text}@${it.visibleBounds.top}" }
    }.getOrDefault(emptyList())

    /**
     * The first match whose middle is inside the shown card. The body's web view is as tall as its page, so the page
     * reports every part of the body on screen even when the card has scrolled it away; a tap there would miss.
     */
    private fun onTheCard(selectors: List<BySelector>): UiObject2? = runCatching {
        val room = shownColumn()?.visibleBounds ?: Rect(0, 0, device.displayWidth, device.displayHeight)
        selectors.asSequence().flatMap { device.findObjects(it).asSequence() }.firstOrNull { node ->
            val bounds = node.visibleBounds
            !bounds.isEmpty && room.contains(bounds.centerX(), bounds.centerY())
        }
    }.getOrNull()

    /**
     * The shown card's own column: the widest scroll view on the row. It is read by its class, since a column whose
     * content still fits, such as one whose body has not drawn, reads as not scrollable.
     */
    private fun shownColumn(): UiObject2? = runCatching {
        device.findObject(By.res("card-row"))?.findObjects(By.clazz("android.widget.ScrollView"))
            ?.filter { it.resourceName != "card-row" }
            ?.maxByOrNull { it.visibleBounds.width() }
    }.getOrNull()

    private fun toTop() {
        for (step in 0 until MOST_SCROLLS) if (!scrollCard(Direction.UP)) break
    }

    /** The picture between the diagram viewer's title and its caption. */
    private fun diagramArea(): Rect {
        val head = requireVisible(By.text(DIAGRAM_TITLE), "the diagram viewer's title").visibleBounds
        val caption = requireVisible(By.text(DIAGRAM_CAPTION).clazz(TEXT_VIEW), "the diagram viewer's caption").visibleBounds
        return Rect(0, head.bottom, device.displayWidth, caption.top)
    }

    /**
     * Two taps at one point. The system's gesture detector counts them as a double-tap only when the second comes down
     * 40 to 300 ms after the first lifts, in real time, which UiAutomator's own clicks do not promise.
     */
    private fun doubleTap(x: Int, y: Int) {
        val automation = instrumentation.uiAutomation
        fun touch(down: Long, action: Int) {
            val event = MotionEvent.obtain(down, SystemClock.uptimeMillis(), action, x.toFloat(), y.toFloat(), 0)
            event.source = InputDevice.SOURCE_TOUCHSCREEN
            automation.injectInputEvent(event, true)
            event.recycle()
        }
        repeat(2) { press ->
            val down = SystemClock.uptimeMillis()
            touch(down, MotionEvent.ACTION_DOWN)
            SystemClock.sleep(TAP_HOLD_MS)
            touch(down, MotionEvent.ACTION_UP)
            if (press == 0) SystemClock.sleep(TAP_GAP_MS)
        }
    }

    /** A quick swipe down through the middle of `area`: well past 48 dp and fast enough to be a fling. */
    private fun flingDown(area: Rect) {
        device.swipe(area.centerX(), area.top + area.height() / 5, area.centerX(), area.bottom - area.height() / 5, FLING_STEPS)
    }

    /**
     * True when the area holds both a light and a dark shade, as drawn text on its surface does in either theme; a blank
     * surface is one shade. The half-way gap separates ink from its surface, not a pixel golden.
     */
    private fun drawsInk(area: Rect): Boolean {
        // The system's screenshot can be a hardware bitmap, whose pixels cannot be read until it is copied.
        val screen = device.takeScreenshot()?.copy(Bitmap.Config.ARGB_8888, false) ?: return false
        val clipped = Rect(area)
        if (!clipped.intersect(0, 0, screen.width, screen.height) || clipped.isEmpty) return false
        val pixels = IntArray(clipped.width() * clipped.height())
        screen.getPixels(pixels, 0, clipped.width(), clipped.left, clipped.top, clipped.width(), clipped.height())
        var darkest = 1.0
        var lightest = 0.0
        for (pixel in pixels) {
            val shade = (Color.red(pixel) + Color.green(pixel) + Color.blue(pixel)) / (3 * 255.0)
            darkest = min(darkest, shade)
            lightest = max(lightest, shade)
        }
        return lightest - darkest > INK_GAP
    }

    /** Polls until `check` gives a value that is true or not null, failing with the screen's contents. */
    private fun <T : Any> eventually(why: String, timeout: Long = WAIT_MS, check: () -> T?): T {
        val deadline = SystemClock.uptimeMillis() + timeout
        while (SystemClock.uptimeMillis() < deadline) {
            val value = runCatching(check).getOrNull()
            if (value != null && value != false) return value
            SystemClock.sleep(POLL_MS)
        }
        throw AssertionError("$why\n${dump()}")
    }

    private fun logBlock(): BySelector = By.text(LOG_FIRST_BLOCK)

    private fun soundStrip(): BySelector = By.res("card-sound")

    private fun soundToggle(): BySelector = By.res("card-sound-toggle")

    private companion object {
        /** The phone says Out of reach after its 20-second grace, and coming back can take a reconnect's backoff. */
        const val REACH_CHANGE_MS = 40_000L
        const val PLAYER_MS = 15_000L
        const val LOG_MS = 20_000L
        const val POLL_MS = 250L
        const val HELD_PRESS_MS = 1_500L
        const val TAP_HOLD_MS = 40L
        const val TAP_GAP_MS = 100L
        const val FLING_STEPS = 8
        const val SCROLL_STEPS = 60
        const val MOST_SCROLLS = 16
        const val INK_GAP = 0.5

        const val ACT = "inf:cards:act"
        const val MINIMIZE = "inf:cards:minimize"
        const val TEXT_VIEW = "android.widget.TextView"

        const val PICTURE = "Blue harbour survey"
        const val PICTURE_TITLE = "Card picture"
        const val DIAGRAM = "Harbour approach in three legs"
        const val DIAGRAM_TITLE = "Card diagram"
        const val DIAGRAM_CAPTION = "The approach in three legs"
        const val RECORDING_TITLE = "Card recording"
        const val FINISHED = "Recording finished"
        const val PLAY_AGAIN = "Play again"
        const val DONE = "Done"
        const val LISTEN_LABEL = "Listen, 20 seconds"
        const val SOUND_CAPTION = "The harbour bell at the north entrance."
        const val PLAY = "Play"
        const val PAUSE = "Pause"
        const val REPLY = "Keep the northern entrance clear."
        const val BODY_CHOICE = "Choose from the body"
        const val OUT_OF_REACH = "Out of reach"
        const val OUT_OF_REACH_WORDS = "Your computer is out of reach. Nothing will be sent later."
        const val REFUSAL = "This card changed on your computer. Look at it again."
        const val DAY_WORDS = "Chart for daylight sailing"
        const val NIGHT_WORDS = "Chart for night sailing"

        val ANY_WORDS: Pattern = Pattern.compile("(?s).+")
        val LISTEN: Pattern = Pattern.compile("Listen.*")
        val DEMO: Pattern = Pattern.compile("Play the demo, .*|Play · .*")
        val LOG_FIRST_BLOCK: Pattern = Pattern.compile("00001\\s+Measured the sample ferry arrival.*", Pattern.DOTALL)
    }
}
