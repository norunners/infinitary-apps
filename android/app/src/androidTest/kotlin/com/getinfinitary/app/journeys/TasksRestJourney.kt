package com.getinfinitary.app.journeys

import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.uiautomator.By
import androidx.test.uiautomator.BySelector
import androidx.test.uiautomator.Direction
import androidx.test.uiautomator.UiObject2
import org.junit.Assert.fail
import org.junit.Test
import org.junit.runner.RunWith

/**
 * The `tasks-rest` part (scripts/android-test-plan.ts), what the iPhone's `testTasksRestAtWorkingsEnd` checks: started work
 * only someone outside can move lists last in Working under Waiting on others, and the captain's own put-off under Put
 * off by you, as on the Mac (INF-7344, the captain: "waits on a clock should count. my own put off should not").
 *
 * Data: three started tasks (tests/helpers/phoneTasksRest.ts), one the crew still moves, one waiting on a caterer its
 * crewmate declared outside, one the captain put off until their word; the moving task is high, the caterer's low and the
 * put-off one urgent, so each row's spoken label ends naming its priority.
 * Completion: Tasks lists the moving task, then the Waiting on others sub-line over the caterer's task, then the Put off
 * by you sub-line over the put-off task, each row naming its priority.
 */
@RunWith(AndroidJUnit4::class)
class TasksRestJourney : Journey() {
    @Test fun listsRestingWorkLastInWorking() {
        launchFresh()
        join()
        val fixture = home("tasks-rest-fixture")
        val words = fixture.getJSONObject("words")
        val counted = By.res("task-${fixture.getString("counted")}")
        val others = By.res("task-${fixture.getString("others")}")
        val you = By.res("task-${fixture.getString("you")}")
        val othersLine = By.res("subline-others")
        val youLine = By.res("subline-you")

        tab("tasks")
        requireVisible(By.res("tasks-list"), "the task list")
        reveal(you)
        for ((selector, what) in listOf(counted to "the moving task", othersLine to "Waiting on others", others to "the caterer's task",
            youLine to "Put off by you", you to "the put-off task")) {
            requireVisible(selector, "$what lists in Working\n$fixture", 20_000)
        }
        // Android draws a sub-line in capitals, so its words are compared without case.
        for ((selector, word) in listOf(othersLine to "others", youLine to "you")) {
            val shown = requireVisible(selector, "the $word sub-line").text
            if (!shown.equals(words.getString(word), ignoreCase = true)) fail("The $word sub-line reads \"${words.getString(word)}\", not \"$shown\"\n${dump()}")
        }
        val order = listOf(counted, othersLine, others, youLine, you).map { requireVisible(it).visibleBounds.top }
        if (order != order.sorted()) fail("The moving task, then each sub-line over its task: $order\n${dump()}")
        picture("tasks-rest")

        // The approved priority plan: each row names its priority as the Mac's row does.
        for ((selector, level) in listOf(counted to "high", others to "low", you to "urgent")) {
            val label = spoken(requireVisible(selector, "the $level task")).orEmpty()
            if (!label.endsWith(", " + words.getString(level))) fail("\"$label\" names $level\n${dump()}")
        }
    }

    /** The row's spoken label, which the Android row carries on a node inside the tagged one. */
    private fun spoken(node: UiObject2): String? =
        node.contentDescription?.takeIf { it.isNotEmpty() } ?: node.children.firstNotNullOfOrNull(::spoken)

    /** Scrolls the list until `selector` shows, as the iPhone's `revealForProbe` does. */
    private fun reveal(selector: BySelector) {
        repeat(4) {
            if (exists(selector)) return
            waitFor(By.res("tasks-list"))?.scroll(Direction.DOWN, 0.6f)
            device.waitForIdle()
        }
    }
}
