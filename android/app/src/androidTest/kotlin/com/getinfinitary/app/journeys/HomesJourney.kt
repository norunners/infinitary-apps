package com.getinfinitary.app.journeys

import android.os.SystemClock
import android.view.KeyEvent
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.uiautomator.By
import androidx.test.uiautomator.Direction
import androidx.test.uiautomator.Until
import androidx.test.uiautomator.UiObject2
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Assert.fail
import org.junit.Test
import org.junit.runner.RunWith
import java.util.regex.Pattern

/**
 * The `homes` part (scripts/android-test-plan.ts), what the iPhone's `testSeveralComputers` checks of several computers
 * (docs/android.md, "Several computers"): one phone keeps two computers it joined, shows one at a time and switches with
 * one press, never by itself. Card alerts are the `push` part's, and the phone's own network path belongs to the
 * iPhone's part alone: an emulator test cannot take the phone's network away.
 *
 * Data: the test home and a second real home in a process of its own (tests/helpers/phoneSecondHome.ts), each with its
 * own key, port and link. Completion: Settings names the computer shown in reach, Add another computer joins the
 * second by its pasted link, each computer shows only its own cards, the other's row says whether it answers as its home
 * goes away and comes back with no switch, Enter on the row shows it in reach again, the first computer's own theme,
 * worn, stays worn and listed while the second shows and through a relaunch and goes back to Dark once the first
 * removes it, both stay kept through a relaunch, and leaving each in turn ends on the first screen with no line saying
 * a computer removed the phone.
 */
@RunWith(AndroidJUnit4::class)
class HomesJourney : Journey() {
    private val firstName = "Test Mac mini"

    private companion object {
        /** The test home's own theme (tests/helpers/phoneSettings.ts). */
        const val OWN_THEME = "Old terminal"
        /** How long a Leave is watched for a removal line, past the computer's close of the left connection. */
        const val NO_REMOVAL_MS = 6_000L
    }

    @Test fun severalComputers() {
        launchFresh()
        join()
        cardTitle("Your phone is reading your Mac")
        shows(firstName)

        val second = home("second-home")
        val secondControl = second.getString("control")
        val secondName = second.getString("name")

        // Add another computer opens the first screen's ways in, with Cancel back to the computer shown, which reaches
        // its computer again.
        tap(By.res("settings-button"))
        tap(By.res("settings-computer"))
        tap(By.res("add-computer"))
        requireVisible(By.res("join-cancel"), "Add another computer offers Cancel")
        requireAbsent(By.res("open-sample"), "Adding offers no sample")
        picture("homes-add")
        tap(By.res("join-cancel"))
        cardTitle("Your phone is reading your Mac")
        shows(firstName)
        tap(By.res("settings-button"))
        tap(By.res("settings-computer"))
        tap(By.res("add-computer"))
        submitLink(home("link", at = secondControl).getString("link"))
        reach()
        shows(secondName)

        // Each computer shows its own cards: a card raised on the second shows there.
        home("review-finding", at = secondControl)
        showCard("Review the phone connection finding")
        requireAbsent(By.res("card-title").text("Your phone is reading your Mac"), "The first computer's card is not the second's")

        // The first computer's row says whether it answers, and follows its home away and back with no switch.
        openYourComputer()
        mark("Answers now")
        picture("homes-sheet")
        back()
        home("offline")
        openYourComputer()
        mark("Not answering from here")
        requireVisible(By.res("home-name").text(secondName), "A computer that stops answering switches nothing")
        back()
        home("online")
        // The first computer gains an own theme while it is not shown; the phone reads it once it reaches it again.
        home("own-theme-save")
        openYourComputer()
        mark("Answers now")
        requireVisible(By.res("home-name").text(secondName), "A computer that answers again switches nothing")

        // Enter on the focused row shows it: it reaches its computer again, and its own card comes back.
        device.pressKeyCode(KeyEvent.KEYCODE_ENTER)
        assertTrue("Enter on the row shows its computer and closes Settings", waitForGone(By.res("kept-computer")))
        cardTitle("Your phone is reading your Mac")
        requireAbsent(By.res("card-title").text("Review the phone connection finding"), "The second computer's card is not the first's")
        shows(firstName)

        // The first computer's own theme, worn, stays worn and listed while the second shows, since both are kept.
        wearOwnTheme()
        openYourComputer()
        device.pressKeyCode(KeyEvent.KEYCODE_ENTER)
        assertTrue("Enter shows the second computer", waitForGone(By.res("kept-computer")))
        showCard("Review the phone connection finding")
        shows(secondName, theme = OWN_THEME)
        openYourComputer()
        device.pressKeyCode(KeyEvent.KEYCODE_ENTER)
        assertTrue("Enter shows the first computer again", waitForGone(By.res("kept-computer")))
        shows(firstName, theme = OWN_THEME)

        // Both stay kept through a relaunch, the one shown last still shown, and the own theme still worn.
        launch()
        reach()
        cardTitle("Your phone is reading your Mac")
        shows(firstName, theme = OWN_THEME)
        openYourComputer()
        says("kept-computer", secondName, "The second computer is kept after the relaunch")
        back()

        // Once the first computer removes its own theme, the phone goes back to the theme's base, Dark, on its next read.
        home("own-theme-remove")
        launch()
        reach()
        shows(firstName, theme = "Dark")

        // Leaving the shown computer shows the other, with no line saying it removed this phone; leaving that one ends on
        // the first screen.
        openYourComputer()
        tap(By.res("computer-leave"))
        tap(By.res("computer-leave-confirm"))
        // The removal line shows only once the computer's close arrives, so the check waits for it rather than reading once.
        assertFalse(
            "A Leave is the person's own, not a removal\n${dump()}",
            device.wait(Until.hasObject(By.textContains("removed this device")), NO_REMOVAL_MS) == true,
        )
        reach()
        showCard("Review the phone connection finding")
        shows(secondName)
        tap(By.res("settings-button"))
        tap(By.res("settings-computer"))
        requireAbsent(By.res("kept-computer"), "The computer left is no longer kept")
        tap(By.res("computer-leave"))
        tap(By.res("computer-leave-confirm"))
        requireVisible(By.res("join-paste"), "Leaving the last computer ends on the first screen", REACH_MS)
        requireVisible(By.res("open-sample"), "The first screen offers the sample again once no computer is kept")
    }

