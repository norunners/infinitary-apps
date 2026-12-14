package com.getinfinitary.app.journeys

import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.uiautomator.By
import com.getinfinitary.kit.PhoneMessages
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Assert.fail
import org.junit.Test
import org.junit.runner.RunWith

/**
 * The `take-over` part (scripts/android-test-plan.ts), what the iPhone's `testTakeOverFromThePhone` checks: with the
 * home out of reach, Your computer lists the computer that keeps a copy with what Take over rests on there, and Take
 * over, confirmed with the screen lock, takes over there; the phone then follows the home at number 2 with no new code,
 * and refuses number 1 coming back and a second home at number 2.
 *
 * Data: the test home's real record, copied to a computer that keeps a copy beside it (tests/helpers/phoneTakeOver.ts),
 * whose link for phones, copy and takeover are the core's own; the runner forwards its port once it starts. Completion:
 * the phone is in reach at number 2, then out of reach after two attempts at each home it refuses.
 */
@RunWith(AndroidJUnit4::class)
class TakeOverJourney : SecretsJourney() {
    @Test fun takeOverFromThePhone() {
        setScreenLock()
        launchFresh()
        join()
        cardTitle("Your phone is reading your Mac")
        val standby = home("standby-start").getJSONObject("standby")
        val id = standby.getString("deviceId")
        // The welcome's list reaches a phone already joined through the home's routes.
        home("standby-home-stops")
        val lost = requireVisible(
            By.res("reach-line").hasDescendant(By.textStartsWith(PhoneMessages.`phoneReachOutOfReach`())),
            "the reach line saying out of reach", OUT_OF_REACH_MS,
        )
        lost.click()
        // A drag while the sheet still slides in ends its opening, and it settles closed; it drags once the sheet stands.
        requireVisible(By.res("add-computer"), "the Your computer sheet", 20_000)
        device.waitForIdle()
        // That computer's own word that it lost the home too. On a short screen the sheet opens part way with the
        // computers that keep a copy below its fold, and a drag up the sheet pulls it up, then scrolls it, as a person's.
        val word = By.res("standby-$id").hasDescendant(By.text("It cannot reach Test Mac mini either."))
        eventually("Never showed: the computer that keeps a copy, with its word on the home", 20_000) {
            exists(word).also { if (!it) pullSheetUp() }
        }
        val button = By.res("take-over-$id")
        eventually("Take over never took a press", 20_000) {
            (device.findObject(button)?.isEnabled == true).also { if (!it) pullSheetUp() }
        }
        // The sheet opens part way, with Take over below its fold; pulled up, the sheet shows the whole row and button.
        eventually("Take over never came whole into view", 20_000) {
            val shown = device.findObject(button)?.visibleBounds
            val dp = instrumentation.targetContext.resources.displayMetrics.density
            // A button is at least 36 dp tall, and the gesture bar takes about the bottom 48 dp of the screen.
            (shown != null && shown.height() >= 36 * dp && shown.bottom < device.displayHeight - 48 * dp).also { whole ->
                if (!whole) pullSheetUp()
            }
        }
        // And when its copy is from, on the row Take over sits in.
        assertTrue(dump(), device.findObject(By.res("standby-$id")).hasObject(By.textStartsWith("Its copy is from")))
        picture("take-over-offer")

        val connected = readings().optInt("connections")
        tap(button)
        requireVisible(By.res("confirm-take-over"), "the question before taking over")
        picture("take-over-confirm")
        tap(By.res("confirm-take-over"))
        answerScreenLock()
        if (exists(By.res("confirm-take-over"))) fail("The question stayed\n${dump()}")
        // The computer that took over answers at the home's own key with number 2, which the phone follows. The phone must
        // have heard number 2 before the old home comes back below, or it would rightly take number 1 as its home; the
        // sheet hides the reach line, so the home's own count of the phone coming in reach says when.
        eventually("The phone never came in reach at the home that took over", 60_000) { readings().optInt("connections") > connected }
        val after = home("standby-state", method = "GET")
        assertEquals("$after", 2, after.getInt("homeNumber"))
        assertTrue("$after", after.optString("takeOver").isNotEmpty() && !after.isNull("takeOver"))
        // The pull up left the sheet's top rows scrolled out of view above Take over. The Take over row leaves only once
        // the phone has caught up at the home that took over, which shrinks the sheet and scrolls those rows back, so the
        // sheet's own row saying Live is the phone in reach there and the sheet done changing.
        val live = By.res("computer-row").hasDescendant(By.text(PhoneMessages.`phoneReachLive`()))
        requireVisible(live, "the Your computer sheet saying Live at the home that took over", REACH_MS)
        // Back lowers a sheet pulled all the way up to its half height first, and closes it from there. The sheet's
        // window covers the workspace's, whose controls UiAutomator then cannot read, so only the workspace's own button
        // showing again says the sheet closed: a row of the sheet can be out of view while the sheet is open.
        val workspace = By.res("settings-button")
        back()
        if (waitFor(workspace, 5_000) == null) back()
        if (waitFor(workspace, 5_000) == null) fail("The Your computer sheet stayed open\n${dump()}")
        if (!waitForGone(By.res("reach-line"), 20_000)) fail("The reach line stayed at the home that took over\n${dump()}")
        cardTitle("Your phone is reading your Mac")
        picture("took-over-live")

        // The home the takeover left behind comes back with number 1, then a second home with number 2: each is refused
        // through two of the phone's own attempts, counted at the home, never by a clock. A refused home is never heard,
        // so the phone goes out of reach.
        for (command in listOf("standby-old-home", "standby-second-home")) {
            val before = readings().optInt("homeAttempts")
            home(command)
            eventually("$command: the phone never tried twice", 60_000) { readings().optInt("homeAttempts") >= before + 2 }
            requireVisible(By.res("reach-line"), "$command: the phone took a home it must refuse", 40_000)
        }
        picture("refused-homes")
    }

    /**
     * One drag up from a row inside the sheet, which raises a sheet opened part way and scrolls one already raised. It
     * starts on the sheet itself, since a drag that starts above it moves nothing, and above the gesture bar's bottom
     * 48 dp, where a drag up opens the system's recent apps instead.
     */
    private fun pullSheetUp() {
        val from = listOf("take-over", "computer-row", "add-computer").firstNotNullOfOrNull { device.findObject(By.res(it))?.visibleBounds } ?: return
        val dp = instrumentation.targetContext.resources.displayMetrics.density
        val y = minOf(from.centerY(), device.displayHeight - (96 * dp).toInt())
        device.drag(from.centerX(), y, from.centerX(), (y - device.displayHeight / 2).coerceAtLeast(device.displayHeight / 8), 30)
        device.waitForIdle()
    }
}
