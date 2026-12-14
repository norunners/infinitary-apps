package com.getinfinitary.app.journeys

import android.graphics.Rect
import android.os.Build
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.uiautomator.By
import androidx.test.uiautomator.BySelector
import androidx.test.uiautomator.Direction
import androidx.test.uiautomator.UiObject2
import org.json.JSONObject
import org.junit.Test
import org.junit.runner.RunWith
import java.util.regex.Pattern

/**
 * The `sent-rows` part (scripts/android-test-plan.ts), what the iPhone's `testSentPicturesAndFiles` checks (INF-7521's
 * approved plan, parts 2 and 3; docs/composer.md, "Pictures you sent" and "Files you sent"): what the captain sent shows
 * where they sent it, each picture small and opened large on a press, a paste as a row named Pasted text, never its
 * words.
 *
 * Data: the disposable test home's first mate card with a reply carrying two pictures and an 11 KB build log, a
 * conversation message with words, the two pictures and the log, and one with a picture alone, and a task's steer with
 * the two pictures and the log. The home holds back, fails or answers gone each picture's read on the test's word and
 * counts the reads that reached it. Completion: each place shows its words, its pictures and the paste row; the viewer
 * opens on the pressed picture, keeps a picture whose full read failed drawn from its small copy, says a gone copy is
 * gone and the row draws it gone once the viewer closes; a picture read after the viewer opened is there the next time
 * it opens; and a read cut off while the computer is away is read again when it is back.
 *
 * Left to other parts: the past card's rows, since a past card does not reach Home on Android yet, and a picture joining
 * the viewer while it is open, which on Android waits for the next open (docs/android.md, "Files on a card").
 */
@RunWith(AndroidJUnit4::class)
class SentRowsJourney : TalkJourney() {
    @Test fun sentPicturesAndFiles() {
        launchJoined()
        val seeded = home("sent-rows")
        val names = strings(seeded.getJSONArray("names"))
        val (north, south) = names[0] to names[1]
        val alone = seeded.getString("alone")
        val logLine = seeded.getString("logLine")
        conversation(seeded, north, south, alone, logLine)
        thread(seeded, north, south, logLine)
        crewmateTab(seeded, north, south, logLine)
    }

    /**
     * The conversation: its message with words shows them above the two pictures and the paste row, and its picture alone
     * shows no words. The second picture, held back, is in the viewer the next time it opens; the picture alone, read
     * while the computer goes out of reach, loads once it is back.
     */
    private fun conversation(seeded: JSONObject, north: String, south: String, alone: String, logLine: String) {
        val words = seeded.getJSONObject("conversation").getString("words")
        gate("ask", 2, "hold", which = "words")
        gate("ask", 1, "hold", which = "alone")
        tapRedrawn(By.res("last-turn-reply"), 20_000)
        val scroller = { device.findObject(By.res("conversation-scroll")) }
        reveal(By.res("conversation-you").text(words), "The message's own words show above what it sent", scroller)
        val round = By.res(Pattern.compile("conversation-round-.+")).hasDescendant(By.res("conversation-you").text(words))
        // The card's thread behind the sheet sends pictures of the same names, so this message's are found within its round.
        tileLit(north, "the north picture in the message's round", scope = round)
        home("sent-reads", body = read("ask", 2, which = "words", atLeast = 1))
        requireThat(requireVisible(round, "the message's round").findObject(tile(south))?.isEnabled == false,
            "A picture whose read is held back waits unread; the computer heard ${home("sent-reads", body = read("ask", 2, which = "words"))} of its reads")
        pasteRow(logLine, requireVisible(round, "the message's round"))
        // The picture alone shows its row alone: no bubble names it as a picture.
        val aloneTile = reveal(tile(alone), "the picture alone", scroller)
        requireThat(!aloneTile.isEnabled, "The picture alone's read is held back")
        requireSoon("A picture sent alone shows its row and no words in its place") {
            val aloneRound = device.findObject(By.res(Pattern.compile("conversation-round-.+")).hasDescendant(tile(alone)))
            aloneRound != null && !aloneRound.hasObject(By.res("conversation-you")) && !exists(By.res("conversation-you").text("A picture"))
        }
        picture("1-conversation-rows")

        // The first picture opens alone; the second, read after the viewer opened, is there the next time it opens.
        requireVisible(round, "the message's round").findObject(tile(north)).click()
        viewerShows(north)
        requireAbsent(By.res("picture-position"), "One picture read, the viewer counts no pages")
        gate("ask", 2, "release", which = "words")
        viewerDone()
        tileLit(south, "the south picture once its read was let through", scope = round)
        requireVisible(round, "the message's round").findObject(tile(north)).click()
        viewerShows(north)
        requireWords(By.res("picture-position"), "1 of 2", "The second picture is a page after the first")
        picture("2-second-picture-after-the-first")
        tap(By.res("picture-next"))
        viewerShows(south)
        requireWords(By.res("picture-position"), "2 of 2", "The second page")
        viewerDone()

        // The picture alone's read is cut off by the computer going out of reach, and read again once it is back.
        home("offline")
        gate("ask", 1, "release", which = "alone")
        requireThat(!requireVisible(tile(alone), "the picture alone").isEnabled, "A read cut off out of reach leaves the picture unread")
        home("online")
        tileLit(alone, "The picture loads once the computer is back in reach", AWAY_AND_BACK_MS)
        home("sent-reads", body = read("ask", 1, which = "alone", atLeast = 2))
        picture("3-picture-read-again-back-in-reach")
        back()
        requireThat(waitForGone(By.res("conversation-sheet")), "The Conversation stayed open")
    }

