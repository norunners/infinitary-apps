package com.getinfinitary.kit

import kotlinx.serialization.json.JsonElement
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test

/**
 * INF-2820 piece 2, the captain's approved plan: the phone's Filter offers the projects, counts and tail a Mac window's
 * focus does. These replay the desktop's own reading of one board (`projectPillsOf`, `pillShown`, `heldFocus`,
 * `waitingElsewhere`, `linesInFocus`, and piece 3's `holdsBack`), which scripts/generate-phone-scene.ts records. The
 * iPhone's `PhoneProjectFocusTests`, on the same recording.
 */
class PhoneProjectFocusTest {
    @Before fun words() = EnglishWords.use()

    private val mac: JsonElement by lazy { iosFixture("PhoneProjectFocus.generated.json") }
    private val board by lazy { PhoneBoard.read(mac["board"]!!) }
    private val one by lazy { PhoneBoard.read(mac["one"]!!) }
    private val cards by lazy { PhoneCard.list(mac["cards"]!!) }

    @Test fun theFilterOffersTheMacsProjects() {
        val pills = PhoneProjectFocus.pills(board)
        val want = mac["pills"]
        fun count(value: JsonElement?, key: String) = value[key].numeric!!.toInt()
        assertEquals(want["projects"].list.map {
            PhoneProjectFocus.Pill(it["id"].text!!, it["key"].text!!, it["name"].text!!, count(it, "waiting"), count(it, "working"), count(it, "idle"))
        }, pills.projects)
        assertEquals(count(want, "waiting"), pills.waiting)
        assertEquals(count(want, "working"), pills.working)
        assertEquals(count(want, "idle"), pills.idle)
        assertEquals(mac["shown"].bool, pills.shown)
        assertEquals(mac["oneShown"].bool, PhoneProjectFocus.pills(one).shown)
    }

    /**
     * INF-9261, the captain's "Split by color: ember counts crew working now, cyan the rest": each task reads working
     * now, idle or neither as the Mac's `workingLightOf` reads it.
     */
    @Test fun eachTaskCountsByItsRowMarkAsTheMacsDoes() {
        val tasks = board.tasks.associateBy { it.id }
        for (reading in mac["lights"].list) {
            val id = reading["id"].text!!
            val light = PhoneProjectFocus.light(tasks.getValue(id))?.let { if (it == PhoneProjectFocus.Light.now) "now" else "idle" }
            assertEquals(id, reading["light"].text, light)
        }
    }

    @Test fun aSavedFocusHoldsAsTheMacsDoes() {
        for (reading in mac["held"].list) {
            val saved = reading["saved"].text
            assertEquals(saved ?: "none", reading["held"].text, PhoneProjectFocus.held(saved, board))
            assertEquals("${saved ?: "none"} on one project", reading["oneHeld"].text, PhoneProjectFocus.held(saved, one))
        }
        // Before the first board read the saved focus holds, so a relaunch opens on it (the plan's "Saved focus").
        assertEquals("p-gone", PhoneProjectFocus.held("p-gone", board = null))
    }

    @Test fun theTailCountsWaitingElsewhere() {
        val pills = PhoneProjectFocus.pills(board)
        for (reading in mac["elsewhere"].list) {
            val focus = reading["focus"].text
            assertEquals(focus ?: "none", reading["waiting"].numeric!!.toInt(), PhoneProjectFocus.waitingElsewhere(pills, focus))
        }
    }

    @Test fun activityKeepsTheMacsLines() {
        val lines = mac["lines"].list.map { ActivityLine(it["kind"].text!!, it["taskKey"].text, it["text"].text!!, it["at"].numeric!!) }
        for (reading in mac["kept"].list) {
            val focus = reading["focus"].text
            val key = PhoneProjectFocus.key(focus, board)
            assertEquals(focus ?: "none", reading["lines"].list.map { it.text }, PhoneProjectFocus.lines(lines, key).map { it.text })
        }
    }

