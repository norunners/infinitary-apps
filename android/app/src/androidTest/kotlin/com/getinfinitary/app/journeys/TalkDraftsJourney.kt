package com.getinfinitary.app.journeys

import android.os.SystemClock
import android.view.KeyEvent
import android.view.accessibility.AccessibilityWindowInfo
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.uiautomator.By
import androidx.test.uiautomator.BySelector
import com.getinfinitary.kit.PhoneMessages
import org.json.JSONArray
import org.junit.Assert.fail
import org.junit.Test
import org.junit.runner.RunWith

/**
 * The `talk-drafts` part (scripts/android-test-plan.ts), what the iPhone's `testDraftsAcrossHomes` checks (INF-2125
 * direction C, the third talk test): a draft kept out of reach, a lost reply, homes of other versions, paging keys after
 * a relaunch and Ctrl-Enter.
 *
 * Data: the talk part's last turn (the hero card and the talk fixture's message), then the test home's lost replies, its
 * read-only, within-floor, older and older-within homes, and the cards part's choice and chart cards.
 * Completion: an unsent draft survives out of reach and is never sent by reconnecting; a message whose answer was lost
 * is taken back with the unconfirmed words, or kept quietly when the computer took it; a home past the phone's floor
 * still hears plain words and the line names the side to update; homes within either floor take the draft in full;
 * Ctrl-Shift-] and Ctrl-Shift-[ page the stage after a relaunch; Ctrl-Enter sends the multiline words once. The iPhone's
 * computer update from afar belongs to a later phase here and is not checked.
 */
@RunWith(AndroidJUnit4::class)
class TalkDraftsJourney : Journey() {
    // Facts no later step stands on are gathered and failed together at the end, as XCTest goes on past a failed
    // XCTAssert, so one run shows every fact the app misses.
    private val problems = mutableListOf<String>()

    @Test fun keepsDraftsAcrossHomes() {
        try {
            checkDrafts()
        } catch (stop: Throwable) {
            if (problems.isEmpty()) throw stop
            val said = if (stop is AssertionError) stop.message else stop.toString()
            throw AssertionError("$said\n\nFound before it:\n${problems.joinToString("\n\n")}", stop)
        }
        if (problems.isNotEmpty()) fail(problems.joinToString("\n\n"))
    }

