package com.getinfinitary.app.journeys

import android.os.SystemClock
import android.view.KeyEvent
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.uiautomator.By
import androidx.test.uiautomator.BySelector
import androidx.test.uiautomator.Direction
import androidx.test.uiautomator.UiObject2
import com.getinfinitary.kit.PhoneMessages
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.fail
import org.junit.Test
import org.junit.runner.RunWith
import java.util.regex.Pattern

/**
 * The `project-filter` part (scripts/android-test-plan.ts), what the iPhone's `testProjectFilter` checks: a pick in the
 * Filter sheet narrows Tasks, its tag row and Activity to north-pier and shows the focus row on every tab, counting the
 * one task waiting elsewhere, whose pill opens the sheet again on the checked row; a message sent then carries the
 * project; a relaunch keeps the focus; after the ×, a message carries none and a relaunch keeps every project shown;
 * Ctrl-Shift-P opens the sheet on the checked row, the arrows and Enter pick, and Escape closes it with no pick.
 *
 * Data: three projects (tests/helpers/phoneProjectFilter.ts), each with its tasks, a tag and an Activity line, and one
 * task in south-pier waiting on the captain.
 * Completion: the focus narrows every tab, travels with a message and a relaunch, and the keys pick as the taps do.
 * The iPhone's Panels tab (a later phase here) and its crewmate light on Home, which the Android scene publishes no node
 * for, are not checked.
 */
@RunWith(AndroidJUnit4::class)
class ProjectFilterJourney : Journey() {
    // Facts no later step stands on are gathered and failed together at the end, as XCTest goes on past a failed
    // XCTAssert, so one run shows every fact the app misses.
    private val problems = mutableListOf<String>()

    @Test fun narrowsEveryTabToOneProject() {
        try {
            checkFilter()
        } catch (stop: Throwable) {
            if (problems.isEmpty()) throw stop
            val said = if (stop is AssertionError) stop.message else stop.toString()
            throw AssertionError("$said\n\nFound before it:\n${problems.joinToString("\n\n")}", stop)
        }
        if (problems.isNotEmpty()) fail(problems.joinToString("\n\n"))
    }

    private fun checkFilter() {
        launchFresh()
        join()
        val fixture = home("project-filter-fixture")
        val projects = fixture.getJSONArray("projects")
        assertEquals("$fixture", 3, projects.length())
        fun field(index: Int, name: String): String = projects.getJSONObject(index).getString(name)
        val north = field(0, "id")
        val northName = field(0, "name")
        val messages = fixture.getJSONObject("messages")

        requireVisible(By.res("project-filter"), "Two projects or more: Filter shows", 20_000)
        requireAbsent(By.res("focus-row"), "All projects: no focus row")
        picture("1-all-projects")

        // A pick applies at once and closes the sheet. A small screen shows the sheet's first rows alone, so the rows
        // are read down the sheet, and the sheet opens again at its top for the pick.
        tap(By.res("project-filter"))
        val row = By.res("filter-$north")
        expect(isChecked(By.res("filter-all")), "All projects is the checked row")
        picture("2-filter-sheet")
        for (index in 0..2) sheetRow(By.res("filter-${field(index, "id")}"), "the Filter sheet's ${field(index, "name")} row")
        closeByBack()
        tap(By.res("project-filter"))
        sheetRow(row, "the Filter sheet's $northName row").click()
        requireGone(row, "A pick closes the sheet")
        focused(northName, 1)
        picture("3-home-focused")

        narrowed()
        tab("activity")
        // Activity can word a report's line around its words, so each line is found inside its row's words.
        requireVisible(By.res("activity-text").textContains(field(0, "line")), "north-pier's Activity line")
        for (index in 1..2) requireAbsent(By.res("activity-text").textContains(field(index, "line")), "Another project's line leaves")
        requireVisible(By.res("focus-row"), "The focus row shows on every tab")
        picture("5-activity-focused")
        // The pill opens Filter on the focused project's checked row.
        pill(northName).click()
        requireVisible(By.res("filter-sheet"), "The pill opens Filter")
        expect(sheetRow(row, "the Filter sheet's $northName row").let { it.isChecked || it.isSelected }, "The focused project is the checked row")
        closeByBack()

        // A message written while focused carries the project.
        tab("home")
        val message = send(messages.getString("focused"), "project-filter-sent")
        expect(message.optString("focusedProjectId") == north, "The message carries the phone's project: $message")

        // Kept on the phone for this computer through a relaunch.
        launch()
        reach()
        focused(northName, 1)

        // The × shows every project.
        tap(By.res("focus-clear"))
        requireGone(By.res("focus-row"), "The × shows every project")
        tab("tasks")
        requireVisible(By.res("task-project-filter-spr-0"), "All projects lists south-pier's task")
        // At All projects a message carries no project, and a relaunch keeps every project shown.
        tab("home")
        val unfocused = send(messages.getString("all"), "project-filter-sent-all")
        expect(!unfocused.has("focusedProjectId"), "At All projects the message carries no project: $unfocused")
        launch()
        reach()
        requireVisible(By.res("project-filter"), "Filter shows after the relaunch", 20_000)
        requireAbsent(By.res("focus-row"), "No focus row after a relaunch at All projects")
        tab("tasks")
        requireVisible(By.res("task-project-filter-spr-0"), "Tasks lists every project after the relaunch")
        tab("home")

        // From the keyboard: Ctrl-Shift-P opens the sheet on the checked row, Escape closes it, and the arrows and Enter
        // pick. Every computer keeps its Scratch project beside the three seeded, so the rows the keys move through are
        // read from the open sheet, top to bottom, before Escape closes it: from All projects, the checked row, one Down
        // and Enter pick the first project listed. The keys start from a sheet opened afresh, which the reading's
        // scrolling has not moved.
        val all = By.res("filter-all")
        openFilterByKeys()
        val order = listed()
        if (order.size < 3) fail("Filter lists every project: $order\n${dump()}")
        press(KeyEvent.KEYCODE_ESCAPE)
        requireGone(all, "Escape closes Filter")
        requireAbsent(By.res("focus-row"), "Escape picks nothing")
        openFilterByKeys()
        press(KeyEvent.KEYCODE_DPAD_DOWN)
        press(KeyEvent.KEYCODE_ENTER)
        requireGone(all, "Enter picks and closes Filter")
        expect(focusedName()?.startsWith(order[0]) == true, "Down from All projects picks the first project listed, ${order[0]}")
        // All projects is also the first row, so the same keys with the first project checked tell the checked row from
        // the first: Down from it picks the second project listed.
        openFilterByKeys()
        press(KeyEvent.KEYCODE_DPAD_DOWN)
        press(KeyEvent.KEYCODE_ENTER)
        requireGone(all, "Enter picks and closes Filter")
        expect(focusedName()?.startsWith(order[1]) == true, "The sheet opens on the checked row, ${order[0]}, so Down picks ${order[1]}")
        tap(By.res("focus-clear"))
        requireGone(By.res("focus-row"), "The × shows every project")
    }

