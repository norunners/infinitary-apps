package com.getinfinitary.app.journeys

import androidx.test.ext.junit.runners.AndroidJUnit4
import org.junit.Test
import org.junit.runner.RunWith

/**
 * The `task-updates-start` part (scripts/android-test-plan.ts), what the iPhone's `testTaskListFamilyStarts` checks:
 * with Backlog open and the list at its end below a 31-task family there, starting one part moves the whole family out
 * of Backlog to Working, and the list still draws rows.
 *
 * Data: 3 Working, 30 startable Backlog and 3 Done tasks and a 31-task family in Backlog. Completion: rows show after
 * the family moves.
 */
@RunWith(AndroidJUnit4::class)
class TaskListFamilyStartsJourney : TaskListJourney() {
    @Test fun familyStarts() {
        updateTheList(
            "F3", working = 3, backlog = 30, done = 3, family = 30,
            target = "b-29", openBacklog = true, operation = "start",
        )
    }
}
