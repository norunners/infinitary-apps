package com.getinfinitary.app.journeys

import android.graphics.Point
import android.graphics.Rect
import android.os.SystemClock
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.uiautomator.By
import androidx.test.uiautomator.BySelector
import androidx.test.uiautomator.Direction
import androidx.test.uiautomator.UiObject2
import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import java.util.regex.Pattern

/**
 * The `cards-form` part (scripts/android-test-plan.ts), what the iPhone's `testCardForm` checks: a card's body runs
 * inside its boundary, where an effect, the network, its parent and native code all refuse it and a press that tries
 * to leave the card goes nowhere; the card's own controls keep a full touch area; the default choice waits for the
 * required answer; a sideways swipe on the head or the body changes cards, while a sideways drag on the body's own slider
 * moves the slider, one straight up from it scrolls the card and leaves the slider as it was, and an upward drag leaves
 * the card where it is; a held press on a choice's words picks it; and the answers and the staged value given before
 * paging away and back leave together with the choice.
 *
 * Data: the disposable test home's cards fixture: the harbour choice with its required question, slider and staged
 * chart, the chart card and the tide note. Completion: the computer records the choice with North Basin and the
 * chart staged at zoom 2, and nothing leaked out of the body.
 */
@RunWith(AndroidJUnit4::class)
class CardsFormJourney : Journey() {
    @Test fun cardForm() {
        launchFresh()
        join()
        cardTitle("Your phone is reading your Mac")
        val fixture = home("cards-fixture")
        val choice = fixture.getString("choice")
        val chart = fixture.getString("conversation")
        showCard(choice)
        // Android's card head scrolls with the card, so the shown card is told by its own column, which keeps its name.
        val choiceColumn = shownColumn()?.resourceName ?: throw AssertionError("The choice has no column of its own\n${dump()}")
        reveal(By.text(BOUNDARY), "the body's boundary words")

        // The card's own controls keep Android's 48 dp touch area, as the iPhone's keep 44 points.
        val least = (48 * instrumentation.targetContext.resources.displayMetrics.density).toInt() - 1
        fun roomy(bounds: Rect, what: String) =
            assertTrue("$what is ${bounds.width()} by ${bounds.height()} px, under 48 dp\n${dump()}", bounds.width() >= least && bounds.height() >= least)
        roomy(requireVisible(By.res("card-aside"), "the card's minus").visibleBounds, "The minus")
        val pager = requireVisible(By.res("card-pager"), "the pager")
        assertTrue("The pager is ${pager.visibleBounds.height()} px tall\n${dump()}", pager.visibleBounds.height() >= least)
        val chevrons = pager.children.filter { it.isClickable }
        assertEquals("The pager has its two chevrons\n${dump()}", 2, chevrons.size)
        chevrons.forEach { roomy(it.visibleBounds, "A chevron") }
        picture("card-form-before-answer")

        reveal(By.text("Day chart"), "the body's light-theme words")
        val before = home("card-state", method = "GET")
        assertEquals("Nothing left the body before a press", 0, before.getInt("leaks"))
        eventually("The shown card is marked seen on the computer") { channels().contains("inf:cards:seen-update") }
        reveal(By.text("Try to leave the card"), "the body's leave button").click()
        // A loaded body cannot navigate away or reach the loopback address; the form below still works.
        reveal(By.text(BOUNDARY), "the boundary words after the leave press")
        assertEquals("A press that tries to leave the card leaks nothing", 0, home("card-state", method = "GET").getInt("leaks"))
        assertTrue("Nothing was chosen\n${dump()}", "inf:cards:act" !in channels())

        // The default choice waits for the required harbour.
        reveal(By.res("card-action-choose"), "the default choice").click()
        seeText("Answer each required question first.")
        assertTrue("A refused default sends no choice", home("card-state", method = "GET").isNull("choice"))

        // The pager keeps each card's scroll, and the harness's showCard reads the head, so the card goes back to its top.
        toTop()
        showCard(chart)
        showCard(choice)
        // A sideways swipe on the head brings the next card, and one inside the body the card before.
        val first = place()
        swipe(requireVisible(By.res("card-title").text(choice), "the choice's title").visibleBounds.centerY(), 0.9f, 0.1f)
        settleOn(chart, leaving = first)
        val body = requireVisible(By.clazz("android.webkit.WebView").hasDescendant(By.text(CHART_WORDS)), "the chart card's body")
        val second = place()
        swipe(body.visibleBounds.top + dp(24), 0.3f, 0.95f)
        settleOn(choice, leaving = second)
        picture("card-row")

        // A drag that starts on the body's own slider moves the slider and never the card. The finger rests on the slider
        // for 50 ms, then drags slowly for 600 ms, as the iPhone's press and slow drag do.
        val shownPlace = place()
        val depth = sliderOnCard()
        requireVisible(By.text("Chart depth 8"), "the slider at the fixture's depth before the drag", 2_000)
        val from = Point(depth.left + depth.width() * 8 / 10, depth.centerY())
        val to = depth.left + depth.width() / 20
        device.swipe(arrayOf(from, from) + (1..12).map { Point(from.x + (to - from.x) * it / 12, from.y) }, 10)
        device.waitForIdle()
        assertEquals("A drag on the body's slider changed cards\n${dump()}", choiceColumn, shownColumn()?.resourceName)
        assertEquals("A drag on the body's slider changed cards\n${dump()}", shownPlace, place())
        val moved = requireVisible(By.text(Pattern.compile("Chart depth (?!8$)\\d+")), "the slider at a new depth after the drag", 2_000).text
        // A drag straight up that starts on the slider at 80%, away from where the drag above left it, scrolls the card
        // and leaves the slider at its new depth, as on the iPhone, whose slider takes only a drag that starts on its thumb.
        val track = sliderOnCard()
        val unscrolled = shownWords(shownColumn() ?: throw AssertionError("The choice has no column\n${dump()}"))
        val up = track.left + track.width() * 8 / 10
        device.swipe(up, track.centerY(), up, track.centerY() - 200, 40)
        device.waitForIdle()
        assertTrue("A drag up from the slider left the card unscrolled\n${dump()}", shownColumn()?.let { shownWords(it) } != unscrolled)
        assertEquals("A drag up from the slider changed cards\n${dump()}", choiceColumn, shownColumn()?.resourceName)
        val after = reveal(By.text(Pattern.compile("Chart depth \\d+")), "the slider's depth after a drag up from it").text
        assertEquals("A drag up from the slider set its value\n${dump()}", moved, after)
        // The upward drag and the picks below read the card from its top, where the harbour choices show.
        toTop()
        val row = requireVisible(By.res("card-row"), "the card row").visibleBounds
        device.swipe(row.centerX(), row.top + row.height() * 6 / 10, row.centerX() - 30, row.top + row.height() * 6 / 10 - 160, 40)
        device.waitForIdle()
        assertEquals("An upward drag on the card changed cards\n${dump()}", choiceColumn, shownColumn()?.resourceName)
        assertEquals("An upward drag on the card changed cards\n${dump()}", shownPlace, place())

        // A finger held on a choice's words picks it, however long it stays down; the tap on North Basin then moves
        // the pick, so the answer that leaves is North Basin.
        reveal(By.text("South Basin"), "South Basin").click(1_500)
        home("draft-wait", body = """{"card":"choice","answers":{"harbour":["south"]}}""")
        reveal(By.text("North Basin"), "North Basin").click()
        reveal(By.text("Move the marker"), "the marker button").click()
        reveal(By.text("Marker inside the harbour"), "the moved marker")
        // The phone's draft holds the pick before paging can rebuild the body.
        home("draft-wait", body = """{"card":"choice","answers":{"harbour":["north"]}}""")
        picture("card-form-picked")
        toTop()
        chevron(next = true)
        cardTitle(chart)
        chevron(next = false)
        cardTitle(choice)

        reveal(By.res("card-action-choose"), "the default choice").click()
        assertTrue("The chosen card left Home\n${dump()}", waitForGone(By.res(choiceColumn)))
        val past = eventually("The computer recorded the choice") { home("card-state", method = "GET").optJSONObject("choice") }
        val answers = past.getJSONArray("answers")
        assertEquals("The answer that left is North Basin: $past", listOf("north"), values(answers, "harbour"))
        val staged = values(answers, "chart").firstOrNull() ?: throw AssertionError("The staged chart did not leave with the choice: $past")
        assertEquals("The chart left staged at zoom 2: $past", 2, JSONObject(staged).getInt("zoom"))
        assertEquals("choose", past.getJSONObject("ending").getString("actionId"))
    }

