package com.getinfinitary.app.journeys

import android.graphics.Rect
import android.view.KeyEvent
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.uiautomator.By
import androidx.test.uiautomator.UiObject2
import org.junit.Test
import org.junit.runner.RunWith

/**
 * The `card-questions` part (scripts/android-test-plan.ts), what the iPhone's `testCardQuestionSteps` checks: the
 * desktop's question stepper at a decision card's foot (docs/keyboard.md, "Moving between a card's questions") counts
 * the questions still to answer between a previous and a next arrow, which bring each question into the card's view and
 * go round at the ends, a tap on the count brings the next unanswered question, and Ctrl+J and Ctrl+Shift+J step with the
 * keyboard, and the count on the card's back steps the same way, turning the card to its face; a playable card steps the same way and a card of staged settings shows no stepper; a select the captain may
 * skip counts as a default; and Google's four choices fit the screen as buttons that cover no other. The iPhone part's
 * plan and batch setup cards wait on the branch of pending journeys (docs/android.md): Chrome at times leaves parts of
 * their long bodies out of the accessibility tree for minutes, on fresh reads.
 *
 * Data: the disposable test home's question, preview, default and Google cards. Completion: each card reads as on the
 * Mac.
 */
@RunWith(AndroidJUnit4::class)
class CardQuestionsJourney : TalkJourney() {
    // One test: the join link works once, so every step reads the one home the first step joined.
    @Test fun stepsThroughACardsQuestions() {
        launchJoined()
        questionSteps()
        playableAndSettingsCards()
        defaults()
        googleChoicesFit()
        requireEveryFact()
    }

    private val count = By.res(COUNT)
    private val previous = By.res(PREVIOUS)
    private val next = By.res(NEXT)

    /**
     * A control at the card's foot, brought into the card's view first. On Android the foot scrolls with the card, under
     * a question card's body of eighteen readings, further than `reveal`'s steps from the card's top reach, and
     * UiAutomator finds no Compose node scrolled out of view; `CardNodes.reveal` reads the whole tree and drags the card's
     * margin as far as the foot takes.
     */
    private fun foot(id: String, why: String): UiObject2 {
        CardNodes.reveal(device) { CardNodes.bounds(instrumentation, id) }
        return requireVisible(By.res(id), why)
    }

    private fun countReads(words: String) {
        foot(COUNT, "the footer's count")
        requireSoon("The count never read $words: \"${runCatching { wordsIn(device.findObject(count)) }.getOrDefault("")}\"") {
            wordsIn(device.findObject(count)).let { it == words || it.startsWith("$words · ") }
        }
    }

    /** Wholly inside the card's scroller, which the pinned choices sit under. */
    private fun inCardView(words: String): Boolean {
        val shown = device.findObject(By.text(words)) ?: return false
        val view = cardScroller()?.visibleBounds ?: return false
        return Rect(view).apply { inset(-1, -1) }.contains(shown.visibleBounds) && shown.visibleBounds.height() > 0
    }

    private fun inView(words: String, step: String) = requireSoon("After $step, \"$words\" lay outside the card's view") { inCardView(words) }

    private var questions = emptyList<String>()

    private fun questionSteps() {
        val fixture = home("question-card")
        val title = fixture.getString("title")
        questions = strings(fixture.getJSONArray("questions"))
        showCard(title)
        requireWordsOnPage(questions[2], "the card's last question", 20_000)
        fact("The last question starts below the card's view") { requireThat(!inCardView(questions[2]), "The last question already showed, so no step could prove it moved") }
        fact("The footer counts the questions and steps through them") {
            foot(COUNT, "the footer's count of questions")
            countReads("3 to answer")
            requireVisible(previous, "the previous arrow")
            requireVisible(next, "the next arrow")
            picture("card-questions-footer")
            foot(PREVIOUS, "the previous arrow").click()
            inView(questions[2], "the previous arrow from no question")
            foot(NEXT, "the next arrow").click()
            inView(questions[0], "the next arrow from the last question")
            tap(By.clazz("android.widget.RadioButton").textStartsWith("Tuesday"))
            countReads("2 to answer")
            foot(COUNT, "the footer's count").click()
            inView(questions[1], "the count after the first question was answered")
            pressCtrl(KeyEvent.KEYCODE_J)
            inView(questions[2], "Ctrl+J from the second question")
            device.pressKeyCode(KeyEvent.KEYCODE_1)
            countReads("1 to answer")
            pressCtrl(KeyEvent.KEYCODE_J, shift = true)
            pressCtrl(KeyEvent.KEYCODE_J, shift = true)
            inView(questions[0], "Ctrl+Shift+J twice from the third question")
        }
        // As the iPhone's `stepQuestion`: a reply turns the card to its thread on the back, whose foot keeps the count,
        // and a step from there turns the card to its face, where the question is.
        fact("The back keeps the count, and its step turns the card to the question on its face") {
            CardNodes.reveal(device) { CardNodes.bounds(instrumentation, "card-reply") }
            tap(By.res("card-reply"))
            // No shell reads this command, so quotes would be typed as words.
            device.executeShellCommand("input text Which%sboat%sis%sfree?")
            tap(By.res("card-send").enabled(true))
            requireVisible(By.res("card-back"), "the card's back, which a reply turns to")
            countReads("1 to answer")
            picture("card-questions-back")
            device.findObject(count).click()
            requireSoon("The step from the back left the card on its back") { !device.hasObject(By.res("card-back")) }
            inView(questions[1], "the back's count with the second question unanswered")
        }
    }

