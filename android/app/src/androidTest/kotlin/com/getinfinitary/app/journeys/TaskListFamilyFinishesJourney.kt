package com.getinfinitary.app.journeys

import androidx.test.ext.junit.runners.AndroidJUnit4
import org.junit.Test
import org.junit.runner.RunWith

/**
 * The `task-updates-finish` part (scripts/android-test-plan.ts), what the iPhone's `testTaskListFamilyFinishes` checks:
 * with the list at its end below a 31-task family in Working, the family's only running part finishes, so the family
 * leaves Working for folded Backlog; the shrunk list still draws rows, shows folded Backlog, and opening it shows its
 * first row with its header still in view.
 *
 * Data: 20 Working tasks, a 31-task family with one running part, 1 Backlog and 3 Done tasks. Completion: rows show
 * after the shrink, and Backlog opens in place.
 */
@RunWith(AndroidJUnit4::class)
class TaskListFamilyFinishesJourney : TaskListJourney() {
    @Test fun familyFinishes() {
        updateTheList(
            "F1", working = 20, backlog = 1, done = 3, family = 30, running = true,
            target = "c-29", operation = "done", openAfterShrink = true,
        )
    }
}
