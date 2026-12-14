package com.getinfinitary.app.journeys

import android.graphics.Rect
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.uiautomator.By
import androidx.test.uiautomator.BySelector
import androidx.test.uiautomator.Direction
import androidx.test.uiautomator.UiObject2
import org.junit.Assert.assertEquals
import org.junit.Assert.fail
import org.junit.Test
import org.junit.runner.RunWith

/**
 * The `cards-place` part (scripts/android-test-plan.ts), what the iPhone's `testThreadKeepsItsPlace` checks: INF-3124, the
 * captain: "interacting with a thread on a card: currently, it auto scroll down to the latest message update at the
 * bottom. That disrupts my flow", with direction B and the jump down whenever they read above.
 *
 * Data: a first mate card whose fourteen-message thread is longer than its back, then two new first mate lines.
 * Completion: the back opens at its foot with no jump down; scrolled to its start it shows a plain arrow; the two new
 * lines leave the first message where it was and count "↓ 2 new"; the jump goes to the first of them; then, at its foot,
 * a reply and the stand-in first mate's answer stay in view with no jump down, and still do once the message box below
 * the card grows by that last turn and shortens the thread from below.
 */
@RunWith(AndroidJUnit4::class)
class CardsPlaceJourney : Journey() {
    @Test fun threadKeepsItsPlace() {
        launchFresh()
        join()
        cardTitle("Your phone is reading your Mac")
        val fixture = home("place-card")
        val title = fixture.getString("title")
        val first = fixture.getString("first")
        val count = fixture.getInt("count")
        val answer = fixture.getString("replyAnswer")
        requireVisible(By.res("card-title").text(title), "the card with a long thread", REACH_MS)
        val facts = Facts(::dump)
        var before = 0
        facts.check("The thread's cue turns the card to its back, which opens at the thread's foot with no jump down") {
            CardNodes.reveal(device) { CardNodes.bounds(instrumentation, "thread-cue") }
            tap(By.res("thread-cue"))
            requireVisible(By.res("card-back"), "the card's back, which the thread's cue turns to")
            requireVisible(By.res("card-thread"), "the thread on the card's back")
            requireAbsent(By.res("thread-jump"), "The thread opened above its foot")
        }
        facts.check("Scrolled to its start the thread shows a plain arrow down") {
            repeat(MOST_SWIPES) {
                if (inThread(By.text(first)) != null) return@repeat
                thread().scroll(Direction.UP, 0.8f)
            }
            val opening = inThread(By.text(first)) ?: run { fail("The thread's first message cannot be reached\n${dump()}"); error("unreachable") }
            assertEquals("↓", label(requireVisible(By.res("thread-jump"), "the jump down, read above the foot")))
            before = opening.top
            picture("1-thread-read-from-its-start")
        }

        val added = home("place-card-more").getString("added")
        facts.check("Two new lines leave the first message where it was and the jump counts them") {
            val counted = "THREAD · ${count + 2}"
            if (!CardNodes.waitUntil(20_000) { device.findObject(By.res("thread-count"))?.text == counted })
                fail("The thread's count never read $counted\n${dump()}")
            if (!CardNodes.waitUntil(WAIT_MS) { device.findObject(By.res("thread-jump"))?.let(::label) == "↓ 2 NEW" })
                fail("The jump never counted the two new lines\n${dump()}")
            val still = inThread(By.text(first)) ?: run { fail("A new line moved the first message out of view\n${dump()}"); error("unreachable") }
            assertEquals("A new line moved the thread\n${dump()}", before.toFloat(), still.top.toFloat(), 1f)
            picture("2-two-new-below")
        }
        facts.check("The jump goes to the first new line") {
            tap(By.res("thread-jump"))
            if (!CardNodes.waitUntil(WAIT_MS) { inThread(By.text(added)) != null }) fail("The jump did not reach the first new line\n${dump()}")
            picture("3-at-the-new-lines")
        }

        // At its foot the thread follows: after an exchange the captain's reply and the answer are in view, and no jump
        // down shows. The answer reaches the thread and the message box's last turn in either order; the home holds the
        // box's read, so the answer is drawn at the foot first and the box grows after it, shortening the thread from below.
        home("hold-card-action", body = """{"channel":"inf:conversation:last-turn"}""")
        val words = "Exchange 1: go ahead with Thursday."
        facts.check("At the thread's foot a reply and its answer stay in view with no jump down") {
            requireAbsent(By.res("thread-jump"), "The thread left its foot before the exchange")
            CardNodes.reveal(device) { CardNodes.bounds(instrumentation, "card-reply") }
            tap(By.res("card-reply"))
            // No shell reads this command, so quotes would be typed as words.
            device.executeShellCommand("input text ${words.replace(" ", "%s")}")
            tap(By.res("card-send").enabled(true))
            if (!CardNodes.waitUntil(WAIT_MS) { inThread(By.text(words)) != null }) fail("The reply is not in view\n${dump()}")
            if (!CardNodes.waitUntil(30_000) { device.findObjects(By.text(answer)).size == 1 }) fail("The answer never came\n${dump()}")
            if (!CardNodes.waitUntil(WAIT_MS) { inThread(By.text(answer)) != null }) fail("The answer is not in view\n${dump()}")
            requireAbsent(By.res("thread-jump"), "The answer was counted, not shown")
        }
        home("card-action-held")
        home("release-card-action")
        facts.check("The reply and answer stay in view as the message box grows by the last turn") {
            if (!CardNodes.waitUntil(20_000) { device.findObject(By.res("last-turn-reply"))?.text == answer })
                fail("The message box never showed the answer\n${dump()}")
            if (!CardNodes.waitUntil(WAIT_MS) { inThread(By.text(answer)) != null })
                fail("The answer left the thread's view as the message box grew\n${dump()}")
            requireAbsent(By.res("thread-jump"), "The message box growing moved the thread off its foot")
            picture("4-following-at-the-foot")
        }
        facts.requireAll()
    }

    private fun thread(): UiObject2 = requireVisible(By.res("card-thread"), "the thread on the card's back")

    /** The bounds of a line that sits wholly inside the thread's own frame, or null. */
    private fun inThread(line: BySelector): Rect? {
        val frame = device.findObject(By.res("card-thread"))?.visibleBounds ?: return null
        return device.findObjects(line).map { it.visibleBounds }.firstOrNull { !it.isEmpty && frame.contains(it) }
    }

    private fun label(node: UiObject2): String? = node.text ?: node.contentDescription

    private companion object {
        /**
         * A drag stops where the finger lifts, about one of this thread's lines on the 640 dp tall test phone, where the iPhone's
         * eight swipes fling on; so the start, fourteen lines up, takes more of them, and none moves once the finger is up.
         */
        const val MOST_SWIPES = 24
    }
}
