package com.getinfinitary.kit

import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test

/**
 * INF-2935 (INF-2928 piece 2, the captain's direction A): the phone's task record follows the Mac's. These replay the
 * desktop record's own reading of one task in each state it draws (`recordBarOf`, `recordPillToneOf`, the record's status
 * reason and why a start could not begin from `recordStartOf`, `taskTabsOf`, `recordAttentionOf`, `recordClosedLineOf`,
 * the fold under the goal, Drop task's question and `crewStateOf`), which scripts/generate-phone-scene.ts records, so the
 * phone's record says and offers what the Mac's does for the same task. The iPhone's `PhoneRecordRulesTests`, on the
 * same recording.
 */
class PhoneRecordRulesTest {
    @Before fun words() = EnglishWords.use()

    private val recorded: JsonElement by lazy { iosFixture("PhoneTaskRecord.generated.json") }

    @Test fun theRecordReadsAsTheMacsRecord() {
        val now = recorded["now"].numeric!!
        val cases = recorded["cases"].list
        assertTrue(cases.size > 30)
        for (reading in cases) {
            val task = PhoneTask.read(reading["row"]!!)
            val name = reading["name"].text!!
            val live = reading["live"]?.takeUnless { it.isNull }?.let(PhoneCrewLive::read)
            val bar = PhoneRecord.bar(task)
            val wantBar = reading["bar"]?.takeUnless { it.isNull }
            assertEquals("$name: the bar's end", wantBar["end"].text, bar?.end?.raw)
            assertEquals("$name: the bar's next step", wantBar["next"].text, bar?.next?.raw)
            assertEquals("$name: whether the next step waits", wantBar["blocked"].bool, bar?.blocked)
            assertEquals("$name: the pill's tone", reading["pillTone"].text, PhoneRecord.pillTone(task))
            val status = PhoneRecord.status(task, now)
            assertEquals("$name: the pill", reading["status"]["mark"].text to reading["status"]["word"].text, status.mark to status.word)
            assertEquals("$name: the reason beside the pill", reading["status"]["reason"].text, status.reason)
            assertEquals("$name: why the start could not begin, in the bar", reading["notice"].text, PhoneRecord.startNotice(task))
            val wantTabs = reading["tabs"].list
            val listing = PhoneTaskFiles.list(task.cards.orEmpty())
            val tabs = PhoneRecord.tabs(task, files = listing.count)
            assertEquals("$name: the tabs", wantTabs.map { it["kind"].text }, tabs.map { it.id })
            assertEquals("$name: the tabs' words", wantTabs.map { it["label"].text }, tabs.map { it.label })
            for ((tab, want) in tabs.zip(wantTabs)) {
                val count = want["count"].numeric?.toInt() ?: continue
                assertEquals("$name: the ${want["label"].text} tab's count", count, tab.count)
            }
            // INF-9315's plan, part files-place-phone: the Files tab lists what the Mac's does, in its order, each item
            // named by the card the Mac names, and groups it by card newest first.
            val want = reading["files"]
            fun items(kind: String, identity: String) = want[kind].list.map { it[identity].text to it["card"].text }
            assertEquals("$name: the Files tab's files", items("files", "id"), listing.files.map { it.item.id to it.card.id })
            assertEquals("$name: its pictures", items("pictures", "src"), listing.pictures.map { it.item.src to it.card.id })
            assertEquals("$name: its recordings", items("recordings", "src"), listing.recordings.map { it.item.src to it.card.id })
            assertEquals("$name: its sound clips", items("sounds", "src"), listing.sounds.map { it.item.src to it.card.id })
            assertEquals("$name: how many it lists", want["count"].whole, listing.count)
            val named = listOf("files", "pictures", "recordings", "sounds").flatMap { kind -> want[kind].list.map { it["card"].text } }.toSet()
            val groups = PhoneTaskFiles.groups(listing, task.cards.orEmpty())
            assertEquals("$name: its groups, newest card first",
                task.cards.orEmpty().map { it.id }.filter { it in named }, groups.map { it.card.id })
            assertViewerPlaces(listing, groups, name)
            assertEquals("$name: the crewmate's state", reading["crew"].text, PhoneRecord.crewState(task, live).raw)
            val attention = PhoneRecord.attention(task, now)
            val wantAttention = reading["attention"]?.takeUnless { it.isNull }
            assertEquals("$name: what needs attention", wantAttention["title"].text, attention?.title)
            assertEquals("$name: its guidance", wantAttention["guidance"].text, attention?.guidance)
            assertEquals("$name: where it sits and its tone",
                wantAttention["urgent"].bool to wantAttention["danger"].bool, attention?.urgent to attention?.danger)
            assertEquals("$name: how it closed", reading["closed"].text, PhoneRecord.closedLine(task)?.words(now))
            assertEquals("$name: the fold under the goal", reading["fold"].text, PhoneRecord.wordsFoldName(task))
            assertEquals("$name: the captain's later messages", reading["asks"].list.map { it.text }, PhoneRecord.asks(task).map { it.id })
            val end = bar?.end
            val drop = reading["drop"]?.takeUnless { it.isNull }
            if (end != null && end != PhoneRecord.End.dismissQuestion) {
                val refusal = PhoneRecord.dropRefusal(task, end)
                assertEquals("$name: why it cannot be dropped", drop["refusal"].text, refusal)
                assertEquals("$name: Drop task's question", drop["question"].text, if (refusal == null) PhoneRecord.dropQuestion(task, end) else null)
            } else {
                assertNull("$name: no Drop task", drop)
            }
        }
    }