    /** The focus row under the bar names `name` and how many tasks wait on the captain in other projects. */
    private fun focused(name: String, elsewhere: Int) {
        pill(name)
        val waiting = requireVisible(By.res("focus-elsewhere"), "what waits elsewhere").text
        expect(waiting == PhoneMessages.`phoneFilterWaitingElsewhere`(elsewhere), "The focus row counts $elsewhere waiting elsewhere, not \"$waiting\"")
        requireVisible(By.res("focus-clear"), "the focus row's ×")
    }

    /** Tasks and its tag row hold north-pier's alone: its rows and tag, never another project's or the waiting task. */
    private fun narrowed() {
        tab("tasks")
        requireVisible(By.res("tasks-list"), "the task list")
        dismissNotice()
        requireAbsent(By.res("task-project-filter-spr-0"), "The task waiting in south-pier leaves")
        tap(By.res("tasks-search-open"))
        requireVisible(By.res("tasks-search"), "the search field")
        if (!waitUntil { tagChipNamed("pilings") }) fail("The tag row offers north-pier's tag\n${dump()}")
        expect(!tagChipNamed("lamps"), "The tag row leaves out south-pier's tag")
        expect(!tagChipNamed("tables"), "The tag row leaves out tide-tables' tag")
        // Words open every group, so a folded Backlog shows its rows; every title holds "the".
        requireVisible(By.res("tasks-search"), "the search field").text = "the"
        for (index in 0..1) requireVisible(By.res("task-project-filter-npr-$index"), "north-pier's task $index under the search")
        requireAbsent(By.res("task-project-filter-tid-0"), "tide-tables' task leaves")
        requireAbsent(By.res("task-project-filter-spr-0"), "south-pier's task leaves")
        picture("4-tasks-focused")
        tap(By.res("tasks-search-close"))
        requireGone(By.res("tasks-search"), "The search closes")
    }

    /**
     * A card that arrived while Tasks was shown floats its notice over the top of the list, where the search button
     * sits: a tap there opens the card on Home. A person swipes it away first, as it is dismissed by a swipe aside or up.
     */
    private fun dismissNotice() {
        val notice = waitFor(By.res("phone-notice"), 2_000) ?: return
        // A fling's few quick events can end before the drag passes the touch slop, which the app reads as a press. A
        // slow drag sideways, many small steps across the notice, always passes it and the 60 dp the app asks to dismiss.
        val bounds = notice.visibleBounds
        val y = bounds.centerY()
        val to = (bounds.centerX() - bounds.width()).coerceAtLeast(2)
        device.swipe(bounds.centerX(), y, to, y, SWIPE_STEPS)
        requireGone(By.res("phone-notice"), "A swipe aside dismisses the new card's notice")
    }

