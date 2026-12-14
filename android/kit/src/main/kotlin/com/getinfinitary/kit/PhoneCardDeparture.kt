package com.getinfinitary.kit

/**
 * The card Home's row shows once the shown card leaves it, by the Mac's rule as the iPhone's `PhoneCardDeparture` takes
 * it (`docs/ios.md`, "Home"): an unread card first, else the card after the one that left, else the one before it.
 */
object PhoneCardDeparture {
    /** `previous` is the row as it stood with `left` shown, `ids` the row now; null when no card is left. */
    fun comesUp(left: String?, previous: List<String>, ids: List<String>, unread: (String) -> Boolean): String? {
        ids.firstOrNull(unread)?.let { return it }
        val at = left?.let(previous::indexOf) ?: -1
        if (at >= 0) {
            val neighbours = previous.drop(at + 1) + previous.take(at).reversed()
            neighbours.firstOrNull { it in ids }?.let { return it }
        }
        return ids.firstOrNull()
    }
}
