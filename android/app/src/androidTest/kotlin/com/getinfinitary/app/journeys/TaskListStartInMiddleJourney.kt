package com.getinfinitary.app.journeys

import androidx.test.ext.junit.runners.AndroidJUnit4
import org.junit.Test
import org.junit.runner.RunWith

/**
 * The `task-updates-middle` part (scripts/android-test-plan.ts), what the iPhone's `testTaskListStartInMiddle` checks:
 * with Backlog open on 60 tasks and the list paged to its middle row, that row's Start pressed there leaves the list
 * still drawing rows, the folded Done group below it.
 *
 * Data: 3 Working, 60 startable Backlog and 3 Done tasks in the test home. Completion: rows show after the Start.
 */
@RunWith(AndroidJUnit4::class)
class TaskListStartInMiddleJourney : TaskListJourney() {
    @Test fun startInTheMiddle() {
        updateTheList(
            "M0", working = 3, backlog = 60, done = 3,
            target = "b-30", openBacklog = true, scrollToEnd = false,
        )
    }
}
