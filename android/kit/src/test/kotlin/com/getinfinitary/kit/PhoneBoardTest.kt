package com.getinfinitary.kit

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test

/**
 * INF-1517, the captain's picks: Home loses its Minimized menu, so a card put aside on the Mac is reached from the
 * phone's Tasks, placed by the Mac's own rule (`presentTask` and `presentBoard`, src/shared/taskWaiting.ts). The
 * iPhone's `PhoneBoardTests`.
 */
class PhoneBoardTest {
    @Before fun words() = EnglishWords.use()

    private fun task(id: String, key: String, title: String, status: String, activity: String? = null): MutableMap<String, Any?> {
        val row = mutableMapOf<String, Any?>(
            "id" to id, "key" to key, "projectId" to "proj-harbour", "parentId" to null, "kind" to "work", "title" to title,
            "status" to status, "createdAt" to 1_793_000_000_000, "startPolicy" to "when-ready", "blockedBy" to emptyList<Any>(),
            "waitingCardId" to null,
        )
        if (activity != null) row["activity"] = activity
        return row
    }

    private fun board(tasks: List<Map<String, Any?>>): PhoneBoard = PhoneBoard.read(json(mapOf(
        "seq" to 41, "tasks" to tasks, "projects" to listOf(mapOf("id" to "proj-harbour", "name" to "Harbour")),
    )))

    private fun card(id: String, title: String, task: String?, minimized: Boolean, awaiting: String? = null): PhoneCard {
        val value = mutableMapOf<String, Any?>(
            "id" to id, "title" to title, "author" to (if (task == null) "firstmate" else "crewmate"),
            "body" to "<p>$title.</p>", "actions" to emptyList<Any>(),
        )
        if (task != null) value["taskId"] = task
        if (minimized) value["minimized"] = true
        if (awaiting != null) value["awaiting"] = awaiting
        return PhoneCard.read(json(value))
    }

    @Test fun aCardPutAsideListsItsTaskUnderWaitingOnYou() {
        val raw = board(listOf(
            task("t-chart", "INF-12", "Chart the northern entrance", "active", "idle"),
            task("t-buoys", "INF-13", "Count the buoys", "open"),
        ))
        val cards = listOf(card("c-chart", "The chart is ready", "t-chart", true))
        val shown = raw.presenting(cards)
        assertEquals(PhoneTaskGroup.working, raw.groups["t-chart"])
        assertEquals(PhoneTaskGroup.waiting, shown.groups["t-chart"])
        assertEquals(PhoneTaskGroup.queued, shown.groups["t-buoys"])
        assertTrue(shown.tasklessMinimized(cards).isEmpty())
        assertEquals(listOf("c-chart"), PhoneBoard.minimized(shown.tasks.first(), cards).map { it.id })
    }

    /** INF-1293's mask: while the author still works, putting its card aside does not give the captain the turn. */
    @Test fun aWorkingAuthorKeepsItsTaskUnderWorking() {
        val raw = board(listOf(task("t-chart", "INF-12", "Chart the northern entrance", "active", "running")))
        val cards = listOf(card("c-chart", "The chart is ready", "t-chart", true))
        val shown = raw.presenting(cards)
        assertEquals(PhoneTaskGroup.working, shown.groups["t-chart"])
        // Its row still brings the card back, as the Mac's Working row does.
        assertEquals(listOf("c-chart"), PhoneBoard.minimized(shown.tasks.first(), cards).map { it.id })
    }

    @Test fun aCardWithNoTaskGetsItsOwnRowAndAShownCardNone() {
        val raw = board(emptyList())
        val cards = listOf(
            card("c-note", "Your phone is reading your Mac", null, true),
            card("c-open", "Keep the harbour note", null, false),
        )
        assertEquals(listOf("Your phone is reading your Mac"), raw.presenting(cards).tasklessMinimized(cards).map { it.title })
    }

