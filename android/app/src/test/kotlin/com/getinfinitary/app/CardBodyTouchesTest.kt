package com.getinfinitary.app

import android.app.Application
import android.graphics.RectF
import android.os.SystemClock
import android.view.MotionEvent
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/**
 * Which of a touch on a card's body reaches its page and when the row is asked to let it be (`CardBodyTouches`,
 * `docs/android.md`, "Home"): a touch on a slider reaches the page only once its drag goes sideways or the finger lifts
 * (INF-13060), and a drag that starts on any claim and goes sideways keeps the row from paging (INF-11855).
 */
@RunWith(RobolectricTestRunner::class)
@Config(application = Application::class, sdk = [35])
class CardBodyTouchesTest {
    private val slider = CardBodyClaim(RectF(100f, 400f, 900f, 460f), slider = true)
    private val canvas = CardBodyClaim(RectF(100f, 600f, 900f, 900f), slider = false)
    private val touches = CardBodyTouches(SLOP).apply { claims = listOf(slider, canvas) }
    private val page = mutableListOf<String>()
    private var kept = 0
    private val down = SystemClock.uptimeMillis()

    private fun touch(action: Int, x: Float, y: Float): Boolean {
        val event = MotionEvent.obtain(down, SystemClock.uptimeMillis(), action, x, y, 0)
        try {
            return touches.route(event, keep = { kept += 1 }) { seen ->
                page += "${name(seen.actionMasked)} ${seen.x.toInt()},${seen.y.toInt()}"
                true
            }
        } finally {
            event.recycle()
        }
    }

    @Test fun aDragUpFromASliderNeverReachesThePage() {
        assertTrue(touch(MotionEvent.ACTION_DOWN, 740f, 430f))
        assertTrue(touch(MotionEvent.ACTION_MOVE, 741f, 424f))
        assertTrue(touch(MotionEvent.ACTION_MOVE, 741f, 410f))
        assertTrue(touch(MotionEvent.ACTION_MOVE, 742f, 300f))
        assertTrue(touch(MotionEvent.ACTION_CANCEL, 742f, 300f))
        assertEquals(emptyList<String>(), page)
        assertEquals("A drag up leaves the card's scroller free to take it", 0, kept)
    }

    @Test fun aDragUpFromASliderThatNothingTakesStillNeverReachesThePage() {
        touch(MotionEvent.ACTION_DOWN, 740f, 430f)
        touch(MotionEvent.ACTION_MOVE, 740f, 380f)
        touch(MotionEvent.ACTION_UP, 740f, 380f)
        assertEquals(emptyList<String>(), page)
    }

    @Test fun aSidewaysDragFromASliderReachesThePageFromWhereItLanded() {
        touch(MotionEvent.ACTION_DOWN, 740f, 430f)
        touch(MotionEvent.ACTION_MOVE, 734f, 431f)
        assertEquals("The page hears nothing before the drag shows its way", emptyList<String>(), page)
        touch(MotionEvent.ACTION_MOVE, 718f, 432f)
        touch(MotionEvent.ACTION_MOVE, 500f, 432f)
        touch(MotionEvent.ACTION_UP, 500f, 432f)
        assertEquals(listOf("down 740,430", "move 718,432", "move 500,432", "up 500,432"), page)
        assertEquals("A sideways drag keeps the row from paging", 1, kept)
    }

    @Test fun aTapOnASliderReachesThePage() {
        touch(MotionEvent.ACTION_DOWN, 740f, 430f)
        touch(MotionEvent.ACTION_UP, 740f, 430f)
        assertEquals(listOf("down 740,430", "up 740,430"), page)
        assertEquals(0, kept)
    }

    @Test fun aTouchOnASliderTheParentTakesBeforeItShowsAWayNeverReachesThePage() {
        touch(MotionEvent.ACTION_DOWN, 740f, 430f)
        touch(MotionEvent.ACTION_CANCEL, 740f, 430f)
        assertEquals(emptyList<String>(), page)
    }

    @Test fun anotherClaimHearsEveryTouchAtOnce() {
        touch(MotionEvent.ACTION_DOWN, 500f, 700f)
        touch(MotionEvent.ACTION_MOVE, 501f, 690f)
        touch(MotionEvent.ACTION_MOVE, 502f, 600f)
        touch(MotionEvent.ACTION_CANCEL, 502f, 600f)
        assertEquals(listOf("down 500,700", "move 501,690", "move 502,600", "cancel 502,600"), page)
        assertEquals("A drag up from a canvas leaves the card's scroller free to take it", 0, kept)
        page.clear()
        touch(MotionEvent.ACTION_DOWN, 500f, 700f)
        touch(MotionEvent.ACTION_MOVE, 480f, 702f)
        touch(MotionEvent.ACTION_UP, 480f, 702f)
        assertEquals(listOf("down 500,700", "move 480,702", "up 480,702"), page)
        assertEquals("A sideways drag from a canvas keeps the row from paging", 1, kept)
    }

    @Test fun aTouchOffEveryClaimReachesThePageAndLeavesTheRowFree() {
        touch(MotionEvent.ACTION_DOWN, 500f, 100f)
        touch(MotionEvent.ACTION_MOVE, 400f, 102f)
        touch(MotionEvent.ACTION_UP, 400f, 102f)
        assertEquals(listOf("down 500,100", "move 400,102", "up 400,102"), page)
        assertEquals(0, kept)
    }

    @Test fun theTouchAfterAWithheldOneReachesThePage() {
        touch(MotionEvent.ACTION_DOWN, 740f, 430f)
        touch(MotionEvent.ACTION_MOVE, 740f, 300f)
        touch(MotionEvent.ACTION_CANCEL, 740f, 300f)
        touch(MotionEvent.ACTION_DOWN, 500f, 100f)
        touch(MotionEvent.ACTION_UP, 500f, 100f)
        assertEquals(listOf("down 500,100", "up 500,100"), page)
    }

    private fun name(action: Int) = when (action) {
        MotionEvent.ACTION_DOWN -> "down"
        MotionEvent.ACTION_MOVE -> "move"
        MotionEvent.ACTION_UP -> "up"
        MotionEvent.ACTION_CANCEL -> "cancel"
        else -> "action $action"
    }

    private companion object {
        /** Android's touch slop on a phone of 2.625 density, in pixels. */
        const val SLOP = 21
    }
}
