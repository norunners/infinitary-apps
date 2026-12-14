package com.getinfinitary.app.journeys

import android.graphics.Rect
import android.os.SystemClock
import android.view.accessibility.AccessibilityNodeInfo
import android.view.accessibility.AccessibilityWindowInfo
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.uiautomator.By
import androidx.test.uiautomator.BySelector
import androidx.test.uiautomator.UiObject2
import com.getinfinitary.kit.PhoneSession
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertTrue
import org.junit.Assert.fail
import org.junit.Test
import org.junit.runner.RunWith
import java.net.Socket
import java.net.URI

/**
 * The `google` part (scripts/android-test-plan.ts), what the iPhone's `testGoogleSignInAndOut` checks: INF-3454's phone
 * part, the captain's choices where=settings ("A Google row in the phone's Settings, showing who is signed in, with Sign
 * in and Sign out") and how=catch ("Catch it in the app, with pasting the address as the fallback, like the computers"),
 * and INF-6342's setup-on-phone ("Bring the client file setup to the phone itself").
 *
 * Data: the test home signs in to a stand-in Google (tests/helpers/phoneGoogle.ts), whose page the test approves as the
 * person's browser would. Unlike the iPhone's simulator, the emulator has its own loopback address, so the phone catches
 * the return there: the test plays the browser and asks the phone's listener for the address Google sent it back to,
 * once with the app away longer than the connection is usually kept and after the window was made again. The
 * second sign-in loses the computer as the browser comes back, so the phone asks for the address and the pasted way runs
 * end to end too.
 *
 * Completion: the home keeps the person's own client and the sign-in, the row names its account, Google Cloud's steps
 * check again on the return, and Sign out removes it there. Then, as the iPhone's talk-drafts part checks, an older
 * computer the phone only reads offers its own update under the message box, Update asks first, and the home takes
 * Update and Update later.
 */
@RunWith(AndroidJUnit4::class)
class GoogleJourney : Journey() {
    private val section = By.res("google-section")
    private val account = By.res("google-account")
    private val line = By.res("google-client-state")
    // A BySelector's setters change the selector they are called on, so each use builds its own.
    private val next: BySelector get() = By.res("google-client-next")

