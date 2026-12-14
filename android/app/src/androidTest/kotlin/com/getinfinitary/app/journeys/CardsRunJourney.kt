package com.getinfinitary.app.journeys

import android.graphics.Rect
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.uiautomator.By
import org.json.JSONArray
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Assert.fail
import org.junit.Test
import org.junit.runner.RunWith

/**
 * The `cards-run` part (scripts/android-test-plan.ts), what the iPhone's `testRunCard` checks: the approved plan's "one
 * card per automation run" (docs/automation.md, "A run's card"), whose rows are the questions a rule's run tasks ask.
 *
 * Data: the home's `run-card`, one rule's run card on the home's real core with three rows, each asking whether to close
 * an issue as a duplicate, keep it open or ask its reporter, the crew's pick Close it; then `run-card-leave` closes the
 * first row's task and `run-card-revise` revises the last row's own card. Completion: the phone draws every row's
 * question; after each step every row shows, and the computer's draft holds, exactly that row's own pick; the second
 * row's pick stays on it once the first row has left; the last row's pick clears once its own card changed; and Send my
 * picks answers each remaining row's own card with its pick, which its task keeps as the captain's words and its
 * crewmate is told. The journey presses only the body's choices, so no field takes focus and no keyboard opens, the
 * first row's leave included, which draws the body again while it holds the focus the presses gave it (INF-13233).
 */
@RunWith(AndroidJUnit4::class)
class CardsRunJourney : Journey() {
    private val order = listOf("Keep it open", "Ask the reporter", "Close it Default")

    @Test fun runCardSendsEachRowsOwnPick() {
        launchFresh()
        join()
        cardTitle("Your phone is reading your Mac")
        val fixture = home("run-card")
        val title = fixture.getString("title")
        val questions = fixture.getJSONArray("questions").strings()
        val keep = fixture.getString("keep")
        val ask = fixture.getString("ask")
        val revised = fixture.getString("revised")
        assertEquals(3, questions.size)
        requireVisible(By.res("card-title").text(title), "the run card", REACH_MS)
        for (question in questions) {
            if (!waitUntil { drawn(question) }) fail("The run card on the phone does not draw the row asking \"$question\"\n${tree()}")
        }
        picks(listOf(null, null, null), "501.crew_502.crew_503.crew")
        picture("run-card-rows")

        // Keep the second issue open and ask the third's reporter; the first row keeps the crew's pick.
        choose(keep, row = 1)
        choose(ask, row = 2)
        picks(listOf(null, keep, ask), "501.crew_502.keep_503.ask")
        picture("run-card-picked")
        keyboardDown("after the presses on two rows")

        home("run-card-leave")
        if (!waitUntil(15_000) { !drawn(questions[0]) }) fail("The first row is still drawn after its task closed\n${tree()}")
        keyboardDown("as the first row left")
        picks(listOf(keep, ask), "502.keep_503.ask")
        picture("run-card-after-a-row-left")
        keyboardDown("once the card settled after the first row left")

        home("run-card-revise")
        if (!waitUntil(15_000) { drawn(revised) }) fail("The last row never drew its card's new words\n${tree()}")
        picks(listOf(keep, null), "502.keep_503.crew")
        picture("run-card-after-a-row-changed")

        reveal { CardNodes.bounds(instrumentation, "card-action-send") }
        val send = requireVisible(By.res("card-action-send").enabled(true), "Send my picks, enabled")
        send.click()
        assertTrue("Send my picks left the run card up\n${dump()}", waitForGone(By.res("card-title").text(title), 15_000))
        val rows = home("run-card-sent").getJSONArray("rows")
        val byIssue = (0 until rows.length()).map { rows.getJSONObject(it) }.associateBy { it.getInt("issue") }
        fun chosen(issue: Int): String? = byIssue[issue]?.let { row -> if (row.isNull("chosen")) null else row.getString("chosen") }
        fun heard(issue: Int) = byIssue[issue]?.optJSONArray("heard")?.strings().orEmpty()
        fun input(issue: Int) = byIssue[issue]?.optJSONArray("input")?.strings().orEmpty()
        assertNull("The row whose task closed was answered", chosen(501))
        assertEquals("The task that closed heard a choice", emptyList<String>(), heard(501))
        assertEquals("The crewmate whose task closed was told a choice", emptyList<String>(), input(501))
        assertEquals("The second row's pick did not stay on its row after the first row left", "keep", chosen(502))
        assertTrue("The second row's task did not hear Keep it open: ${heard(502)}", heard(502).size == 1 && heard(502)[0].contains("\"$keep\""))
        assertEquals("The second row's crewmate was not told Keep it open alone", listOf("keep"), input(502))
        assertEquals("The last row sent a pick made before its own card changed, not the crew's pick", "close", chosen(503))
        assertTrue("The last row's task did not hear the crew's pick: ${heard(503)}", heard(503).size == 1 && heard(503)[0].contains("\"Close it\""))
        assertEquals("The last row's crewmate was not told the crew's pick alone", listOf("close"), input(503))
    }