    private fun playableAndSettingsCards() {
        showCard(home("preview-question-card").getString("title"))
        requireWordsOnPage(questions[0], "the playable card's first question", 20_000)
        fact("A playable card counts and steps through its named questions") {
            foot(COUNT, "the playable card's count")
            countReads("3 to answer")
            requireVisible(previous, "the previous arrow")
            requireVisible(next, "the next arrow")
            picture("preview-card-questions-footer")
            foot(PREVIOUS, "the previous arrow").click()
            inView(questions[2], "the previous arrow on a playable card")
            pressCtrl(KeyEvent.KEYCODE_J)
            inView(questions[0], "Ctrl+J wraps to the playable card's first question")
            pressCtrl(KeyEvent.KEYCODE_J, shift = true)
            inView(questions[2], "Ctrl+Shift+J returns to the playable card's last question")
            picture("preview-card-questions-stepped")
        }

        showCard(home("preview-settings-card").getString("title"))
        fact("Staged settings count as picked") { reveal(By.text("2 of 2 picked · 1 changed"), "the settings card's count") }
        fact("Staged settings show no stepper") {
            requireAbsent(count, "a stepper count on a settings card")
            requireAbsent(previous, "a previous arrow on a settings card")
            requireAbsent(next, "a next arrow on a settings card")
        }
        // A shortcut with no question to step to leaves the reply's focus where it was.
        val reply = reveal(By.res("card-reply"), "the card's reply field")
        reply.click()
        requireSoon("The reply never took focus") { device.findObject(By.res("card-reply"))?.isFocused == true }
        for (shift in listOf(false, true)) {
            pressCtrl(KeyEvent.KEYCODE_J, shift)
            fact("A settings-only shortcut leaves focus in the reply (shift $shift)") {
                requireThat(device.findObject(By.res("card-reply"))?.isFocused == true, "Ctrl${if (shift) "+Shift" else ""}+J moved focus out of the reply")
            }
        }
        back()
    }

    private fun defaults() {
        for (command in listOf("default-card", "preview-default-card")) {
            val fixture = home(command)
            showCard(fixture.getString("title"))
            val line = fixture.getString("defaultLine")
            fact("The skipped select reads its default ($command)") { requireWordsOnPage(line, "the select's default line", 20_000) }
            fact("The count names one to answer and one default ($command)") {
                foot(COUNT, "the default card's count")
                countReads("1 to answer · 1 default")
            }
            picture(if (command == "default-card") "card-questions-default" else "preview-card-questions-default")
        }
    }

    private fun googleChoicesFit() {
        val google = home("google-question-card")
        val choices = strings(google.getJSONArray("actions"))
        requireThat(choices.size == 4, "Gmail's question offers four choices: $choices")
        showCard(google.getString("title"))
        requireWordsOnPage(google.getString("question"), "Google's question in the body", 20_000)
        val screen = Rect(0, 0, device.displayWidth, device.displayHeight)
        for (id in choices) {
            fact("$id can be tapped") {
                reveal(By.res("card-action-$id"), "the button for $id")
                waitUntilEnabled(By.res("card-action-$id"), "The button for $id")
            }
            fact("$id fits the screen") {
                val button = reveal(By.res("card-action-$id"), "the button for $id")
                requireThat(Rect(screen).apply { inset(-1, -1) }.contains(button.visibleBounds), "$id at ${button.visibleBounds} runs past the screen $screen")
            }
        }
        fact("No two choices cover each other") {
            val bounds = choices.map { id -> reveal(By.res("card-action-$id"), "the button for $id").visibleBounds }
            for (one in bounds.indices) for (other in one + 1 until bounds.size) {
                val inner = Rect(bounds[one]).apply { inset(1, 1) }
                requireThat(!Rect.intersects(inner, bounds[other]), "${choices[one]} at ${bounds[one]} covers ${choices[other]} at ${bounds[other]}")
            }
        }
        picture("card-questions-google-buttons")
    }

    private companion object {
        const val COUNT = "card-answers"
        const val PREVIOUS = "card-question-previous"
        const val NEXT = "card-question-next"
    }
}
