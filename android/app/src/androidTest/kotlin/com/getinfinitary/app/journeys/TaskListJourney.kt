package com.getinfinitary.app.journeys

import android.graphics.Point
import android.graphics.Rect
import android.os.SystemClock
import androidx.test.uiautomator.By
import androidx.test.uiautomator.BySelector
import androidx.test.uiautomator.Direction
import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.fail
import java.util.regex.Pattern

/**
 * What the iPhone's task-list parts share (`PhoneJourney+TaskUpdates.swift`, issue #46): a scrolled Tasks list must
 * still draw rows when a Start or a family update moves work between groups. The test home owns the tasks and sends
 * their updates as a computer does (`task-list-seed` and `task-list-op`, tests/helpers/phoneTaskFixtures.ts), and each
 * part sizes the board as its iPhone part does. Only the `task-updates-*` parts read this file
 * (scripts/android-test-plan.ts, their `owns`).
 *
 * Android's list sits under the top bar rather than behind it, so the list's own bounds are the viewport where the
 * iPhone leaves out the bar's 110 points.
 */
abstract class TaskListJourney : Journey() {
    private val density get() = instrumentation.targetContext.resources.displayMetrics.density

    protected fun dp(value: Int): Int = (value * density).toInt()

    /** Joined, with the stage emptied, on Tasks: where every task-list part begins, as the iPhone's `launchJoined`. */
    protected fun openTasks() {
        launchFresh()
        join()
        cardTitle("Your phone is reading your Mac")
        home("empty-cards")
        tab("tasks")
    }

    protected fun seed(
        prefix: String, working: Int = 0, backlog: Int = 0, done: Int = 0, family: Int = 0, running: Boolean = false,
        startable: Boolean = false,
    ) {
        val board = JSONObject().put("prefix", prefix).put("working", working).put("backlog", backlog).put("done", done)
            .put("startable", startable).put("family", family).put("familyRunning", running)
        home("task-list-seed", body = board.toString())
    }

    /** A seeded task's row, by the id after `task-list-`, such as `N0-b-59`. */
    protected fun row(id: String): BySelector = By.res("task-task-list-$id")

    /** A group's header: `working`, `backlog` or `landed` (Done). */
    protected fun group(id: String): BySelector = By.res("group-$id")

    /** Fails with the screen's contents, as `requireVisible` does, when `holds` is false. */
    protected fun requireThat(holds: Boolean, why: String) {
        if (!holds) fail("$why\n${dump()}")
    }

    private fun viewport(): Rect? = runCatching { device.findObject(By.res("tasks-list"))?.visibleBounds }.getOrNull()

    private fun at(selector: BySelector): Rect? = runCatching { device.findObject(selector)?.visibleBounds }.getOrNull()

    /**
     * What the list draws: each node matching `names` with at least 8 dp inside the list, the iPhone's measure of a
     * drawn row, with what it says and where it sits. A header says its count and a row its state, so a reading changes
     * when an update lands even where the rows keep their places.
     */
    private fun drawn(names: Pattern = SEEDED_ROWS): List<Triple<String?, String?, Rect>> {
        val list = viewport() ?: return emptyList()
        return device.findObjects(By.res(names)).mapNotNull { node ->
            runCatching {
                val shown = Rect(node.visibleBounds)
                if (shown.intersect(list) && shown.height() >= dp(8)) Triple(node.resourceName, node.contentDescription, shown) else null
            }.getOrNull()
        }
    }

    /** On screen as the iPhone's `isHittable` reads it: at least half of the least row height, 44 dp, inside the list. */
    protected fun pressable(selector: BySelector): Boolean {
        val list = viewport() ?: return false
        val shown = at(selector) ?: return false
        return shown.intersect(list) && shown.height() >= dp(22)
    }

    protected fun top(selector: BySelector): Int? = at(selector)?.top

    protected fun waitUntil(timeout: Long, condition: () -> Boolean): Boolean {
        val deadline = SystemClock.uptimeMillis() + timeout
        while (true) {
            if (runCatching(condition).getOrDefault(false)) return true
            if (SystemClock.uptimeMillis() >= deadline) return false
            SystemClock.sleep(POLL_MS)
        }
    }

    /** Reads until the reading holds for `hold` milliseconds, as the iPhone's `waitForSteadyTarget` does. */
    protected fun <T> steady(what: String, hold: Long = STILL_MS, timeout: Long = 2 * WAIT_MS, read: () -> T): T {
        val deadline = SystemClock.uptimeMillis() + timeout
        var last = read()
        var since = SystemClock.uptimeMillis()
        while (SystemClock.uptimeMillis() < deadline) {
            SystemClock.sleep(POLL_MS)
            val now = read()
            if (now != last) {
                last = now
                since = SystemClock.uptimeMillis()
            } else if (SystemClock.uptimeMillis() - since >= hold) return now
        }
        fail("$what never held still: $last\n${dump()}")
        error("unreachable")
    }

    /**
     * Half the list's height, slowly, as the iPhone's slow swipe. The finger rests before it lifts, so the list stops
     * where the finger did rather than flinging on, and the next look reads where that drag left it.
     */
    protected fun drag(towardEnd: Boolean) {
        val list = viewport() ?: return
        val quarter = list.height() / 4
        val (from, to) = if (towardEnd) list.centerY() + quarter to list.centerY() - quarter else list.centerY() - quarter to list.centerY() + quarter
        device.swipe(arrayOf(Point(list.centerX(), from), Point(list.centerX(), to), Point(list.centerX(), to)), DRAG_STEPS)
        device.waitForIdle()
    }