    @Test fun signsInAndOut() {
        launchFresh()
        join()
        press(By.res("settings-button"))
        reveal(By.res("settings-integrations").hasDescendant(By.text("Google: Not signed in")), "Integrations names Google", 20_000)
        press(By.res("settings-integrations"))
        val setUp = By.res("google-set-up").hasDescendant(By.text("Set up"))
        reveal(setUp, "With no client kept, Sign in is Set up", 20_000)
        picture("google-signed-out")

        // The setup comes first: a file that is not Google's is refused, and the computer keeps nothing.
        press(By.res("google-set-up"))
        reveal(By.res("google-setup-file"), "The setup shows its file field")
        reveal(By.text("Set up your own Google connection"), "The setup names itself")
        reveal(By.res("google-setup-page"), "The setup opens Google's page")
        assertFalse("Nothing to keep yet", reveal(By.res("google-setup-keep"), "Keep").isEnabled)
        picture("google-setup")
        typeInto(By.res("google-setup-file"), "client_id=1", hidden = true)
        press(By.res("google-setup-keep").enabled(true))
        val problem = reveal(By.res("google-setup-problem"), "The computer refuses a file that is not Google's", 20_000)
        assertTrue(problem.text, problem.text.startsWith("That isn't a Google client file."))
        val unkept = googleState()
        assertFalse(unkept.getBoolean("kept"))
        picture("google-setup-refused")

        // The client file Google gives is kept on the computer, and the sign-in goes on to Google's notice.
        val own = unkept.getJSONObject("own")
        typeInto(By.res("google-setup-file"), own.getString("file"), hidden = true)
        press(By.res("google-setup-keep").enabled(true))
        reveal(By.res("google-accept"), "Google's notice follows the kept file")
        reveal(By.text("Before you connect Google"), "The notice names itself")
        val unasked = googleState()
        assertEquals("Nothing is asked of the computer before Accept", 0, unasked.getInt("pages"))
        assertTrue(unasked.getBoolean("kept"))
        picture("google-notice")
        // INF-7009, the captain's answer 2a ("Keep Gmail and Calendar; Drive waits for a new sign-in"): this first sign-in
        // leaves Drive unticked on Google's page.
        home("google-without-drive")
        press(By.res("google-accept"))

        // The computer's sign-in opened its page for this phone, which shows it in the phone's browser and listens.
        awaitPage(1)
        val asked = googleState()
        assertEquals("Google's page names the person's own client", own.getString("id"), asked.getString("client"))
        returnToApp()
        reveal(By.res("google-waiting"), "The row waits for the browser")
        assertFalse("A caught return asks for no address", exists(By.res("google-paste")))
        picture("google-waiting")
        val approved = home("google-approve")

        // The browser comes back from another sign-in: the computer refuses it, and the sign-in still waits.
        val refusedReturn = browse(approved.getString("other"))
        assertNotEquals("The waiting sign-in refuses another sign-in's return", 200, refusedReturn)
        reveal(By.res("google-waiting"), "The sign-in still waits for its own return")

        // Turning the phone makes the window again; the waiting sign-in and the Integrations page are still there.
        device.setOrientationLeft()
        reveal(By.res("google-waiting"), "The sign-in still waits after the window is made again", 20_000)
        device.setOrientationNatural()
        reveal(By.res("google-waiting"), "The sign-in still waits once the phone is upright again", 20_000)

        // The browser's own return reaches the computer through the phone, though the app has been away longer than the
        // connection is usually kept; back in the app, the row names who it is.
        leaveAndComeBack {
            SystemClock.sleep(PhoneSession.AWAY_KEEP_MS + 5_000)
            assertEquals("The browser hears the sign-in's own page", 200, browse(approved.getString("address")))
        }
        val signedIn = reveal(account, "The row names the account", 30_000)
        val kept = googleState()
        val who = kept.getString("account")
        assertTrue(signedIn.text, signedIn.text.contains(who))
        assertTrue(kept.getBoolean("withoutDrive"))
        // The row keeps the sign-in and says quietly that Drive, Docs and Sheets were left out, with Sign in again.
        lineSays("Drive, Docs and Sheets not added")
        val detail = reveal(By.res("google-client-detail"), "The row says what the sign-in left out")
        assertTrue(detail.text, detail.text.startsWith("Your Google sign-in on Test Mac mini leaves out Drive, Docs and Sheets."))
        reveal(next.hasDescendant(By.text("Sign in again")), "The row offers Sign in again")
        picture("google-signed-in-without-drive")

        // Sign in again with every box ticked. The computer goes away as the browser comes back, so the return cannot
        // reach it: the browser is told so, and the phone asks for the address instead, as the computers do.
        home("google-every-box")
        press(next)
        press(By.res("google-accept"))
        awaitPage(2)
        returnToApp()
        reveal(By.res("google-waiting"), "The row waits for the browser")
        val again = home("google-approve")
        home("offline")
        assertEquals("A return that cannot reach the computer says so to the browser", 502, browse(again.getString("address")))
        reveal(By.res("google-paste"), "The phone asks for the address instead", 20_000)
        // Home's reach line sits under the sheet, so the journey closes Settings to see the phone back in reach; the
        // waiting sign-in outlives the sheet.
        home("online")
        closeSettings()
        reach()
        if (!waitForGone(By.res("reach-line"), 30_000)) fail("The phone never came back in reach\n${dump()}")
        openIntegrations()
        reveal(By.res("google-paste"), "The sign-in still asks for the address after Settings closed")
        typeInto(By.res("google-paste"), again.getString("other"))
        press(By.res("google-paste-send").enabled(true))
        reveal(By.res("google-paste-refused"), "Another sign-in's address is refused", 20_000)
        assertTrue("The sign-in still waits for its own return", exists(By.res("google-paste")))
        picture("google-paste-refused")
        typeInto(By.res("google-paste"), again.getString("address"))
        press(By.res("google-paste-send").enabled(true))
        // The stand-in's client in Testing brings back the date it stops, a line that outranks the Drive line.
        if (!waitUntil(30_000) { textOf(line)?.startsWith("Stops ") == true }) fail("The row never named the day Google stops\n${dump()}")
        assertTrue(reveal(account, "The row still names the account").text.contains(who))
        assertFalse(googleState().getBoolean("withoutDrive"))
        picture("google-signed-in")

        // INF-7012's piece 1: a row line with a link appears when Google refuses an unmarked client; the row keeps its
        // sign-in. The phone reads its computer's rows as Settings opens, so Settings opens again after each answer.
        assertEquals("agent", home("google-agent-refused").getString("refused"))
        openIntegrationsAgain()
        lineSays("Mark your client for agents")
        assertTrue(textOf(By.res("google-client-detail"))!!.startsWith("Google's Gmail, Calendar and Drive servers only take a client marked"))
        reveal(next.hasDescendant(By.text("Open Google Cloud")).enabled(true), "Google Cloud's page reads nothing on the computer")
        picture("google-agent-refused")
        // INF-7536's A4 and A6: the row's button opens Google Cloud; once the person marks the client there and comes
        // back, the phone asks its computer to check again, and the row says Google takes the client.
        press(next)
        leaveAndComeBack { assertTrue("Google's next answer clears the line", home("google-agent-marked").isNull("refused")) }
        val cleared = reveal(By.res("google-client-cleared"), "The row says Google takes the client", 30_000)
        assertEquals("Google now takes your client.", cleared.text)
        reveal(next.hasDescendant(By.text("Set up again")), "The client's own line comes back", 20_000)

        // INF-7536's A5 and A6: the return check still finds Calendar off and the row waits; the computer's own
        // follow-up check then sees it on, and the phone's row says so.
        val off = home("google-calendar-off").getJSONArray("off")
        assertEquals(listOf("calendar"), (0 until off.length()).map { off.getString(it) })
        openIntegrationsAgain()
        lineSays("Turn on Calendar")
        reveal(next.hasDescendant(By.text("Turn on in Google Cloud")), "The row offers Google Cloud's switch")
        picture("google-service-off")
        press(next)
        leaveAndComeBack {}
        if (!waitUntil(30_000) { textOf(By.res("google-client-detail"))?.startsWith("Google has not switched it on yet") == true }) {
            fail("The row never said it waits for Google\n${dump()}")
        }
        picture("google-service-waiting")
        assertEquals(0, home("google-calendar-on").getJSONArray("off").length())
        assertEquals("Calendar is on.", reveal(By.res("google-client-cleared"), "The follow-up check clears the line", 60_000).text)
        picture("google-service-cleared")

        press(By.res("google-sign-out"))
        press(By.res("google-sign-out-confirm"))
        // Removing Google forgets the person's own client too (docs/integrations.md), so the row offers Set up again.
        reveal(setUp, "Signed out, the row offers Set up", 20_000)
        val signedOut = googleState()
        assertTrue(signedOut.isNull("account"))
        assertFalse(signedOut.getBoolean("kept"))

        closeSettings()
        checkUpdateFromAfar()
    }

