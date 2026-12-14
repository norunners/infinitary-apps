package com.getinfinitary.app.journeys

import androidx.test.ext.junit.runners.AndroidJUnit4
import org.junit.Test
import org.junit.runner.RunWith

/**
 * The `task-updates-finish-short` part (scripts/android-test-plan.ts), what the iPhone's
 * `testTaskListFamilyFinishesToFit` checks: with the list at its end below a 21-task family in Working, the family's
 * running part finishes and what remains fits on screen, so the list draws rows and shows its first Working row and its
 * last group, Done, together.
 *
 * Data: 2 Working tasks, a 21-task family with one running part and 1 Backlog task. Completion: the remaining list fits
 * on screen after the shrink.
 */
@RunWith(AndroidJUnit4::class)
class TaskListFamilyFinishesToFitJourney : TaskListJourney() {
    @Test fun familyFinishesToFit() {
        updateTheList("F1S", working = 2, backlog = 1, family = 20, running = true, target = "c-19", operation = "done")
        requireThat(
            pressable(row("F1S-w-0")) && pressable(group("landed")),
            "The remaining Working rows and last group must fit together after the shrink",
        )
    }
}
