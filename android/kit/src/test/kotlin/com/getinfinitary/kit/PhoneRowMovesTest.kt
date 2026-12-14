package com.getinfinitary.kit

import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test

/**
 * INF-2928 piece 3 (the captain's "Every move the Mac allows on that row"): a long press on a Tasks row offers the Mac's
 * task board menu for that row with what its Tasks panel row shows at rest, and a swipe on a Backlog row the Mac's row
 * Start. These replay the desktop's own reading of one row in each state they read (`boardMenuOf`, `boardMoveOf`,
 * `rowStartOf`, `rowControlsOf`, `dropAskOf`), which scripts/generate-phone-scene.ts records, so the phone offers,
 * refuses and asks what the Mac does for the same row. The iPhone's `PhoneRowMovesTests`, on the same recording.
 */
class PhoneRowMovesTest {
    @Before fun words() = EnglishWords.use()

    private val recorded: JsonElement by lazy { iosFixture("PhoneRowMoves.generated.json") }
    private val readings: List<JsonElement> get() = recorded["readings"].list

    /** A phone move in the Mac's shape, so the two compare field by field. */
    private fun shape(move: PhoneRowMoves.Move): Map<String, String> = when (move) {
        is PhoneRowMoves.Move.none -> mapOf("kind" to "none", "text" to move.why)
        is PhoneRowMoves.Move.refused -> mapOf("kind" to "refused", "text" to move.why)
        is PhoneRowMoves.Move.now -> mapOf("kind" to "now", "op" to move.op, "text" to move.text, "done" to move.done)
        is PhoneRowMoves.Move.ask -> mapOf("kind" to "ask", "op" to move.op, "sentence" to move.sentence, "confirm" to move.confirm)
        is PhoneRowMoves.Move.card -> mapOf("kind" to "card", "cardId" to move.cardId, "text" to move.text)
    }

    private fun shape(move: JsonElement?): Map<String, String> =
        listOf("kind", "text", "op", "done", "sentence", "confirm", "cardId").mapNotNull { key -> move[key].text?.let { key to it } }.toMap()

    private fun lane(reading: JsonElement, row: PhoneTask): PhoneRowMoves.Lane? =
        if (reading["lane"].text == "earlier") PhoneRowMoves.Lane.earlier else PhoneRowMoves.lane(row)

    @Test fun eachRowOffersTheMacsMoves() {
        assertTrue(readings.size > 20)
        for (reading in readings) {
            val name = reading["name"].text!!
            val row = PhoneTask.read(reading["row"]!!)
            val lane = lane(reading, row)
            assertNotNull("$name: its lane", lane)
            assertEquals("$name: the lane", reading["lane"].text, lane!!.raw)
            val menu = PhoneRowMoves.menu(row, lane)
            val wantMenu = reading["menu"].list
            assertEquals("$name: the menu's entries", wantMenu.size, menu.size)
            for ((item, want) in menu.zip(wantMenu)) {
                when (item) {
                    PhoneRowMoves.Item.separator -> assertEquals("$name: a line before Drop task", true, want["separator"].bool)
                    is PhoneRowMoves.Item.entry -> {
                        val entry = item.entry
                        assertEquals("$name: the entry", want["id"].text, entry.id.raw)
                        assertEquals("$name: ${entry.id} is named", want["label"].text, entry.label)
                        assertEquals("$name: what ${entry.label} does, or why it cannot", want["detail"].text, entry.detail)
                        assertEquals("$name: whether ${entry.label} can run", want["disabled"].bool ?: false, entry.disabled)
                        assertEquals("$name: ${entry.label}'s tone", want["danger"].bool ?: false, entry.danger)
                        assertEquals("$name: where ${entry.label} moves it", want["target"].text, entry.target?.raw)
                    }
                }
            }
            for ((target, want) in reading["moves"] as JsonObject) {
                val to = PhoneRowMoves.Target.of(target)
                assertNotNull("$name: $target is a target", to)
                assertEquals("$name: moving it to $target", shape(want), shape(PhoneRowMoves.move(row, lane, to!!)))
            }
            val start = PhoneRowMoves.rowStart(row)
            val wantStart = reading["rowStart"]
            assertEquals("$name: the row's Start", wantStart["label"].text, start?.label)
            assertEquals("$name: why the row's Start cannot start", wantStart["reason"].text, start?.reason)
        }
    }

