package com.getinfinitary.app

import android.app.Application
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.toArgb
import androidx.compose.ui.graphics.toPixelMap
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.test.assertCountEquals
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.assertTextEquals
import androidx.compose.ui.test.captureToImage
import androidx.compose.ui.test.getBoundsInRoot
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onAllNodesWithTag
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.test.performClick
import androidx.compose.ui.text.TextLayoutResult
import androidx.test.core.app.ApplicationProvider
import com.getinfinitary.kit.PhoneCard
import com.getinfinitary.kit.PhoneContract
import com.getinfinitary.kit.PhoneJson
import com.getinfinitary.kit.PhoneWords
import com.getinfinitary.kit.get
import com.getinfinitary.kit.text
import com.github.takahirom.roborazzi.captureRoboImage
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode
import java.io.File

/**
 * The iPhone's footer (`PhoneCardFoot.swift`, `footerKind`) and the Mac's: a card's default choice is drawn muted while a
 * required question in its body has no answer, and takes the accent once every one has. Robolectric has no System
 * WebView, so the foot is handed the readings the card runtime posts as the person answers.
 */
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(application = Application::class, sdk = [35], qualifiers = "w411dp-h891dp-xxhdpi")
class CardChoicesTest {
    @get:Rule val compose = createComposeRule()

    private val context: Application = ApplicationProvider.getApplicationContext()
    private val pictures = File("build/outputs/roborazzi")

    @Before fun words() { PhoneWords.source = ResourceWords(context.resources, context.packageName) }

    /** The phone test home's survey card (`draft-card`): two required questions, and Decline, which the computer adds. */
    private val survey = PhoneCard.read(PhoneJson.obj(
        "id" to JsonPrimitive("card-fm-phone-draft-card"), "title" to JsonPrimitive("Book the harbour survey"),
        "author" to JsonPrimitive("firstmate"),
        "body" to JsonPrimitive("""<p>The harbour survey needs two answers before the crew books the boat.</p>
            <fieldset data-inf-options-only><legend>Which day should the survey run?</legend>
            <label><input type="radio" name="day" required value="tuesday"> Tuesday</label>
            <label><input type="radio" name="day" required value="thursday"> Thursday</label></fieldset>
            <fieldset data-inf-options-only><legend>Which boat goes out?</legend>
            <label><input type="radio" name="boat" required value="pilot"> The pilot boat</label>
            <label><input type="radio" name="boat" required value="launch"> The survey launch</label></fieldset>"""),
        "actions" to JsonArray(listOf(
            PhoneJson.obj("id" to JsonPrimitive("book"), "label" to JsonPrimitive("Book the survey"), "default" to JsonPrimitive(true)),
            PhoneJson.obj("id" to JsonPrimitive("wait"), "label" to JsonPrimitive("Not now")),
            PhoneJson.obj("id" to JsonPrimitive("decline"), "label" to JsonPrimitive("Decline"), "declines" to JsonPrimitive(true)),
        )),
        "lifecycleId" to JsonPrimitive("life-survey-1"), "offerId" to JsonPrimitive("offer-survey-1"),
    ))

    /** The card runtime's `answers` message for the survey: `answered` counts the required questions with a pick. */
    private fun reading(day: String?, boat: String?): JsonElement {
        fun answer(name: String, value: String?) = PhoneJson.obj(
            "name" to JsonPrimitive(name), "values" to JsonArray(listOfNotNull(value).map(::JsonPrimitive)),
            "changed" to JsonPrimitive(value != null),
        )
        val answered = listOfNotNull(day, boat).size
        return PhoneJson.obj(
            "type" to JsonPrimitive("answers"), "answered" to JsonPrimitive(answered), "of" to JsonPrimitive(2),
            "steps" to JsonPrimitive(2), "changed" to JsonPrimitive(answered), "picked" to JsonPrimitive(answered),
            "defaults" to JsonPrimitive(0), "answers" to JsonArray(listOf(answer("day", day), answer("boat", boat))),
        )
    }

    /** The default choice's face beside its label, inside the face's leading padding where no letter is drawn. */
    private fun defaultFace(): Int {
        val pixels = compose.onNodeWithTag("card-action-book").captureToImage().toPixelMap()
        val density = context.resources.displayMetrics.density
        return pixels[(8 * density).toInt(), pixels.height / 2].toArgb()
    }

    @Test fun theDefaultWaitsMutedUntilEveryRequiredQuestionHasAnAnswer() {
        var reading by mutableStateOf<JsonElement?>(reading(day = null, boat = null))
        val palette = PhonePalette.Light
        compose.setContent {
            PhoneLook(dark = false) {
                Box(Modifier.background(palette.raised)) { CardChoices(survey, reading, enabled = true, onChoose = {}, onNoteDone = {}) }
            }
        }

        assertEquals("With no answer the default shows the card under it", palette.raised.toArgb(), defaultFace())
        compose.onRoot().captureRoboImage(File(pictures, "card-choices-unanswered.png").path)

        reading = reading(day = "tuesday", boat = null)
        compose.waitForIdle()
        assertEquals("With one of two answers the default still waits", palette.raised.toArgb(), defaultFace())

        reading = reading(day = "tuesday", boat = "pilot")
        compose.waitForIdle()
        assertEquals("With every answer the default is filled with the accent", palette.accent.toArgb(), defaultFace())
        compose.onRoot().captureRoboImage(File(pictures, "card-choices-answered.png").path)
    }