    /** INF-2820 piece 3, the captain's "Held back until you pick their project or All projects, as on your Mac". */
    @Test fun theFocusHoldsBackTheMacsCards() {
        for (reading in mac["holds"].list) {
            val focus = reading["focus"].text
            val held = cards.filter { PhoneProjectFocus.holdsBack(it, focus, board) }.map { it.id }
            assertEquals(focus ?: "none", reading["held"].list.map { it.text }, held)
            val before = cards.filter { PhoneProjectFocus.holdsBack(it, focus, null) }.map { it.id }
            assertEquals("${focus ?: "none"} before the board is read", reading["beforeBoard"].list.map { it.text }, before)
        }
    }

    /**
     * The captain's ask that a project focus scope the pending decisions (docs/project-focus.md): the Conversation's
     * Waiting on you leaves out the cards the focus holds off Home.
     */
    @Test fun waitingOnYouLeavesOutTheCardsTheFocusHoldsBack() {
        val every = PhoneConversation.waiting(cards).map { it.id }
        val holds = mac["holds"].list
        for (reading in holds) {
            val focus = reading["focus"].text
            val held = reading["held"].list.map { it.text }
            val waiting = PhoneConversation.waiting(cards, focus, board).map { it.id }
            assertEquals(focus ?: "none", every.filter { it !in held }, waiting)
        }
        assertTrue(holds.any { reading -> val held = reading["held"].list.map { it.text }; held.isNotEmpty() && held.any { it in every } })
    }

    /**
     * INF-2820 piece 3: Home keeps the stack's order less the held cards; a card pointed at comes forward under the focus
     * it was pointed under, and a pick of another focus holds it again.
     */
    @Test fun homeLetsAPointedCardThroughUntilTheFocusChanges() {
        fun shown(focus: String?, through: PhoneProjectFocus.LetThrough): List<String> =
            PhoneProjectFocus.shown(cards, focus, board, through).map { it.id }
        var through = PhoneProjectFocus.LetThrough()
        assertEquals(listOf("card-1", "card-fm", "card-99"), shown("p-inf", through))
        assertEquals("All projects shows every card", cards.map { it.id }, shown(null, through))
        through = through.point("card-5", "p-inf")
        assertEquals("The pointed card comes back in its place", listOf("card-1", "card-5", "card-fm", "card-99"), shown("p-inf", through))
        assertEquals("Under another focus it lets nothing through", listOf("card-5", "card-fm", "card-6", "card-99"), shown("p-har", through))
        through = through.point("card-1", "p-har")
        through = through.point("card-6", "p-inf")
        assertEquals("Back on p-inf, card-5 pointed at before p-har is held again",
            listOf("card-1", "card-fm", "card-6", "card-99"), shown("p-inf", through))
        through = through.point("card-7", null)
        assertFalse("At All projects nothing needs letting through", through.lets("card-7", null))
    }

    /** The phone's preferences, as a later launch reads them again from the same map. */
    private class Saved(val values: MutableMap<String, String> = mutableMapOf()) : PhoneSaved {
        override fun read(key: String) = values[key]
        override fun write(key: String, value: String?) { if (value == null) values.remove(key) else values[key] = value }
    }

    @Test fun eachComputerKeepsItsOwnFocus() {
        val saved = Saved()
        PhoneProjectFocus.save("p-har", "pin-a", saved)
        PhoneProjectFocus.save("p-inf", "pin-b", saved)
        assertEquals("p-har", PhoneProjectFocus.saved("pin-a", saved))
        assertEquals("p-inf", PhoneProjectFocus.saved("pin-b", saved))
        PhoneProjectFocus.save(null, "pin-a", saved)
        assertNull(PhoneProjectFocus.saved("pin-a", saved))
        assertEquals("p-inf", PhoneProjectFocus.saved("pin-b", saved))
    }
}
