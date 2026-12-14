package com.getinfinitary.app.journeys

import android.os.SystemClock
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.uiautomator.By
import org.junit.Assert.assertEquals
import org.junit.Assert.fail
import org.junit.Test
import org.junit.runner.RunWith

/**
 * The `cards-reads` part (scripts/android-test-plan.ts), what the iPhone's `testCardLiveReads` checks for INF-5531 piece
 * 2, the captain: "plan how we allow the same access for cards. we should not invent a new interface, but through the
 * same interface first mate, settings and custom panels already all use", and on closed cards: "Only while the card is
 * open. Past cards keep what the author wrote, but a closed card stops updating."
 *
 * Data: the test home's real core (tests/helpers/phoneCardReads.ts) puts up crewmates' cards declaring the board and the
 * record's tasks view; each card's own script reads the record's task count, the board, a read it did not declare and a
 * view it did not declare, and the home adds tasks to the record. Completion: the card draws the record's count and a
 * live board, refuses the undeclared read and view, and redraws when a task is added; a card ended while its body waits
 * beside the shown one, and the shown card once ended, each hear why their count stopped and keep the count they drew
 * while the record grows; and the first card, put away and brought back as a past card, shows its author's words with no
 * live value.
 */
@RunWith(AndroidJUnit4::class)
class CardsReadsJourney : CardBodyJourney() {
    @Test fun readsLiveValuesOnlyWhileTheCardIsOpen() {
        launchFresh()
        join()
        val fixture = home("live-card")
        val title = fixture.getString("title")
        val first = fixture.getInt("count")
        cardTitle(title)
        waitForShownBodyRevealed()

        // The declared reads answer through the computer; the undeclared read and view are refused.
        line("count: $first", 30_000)
        line("board: live", 20_000)
        line("undeclared: read_not_declared", 20_000)
        line("view: sql_view_not_declared", 20_000)
        line("stopped: open", 0)
        picture("0-live-card")

        // A task added on the computer redraws the count without the card being opened again.
        val added = home("live-card-add-task").getInt("count")
        assertEquals("The home added one task", first + 1, added)
        line("count: $added", 30_000)
        picture("1-live-card-redrawn")

        // A second crewmate's live card draws its count, then waits beside the first card with its body kept loaded.
        val besideFixture = home("live-card-beside")
        val beside = besideFixture.getString("title")
        // Its crewmate's task joins the record, so both cards count it.
        val both = besideFixture.getInt("count")
        assertEquals("The second card's task joined the record", added + 1, both)
        showCard(beside)
        waitForShownBodyRevealed()
        line("count: $both", 30_000)
        line("stopped: open", 0)
        showCard(title)
        waitForShownBodyRevealed()
        line("count: $both", 30_000)
        // Its crewmate ends it there; the next task moves the shown card's count, so the computer's push reached the phone.
        home("live-card-beside-end")
        val next = home("live-card-add-task").getInt("count")
        assertEquals("The home added one task", both + 1, next)
        line("count: $next", 30_000)
        // Shown again, the ended neighbour heard why its count stopped and kept the count it drew before the task.
        showCard(beside)
        waitForShownBodyRevealed()
        line("stopped: read_not_declared", 10_000)
        line("count: $both", 0)
        noLine("count: $next", "A card ended beside the shown one stops updating")
        picture("2-ended-beside-kept")
        showCard(title)
        waitForShownBodyRevealed()

        // Ended by its crewmate while shown, the card's count read ends and the body keeps what it drew.
        home("live-card-end")
        line("stopped: read_not_declared", 30_000)
        val laterFixture = home("live-card-add-task")
        val later = laterFixture.getInt("count")
        val laterTask = laterFixture.getString("taskId")
        assertEquals("The home added one more task", next + 1, later)
        // The board's push and the count's read ride the same computer pushes, so a phone that holds the new task on Tasks
        // would have moved a live count too.
        tab("tasks")
        requireVisible(By.res("task-$laterTask"), "the task added last on Tasks", 30_000)
        tab("home")
        showCard(title)
        waitForShownBodyRevealed()
        line("count: $next", 10_000)
        noLine("count: $later", "An ended card stops updating")
        picture("3-ended-card-kept")

        // Put away and brought back as a past card, it shows its author's words: no read draws a value there.
        home("live-card-past")
        requireVisible(By.res("card-kind").text("Past"), "the past card's mark", 10_000)
        cardTitle(title)
        waitForShownBodyRevealed()
        // Its count read is refused as the body mounts, and the script writes why.
        line("stopped: read_not_declared", 20_000)
        line("count: waiting", 0)
        line("board: waiting", 0)
        noLine("count: $later", "A past card reads nothing live")
        picture("4-past-card-as-written")
    }

    private fun shows(words: String): Boolean = bodyTexts().contains(words)

    /** Waits up to `timeout` for the shown body to draw this line, as the iPhone reads its body's static texts. */
    private fun line(words: String, timeout: Long) {
        val deadline = SystemClock.uptimeMillis() + timeout
        while (!shows(words)) {
            if (SystemClock.uptimeMillis() >= deadline) fail("The shown card's body never drew \"$words\"\n${dump()}")
            SystemClock.sleep(200)
        }
    }

    private fun noLine(words: String, why: String) {
        if (shows(words)) fail("$why\n${dump()}")
    }
}
