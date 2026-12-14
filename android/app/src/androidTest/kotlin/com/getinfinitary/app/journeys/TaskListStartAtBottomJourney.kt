package com.getinfinitary.app.journeys

import androidx.test.ext.junit.runners.AndroidJUnit4
import org.junit.Test
import org.junit.runner.RunWith

/**
 * The `task-updates-bottom` part (scripts/android-test-plan.ts), what the iPhone's `testTaskListStartAtBottom` checks:
 * with Backlog open on 60 tasks, the list paged to its end and the last Backlog row's Start pressed there, the list
 * still draws rows once the started task has moved to Working.
 *
 * Data: 3 Working, 60 startable Backlog and 3 Done tasks in the test home. Completion: rows show after the Start.
 */
@RunWith(AndroidJUnit4::class)
class TaskListStartAtBottomJourney : TaskListJourney() {
    @Test fun startAtTheBottom() {
        updateTheList("N0", working = 3, backlog = 60, done = 3, target = "b-59", openBacklog = true)
    }
}