    /** Types `words` in the message box and sends them, returning the message as the computer received it (`heard`). */
    private fun send(words: String, heard: String): JSONObject {
        requireVisible(By.res("message-input"), "the message box").text = words
        tap(By.res("send-button"))
        return home(heard)
    }

    /** The pressable pill in the focus row, whose first words are the focused project's name. */
    private fun pill(name: String): UiObject2 {
        requireVisible(By.res("focus-row"), "the focus row", 20_000)
        return requireVisible(By.res("focus-row").hasDescendant(By.textStartsWith(name)), "the focus row naming $name")
            .findObject(By.textStartsWith(name))
    }

    private fun focusedName(): String? = waitFor(By.res("focus-row"))?.let { row -> textsOf(row).firstOrNull() }

    private fun openFilterByKeys() {
        press(KeyEvent.KEYCODE_P, KeyEvent.META_CTRL_ON or KeyEvent.META_CTRL_LEFT_ON or KeyEvent.META_SHIFT_ON or KeyEvent.META_SHIFT_LEFT_ON)
        requireVisible(By.res("filter-all"), "Ctrl-Shift-P opens Filter")
        device.waitForIdle()
    }

    /**
     * The project rows of the open sheet, top to bottom, each by the first words it shows: its name. The sheet is read
     * down as a person scrolls it, since a small screen shows its first rows alone. A swipe that does not carry a
     * half-open sheet far or fast enough lets it settle back where it stood, so the end is two swipes in a row that show
     * no new row.
     */
    private fun listed(): List<String> {
        val rows = LinkedHashMap<String, String>()
        var still = 0
        repeat(SHEET_SCROLLS) {
            val before = rows.size
            device.findObjects(By.res(Pattern.compile("filter-(?!all$|sheet$).+"))).sortedBy { it.visibleBounds.top }.forEach { row ->
                textsOf(row).firstOrNull()?.let { rows.getOrPut(row.resourceName) { it } }
            }
            still = if (it > 0 && rows.size == before) still + 1 else 0
            if (still == 2) return rows.values.toList()
            scrollSheet()
        }
        return rows.values.toList()
    }

    /**
     * A row of the open Filter sheet, scrolled to as a person scrolls down it. Only downward: a swipe down at the
     * sheet's top would drag the sheet closed.
     */
    private fun sheetRow(selector: BySelector, why: String): UiObject2 {
        repeat(SHEET_SCROLLS) {
            waitFor(selector, 1_000)?.let { return it }
            scrollSheet()
        }
        return requireVisible(selector, why)
    }

    /**
     * Moves the open Filter sheet a step down its rows, as a person's quick swipe up does: it first raises a half-open
     * sheet, then scrolls its rows. A fling, since Material's half-open sheet settles back after a drag that stops
     * short of halfway before it lets go, and UiAutomator's scroll is such a drag. The swipe starts a quarter of the
     * sheet above its bottom edge: from UiAutomator's default tenth, a small screen's sheet starts it in the system's
     * gesture strip, which sends the app to the launcher.
     */
    private fun scrollSheet() {
        waitFor(By.res("filter-sheet"), 1_000)?.apply { setGestureMarginPercentage(0.25f) }?.fling(Direction.DOWN)
    }

    /**
     * Closes the sheet with Back as a person does. Material's sheet, once raised past half, lowers to half on the first
     * Back and closes on the next; a sheet still open after the second is the failure.
     */
    private fun closeByBack() {
        back()
        if (!waitForGone(By.res("filter-sheet"), 3_000)) back()
        requireGone(By.res("filter-sheet"), "Back closes Filter")
    }

    private fun textsOf(node: UiObject2): List<String> = listOfNotNull(node.text?.takeIf { it.isNotEmpty() }) + node.children.flatMap(::textsOf)

    private fun tagChipNamed(name: String): Boolean =
        device.findObjects(By.res(Pattern.compile("tag-chip-.+"))).any { chip -> textsOf(chip).any { it.startsWith(name) } }

    /** A Filter row's check: Compose reports a selected radio row as checked. */
    private fun isChecked(selector: BySelector): Boolean = waitFor(selector)?.let { it.isChecked || it.isSelected } == true

    private fun press(key: Int, meta: Int = 0) {
        device.pressKeyCode(key, meta)
        device.waitForIdle()
    }

    private fun requireGone(selector: BySelector, why: String) {
        if (!waitForGone(selector)) fail("$why\n${dump()}")
    }

    private fun waitUntil(timeout: Long = WAIT_MS, fact: () -> Boolean): Boolean {
        val deadline = SystemClock.uptimeMillis() + timeout
        while (SystemClock.uptimeMillis() < deadline) {
            if (runCatching(fact).getOrDefault(false)) return true
            SystemClock.sleep(200)
        }
        return false
    }

    private fun expect(fact: Boolean, why: String) {
        if (!fact) problems += "$why\n${dump()}"
    }

    private companion object {
        const val SHEET_SCROLLS = 6
        const val SWIPE_STEPS = 40
    }
}