    // INF-3588, the captain's report on INF-3586: a task's row should show its latest available card, and open the task
    // only when no card is up. The row follows the Mac's `openTask` order (src/renderer/src/plugins/point/openTask.ts).
    private fun row(id: String, kind: String = "work", status: String, waiting: String? = null, step: String? = null): PhoneTask {
        val row = task(id, "INF-21", "Explain the harbour launch window", status, "idle")
        row["kind"] = kind
        if (waiting != null) row["waitingCardId"] = waiting
        if (step != null) row["requiredAction"] = mapOf("state" to step)
        return board(listOf(row)).tasks.first()
    }

    private fun shown(id: String, task: String, at: Long, actions: Boolean = false, by: String = "crewmate",
                      extra: Map<String, Any?> = emptyMap()): PhoneCard {
        val value = mutableMapOf<String, Any?>(
            "id" to id, "title" to id, "author" to by, "taskId" to task,
            "body" to "<p>The harbour launch window opens at the morning tide.</p>", "status" to "ready",
            "createdAt" to at,
            "actions" to if (actions) listOf(mapOf("id" to "merge", "label" to "Merge", "default" to true)) else emptyList(),
        )
        if (by == "firstmate") { value["meta"] = "firstmate"; value.remove("taskId") }
        value.putAll(extra)
        return PhoneCard.read(json(value))
    }

    @Test fun aRowShowsItsNewestCardOnTheStackWhenNoDecisionWaits() {
        val task = row("t-harbour", status = "active")
        val cards = listOf(
            shown("c-plan", "t-harbour", 1_793_000_001_000),
            shown("c-answer", "t-harbour", 1_793_000_002_000),
            shown("c-ended", "t-harbour", 1_793_000_003_000,
                extra = mapOf("ended" to mapOf("at" to 1_793_000_003_500, "line" to "Merged"))),
            shown("c-writing", "t-harbour", 1_793_000_004_000, extra = mapOf("status" to "streaming")),
            shown("c-answering", "t-harbour", 1_793_000_005_000, extra = mapOf("awaiting" to "answer")),
            shown("c-other", "t-mast", 1_793_000_006_000),
        )
        assertEquals(PhoneRowOpening.card("c-answer"), PhoneBoard.opening(task, cards, canChange = true))
        // A card the captain replied under stays on the stack while its author answers, and shows as the newest.
        val replied = shown("c-replied", "t-harbour", 1_793_000_007_000,
            extra = mapOf("awaiting" to "answer", "sentBackAt" to 1_793_000_007_500))
        assertEquals(PhoneRowOpening.card("c-replied"), PhoneBoard.opening(task, cards + replied, canChange = true))
        assertEquals(PhoneRowOpening.record, PhoneBoard.opening(task, cards.drop(2), canChange = true))
    }

    @Test fun aRowShowsTheDecisionItWaitsOnBeforeANewerCard() {
        val task = row("t-harbour", status = "open", waiting = "c-merge", step = "ready")
        val cards = listOf(
            shown("c-merge", "t-harbour", 1_793_000_001_000, actions = true),
            shown("c-answer", "t-harbour", 1_793_000_002_000),
        )
        assertEquals(PhoneRowOpening.card("c-merge"), PhoneBoard.opening(task, cards, canChange = true))
        assertEquals(PhoneRowOpening.card("c-merge"), PhoneBoard.opening(task, cards, canChange = false))
    }

    @Test fun aRowShowsTheCardsItBringsBackAndOutOfReachOpensTheRecord() {
        val task = row("t-harbour", status = "open", waiting = "c-merge")
        val cards = listOf(
            shown("c-merge", "t-harbour", 1_793_000_001_000, actions = true, extra = mapOf("minimized" to true)),
            shown("c-answer", "t-harbour", 1_793_000_002_000, extra = mapOf("minimized" to true)),
        )
        val back = PhoneBoard.minimized(task, cards).map { it.id }.toSet()
        assertEquals(setOf("c-merge", "c-answer"), back)
        assertEquals(PhoneRowOpening.card("c-merge"), PhoneBoard.opening(task, cards, back, canChange = true))
        // Out of reach, the phone brings nothing back, so nothing of the task is on the stack to show.
        assertEquals(PhoneRowOpening.record, PhoneBoard.opening(task, cards, canChange = false))
    }

