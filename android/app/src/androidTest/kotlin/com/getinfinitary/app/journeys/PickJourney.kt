package com.getinfinitary.app.journeys

import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.uiautomator.By
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import java.util.regex.Pattern

/**
 * The `pick` part (scripts/android-test-plan.ts), what the iPhone's `testMenuPickSurvivesAWorkspaceRedraw` checks:
 * a quick pick on the card pager lands even while the workspace redraws inside it, so every pick shows its card's
 * heading and keeps it. Android's pager picks with its chevrons, and the redraws are the computer's own: the merge
 * card arrives as a card, its revision and a thread line, and each card the pick shows is marked seen, which comes
 * back as another card push while the row turns.
 *
 * Data: the joined home's first card and the merge card. Completion: each pick shows the card it named, and the
 * card stays shown once the computer's seen mark has redrawn the row.
 */
@RunWith(AndroidJUnit4::class)
class PickJourney : Journey() {
    @Test fun pickSurvivesAWorkspaceRedraw() {
        launchFresh()
        join()
        val first = "Your phone is reading your Mac"
        cardTitle(first)
        val merge = home("merge-card").getString("title")
        // The pager shows once the merge card is on the stage; the press goes at once, while the revision and the
        // thread line that followed the card may still be redrawing the row.
        requireVisible(By.res("card-pager"), "the pager the merge card's arrival brings")
        // Two picks, each of the card not shown, so every pick that lands changes the heading and the pager's place.
        for ((round, title) in listOf(merge, first).withIndex()) {
            val before = place()
            requireVisible(By.res("card-pager"), "the pager").children.filter { it.isClickable }.last().click()
            requireVisible(By.res("card-title").text(title), "pick ${round + 1} showing $title")
            home("seen-wait", body = title)
            device.waitForIdle()
            requireVisible(By.res("card-title").text(title), "$title, still shown after its seen mark redrew the row", 2_000)
            val after = place()
            assertTrue("Pick ${round + 1} left the pager at $after, where it was before\n${dump()}", after != null && after != before)
        }
        picture("picks-landed")
    }

    /** The pager's "N of 2", read fresh. */
    private fun place(): String? =
        runCatching { waitFor(By.res("card-pager"), 2_000)?.findObject(By.text(Pattern.compile("\\d of 2")))?.text }.getOrNull()
}
