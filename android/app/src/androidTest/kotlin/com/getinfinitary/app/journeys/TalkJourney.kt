package com.getinfinitary.app.journeys

import android.app.LocaleManager
import android.content.ContentValues
import android.graphics.Bitmap
import android.graphics.Rect
import android.net.Uri
import android.os.LocaleList
import android.os.SystemClock
import android.provider.MediaStore
import android.util.Log
import android.view.KeyEvent
import android.view.accessibility.AccessibilityNodeInfo
import androidx.test.runner.lifecycle.ActivityLifecycleMonitorRegistry
import androidx.test.runner.lifecycle.Stage
import androidx.test.uiautomator.By
import androidx.test.uiautomator.BySelector
import androidx.test.uiautomator.Direction
import androidx.test.uiautomator.UiObject2
import org.json.JSONArray
import org.json.JSONObject
import org.junit.After
import org.junit.Assert.fail
import java.util.regex.Pattern

/**
 * What the talk area's journeys share beside `Journey` (scripts/android-test-plan.ts: card-questions, languages,
 * talk-tasks, cards-carried, talk-compose and rest), as the iPhone's `PhoneJourney` gives its parts: the launch with a
 * last turn, typing into the app's own fields, a library photo chosen through the system Photo Picker, a task row's long
 * press, a card's body read whole, and the emulator's own night mode, orientation and app language, which stand in for
 * the simulator controls the Android test home refuses.
 */
abstract class TalkJourney : Journey() {
    private val missed = mutableListOf<String>()

    /**
     * One fact the iPhone part checks whose failure leaves the steps after it meaningful. A failed fact is kept and the
     * journey goes on, so one run on the emulator names every fact the app does not hold yet, as the iPhone's keyboard
     * viewport probe reports each situation before it fails; `requireEveryFact` fails the journey at its end.
     */
    protected fun fact(name: String, check: () -> Unit) {
        try {
            check()
        } catch (failure: AssertionError) {
            missed += "$name\n${failure.message}"
        } catch (failure: Exception) {
            // A node gone stale or missing mid-check, or a field the home left out, fails this fact, not the journey.
            missed += "$name\n$failure\n${dump()}"
        }
    }

    protected fun requireEveryFact() {
        if (missed.isNotEmpty()) fail("${missed.size} of the iPhone part's facts did not hold:\n\n" + missed.joinToString("\n\n---\n\n"))
    }

    /** Fails with the screen's contents unless the condition holds. */
    protected fun requireThat(condition: Boolean, why: String) {
        if (!condition) fail("$why\n${dump()}")
    }

    /** Waits until the condition holds, polling as the app redraws, and fails with the screen's contents if it never does. */
    protected fun requireSoon(why: String, timeout: Long = WAIT_MS, condition: () -> Boolean) {
        requireThat(soon(timeout, condition), why)
    }

    protected fun soon(timeout: Long = WAIT_MS, condition: () -> Boolean): Boolean {
        val deadline = SystemClock.uptimeMillis() + timeout
        while (true) {
            // A node read during a redraw goes stale; the next reading finds the redrawn one.
            if (runCatching(condition).getOrDefault(false)) return true
            if (SystemClock.uptimeMillis() > deadline) return false
            SystemClock.sleep(200)
        }
    }

    // A test that changed the emulator's own settings puts them back: the job's next journey, perhaps another area's,
    // runs on the same emulator, and the runner reinstalls only the app.
    @After fun putTheEmulatorBack() {
        // A step outside a fact that stops the journey leaves its missed facts unreported; the log keeps their names.
        for (one in missed) Log.w("TalkJourney", "missed fact: ${one.lineSequence().take(2).joinToString(" | ")}")
        device.executeShellCommand("cmd uimode night no")
        runCatching { device.setOrientationNatural(); device.unfreezeRotation() }
    }

    /** The iPhone's `launchJoined`: the join screen, the typed join, and the join card on the stage. */
    protected fun launchJoined() {
        launchFresh()
        join()
        cardTitle(JOIN_CARD)
    }

    /** The iPhone's `launchWithLastTurn`: the hero card alone on the stage and the harbour ask sent as the last turn. */
    protected fun launchWithLastTurn(): JSONObject {
        launchJoined()
        home("empty-cards")
        cardTitle(home("hero-card").getString("title"))
        val fixture = home("talk-fixture")
        sendMessage(fixture.getString("text"))
        val sent = home("talk-sent")
        requireThat(sent.getJSONObject("lastTurn").optString("you") == fixture.getString("text"), "The Mac keeps the ask as the last turn: $sent")
        requireVisible(By.res("last-turn-you"), "the ask as the last turn")
        return fixture
    }

