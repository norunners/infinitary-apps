package com.getinfinitary.kit

import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File

/**
 * The changes shown at the tap read the computer's snapshots as the iPhone does: both phones replay the iPhone kit's own
 * table (`PhoneIntents.json`), so a card leaves, returns or is put aside alike on either phone.
 */
class PhoneIntentsTest {
    private val fixture = PhoneJson.parse(File(System.getProperty("infinitary.iosFixtures"), "PhoneIntents.json").readText())
    private val home = PhoneCard.list(fixture["home"]!!)

    private fun kind(json: JsonElement): PhoneIntent.Kind {
        val card = json["card"].text!!
        val lifecycle = json["lifecycle"].text
        val offer = json["offer"].text
        return when (json["kind"].text) {
            "close" -> PhoneIntent.Kind.Close(card, lifecycle, offer)
            "choose" -> PhoneIntent.Kind.Choose(card, lifecycle, offer)
            "putAside" -> PhoneIntent.Kind.PutAside(card, lifecycle, offer)
            "seen" -> PhoneIntent.Kind.Seen(card, lifecycle, json["update"].text!!)
            "bringBack" -> PhoneIntent.Kind.BringBack(card)
            else -> error("The table names a kind this test does not read: ${json["kind"]}")
        }
    }

    private fun snapshot(entries: List<JsonElement>): List<PhoneCard> = entries.map { entry ->
        val card = home.first { it.id == entry["of"].text }
        val fields = card.value.toMutableMap()
        (entry["with"] as? JsonObject)?.forEach { (key, value) -> if (value is JsonNull) fields.remove(key) else fields[key] = value }
        PhoneCard.read(JsonObject(fields))
    }

    private fun ledger(kinds: List<PhoneIntent.Kind>) = PhoneIntentLedger().apply { kinds.forEach { add(it) } }

    /** The Home stage's own rule: cards awaiting their author leave it unless sent back, and cards put aside sit on their task's row. */
    private fun stage(cards: List<PhoneCard>) = cards.filter { (it.awaiting == null || it.sentBackAt != null) && !it.minimized }.map { it.id }

    @Test fun foldsAsTheSharedTableDoes() {
        val folds = fixture["folds"].list
        assertTrue(folds.isNotEmpty())
        for (fold in folds) {
            val name = fold["name"].text
            val shown = PhoneIntentFold.cards(home, ledger(fold["intents"].list.map(::kind)).intents)
            assertEquals(name, fold["stage"].list.map { it.text }, stage(shown))
            assertEquals(name, fold["aside"].list.map { it.text }, shown.filter { it.minimized }.map { it.id })
            fold["seen"]?.let { seen ->
                val marked = fold["intents"].list.map { it["card"].text }.toSet()
                assertEquals(name, seen.list.map { it.text }, shown.filter { it.id in marked && it.currentUpdateSeen }.map { it.id })
            }
        }
    }

    @Test fun readsEvidenceAsTheSharedTableDoes() {
        val entries = fixture["evidence"].list
        assertTrue(entries.isNotEmpty())
        for (entry in entries) {
            val says = PhoneIntentLedger.evidence(kind(entry["intent"]!!), PhoneSnapshot.Cards(snapshot(entry["snapshot"].list)))
            assertEquals(entry["name"].text, entry["says"].text, says?.name?.lowercase())
        }
    }

    @Test fun aRefusedCloseReturnsTheCardToItsPlace() {
        val close = PhoneIntent.Kind.Close("c-chart", "life-chart-1", "offer-chart-1")
        val ledger = PhoneIntentLedger()
        val id = ledger.add(close)
        assertEquals(listOf("c-buoys"), stage(PhoneIntentFold.cards(home, ledger.intents)))
        assertEquals(close, ledger.drop(id)?.kind)
        assertEquals(listOf("c-chart", "c-buoys"), stage(PhoneIntentFold.cards(home, ledger.intents)))
    }

    @Test fun aLostResultKeepsTheChangeUntilASnapshotAfterReconnecting() {
        val close = PhoneIntent.Kind.Close("c-chart", "life-chart-1", "offer-chart-1")
        val ledger = PhoneIntentLedger()
        ledger.lose(ledger.add(close), welcome = 1)
        // A push on the connection that lost the result says nothing yet.
        assertTrue(ledger.saw(PhoneSnapshot.Cards(home), welcome = 1).isEmpty())
        assertEquals(listOf("c-buoys"), stage(PhoneIntentFold.cards(home, ledger.intents)))
        assertEquals(listOf(close), ledger.saw(PhoneSnapshot.Cards(home), welcome = 2).map { it.kind })
        assertTrue(ledger.intents.isEmpty())
    }

    @Test fun anAcceptedChangeWaitsForTheSnapshotThatShowsIt() {
        val close = PhoneIntent.Kind.Close("c-chart", "life-chart-1", "offer-chart-1")
        val ledger = PhoneIntentLedger()
        ledger.accept(ledger.add(close))
        assertTrue(ledger.saw(PhoneSnapshot.Cards(home), welcome = 1).isEmpty())
        assertEquals(1, ledger.intents.size)
        ledger.saw(PhoneSnapshot.Cards(home.filter { it.id != "c-chart" }), welcome = 1)
        assertTrue(ledger.intents.isEmpty())
    }