    /**
     * The plan for outside request #457, part time-on-phones: the Timeline tab says each length and lane in the Mac's
     * words, and draws every lane the computer sent, in the Mac's order, with its stretches and total as sent.
     */
    @Test fun theTimelineTabSaysWhatTheMacsSays() {
        val words = recorded["timeline"]
        assertEquals(10, words["lengths"].list.size)
        for (pair in words["lengths"].list) {
            val ms = pair.list[0].numeric!!
            assertEquals("$ms ms", pair.list[1].text, PhoneTaskTime.length(ms))
        }
        assertEquals("the lanes in the Mac's order", words["lanes"].list.map { it.list[0].text }, PhoneTaskTime.Lane.entries.map { it.raw })
        assertEquals("each lane's name", words["lanes"].list.map { it.list[1].text }, PhoneTaskTime.Lane.entries.map { it.words })

        val row = recorded["cases"].list.first { it["name"].text == "working, its time read" }["row"]!!
        val time = PhoneTask.read(row).timeRead!!
        val sent = row["time"]["lanes"].list
        assertEquals(sent.map { it["lane"].text }, time.lanes.map { it.lane.raw })
        assertEquals(sent.map { it["totalMs"].numeric }, time.lanes.map { it.totalMs })
        val working = time.lanes.first { it.lane == PhoneTaskTime.Lane.working }
        assertEquals("a 40-minute turn fills 40 of the whole's 90 minutes", listOf(40.0 / 90), working.spans.map { time.place(it).second })
        assertEquals(Triple("", "1h 30m", " from created to now, still open"), time.wholeWords)
        assertEquals("Working, 40m", PhoneTaskTime.laneRead(working))
    }

    /** A time the phone cannot read leaves out the Timeline tab and keeps the record; a lane it does not know is left out. */
    @Test fun aTimeThePhoneCannotReadLeavesOutOnlyTheTab() {
        val row = recorded["cases"].list.first { it["name"].text == "working, its time read" }["row"] as JsonObject
        fun task(patch: Map<String, Any?>): PhoneTask = PhoneTask.read(JsonObject(row + (json(patch) as JsonObject)))
        val unreadable = task(mapOf("time" to mapOf("from" to "yesterday")))
        assertNull(unreadable.timeRead)
        assertEquals(listOf("info", "cards", "activity", "crewmate"), PhoneRecord.tabs(unreadable, files = 0).map { it.id })
        val time = row["time"] as JsonObject
        val lanes = time["lanes"].list + json(mapOf("lane" to "a-lane-from-a-newer-app", "spans" to emptyList<Any>(), "totalMs" to 0))
        val newer = task(mapOf("time" to JsonObject(time + ("lanes" to JsonArray(lanes))))).timeRead!!
        assertEquals(PhoneTaskTime.Lane.entries.toList(), newer.lanes.map { it.lane })
    }

