package com.getinfinitary.app

/**
 * Where the workspace puts its parts by window size, as the iPhone's `PhoneLayout` does. Android's window size classes
 * stand in for iOS's: regular width from 600 dp, regular height from 480 dp.
 */
object PhoneLayout {
    const val REGULAR_WIDTH = 600
    const val REGULAR_HEIGHT = 480

    /**
     * The sidebar stands beside Home wherever the window is regular both ways and wider than tall: a tablet on its side
     * and a book-style foldable open flat. A large phone on its side is compact in height and keeps the strip.
     */
    fun wide(widthDp: Int, heightDp: Int): Boolean =
        widthDp >= REGULAR_WIDTH && heightDp >= REGULAR_HEIGHT && widthDp > heightDp
}

/**
 * A card's and the record's words follow the system's font size, as the app's own words do: the card runtime draws
 * every Mac size times one factor, the phone's body size over the Mac's card body, so a card's body reads at the phone's
 * own 17 sp at the default size. It grows with the font scale up to the iPhone's largest standard size and holds there,
 * as the iPhone holds at its accessibility sizes.
 */
object PhoneTextSize {
    /** The Mac's card body, which a card's whole type scale is drawn against. */
    const val MAC_BODY = 14.0
    /** The phone's body at the default font scale, in sp. */
    const val PHONE_BODY = 17.0
    /** The iPhone's body at its largest standard size, where cards stop growing. */
    const val LARGEST_BODY = 23.0

    fun scale(fontScale: Float): Double = minOf(PHONE_BODY * fontScale, LARGEST_BODY) / MAC_BODY
}