    /**
     * The iPhone's terminate and launch: the app's window closed, as a person swipes it away from Recents, then the app
     * started from the launcher and back in reach. The window closes before the new one starts: a new window started over
     * a live one is INF-11187's case, where the old window's stop lands after the new one's start and leaves it out of reach.
     */
    protected fun relaunch() {
        instrumentation.runOnMainSync {
            val monitor = ActivityLifecycleMonitorRegistry.getInstance()
            listOf(Stage.RESUMED, Stage.PAUSED, Stage.STARTED).flatMap { monitor.getActivitiesInStage(it) }.forEach { it.finishAndRemoveTask() }
        }
        waitForStop()
        launch()
        reach()
        requireThat(waitForGone(By.res("reach-line"), OUT_OF_REACH_MS), "The app never came back in reach after its relaunch")
    }

    /** The emulator in dark or light, as the iPhone's `appearance-dark` and `appearance-light` set the simulator's. */
    protected fun night(dark: Boolean) {
        device.executeShellCommand("cmd uimode night ${if (dark) "yes" else "no"}")
        device.waitForIdle()
    }

    /** The iPhone's relaunch pair: a dark and a light launch, each bringing the last turn back. */
    protected fun relaunchPair() {
        for (dark in listOf(true, false)) {
            night(dark)
            relaunch()
            requireVisible(By.res("last-turn-you"), "the last turn after a relaunch in ${if (dark) "dark" else "light"}")
            picture(if (dark) "talk-hero-dark" else "talk-hero-light")
        }
    }

    /**
     * The iPhone's `appearances`: a picture in light and in dark, with what it shows still there after each change. Android
     * draws the activity again for the new night mode, so the view's state must outlive that.
     */
    protected fun appearances(name: String, showing: BySelector, why: String) {
        picture("$name-light")
        night(true)
        requireVisible(showing, "$why, in dark")
        picture("$name-dark")
        night(false)
        requireVisible(showing, "$why, back in light")
    }

    /**
     * Puts words in one of the app's text fields as the keyboard would leave them. The words go in through the field's own
     * set-text action, as dictation's do, so no on-screen keyboard rises over the controls the next step presses.
     */
    protected fun type(field: BySelector, words: String) {
        requireVisible(field, "the field $field").text = words
        requireSoon("The field $field never held \"$words\"") { wordsIn(device.findObject(field)) == words }
    }

    /** Types a message in Home's box and sends it with Send, once Send can be pressed. */
    protected fun sendMessage(words: String) {
        type(By.res("message-input"), words)
        requireSoon("Send never lit for \"$words\"") { device.findObject(By.res("send-button"))?.isEnabled == true }
        tap(By.res("send-button"))
    }

    /** A node's words: its own text, or else its descendants' joined, since a Compose control keeps its label in a child. */
    protected fun wordsIn(node: UiObject2?): String {
        node ?: return ""
        node.text?.takeIf { it.isNotEmpty() }?.let { return it }
        return node.findObjects(By.textStartsWith("")).mapNotNull { it.text?.takeIf(String::isNotEmpty) }.joinToString(" ")
    }

    protected fun requireWords(selector: BySelector, words: String, why: String, timeout: Long = WAIT_MS) {
        requireSoon("$why: it read \"${runCatching { wordsIn(device.findObject(selector)) }.getOrDefault("")}\", not \"$words\"", timeout) {
            wordsIn(device.findObject(selector)) == words
        }
    }

    /** The Compose control a label sits in: a disabled entry or button reads disabled only on its clickable node. */
    protected fun control(node: UiObject2): UiObject2 {
        var at: UiObject2? = node
        repeat(4) {
            val shown = at ?: return node
            if (shown.isClickable) return shown
            at = shown.parent
        }
        return node
    }

    protected fun count(selector: BySelector): Int = device.findObjects(selector).size

    /** A key pressed on the emulator's hardware keyboard with Ctrl, and Shift when asked. */
    protected fun pressCtrl(key: Int, shift: Boolean = false) {
        val meta = KeyEvent.META_CTRL_ON or KeyEvent.META_CTRL_LEFT_ON or
            (if (shift) KeyEvent.META_SHIFT_ON or KeyEvent.META_SHIFT_LEFT_ON else 0)
        device.pressKeyCode(key, meta)
        device.waitForIdle()
    }

    // ---- A task row's long press

    /** One entry of a row's long press menu by its name; the line under the name, what it does or why not, may follow. */
    protected fun move(name: String): BySelector =
        By.text(Pattern.compile("^" + Pattern.quote(name) + "([\\n,].*)?$", Pattern.DOTALL))

    protected fun openMoves(id: String) {
        requireVisible(By.res("task-$id"), "the row task-$id").longClick()
        requireVisible(move("Open record"), "the moves of task-$id")
    }

