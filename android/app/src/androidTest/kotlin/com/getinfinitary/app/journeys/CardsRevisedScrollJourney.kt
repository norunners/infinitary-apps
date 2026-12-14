package com.getinfinitary.app.journeys

import android.os.SystemClock
import android.util.Log
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.uiautomator.By
import org.junit.Assert.fail
import org.junit.Test
import org.junit.runner.RunWith

/**
 * The `cards-revised-scroll` part (scripts/android-test-plan.ts), what the iPhone's
 * `testRevisedCardScrollsToItsChoices` checks. INF-6865, the captain: "having a problem with this card - i can't scroll
 * further up, so i can't see the action buttons". INF-6866 found the cause: a long card revised in place into folded
 * sections with marked new parts, while the captain read it at its end, left the body an inner scroller of a stale
 * height that took the swipe.
 *
 * Data: a crewmate's long decision as card 2 of 3, with figures, two questions, six sections and three choices,
 * revised in place with its new parts marked and every section open, then, while read at its end, revised in place
 * again into folded sections with its new parts marked. Completion, after each version: the body's first words sit at
 * the body's top at rest and at the card's end, a swipe moves the whole body, and every choice can be pressed at rest
 * or at the card's end. Each step's problems are gathered and reported together, so a failing run names every step
 * that broke.
 */
@RunWith(AndroidJUnit4::class)
class CardsRevisedScrollJourney : CardLayoutJourney() {
    @Test fun revisedCardScrollsToItsChoices() {
        launchFresh()
        join()
        cardTitle(JOIN_NOTE)
        val fixture = home("revised-scroll-card")
        val title = fixture.getString("title")
        val first = fixture.getString("first")
        val actions = fixture.getJSONArray("actions").let { list -> (0 until list.length()).map { list.getString(it) } }
        showCard(title)
        val card = listed(title)
        waitForBody(card)
        val problems = mutableListOf<String>()
        problems += revisedScrollProblems("1 first shown", card, first, actions)

        reviseInPlace(card, "marked")
        problems += revisedScrollProblems("2 revised with its new parts marked, read from its top", card, first, actions)

        // The captain reads down to the card's end, and the crewmate folds every section while it is there.
        settle(card, up = true)
        reviseInPlace(card, "folded-marked")
        problems += revisedScrollProblems("3 revised into folded sections with new parts marked, read at its end", card, first, actions)

        requireNoProblems(problems)
    }

    /**
     * The crewmate's revision in place, once the phone draws it. The phone builds a card's body anew for each version it
     * shows, so the revision has reached the card once the body on the screen is no longer the one drawn before it.
     */
    private fun reviseInPlace(card: Listed, version: String) {
        val before = requireVisible(By.res("card-${card.id}").hasDescendant(body()), "${card.title} before the $version revision")
            .findObject(body())
        home("revised-scroll-card-revise", body = """{"version":"$version"}""")
        // A node read before a redraw answers unequal once its view is gone.
        fun rebuilt() = runCatching { frame(card, 1_000)?.findObject(body())?.let { it != before } }.getOrNull() == true
        val deadline = SystemClock.uptimeMillis() + REACH_MS
        while (!rebuilt() && SystemClock.uptimeMillis() < deadline) SystemClock.sleep(250)
        if (!rebuilt()) fail("The $version revision never reached the card\n${dump()}")
        waitForBody(card)
        frame(card)?.let { steady(scroller(it).visibleBounds) }
    }

    /** The shown card after one step, read where it rests and again at its end; the card is left where it rested. */
    private fun revisedScrollProblems(step: String, card: Listed, first: String, actions: List<String>): List<String> {
        val problems = mutableListOf<String>()
        fun say(words: String) { problems += "$step: $words" }
        val frame = frame(card) ?: return listOf("$step: no frame for ${card.title}\n${dump()}")
        steady(scroller(frame).visibleBounds)

        // UiAutomator reads no word scrolled out of the card, so the first words are read only while the body's top
        // shows; the body keeps no scroller of its own, so they can only leave its top by sliding inside it.
        fun wordsAtTop(place: String) {
            val shown = frame(card, 2_000) ?: return say("the card went away $place")
            val area = scroller(shown).visibleBounds
            val drawn = shown.findObject(body()) ?: return
            val top = drawn.visibleBounds.top
            if (top <= area.top + 1) return
            val words = drawn.findObject(By.textStartsWith(first)) ?: return say("the body's first words are not in the body $place")
            val gap = words.visibleBounds.top - top
            if (gap < -1) say("the body's first words sit %.0f dp above the body's own top %s".format(-gap / density, place))
        }
        fun bodyTop(): Int? = runCatching { frame(card, 2_000)?.findObject(body())?.visibleBounds?.top }.getOrNull()

        wordsAtTop("at rest")
        val atRest = actions.filter { pressable(card, it) }.toSet()
        val bodyAtRest = bodyTop()
        picture("revised-scroll-${step.substringBefore(' ')}-at-rest")
        val flings = settle(card, up = true)
        picture("revised-scroll-${step.substringBefore(' ')}-at-the-end")
        wordsAtTop("at the card's end")
        val bodyAtEnd = bodyTop()
        if (atRest.size < actions.size && bodyAtRest != null && bodyAtEnd != null && kotlin.math.abs(bodyAtEnd - bodyAtRest) < 1) {
            say("a swipe up did not move the card's body, and not every choice shows at rest")
        }
        for (id in actions) if (id !in atRest && !pressable(card, id)) {
            val at = runCatching { frame(card, 2_000)?.findObject(By.res("card-action-$id"))?.visibleBounds }.getOrNull()
            say("card-action-$id cannot be pressed at rest or at the card's end, at ${at ?: "no place on the screen"}, card ${frame(card, 2_000)?.visibleBounds} after $flings flings")
        }
        Log.i("CardJourney", "REVISED SCROLL $step: body at rest $bodyAtRest, at the end $bodyAtEnd after $flings flings, choices at rest $atRest -> ${problems.ifEmpty { listOf("ok") }}")
        settle(card, up = false)
        wordsAtTop("back at rest")
        return problems
    }
}
