package com.getinfinitary.app

import android.graphics.RectF
import android.view.MotionEvent
import kotlin.math.abs

/**
 * One of a card body's own sideways controls, in the body view's pixels: a slider, a canvas, a draggable element, an
 * element whose `touch-action` keeps sideways panning or whose cursor grabs, or a sideways scroller, as the iPhone's
 * `CardClaims` reads them (INF-3110). [slider] marks a range input.
 */
data class CardBodyClaim(val box: RectF, val slider: Boolean)

/**
 * How one touch on a card's body reaches its page, Home's row and the card's scroller (`CardBody`).
 *
 * A drag that starts on one of the body's claims and goes sideways stays the body's, so the control moves and the row
 * never pages; one that goes up or down is left to the card's scroller. Compose hands a move no one has claimed to the
 * body before the row and the card's scroller read it, and each of them takes the drag once it travels the touch slop
 * along its own axis. So the direction is read a pixel short of that slop, and a sideways one asks the parent not to
 * intercept, which Compose holds until the finger lifts.
 *
 * Chromium sets a range input to wherever a touch lands on it as the touch starts, before any drag shows its way, while
 * the iPhone's WebKit moves a slider only for a touch that starts on its thumb (INF-13060). So a touch that lands on a
 * slider reaches the page only once its drag goes sideways or the finger lifts, from where it landed; one that goes up
 * or down never reaches it, and the slider keeps its value while the card scrolls.
 */
class CardBodyTouches(private val slop: Int) {
    var claims: List<CardBodyClaim> = emptyList()

    /** Where a touch that landed on a claim went down, until its drag shows which way it goes. */
    private var landing: Pair<Float, Float>? = null
    /** The landing of a touch on a slider, kept from the page until its drag shows which way it goes. */
    private var held: MotionEvent? = null
    /** The touch went up or down from a slider, so none of it reaches the page. */
    private var withheld = false

    /**
     * Routes one event of the body's touch: [page] gets each event the page is to see, in order, and answers whether
     * the view handled it, and [keep] asks the parent not to intercept the rest of the touch. Answers what [page]
     * answered for this event, or true for one kept from the page, as the web view handles every touch.
     */
    fun route(event: MotionEvent, keep: () -> Unit, page: (MotionEvent) -> Boolean): Boolean {
        val action = event.actionMasked
        if (action == MotionEvent.ACTION_DOWN) {
            forget()
            val on = claims.filter { it.box.contains(event.x, event.y) }
            landing = (event.x to event.y).takeIf { on.isNotEmpty() }
            if (on.any { it.slider }) {
                held = MotionEvent.obtain(event)
                return true
            }
            return page(event)
        }
        if (withheld) {
            if (action == MotionEvent.ACTION_UP || action == MotionEvent.ACTION_CANCEL) withheld = false
            return true
        }
        if (action == MotionEvent.ACTION_MOVE) {
            landing?.let { (x, y) ->
                val across = abs(event.x - x)
                val along = abs(event.y - y)
                if (maxOf(across, along) < slop - 1) return if (held != null) true else page(event)
                landing = null
                if (across >= along) keep()
                else if (held != null) {
                    forget()
                    withheld = true
                    return true
                }
            }
        } else landing = null
        held?.let { down ->
            held = null
            // The card's scroller or the row took the touch before it showed a way, so the page never saw it start.
            if (action == MotionEvent.ACTION_CANCEL) {
                down.recycle()
                return true
            }
            page(down)
            down.recycle()
        }
        return page(event)
    }

    private fun forget() {
        held?.recycle()
        held = null
        withheld = false
    }
}
