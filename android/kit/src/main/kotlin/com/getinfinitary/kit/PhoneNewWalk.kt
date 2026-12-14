package com.getinfinitary.kit

/**
 * "N new" on Home's pager (docs/android.md, "Home"), the walk the iPhone's `showNew` takes (INF-7399): each press shows
 * the first new card in the stack's order besides the shown one that the walk has not yet left or shown, and once it has
 * shown them all it goes away, whether or not their sightings reached the computer, rather than going round again. A card
 * the computer refused to mark stays new, so going round showed the same cards without end. Before it goes, it comes back
 * once to each card it passed before that card's body drew while shown at rest, since that card was never read.
 *
 * Each card is held by its current update, so an update that arrives later is new to the walk again. A card is new by
 * what `isNew` answers: the computer's mark, or the sighting this phone sent, read at once.
 */
data class PhoneNewWalk(
    /** The card updates the walk left or showed while they were still new, which later presses pass over. */
    val shown: List<String> = emptyList(),
    /** The card updates that drew while shown at rest, whether or not their sighting reached the computer. */
    val read: Set<String> = emptySet(),
    /** The card updates the walk came back to after showing every new card once, which it does not come back to again. */
    val returned: Set<String> = emptySet(),
) {
    /** What a press does: the card it shows and the walk after it. */
    data class Press(val card: PhoneCard, val walk: PhoneNewWalk)

    /** The new cards besides the shown one, which the count names. */
    fun fresh(stack: List<PhoneCard>, current: PhoneCard?, isNew: (PhoneCard) -> Boolean): List<PhoneCard> =
        stack.filter { it.id != current?.id && isNew(it) }

    /**
     * The cards a press may show, in the stack's order: the new ones the walk has not left or shown, and once there are
     * none, the ones it passed before they drew at rest that it has not come back to. "N new" shows while any remain.
     */
    fun unshown(stack: List<PhoneCard>, current: PhoneCard?, isNew: (PhoneCard) -> Boolean): List<PhoneCard> {
        val fresh = fresh(stack, current, isNew)
        val first = fresh.filter { key(it) !in shown }
        if (first.isNotEmpty()) return first
        return fresh.filter { key(it) !in read && key(it) !in returned }
    }

    /** The card's body drew while it was shown at rest. */
    fun reading(card: PhoneCard): PhoneNewWalk = if (key(card) in read) this else copy(read = read + key(card))

    /** A press of "N new" with `current` shown, or null when nothing is left for it to show. */
    fun press(stack: List<PhoneCard>, current: PhoneCard?, isNew: (PhoneCard) -> Boolean): Press? {
        val next = unshown(stack, current, isNew).firstOrNull() ?: return null
        // A card no longer new leaves the walk's memory, so a panel's card raised again under the same key is new to it
        // again. A card that read stays: its sighting counts it seen only until the computer answers, and a refusal makes
        // it new again under the same key, which the walk must not take for a card it never showed or never read.
        val still = stack.filter { isNew(it) || key(it) in read }.map(::key).toSet()
        val passed = shown.filter { it in still }.toMutableList()
        val back = if (key(next) in passed) returned + key(next) else returned
        for (left in listOfNotNull(current?.let(::key), key(next))) if (left !in passed) passed += left
        return Press(next, PhoneNewWalk(passed, read.intersect(still), back.intersect(still)))
    }

    companion object {
        /** The card's place in the walk: its id and its current update, or its offer where a card names no update. */
        fun key(card: PhoneCard): String = card.id + "\u001F" + (card.currentUpdateId ?: card.offerId ?: "")
    }
}
