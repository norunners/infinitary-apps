package com.getinfinitary.app.journeys

import androidx.test.ext.junit.runners.AndroidJUnit4
import org.junit.Test
import org.junit.runner.RunWith

/**
 * The `task-updates-finish-middle` part (scripts/android-test-plan.ts), what the iPhone's
 * `testTaskListFamilyFinishesInMiddle` checks: the family-finish shrink with the list paged only to the family's middle
 * rows, away from the list's end, still leaves the list drawing rows.
 *
 * Data: 20 Working tasks, a 31-task family with one running part, 1 Backlog and 3 Done tasks. Completion: rows show
 * after the shrink.
 */
@RunWith(AndroidJUnit4::class)
class TaskListFamilyFinishesInMiddleJourney : TaskListJourney() {
    @Test fun familyFinishesInTheMiddle() {
        updateTheList(
            "F1M", working = 20, backlog = 1, done = 3, family = 30, running = true,
            target = "c-14", operation = "done", scrollToEnd = false,
        )
    }
}
