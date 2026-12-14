package com.getinfinitary.kit

import kotlinx.serialization.json.JsonElement
import org.junit.Assert.assertEquals
import org.junit.Before
import org.junit.Test

/**
 * INF-2928 piece 1, the captain's direction A: the phone's Tasks list reads as the Mac's Tasks panel. These replay the
 * desktop panel's own reading of one board (`rowsOf`, `earlierRowsOf`, `wordOf`, `trailingOf` and the folding headers'
 * counts), which scripts/generate-phone-scene.ts records, so the phone's groups, order, depth, words and trailing words
 * are the Mac's for the same rows. INF-6620 piece 5: its search's tag row and a pressed tag are the Mac's too
 * (`tagChipsOf`, `carriesTag`). INF-2820 piece 2: a project focus narrows every group and the tag row as the Mac's
 * Filter does (`NowFilter.projectId`). The iPhone's `PhoneTaskListTests`, on the same recording.
 */
class PhoneTaskListTest {
    @Before fun words() = EnglishWords.use()

    private class Reading(value: JsonElement) {
        val name = value["name"].text!!
        val query = value["query"].text!!
        /** The tag chip the reading presses, which the Mac lets go of while no tag row shows. */
        val tag = value["tag"].text
        /** The project the reading focuses on, null for All projects. */
        val project = value["project"].text
        val now = value["now"].numeric!!
        val board = PhoneBoard.read(value["board"]!!)
        val earlier = value["earlier"].list.map { PhoneTask.read(it) }
        val chips = value["chips"].list.map { PhoneTaskList.TagChip(it["id"].text, it["name"].text!!, it["count"].numeric?.toInt()) }
        val sections = value["sections"].list
    }

    private fun readings(): List<Reading> = iosFixture("PhoneTaskList.generated.json")["readings"].list.map(::Reading)

    @Test fun theListReadsAsTheMacsTasksPanel() {
        val all = readings()
        assertEquals(13, all.size)
        for (reading in all) {
            val list = PhoneTaskList(reading.board, emptyList(), reading.query, reading.tag, reading.earlier, reading.project)
            assertEquals("${reading.name}: the tag row", reading.chips, list.tagChips)
            assertEquals("${reading.name}: the groups that show", reading.sections.map { it["section"].text }, list.parts.map { it.section.id })
            for ((part, expected) in list.parts.zip(reading.sections)) {
                val section = expected["section"].text
                assertEquals("${reading.name} $section: whether it folds", expected["folds"].bool, part.section.folds)
                assertEquals("${reading.name} $section: its count", expected["count"].numeric?.toInt(), part.count)
                assertEquals(expected["newWords"].text, if (part.new > 0) PhoneTaskRowWords.newCount(part.new) else null)
                assertEquals(expected["failedWords"].text,
                    if (part.section == PhoneTaskList.Section.group(PhoneTaskGroup.backlog) && part.failed > 0) PhoneTaskRowWords.failedCount(part.failed) else null)
                val rows = expected["rows"].list
                assertEquals("${reading.name} $section: the order", rows.map { it["key"].text }, part.rows.map { it.task.key })
                for ((row, want) in part.rows.zip(rows)) {
                    val key = want["key"].text
                    assertEquals("$key: its depth", want["depth"].numeric?.toInt(), row.depth)
                    assertEquals("$key: where it rests", want["rest"].text, row.rest?.raw)
                    assertEquals("$key: its word", want["word"].text, PhoneTaskList.word(row.task))
                    val trailing = want["trailing"]
                    assertEquals("$key: its trailing words",
                        PhoneTaskList.Trailing(trailing["outOfReach"].bool!!, trailing["connecting"].bool!!, trailing["reach"].text!!),
                        list.trailing(row.task))
                    assertEquals("$key: its wait line", want["wait"].text, part.waitLine(row.task))
                    // A pinned row keeps what its home gives it, a backlog row's Start among them (INF-3127).
                    assertEquals("$key: its home", want["home"].text, part.home(row.task)?.raw)
                    val status = PhoneTaskFacts.status(row.task, now = reading.now)
                    assertEquals("$key: its mark", want["mark"].text, status.mark)
                    assertEquals("$key: its reason", want["reason"].text, status.reason)
                    assertEquals("$key: its priority mark", want["priority"].text, PhoneTaskList.priority(row.task)?.raw)
                }
            }
        }
    }

    /**
     * INF-7344: each rest's sub-line sits above its first row in Working, waiting on others before put off by you, as
     * the Mac's `restStartsOf` places it.
     */
    @Test fun eachRestsSublineSitsAboveItsFirstRow() {
        val reading = readings().first { it.name == "tasks resting at Working's end" }
        val list = PhoneTaskList(reading.board, emptyList())
        val working = list.parts.first { it.section == PhoneTaskList.Section.group(PhoneTaskGroup.working) }
        val starts = working.rows.mapNotNull { row -> working.restStart(row)?.let { row.task.key to it } }
        assertEquals(listOf("INF-2950", "INF-2951"), starts.map { it.first })
        assertEquals(listOf(PhoneTaskList.Rest.others, PhoneTaskList.Rest.you), starts.map { it.second })
    }
}