    /**
     * The run card's choices as the phone shows them: the body's page offers each choice as a radio button named by its
     * label, and the crew's pick as the one tagged Default, which stays unpicked until the captain picks it. Every drawn
     * row shows its card's three choices in its card's order and nothing else, and its picked choices are exactly the one
     * named for it, none for the crew's. Then the computer's draft of the card holds `drafted`
     * (`run-card-picks-<drafted>` in tests/helpers/phoneRunCard.ts), which the phone saved from that form.
     */
    private fun picks(shown: List<String?>, drafted: String) {
        val expected = shown.map { pick -> Row(order, listOfNotNull(pick)) }
        var seen = emptyList<Row>()
        if (!waitUntil(ROWS_MS) { rows().also { seen = it } == expected }) fail("The run card shows $seen, not $expected\n${tree()}")
        home("run-card-picks-$drafted")
    }

    /** The radio buttons in the body's reading order, three to a row, each row read where the card shows it whole. */
    private fun rows(): List<Row> {
        // A body scrolled wholly out of the card's view names no nodes at all, so the rows are counted only once the card
        // shows its first choice: a short card scrolled down to its reply field leaves the whole body above its top.
        reveal { radios().firstOrNull()?.bounds }
        return (0 until radios().size step order.size).map { start ->
            val row = { nodes: List<CardNode> -> nodes.filter { it.className == "RadioButton" }.drop(start).take(order.size) }
            reveal { row(CardNodes.read(instrumentation)).map { it.bounds }.reduceOrNull { all, one -> Rect(all).apply { union(one) } } }
            val shot = CardNodes.screen(instrumentation)
            val nodes = CardNodes.read(instrumentation)
            val shown = row(nodes)
            Row(shown.map { line(it, nodes) }, shown.filter { CardNodes.picked(it, shot) }.map { line(it, nodes) })
        }
    }

    /**
     * A choice's words as its line shows them: the radio's name, then any words drawn after it on its line that the name
     * lacks. The Default tag is drawn after the label's own words (`label[data-inf-default-label]::after`), and Chromium
     * folds it into the radio's name only when it first names the radio after the page tagged it; a body drawn again,
     * as a revised row's card draws it, can keep the tag as a text of its own beside the radio, while the screen shows
     * the same line either way.
     */
    private fun line(radio: CardNode, nodes: List<CardNode>): String {
        val beside = nodes.filter { node ->
            node.className == "TextView" && node.label.isNotEmpty() && node.bounds.left >= radio.bounds.right &&
                node.bounds.centerY() in radio.bounds.top..radio.bounds.bottom
        }
        return (listOf(radio.label) + beside.map { it.label }.filterNot { radio.label.contains(it) }).joinToString(" ")
    }

    private fun radios(): List<CardNode> = CardNodes.read(instrumentation).filter { it.className == "RadioButton" }

    /** Presses the choice named `label` on the row at `row`, counted from the top, once the card shows it. */
    private fun choose(label: String, row: Int) {
        val find = { radios().filter { it.label == label }.getOrNull(row) }
        val bounds = reveal { find()?.bounds } ?: run { fail("No \"$label\" on row ${row + 1}\n${tree()}"); error("unreachable") }
        device.click(bounds.centerX(), bounds.centerY())
        if (!waitUntil { find()?.let { CardNodes.picked(it, CardNodes.screen(instrumentation)) } == true })
            fail("The press left \"$label\" on row ${row + 1} unpicked\n${tree()}")
    }

    private fun drawn(words: String) = CardNodes.read(instrumentation).any { it.label == words }

    /** No field holds focus and no keyboard shows `moment`, since the journey pressed no field. */
    private fun keyboardDown(moment: String) {
        CardNodes.focusedField(instrumentation)?.let { field ->
            fail("The field ${field.id.ifEmpty { field.className }} took focus $moment with no field pressed\n${tree()}")
        }
        CardNodes.keyboard(instrumentation)?.let { fail("A keyboard opened $moment with no field pressed, at ${it.toShortString()}\n${tree()}") }
    }

    private fun reveal(where: () -> Rect?): Rect? = CardNodes.reveal(device, where)

    private fun waitUntil(timeout: Long = WAIT_MS, test: () -> Boolean): Boolean = CardNodes.waitUntil(timeout, test)

    private fun tree(): String = CardNodes.tree(instrumentation)

    private fun JSONArray.strings(): List<String> = List(length()) { getString(it) }

    private data class Row(val labels: List<String>, val picked: List<String>)

    private companion object {
        /** Each read scrolls the card to every row in turn, so a read takes seconds. */
        const val ROWS_MS = 40_000L
    }
}