    /** The channels of every card change the phone sent the home. */
    private fun channels(): List<String> {
        val calls = home("card-state", method = "GET").getJSONArray("calls")
        return (0 until calls.length()).map { calls.getJSONObject(it).getString("channel") }
    }

    private fun values(answers: JSONArray, name: String): List<String> {
        for (index in 0 until answers.length()) {
            val answer = answers.getJSONObject(index)
            if (answer.optString("name") != name) continue
            val values = answer.optJSONArray("values") ?: return emptyList()
            return (0 until values.length()).map { values.getString(it) }
        }
        return emptyList()
    }

    private fun dp(value: Int): Int = (value * instrumentation.targetContext.resources.displayMetrics.density).toInt()

    /** The pager's "N of M", read fresh. */
    private fun place(): String? =
        runCatching { waitFor(By.res("card-pager"), 2_000)?.findObject(By.text(Pattern.compile("\\d+ of \\d+")))?.text }.getOrNull()

    private fun chevron(next: Boolean) {
        val chevrons = requireVisible(By.res("card-pager"), "the pager").children.filter { it.isClickable }
        (if (next) chevrons.last() else chevrons.first()).click()
    }

    /** A sideways swipe across the card row at `y`, from and to these shares of its width. */
    private fun swipe(y: Int, from: Float, to: Float) {
        val row = requireVisible(By.res("card-row"), "the card row").visibleBounds
        device.swipe((row.left + row.width() * from).toInt(), y, (row.left + row.width() * to).toInt(), y, 12)
    }

