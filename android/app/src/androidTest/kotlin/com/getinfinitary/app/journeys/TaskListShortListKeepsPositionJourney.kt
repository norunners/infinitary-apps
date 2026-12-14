package com.getinfinitary.app.journeys

import androidx.test.ext.junit.runners.AndroidJUnit4
import org.junit.Test
import org.junit.runner.RunWith
import kotlin.math.abs

/**
 * The `task-updates-short` part (scripts/android-test-plan.ts), what the iPhone's `testTaskListShortListKeepsPosition`
 * checks: a short list that fits on screen with Backlog open keeps its first Working row in place when Backlog folds.
 *
 * Data: 2 Working and 2 Backlog tasks in the test home. Completion: the Working row stays within 1 dp of where it rested.
 */
@RunWith(AndroidJUnit4::class)
class TaskListShortListKeepsPositionJourney : TaskListJourney() {
    @Test fun shortListKeepsPosition() {
        openTasks()
        seed("S0", working = 2, backlog = 2)
        val backlog = group("backlog")
        requireVisible(row("S0-w-1"), "the seeded Working rows", 20_000)
        requireVisible(backlog, "the Backlog header", 20_000)
        tap(backlog)
        val last = row("S0-b-1")
        val working = row("S0-w-0")
        requireVisible(last, "the open Backlog's last row")
        requireThat(pressable(working) && pressable(last), "The open short list must fit on screen")
        val resting = steady("the Working row") { top(working) }
        requireThat(resting != null, "The Working row shows")
        tap(backlog)
        requireThat(waitForGone(last), "Backlog folds")
        val after = steady("the Working row after the fold") { top(working) }
        requireThat(
            after != null && abs(after - resting!!) <= dp(1),
            "Shrinking a fitting list must leave its Working row in place: it rested at $resting and is at $after",
        )
    }
}