    /**
     * Settings names the computer shown in reach, "<computer> · Live", as the iPhone's `reach("Live")` waits for, and the
     * theme worn when `theme` names one.
     */
    private fun shows(name: String, theme: String? = null) {
        tap(By.res("settings-button"))
        says("settings-computer", "$name · Live", "Settings names $name in reach", REACH_MS)
        if (theme != null) says("settings-appearance", "Theme: $theme", "The theme worn is $theme")
        back()
        assertTrue("Settings closes", waitForGone(By.res("settings-sheet")))
    }

    /** Picks the first computer's own theme under Yours in Appearance. */
    private fun wearOwnTheme() {
        tap(By.res("settings-button"))
        tap(By.res("settings-appearance"))
        val tile = By.res(Pattern.compile("phone-theme-own-.*"))
        // Yours sits below the built-in themes, off a small screen, and a node scrolled off screen is not listed, so the
        // heading is looked for at each step of the scroll down to the tile.
        var yours = false
        for (step in 0 until 6) {
            yours = yours || device.hasObject(By.res("phone-theme-yours"))
            val found = waitFor(tile, 2_000)
            if (found != null && found.visibleBounds.height() > found.visibleBounds.width() / 2) break
            waitFor(By.res("settings-sheet"))?.scroll(Direction.DOWN, 0.6f)
        }
        yours = yours || device.hasObject(By.res("phone-theme-yours"))
        assertTrue("Appearance lists the first computer's own theme under Yours\n${dump()}", yours)
        tap(tile)
        // Compose reads a radio tile's selected state out as checked, not selected, on the tile's tagged node or the
        // node that carries its name.
        val tagged = By.res(Pattern.compile("phone-theme-own-.*"))
        val deadline = SystemClock.uptimeMillis() + WAIT_MS
        var picked = false
        while (!picked && SystemClock.uptimeMillis() < deadline) {
            picked = device.hasObject(By.copy(tagged).checked(true)) || device.hasObject(By.desc(OWN_THEME).checked(true))
            if (!picked) SystemClock.sleep(250)
        }
        assertTrue("The own theme is picked\n${dump()}", picked)
        // The system Back returns Appearance to Settings' list; the Back row has scrolled away with the tiles, and
        // scrolling up to it would drag the sheet closed.
        back()
        says("settings-appearance", "Theme: $OWN_THEME", "Settings names the own theme worn")
        back()
        assertTrue("Settings closes", waitForGone(By.res("settings-sheet")))
    }

    /** Ctrl+I opens Your computer, as the iPhone's Command-I does, with the other computer's row. */
    private fun openYourComputer() {
        device.pressKeyCode(KeyEvent.KEYCODE_I, KeyEvent.META_CTRL_ON or KeyEvent.META_CTRL_LEFT_ON)
        requireVisible(By.res("kept-computer"), "Your computer lists the other computer")
    }

    /** The other computer's row reads `words` once the phone's look at it answers. */
    private fun mark(words: String) {
        says("kept-computer", words, "The other computer's row reads $words", OUT_OF_REACH_MS)
    }

    /**
     * Waits until a row tagged `tag` holds `words`: a pressable row merges its lines into one node, so its words are read
     * from the row and everything under it.
     */
    private fun says(tag: String, words: String, why: String, timeout: Long = WAIT_MS) {
        val deadline = SystemClock.uptimeMillis() + timeout
        while (SystemClock.uptimeMillis() < deadline) {
            val rows = runCatching { device.findObjects(By.res(tag)) }.getOrDefault(emptyList())
            if (rows.any { row -> runCatching { words(row).any { it.contains(words) } }.getOrDefault(false) }) return
            SystemClock.sleep(250)
        }
        fail("$why\n${dump()}")
    }

    private fun words(node: UiObject2): List<String> =
        listOfNotNull(node.text, node.contentDescription) + node.children.flatMap(::words)
}