    /** The row has turned once the pager moved off `leaving` and the title the swipe brought shows. */
    private fun settleOn(title: String, leaving: String?) {
        eventually("The row never settled on $title from $leaving: ${place()}") {
            place() != leaving && device.hasObject(By.res("card-title").text(title))
        }
    }

    /**
     * Finds what matches on the shown card, scrolling the card down and then up until it shows: UiAutomator reads only
     * what is on the screen.
     */
    private fun reveal(selector: BySelector, why: String, timeout: Long = 2_000): UiObject2 {
        waitFor(selector, timeout)?.let { return it }
        for (direction in listOf(Direction.DOWN, Direction.UP)) {
            for (step in 0 until 12) {
                device.findObject(selector)?.let { return it }
                if (!scrollCard(direction)) break
            }
        }
        return requireVisible(selector, why, 2_000)
    }

    /**
     * The body's slider, scrolled whole inside the shown card's column first: a body's nodes report bounds past the
     * column's clip, so a slider below the card's fold reads as found while the pager covers it, and a drag there misses it.
     */
    private fun sliderOnCard(): Rect {
        val selector = By.clazz("android.widget.SeekBar")
        reveal(selector, "the body's Chart depth slider")
        val column = shownColumn()?.visibleBounds ?: throw AssertionError("The choice has no column of its own\n${dump()}")
        val slider = CardNodes.reveal(device) {
            runCatching { device.findObjects(selector).firstOrNull { it.visibleBounds.centerX() in column.left..column.right }?.visibleBounds }.getOrNull()
        }
        if (slider == null || slider.top < column.top || slider.bottom > column.bottom) {
            throw AssertionError("The Chart depth slider never came inside the card at $column: $slider\n${dump()}")
        }
        return slider
    }

    /**
     * Drags the shown card one step in `direction`, answering false once nothing on it moved. The drag runs down the
     * card's own margin, beside the body, so it lands on none of the body's controls, whose scripts hear a touch that
     * does, and a vertical drag never pages the row.
     */
    private fun scrollCard(direction: Direction): Boolean {
        val column = shownColumn() ?: return false
        val bounds = column.visibleBounds
        val before = shownWords(column)
        val x = bounds.left + dp(6)
        val low = bounds.top + bounds.height() * 3 / 4
        val high = bounds.top + bounds.height() / 4
        if (direction == Direction.DOWN) device.swipe(x, low, x, high, 60) else device.swipe(x, high, x, low, 60)
        device.waitForIdle()
        return shownWords(shownColumn() ?: return false) != before
    }

    private fun toTop() {
        for (step in 0 until 16) if (!scrollCard(Direction.UP)) break
    }

    /**
     * The shown card's own column: the widest scroll view on the row. It is read by its class, since a column whose
     * content still fits, such as one whose body has not drawn, reads as not scrollable.
     */
    private fun shownColumn(): UiObject2? = runCatching {
        device.findObject(By.res("card-row"))?.findObjects(By.clazz("android.widget.ScrollView"))
            ?.filter { it.resourceName != "card-row" }
            ?.maxByOrNull { it.visibleBounds.width() }
    }.getOrNull()

    private fun shownWords(column: UiObject2): List<String> = runCatching {
        column.findObjects(By.text(Pattern.compile(".+"))).map { "${it.text}@${it.visibleBounds.top}" }
    }.getOrDefault(emptyList())

    /** Polls until `check` gives a value that is true or not null, failing with the screen's contents. */
    private fun <T : Any> eventually(why: String, timeout: Long = WAIT_MS, check: () -> T?): T {
        val deadline = SystemClock.uptimeMillis() + timeout
        while (SystemClock.uptimeMillis() < deadline) {
            val value = runCatching(check).getOrNull()
            if (value != null && value != false) return value
            SystemClock.sleep(250)
        }
        throw AssertionError("$why\n${dump()}")
    }

    private companion object {
        const val BOUNDARY = "effect refused · network refused · parent refused · native refused"
        const val CHART_WORDS = "The survey is ready for your reply."
    }
}
