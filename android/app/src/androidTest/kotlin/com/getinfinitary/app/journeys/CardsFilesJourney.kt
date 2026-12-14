package com.getinfinitary.app.journeys

import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.uiautomator.By
import androidx.test.uiautomator.UiObject2
import org.json.JSONObject
import org.junit.Test
import org.junit.runner.RunWith
import java.io.File
import java.security.MessageDigest

/**
 * The `cards-files` part (scripts/android-test-plan.ts), what the iPhone's `testCardFiles` checks (INF-7850 part 2, as
 * the captain approved it): a card's files show as rows, each with Open, which reads the file from the computer with a
 * progress bar and Cancel and shows it in the system viewer, or the share sheet where no app views its type; five or
 * more fold to three rows and a counting row with Show all, and no Save all.
 *
 * Data: the harbour answer note's five files, real copies the test home's core keeps and serves through its own
 * `inf:cards:file` read, with their names and sizes as the computer words them; the tide table takes two pieces.
 * Completion: the rows fold and open; a held read shows progress and Cancel, and folding keeps that row and its Cancel;
 * Cancel stops it; a refused read keeps the row's name and size and shows the computer's words; the PDF opens in another
 * app's window, and Back takes it to its row; the two-piece tide table opens whole, its copy matching the table's sha256.
 * Read from the app's own cache: a copy is there while its viewer shows and gone once the viewer closes or the card goes;
 * Cancel removes a partial copy while the computer still holds the next piece.
 *
 * Left to other parts: the iPhone's app quit while a viewer shows, since a journey runs inside the app's process and
 * cannot end it (the kit's `PhoneCardFilesTest` holds the start's sweep), and the past card's rows, since a past card
 * does not reach Home on Android yet (docs/android.md, "Files on a card").
 */
