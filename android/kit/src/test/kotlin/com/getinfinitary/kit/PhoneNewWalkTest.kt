package com.getinfinitary.kit

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * "N new" on Home's pager (INF-11813's goal; INF-7399 on the iPhone): it shows each new card once in the stack's order as
 * its count falls, goes away rather than going round when the computer refuses every sighting, and comes back once to a
 * card it passed before that card's body drew while shown at rest. Cards are the test home's `new-cards-fixture` notes.
 */
class PhoneNewWalkTest {
    private val titles = listOf("Alpha tide note", "Bravo crane note", "Charlie fees note", "Delta pilot note")

    private fun card(index: Int, update: Int = 1, seen: Boolean = false): PhoneCard = PhoneCard.read(json(mapOf(
        "id" to "new-cards-1-${index + 1}", "title" to "${titles[index]} 1", "author" to "firstmate",
        "body" to "<p>${titles[index]} 1.</p>", "actions" to emptyList<Any>(),
        "lifecycleId" to "new-cards-1-${index + 1}-life", "currentUpdateId" to "new-cards-1-${index + 1}-update-$update",
        "currentUpdateSeen" to seen,
    )))

    private val isNew: (PhoneCard) -> Boolean = { !it.currentUpdateSeen }

    /** Presses "N new" with `current` shown and says which card it showed, by its title. */
    private fun PhoneNewWalk.pressed(stack: List<PhoneCard>, current: PhoneCard): Pair<String, PhoneNewWalk> {
        val press = press(stack, current, isNew) ?: error("N new was not there to press on ${current.title}")
        return press.card.title to press.walk
    }

    @Test fun withEverySightingTakenThreePressesShowTheOtherThreeInOrderAsTheCountFalls() {
        // The journey's first round: Alpha shows first and drew, and the computer takes each sighting as its card draws.
        var stack = (0..3).map { card(it, seen = it == 0) }
        var walk = PhoneNewWalk().reading(stack[0])
        assertEquals(3, walk.fresh(stack, stack[0], isNew).size)
        val shown = mutableListOf<String>()
        val counts = mutableListOf<Int?>()
        var current = stack[0]
        repeat(3) {
            val (title, next) = walk.pressed(stack, current)
            walk = next
            val index = stack.indexOfFirst { it.title == title }
            stack = stack.mapIndexed { at, card -> if (at == index) card(at, seen = true) else card }
            current = stack[index]
            walk = walk.reading(current)
            shown += title
            counts += walk.fresh(stack, current, isNew).size.takeIf { walk.unshown(stack, current, isNew).isNotEmpty() }
        }
        assertEquals(listOf("Bravo crane note 1", "Charlie fees note 1", "Delta pilot note 1"), shown)
        assertEquals(listOf(2, 1, null), counts)
        assertNull(walk.press(stack, current, isNew))
    }

    @Test fun withEverySightingRefusedItShowsEachOtherCardOnceAndGoesAway() {
        // The journey's second round: every card drew and the computer refused each sighting, so all four stay new.
        val stack = (0..3).map { card(it) }
        var walk = PhoneNewWalk().reading(stack[0])
        var current = stack[0]
        val shown = mutableListOf<String>()
        val counts = mutableListOf<Int?>()
        repeat(3) {
            val (title, next) = walk.pressed(stack, current)
            current = stack.first { it.title == title }
            walk = next.reading(current)
            shown += title
            counts += walk.fresh(stack, current, isNew).size.takeIf { walk.unshown(stack, current, isNew).isNotEmpty() }
        }
        assertEquals(listOf("Bravo crane note 1", "Charlie fees note 1", "Delta pilot note 1"), shown)
        assertEquals(listOf(3, 3, null), counts)
        assertTrue(walk.unshown(stack, current, isNew).isEmpty())
    }