    /** Three fast flings toward the list's end, the iPhone's three fast swipes up. */
    protected fun flingToEnd() = repeat(3) {
        runCatching { device.findObject(By.res("tasks-list"))?.fling(Direction.DOWN) }
        device.waitForIdle()
    }

    /** Where each drawn row and header sits, which only a scroll moves. */
    private fun places() = drawn(DRAWN).map { (name, _, shown) -> name to shown }

    /**
     * Pages toward the target until it shows whole, as the iPhone pages until its frame is inside the viewport.
     *
     * The iPhone pages toward the end until the target exists. Android's list can rest at its end once the seeded rows
     * arrive, with a middle target above it that 45 drags toward the end never reach, so a drag that leaves every row
     * where it was turns the paging round.
     */
    private fun bringIntoView(target: BySelector) {
        var towardEnd = true
        repeat(MOST_DRAGS) {
            val list = viewport()
            val shown = at(target)
            if (list != null && shown != null && shown.top > list.top && shown.bottom < list.bottom) return
            if (list != null && shown != null) towardEnd = shown.top > list.top
            val before = places()
            drag(towardEnd)
            if (shown == null && places() == before) towardEnd = !towardEnd
        }
    }

    /** The iPhone's `taskListRead`: a reading that shows no seeded row is a blank list. */
    private fun read(name: String, blanks: MutableList<String>) {
        if (drawn().isEmpty()) blanks += name
    }

    /**
     * The iPhone's `taskListUpdate`: with Backlog open or folded as asked, a board of this size, the list paged to the
     * target row and, unless `scrollToEnd` is false, on to its end, then the update: the home's `operation` on the
     * family's first part, or the target row's own Start. The list must still draw rows once the update has landed and
     * the list rests; `openAfterShrink` then opens folded Backlog where the shrink left the list.
     */
    protected fun updateTheList(
        name: String, working: Int, backlog: Int, done: Int = 0, family: Int = 0, running: Boolean = false,
        target: String, openBacklog: Boolean = false, operation: String? = null, scrollToEnd: Boolean = true,
        openAfterShrink: Boolean = false,
    ) {
        openTasks()
        val blanks = mutableListOf<String>()
        seed("${name}x", backlog = 1)
        val header = group("backlog")
        requireVisible(header, "the Backlog header", 20_000)
        val probe = row("${name}x-b-0")
        val expanded = waitFor(probe, 3_000) != null
        if (expanded != openBacklog) tap(header)
        if (openBacklog) requireVisible(probe, "Backlog open before the board grows")
        else requireThat(waitForGone(probe), "Backlog folded before the board grows")
        seed(name, working = working, backlog = backlog, done = done, family = family, running = running, startable = true)
        val targetRow = row("$name-$target")
        bringIntoView(targetRow)
        requireThat(pressable(targetRow), "$name: the target row must be on screen before its update")
        if (scrollToEnd) flingToEnd()
        if (!scrollToEnd && operation != null) {
            requireThat(!pressable(group("landed")), "The shrink case must start away from the list's end")
        }
        read("$name-before", blanks)
        val before = drawn(DRAWN)
        if (operation != null) {
            home("task-list-op", body = JSONObject().put("ids", JSONArray().put("task-list-$name-c-0")).put("op", operation).toString())
        } else {
            steady("the target row") { at(targetRow) }
            tap(By.res("row-start-task-list-$name-$target"))
        }
        // The persistent blank issue #46 reported, not a frame between two layouts: the reading waits for the update to
        // reach the list, then for the list to rest.
        requireThat(waitUntil(UPDATE_MS) { drawn(DRAWN) != before }, "$name: the list never showed the update")
        steady("the list after the update", hold = REST_MS) { drawn(DRAWN) }
        read("$name-after", blanks)
        if (openAfterShrink) {
            requireThat(pressable(header), "The corrected viewport must show folded Backlog")
            tap(header)
            // A row drawn under the header is Backlog's first: folded, only the Done header followed it.
            val opened = waitUntil(20_000) {
                val under = at(header)?.bottom ?: return@waitUntil false
                drawn(ANY_ROW).any { (_, _, shown) -> shown.top >= under - dp(1) }
            }
            requireThat(opened, "Opening Backlog must show its first row")
            requireThat(pressable(header), "Opening Backlog after a correction must keep its header in view")
        }
        requireThat(blanks.isEmpty(), "The list showed no task row after an update: $blanks")
    }

    companion object {
        private val SEEDED_ROWS: Pattern = Pattern.compile("task-task-list-.+")
        private val ANY_ROW: Pattern = Pattern.compile("task-.+")
        private val DRAWN: Pattern = Pattern.compile("(task|group)-.+")
        /** The iPhone's 45 swipes. */
        const val MOST_DRAGS = 45
        /** Each leg of a drag, 5 ms a step: about 200 ms to move and 200 ms resting before the lift. */
        private const val DRAG_STEPS = 40
        private const val POLL_MS = 250L
        private const val STILL_MS = 1_000L
        /** The iPhone reads 4 seconds after the update; a list that holds still for 2 of them has settled. */
        private const val REST_MS = 2_000L
        private const val UPDATE_MS = 20_000L
    }
}