    private fun checkDrafts() {
        val words = launchWithLastTurn()
        val input = By.res("message-input")
        val send = By.res("send-button")
        val lastYou = By.res("last-turn-you")
        val sending = By.res("last-turn-sending")
        val draft = "Keep this unsent draft"

        // The talk part's writes before its draft: every write is the captain's, as the steered task's were.
        val allWrites = writes()
        for (index in 0 until allWrites.length()) {
            val actor = allWrites.getJSONObject(index).optJSONObject("actor")?.optString("kind")
            expect(actor == "captain", "Write $index is the captain's, not $actor: ${allWrites.getJSONObject(index)}")
        }
        type(draft)
        home("offline")
        outOfReach()
        expect(!requireVisible(send, "Send").isEnabled, "Out of reach, Send is off")
        picture("offline-draft")
        switchHome("online")
        expect(writes().length() == allWrites.length(), "Reconnecting never sends the retained draft")
        expect(textOf(input) == draft, "The draft stays in the box")

        // INF-2553 (the captain: "the box clears and the message shows as the last turn marked sending", and a lost
        // answer stays shown "until the next snapshot after reconnecting says otherwise"): the connection drops before
        // the computer takes this message, so it stays marked sending while out of reach, and the first last turn read
        // after reconnecting takes it back with the unconfirmed words and the draft.
        home("lose-reply", body = """{"before":true}""")
        tap(send)
        outOfReach()
        expect(exists(sending), "A message whose answer was lost stays marked sending")
        expect(textOf(lastYou) == draft, "The lost message stands as the last turn")
        expect(textOf(input) != draft, "The box stays clear while the answer is unknown")
        picture("unconfirmed-send")
        switchHome("online")
        val unconfirmed = By.res("change-notice").hasDescendant(By.text(PhoneMessages.`phoneJoinUnconfirmed`()))
        requireVisible(unconfirmed, "The change notice says the message could not be confirmed", 20_000)
        expect(!exists(sending), "The snapshot after reconnecting takes the message back")
        expect(textOf(input) == draft, "A message taken back returns to the box")
        picture("unconfirmed-send-taken-back")
        requireGone(unconfirmed, "The change notice leaves")
        expect(writes().length() == allWrites.length(), "The computer never took the lost message")

        // This time the computer takes the message before the connection drops, so the first last turn read after
        // reconnecting keeps it, quietly.
        home("lose-reply")
        tap(send)
        expect(waitUntil { textOf(input, 1_000) != draft }, "The box clears at the tap")
        expect(waitUntil { textOf(lastYou, 1_000) == draft }, "The sent message stands as the last turn")
        picture("lost-answer-kept")
        switchHome("online")
        expect(waitForGone(sending, 20_000), "The snapshot after reconnecting settles the message")
        expect(textOf(lastYou) == draft, "The message the computer holds stays the last turn")
        expect(!exists(By.res("change-notice")), "A change the computer holds is never taken back")
        val once = writes()
        expect(once.length() == allWrites.length() + 1, "A lost reply never repeats the mutation: ${once.length()} writes")

        // The draft the next sections carry across homes, typed again.
        type(draft)
        switchHome("read-only")
        // INF-4012 piece 2: the home still hears plain words, so the box stays on and photos stay off; INF-1649: the
        // line names the side to update, and a home past the phone's floor means this phone.
        lineSays(PhoneMessages.`phoneSessionHearsThisPhone`(), "The line says the first mate still hears this phone")
        requireVisible(sendOn(), "A version-mismatched view still messages its first mate", 20_000)
        expect(photosOff(), "Reading only, a message carries words alone")
        picture("read-only-draft")

        // INF-1649, the captain's direction A: a newer home whose major kept views answers this phone in full.
        switchHome("within-floor")
        requireGone(By.res("message-line"), "Within the floor nothing refuses a change", 20_000)
        requireVisible(sendOn(), "A view within the home's floor can act", 20_000)
        expect(textOf(input) == draft, "The draft stays in the box across homes")
        picture("within-floor-draft")
        // INF-1649 review R8: a change across majors reaches the newer home: the kept draft sends once.
        tap(send)
        expect(waitUntil(20_000) { textOf(input, 1_000) != draft }, "The box clears at the tap")
        val withinWrites = writes()
        expect(withinWrites.length() == once.length() + 1, "A view within the floor changes things on a newer home")
        val within = withinWrites.optJSONObject(withinWrites.length() - 1)
        expect(within?.optString("channel") == "inf:converse", "The message goes as a converse: $within")
        expect(within?.optJSONArray("args")?.optJSONObject(0)?.optString("text") == draft, "The kept draft is sent whole: $within")

        // A home older than this phone's floor: the line names the computer, and the words still go, as one plain string.
        val older = "Sent to an older computer"
        type(older)
        switchHome("older-home")
        lineSays(PhoneMessages.`phoneSessionHearsComputer`(), "The line says the first mate still hears this phone, naming the computer")
        expect(photosOff(), "Reading only, a message carries words alone")
        picture("older-home-draft")
        requireVisible(sendOn(), "A view newer than the home's reach still messages its first mate", 20_000)
        tap(send)
        expect(waitUntil(20_000) { textOf(input, 1_000) != older }, "The box clears at the tap")
        val readingWrites = writes()
        expect(readingWrites.length() == withinWrites.length() + 1, "The older home takes the plain message")
        val reading = readingWrites.optJSONObject(readingWrites.length() - 1)
        expect(reading?.optString("channel") == "inf:converse", "The message goes as a converse: $reading")
        expect(reading?.optJSONArray("args")?.opt(0) == older, "The older home takes one plain string: $reading")
        expect(!exists(By.res("change-notice")), "The home took the message, so nothing is taken back")

        // A home at this phone's floor answers it in full, and the draft sends there.
        type(older)
        switchHome("older-home-within")
        requireGone(By.res("message-line"), "On a home its floor reaches nothing refuses a change", 20_000)
        requireVisible(sendOn(), "A view its home's floor reaches can act", 20_000)
        expect(textOf(input) == older, "The draft stays in the box")
        tap(send)
        expect(waitUntil(20_000) { textOf(input, 1_000) != older }, "The box clears at the tap")
        val newerWrites = writes()
        expect(newerWrites.length() == readingWrites.length() + 1, "A newer view changes things on an older home its floor reaches")
        expect(newerWrites.optJSONObject(newerWrites.length() - 1)?.optJSONArray("args")?.optJSONObject(0)?.optString("text") == older,
            "The older home within the floor takes the words whole")

        // INF-355: the first chord after a relaunch pages the stage. The relaunch comes last, since an earlier one would
        // undo the steps above.
        home("offline")
        switchHome("online")
        val keyCards = home("cards-fixture")
        val choice = keyCards.getString("choice")
        val chart = keyCards.getString("conversation")
        launch()
        reach()
        requireVisible(By.res("card-title"), "The stage shows the cards after the relaunch", 20_000)
        showCardTitled(choice)
        press(KeyEvent.KEYCODE_I, CTRL)
        requireVisible(By.res("computer-row"), "Ctrl-I opens Your computer")
        press(KeyEvent.KEYCODE_RIGHT_BRACKET, CTRL or SHIFT)
        back()
        requireGone(By.res("computer-row"), "Back closes Your computer")
        expect(waitUntil { shownTitle() == choice }, "A sheet keeps its pager shortcut from the stage behind it")
        press(KeyEvent.KEYCODE_RIGHT_BRACKET, CTRL or SHIFT)
        if (waitUntil { shownTitle() == chart }) {
            press(KeyEvent.KEYCODE_LEFT_BRACKET, CTRL or SHIFT)
            expect(waitUntil { shownTitle() == choice }, "Ctrl-Shift-[ pages back to $choice")
        } else {
            expect(false, "The first Ctrl-Shift-] after a relaunch pages from $choice to $chart")
        }

        // INF-82: Ctrl-Enter sends the complete multiline ask once, not merely hides a keyboard.
        val keyboardWords = words + "\nUse the photo from my earlier message."
        type(keyboardWords)
        expect(waitUntil { textOf(input, 1_000) == keyboardWords }, "The box holds the multiline words")
        requireVisible(sendOn(), "Send is on for the words")
        tap(input)
        hideKeyboard()
        press(KeyEvent.KEYCODE_ENTER, CTRL)
        if (!waitUntil(20_000) { textOf(input, 1_000).isNullOrEmpty() }) fail("Ctrl-Enter sends and clears the box\n${dump()}")
        val keyWrites = writes()
        expect(keyWrites.length() == newerWrites.length() + 1, "Ctrl-Enter sends once: ${keyWrites.length()} writes")
        val keyMessage = keyWrites.getJSONObject(keyWrites.length() - 1)
        expect(keyMessage.optString("channel") == "inf:converse", "The keys send a converse: $keyMessage")
        expect(keyMessage.optJSONObject("actor")?.optString("kind") == "captain", "The keys send as the captain: $keyMessage")
        val payload = keyMessage.optJSONArray("args")?.optJSONObject(0)
        expect(payload?.optString("text") == keyboardWords, "The keys send the multiline words whole: $payload")
        expect(payload?.optJSONArray("images")?.length() == 0, "The keys send no photos: $payload")
        picture("sent-by-keyboard")
    }