    /**
     * The iPhone's answers line (`answersCount` in `PhoneCardFoot.swift`, INF-11846): beside the
     * survey's choices the count reads 2 to answer, then 1 to answer, then 2 of 2 once both questions have a pick. Each
     * reads whole on one line between its arrows, the choices going on to the next line when it leaves them no room, as
     * the iPhone's `PhoneChoiceRow` places them.
     */
    @Test fun theCountSaysWhatIsLeftToAnswerUntilEveryQuestionHasAPick() {
        var reading by mutableStateOf<JsonElement?>(reading(day = null, boat = null))
        val palette = PhonePalette.Light
        compose.setContent {
            PhoneLook(dark = false) {
                Box(Modifier.background(palette.raised)) {
                    CardChoices(survey, reading, enabled = true, onChoose = {}, onNoteDone = {}, onStep = { _, _ -> })
                }
            }
        }

        countShowsWhole("2 to answer")
        compose.onRoot().captureRoboImage(File(pictures, "card-answers-unanswered.png").path)

        reading = reading(day = "tuesday", boat = null)
        compose.waitForIdle()
        countShowsWhole("1 to answer · 1 changed")
        compose.onRoot().captureRoboImage(File(pictures, "card-answers-one-left.png").path)

        reading = reading(day = "tuesday", boat = "pilot")
        compose.waitForIdle()
        countShowsWhole("2 of 2 picked · 2 changed")
        compose.onRoot().captureRoboImage(File(pictures, "card-answers-answered.png").path)
    }

    private fun countShowsWhole(words: String) {
        compose.onNodeWithTag("card-answers").assertTextEquals(words)
        val layouts = mutableListOf<TextLayoutResult>()
        val laidOut = compose.onNodeWithText(words, useUnmergedTree = true).fetchSemanticsNode()
            .config[SemanticsActions.GetTextLayoutResult].action?.invoke(layouts)
        assertEquals("\"$words\" gave no layout", true, laidOut)
        assertEquals("\"$words\" broke over lines beside the choices", 1, layouts.single().lineCount)
        compose.onNodeWithTag("card-question-previous").assertIsDisplayed()
        compose.onNodeWithTag("card-question-next").assertIsDisplayed()
    }

    /**
     * The iPhone's stepper (`docs/keyboard.md`, "Moving between a card's questions"): the arrow before the count steps
     * back, the count goes on to the next question with no answer, and the arrow after it steps on.
     */
    @Test fun theStepperStepsBackToTheNextUnansweredAndOn() {
        val steps = mutableListOf<Pair<Int, Boolean>>()
        compose.setContent {
            PhoneLook(dark = false) {
                CardChoices(survey, reading(day = null, boat = null), enabled = true, onChoose = {}, onNoteDone = {},
                    onStep = { step, unpicked -> steps += step to unpicked })
            }
        }

        compose.onNodeWithTag("card-question-previous").performClick()
        compose.onNodeWithTag("card-answers").performClick()
        compose.onNodeWithTag("card-question-next").performClick()

        assertEquals(listOf(-1 to false, 1 to true, 1 to false), steps)
    }

    /**
     * CardQuestionsJourney's settings card, as the iPhone's `testCardQuestionSteps` reads it: a preview's staged settings
     * count as picked, and with no question a person can reach there is no stepper.
     */
    @Test fun stagedSettingsCountWithNoStepper() {
        val settings = PhoneJson.obj(
            "type" to JsonPrimitive("answers"), "answered" to JsonPrimitive(2), "of" to JsonPrimitive(2),
            "steps" to JsonPrimitive(0), "changed" to JsonPrimitive(1), "picked" to JsonPrimitive(2),
            "defaults" to JsonPrimitive(0), "answers" to JsonArray(listOf("theme" to "dark", "density" to "compact").map { (name, value) ->
                PhoneJson.obj("name" to JsonPrimitive(name), "values" to JsonArray(listOf(JsonPrimitive(value))),
                    "changed" to JsonPrimitive(name == "theme"))
            }),
        )
        compose.setContent {
            PhoneLook(dark = false) { CardChoices(survey, settings, enabled = true, onChoose = {}, onNoteDone = {}, onStep = { _, _ -> }) }
        }

        compose.onNodeWithText("2 of 2 picked · 1 changed").assertExists()
        for (tag in listOf("card-answers", "card-question-previous", "card-question-next")) {
            compose.onAllNodesWithTag(tag).assertCountEquals(0)
        }
    }