    protected fun closeMoves() {
        back()
        requireThat(waitForGone(move("Open record")), "The row's moves closed")
    }

    protected fun moveEnabled(name: String): Boolean = control(requireVisible(move(name), "the move $name")).isEnabled

    // ---- A card

    /**
     * The card's own scroller, which holds its title, body and choices, tagged with the card's id. It is found by that tag,
     * not by the title inside it, which an integration's ask does not draw and which scrolls away.
     */
    protected fun cardScroller(): UiObject2? =
        // The pager shows the neighbouring cards' edges a few pixels wide; the shown card's scroller is the widest.
        device.findObjects(By.res(Pattern.compile("card-.+")).clazz("android.widget.ScrollView"))
            .filter { inScreen(it.visibleBounds) && it.visibleBounds.width() > 0 }.maxByOrNull { it.visibleBounds.width() }

    /**
     * Brings something on the shown card into view, scrolling the card's scroller from its top down a step at a time, as a
     * person reads down to it. Another scroller, such as a sheet's, is read from where it stands: a sheet scrolled up past
     * its top is dragged down and closes.
     */
    protected fun reveal(selector: BySelector, why: String, scroller: (() -> UiObject2?)? = null): UiObject2 {
        val within = scroller ?: { cardScroller() }
        // A web body's part wholly past the scroller keeps its unclipped bounds, so a part below the card's view, under the
        // message box, reads as on screen; a tap lands where its centre is, which must be inside the scroller's view.
        fun shown(): UiObject2? = runCatching {
            device.findObject(selector)?.takeIf { node ->
                val place = node.visibleBounds
                val view = within()?.visibleBounds
                inScreen(place) && place.height() > 0 && (view == null || view.contains(place.centerX(), place.centerY()))
            }
        }.getOrNull()
        shown()?.let { return it }
        val first = within() ?: return requireVisible(selector, why)
        if (scroller == null) runCatching { first.scroll(Direction.UP, 4f) }
        repeat(REVEAL_STEPS) {
            shown()?.let { return it }
            // UiObject2.scroll's answer reads a Compose scroll as finished after its first step, so the step is judged by
            // whether the scroller's parts moved. Every part inside counts: a card's web body is taller than the scroller,
            // so its own bounds, clipped to the scroller, stay the same as the card moves.
            val before = places(within)
            runCatching { within()?.scroll(Direction.DOWN, 0.4f) }
            device.waitForIdle()
            if (places(within) == before) return shown() ?: requireVisible(selector, why)
        }
        return requireVisible(selector, why)
    }

    private fun places(scroller: () -> UiObject2?): List<Rect> =
        runCatching { scroller()?.findObjects(By.pkg(PACKAGE))?.map { it.visibleBounds }.orEmpty() }.getOrDefault(emptyList())

    protected fun inScreen(bounds: Rect): Boolean =
        bounds.left >= -1 && bounds.top >= -1 && bounds.right <= device.displayWidth + 1 && bounds.bottom <= device.displayHeight + 1

    /** Waits until the shown card's choice can be pressed: its footer lights once the body has drawn. */
    protected fun waitUntilEnabled(selector: BySelector, why: String, timeout: Long = 20_000) {
        requireSoon("$why never lit", timeout) { device.findObject(selector)?.let { control(it).isEnabled } == true }
    }

    /**
     * Every piece of words on screen with where it is drawn, the card body's parts below its view included: a WebView
     * publishes its whole page with each part's place on screen, but UiAutomator's own search sees only what is in view.
     */
    protected fun allWords(): List<Pair<String, Rect>> = pageParts().map { it.words to it.place }

    /** One piece of words on screen: where it is drawn and what kind of part says it, such as a CheckBox for a tick. */
    protected data class PagePart(val words: String, val place: Rect, val kind: String) {
        override fun toString() = "$words | $kind | $place"
    }

    protected fun pageParts(): List<PagePart> {
        val found = mutableListOf<PagePart>()
        eachNode { node ->
            val words = node.text?.toString()?.takeIf { it.isNotBlank() } ?: node.contentDescription?.toString()?.takeIf { it.isNotBlank() }
            if (words != null) found += PagePart(words, Rect().also(node::getBoundsInScreen), node.className?.toString()?.substringAfterLast('.').orEmpty())
            true
        }
        return found
    }