    /** The talk part's start: an empty stage, the hero card, and the talk fixture's message sent as the last turn. */
    private fun launchWithLastTurn(): String {
        launchFresh()
        join()
        home("empty-cards")
        cardTitle(home("hero-card").getString("title"))
        val text = home("talk-fixture").getString("text")
        type(text)
        tap(By.res("send-button"))
        val sent = home("talk-sent")
        if (sent.optJSONObject("lastTurn")?.optString("you") != text) fail("The computer's last turn is the sent words: $sent\n${dump()}")
        requireVisible(By.res("last-turn-you"), "The last turn shows the sent words")
        return text
    }

    private fun writes(): JSONArray = home("talk-state", method = "GET").getJSONArray("writes")

    private fun type(words: String) {
        requireVisible(By.res("message-input"), "the message box").text = words
    }

    private fun textOf(selector: BySelector, timeout: Long = WAIT_MS): String? = runCatching { waitFor(selector, timeout)?.text }.getOrNull()

    /**
     * Photos are off when no photos button shows within a second, or the first one read is off. The message box draws
     * again as the phone reads a new home, and a button found in uiautomator's copy of the screen can have left the
     * screen before its state is read (StaleObjectException, which `waitUntil` catches); a button gone that way offers
     * nothing, so the read looks again until a button on the screen answers or the second ends.
     */
    private fun photosOff(): Boolean {
        var on = false
        waitUntil(1_000) { device.findObject(By.res("photos-button"))?.isEnabled?.also { on = it } != null }
        return !on
    }