    /**
     * The card's thread, on its back, which the thread's cue turns to as on the iPhone: the reply shows its words, two
     * pictures and the paste row. The viewer opens on the pressed picture; a full read that fails keeps the picture drawn
     * from its small copy, a gone copy says so in the viewer, and the row draws it gone only once the viewer closes.
     */
    private fun thread(seeded: JSONObject, north: String, south: String, logLine: String) {
        val thread = seeded.getJSONObject("thread")
        showCard(thread.getString("title"))
        reveal(By.res("thread-cue"), "the thread's cue on the card").click()
        requireVisible(By.res("card-back"), "the card's back, which the thread's cue turns to")
        // The reader goes up to the reply's start, which leaves the jump down floating over the thread's foot.
        requireVisible(By.res("card-thread"), "the card's thread").scroll(Direction.UP, 4f)
        reveal(By.res("card-thread").hasDescendant(By.text(thread.getString("words"))), "the reply in the card's thread")
        reveal(tile(north), "the north picture in the thread")
        tileLit(north, "the north picture in the thread")
        tileLit(south, "the south picture in the thread")
        // The paste row sits under the pictures, past the thread's foot on a small screen.
        pasteRow(logLine, reveal(By.res("card-thread").hasDescendant(By.res("sent-file-1")), "the paste row in the card's thread", ::besideTheJump))
        picture("4-thread-rows")

        // The viewer opens on the picture pressed, the second here.
        pressBesideTheJump(tile(south), "the south picture")
        viewerShows(south)
        requireWords(By.res("picture-position"), "2 of 2", "The viewer opens on the pressed picture")
        viewerDone()

        // The second picture's copy goes, and the first's full read fails, after the row read both small.
        home("sent-gone", body = read("card-message", 2))
        val before = gate("card-message", 1, "fail")
        pressBesideTheJump(tile(north), "the north picture")
        viewerShows(north)
        home("sent-reads", body = read("card-message", 1, atLeast = before + 1))
        picture("5-full-read-failed-keeps-the-small-copy")
        tap(By.res("picture-next"))
        val goneLabel = "$south. Its saved copy is gone"
        requireWords(By.res("card-picture-caption"), goneLabel, "The viewer says the copy is gone")
        requireWords(By.res("picture-position"), "2 of 2", "The gone picture keeps its page while the viewer is open")
        picture("6-viewer-says-the-copy-is-gone")
        viewerDone()
        val goneTile = reveal(By.res("sent-picture-gone"), "The row draws the picture gone once the viewer closes")
        requireThat(goneTile.contentDescription == goneLabel, "The gone tile says so: ${goneTile.contentDescription}")
        requireThat(requireVisible(tile(north), "the north picture").isEnabled, "The picture whose full read failed keeps its small copy in the row")
        picture("7-row-draws-the-copy-gone")
        gate("card-message", 1, "release")
    }

