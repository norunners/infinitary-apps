package com.getinfinitary.app.journeys

import android.view.KeyEvent
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.uiautomator.By
import org.json.JSONObject
import org.junit.Test
import org.junit.runner.RunWith
import java.io.File
import java.security.MessageDigest

/**
 * The `panels-files` part (scripts/android-test-plan.ts), what the iPhone's `testPanelFiles` checks (INF-9687's plan,
 * part panel-files-phone): a panel's `files.show` opens the file its server kept as a card's file opens, read a piece of
 * 1 MB at a time with progress and Cancel, checked against its size and sha256; the copy is kept only while the viewer
 * shows it, and the panel's own card on Home does the same.
 *
 * Data: the test home's real core serves the panel-files fixture (tests/fixtures/panel-files/reports) as a panel of the
 * captain's own, whose server kept a harbour tide report, a PDF of two pieces, through the real `context.files.keep`; the
 * phone reads it through the real core's `inf:plugins:kept-file`.
 * Completion: with the first piece held, the strip shows from the press waiting for the computer with Cancel, and Cancel
 * takes it away and the page hears no; with the second piece held, the strip names the file with how much arrived, a
 * progress bar and Cancel, and Cancel removes the part file while the computer still holds the piece; a piece the
 * computer refuses leaves the name and size with the computer's words and opens nothing; a file the panel never kept
 * leaves the computer's words, opens nothing and the page hears no; Show opens the whole report in another app's window,
 * its copy matching the report's sha256, and the copy goes once that window closes; the panel's card on Home does the same.
 *
 * Where Android departs from the iPhone (docs/android.md, "Files a panel shows"): the report opens in another app's
 * window, the system's viewer or its share sheet, as a card's file does (`CardsFilesJourney`), so the journey reads the
 * copy's bytes rather than the viewer's page, and the share sheet belongs to that window.
 */