    /**
     * Visits every node in every window, read fresh, until [visit] answers false. Each node is refreshed: the accessibility
     * cache can keep a WebView part's old words after its page script changes them.
     */
    protected fun eachNode(visit: (AccessibilityNodeInfo) -> Boolean) {
        var going = true
        fun walk(node: AccessibilityNodeInfo?, depth: Int) {
            if (node == null || depth > 80 || !going || !node.refresh()) return
            going = visit(node)
            for (index in 0 until node.childCount) walk(node.getChild(index), depth + 1)
        }
        val windows = instrumentation.uiAutomation.windows
        if (windows.isEmpty()) walk(instrumentation.uiAutomation.rootInActiveWindow, 0)
        for (window in windows) walk(window.root, 0)
    }

    /** Words anywhere in the card's page, in view or not. */
    protected fun requireWordsOnPage(words: String, why: String, timeout: Long = WAIT_MS) {
        if (soon(timeout) { device.hasObject(By.text(words)) || allWords().any { it.first == words } }) return
        // The screen's dump leaves out the parts it reads as hidden; the message lists every part the check read.
        fail("$why: no \"$words\" on the page, whose parts read:\n" + pageParts().joinToString("\n").take(PAGE_WORDS_LIMIT))
    }

    // ---- Photos

    /** The photo this journey put in the library, once it has. */
    protected var libraryPhoto: Uri? = null
        private set

    /**
     * Puts one photo in the emulator's library, where the system Photo Picker finds it: a picture of the screen, kept as a
     * JPEG as a camera keeps one, standing in for the simulator library's own photo.
     */
    protected fun putPhotoInLibrary(): Uri {
        libraryPhoto?.let { return it }
        val resolver = instrumentation.targetContext.contentResolver
        val values = ContentValues().apply {
            put(MediaStore.Images.Media.DISPLAY_NAME, "harbour-${System.currentTimeMillis()}.jpg")
            put(MediaStore.Images.Media.MIME_TYPE, "image/jpeg")
            put(MediaStore.Images.Media.RELATIVE_PATH, "Pictures/Journeys")
        }
        val uri = requireNotNull(resolver.insert(MediaStore.Images.Media.EXTERNAL_CONTENT_URI, values)) { "The library took no photo" }
        val shot: Bitmap = requireNotNull(instrumentation.uiAutomation.takeScreenshot()) { "No picture of the screen" }
        resolver.openOutputStream(uri)!!.use { shot.compress(Bitmap.CompressFormat.JPEG, 90, it) }
        libraryPhoto = uri
        return uri
    }

    /**
     * Chooses the library's newest photo through the system Photo Picker a button opens, and waits for its chip, which shows
     * once the app read the photo's bytes.
     */
    protected fun choosePhoto(button: BySelector, chip: String) {
        putPhotoInLibrary()
        val before = count(By.res(chip))
        tap(button)
        val photo = requireVisible(PICKED_PHOTO, "a photo in the system's Photo Picker", 20_000)
        photo.click()
        // The picker the app opens takes several photos, so a pick waits for Add; a picker taking one returns at the tap.
        waitFor(PICKER_ADD, 5_000)?.click()
        requireSoon("The photo's chip never showed", 30_000) { count(By.res(chip)) > before }
    }

    // ---- The home's answers

    protected fun strings(array: JSONArray): List<String> = List(array.length()) { array.getString(it) }

    protected fun objects(array: JSONArray): List<JSONObject> = List(array.length()) { array.getJSONObject(it) }

    protected fun writes(answer: JSONObject): List<JSONObject> = objects(answer.getJSONArray("writes"))

    /** A write's arguments, when each is a string. */
    protected fun stringArgs(write: JSONObject): List<String>? {
        val args = write.optJSONArray("args") ?: return null
        return List(args.length()) { args.opt(it) as? String ?: return null }
    }

    // ---- The app's language

    /** The app's own language, as a person sets it on its page in Android's Settings, then the app opened again. */
    protected fun speak(tags: String) {
        instrumentation.runOnMainSync {
            instrumentation.targetContext.getSystemService(LocaleManager::class.java).applicationLocales =
                if (tags.isEmpty()) LocaleList.getEmptyLocaleList() else LocaleList.forLanguageTags(tags)
        }
        device.waitForIdle()
        relaunch()
    }

    companion object {
        const val JOIN_CARD = "Your phone is reading your Mac"
        private const val REVEAL_STEPS = 16
        private const val PAGE_WORDS_LIMIT = 6_000

        /** A library photo's tile in the system Photo Picker: its description starts with what it is. */
        val PICKED_PHOTO: BySelector = By.desc(Pattern.compile("(?i)^(photo|image|screenshot)\\b.*")).pkg(Pattern.compile("^(?!$PACKAGE$).*"))
        val PICKER_ADD: BySelector = By.text(Pattern.compile("(?i)^(add|done)( \\(\\d+\\))?$")).pkg(Pattern.compile("^(?!$PACKAGE$).*"))
    }
}
