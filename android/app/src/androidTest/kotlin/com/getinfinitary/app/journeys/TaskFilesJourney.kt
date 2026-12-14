package com.getinfinitary.app.journeys

import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.uiautomator.By
import androidx.test.uiautomator.BySelector
import androidx.test.uiautomator.Direction
import androidx.test.uiautomator.UiObject2
import org.junit.Test
import org.junit.runner.RunWith

/**
 * The `task-files` part (scripts/android-test-plan.ts), what the iPhone's `testTaskFiles` checks (INF-9315's plan, part
 * files-place-phone, as the captain answered it): the task record has the Mac's Files tab, in the Mac's place (Info,
 * Cards, Files, Activity, Crewmate) with the number of items beside it, and the Mac's list: one group per card, newest
 * card first, under a link that opens that card; a group's files are a card's rows with Open, its pictures thumbnails
 * that open the picture viewer, which steps through every picture of the list, its recordings thumbnails that play, and
 * its sound clips rows with Listen.
 *
 * Data: one task's two cards (`raiseTaskFiles`, tests/helpers/phoneTaskFiles.ts): the past card holds the letter, the
 * gauge note and two pictures, the open card the same letter, the repair form, the gauge picture again, a picture of its
 * own, a recording and a sound clip. Completion: the tab reads 8 in its place; the open card's group comes first with the
 * letter and the form, then the past card's with only the gauge note; the viewer opens at the pressed picture and steps
 * through the three distinct pictures in the list's order; the recording plays to its end; Listen plays the clip in a
 * strip that goes when another tab shows; Open shows the letter in another app's window; the open card's link shows that
 * card on Home. The iPhone's last step, the past card's link, waits for past cards to reach Home on Android.
 */