    @Test fun aCardPassedBeforeItDrewIsShownOnceMoreAfterTheOthers() {
        // The journey's third round: Alpha's body draws slowly and the first press leaves it before it drew.
        var stack = (0..3).map { card(it) }
        var walk = PhoneNewWalk()
        var current = stack[0]
        val shown = mutableListOf<String>()
        repeat(4) {
            val (title, next) = walk.pressed(stack, current)
            val index = stack.indexOfFirst { it.title == title }
            stack = stack.mapIndexed { at, card -> if (at == index) card(at, seen = true) else card }
            current = stack[index]
            walk = next.reading(current)
            shown += title
        }
        assertEquals(listOf("Bravo crane note 1", "Charlie fees note 1", "Delta pilot note 1", "Alpha tide note 1"), shown)
        assertNull(walk.press(stack, current, isNew))
    }

    @Test fun aLaterUpdateOfACardTheWalkShowedIsNewToItAgain() {
        // Bravo was shown and read, its sighting refused; then the computer sends Bravo a new update.
        val stack = (0..1).map { card(it) }
        var walk = PhoneNewWalk().reading(stack[0])
        val (title, next) = walk.pressed(stack, stack[0])
        assertEquals("Bravo crane note 1", title)
        walk = next.reading(stack[1])
        assertNull(walk.press(stack, stack[1], isNew))
        val updated = listOf(stack[0], card(1, update = 2))
        assertEquals("Bravo crane note 1", walk.pressed(updated, updated[0]).first)
    }

    /**
     * Every state of every stack of one to three cards that any order of these moves reaches, each card's history kept
     * by the rule's own words rather than by the walk:
     * - a press of "N new", while it shows, or of the next chevron, after which the card it showed draws at rest or not;
     * - the computer taking or refusing a sighting the phone sent, and the phone sending a refused one again;
     * - the computer marking a card seen on its own, as when the person read it there;
     * - a card's next update, at most one per card, which makes it new again under its new update.
     * A card that drew at rest sends its sighting, unless the computer holds it seen or one is already on its way, and
     * counts as seen at once until the computer answers, as the app's `isNew` reads the sighting it folded in.
     * The rule never lets a press show a card it came back to, so no card shows more than twice.
     */
    @Test fun everyOrderOfMovesShowsEachNewCardOnceInOrderAndAPassedOneOnceMore() {
        var states = 0
        for (size in 1..3) {
            val seen = HashSet<Long>()
            val queue = ArrayDeque<Model>()
            fun reach(model: Model) { if (seen.add(model.held())) queue += model }
            for (newOnes in 0 until (1 shl size)) for (start in 0 until size) for (drew in listOf(true, false)) {
                val begun = Model(size, current = start, marked = (1 shl size) - 1 and newOnes.inv())
                reach(if (drew) begun.drew(start) else begun)
            }
            while (queue.isNotEmpty()) {
                val model = queue.removeFirst()
                model.holdsTheRule()
                model.moves().forEach(::reach)
            }
            states += seen.size
        }
        // The check reached every one of these states; the floor keeps it a run of them all, not a sample.
        assertTrue("only $states states", states > 300_000)
    }

    private fun bit(mask: Int, at: Int) = mask shr at and 1 == 1

    /** One state: the stack, the walk the app holds, and each card's history at its current update, by the rule. */
    private data class Model(
        val size: Int,
        val current: Int,
        /** The cards the computer holds seen. */
        val marked: Int,
        /** The cards whose sighting is on its way to the computer. */
        val sent: Int = 0,
        /** The cards on their second update. */
        val updated: Int = 0,
        /** The cards a press showed, or moved away from, at their current update. */
        val visited: Int = 0,
        /** The cards that drew while shown at rest at their current update. */
        val read: Int = 0,
        /** The cards a press showed after it had already shown them or moved away from them. */
        val returned: Int = 0,
        val walk: PhoneNewWalk = PhoneNewWalk(),
    )