    /**
     * INF-9315's plan, part files-place-phone: the Files tab lists the same items as the Mac's in every case up to its
     * bound, which scripts/generate-phone-scene.ts enumerates from the Mac's `taskFilesOf`: a newer and an older card, each
     * holding at most two items of a pool where items share content in each way the list folds them. Each case is one
     * line, "newer/older|files|pictures|recordings|sounds|count".
     */
    @Test fun theFilesTabListsWhatTheMacsDoesInEveryCaseUpToItsBound() {
        val bound = recorded["filesBound"]
        val pool = bound["pool"].list
        val cases = bound["cases"].list.map { it.text!! }
        assertEquals("every pair of holdings: none, one or two of the ten pool items", 56 * 56, cases.size)
        for (line in cases) {
            val reading = line.split("|")
            val held = reading[0].split("/").map { part -> part.split(",").mapNotNull { it.toIntOrNull() } }
            val cards = listOf("card-n", "card-o").zip(held).map { (id, places) ->
                val row = mutableMapOf<String, JsonElement>(
                    "id" to JsonPrimitive(id), "kind" to JsonPrimitive("note"), "title" to JsonPrimitive(id),
                    "state" to JsonPrimitive("open"), "at" to JsonPrimitive(0),
                )
                for (place in places) {
                    val item = pool[place]
                    val kind = item["kind"].text!!
                    row[kind] = PhoneJson.list(row[kind].list + item["item"]!!)
                }
                PhoneTask.CardRow.read(JsonObject(row))
            }
            val listing = PhoneTaskFiles.list(cards)
            fun words(items: List<Pair<String, String>>) = items.joinToString(" ") { (identity, card) ->
                "${pool.indexOfFirst { it["item"]["id"].text == identity || it["item"]["src"].text == identity }}" +
                    (if (card == "card-n") "n" else "o")
            }
            val name = reading[0]
            assertEquals("$name: the files", reading[1], words(listing.files.map { it.item.id to it.card.id }))
            assertEquals("$name: the pictures", reading[2], words(listing.pictures.map { it.item.src to it.card.id }))
            assertEquals("$name: the recordings", reading[3], words(listing.recordings.map { it.item.src to it.card.id }))
            assertEquals("$name: the sound clips", reading[4], words(listing.sounds.map { it.item.src to it.card.id }))
            assertEquals("$name: how many it lists", reading[5], "${listing.count}")
            assertViewerPlaces(listing, PhoneTaskFiles.groups(listing, cards), name)
        }
    }

    /** The viewer opens at a pressed picture's place in the whole list's pictures: the same picture, from that group's card. */
    private fun assertViewerPlaces(listing: PhoneTaskFiles.Listing, groups: List<PhoneTaskFiles.Group>, name: String) {
        for (group in groups) {
            for (entry in group.pictures) {
                val listed = listing.pictures.getOrNull(entry.index)
                assertEquals("$name: the viewer opens at ${entry.picture.src}", entry.picture to group.card.id,
                    listed?.item to listed?.card?.id)
            }
        }
    }

    /**
     * INF-4578 piece 2: a request card stays up while the captain holds its page on the computer, so its strip on the
     * phone reads who is driving again when the Mac notes the take, though the crewmate's turn has not moved. Before, it
     * followed the turn alone and kept saying the browser was paused for the captain's help while he held it.
     */
    @Test fun aCardsBrowserStripReadsTheRecordAgainAsTheCaptainTakesItsPage() {
        val held = recorded["cases"].list.first { it["name"].text == "its browser in your hands" }
        val row = held["row"] as JsonObject
        fun task(patch: Map<String, Any?>): PhoneTask = PhoneTask.read(JsonObject(row + (json(patch) as JsonObject)))
        val updated = row["updatedAt"].numeric!!
        // Before the take: the crewmate idle, paused for the captain; the computer's note moves only `updatedAt`.
        val paused = task(mapOf("browser" to mapOf("state" to "open", "site" to "localhost:5173", "control" to "waiting")))
        val taken = task(mapOf("updatedAt" to JsonPrimitive(updated + 60_000)))
        assertEquals("the take leaves the crewmate's turn as it was", paused.activity, taken.activity)
        assertNotEquals("the take reads the strip again", PhoneRecord.browserLineRead(paused), PhoneRecord.browserLineRead(taken))
        // The crewmate answering a reply typed beside the page moves its turn, which reads it again too.
        val answering = task(mapOf("updatedAt" to JsonPrimitive(updated + 60_000), "activity" to "running"))
        assertNotEquals(PhoneRecord.browserLineRead(taken), PhoneRecord.browserLineRead(answering))
        assertEquals(PhoneRecord.browserLineRead(taken), PhoneRecord.browserLineRead(task(mapOf("updatedAt" to JsonPrimitive(updated + 60_000)))))
    }
}
