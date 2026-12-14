package com.getinfinitary.app.journeys

import android.graphics.Rect
import android.view.KeyEvent
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.uiautomator.By
import androidx.test.uiautomator.BySelector
import androidx.test.uiautomator.Direction
import org.json.JSONObject
import org.junit.Test
import org.junit.runner.RunWith
import kotlin.math.abs

/**
 * The `panels` part (scripts/android-test-plan.ts), what the iPhone's `testPanelsTab` checks (INF-3830 pieces 2 and 3,
 * INF-6295, INF-10410 and the Batches controls' plan): the computer's panels on a fourth tab, opened with Ctrl+4, each
 * drawn in a System WebView page under its title with no owner word on the captain's own.
 *
 * Data: the test home's real core serves the fixture panels (tests/fixtures/phone-panels: phone-tally, phone-shy,
 * phone-desk), their built files and the panel library this checkout builds, a runbook's panel, the app's own Automation
 * panel once a rule is saved and the Batches panel on a batched project.
 * Completion: the tab is absent with no panel; a library file the build did not make leaves the panel's place saying so
 * and none of its code runs; the panel draws, reads the board and the computer's music, follows a write, runs one press
 * exactly once, comes back to a computer that started again with a re-read, stays folded across a relaunch, shows the
 * computer's stop as a dot on the title's line whose details hold Retry, and leaves with the tab once removed; its title
 * row's buttons ask it and put its note on Home, which follows a write while it shows, counts a second put-up and leaves
 * on Hide; its taps open the seeded task's record and start a message; the self-deciding panel opens the tab only once it
 * says it shows, and its frame reaches neither the message bridge, the network, the parent page's origin nor a socket;
 * the runbook and Automation panels draw with Tasks and Activity left out; the desk's unasked change writes
 * nothing and its tap queues the task naming the panel; Batches' Pause and Resume change the computer's record.
 *
 * Where Android departs from the iPhone (docs/android.md, "Panels"): Android's Settings has no Automation page, so the
 * panel's Open Automation answers false and nothing opens, where the iPhone opens Settings at Automation; the iPad's
 * sidebar steps have no Android layout to run in; and the typing probe of a panel card's text box stays with the keyboard
 * parts, which own where a field sits against the keyboard.
 */