@RunWith(AndroidJUnit4::class)
class PanelFilesJourney : TalkJourney() {
    @Test fun panelFiles() {
        launchJoined()
        val kept = home("panel-reports-seed")
        val name = kept.getString("name")
        val sha256 = kept.getString("sha256")
        requireVisible(By.res("tab-panels"), "the Panels tab", 30_000)
        pressCtrl(KeyEvent.KEYCODE_4)
        requireVisible(By.res("panel-header-phone-reports"), "the reports panel's title", 30_000)
        requireWordsOnPage("Show", "The panel draws its Show", 60_000)

        // The computer holds the first piece: from the press the strip waits for it with Cancel, naming no file yet, and
        // Cancel takes the strip away while the piece is still held and the page hears no.
        home("hold-card-action", body = """{"channel":"inf:plugins:kept-file","from":0}""")
        pressPage("Show later")
        home("card-action-held")
        requireWords(By.res("panel-file-waiting"), "Waiting for your computer", "The strip waits for the computer", 20_000)
        requireThat(exists(By.res("panel-file-cancel")) && !exists(By.res("panel-file-line")), "The waiting strip has Cancel and names no file")
        picture("panel-file-waiting")
        tap(By.res("panel-file-cancel"))
        requireThat(waitForGone(By.res("panel-file")), "Cancelled, the waiting strip goes")
        requireWordsOnPage("false", "Cancelled, the page heard no answer")
        home("release-card-action")
        requireThat(!soon(3_000) { device.currentPackageName != PACKAGE }, "A cancelled show opened once the piece came")

        // The computer holds the second piece: the strip shows what arrived, a progress bar and Cancel, and the first
        // piece waits in its part file; Cancel removes it while the piece is still held.
        home("hold-card-action", body = """{"channel":"inf:plugins:kept-file","from":1048576}""")
        pressPage("Show")
        home("card-action-held")
        requireVisible(By.res("panel-file-cancel"), "the strip's Cancel", 20_000)
        requireVisible(By.res("panel-file-progress"), "the strip's progress bar")
        requireWords(By.res("panel-file-line"), "$name · 1.0 MB of 1.2 MB", "The strip names what arrived")
        requireSoon("The first piece waits in its part file: ${copies()}") { copies().any { it.name == ".part" } }
        picture("panel-file-reading")
        tap(By.res("panel-file-cancel"))
        requireThat(waitForGone(By.res("panel-file")), "Cancelled, the strip goes")
        noCopies("Cancel left the report's first piece while its second was held")
        home("release-card-action")

        // The computer refuses the second piece: the strip keeps the name and size with the computer's words, and nothing
        // opens.
        val refusal = "The app no longer keeps harbour-tides.pdf: the panel's kept files were removed."
        home("hold-card-action", body = """{"channel":"inf:plugins:kept-file","from":1048576}""")
        pressPage("Show")
        home("card-action-held")
        home("refuse-next-change", body = JSONObject().put("channel", "inf:plugins:kept-file").put("words", refusal).toString())
        home("release-card-action")
        requireWords(By.res("panel-file-failure"), refusal, "The strip says the computer's words", 20_000)
        requireWords(By.res("panel-file-line"), "$name · 1.2 MB", "The refused strip keeps the name and size")
        requireThat(device.currentPackageName == PACKAGE, "A refused read opened its file")
        picture("panel-file-refused")
        noCopies("A refused read left a copy")

        // A file the panel never kept: the computer's words show under the strip with no name, nothing opens, and the page
        // hears no.
        pressPage("Show a file it never kept")
        requireWordsOnPage("never kept: false", "The page heard no for a file it never kept", 20_000)
        requireSoon("The computer's words show with no name") {
            wordsIn(device.findObject(By.res("panel-file-failure"))).isNotEmpty() && !exists(By.res("panel-file-line"))
        }
        requireThat(device.currentPackageName == PACKAGE, "A file the panel never kept opened")

        // Show: the report arrives whole and opens in another app's window; Back brings the app back and the copy goes.
        pressPage("Show")
        val copy = viewerShows(name)
        requireThat(sha256(copy) == sha256, "The viewer's report is not the whole file the panel kept")
        picture("panel-file-viewer")
        closeViewer()
        noCopies("The viewer closed and left its copy")
        requireThat(waitForGone(By.res("panel-file")), "A file that opened leaves no strip")

        // The panel's own card on Home shows the same file the same way: its strip while the second piece is held, then
        // the viewer once it is released.
        pressCtrl(KeyEvent.KEYCODE_4)
        tap(By.res("panel-button-phone-reports-shelf"), 20_000)
        requireVisible(By.res("panel-card-phone-reports-shelf"), "the shelf card on Home", 20_000)
        requireWordsOnPage("Show $name", "The shelf card draws its Show", 60_000)
        // Android makes the window again for a new appearance, which ends a read in progress, so both are taken first.
        appearances("panel-card-file", By.res("panel-card-phone-reports-shelf"), "the shelf card")
        requireWordsOnPage("Show $name", "The shelf card draws its Show again", 60_000)
        home("hold-card-action", body = """{"channel":"inf:plugins:kept-file","from":1048576}""")
        pressPage("Show $name")
        home("card-action-held")
        requireVisible(By.res("panel-file-cancel"), "the card strip's Cancel", 20_000)
        requireWords(By.res("panel-file-line"), "$name · 1.0 MB of 1.2 MB", "The card's strip names what arrived")
        picture("panel-card-file-reading")
        home("release-card-action")
        viewerShows(name)
        picture("panel-card-file-viewer")
        closeViewer()
        noCopies("The card's viewer closed and left its copy")
        tap(By.res("panel-card-hide"))
        home("panel-reports-remove")
    }

    /** A press on the page's part saying exactly these words. */
    private fun pressPage(words: String) {
        var part: PagePart? = null
        requireSoon("Nothing on the page says $words", 30_000) {
            part = pageParts().firstOrNull { it.words == words && it.place.height() > 0 && inScreen(it.place) }
            part != null
        }
        device.click(part!!.place.centerX(), part!!.place.centerY())
        device.waitForIdle()
    }

    /** Another app's window shows the file, and the app's cache holds the copy under the file's name; answers the copy. */
    private fun viewerShows(name: String): File {
        requireSoon("The file never opened in another app's window", 45_000) { device.currentPackageName != PACKAGE }
        var copy: File? = null
        requireSoon("No copy under the file's name: ${copies()}") { copy = copies().firstOrNull { it.name == name }; copy != null }
        return copy!!
    }

    /** Back closes the viewer or the share sheet, which hands the app its result. */
    private fun closeViewer() {
        back()
        requireSoon("Back never brought the app back", 20_000) { device.currentPackageName == PACKAGE }
    }

    /** What opened files left in the app's own cache (`CardFileViewer.store`), as the iPhone reads its app folder. */
    private fun copies(): List<File> =
        File(instrumentation.targetContext.cacheDir, "card-files").walkTopDown().filter { it.isFile }.toList()

    private fun noCopies(why: String) {
        requireSoon("$why: ${copies()}") { copies().isEmpty() }
    }

    private fun sha256(file: File): String =
        MessageDigest.getInstance("SHA-256").digest(file.readBytes()).joinToString("") { "%02x".format(it) }
}