    private val cards = HashMap<Triple<Int, Int, Boolean>, PhoneCard>()
    private fun Model.cardAt(at: Int): PhoneCard {
        val update = if (bit(updated, at)) 2 else 1
        val seen = bit(marked or sent, at)
        return cards.getOrPut(Triple(at, update, seen)) { card(at, update, seen) }
    }
    private fun Model.stack() = (0 until size).map { cardAt(it) }
    private fun Model.isNewAt(at: Int) = !bit(marked or sent, at)

    /**
     * The state packed in four bits a field, the walk's lists by the cards whose current update they hold, and its
     * `shown` in order. An update a card no longer has stays in the walk only until the next press drops it, and it never
     * comes back, so two states that differ only by one count as one.
     */
    private fun Model.held(): Long {
        val keys = (0 until size).map { PhoneNewWalk.key(cardAt(it)) }
        fun mask(held: Collection<String>) =
            keys.indices.fold(0L) { acc, at -> if (keys[at] in held) acc or (1L shl at) else acc }
        val order = walk.shown.map(keys::indexOf).filter { it >= 0 }.fold(0L) { acc, at -> acc shl 4 or (at + 1L) }
        val fields = listOf(size, current, marked, sent, updated, visited, read, returned)
            .fold(0L) { acc, field -> acc shl 4 or field.toLong() }
        return ((fields shl 4 or mask(walk.read)) shl 4 or mask(walk.returned)) shl 16 or order
    }

    /** The card a press must show, by the rule: the first new one never shown in order, else the first passed unread. */
    private fun Model.ruled(): Int? {
        val others = (0 until size).filter { it != current && isNewAt(it) }
        return others.firstOrNull { !bit(visited, it) } ?: others.firstOrNull { !bit(read, it) && !bit(returned, it) }
    }

    private fun Model.drew(at: Int): Model {
        val sends = !bit(marked, at) && !bit(sent, at)
        return copy(read = read or (1 shl at), sent = if (sends) sent or (1 shl at) else sent, walk = walk.reading(cardAt(at)))
    }

    private fun Model.holdsTheRule() {
        val stack = stack()
        val shown = stack[current]
        val others = (0 until size).count { it != current && isNewAt(it) }
        val ruled = ruled()
        assertEquals("count on $this", others, walk.fresh(stack, shown, isNew).size)
        assertEquals("N new shows on $this", ruled != null, walk.unshown(stack, shown, isNew).isNotEmpty())
        val press = walk.press(stack, shown, isNew)
        assertEquals("press on $this", ruled?.let { stack[it].id }, press?.card?.id)
    }

    private fun Model.moves(): List<Model> = buildList {
        val stack = stack()
        ruled()?.let { next ->
            val press = walk.press(stack, stack[current], isNew)!!
            val again = bit(visited, next)
            val pressed = copy(
                current = next, visited = visited or (1 shl next) or (1 shl current),
                returned = if (again) returned or (1 shl next) else returned, walk = press.walk,
            )
            add(pressed); add(pressed.drew(next))
        }
        if (size > 1) {
            val next = copy(current = (current + 1) % size)
            add(next); add(next.drew(next.current))
        }
        for (at in 0 until size) {
            val one = 1 shl at
            if (bit(sent, at)) {
                add(copy(sent = sent and one.inv(), marked = marked or one))
                add(copy(sent = sent and one.inv()))
            } else if (!bit(marked, at)) {
                add(copy(marked = marked or one))
                // Back in reach, the phone sends a refused sighting of a card that read again.
                if (bit(read, at)) add(copy(sent = sent or one))
            }
            if (!bit(updated, at)) {
                val clear = one.inv()
                val fresh = copy(
                    updated = updated or one, marked = marked and clear, sent = sent and clear, visited = visited and clear,
                    read = read and clear, returned = returned and clear,
                )
                add(fresh)
                if (at == current) add(fresh.drew(at))
            }
        }
    }
}