    /**
     * INF-4012's direction 1 (docs/android.md, "Updating the computer"), which the iPhone checks inside talk-drafts:
     * reading only, the phone still brings the older computer up to date. The test home stands in for an updater with a
     * newer version out, and Update asks first, naming the running work. A phone that only reads re-reads the update
     * every few seconds, so the line follows each change to the home in place.
     */
    private fun checkUpdateFromAfar() {
        home(
            "home-update",
            body = """{"version":"0.7.2-alpha.585","channel":"alpha","offered":"0.7.2-alpha.590","step":"offered","waitingFor":[],"stops":{"tasks":["Check the phone connection"],"jobs":0},"problem":null}""",
        )
        switchHome("older-home")
        updateLineSays("Test Mac mini has 0.7.2-alpha.590 ready.")
        val update = { By.res("home-update").hasDescendant(By.text("Update Test Mac mini")) }
        requireVisible(update(), "Update names the computer", 20_000)
        picture("home-update-offered")
        tap(update())
        requireVisible(By.res("home-update-confirm"), "Update asks first")
        assertTrue("The question names the computer and the version", exists(By.text("Update Test Mac mini to 0.7.2-alpha.590?")))
        assertTrue("The question names the running work that finishes first", exists(By.textContains("Check the phone connection")))
        picture("home-update-confirm")
        tap(By.res("home-update-confirm"))
        if (!waitUntil(20_000) { textOf(By.res("home-update-line"))?.startsWith("Saving work on Test Mac mini.") == true }) {
            fail("After Update the line never said the computer saves its work\n${dump()}")
        }
        requireVisible(By.res("home-update-later"), "While it saves, Update later is offered")
        picture("home-update-saving")
        tap(By.res("home-update-later"))
        requireVisible(update(), "Update later keeps the version, and Update is offered again", 20_000)
        val asks = home("home-update-state", method = "GET").getJSONArray("asks")
        val sent = (0 until asks.length()).map { asks.getString(it) }.filter { it != "inf:home-update:status" }
        assertEquals("The older home took Update, then Update later", listOf("inf:home-update:install", "inf:home-update:later"), sent)
        home("home-update", body = "")
        // Back on the computer's own updater, nothing is offered from afar; the phone reads it on its next poll.
        updateLineSays("This copy is updated at the computer itself, not from afar.")
        if (!waitForGone(By.res("home-update"))) fail("With nothing offered from afar, Update never left\n${dump()}")
    }