@RunWith(AndroidJUnit4::class)
class PanelsTabJourney : TalkJourney() {
    // One test: the join link works once, so every step reads the one home the first step joined.
    @Test fun panelsTab() {
        launchJoined()
        requireAbsent(PANELS_TAB, "With no panel on the computer, the bar is as it was")

        // A library file that is not the one the build made is never run: the panel's place says so.
        home("panel-library-tamper")
        home("panel-seed")
        requireVisible(PANELS_TAB, "the Panels tab", 20_000)
        pressCtrl(KeyEvent.KEYCODE_4)
        requireSoon("Ctrl+4 opens Panels") { selected(PANELS_TAB) }
        requireVisible(header("phone-tally"), "the tally's title", 20_000)
        requireVisible(By.res("panel-failed-phone-tally"), "the could-not-open line", 30_000)
        requireThat(pageAt("Tally 0") == null, "The panel's code did not run")
        picture("panels-could-not-open")

        // With the library the build made, a fresh launch draws the panel under its title; the captain's own carries no
        // owner word.
        home("panel-library-restore")
        relaunch()
        pressCtrl(KeyEvent.KEYCODE_4)
        val title = wordsIn(requireVisible(header("phone-tally"), "the tally's title", 20_000))
        requireThat(title.contains("TALLY"), "Its title: $title")
        requireThat(pageParts().none { it.words.equals("yours", ignoreCase = true) }, "The captain's own panel names no owner")
        requireWordsOnPage("Tally 0", "The panel draws", 60_000)
        requireSoon("The panel reads the computer's board", 20_000) { pageParts().any { it.words.endsWith(" tasks", ignoreCase = true) } }
        appearances("panels", header("phone-tally"), "the tally's title")

        home("panel-write")
        requireWordsOnPage("Tally 41", "The panel follows the computer's write", 20_000)

        // The panel reads the computer's settings (`settings.current`): the music turned on there reaches the panel.
        requireWordsOnPage("Music off", "The panel reads the computer's music", 20_000)
        home("panel-music-on")
        requireWordsOnPage("Music on", "The music turned on reaches the panel", 20_000)

        pressPage("Add one")
        requireWordsOnPage("Tally 42", "The press adds one", 20_000)
        requireThat(home("panel-state", method = "GET").optInt("tally") == 42, "One press, one call on the computer")
        verifyPanelAfterReread()

        tap(header("phone-tally"))
        requireSoon("Folded, the panel's body leaves the column") { pageAt("Tally 42") == null }
        requireThat(headerState("phone-tally") == "folded", "The title reads folded: ${headerState("phone-tally")}")
        relaunch()
        pressCtrl(KeyEvent.KEYCODE_4)
        requireVisible(header("phone-tally"), "the tally's title", 20_000)
        requireSoon("The fold survives a relaunch: ${headerState("phone-tally")}") { headerState("phone-tally") == "folded" }
        requireThat(pageAt("Tally 42") == null, "Folded after the relaunch, the body stays out")
        picture("panels-folded")
        tap(header("phone-tally"))
        requireWordsOnPage("Tally 42", "Opened again, the panel draws", 60_000)
        verifyPanelCards()
        verifyPanelDraftAndSettings()
        pressCtrl(KeyEvent.KEYCODE_4)
        requireVisible(header("phone-tally"), "the tally's title", 20_000)

        // Background work that ended shows a dot on the title's line; its details hold Retry, which starts the work again
        // there and takes the dot away.
        home("panel-quit")
        val mark = requireVisible(By.res("panel-status-phone-tally"), "the status dot", 20_000)
        val titleRow = requireVisible(header("phone-tally"), "the tally's title")
        requireThat(abs(mark.visibleBounds.centerY() - titleRow.visibleBounds.centerY()) <= 2,
            "The dot sits on the title's line: ${mark.visibleBounds} beside ${titleRow.visibleBounds}")
        picture("panels-stopped")
        mark.click()
        val retry = requireVisible(By.res("panel-status-phone-tally/retry"), "the details' Retry", 20_000)
        picture("panels-stopped-details")
        retry.click()
        requireThat(waitForGone(By.res("panel-status-phone-tally"), 30_000), "Retry took the dot away")
        var retried = JSONObject()
        requireSoon("Retry lifted the stop on the computer: $retried") { retried = home("panel-state", method = "GET"); retried.isNull("stopped") }

        home("panel-remove")
        requireThat(waitForGone(PANELS_TAB, 20_000), "The tab leaves with the last panel")
        requireSoon("Home shows once Panels leaves") { selected(By.res("tab-home")) }

        // A panel that decides for itself runs out of sight, and the tab counts it only once it says it shows.
        home("panel-shy-seed")
        home("panel-shy-said-hidden")
        requireAbsent(PANELS_TAB, "A panel that has said it does not show opens no tab")
        home("panel-shy-show")
        requireVisible(PANELS_TAB, "the Panels tab for the shy panel", 30_000)
        pressCtrl(KeyEvent.KEYCODE_4)
        requireVisible(header("phone-shy"), "the shy panel's title", 20_000)
        requireWordsOnPage("Shy is showing", "The shy panel draws", 30_000)
        // The panel's frame tries the message bridge, the network, the parent page's origin and a socket: none answers.
        requireWordsOnPage("Reaches nothing outside", "The shy panel's frame reaches nothing outside its sandbox", 30_000)
        home("panel-shy-hide")
        requireThat(waitForGone(PANELS_TAB, 30_000), "The tab leaves once its only panel says it does not show")
        home("panel-shy-remove")

        // A runbook of the captain's own that is on shows its panel here too, under the runbook's name.
        home("panel-runbook-on")
        requireVisible(PANELS_TAB, "the Panels tab for the runbook", 30_000)
        pressCtrl(KeyEvent.KEYCODE_4)
        requireVisible(header("phone-desk-reading"), "the runbook panel's title", 20_000)
        requireWordsOnPage("The calm interface", "The runbook panel draws", 60_000)
        picture("panels-runbook")
        home("panel-runbook-off")
        requireThat(waitForGone(PANELS_TAB, 30_000), "The tab leaves once the runbook is off")

        // The app's own panels the computer shows join the tab with no owner word; Tasks and Activity stay their own tabs.
        home("panel-automation-on")
        requireVisible(PANELS_TAB, "the Panels tab for Automation", 30_000)
        pressCtrl(KeyEvent.KEYCODE_4)
        val automation = wordsIn(requireVisible(header("automation"), "the Automation panel's title", 20_000))
        requireThat(automation.contains("AUTOMATION"), "Its title: $automation")
        requireThat(pageParts().none { it.words.equals("yours", ignoreCase = true) }, "No owner word beside Automation")
        requireSoon("The Automation panel draws the saved rule", 60_000) { pageParts().any { it.words.startsWith("Morning summary") } }
        requireAbsent(header("now"), "Tasks stays its own tab")
        requireAbsent(header("activity"), "Activity stays its own tab")
        appearances("panels-app-automation", header("automation"), "the Automation panel's title")
        home("panel-automation-off")
        requireThat(waitForGone(PANELS_TAB, 30_000), "The tab leaves once no rule is saved")
        verifyPanelPresses()
    }

