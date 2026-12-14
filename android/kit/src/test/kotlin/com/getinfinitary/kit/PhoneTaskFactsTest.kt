package com.getinfinitary.kit

import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test

/**
 * INF-1926, the captain's pick of the desktop's summary in a sheet: the phone says each task's facts in the desktop's
 * words. scripts/generate-phone-scene.ts records `taskFactsOf` and the summary's line for rows in each state it reads.
 * The iPhone's `PhoneTaskFactsTests`, on the same recording.
 */
class PhoneTaskFactsTest {
    @Before fun words() = EnglishWords.use()

    private val fixture: JsonElement by lazy { iosFixture("PhoneTaskFacts.generated.json") }
    private fun case(name: String): JsonElement = fixture["cases"].list.first { it["name"].text == name }

    // INF-8452: the captain's answer "Show it under Working, marked first mate, Start off". The row's short state and its
    // group say Working for a task handed to the first mate; one only assigned waits in the backlog for Start. Either
    // row's dim word is the Mac's `wordOf`: first mate.
    @Test fun aTaskHandedToTheFirstMateReadsWorking() {
        val handed = PhoneTask.read(case("handed to the first mate")["row"]!!)
        assertEquals("Working · With your first mate", handed.state)
        assertEquals(PhoneTaskGroup.working, handed.group)
        assertEquals("first mate", PhoneTaskList.word(handed))
        val assigned = PhoneTask.read(case("assigned to the first mate")["row"]!!)
        assertEquals("Backlog", assigned.state)
        assertEquals(PhoneTaskGroup.backlog, assigned.group)
        assertEquals("first mate", PhoneTaskList.word(assigned))
    }

    @Test fun saysEachTaskAsTheDesktopSummaryDoes() {
        val now = fixture["now"].numeric!!
        val modelNames = (fixture["modelNames"] as JsonObject).mapValues { it.value.text!! }
        val cases = fixture["cases"].list
        assertTrue(cases.size > 40)
        for (item in cases) {
            val named = item["name"].text!!
            val want = item["facts"]!!
            val facts = PhoneTaskFacts(PhoneTask.read(item["row"]!!), { model ->
                modelNames[model] ?: model.indexOf('/').takeIf { it >= 0 }?.let { model.substring(it + 1) } ?: model
            })
            val status = want["status"]
            assertEquals(named, want["key"].text, facts.key)
            assertEquals(named, want["title"].text, facts.title)
            assertEquals(named, status["mark"].text, facts.status.mark)
            assertEquals(named, status["word"].text, facts.status.word)
            assertEquals(named, status["reason"].text, facts.status.reason)
            assertEquals(named, want["label"].text, facts.status.label)
            assertEquals(named, status["outOfReach"].bool ?: false, facts.status.outOfReach)
            assertEquals(named, status["wait"].text, facts.status.wait)
            assertEquals(named, status["since"].numeric, facts.status.since)
            assertEquals(named, status["waitsOn"]?.takeUnless { it.isNull }?.list?.map { it.text }, facts.status.waitsOn)
            // The desktop leaves Now and the plan out until the record answers, and reads them null after.
            assertEquals(named, (want as JsonObject).containsKey("now"), facts.read)
            assertEquals(named, want["now"]["text"].text, facts.now?.text)
            assertEquals(named, want["now"]["at"].numeric, facts.now?.at)
            assertEquals(named, want["nowAge"].text, facts.now?.let { PhoneTaskFacts.relativeAge(it.at, now) })
            val plan = want["plan"]?.takeUnless { it.isNull }?.let(PhoneTask.Plan::read)
            assertEquals(named, plan?.items?.map { it.label }, facts.plan?.items?.map { it.label })
            assertEquals(named, plan?.items?.map { it.state }, facts.plan?.items?.map { it.state })
            assertEquals(named, want["model"].text, facts.model)
            assertEquals(named, want["tier"].text, facts.tier)
            assertEquals(named, want["reasoningWords"].text, facts.reasoning)
            assertEquals(named, want["reason"].text, facts.reason)
            // The record's Priority word, null at normal (INF-10593).
            assertEquals(named, want["priority"].text, facts.priority)
            val delivery = want["delivery"]?.takeUnless { it.isNull }
            assertEquals(named, delivery == null, facts.delivery == null)
            val change = delivery["change"]
            assertEquals(named, change["noun"].text, facts.delivery?.change?.noun)
            assertEquals(named, change["label"].text, facts.delivery?.change?.label)
            assertEquals(named, change["url"].text, facts.delivery?.change?.url)
            val checks = facts.delivery?.checks
            val wantChecks = delivery["checks"]
            assertEquals(named, wantChecks["problem"].text, checks?.problem)
            assertEquals(named, wantChecks["dot"].text, checks?.dot)
            assertEquals(named, wantChecks["words"].text, checks?.words)
            assertEquals(named, wantChecks["state"].text, checks?.state)
            assertEquals(named, wantChecks["at"].numeric, checks?.at)
            assertEquals(named, wantChecks["span"]["startedAt"].numeric, checks?.span?.startedAt)
            assertEquals(named, wantChecks["span"]["finishedAt"].numeric, checks?.span?.finishedAt)
            assertEquals(named, wantChecks["span"]["joint"].text, checks?.span?.joint)
            assertEquals(named, want["checksWords"].text, checks?.spanWords(now))
            assertEquals(named, want["checksStateWords"].text, checks?.stateWords(now))
            assertEquals(named, want["checksAgo"].text, checks?.span?.finishedAt?.let { PhoneTaskFacts.checksFinishedAgo(it, now) })
            assertEquals(named, delivery["review"]["dot"].text, facts.delivery?.review?.dot)
            assertEquals(named, delivery["review"]["words"].text, facts.delivery?.review?.words)
            val planWords = want["planWords"]?.takeUnless { it.isNull }
            val read = facts.plan
            if (read == null || read.items.isEmpty()) {
                assertEquals(named, null, planWords)
                continue
            }
            val counts = PhoneTaskFacts.planCounts(read.items)
            assertEquals(named, planWords["count"].text, "${counts.done} of ${counts.total}")
            assertEquals(named, planWords["skipped"].numeric?.toInt(), counts.skipped)
            assertEquals(named, planWords["current"].text, counts.current ?: if (counts.done == counts.total) "All done" else "Between items")
            assertEquals(named, want["planAge"].text, read.at?.let { PhoneTaskFacts.relativeAge(it, now) })
            val dots = PhoneTaskFacts.planNodes(read.items)
            val wantDots = want["planDots"]?.takeUnless { it.isNull }?.list
            assertEquals(named, wantDots?.map { it["label"].text }, dots.map { it.label })
            assertEquals(named, wantDots?.map { it["short"].text }, dots.map { it.short })
            assertEquals(named, wantDots?.map { it["state"].text }, dots.map { it.state })
            assertEquals(named, wantDots?.map { it["group"].numeric?.toInt() }, dots.map { it.group })
        }
    }
}