    /** #426, "Critique on plan cards": the core lists Critique after the plan's other non-default choices. */
    private val plan = PhoneCard.read(PhoneJson.obj(
        "id" to JsonPrimitive("card-plan"), "title" to JsonPrimitive("Plan"), "author" to JsonPrimitive("firstmate"),
        "body" to JsonPrimitive("<p>The plan.</p>"),
        "actions" to JsonArray(listOf(
            PhoneJson.obj("id" to JsonPrimitive("abandon"), "label" to JsonPrimitive("Abandon"), "declines" to JsonPrimitive(true)),
            PhoneJson.obj("id" to JsonPrimitive("critique"), "label" to JsonPrimitive("Critique"), "critique" to JsonPrimitive(true)),
            PhoneJson.obj("id" to JsonPrimitive("approve"), "label" to JsonPrimitive("Approve"), "default" to JsonPrimitive(true)),
        )),
    ))

    /** #426, "Critique on plan cards": the footer keeps the Mac's order, Critique on one line just before the default. */
    @Test fun critiqueSitsJustBeforeThePlansDefault() {
        compose.setContent { PhoneLook(dark = false) { CardChoices(plan, null, enabled = true, onChoose = {}, onNoteDone = {}) } }

        val abandon = compose.onNodeWithTag("card-action-abandon").getBoundsInRoot()
        val critique = compose.onNodeWithTag("card-action-critique").getBoundsInRoot()
        val approve = compose.onNodeWithTag("card-action-approve").getBoundsInRoot()
        assertEquals(abandon.top, critique.top)
        assertEquals(critique.top, approve.top)
        assertTrue("Abandon comes before Critique", abandon.right <= critique.left)
        assertTrue("Critique comes just before the default", critique.right <= approve.left)
    }

    /**
     * #426, "Critique on plan cards": a tap on the drawn Critique hands the card page that very action, which it sends
     * in place (`PhoneCard.isCritique`, `PhoneSession.pressInPlace`) instead of as the card's answer.
     */
    @Test fun aTapOnCritiqueChoosesTheCritique() {
        val chosen = mutableListOf<JsonElement>()
        compose.setContent { PhoneLook(dark = false) { CardChoices(plan, null, enabled = true, onChoose = { chosen += it }, onNoteDone = {}) } }

        compose.onNodeWithTag("card-action-critique").performClick()

        assertEquals(listOf("critique"), chosen.map { it["id"].text })
        assertTrue("The tapped action reads as the Critique", PhoneCard.isCritique(chosen.single()))
    }

    /**
     * The Mac's move card (`MOVE_CARD_SAID`, the phone test home's `move-card`): its buttons keep their English and its
     * body carries the facts they were worded from (`cardWordsMark`), escaped as the Mac writes an attribute.
     */
    private val move = PhoneCard.read(PhoneJson.obj(
        "id" to JsonPrimitive("card-project-change-project-move-p1"), "title" to JsonPrimitive("Move harbour-tides into harbour-charts?"),
        "author" to JsonPrimitive("firstmate"),
        "body" to JsonPrimitive("<template ${PhoneContract.cardWordsMark}=\"[{&quot;text&quot;:&quot;Move harbour-tides into harbour-charts?&quot;," +
            "&quot;said&quot;:{&quot;m&quot;:&quot;projectsMoveTitleInto&quot;,&quot;a&quot;:{&quot;repositories&quot;:&quot;harbour-tides&quot;," +
            "&quot;project&quot;:&quot;harbour-charts&quot;}}},{&quot;text&quot;:&quot;Apply move&quot;,&quot;said&quot;:{&quot;m&quot;:&quot;projectsMoveApply&quot;}}," +
            "{&quot;text&quot;:&quot;Not now&quot;,&quot;said&quot;:{&quot;m&quot;:&quot;projectsMoveNotNow&quot;}}]\"></template>" +
            "<p>Moving harbour-tides into harbour-charts.</p>"),
        "actions" to JsonArray(listOf(
            PhoneJson.obj("id" to JsonPrimitive("apply-t1"), "label" to JsonPrimitive("Apply move"), "default" to JsonPrimitive(true), "variant" to JsonPrimitive("primary")),
            PhoneJson.obj("id" to JsonPrimitive("not-now-t1"), "label" to JsonPrimitive("Not now"), "variant" to JsonPrimitive("ghost")),
        )),
    ))

    /** INF-11882: with the app in Arabic, the move card's buttons read the app's words for their facts, not the saved English. */
    @Test @Config(qualifiers = "+ar") fun aCardSavedWithItsWordsFactsLabelsItsButtonsInTheAppsLanguage() {
        compose.setContent { PhoneLook(dark = false) { CardChoices(move, null, enabled = true, onChoose = {}, onNoteDone = {}) } }

        compose.onNodeWithTag("card-action-apply-t1").assertTextEquals("تطبيق النقل")
        compose.onNodeWithTag("card-action-not-now-t1").assertTextEquals("ليس الآن")
    }
}