    /**
     * The Batches panel's controls and the desk fixture's task move, each on the captain's tap: a change the desk asks for
     * as it opens, with no tap, writes nothing; its tap queues the task and the task's record names the panel; Pause and
     * Resume change the computer's batch record.
     */
    private fun verifyPanelPresses() {
        home("panel-desk-seed")
        requireVisible(PANELS_TAB, "the Panels tab for the desk", 30_000)
        pressCtrl(KeyEvent.KEYCODE_4)
        requireVisible(header("phone-desk"), "the desk's title", 30_000)
        requireWordsOnPage("Settings granted", "The desk reads its granted settings", 60_000)
        requireSoon("The desk's unasked change was answered", 20_000) {
            pageParts().any { it.words.startsWith("Unasked: ") && it.words != "Unasked: " }
        }
        requireThat(pageParts().none { it.words == "Unasked: done" }, "A change with no tap wrote nothing")
        requireThat(home("panel-desk-state", method = "GET").optBoolean("notifications") == true, "Notifications stay on without a tap")

        pressPage(Regex("^Queue .*"))
        requireWordsOnPage("Queued: done", "The tap's move was done", 20_000)
        val queued = home("panel-desk-state", method = "GET")
        requireThat(queued.optString("startPolicy") == "when-ready", "The tap queued the task: $queued")
        requireThat(queued.optString("panel") == "Desk", "The task's record names the panel the tap came from: $queued")
        home("panel-desk-remove")
        requireThat(waitForGone(PANELS_TAB, 30_000), "The tab leaves with the desk")

        home("panel-batches-seed")
        requireVisible(PANELS_TAB, "the Panels tab for Batches", 60_000)
        pressCtrl(KeyEvent.KEYCODE_4)
        requireVisible(header("batches-panel"), "the Batches panel's title", 30_000)
        requireWordsOnPage("Pause", "The Batches panel draws Pause", 60_000)
        requireWordsOnPage("Start now", "The Batches panel draws Start now")
        appearances("panels-batches-controls", header("batches-panel"), "the Batches panel's title")
        val before = home("panel-batches-state", method = "GET")
        requireThat(before.isNull("paused"), "Nothing paused yet: $before")
        pressPage("Pause")
        requireWordsOnPage("Resume", "Paused, the panel offers Resume", 30_000)
        val paused = home("panel-batches-state", method = "GET")
        requireThat(!paused.isNull("paused"), "The tap paused the project's batches: $paused")
        requireThat(paused.optInt("namedPanel") > 0, "Activity names the Batches panel: $paused")
        picture("panels-batches-paused")
        pressPage("Resume")
        requireWordsOnPage("Pause", "Resumed, the panel offers Pause", 30_000)
        val resumed = home("panel-batches-state", method = "GET")
        requireThat(resumed.isNull("paused"), "Resume cleared the pause: $resumed")
        home("panel-batches-remove")
        requireThat(waitForGone(PANELS_TAB, 30_000), "The tab leaves once the Batches runbook is off")
    }

    /**
     * The title row's buttons, the panel's note on Home and its taps that open a task: the asking button reaches the
     * panel's own code once a press and leaves with its body when folded; the note shows on Home, follows a write on the
     * computer while it shows, counts a second put-up and leaves on Hide; the card's and the panel's taps open the seeded
     * task's record.
     */
    private fun verifyPanelCards() {
        val note = By.res("panel-button-phone-tally-note")
        val mark = By.res("panel-button-phone-tally-mark")
        val noteButton = requireVisible(note, "the note button", 20_000)
        requireVisible(mark, "the asking button", 20_000)
        requireThat(noteButton.contentDescription == "Open the note", "The note button's name: ${noteButton.contentDescription}")
        picture("panel-title-buttons")
        tap(mark)
        requireWordsOnPage("Marked 1", "The asking button reached the panel once", 20_000)
        tap(header("phone-tally"))
        requireThat(waitForGone(mark), "Folded, the asking button leaves with the body")
        requireVisible(note, "the note button while folded")
        tap(header("phone-tally"))
        requireVisible(mark, "the asking button, opened again")

        tap(note)
        requireSoon("The note shows on Home") { selected(By.res("tab-home")) }
        requireVisible(By.res("panel-card-phone-tally-note"), "the note on Home", 20_000)
        requireWords(By.res("panel-card-title"), "Tally note", "The note's title")
        requireWordsOnPage("Note from button", "The note's page draws", 60_000)
        requireWordsOnPage("Put up 1 times", "The note counts one put-up")
        appearances("panel-card-home", By.res("panel-card-title"), "the note's title")

        // The card's page hears the computer's pushes while it shows, as its panel's page does.
        requireWordsOnPage("Noted 0", "The note reads its panel's store", 20_000)
        home("panel-note")
        requireWordsOnPage("Noted 1", "The note follows the computer's write", 20_000)
        requireWordsOnPage("Put up 1 times", "The same card, not put up again")
        picture("panel-card-hears-push")

        pressPage("Open the record")
        requireWords(By.res("task-record-title"), "Check the phone connection", "The note's tap opens the seeded task's record", 20_000)
        picture("panel-opens-record")
        tap(By.res("record-back"))
        requireThat(waitForGone(By.res("task-record-title")), "The record's back closes it")

        pressCtrl(KeyEvent.KEYCODE_4)
        tap(note)
        requireWordsOnPage("Put up 2 times", "A second put-up counts as a revision", 60_000)
        tap(By.res("panel-card-hide"))
        requireThat(waitForGone(By.res("panel-card-phone-tally-note")), "Hide takes the note away")

        pressCtrl(KeyEvent.KEYCODE_4)
        pressPage("Raise a note")
        requireWordsOnPage("Note from the panel", "The panel's own note shows on Home", 60_000)
        requireVisible(By.res("panel-card-phone-tally-card-1"), "the panel's own note")
        pressCtrl(KeyEvent.KEYCODE_4)
        pressPage("Open the task")
        requireWords(By.res("task-record-title"), "Check the phone connection", "The panel's tap opens the seeded task's record", 20_000)
        tap(By.res("record-back"))
        requireThat(waitForGone(By.res("task-record-title")), "The record's back closes it")
    }