    @Test fun aStepPutOffShowsItsCardAgainOnlyWhenThePhoneCanChange() {
        val task = row("t-harbour", status = "open", step = "deferred")
        val cards = listOf(shown("c-answer", "t-harbour", 1_793_000_002_000))
        assertEquals(PhoneRowOpening.showCard, PhoneBoard.opening(task, cards, canChange = true))
        assertEquals(PhoneRowOpening.card("c-answer"), PhoneBoard.opening(task, cards, canChange = false))
        assertEquals(PhoneRowOpening.record, PhoneBoard.opening(row("t-harbour", status = "open", step = "blocked"), emptyList(), canChange = true))
    }

    /**
     * INF-2928 piece 1, the captain's pick, until INF-2941: a first mate question's card names no task, so its row opens
     * the record, where Dismiss is.
     */
    @Test fun aFirstMateQuestionOpensItsRecord() {
        val task = row("t-question", kind = "decision", status = "open", waiting = "harbour-review-day")
        val cards = listOf(shown("harbour-review-day", "t-question", 1_793_000_001_000, actions = true, by = "firstmate"))
        assertEquals(PhoneRowOpening.record, PhoneBoard.opening(task, cards, canChange = true))
    }

    // INF-1854: re-reading a whole 1,227-row board on every task change stalled the phone's scene each couple of
    // seconds. A delta folds onto the board held, as the Mac's applyTaskBoardDelta does; only a gap re-reads.
    // A delta from an older Mac carries no `at` (pass `at = null`).
    private fun delta(base: Int, seq: Int, upserts: List<Map<String, Any?>>, removed: List<String>,
                      added: List<Map<String, String>> = emptyList(), unlinked: List<Map<String, String>> = emptyList(),
                      at: Long? = 1_793_000_100_000): PhoneBoardDelta =
        PhoneBoardDelta.read(json(mapOf(
            "baseSeq" to base, "seq" to seq, "upserts" to upserts, "removed" to removed,
            "projects" to listOf(mapOf("id" to "proj-harbour", "name" to "Harbour")),
            "links" to mapOf("added" to added, "removed" to unlinked),
        ) + (if (at == null) emptyMap() else mapOf("at" to at))))

    /** The board's time, which Done's seven days count back from, comes with each delta, as on the iPhone (INF-11309). */
    @Test fun aDeltaOnItsBaseGivesTheNextBoard() {
        val later = task("t-tide", "INF-14", "Read the tide table", "open")
        later["createdAt"] = 1_793_000_000_500
        val held = board(listOf(
            task("t-chart", "INF-12", "Chart the northern entrance", "active", "idle"),
            task("t-buoys", "INF-13", "Count the buoys", "open"),
        ))
        val next = held.applying(delta(
            41, 42,
            upserts = listOf(later, task("t-chart", "INF-12", "Chart the northern entrance", "active", "running")),
            removed = listOf("t-buoys"), added = listOf(mapOf("fromId" to "t-chart", "toId" to "t-tide", "type" to "blocks")),
        ))!!
        assertEquals(42, next.seq)
        assertEquals(1_793_000_100_000.0, next.at)
        assertEquals(listOf("t-chart", "t-tide"), next.tasks.map { it.id })
        assertEquals("running", next.tasks.first().activity)
        assertEquals(PhoneTaskGroup.working, next.groups["t-chart"])
        assertEquals(listOf("t-tide"), next.links?.map { it.toId })
        val unlinked = next.applying(delta(42, 43, emptyList(), emptyList(),
            unlinked = listOf(mapOf("fromId" to "t-chart", "toId" to "t-tide", "type" to "blocks")), at = null))!!
        assertEquals(true, unlinked.links?.isEmpty())
        assertEquals(1_793_000_100_000.0, unlinked.at)
    }

