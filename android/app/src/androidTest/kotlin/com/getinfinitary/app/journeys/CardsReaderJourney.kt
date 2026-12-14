package com.getinfinitary.app.journeys

import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.uiautomator.By
import org.junit.Assert.fail
import org.junit.Test
import org.junit.runner.RunWith

/**
 * The `cards-reader` part (scripts/android-test-plan.ts), what the iPhone's `testReaderCardUnsafeLine` checks (INF-6388,
 * the approved plan's piece 1): a card from an unsafe data reader, a crewmate that reads words anyone can write, says so
 * under its title on the phone as on the Mac, in the app's words, in both appearances.
 *
 * Data: one decision from a reader task (`reader-card`). Completion: the card shows the unsafe data line in the app's
 * words, light and dark.
 */
@RunWith(AndroidJUnit4::class)
class CardsReaderJourney : CardLayoutJourney() {
    @Test fun readerCardUnsafeLine() {
        launchFresh()
        join()
        cardTitle(JOIN_NOTE)
        val fixture = home("reader-card")
        val title = fixture.getString("title")
        val words = fixture.getString("line")
        showCard(title)
        waitForBody(listed(title))
        lineReads(words, "light")
        picture("reader-card")
        try {
            // The app follows the system's appearance; the change restarts its window, so the line is found anew.
            device.executeShellCommand("cmd uimode night yes")
            cardTitle(title)
            lineReads(words, "dark")
            picture("reader-card-dark")
        } finally {
            device.executeShellCommand("cmd uimode night no")
        }
    }

    private fun lineReads(words: String, appearance: String) {
        val line = requireVisible(By.res("card-unsafe-data"), "the unsafe data line under the title, $appearance")
        val said = runCatching { line.text }.getOrNull()
        if (said != words) fail("In $appearance the unsafe data line reads \"$said\", not \"$words\"\n${dump()}")
    }
}
