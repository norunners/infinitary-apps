package com.getinfinitary.app.journeys

import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.uiautomator.By
import org.junit.Test
import org.junit.runner.RunWith

/**
 * A card's body reaches accessibility whole each time its card comes to the stage after another body closed
 * (docs/android.md, "Home"). On Android System WebView 133 a new body's nodes could take a closed body's "a leaf, no
 * children" answers, so TalkBack and every journey read only the card's title in a quarter to half of these rounds while
 * the words stood drawn on screen. An Android-only part: the iPhone's web view keeps no such answers.
 */
@RunWith(AndroidJUnit4::class)
class CardBodyReadJourney : TalkJourney() {
    @Test fun eachBodyReadsWholeEveryTime() {
        launchJoined()
        val missed = mutableListOf<String>()
        repeat(ROUNDS) { round ->
            // Each fixture clears the cards before it raises its own, so every card here is a new body born after one closed.
            val google = home("google-question-card")
            showCard(google.getString("title"))
            val question = google.getString("question")
            if (!soon(READ_MS) { device.hasObject(By.text(question)) || allWords().any { it.first == question } }) missed += "round $round: Google's question"
            // Scrolling to the card's foot, as a person answering does, opens more of the body's nodes before it closes.
            for (id in strings(google.getJSONArray("actions"))) reveal(By.res("card-action-$id"), "the button for $id")

            val plan = home("plan-careful-card")
            showCard(plan.getString("title"))
            val first = strings(plan.getJSONArray("approaches"))[0]
            if (!soon(READ_MS) { pageParts().any { it.words == first || it.words.startsWith("$first ") } }) missed += "round $round: the plan's first approach"

            val batch = home("batch-setup-card")
            showCard(batch.getString("title"))
            if (!soon(READ_MS) { BATCH_PROJECTS.all { device.hasObject(By.clazz("android.widget.CheckBox").textStartsWith(it)) } }) {
                missed += "round $round: the batch card's project rows"
            }
        }
        requireThat(missed.isEmpty(), "A card's body was on screen but its words never reached accessibility:\n${missed.joinToString("\n")}")
    }

    private companion object {
        /** Without the fix a round missed a body a quarter to half of the time, so eight rounds miss at least once in nine runs of ten. */
        const val ROUNDS = 8

        /** A body read whole within 1 s of its card coming to the stage; a missed one never came back in 2 minutes. */
        const val READ_MS = 10_000L

        /** The two projects `raiseBatchSetupCard` proposes (tests/helpers/phoneCrewCards.ts), whose rows are checkboxes. */
        val BATCH_PROJECTS = listOf("alpha-service", "beta-cli")
    }
}