@RunWith(AndroidJUnit4::class)
class TaskFilesJourney : TalkJourney() {
    @Test fun taskFiles() {
        launchJoined()
        val fixture = home("task-files-fixture")
        val newer = fixture.getJSONObject("newer")
        val older = fixture.getJSONObject("older")
        val newerTitle = newer.getString("title")
        val olderTitle = older.getString("title")
        val newerFiles = strings(newer.getJSONArray("files"))
        val olderFiles = strings(older.getJSONArray("files"))
        val pictures = strings(fixture.getJSONArray("pictures"))
        val demoCaption = fixture.getString("demoCaption")
        val soundCaption = fixture.getString("soundCaption")
        val items = fixture.getInt("count")

        tab("tasks")
        // The row's own press brings the waiting card forward on Home, so the record opens from the long press.
        openMoves(fixture.getString("taskId"))
        tap(move("Open record"))
        requireVisible(By.res("task-record-title"), "the task's record")
        requireVisible(By.res("record-tab-cards"), "the record's Cards tab")

        // The tab sits after Cards and before Activity, its count beside its name. The row scrolls sideways where the
        // tabs do not fit, and a home that sends where the task's time went adds Timeline after Info, so the row is read
        // at its start and again at its end.
        val start = listOf("info", "cards", "files").map { requireVisible(By.res("record-tab-$it"), "the $it tab").visibleBounds.left }
        requireThat(start == start.sorted(), "The tabs run Info, Cards, Files: $start")
        picture("task-record-tabs")
        runCatching { requireVisible(By.res("record-tabs"), "the record's tabs").scroll(Direction.RIGHT, 1f) }
        // A chip cut off at the row's edge leaves its count out of the tree, so its words are read once scrolled whole.
        val filesTab = requireVisible(By.res("record-tab-files"), "the record's Files tab")
        // A clickable chip reads its name and count as one node, joined by a space or a comma.
        requireThat(Regex("^Files[ ,]+$items$").matches(wordsIn(filesTab)), "The Files tab reads its name and count: ${wordsIn(filesTab)}")
        val end = listOf("files", "activity", "crewmate").map { requireVisible(By.res("record-tab-$it"), "the $it tab").visibleBounds.left }
        requireThat(end == end.sorted(), "The tabs run Files, Activity, Crewmate: $end")
        // Back to the row's start, where Info is pressed later to stop a clip.
        runCatching { requireVisible(By.res("record-tabs"), "the record's tabs").scroll(Direction.LEFT, 1f) }
        requireVisible(By.res("record-tab-files"), "the record's Files tab").click()

        // One group per card, newest first, each under its card's link.
        requireVisible(By.res("task-files"), "the Files list")
        requireThat(linkTitles().firstOrNull() == newerTitle, "The open card's group comes first: ${linkTitles()}")
        requireThat(lines(group(newerTitle)) == newerFiles, "The open card lists the letter and the form: ${lines(group(newerTitle))}")
        // The record shows only what fits, so the past card's group is read once scrolled to.
        find(By.res("card-file-line").text(olderFiles[0]), "the past card's file")
        requireThat(linkTitles().last() == olderTitle, "The past card's group comes last: ${linkTitles()}")
        requireThat(lines(group(olderTitle)) == olderFiles, "The past card lists only what the open card does not: ${lines(group(olderTitle))}")
        requireThat(count(By.res("task-files-card-link")) <= 2, "One group per card: ${linkTitles()}")
        // A tile's name is read on the node inside it.
        for (alt in pictures) find(By.desc("Open picture: $alt"), "the thumbnail of $alt")
        find(By.desc("Play recording: $demoCaption"), "the recording's thumbnail, named by its caption")
        find(By.res("task-files-sound").hasDescendant(By.text(soundCaption)), "the clip's row")
        picture("task-files-light")

        // The first picture opens the viewer, whose Next steps through the list's three pictures in order.
        find(By.desc("Open picture: ${pictures[0]}"), "the first picture").click()
        requireVisible(By.res("card-picture-viewer"), "the picture viewer")
        pictures.forEachIndexed { place, alt ->
            requireWords(By.res("card-picture-caption"), alt, "Picture ${place + 1}")
            requireWords(By.res("picture-position"), "${place + 1} of ${pictures.size}", "Picture ${place + 1}'s place")
            if (place == 0) picture("task-files-picture-viewer")
            if (place < pictures.size - 1) tap(By.res("picture-next"))
        }
        requireThat(!control(requireVisible(By.res("picture-next"), "Next")).isEnabled, "The last picture of the list has no next one")
        tap(By.res("viewer-done"))
        requireThat(waitForGone(By.res("card-picture-viewer")), "Done closes the viewer")

        // The recording plays to its end.
        find(By.res("task-files-recording"), "the recording's thumbnail").click()
        requireVisible(By.res("recording-finished"), "The recording plays to its end", PLAYER_MS)
        tap(By.text("Done"))
        requireThat(waitForGone(By.res("recording-finished")), "Done closes the recording")

        // Listen plays the clip in a strip under its row; showing another tab stops it.
        find(By.res("task-files-listen"), "the clip's Listen").click()
        requireSoon("Listen plays the clip", PLAYER_MS) { device.findObject(By.res("card-sound-toggle"))?.contentDescription == "Pause" }
        picture("task-files-sound")
        // The tabs scroll with the record, so the strip may have taken them past its top.
        find(By.res("record-tab-info"), "the Info tab").click()
        requireThat(waitForGone(By.res("card-sound-toggle")), "The clip outlived its tab")
        find(By.res("record-tab-files"), "the Files tab").click()
        requireVisible(By.res("task-files"), "the Files list again")

        // Open shows the letter in another app's window (cards-files proves its copy); Back brings the record back.
        find(By.res("card-file-line").text(newerFiles[0]), "the letter's row")
        device.findObjects(By.res("card-file-row")).first { it.hasObject(By.res("card-file-line").text(newerFiles[0])) }
            .findObject(By.res("card-file-open")).click()
        requireSoon("The letter never opened in another app's window", 30_000) { device.currentPackageName != PACKAGE }
        picture("task-files-file-viewer")
        back()
        requireSoon("Back never brought the record back", 20_000) { device.currentPackageName == PACKAGE && exists(By.res("task-files")) }

        // The open card's link shows that card on Home, as its Cards row does.
        find(By.res("task-files-card-link").text(newerTitle), "the open card's link").click()
        cardTitle(newerTitle)
    }

    /**
     * Brings something on the Files list into view: the record is scrolled back to its top, then down a step at a time,
     * since `reveal` reads another scroller from where it stands and only scrolls on down.
     */
    private fun find(selector: BySelector, why: String): UiObject2 {
        repeat(3) { runCatching { recordScroller()?.scroll(Direction.UP, 4f) } }
        device.waitForIdle()
        return reveal(selector, why, ::recordScroller)
    }

    /** The record's own scroller, which holds the Files list. */
    private fun recordScroller(): UiObject2? =
        device.findObjects(By.clazz("android.widget.ScrollView").hasDescendant(By.res("task-files"))).firstOrNull()

    private fun linkTitles(): List<String> =
        device.findObjects(By.res("task-files-card-link")).sortedBy { it.visibleBounds.top }.map { wordsIn(it) }

    /** The group under the card's link that reads this title. */
    private fun group(title: String): UiObject2 =
        device.findObjects(By.res("task-files-card")).firstOrNull { it.hasObject(By.res("task-files-card-link").text(title)) }
            ?: throw AssertionError("No group under $title\n${dump()}")

    /** A group's file rows' lines, name and size. */
    private fun lines(group: UiObject2): List<String> =
        group.findObjects(By.res("card-file-line")).sortedBy { it.visibleBounds.top }.map { wordsIn(it) }

    private companion object {
        const val PLAYER_MS = 15_000L
    }
}
