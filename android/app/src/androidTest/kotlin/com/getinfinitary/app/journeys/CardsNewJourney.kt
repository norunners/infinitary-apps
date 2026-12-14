package com.getinfinitary.app.journeys

import android.os.SystemClock
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.uiautomator.By
import org.junit.Assert.fail
import org.junit.Test
import org.junit.runner.RunWith

/**
 * The `cards-new` part (scripts/android-test-plan.ts), what the iPhone's `testNewCardsWalk` checks. INF-7399, from a
 * report of a phone whose "N new" went round its new cards without end, skipping some, with its count never falling.
 *
 * Data: four new first mate cards on an emptied stack (`new-cards-fixture`), put up three times. Completion: with the
 * computer taking each sighting, three presses show the other three cards in order as the count falls to none; with the
 * computer refusing every sighting (`refuse-seen`), three presses show each of the other three once, and then "N new"
 * goes away rather than going round; once the computer takes sightings again and the phone is back in its reach, the
 * phone sends the refused sightings again and the computer holds all four cards seen; with a first card whose body
 * draws slowly, pressed past before it draws, "N new" shows the other three, comes back to it once and goes away.
 */
@RunWith(AndroidJUnit4::class)
class CardsNewJourney : CardLayoutJourney() {
    @Test fun newCardsWalk() {
        launchFresh()
        join()
        cardTitle(JOIN_NOTE)

        val taken = newCards(round = 1)
        countReads("3 new", "with three cards after ${taken[0]} new")
        pressNew(taken, listOf("2 new", "1 new", null))
        placeReads("4 of 4")
        waitForSeen(taken.toSet(), "The computer took every sighting")
        picture("cards-new-taken")

        home("refuse-seen", body = """{"refuse":true}""")
        val refused = newCards(round = 2)
        countReads("3 new", "with three cards after ${refused[0]} new and every sighting refused")
        // Each card's sighting is refused, so all four stay new and the shown one is never counted.
        pressNew(refused, listOf("3 new", "3 new", null))
        placeReads("4 of 4")
        requireAbsent(By.res("card-new"), "N new went round again after showing each new card once")
        val marked = seenTitles()
        if (marked.intersect(refused.toSet()).isNotEmpty()) fail("The computer took a sighting it refused: $marked\n${dump()}")
        picture("cards-new-refused")

        home("refuse-seen", body = """{"refuse":false}""")
        home("offline")
        requireVisible(By.res("reach-line"), "the reach line saying the computer is out of reach", OUT_OF_REACH_MS)
        home("online")
        if (!waitForGone(By.res("reach-line"), OUT_OF_REACH_MS)) fail("The phone never came back in reach\n${dump()}")
        waitForSeen(refused.toSet(), "Back in reach, the phone sent each refused sighting again")
        picture("cards-new-sent-again")

        // The captain's pick on the review: a card passed before its body drew was never read, so once N new has shown
        // every new card it comes back to that one, then goes away.
        val passed = newCards(round = 3, slowFirst = true)
        pressNew(passed, listOf("3 new", "2 new", "1 new"))
        if (passed[0] in seenTitles()) fail("The slow first card was marked seen though the press left it before it drew\n${dump()}")
        pressNew(listOf(passed[3], passed[0]), listOf(null))
        requireAbsent(By.res("card-new"), "N new stayed after coming back to the card it passed")
        waitForSeen(passed.toSet(), "Back on the passed card, the phone marked it seen")
        picture("cards-new-passed-returned")
    }

    /** Puts up four new cards and waits for the first, shown and, unless its body is slow, drawn, with the others counted. */
    private fun newCards(round: Int, slowFirst: Boolean = false): List<String> {
        val fixture = home("new-cards-fixture", body = """{"round":$round,"slowFirst":$slowFirst}""")
        val titles = fixture.getJSONArray("titles").let { list -> (0 until list.length()).map { list.getString(it) } }
        requireVisible(By.res("card-title").text(titles[0]), "the first new card, ${titles[0]}", 15_000)
        requireVisible(By.res("card-new"), "N new, counting the new cards after ${titles[0]}")
        if (!slowFirst) waitForSighted(titles[0])
        return titles
    }

    /**
     * Presses "N new" once for each card after the first, waiting each time for the card it shows to rest alone in the
     * row and its sighting to reach the home, and reads the count that card leaves; null is no count.
     */
    private fun pressNew(titles: List<String>, counts: List<String?>) {
        for ((title, count) in titles.drop(1).zip(counts)) {
            requireVisible(By.res("card-new"), "N new before $title showed").click()
            if (!restsOn(title)) fail("N new showed ${shownTitles()}, not $title\n${dump()}")
            waitForSighted(title)
            val deadline = SystemClock.uptimeMillis() + WAIT_MS
            var said = countSays()
            while (said != count?.lowercase() && SystemClock.uptimeMillis() < deadline) {
                SystemClock.sleep(200)
                said = countSays()
            }
            if (said != count?.lowercase()) fail("On $title the count read ${said ?: "nothing"}, not ${count ?: "nothing"}\n${dump()}")
        }
    }

    /** What "N new" says, its words or its spoken label, in lower case; null when it is not there. */
    private fun countSays(): String? = runCatching {
        device.findObject(By.res("card-new"))?.let { (it.text ?: it.contentDescription)?.lowercase() }
    }.getOrNull()

    private fun countReads(words: String, why: String) {
        requireVisible(By.res("card-new"), "N new $why")
        val said = countSays()
        if (said != words.lowercase()) fail("N new reads $said, not $words, $why\n${dump()}")
    }

    private fun placeReads(place: String) {
        val said = place()
        if (said != place) fail("The pager reads $said, not $place\n${dump()}")
    }

    private fun titles(key: String): Set<String> {
        val list = home("new-cards-state", method = "GET").optJSONArray(key) ?: return emptySet()
        return (0 until list.length()).map { list.getString(it) }.toSet()
    }

    private fun seenTitles(): Set<String> = titles("seen")

    /** Waits for the card's sighting to reach the home: the phone sends one once the card drew while shown at rest. */
    private fun waitForSighted(title: String) {
        val deadline = SystemClock.uptimeMillis() + WAIT_MS
        var sighted = titles("sighted")
        while (title !in sighted && SystemClock.uptimeMillis() < deadline) {
            SystemClock.sleep(250)
            sighted = titles("sighted")
        }
        if (title !in sighted) fail("$title never drew while shown at rest: the home has sightings of ${sighted.sorted()} only\n${dump()}")
    }

    private fun waitForSeen(titles: Set<String>, why: String) {
        val deadline = SystemClock.uptimeMillis() + REACH_MS
        var seen = seenTitles()
        while (!seen.containsAll(titles) && SystemClock.uptimeMillis() < deadline) {
            SystemClock.sleep(250)
            seen = seenTitles()
        }
        if (!seen.containsAll(titles)) fail("$why: seen ${seen.sorted()}, wanted ${titles.sorted()}\n${dump()}")
    }
}