    /**
     * The captain's "long press on a task row in the ios app should at least give all the actions i can take when
     * hovering the same task row in desktop app tasks panel": in every state, the phone reads what the Mac's Tasks panel
     * row shows at rest where it lists (`rowControlsOf`), and the long press offers each of it as that row does, keeps
     * Open record on every row with a task, and keeps every other move the board's menu offers.
     */
    @Test fun theLongPressOffersWhatTheMacsRowShowsAtRest() {
        // A control the Mac's row gains must reach the long press too, so the phone knows every kind the Mac records.
        for (reading in readings) {
            assertEquals("${reading["name"].text}: the Mac's row shows only what the long press offers",
                setOf("start", "pin"), (reading["controls"] as JsonObject).keys)
        }
        assertTrue("A pinned Done or Dropped row is read",
            readings.any { it["menu"].list.isEmpty() && it["controls"]["pin"].text == "unpin" })
        for (reading in readings) {
            val name = reading["name"].text!!
            val row = PhoneTask.read(reading["row"]!!)
            // Where the row lists on the phone: its group, or its state's group under Pinned (`Part.home(of)`).
            val group = reading["group"].text!!
            val home = PhoneTaskGroup.of(if (group == "pinned") reading["home"].text ?: "" else group)
            val controls = PhoneRowMoves.rowControls(row, home)
            val want = reading["controls"]
            val wantStart = want["start"]?.takeUnless { it.isNull }
            assertEquals("$name: the row's Start", wantStart["label"].text, controls.start?.label)
            assertEquals("$name: why the row's Start cannot start", wantStart["reason"].text, controls.start?.reason)
            assertEquals("$name: the row's pin", want["pin"].text, controls.pin?.raw)
            val press = PhoneRowMoves.longPress(row, lane(reading, row), controls)
            val entries = press.mapNotNull { (it as? PhoneRowMoves.Item.entry)?.entry }
            assertTrue("$name: Open record comes first",
                entries.firstOrNull()?.id == PhoneRowMoves.Entry.ID.open && entries.firstOrNull()?.label == PhoneRowMoves.openLabel)
            if (wantStart != null) {
                val entry = entries.firstOrNull { it.id == PhoneRowMoves.Entry.ID.rowStart }
                assertNotNull("$name: the row's Start", entry)
                val reason = wantStart["reason"].text
                assertEquals("$name: Start, or Try again after a start that failed", wantStart["label"].text, entry!!.label)
                assertEquals("$name: dim exactly when the Mac's row says it cannot start", reason != null, entry.disabled)
                assertEquals("$name: the Mac's reason, or that it starts at once as the board's moves say",
                    reason ?: PhoneMessages.phoneRowMoveRowStartDetail(), entry.detail)
                assertFalse("$name: one Start, the row's, in Start now's place", entries.any { it.id == PhoneRowMoves.Entry.ID.start })
            } else {
                assertFalse("$name: the Mac's row shows no Start", entries.any { it.id == PhoneRowMoves.Entry.ID.rowStart })
            }
            val pins = entries.filter { it.id == PhoneRowMoves.Entry.ID.pin }
            when (want["pin"].text) {
                "pin" -> assertEquals("$name: Pin, once", listOf(PhoneRowMoveWords.pin), pins.map { it.label })
                "unpin" -> assertEquals("$name: Unpin, once", listOf(PhoneRowMoveWords.unpin), pins.map { it.label })
                else -> assertTrue("$name: nothing to pin", pins.isEmpty())
            }
            val board = reading["menu"].list.mapNotNull { if (it["id"].text == "start" && wantStart != null) null else it["id"].text }
            val added = setOf(PhoneRowMoves.Entry.ID.open, PhoneRowMoves.Entry.ID.rowStart, PhoneRowMoves.Entry.ID.pin)
            assertEquals("$name: the board's moves, in order", board, entries.map { it.id.raw }.filter { it in board })
            assertTrue("$name: nothing else", entries.all { it.id.raw in board || it.id in added })
            assertEquals("$name: the line before Drop task",
                reading["menu"].list.count { it["separator"].bool == true }, press.count { it == PhoneRowMoves.Item.separator })
        }
    }

    @Test fun dropTaskAsksInTheRecordsWords() {
        val drops = recorded["drops"].list
        assertTrue(drops.size > 4)
        for (drop in drops) {
            val name = drop["name"].text!!
            val effects = drop["effects"]?.takeUnless { it.isNull }?.let(PhoneTask.DropEffects::read)
            val want = drop["ask"]
            when (val ask = PhoneRowMoves.dropAsk(drop["key"].text!!, effects)) {
                is PhoneRowMoves.DropAsk.ask -> {
                    assertEquals("$name: it asks", "ask", want["kind"].text)
                    assertEquals("$name: the question", want["sentence"].text, ask.sentence)
                    assertEquals("$name: the review the host checks again",
                        (want["review"] as JsonObject).mapValues { (_, keys) -> keys.list.map { it.text!! } }, ask.review)
                }
                is PhoneRowMoves.DropAsk.refused -> {
                    assertEquals("$name: it refuses", "refused", want["kind"].text)
                    assertEquals("$name: why it cannot be dropped", want["text"].text, ask.why)
                }
            }
        }
    }
}
