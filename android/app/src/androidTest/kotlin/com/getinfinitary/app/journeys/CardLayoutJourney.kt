package com.getinfinitary.app.journeys

import android.graphics.Rect
import android.os.SystemClock
import androidx.test.uiautomator.By
import androidx.test.uiautomator.BySelector
import androidx.test.uiautomator.Direction
import androidx.test.uiautomator.UiObject2
import org.junit.Assert.fail
import java.util.regex.Pattern

/**
 * What the card parts read (`cards-top-bar`, `cards-revised-scroll`, `cards-new`, `cards-reader` and `cards-edges` in
 * scripts/android-test-plan.ts): the frame each card's page draws, tagged `card-<id>` with the id the test home lists
 * beside the card's title, its scroller, a scroll of that scroller to either end, whether a choice can be pressed where
 * it rests, and the row's moves.
 *
 * UiAutomator reads only what shows: a node scrolled out of the card is absent and a node the card clips has its
 * visible part's bounds, so "can be pressed" asks for the whole button, the touch row's 48 dp, inside the card.
 */
abstract class CardLayoutJourney : Journey() {
    /** A card as the test home lists it: its id, its task's key when it has one, and its choices' ids in order. */
    protected data class Listed(val id: String, val title: String, val key: String?, val actions: List<String>)

    protected val density: Float get() = instrumentation.targetContext.resources.displayMetrics.density

    protected fun dp(value: Float): Float = value * density

    /** The cards the test home holds now, by title. */
    protected fun listed(): Map<String, Listed> {
        val cards = state().getJSONArray("cards")
        return (0 until cards.length()).map { cards.getJSONObject(it) }.associate { card ->
            val actions = card.optJSONArray("actions")
            val title = card.getString("title")
            title to Listed(
                id = card.getString("id"),
                title = title,
                key = card.optString("taskKey").takeIf { it.isNotEmpty() && it != "null" },
                actions = (0 until (actions?.length() ?: 0)).map { actions!!.getJSONObject(it).getString("id") },
            )
        }
    }

    protected fun listed(title: String): Listed = listed()[title] ?: run {
        fail("The test home lists no card titled $title: ${listed().keys}\n${dump()}"); error("unreachable")
    }

    protected fun frame(card: Listed, timeout: Long = WAIT_MS): UiObject2? = waitFor(By.res("card-${card.id}"), timeout)

    /** The card's scroller: `card-scroll` under a bar that stays in place, or the frame itself when the whole card scrolls. */
    protected fun scroller(frame: UiObject2): UiObject2 = frame.findObject(By.res("card-scroll")) ?: frame

    /** The titles drawn whole enough to read: the shown card's, and a neighbour's only while the row moves. */
    protected fun shownTitles(): List<String> =
        runCatching { device.findObjects(By.res("card-title")).mapNotNull { it.text } }.getOrDefault(emptyList())

    /** Waits until the row holds one title, this one, as it does at rest. */
    protected fun restsOn(title: String, timeout: Long = WAIT_MS): Boolean {
        val deadline = SystemClock.uptimeMillis() + timeout
        while (SystemClock.uptimeMillis() < deadline) {
            if (shownTitles() == listOf(title)) return true
            SystemClock.sleep(200)
        }
        return false
    }

    /**
     * The card's body. Compose's `card-body` tag stays on the AndroidView's own node and never reaches the WebView it
     * holds, so UiAutomator finds the body by its class.
     */
    protected fun body(): BySelector = By.clazz("android.webkit.WebView")

    /** Waits for the card's body to draw: its web view holds words. */
    protected fun waitForBody(card: Listed, timeout: Long = WAIT_MS) {
        requireVisible(By.res("card-${card.id}").hasDescendant(body().hasDescendant(By.text(WORDS))), "the body of ${card.title} drawn", timeout)
    }

    /** Every word the screen shows inside `area`, with where it stands: a change means the area moved. */
    protected fun signature(area: Rect): String = runCatching {
        device.findObjects(By.text(WORDS)).mapNotNull { node ->
            runCatching { node.visibleBounds.takeIf { Rect.intersects(it, area) }?.let { "${node.text}@${it.left},${it.top}" } }.getOrNull()
        }.joinToString("|")
    }.getOrDefault("")