    @Test fun aDeltaPastAGapAsksForTheWholeBoardAndAnOldOneChangesNothing() {
        val held = board(listOf(task("t-chart", "INF-12", "Chart the northern entrance", "open")))
        assertNull(held.applying(delta(43, 44, emptyList(), listOf("t-chart"))))
        val stale = held.applying(delta(40, 41, emptyList(), listOf("t-chart")))!!
        assertTrue(stale.seq == 41 && stale.tasks.map { it.id } == listOf("t-chart"))
    }

    /**
     * INF-2773: a reopen reads a run of deltas and folds them with one sort; the board is the one applying each in turn
     * gives, through an upsert after a removal, a task removed after its upsert, a link added then taken away, an older
     * delta passed over, and a later gap that asks for the whole board. The board's time is the newest a delta in the
     * run brings, kept past a delta from an older Mac that brings none (INF-11309).
     */
    @Test fun aRunOfDeltasGivesTheBoardThatApplyingEachInTurnGives() {
        fun at(row: MutableMap<String, Any?>, createdAt: Long): Map<String, Any?> = row.also { it["createdAt"] = createdAt }
        val held = board(listOf(
            task("t-chart", "INF-12", "Chart the northern entrance", "active", "idle"),
            at(task("t-buoys", "INF-13", "Count the buoys", "open"), 1_793_000_000_200),
        ))
        val run = listOf(
            delta(40, 41, emptyList(), listOf("t-chart")),
            delta(41, 42, listOf(at(task("t-tide", "INF-14", "Read the tide table", "queued"), 1_793_000_000_100)),
                listOf("t-buoys"), added = listOf(mapOf("fromId" to "t-chart", "toId" to "t-tide", "type" to "blocks"))),
            delta(42, 43, listOf(at(task("t-buoys", "INF-13", "Count the buoys", "active", "running"), 1_793_000_000_200)),
                emptyList(), added = listOf(mapOf("fromId" to "t-buoys", "toId" to "t-tide", "type" to "blocks"))),
            delta(43, 44, listOf(at(task("t-mast", "INF-15", "Step the mast", "queued"), 1_793_000_000_100)),
                listOf("t-tide"), unlinked = listOf(mapOf("fromId" to "t-chart", "toId" to "t-tide", "type" to "blocks")),
                at = 1_793_000_200_000),
            delta(44, 45, listOf(task("t-chart", "INF-12", "Chart the northern entrance", "done")), emptyList(), at = null),
        )
        val stepped = run.fold(held) { board, next -> board.applying(next)!! }
        val folded = held.applying(run = run)!!
        assertEquals(stepped.seq, folded.seq)
        assertEquals(stepped.tasks.map { it.id }, folded.tasks.map { it.id })
        assertEquals(stepped.tasks.map { it.status }, folded.tasks.map { it.status })
        assertEquals(stepped.links?.map { "${it.fromId} ${it.toId}" }, folded.links?.map { "${it.fromId} ${it.toId}" })
        assertEquals(1_793_000_200_000.0, stepped.at)
        assertEquals(stepped.at, folded.at)
        assertEquals(listOf("t-chart", "t-mast", "t-buoys"), folded.tasks.map { it.id })
        assertNull(held.applying(run = run + delta(47, 48, emptyList(), emptyList())))
        assertEquals(2, held.applying(run = listOf(delta(39, 40, emptyList(), listOf("t-chart"))))?.tasks?.size)
    }