    // The iPhone kit's task rows for the start, ending and stop cases: one task as the board and its record read it.
    private fun row(status: String, activity: String?, moves: Map<String, Boolean>? = null, more: Map<String, Any?> = emptyMap()): JsonElement =
        json(mapOf(
            "id" to "t-buoys", "key" to "INF-13", "projectId" to "proj-harbour", "parentId" to null, "kind" to "work",
            "title" to "Count the buoys", "status" to status, "createdAt" to 1_793_000_000_000, "startPolicy" to "when-ready",
            "blockedBy" to emptyList<String>(), "waitingCardId" to null,
        ) + listOfNotNull(activity?.let { "activity" to it }, moves?.let { "moves" to it.mapValues { (_, ok) -> mapOf("ok" to ok) } }) + more)

    private fun board(tasks: List<PhoneTask>): PhoneBoard =
        PhoneBoard.read(json(mapOf("seq" to 41, "tasks" to emptyList<Any>(), "projects" to listOf(mapOf("id" to "proj-harbour", "name" to "Harbour")))))
            .copy(tasks = tasks)

    @Test fun aStartReadsStartingOnTheRecordAndItsRowUntilTheHomeShowsIt() {
        EnglishWords.use()
        val queued = row("open", null, mapOf("start-task" to true))
        val ledger = ledger(listOf(PhoneIntent.Kind.Start("t-buoys", "start-task")))
        val shown = PhoneIntentFold.task(PhoneTask.read(queued), ledger.intents)
        assertEquals("Starting", shown.state)
        assertEquals(false, shown.moves?.get("start-task")?.ok)
        assertEquals("Starting", PhoneIntentFold.board(board(listOf(PhoneTask.read(queued))), ledger.intents)?.tasks?.first()?.state)
        assertTrue(ledger.saw(PhoneSnapshot.Task(queued), welcome = 1).isEmpty())
        assertEquals(1, ledger.intents.size)
        ledger.saw(PhoneSnapshot.Board(board(listOf(PhoneTask.read(row("active", "running"))))), welcome = 1)
        assertTrue(ledger.intents.isEmpty())
    }

    /** The host leaves a task's start wait out while a start stands, so the record says Starting with no wait line under it. */
    @Test fun aStartLeavesTheWaitLineOutAsTheHostDoes() {
        EnglishWords.use()
        val queued = PhoneTask.read(row("open", null, mapOf("start-task" to true),
            mapOf("queueWait" to mapOf("line" to "Waiting for a free crewmate", "since" to 1_793_000_060_000))))
        assertEquals("Waiting for a free crewmate", queued.queueWait?.line?.substringBefore(" · "))
        val shown = PhoneIntentFold.task(queued, ledger(listOf(PhoneIntent.Kind.Start("t-buoys", "start-task"))).intents)
        assertEquals("preparing", shown.startAttempt?.phase)
        assertEquals(null, shown.queueWait)
        assertEquals("", PhoneRecord.status(shown, now = 1_793_000_120_000.0).reason)
    }

    @Test fun aTaskClosedUnderAStartFreesIt() {
        val ledger = ledger(listOf(PhoneIntent.Kind.Start("t-buoys", "start-task")))
        ledger.saw(PhoneSnapshot.Task(row("dropped", null)), welcome = 1)
        assertTrue(ledger.intents.isEmpty())
    }

    @Test fun anInterruptReadsStoppingUntilTheTurnEnds() {
        EnglishWords.use()
        val running = row("active", "running")
        val ledger = ledger(listOf(PhoneIntent.Kind.Interrupt("t-buoys")))
        assertEquals("Stopping", PhoneIntentFold.task(PhoneTask.read(running), ledger.intents).state)
        assertTrue(ledger.saw(PhoneSnapshot.Task(running), welcome = 1).isEmpty())
        assertEquals(1, ledger.intents.size)
        ledger.saw(PhoneSnapshot.Task(row("active", "interrupted")), welcome = 1)
        assertTrue(ledger.intents.isEmpty())
    }

    // The iPhone kit's transcript for the steer cases: the brief, then the captain's sent lines.
    private fun crew(sent: List<String>, task: String = "t-buoys"): PhoneCrew = PhoneCrew.read(json(mapOf(
        "taskId" to task, "earlier" to 0,
        "lines" to listOf(mapOf("id" to "brief", "kind" to "brief", "text" to "Count the buoys.")) +
            sent.mapIndexed { at, words -> mapOf("id" to "line-$at", "kind" to "sent", "from" to "captain", "text" to words) },
    )))

    /**
     * The iPhone's INF-2553 on Android (INF-11932): a steer shows at the end of its own task's transcript as the
     * captain's sent line, marked sending and counted among their steers, until the transcript carries it.
     */
    @Test fun aSteerShowsAsSentUntilTheTranscriptCarriesIt() {
        val words = "Count the ones by the breakwater first."
        val held = crew(listOf(words))
        val ledger = ledger(listOf(PhoneIntent.Kind.Steer("t-buoys", words, PhoneIntentLedger.captainSteers(held))))
        val shown = PhoneIntentFold.crew(held, ledger.intents)
        assertEquals(listOf(false, false, true), shown.lines.map { it.sending })
        assertEquals(Triple("sent", "captain", words), shown.lines.last().let { Triple(it.kind, it.from, it.words) })
        assertEquals(2, PhoneIntentLedger.captainSteers(shown))
        val other = crew(listOf(words), task = "t-chart")
        assertEquals(other, PhoneIntentFold.crew(other, ledger.intents))
        assertTrue(ledger.saw(PhoneSnapshot.Crew(held), welcome = 1).isEmpty())
        assertEquals(1, ledger.intents.size)
        val carried = crew(listOf(words, words))
        ledger.saw(PhoneSnapshot.Crew(carried), welcome = 1)
        assertTrue(ledger.intents.isEmpty())
        assertEquals(carried, PhoneIntentFold.crew(carried, ledger.intents))
    }
}
