package com.getinfinitary.app

/**
 * Where a card back's thread stands, as the iPhone's `PhoneThreadScroller` keeps it: INF-3124, the captain's direction B
 * (docs/card-threads.md, "Keeping your place"). The thread opens at its foot and follows new lines only while the reader
 * rests there; new lines taller than the view open at their first line and hold there; the reader's own reply always goes
 * to the foot; once the reader scrolls up nothing else moves the view, and the other lines that arrive meanwhile are
 * counted for the jump down. Lines that arrive while the reader's own scroll is still under way, a finger dragging up from
 * the foot included, are counted too, since following them would pull the view from under the finger.
 *
 * The scroller tells it what the thread holds ([took]) before it reads the layout those lines make ([read]), when the
 * reader's finger drags the thread ([drag]), and moves the view where the answers say ([target]). Distances are in the
 * scroller's own pixels.
 */
internal class ThreadPlace(private val slack: Int) {
    sealed interface Move {
        /** The thread's foot. */
        data object Foot : Move

        /** The line at [index] at the top of the view, or the foot when the thread cannot scroll that far. */
        data class Line(val index: Int) : Move
    }

    /** Whether the view keeps to the thread's foot; the jump down shows while it does not. */
    var follows = true
        private set

    /** How many lines from others arrived while the reader read above, which the jump down names. */
    var unreadCount = 0
        private set

    private var unreadFrom: Int? = null
    /** The first of the new lines a following view is on its way to, so the next move of the view is that one, not the reader's. */
    private var opening: Int? = null
    private var resting = true
    private var finger = false
    /** From the reader's drag until their scroll, the fling after it included, comes to rest with the finger up. */
    private var readerScrolls = false
    private var top: Int? = null
    private var taken = -1

    /**
     * The thread now holds [count] lines; [captain] says whether the line at an index is the reader's own. The first call
     * only takes the count: a thread opens with nothing new.
     */
    fun took(count: Int, captain: (Int) -> Boolean) {
        val old = taken
        taken = count
        if (old < 0 || count <= old) return
        when {
            (old until count).any(captain) -> { follows = true; opening = null; clear() }
            !follows || readerScrolls -> {
                // Counted lines show the jump at once, a finger still on the thread included; reaching the foot ends it.
                follows = false
                if (unreadFrom == null) unreadFrom = old
                unreadCount += count - old
            }
            else -> opening = old
        }
    }

    /**
     * The reader's finger began to drag the thread ([down]) or lifted from it. The drag's end and the scroll's rest reach
     * the scroller apart, in either order, so the reader's scroll ends at whichever of them comes last.
     */
    fun drag(down: Boolean) {
        finger = down
        if (down) readerScrolls = true else if (resting) readerScrolls = false
    }

    /**
     * A reading of the scroll: [top] is how far the view's top stands into the thread, [below] how far its foot is under
     * the view, and [scrolling] whether a drag, fling or animated move is under way. Answers where a following view goes
     * now, or null to leave it where it is.
     */
    fun read(top: Int, below: Int, scrolling: Boolean): Move? {
        val moved = this.top.let { it != null && it != top }
        this.top = top
        val atFoot = below <= slack
        // A scroll that comes to rest decides whether the view follows; a move of this class's own asking ends the same way.
        if (resting == scrolling) {
            resting = !scrolling
            if (resting) {
                follows = atFoot
                if (!finger) readerScrolls = false
            }
        }
        return when {
            atFoot -> { follows = true; opening = null; clear(); null }
            // The opening landed on the first new line above the foot, so the view holds there.
            opening != null && moved -> { follows = false; opening = null; null }
            follows && resting -> opening?.let { Move.Line(it) } ?: Move.Foot
            else -> null
        }
    }

    /** The jump down: to the first line that arrived while the reader read above, or to the foot when none did. */
    fun jump(): Move {
        val from = unreadFrom?.takeIf { it < taken }
        clear()
        return from?.let { Move.Line(it) } ?: Move.Foot
    }

    private fun clear() {
        unreadFrom = null
        unreadCount = 0
    }

    companion object {
        /**
         * Where [move] puts the view's top, given the furthest the view scrolls and where each line's top stands, or null
         * while the line is not laid out yet.
         */
        fun target(move: Move, max: Int, lineTop: (Int) -> Int?): Int? = when (move) {
            Move.Foot -> max
            is Move.Line -> lineTop(move.index)?.coerceIn(0, max)
        }
    }
}