    /**
     * Presses a sent picture in the card's thread where the jump down leaves it uncovered. The thread's lines start at its
     * leading side, as the iPhone's do, so on a small screen a picture near the thread's foot can lie under the jump, and a
     * press there would take the reader to the foot instead; the thread is read down beside the jump until the picture
     * stands clear of it, or until the foot is reached and the jump goes.
     */
    private fun pressBesideTheJump(selector: BySelector, why: String) {
        requireSoon("$why stands clear of the jump down") {
            val picture = reveal(selector, why).visibleBounds
            val jump = device.findObject(By.res("thread-jump"))?.visibleBounds
            if (jump == null || !Rect.intersects(picture, jump)) true
            else { besideTheJump()?.scroll(Direction.DOWN, 0.3f); device.waitForIdle(); false }
        }
        reveal(selector, why).click()
    }

    /**
     * The card's thread, dragged down its left side as a person reads down: the jump down floats over the middle of the
     * thread's foot and, as a button over the iPhone's thread does, takes a drag that starts on it, so a drag up the
     * thread's middle would move nothing.
     */
    private fun besideTheJump(): UiObject2? =
        device.findObject(By.res("card-thread"))?.apply {
            val view = visibleBounds
            setGestureMargins(view.width() / 10, view.height() / 10, view.width() * 3 / 5, view.height() / 10)
        }

    /**
     * The task's Crewmate tab: the steer shows its words, pictures and paste row. With the first picture's read failing,
     * the second shows alone; the first's read, tried again once the computer is back, lights its tile, and the viewer
     * then pages both.
     */
    private fun crewmateTab(seeded: JSONObject, north: String, south: String, logLine: String) {
        val task = seeded.getJSONObject("task")
        val steer = seeded.getJSONObject("steer").getString("words")
        gate("steer", 1, "fail")
        tab("tasks")
        tap(By.res("task-${task.getString("id")}"))
        // A tab pressed while the record still settles can be undone by its first read, so the press repeats until the
        // transcript shows.
        requireSoon("The Crewmate tab shows the transcript") {
            device.hasObject(By.res("crew-transcript")) || run { device.findObject(By.res("record-tab-crewmate"))?.click(); false }
        }
        val scroller = { device.findObjects(By.clazz("android.widget.ScrollView").hasDescendant(By.res("crew-line-sent"))).firstOrNull() }
        val line = reveal(By.res("crew-line-sent").hasDescendant(By.text(steer)), "the steer's line", scroller)
        reveal(tile(south), "the south picture in the steer", scroller)
        tileLit(south, "the south picture in the steer")
        home("sent-reads", body = read("steer", 1, atLeast = 1))
        requireThat(!requireVisible(tile(north), "the north picture").isEnabled, "A picture whose read failed waits unread")
        pasteRow(logLine, line)
        picture("9-crewmate-tab-rows")

        reveal(tile(south), "the south picture", scroller).click()
        viewerShows(south)
        requireAbsent(By.res("picture-position"), "One picture read, the viewer counts no pages")
        viewerDone()

        // The first picture's read is tried again once the computer is back.
        val failed = gate("steer", 1, "hold")
        home("offline")
        home("online")
        readsSoon(read("steer", 1, atLeast = failed + 1))
        gate("steer", 1, "release")
        tileLit(north, "The first picture loads once the computer is back in reach", AWAY_AND_BACK_MS)
        reveal(tile(north), "the north picture", scroller).click()
        viewerShows(north)
        requireWords(By.res("picture-position"), "1 of 2", "The first picture comes before the second")
        picture("10-first-picture-read-again")
        viewerDone()
        tap(By.res("record-back"))
    }

