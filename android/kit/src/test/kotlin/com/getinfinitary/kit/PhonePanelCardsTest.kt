package com.getinfinitary.kit

import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test

/**
 * INF-3830 piece 3 (done when: "A panel's title-row buttons draw beside its fold and work" and "A card a panel puts up
 * shows on Home"), which INF-10380's plan carries to Android as part android-panels: the phone keeps the desktop's rules
 * for a panel's header buttons and its cards (src/renderer/src/plugins/PanelHeaderButtons.tsx,
 * src/renderer/src/app/stackActions.ts `emitPanelCard`). The iPhone's `PhonePanelCardsTests`.
 */
class PhonePanelCardsTest {
    @Before fun words() = EnglishWords.use()

    /** A panel as the computer lists it (`inf:plugins:personal:list`), with the manifest keys a desk panel declares. */
    private fun desk(): PhonePanel = PhonePanelList.decode(json(mapOf("extensions" to listOf(mapOf(
        "id" to "desk", "source" to "personal", "by" to null, "title" to "Desk",
        "placement" to mapOf("x" to "right", "y" to "top"), "order" to 100, "size" to "content", "present" to true, "ownPresence" to false,
        "moves" to false, "running" to false, "reads" to listOf("tasks.board"), "sql" to emptyList<String>(), "panel" to null,
        "frame" to mapOf("version" to "0123456789abcdef"), "cardViews" to listOf("note"),
        "cards" to mapOf(
            "today" to mapOf("view" to "note", "title" to "Today", "data" to mapOf("day" to "today")),
            "stray" to mapOf("view" to "missing", "title" to "Stray"),
        ),
        "header" to listOf(
            mapOf("id" to "today", "icon" to "note", "label" to "Open today", "emits" to "today"),
            mapOf("id" to "find", "icon" to "search", "label" to "Find"),
        ),
        "commands" to emptyList<Any>(), "server" to null, "error" to null,
    ))))).single()

    private fun card(vararg fields: Pair<String, Any?>): JsonElement = json(mapOf(*fields))

    @Test fun aButtonThatAsksShowsOnlyWhileThePanelShowsItsBody() {
        val panel = desk()
        assertEquals(listOf("today", "find"), panel.headerButtons(folded = false).map { it.id })
        assertEquals(listOf("today"), panel.headerButtons(folded = true).map { it.id })
    }

    @Test fun aHeaderButtonPutsUpItsNamedCardAtTheFrontOnce() {
        val panel = desk()
        val cards = PhonePanelCards()
        assertEquals("panel-card:desk/today", cards.emitNamed(panel, "today", null))
        assertEquals(json(mapOf("day" to "today")), cards.entries.first().data)
        assertTrue(cards.unread.isEmpty())
        // A second press brings the same card forward, heard as one more time it was put up.
        cards.emitNamed(panel, "today", JsonPrimitive("again"))
        assertEquals(1, cards.entries.size)
        assertEquals(2, cards.entries.first().revision)
        assertEquals(JsonPrimitive("again"), cards.entries.first().data)
        assertNull(cards.emitNamed(panel, "stray", null))
    }

    @Test fun aCardPutUpWithoutTheCaptainsTapWaitsMarkedNew() {
        val cards = PhonePanelCards()
        assertEquals(PhonePanelCards.Up("card-1", true), cards.emit("desk", card("view" to "note", "title" to "Asked"), front = true))
        assertEquals(PhonePanelCards.Up("card-2", false), cards.emit("desk", card("view" to "note", "title" to "Behind"), front = false))
        assertEquals(setOf("panel-card:desk/card-2"), cards.unread)
        cards.seen("panel-card:desk/card-2")
        assertTrue(cards.unread.isEmpty())
    }

    @Test fun aRevisionKeepsItsPlaceAndCountsAnotherTimeUp() {
        val cards = PhonePanelCards()
        cards.emit("desk", card("id" to "a", "view" to "note", "title" to "A"), front = true)
        cards.emit("desk", card("id" to "b", "view" to "note", "title" to "B"), front = true)
        cards.keep("desk", "a", json(mapOf("scroll" to 120)))
        cards.emit("desk", card("id" to "a", "view" to "note", "title" to "A again", "data" to mapOf("n" to 2)), front = false)
        assertEquals(listOf("a", "b"), cards.entries.map { it.id })
        val revised = cards.entries.first()
        assertEquals(2, revised.revision)
        assertEquals("A again", revised.title)
        assertEquals(json(mapOf("scroll" to 120)), revised.kept)
        assertEquals(json(mapOf("data" to mapOf("n" to 2), "kept" to mapOf("scroll" to 120), "revision" to 2)), revised.state)
        // A revision behind the card being read is not new again.
        assertTrue(cards.unread.isEmpty())
        val open = cards.open("desk", "panel-card:desk/b")
        assertEquals(listOf("b", "a"), open.map { it["id"].text })
        assertEquals(true, open.first()["shown"].bool)
    }

    @Test fun aPanelHasAtMostTheDesktopsOpenCards() {
        val cards = PhonePanelCards()
        repeat(PhonePanelWords.openCardsMax) { cards.emit("desk", card("view" to "note", "title" to "N"), front = false) }
        assertTrue(runCatching { cards.emit("desk", card("view" to "note", "title" to "One more"), front = false) }.exceptionOrNull() is PhoneError.Refused)
        // Another panel, and a revision of an open card, are still allowed.
        cards.emit("other", card("view" to "note", "title" to "Other"), front = false)
        cards.emit("desk", card("id" to "card-1", "view" to "note", "title" to "Revised"), front = false)
    }

    @Test fun closingAndAPanelLeavingTakeItsCards() {
        val cards = PhonePanelCards()
        cards.emit("desk", card("id" to "a", "view" to "note", "title" to "A"), front = false)
        cards.emit("desk", card("id" to "b", "view" to "note", "title" to "B"), front = false)
        cards.emit("gone", card("id" to "c", "view" to "note", "title" to "C"), front = false)
        cards.close("desk", "a")
        assertEquals(listOf("panel-card:desk/b", "panel-card:gone/c"), cards.entries.map { it.entryId })
        cards.keepOnly(setOf("desk"))
        assertEquals(listOf("panel-card:desk/b"), cards.entries.map { it.entryId })
        assertEquals(setOf("panel-card:desk/b"), cards.unread)
    }
}