    /**
     * INF-3764: a board read without its closed rows names the Done rows it left out; a delta that brings one or removes
     * one takes it off that list, and Done counts the rows it left out until they are read.
     */
    @Test fun aBoardWithoutItsClosedRowsCountsTheDoneRowsItLeftOut() {
        val done = task("t-anchor", "INF-11", "Set the anchor", "done")
        done["closedAt"] = 1_793_000_000_400
        val held = PhoneBoard.read(json(mapOf(
            "seq" to 41, "tasks" to listOf(done, task("t-chart", "INF-12", "Chart the northern entrance", "open")),
            "projects" to listOf(mapOf("id" to "proj-harbour", "name" to "Harbour")),
            "closedLeftOut" to mapOf("done" to mapOf("proj-harbour" to listOf("t-a", "t-b"))),
        )))
        assertEquals(2, held.leftOutDone)
        val landed = PhoneTaskList(held, emptyList()).parts.first { it.section == PhoneTaskList.Section.group(PhoneTaskGroup.landed) }
        assertEquals(landed.rows.size + 2, landed.count)
        val searched = PhoneTaskList(held, emptyList(), query = "anchor").parts.firstOrNull { it.section == PhoneTaskList.Section.group(PhoneTaskGroup.landed) }
        assertEquals(searched?.rows?.size, searched?.count)

        val brought = task("t-a", "INF-9", "Sound the channel", "done")
        brought["closedAt"] = 1_793_000_000_300
        val next = held.applying(delta(41, 42, listOf(brought), emptyList()))!!
        assertEquals(listOf("t-b"), next.closedLeftOut?.done?.get("proj-harbour"))
        val emptied = next.applying(run = listOf(delta(42, 43, emptyList(), listOf("t-b"))))!!
        assertEquals(0, emptied.leftOutDone)
    }

    // INF-6620 piece 5: tags on the phone, as the Mac's Tasks panel and task record read them (docs/task-tags.md).
    private fun tagged(tasks: List<Map<String, Any?>>, projectTags: List<String>): PhoneBoard {
        val tags = projectTags.map { mapOf("id" to "tag-$it", "name" to it) }
        return PhoneBoard.read(json(mapOf(
            "seq" to 41, "tasks" to tasks, "projects" to listOf(mapOf("id" to "proj-harbour", "name" to "Harbour", "tags" to tags)),
        )))
    }

    private fun carrying(row: MutableMap<String, Any?>, names: List<String>): Map<String, Any?> =
        row.also { it["tags"] = names.map { name -> mapOf("id" to "tag-$name", "name" to name) } }

    /** A card put aside with no task carries no tag: it counts under No tag and lists only under All tags or No tag. */
    @Test fun aCardPutAsideWithNoTaskListsOnlyUnderAllTagsOrNoTag() {
        val raw = tagged(listOf(
            carrying(task("t-buoys", "INF-13", "Count the buoys", "open"), listOf("bug")),
            task("t-chart", "INF-12", "Chart the northern entrance", "open"),
        ), listOf("bug", "idea"))
        val cards = listOf(card("c-note", "Your phone is reading your Mac", null, true))
        fun aside(tag: String?): List<String> = PhoneTaskList(raw, cards, asked = tag).parts.flatMap { part -> part.aside.map { it.title } }
        val chips = PhoneTaskList(raw, cards).tagChips
        assertEquals(listOf("all", "tag-bug", "tag-idea", "none"), chips.map { it.handle })
        assertEquals(listOf(null, 1, 0, 2), chips.map { it.count })
        assertEquals(listOf("Your phone is reading your Mac"), aside(null))
        assertEquals(listOf("Your phone is reading your Mac"), aside(PhoneTaskList.noTag))
        assertEquals(emptyList<String>(), aside("tag-bug"))
    }

    /** The record's Tags row: the carried names, No tags once the project has tags, and no row while it has none. */
    @Test fun theRecordsTagsRowNamesTheTagsOrNoTags() {
        val raw = tagged(listOf(
            carrying(task("t-buoys", "INF-13", "Count the buoys", "open"), listOf("bug", "idea")),
            task("t-chart", "INF-12", "Chart the northern entrance", "open"),
        ), listOf("bug", "idea"))
        val buoys = raw.tasks.first { it.id == "t-buoys" }
        val chart = raw.tasks.first { it.id == "t-chart" }
        assertEquals("bug, idea", PhoneRecord.tagsFact(buoys, raw))
        assertEquals(PhoneMessages.recordTagsNone(), PhoneRecord.tagsFact(chart, raw))
        assertNull(PhoneRecord.tagsFact(chart, board(emptyList())))
    }
}