    /** Waits until the reach line says Out of reach, which the phone says only after its grace. */
    /**
     * Waits for the line under the message box to say `words`. The home counts the phone in reach as it welcomes it,
     * a moment before the phone has read that welcome, so the line can still say what it said out of reach.
     */
    private fun lineSays(words: String, why: String) {
        var said: String? = null
        if (!waitUntil(20_000) { waitFor(By.res("message-line"), 1_000)?.text.also { said = it } == words }) {
            problems += "$why: \"$said\"\n${dump()}"
        }
    }

    /** Send while it is on. A BySelector's setters change the selector they are called on, so each wait builds its own. */
    private fun sendOn(): BySelector = By.res("send-button").enabled(true)

    private fun outOfReach() {
        requireVisible(By.res("reach-line").hasDescendant(By.textStartsWith(PhoneMessages.`phoneReachOutOfReach`())), "The reach line says out of reach", OUT_OF_REACH_MS + 5_000)
    }

    /**
     * Turns the test home into another computer (`online`, or a home of another version) and waits until this phone has
     * reached it: the home counts the phone in reach once more, and the phone's reach line leaves. The reach line keeps
     * saying In reach through its grace while the phone redials, so it cannot tell the new home from the old one; and a
     * command sent before the phone is back closes no connection the phone holds.
     */
    private fun switchHome(command: String) {
        val before = connections()
        home(command)
        if (!waitUntil(OUT_OF_REACH_MS + REACH_MS) { connections() > before }) fail("After $command, the phone never reached the test home again\n${dump()}")
        reach()
        requireGone(By.res("reach-line"), "The computer comes back in reach", REACH_MS)
    }

    private fun connections(): Int = readings().getInt("connections")

    /**
     * The title of the card on the stage. The row also draws its neighbours' edges, whose titles are in the tree too, so
     * the shown card is the one whose title shows widest.
     */
    private fun shownTitle(): String? = runCatching {
        device.findObjects(By.res("card-title")).maxByOrNull { it.visibleBounds.width() }?.text
    }.getOrNull()

    /** Pages with the pager's chevrons to the card titled `title`, the way a person pages. */
    private fun showCardTitled(title: String) {
        repeat(MOST_CARDS) {
            val shown = shownTitle()
            if (shown == title) return
            waitFor(By.res("card-pager"), 2_000)?.children?.lastOrNull { it.isClickable }?.click()
            waitUntil(5_000) { shownTitle() != shown }
        }
        if (shownTitle() != title) fail("The card $title never came to the stage\n${dump()}")
    }

    /** Puts the on-screen keyboard away, so a key chord reaches the app as a hardware keyboard's would. */
    private fun hideKeyboard() {
        val shown = { instrumentation.uiAutomation.windows.any { it.type == AccessibilityWindowInfo.TYPE_INPUT_METHOD } }
        if (shown()) {
            back()
            waitUntil(5_000) { !shown() }
        }
    }

    private fun press(key: Int, meta: Int = 0) {
        device.pressKeyCode(key, meta)
        device.waitForIdle()
    }

    private fun requireGone(selector: BySelector, why: String, timeout: Long = WAIT_MS) {
        if (!waitForGone(selector, timeout)) fail("$why\n${dump()}")
    }

    private fun waitUntil(timeout: Long = WAIT_MS, fact: () -> Boolean): Boolean {
        val deadline = SystemClock.uptimeMillis() + timeout
        while (SystemClock.uptimeMillis() < deadline) {
            if (runCatching(fact).getOrDefault(false)) return true
            SystemClock.sleep(200)
        }
        return false
    }

    private fun expect(fact: Boolean, why: String) {
        if (!fact) problems += "$why\n${dump()}"
    }

    private companion object {
        const val MOST_CARDS = 12
        const val CTRL = KeyEvent.META_CTRL_ON or KeyEvent.META_CTRL_LEFT_ON
        const val SHIFT = KeyEvent.META_SHIFT_ON or KeyEvent.META_SHIFT_LEFT_ON
    }
}
