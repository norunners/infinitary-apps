package com.getinfinitary.app.journeys

import android.os.SystemClock
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.uiautomator.By
import org.json.JSONObject
import org.junit.Assert.fail
import org.junit.Test
import org.junit.runner.RunWith
import kotlin.math.abs
import kotlin.math.roundToInt

/**
 * The `scene-drift` part (scripts/android-test-plan.ts), what the iPhone's `testFirstMateStaysWhereDraggedAfterCards`
 * checks (INF-7472, the captain: "i keep dragging the first mate animation character to the center, but it seems every
 * time i close cards, i would discover it moved a bit to the right"): after the captain drags the scene, each card closed
 * by its press leaves the first mate where the drag put it on the stage, once the stage has taken its shorter height.
 *
 * Data: twenty-four crewmates on this computer and the first mate's cards with one Got it choice each
 * (tests/helpers/phoneSceneDrift.ts); each press adds a round to the message area, so from the second card on the stage
 * gets shorter as the card leaves.
 * Completion: after the drag, each of two cards closed by its press shortens the stage by the message area's older round
 * and leaves the first mate within a point of where the drag put it. The iPhone also finds each crewmate's node on the
 * scene; the Android scene publishes none.
 */
@RunWith(AndroidJUnit4::class)
class SceneDriftJourney : Journey() {
    private val density get() = instrumentation.targetContext.resources.displayMetrics.density

    @Test fun firstMateStaysWhereDraggedAfterCards() {
        launchFresh()
        join()
        pressDriftCard(home("scene-drift-card"))
        settledPlace() ?: fail("The first mate never held still after the first card\n${dump()}")

        // The captain's drag: a finger moves the scene left from the stage's top, where no crewmate sits. The drag
        // runs past the touch slop, which the scene's gesture keeps for itself, so it moves the scene about 30 points.
        val stage = requireVisible(By.res("crew-scene"), "the crew scene").visibleBounds
        val startX = stage.centerX()
        val startY = stage.top + (stage.height() * 0.08).roundToInt()
        device.swipe(startX, startY, startX - (40 * density).roundToInt(), startY, 60)
        device.waitForIdle()
        val dragged = settledPlace() ?: fail("The first mate never held still after the drag\n${dump()}").let { error("unreachable") }
        val tall = stage.height()
        if (dragged >= -10) fail("The drag moved the first mate left of the stage's middle: ${"%.2f".format(dragged)}\n${dump()}")
        picture("scene-drift-dragged")

        val problems = mutableListOf<String>()
        for (round in 1..2) {
            pressDriftCard(home("scene-drift-card"))
            // The older round shows one pass after the card leaves; the stage's shorter height is the move that drifted it.
            // A stage that keeps its height is a fact of its own, and the first mate's place is still read after it.
            if (!waitUntil { (waitFor(By.res("crew-scene"), 1_000)?.visibleBounds?.height() ?: tall) < tall - 1 }) {
                problems += "Close $round: the message area never showed its older round under the scene\n${dump()}"
            }
            val place = settledPlace() ?: fail("Close $round: the first mate never held still\n${dump()}").let { error("unreachable") }
            println("SCENE DRIFT close $round: dragged ${"%.2f".format(dragged)}, now ${"%.2f".format(place)}")
            if (abs(place - dragged) > 1) {
                problems += "close $round: the first mate sits ${"%.2f".format(place)} dp from the stage's middle, dragged to ${"%.2f".format(dragged)}"
            }
            picture("scene-drift-after-close-$round")
        }
        if (problems.isNotEmpty()) fail(problems.joinToString("\n\n") + "\n${dump()}")
    }

    /**
     * The first mate's distance from the stage's middle in points, positive to the right, once its square reads the same
     * three times in a row; null if it never does. Its square, not its picture: the first mate keeps moving inside it.
     */
    private fun settledPlace(): Double? {
        var last: android.graphics.Rect? = null
        var same = 0
        val deadline = SystemClock.uptimeMillis() + WAIT_MS
        while (SystemClock.uptimeMillis() < deadline) {
            val square = runCatching { device.findObject(By.res("phone-character"))?.visibleBounds }.getOrNull()
            val stage = runCatching { device.findObject(By.res("crew-scene"))?.visibleBounds }.getOrNull()
            if (square != null && stage != null) {
                same = if (square == last) same + 1 else 0
                last = square
                if (same >= 2) return (square.exactCenterX() - stage.exactCenterX()) / density.toDouble()
            }
            SystemClock.sleep(150)
        }
        return null
    }

    /** Presses the raised card's one choice once the card shows, then waits for the scene to take the stage again. */
    private fun pressDriftCard(fixture: JSONObject) {
        val title = fixture.getString("title")
        val action = By.res("card-action-${fixture.getString("action")}")
        requireVisible(By.res("card-title").text(title), "The card $title", 20_000)
        requireVisible(action.enabled(true), "The card's Got it can be pressed").click()
        if (!waitForGone(By.res("card-title").text(title), 20_000)) fail("The card $title never left\n${dump()}")
        requireVisible(By.res("crew-scene"), "The scene comes back")
    }

    private fun waitUntil(timeout: Long = WAIT_MS, fact: () -> Boolean): Boolean {
        val deadline = SystemClock.uptimeMillis() + timeout
        while (SystemClock.uptimeMillis() < deadline) {
            if (runCatching(fact).getOrDefault(false)) return true
            SystemClock.sleep(200)
        }
        return false
    }
}
