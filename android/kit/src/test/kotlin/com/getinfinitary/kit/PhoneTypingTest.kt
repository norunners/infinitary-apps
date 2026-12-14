package com.getinfinitary.kit

import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * Where a card rests while a text box in it holds the keyboard (`docs/android.md`, "Home cards"): INF-2568, the captain,
 * "a card's reply input don't always stay in viewport when ios keyboard is up", and INF-3468, "have a little margin between
 * the focused textbox and the bottom edge of the card".
 *
 * A bounded check: every box, room, reach and scroll up to 20 steps, one step standing for 4 dp so the 16 dp margin is 4,
 * each held to the rule worked out from the box and the room alone.
 */
class PhoneTypingTest {
    @Test fun theBoxRestsWholeInTheRoomWithTheMarginUnderItWhereverTheRoomHoldsBoth() {
        var cases = 0
        for (room in 1..BOUND) for (reach in 0..BOUND) for (top in 0..BOUND) for (height in 0..BOUND) {
            val bottom = top + height
            // The box lies inside the card's content, which is the room and the reach below it.
            if (bottom > reach + room) continue
            for (scroll in 0..reach) {
                cases++
                val rest = PhoneTyping.rest(top, bottom, scroll, room, reach, MARGIN)
                val case = "box $top..$bottom, room $room, reach $reach, from $scroll: rests at $rest"
                assertTrue("never past the card's ends: $case", rest in 0..reach)
                when {
                    height + MARGIN <= room && bottom + MARGIN - room <= reach -> {
                        assertTrue("the box shows whole with the margin under it: $case", top >= rest && bottom + MARGIN <= rest + room)
                        if (top >= scroll && bottom + MARGIN <= scroll + room) assertEquals("a box already resting stays: $case", scroll, rest)
                    }
                    // The card's content ends before the margin under the box: it goes as far as it reaches.
                    height + MARGIN <= room -> assertEquals("as far as the card reaches: $case", reach, rest)
                    height <= room -> {
                        assertTrue("the box shows whole: $case", top >= rest && bottom <= rest + room)
                        if (top >= scroll && bottom <= scroll + room) assertEquals("a box already whole stays: $case", scroll, rest)
                    }
                    else -> {
                        assertTrue("the box fills the room: $case", top <= rest && bottom >= rest + room)
                        assertTrue("the box's middle is in the room: $case", (top + bottom) / 2 in rest..rest + room)
                    }
                }
            }
        }
        assertTrue("the bound reached the cases it names: $cases", cases > 1_000_000)
    }

    private companion object {
        const val BOUND = 20
        const val MARGIN = 4
    }
}
