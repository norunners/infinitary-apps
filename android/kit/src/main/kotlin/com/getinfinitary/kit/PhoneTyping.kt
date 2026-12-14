package com.getinfinitary.kit

/**
 * Where a card's scroller comes to rest while a text box in it holds the keyboard, as the iPhone's `PhoneTyping` keeps it:
 * the whole box in the room the card shows, with a margin under it (INF-3468, the captain: "have a little margin between
 * the focused textbox and the bottom edge of the card"). Every length is in one unit, measured down the card's content
 * from its top.
 */
object PhoneTyping {
    /**
     * The scroll that brings the box from `top` to `bottom` into a room `room` tall, moving the least from `scroll` and
     * staying within the card's reach, 0 to `reach`. A box and its margin that fit the room keep the margin under the box;
     * a box that fits without it shows whole; a box taller than the room fills it, its middle at the room's middle.
     */
    fun rest(top: Int, bottom: Int, scroll: Int, room: Int, reach: Int, margin: Int): Int {
        val height = bottom - top
        val wanted = when {
            height + margin <= room -> scroll.coerceIn(bottom + margin - room, top)
            height <= room -> scroll.coerceIn(bottom - room, top)
            else -> (top + bottom - room) / 2
        }
        return wanted.coerceIn(0, maxOf(0, reach))
    }
}