    /** Waits until two readings of `area` a moment apart agree, as a fling or a redraw ends. */
    protected fun steady(area: Rect, timeout: Long = 5_000) {
        val deadline = SystemClock.uptimeMillis() + timeout
        var last = signature(area)
        while (SystemClock.uptimeMillis() < deadline) {
            SystemClock.sleep(300)
            val now = signature(area)
            if (now == last) return
            last = now
        }
    }

    /**
     * Flings the card's scroller to its end (`up`) or its top, until what it shows holds still. The fling runs across the
     * scroller's middle, over the body where the card has one, as a person's flick does. A fling the system held back
     * moves nothing though the end is still away, so only two still flings in a row end the scroll. Answers the flings
     * that moved the card.
     */
    protected fun settle(card: Listed, up: Boolean): Int {
        var moved = 0
        var still = 0
        repeat(MOST_FLINGS) {
            val shown = frame(card, 2_000) ?: return moved
            val scroller = runCatching { scroller(shown) }.getOrNull() ?: return moved
            val area = runCatching { scroller.visibleBounds }.getOrNull() ?: return moved
            steady(area)
            val before = signature(area)
            runCatching { scroller.fling(if (up) Direction.DOWN else Direction.UP) }
            steady(area)
            if (signature(area) != before) { moved++; still = 0 } else if (++still == 2) return moved
        }
        return moved
    }

    /** Whether `bounds` lies inside `area`: whole, or by its centre for words that may run past it. */
    protected fun inside(bounds: Rect, area: Rect, whole: Boolean): Boolean =
        if (whole) bounds.top >= area.top - 1 && bounds.bottom <= area.bottom + 1 && bounds.left >= area.left - 1 && bounds.right <= area.right + 1
        else area.contains(bounds.centerX(), bounds.centerY())

    /**
     * Whether the card's choice shows whole inside the card, where a press lands on it: absent when scrolled away, and
     * shorter than the touch row when the card clips it.
     */
    protected fun pressable(card: Listed, choice: String): Boolean = runCatching {
        val frame = frame(card, 2_000) ?: return false
        val bounds = frame.findObject(By.res("card-action-$choice"))?.visibleBounds ?: return false
        bounds.height() >= dp(TOUCH_ROW_DP) - 1 && inside(bounds, frame.visibleBounds, whole = true)
    }.getOrDefault(false)

    /** A sideways swipe across the shown card's title, from near one side of the row past its middle. */
    protected fun swipeRow(left: Boolean) {
        val title = requireVisible(By.res("card-title"), "the shown card's title").visibleBounds
        val row = requireVisible(By.res("card-row"), "the row of cards").visibleBounds
        val far = row.left + row.width() * 9 / 10
        val near = row.left + row.width() * 3 / 10
        if (left) device.swipe(far, title.centerY(), near, title.centerY(), SWIPE_STEPS)
        else device.swipe(near, title.centerY(), far, title.centerY(), SWIPE_STEPS)
        device.waitForIdle()
    }

    /** Presses the pager's next chevron, or its previous one. */
    protected fun chevron(next: Boolean) {
        val chevrons = requireVisible(By.res("card-pager"), "the pager").children.filter { it.isClickable }
        if (chevrons.size < 2) fail("The pager has ${chevrons.size} chevrons\n${dump()}")
        (if (next) chevrons.last() else chevrons.first()).click()
        device.waitForIdle()
    }

    /** The pager's place, "N of M", or null. */
    protected fun place(): String? =
        runCatching { waitFor(By.res("card-pager"), 2_000)?.findObject(By.text(PLACE))?.text }.getOrNull()

    /** Fails with every problem the steps gathered, and the screen's contents. */
    protected fun requireNoProblems(problems: List<String>) {
        if (problems.isNotEmpty()) fail(problems.joinToString("\n") + "\n" + dump())
    }

    companion object {
        val WORDS: Pattern = Pattern.compile("(?s).*\\S.*")
        val PLACE: Pattern = Pattern.compile("\\d+ of \\d+")
        /** Android's touch row, the height the phone's buttons keep, as 44 points is the iPhone's. */
        const val TOUCH_ROW_DP = 48f
        /** A fast swipe, about 50 ms, as a person's sideways flick across the row. */
        const val SWIPE_STEPS = 10
        /** Flings enough to cross the longest card on the smallest screen the check runs on. */
        const val MOST_FLINGS = 30
        const val JOIN_NOTE = "Your phone is reading your Mac"
    }
}