@RunWith(AndroidJUnit4::class)
class CardsFilesJourney : TalkJourney() {
    // One test: the join link works once, so every step reads the one home the first step joined.
    @Test fun cardFiles() {
        launchJoined()
        val fixture = home("answer-note-fixture")
        val title = fixture.getString("title")
        showCard(title)
        val files = objects(fixture.getJSONArray("files"))
        requireThat(files.size == 5, "The answer note carries five files: $files")
        val digests = strings(fixture.getJSONArray("sha256"))
        val names = files.map { it.getString("name") }
        val lines = files.map { "${it.getString("name")} · ${it.getString("size")}" }
        val toggle = By.res("card-files-toggle")
        reveal(toggle, "the files' Show all")

        // Folded: the first three in the crewmate's order, then the count of the other two.
        requireSoon("Folded, the card shows three rows") { rowLines() == lines.take(3) }
        requireThat(wordsIn(reveal(By.res("card-files-count"), "the counting row")).startsWith("2 more files · "), "The counting row names the other two")
        requireThat(wordsIn(reveal(toggle, "the files' Show all")) == "Show all", "The fold's toggle reads Show all")
        requireAbsent(By.text("Save all"), "The phone offers no Save all")
        appearances("card-files-folded", By.res("card-files"), "the card's file rows")
        reveal(toggle, "the files' Show all").click()
        requireSoon("Show all shows all five rows") { rowLines() == lines }
        requireThat(wordsIn(reveal(toggle, "the files' Show fewer")) == "Show fewer", "Opened, the toggle reads Show fewer")

        // The computer holds the fourth file's read: its row shows progress and Cancel, and folding keeps that row.
        home("hold-card-action", body = """{"channel":"inf:cards:file"}""")
        open(lines[3])
        home("card-action-held")
        val survey = row(lines[3])
        requireVisible(By.res("card-file-cancel"), "the survey's Cancel")
        requireThat(survey.hasObject(By.res("card-file-progress")), "The survey's row shows its progress")
        requireThat(copies().any { it.name == ".part" }, "A read writes into its part file: ${copies()}")
        reveal(toggle, "the files' Show fewer").click()
        requireSoon("The row still opening stays when the list folds") { rowNames() == names.take(3) + names[3] }
        requireThat(row(lines[3]).hasObject(By.res("card-file-cancel")), "The kept row keeps its Cancel")
        picture("card-file-reading")
        reveal(By.res("card-file-cancel"), "the survey's Cancel").click()
        requireSoon("Cancelled, the row folds away") { rowLines() == lines.take(3) }
        home("release-card-action")
        noCopies("Cancel left the survey's part file")

        // The computer holds the tide table's second piece: the first is written, and Cancel removes it while held.
        home("hold-card-action", body = """{"channel":"inf:cards:file","from":1048576}""")
        open(lines[1])
        home("card-action-held")
        requireSoon("The first piece waits in its part file") { copies().any { it.name == ".part" } }
        row(lines[1]).findObject(By.res("card-file-cancel")).click()
        requireSoon("Cancel brings back the tide table's Open") { row(lines[1]).hasObject(By.res("card-file-open")) }
        noCopies("Cancel left the tide table's first piece while its second was held")
        home("release-card-action")

        // The computer refuses the next read: the row keeps its name and size and says why, in the computer's words.
        val refusal = "The app no longer keeps tide-table.csv: its card copies were removed. Ask for the file again."
        home("refuse-next-change", body = JSONObject().put("channel", "inf:cards:file").put("words", refusal).toString())
        open(lines[1])
        requireSoon("The refused row says the computer's words") {
            wordsIn(row(lines[1]).findObject(By.res("card-file-failure"))) == refusal
        }
        requireThat(row(lines[1]).hasObject(By.res("card-file-open")), "The refused row keeps its Open")
        // The held read was answered before this refused one, and its file never opened.
        requireThat(device.currentPackageName == PACKAGE, "A cancelled read opened its file")
        picture("card-file-refused")

        // The PDF arrives whole and opens in another app's window, the system's viewer or its share sheet; Back takes it
        // back to its row, and the copy goes.
        open(lines[0])
        val pdf = viewerShows("harbour-launch-window.pdf")
        requireThat(sha256(pdf) == digests[0], "The viewer's PDF is not the whole file")
        picture("card-file-viewer")
        closeViewer()
        noCopies("The viewer closed and left its copy")

        // The tide table, two pieces, arrives whole and opens; its copy is the whole table, by its sha256. No app on the
        // emulator views a table, so it goes to the share sheet, whose copy stays until the next open.
        open(lines[1])
        val tides = viewerShows("tide-table.csv")
        requireThat(sha256(tides) == digests[1], "The viewer's tide table is not the whole file")
        closeViewer()

        // The card goes while its viewer shows: the viewer goes with it, and so does the copy. Opening it took the shared
        // table's copy away.
        open(lines[0])
        viewerShows("harbour-launch-window.pdf")
        requireThat(copies().map { it.name } == listOf("harbour-launch-window.pdf"), "The next open left the shared copy: ${copies()}")
        home("close-titled", body = title)
        requireSoon("The viewer outlived its card", 20_000) { device.currentPackageName == PACKAGE }
        noCopies("The card went and left its copy")
    }

    /** The shown rows' lines, name and size, in their order on the card. */
    private fun rowLines(): List<String> =
        device.findObjects(By.res("card-file-row")).sortedBy { it.visibleBounds.top }.map { wordsIn(it.findObject(By.res("card-file-line"))) }

    /** The shown rows' file names: a row reading its file names its progress in place of the size. */
    private fun rowNames(): List<String> = rowLines().map { it.substringBefore(" · ") }

    /** The row of the file this line names, by its name, which stays while the row reads. */
    private fun row(line: String): UiObject2 {
        val name = line.substringBefore(" · ")
        return device.findObjects(By.res("card-file-row")).firstOrNull { wordsIn(it.findObject(By.res("card-file-line"))).substringBefore(" · ") == name }
            ?: throw AssertionError("No row names $name\n${dump()}")
    }

    private fun open(line: String) {
        reveal(By.res("card-file-line").text(line), "the row $line")
        requireSoon("The row $line never offered Open") { row(line).findObject(By.res("card-file-open"))?.let { control(it).isEnabled } == true }
        row(line).findObject(By.res("card-file-open")).click()
    }

    /** Another app's window shows the file, and the app's cache holds the copy under the file's name; answers the copy. */
    private fun viewerShows(name: String): File {
        requireSoon("The file never opened in another app's window", 30_000) { device.currentPackageName != PACKAGE }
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