    /**
     * `point.draft` and `point.openSettings` from the panel's own presses: the draft's words wait unsent in Home's message
     * box; Settings' Automation has no page on Android, so the press opens nothing.
     */
    private fun verifyPanelDraftAndSettings() {
        pressCtrl(KeyEvent.KEYCODE_4)
        pressPage("Start a message")
        requireSoon("The draft starts the message on Home") { selected(By.res("tab-home")) }
        requireWords(By.res("message-input"), "Tell me about the tally", "The draft's words wait in the message box")
        picture("panel-draft-message")

        pressCtrl(KeyEvent.KEYCODE_4)
        pressPage("Open Automation")
        requireThat(waitFor(By.res("settings-sheet"), 3_000) == null, "Open Automation opened Settings, which has no Automation page here")
        requireThat(selected(PANELS_TAB), "Open Automation left the Panels tab")
    }

    /**
     * A computer that started its connection again is read again whole: the drawn panel shows the tally written while the
     * phone was away, and the home's board readings grew; a press brings it back to 42.
     */
    private fun verifyPanelAfterReread() {
        home("offline")
        home("panel-write")
        val before = home("routing-state", method = "GET").getJSONObject("readings").getInt("boards")
        home("online")
        requireWordsOnPage("Tally 41", "Back in reach, the panel shows the computer's write", 30_000)
        val after = home("routing-state", method = "GET").getJSONObject("readings").getInt("boards")
        requireThat(after > before, "The phone came back with a re-read, not a replay: $before then $after")
        pressPage("Add one")
        requireWordsOnPage("Tally 42", "The press adds one again", 20_000)
    }

    private fun header(id: String): BySelector = By.res("panel-header-$id")

    /** A tab or control reads as the bar's current choice. */
    private fun selected(selector: BySelector): Boolean = device.findObject(selector)?.let { it.isSelected || it.isChecked } == true

    /** The title row's stated fold, `folded` or `open`, read from its accessibility node. */
    private fun headerState(id: String): String? {
        var state: String? = null
        eachNode { node ->
            if (node.viewIdResourceName == "panel-header-$id") state = node.stateDescription?.toString()
            state == null
        }
        return state
    }

    /** Where words show in a panel's page, or null. */
    private fun pageAt(words: String): Rect? = pageParts().firstOrNull { it.words == words }?.place

    /** A press on the page's part saying these words, scrolled into the panels' column first when below it. */
    private fun pressPage(words: String) = pressPage(Regex("^" + Regex.escape(words) + "$"))

    private fun pressPage(words: Regex) {
        var place: Rect? = null
        requireSoon("Nothing on the page says $words", 30_000) {
            place = pageParts().firstOrNull { words.matches(it.words) && it.place.height() > 0 }?.place
            place != null
        }
        repeat(6) {
            val at = place!!
            if (at.top >= 0 && at.bottom <= device.displayHeight - BOTTOM_ROOM) {
                device.click(at.centerX(), at.centerY())
                device.waitForIdle()
                return
            }
            runCatching { device.findObject(By.res("panels-list").scrollable(true))?.scroll(Direction.DOWN, 0.4f) }
            place = pageParts().firstOrNull { words.matches(it.words) && it.place.height() > 0 }?.place ?: at
        }
        device.click(place!!.centerX(), place!!.centerY())
        device.waitForIdle()
    }

    companion object {
        private val PANELS_TAB: BySelector = By.res("tab-panels")
        /** The tab strip and the system bar under the column. */
        private const val BOTTOM_ROOM = 320
    }
}
