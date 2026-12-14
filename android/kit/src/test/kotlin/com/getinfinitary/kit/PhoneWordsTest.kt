package com.getinfinitary.kit

import kotlinx.serialization.json.JsonArray
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test

/**
 * The iPhone kit's `PhoneWordsTests`, replayed on Android: the phone words the Mac's saved facts as the desktop does.
 * `scripts/generate-messages.ts` records the desktop's own `wordSaid` for every message in the catalog, each blank
 * filled apart, each plural at counts that pick different forms and group digits, a message filling another's blank,
 * and facts no catalog words; the phone words the same facts from its own catalog.
 */
class PhoneWordsTest {
    @Before fun words() = EnglishWords.use()

    @Test fun wordsEverySavedFactAsTheDesktopDoes() {
        val cases = iosFixture("PhoneWords.generated.json") as JsonArray
        assertTrue(cases.size > 700)
        for (sample in cases) {
            val said = PhoneSaid.read(sample["said"]!!)
            assertEquals(said.m, sample["words"].text, PhoneWords.word(said))
        }
    }

    /**
     * The phone words a feed line from the fact beside its English, names the Mac where a line in its own words says
     * this computer, as the desktop's view of another computer does, and shows the saved English of a fact it cannot
     * word. The lines are the Mac's own: `runsOnSaid`'s fact (`src/shared/repos.ts`) and a merge.
     */
    @Test fun wordsTheMacsFeedLinesNamingTheMac() {
        val place = { name: String -> mapOf("m" to name) }
        val lines = json(listOf(
            mapOf("kind" to "repo_runs_on", "at" to 1, "saidHere" to true,
                "text" to "notes-app runs on this computer now. Its next task starts here.",
                "said" to mapOf("m" to "feedRunsOnHere", "a" to mapOf("name" to "notes-app", "computer" to place("placeThisComputer"), "here" to place("placeHere")))),
            mapOf("kind" to "firstmate_note", "at" to 2, "saidHere" to true, "text" to "Paused this computer's crew."),
            mapOf("kind" to "task_event", "at" to 3, "taskKey" to "INF-61", "text" to "Merged PR #61", "said" to mapOf("m" to "noSuchMessage")),
        )) as JsonArray
        assertEquals(listOf(
            "notes-app runs on Studio Mac now. Its next task starts on Studio Mac.",
            "Paused Studio Mac's crew.",
            "Merged PR #61",
        ), lines.map { ActivityLine.read(it, "Studio Mac").text })
    }

    /**
     * The captain's choice to translate a program part's Premium wait: the phone reads the wait's saved fact in its own
     * language, whatever language the Mac wrote its line in, and an older wait as the Mac wrote it.
     */
    @Test fun wordsAPremiumWaitFromItsFact() {
        val premium = mapOf("m" to "placePremiumModelWait", "a" to mapOf("model" to "openrouter/meter-1"))
        val german = "Wartet: openrouter/meter-1, das für diese Aufgabe genannte Modell, liegt jetzt auf Premium, und Premium wurde nicht angefragt. Bestehende Arbeit bleibt, wo sie begonnen hat."
        val waits = (json(listOf(
            mapOf("line" to "$german · Beginn der Wartezeit nicht erfasst", "said" to premium),
            mapOf("line" to "$german · seit 29. Nov., 10:00", "since" to 1_795_975_200_000, "said" to premium),
            mapOf("line" to "Waiting for a computer to start it · start of wait not recorded"),
        )) as JsonArray).map(PhoneTask.QueueWait::read)
        val english = "Waiting: openrouter/meter-1, the model named for this task, is now at Premium, and premium was not asked for. Existing work stays where it started."
        assertEquals("$english · start of wait not recorded", waits[0].line)
        assertTrue(waits[1].line, waits[1].line.startsWith("$english · since "))
        assertEquals(1_795_975_200_000.0, waits[1].since!!, 0.0)
        assertEquals("Waiting for a computer to start it · start of wait not recorded", waits[2].line)
    }
}
