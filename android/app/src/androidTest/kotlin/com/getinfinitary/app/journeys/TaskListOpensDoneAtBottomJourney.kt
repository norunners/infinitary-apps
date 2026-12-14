package com.getinfinitary.app.journeys

import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.uiautomator.By
import org.junit.Test
import org.junit.runner.RunWith
import java.util.regex.Pattern

/**
 * The `task-updates-open-done` part (scripts/android-test-plan.ts), what the iPhone's `testTaskListOpensDoneAtBottom`
 * checks: with Backlog open on 60 tasks and the list paged to its end, opening folded Done loads its rows and keeps the
 * Done header in view rather than following its oldest rows.
 *
 * Data: 3 Working, 60 Backlog and 30 Done tasks in the test home. Completion: Done opens with its header in view.
 */
@RunWith(AndroidJUnit4::class)
class TaskListOpensDoneAtBottomJourney : TaskListJourney() {
    @Test fun opensDoneAtTheBottom() {
        openTasks()
        seed("D0", working = 3, backlog = 60, done = 30)
        val backlog = group("backlog")
        // Backlog already lists the home's own task before the seed; the seeded Working rows show the board arrived.
        requireVisible(row("D0-w-2"), "the seeded Working rows", 20_000)
        requireVisible(backlog, "the Backlog header", 20_000)
        tap(backlog)
        requireVisible(row("D0-b-0"), "Backlog must be open before scrolling its long list")
        val done = group("landed")
        var drags = 0
        while (!pressable(done) && drags++ < MOST_DRAGS) drag(towardEnd = true)
        flingToEnd()
        requireThat(pressable(done), "Done must be visible at the bottom before opening it")
        tap(done)
        requireVisible(By.res(Pattern.compile("task-task-list-D0-d-.+")), "Opening Done must load its rows", 20_000)
        requireThat(pressable(done), "Opening Done must keep its header in view, not follow its oldest rows")
    }
}