    /**
     * Turns the test home into another computer and waits until this phone has reached it: the home counts the phone in
     * reach once more, and the phone's reach line leaves. The reach line keeps saying In reach through its grace while
     * the phone redials, so it cannot tell the new home from the old one.
     */
    private fun switchHome(command: String) {
        val before = readings().getInt("connections")
        home(command)
        if (!waitUntil(OUT_OF_REACH_MS + REACH_MS) { readings().getInt("connections") > before }) {
            fail("After $command, the phone never reached the test home again\n${dump()}")
        }
        reach()
        if (!waitForGone(By.res("reach-line"), REACH_MS)) fail("The computer never came back in reach\n${dump()}")
    }

    private fun updateLineSays(words: String) {
        var said: String? = null
        if (!waitUntil(20_000) { textOf(By.res("home-update-line")).also { said = it } == words }) {
            fail("The line under the message box never said \"$words\": \"$said\"\n${dump()}")
        }
    }

    /**
     * Finds `selector` in the sheet that holds it, scrolling the sheet's page by its accessibility action, as a screen
     * reader does: a small phone shows only part of the setup and the notice, and a swipe at the page's top would drag
     * the sheet itself down and close it.
     */
    private fun reveal(selector: BySelector, why: String = "$selector", timeout: Long = WAIT_MS): UiObject2 {
        val deadline = SystemClock.uptimeMillis() + timeout
        var last = false
        while (true) {
            waitFor(selector, 1_000)?.let { return it }
            val page = PAGES.firstOrNull { pageNode(it) != null }
            if (page != null) {
                for (forward in listOf(true, false)) {
                    repeat(MOST_SCROLLS) {
                        // A scroll can outlast the wait after it and bring `selector` in only once that wait gave up. A
                        // scroll then, backward once the page's end is reached, would carry it straight back out.
                        device.findObject(selector)?.let { return it }
                        if (!scrollPage(page, forward)) return@repeat
                        device.waitForIdle()
                        waitFor(selector, 500)?.let { found -> return found }
                    }
                }
            }
            if (last) fail("Never showed: $why\n${dump()}")
            // A pass takes longer than a short wait, and what shows mid-pass can sit where the pass already scrolled
            // by, so one whole pass more runs after the deadline before the wait gives up.
            last = SystemClock.uptimeMillis() > deadline
        }
    }

    /**
     * Presses `selector` once two readings in a row of where it stands agree, as the iPhone's `waitForSteadyTarget`
     * waits. The page `reveal` scrolls keeps moving for a moment after each scroll action, and a press on a moving page
     * only stops it, so a button pressed as soon as a scroll brings it into view takes no press. Each reading reveals the
     * button again, so one the settling page carried back out of view is scrolled to once more.
     */
    private fun press(selector: BySelector, timeout: Long = WAIT_MS): UiObject2 {
        val why = "something to press: $selector"
        var target = reveal(selector, why, timeout)
        var last: Rect? = null
        val deadline = SystemClock.uptimeMillis() + WAIT_MS
        while (true) {
            val now = runCatching { target.visibleBounds }.getOrNull()
            if (now != null && now == last) return target.also { it.click() }
            if (SystemClock.uptimeMillis() > deadline) fail("Never held still to be pressed: $selector\n${dump()}")
            last = now
            SystemClock.sleep(READING_MS)
            target = reveal(selector, why)
        }
    }

    private fun pageNode(tag: String): AccessibilityNodeInfo? {
        fun find(node: AccessibilityNodeInfo?): AccessibilityNodeInfo? {
            node ?: return null
            if (node.viewIdResourceName == tag) return node
            for (index in 0 until node.childCount) find(node.getChild(index))?.let { return it }
            return null
        }
        return instrumentation.uiAutomation.windows.firstNotNullOfOrNull { find(it.root) }
    }

    private fun scrollPage(tag: String, forward: Boolean): Boolean =
        pageNode(tag)?.performAction(
            if (forward) AccessibilityNodeInfo.ACTION_SCROLL_FORWARD else AccessibilityNodeInfo.ACTION_SCROLL_BACKWARD,
        ) == true

    private fun googleState(): JSONObject = home("google-state", method = "GET")