    /** A sent picture's small copy, by the name its tile gives it. */
    private fun tile(name: String): BySelector = By.res(Pattern.compile("sent-picture-\\d+")).desc(name)

    /** Waits until the tile, within [scope] where given, has its small copy and can be pressed. */
    private fun tileLit(name: String, why: String, timeout: Long = 20_000, scope: BySelector? = null) {
        val lit = { (if (scope == null) device.findObject(tile(name)) else device.findObject(scope)?.findObject(tile(name)))?.isEnabled == true }
        if (soon(timeout, lit)) return
        val held = tiles()
        // The accessibility service's own copy of the nodes, cleared, tells a tile the app never lit from one whose change
        // never reached the service.
        val cleared = Build.VERSION.SDK_INT >= 34 && instrumentation.uiAutomation.clearCache()
        throw AssertionError("$why never drew; tiles $held; the service's copy cleared ($cleared), ${runCatching(lit).getOrDefault(false)}: ${tiles()}\n${dump()}")
    }

    /** Each sent picture's tile as the accessibility service reads it, and the nodes inside it. */
    private fun tiles(): String = device.findObjects(By.res(Pattern.compile("sent-picture-.+"))).joinToString("; ") { node ->
        fun one(it: UiObject2) = "${it.resourceName}|${it.className}|${it.contentDescription}|clickable ${it.isClickable}|enabled ${it.isEnabled}|${it.visibleBounds}"
        one(node) + node.children.joinToString("") { " > " + one(it) }
    }

    /** The paste's row names it Pasted text with its size, and the log it holds never shows. */
    private fun pasteRow(logLine: String, scope: UiObject2) {
        val paste = scope.findObject(By.res("sent-file-1")) ?: throw AssertionError("No paste row\n${dump()}")
        requireThat(wordsIn(paste).startsWith("Pasted text"), "A paste's row reads Pasted text: ${wordsIn(paste)}")
        requireAbsent(By.textContains(logLine), "The paste's own words never show beside the message")
    }

    /** The sent pictures' viewer shows this picture by its caption. */
    private fun viewerShows(name: String) {
        requireWords(By.res("viewer-title"), "Pictures you sent", "The viewer's title")
        requireWords(By.res("card-picture-caption"), name, "The viewer's caption names $name")
    }

    private fun viewerDone() {
        tap(By.res("viewer-done"))
        requireThat(waitForGone(By.res("card-picture-viewer")), "Done closes the viewer")
    }

    /** Holds, fails or lets through a picture's reads on the test home; answers how many had reached it. */
    private fun gate(kind: String, number: Int, mode: String, which: String? = null): Int {
        val asked = JSONObject().put("kind", kind).put("number", number).put("mode", mode)
        which?.let { asked.put("which", it) }
        return home("sent-gate", body = asked.toString()).optInt("reads", 0)
    }

    /**
     * Waits for reads that come only once this phone found the computer gone and came back: the home answers within its
     * own budget, so it is asked again until the phone's silence watch and redial have run.
     */
    private fun readsSoon(asked: String) {
        requireSoon("The phone never read the picture again once back in reach", AWAY_AND_BACK_MS) {
            runCatching { home("sent-reads", body = asked) }.isSuccess
        }
    }

    private fun read(kind: String, number: Int, which: String? = null, atLeast: Int = 0): String {
        val asked = JSONObject().put("kind", kind).put("number", number).put("atLeast", atLeast)
        which?.let { asked.put("which", it) }
        return asked.toString()
    }

    private companion object {
        /**
         * A computer that goes quiet is found gone by the phone's silence watch, 40 seconds with a read waiting
         * (`PhoneSession.ANSWER_WAIT_MS`), then redialled within 14 seconds and caught up.
         */
        const val AWAY_AND_BACK_MS = 90_000L
    }
}
