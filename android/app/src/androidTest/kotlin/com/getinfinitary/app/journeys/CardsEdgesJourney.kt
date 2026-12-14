package com.getinfinitary.app.journeys

import android.os.SystemClock
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.uiautomator.By
import org.junit.Assert.fail
import org.junit.Test
import org.junit.runner.RunWith
import java.util.regex.Pattern
import kotlin.math.abs

/**
 * The `cards-edges` part (scripts/android-test-plan.ts), what the iPhone's `testCardRowEdges` checks. The captain: "why
 * the phone renders the other cards edges short? that's a bug". While Home's row is still, the plain edges beside the
 * shown card stand at its height, after a chevron turns the page, a swipe, and a jump to a card past the row's end.
 *
 * Data: three cards that draw at different heights, two with choices and the last without: a crewmate's long decision
 * and a short first mate card (`top-bar-card`), then a first mate card with no choice (`change`). The iPhone's part
 * reads the sample's three cards, which this app does not have, and jumps through the count's menu, which this pager
 * does not have, so its jumps go through the chevrons.
 */
@RunWith(AndroidJUnit4::class)
class CardsEdgesJourney : CardLayoutJourney() {
    @Test fun cardRowEdges() {
        launchFresh()
        join()
        cardTitle(JOIN_NOTE)
        val fixture = home("top-bar-card")
        val tall = fixture.getString("title")
        val short = fixture.getString("shortTitle")
        val plain = home("change").getString("title")
        requireVisible(By.res("card-pager").hasDescendant(By.text(Pattern.compile("\\d of 3"))), "the pager over the three cards", 15_000)
        verifyEdges(shown(), after = "the cards came up")

        // The chevrons turn the page one card at a time.
        chevron(next = true)
        verifyEdges(shown(), after = "the chevron")
        chevron(next = true)
        verifyEdges(shown(), after = "the chevron")

        // A swipe toward a neighbour, since a swipe does not go round past the row's ends.
        swipeRow(left = place() == "1 of 3")
        verifyEdges(shown(), after = "a swipe")

        // Each card again through the next chevron, which goes round past the row's end.
        for (title in listOf(plain, tall, short)) {
            showCard(title)
            verifyEdges(title, after = "a jump to $title")
        }
    }

    /** The title the row rests on alone, once it rests. */
    private fun shown(): String {
        val deadline = SystemClock.uptimeMillis() + WAIT_MS
        while (SystemClock.uptimeMillis() < deadline) {
            shownTitles().singleOrNull()?.let { return it }
            SystemClock.sleep(200)
        }
        fail("The row never rested on one card: ${shownTitles()}\n${dump()}")
        error("unreachable")
    }

    /**
     * The row has come to rest on `title`, its body has drawn, and every edge beside it stands at the shown card's
     * height, within a point of rounding.
     */
    private fun verifyEdges(title: String, after: String) {
        if (!restsOn(title, 30_000)) fail("After $after the row never rested on $title: ${shownTitles()}\n${dump()}")
        val shown = listed(title)
        waitForBody(shown)
        val others = listed().values.filter { it.id != shown.id }
        fun card(): Int = runCatching { frame(shown, 2_000)?.visibleBounds?.height() }.getOrNull() ?: 0
        fun edges(): Map<String, Int> = others.mapNotNull { other ->
            runCatching { device.findObject(By.res("card-${other.id}"))?.visibleBounds?.height()?.let { other.title to it } }.getOrNull()
        }.toMap()
        fun matched(): Boolean = edges().let { edges -> edges.isNotEmpty() && edges.values.all { abs(it - card()) <= dp(1f) } }
        val deadline = SystemClock.uptimeMillis() + WAIT_MS
        while (!matched() && SystemClock.uptimeMillis() < deadline) SystemClock.sleep(250)
        picture("card-row-edges-${title.take(12)}")
        if (!matched()) {
            val heights = edges().entries.joinToString { (edge, height) -> "%s %.1f dp".format(edge, height / density) }
            fail("After $after the edges beside $title stand ${heights.ifEmpty { "nowhere" }}; the card is %.1f dp\n%s".format(card() / density, dump()))
        }
    }
}