    /** Waits until the computer opened its `count`th sign-in page for this phone. */
    private fun awaitPage(count: Int) {
        if (!waitUntil(20_000) { googleState().getInt("pages") >= count }) fail("The computer never opened sign-in page $count\n${dump()}")
    }

    /**
     * Google's page opens in the phone's browser over the app; the person comes back to the app with Back, as the test
     * does once the browser shows. An emulator with no browser leaves the app in front, where Back is not pressed.
     */
    private fun returnToApp() {
        SystemClock.sleep(BROWSER_MS)
        repeat(4) {
            if (waitFor(section, 2_000) != null) return
            back()
        }
        reveal(section, "The app comes back from the browser")
    }

    /**
     * The browser's request for the address Google sent it back to, on this phone's own loopback address where the app
     * listens: the status the browser hears.
     */
    private fun browse(address: String): Int {
        val target = URI(address)
        val path = (target.rawPath.ifEmpty { "/" }) + (target.rawQuery?.let { "?$it" } ?: "")
        Socket("127.0.0.1", target.port).use { socket ->
            socket.soTimeout = 30_000
            val request = "GET $path HTTP/1.1\r\nHost: 127.0.0.1:${target.port}\r\nAccept: text/html\r\nConnection: close\r\n\r\n"
            socket.getOutputStream().apply { write(request.toByteArray(Charsets.US_ASCII)); flush() }
            val head = socket.getInputStream().readBytes().toString(Charsets.UTF_8).substringBefore("\r\n")
            return head.split(" ").getOrNull(1)?.toIntOrNull() ?: fail("The browser heard no answer: $head").let { 0 }
        }
    }

    /**
     * Google Cloud opens outside the app; the person does what it asks there (`there`) and comes back to the app. Home
     * puts the browser away whichever opened it, and the launcher's icon brings the app back.
     */
    private fun leaveAndComeBack(there: () -> Unit) {
        SystemClock.sleep(BROWSER_MS)
        device.pressHome()
        waitForStop()
        there()
        bringBack()
        repeat(3) {
            if (waitFor(section, 2_000) != null) return
            back()
        }
        reveal(section, "The app comes back to Integrations")
    }

    private fun openIntegrationsAgain() {
        closeSettings()
        openIntegrations()
        reveal(account, "The row names the account", 20_000)
    }

    private fun closeSettings() {
        back()
        reveal(By.res("settings-integrations"), "Back from Integrations shows the list")
        back()
        if (!waitForGone(By.res("settings-sheet"))) fail("Settings never closed\n${dump()}")
    }

    private fun openIntegrations() {
        press(By.res("settings-button"))
        press(By.res("settings-integrations"), 20_000)
    }

    private fun lineSays(words: String) {
        var said: String? = null
        if (!waitUntil(20_000) { textOf(line).also { said = it } == words }) fail("The row's line never said \"$words\": \"$said\"\n${dump()}")
    }

    /** Sets a field's words; a hidden field draws dots, so only a shown one is read back. */
    private fun typeInto(field: BySelector, words: String, hidden: Boolean = false) {
        reveal(field, "$field").text = words
        if (!hidden && !waitUntil(5_000) { textOf(field) == words }) fail("$field never took the words\n${dump()}")
        // The keyboard can cover the buttons under the field on a small screen; Back with no keyboard would close the sheet.
        val keyboard = { instrumentation.uiAutomation.windows.any { it.type == AccessibilityWindowInfo.TYPE_INPUT_METHOD } }
        if (keyboard()) {
            back()
            waitUntil(5_000) { !keyboard() }
        }
    }

    private fun textOf(selector: BySelector): String? = runCatching { waitFor(selector, 1_000)?.text }.getOrNull()

    private fun waitUntil(timeout: Long, fact: () -> Boolean): Boolean {
        val deadline = SystemClock.uptimeMillis() + timeout
        while (SystemClock.uptimeMillis() < deadline) {
            if (runCatching(fact).getOrDefault(false)) return true
            SystemClock.sleep(200)
        }
        return false
    }

    private companion object {
        /** Long enough for the browser to take the front once it opens, so Back reaches it and not the app. */
        const val BROWSER_MS = 3_000L
        /** The pages a Google step can sit in, innermost first: the setup, the notice, then Settings itself. */
        val PAGES = listOf("google-setup", "google-notice", "settings-sheet")
        const val MOST_SCROLLS = 12
        /** How far apart `press` reads a button's place: two readings this far apart that agree mean the page has stopped. */
        const val READING_MS = 200L
    }
}
