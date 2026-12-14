package com.getinfinitary.app

import android.app.Application
import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Paint
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateMapOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.test.assertCountEquals
import androidx.compose.ui.test.assertIsEnabled
import androidx.compose.ui.test.assertIsNotEnabled
import androidx.compose.ui.test.assertTextEquals
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onAllNodesWithTag
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import androidx.compose.ui.unit.dp
import androidx.test.core.app.ApplicationProvider
import com.getinfinitary.app.scene.CrewSceneHost
import com.getinfinitary.kit.JoinedMac
import com.getinfinitary.kit.PhoneCard
import com.getinfinitary.kit.PhoneCardRequest
import com.getinfinitary.kit.PhoneChoiceCarry
import com.getinfinitary.kit.PhoneContract
import com.getinfinitary.kit.PhoneJson
import com.getinfinitary.kit.PhoneMessages
import com.getinfinitary.kit.PhoneReach
import com.getinfinitary.kit.PhoneSession
import com.getinfinitary.kit.PhoneWords
import com.getinfinitary.kit.StandInComputer
import com.getinfinitary.kit.get
import com.getinfinitary.kit.list
import com.getinfinitary.kit.text
import com.getinfinitary.kit.whole
import com.github.takahirom.roborazzi.captureRoboImage
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonPrimitive
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Before
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode
import org.robolectric.shadows.ShadowLooper
import java.io.File
import java.util.concurrent.TimeUnit

/**
 * A card's field and what goes with a choice (`choice-attachments`): Home's real card page, joined to a stand-in
 * computer through the real session. A photo in the field and a note queued on the card go in a footer choice's value
 * beside its answers, the foot names them in the Mac's words, and the field lets go of them once the computer accepts;
 * a computer whose welcome leaves the change out holds every choice while one waits, and a reply still takes them. The
 * pictures of the card's foot take the Before picture's frame, so the two compare.
 *
 * Robolectric has no System WebView, so the card's body is not drawn here; the emulator's `cards-carried` journey reads
 * the body, the system's Photo Picker and the Mac's record.
 */
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(application = Application::class, sdk = [35], qualifiers = "w411dp-h891dp-xxhdpi")
class CardFieldTest {
    @get:Rule val compose = createComposeRule()

    private val context: Application = ApplicationProvider.getApplicationContext()
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Main)
    private val pictures = File("build/outputs/roborazzi")
    private val mac = JoinedMac(listOf("192.168.1.20:47623"), "a".repeat(43), "phone-1", "Studio")

    @Before fun words() { PhoneWords.source = ResourceWords(context.resources, context.packageName) }

    @After fun end() = scope.cancel()

    private val cardJson = PhoneJson.obj(
        "id" to JsonPrimitive("card-fm-phone-carried"), "title" to JsonPrimitive("The harbour chart goes to print"),
        "author" to JsonPrimitive("firstmate"), "body" to JsonPrimitive("<p>The new chart moves the north buoy twenty metres east.</p>"),
        "actions" to JsonArray(listOf(
            PhoneJson.obj("id" to JsonPrimitive("print"), "label" to JsonPrimitive("Print it"), "default" to JsonPrimitive(true)),
            PhoneJson.obj("id" to JsonPrimitive("hold"), "label" to JsonPrimitive("Hold the print")),
        )),
        "lifecycleId" to JsonPrimitive("life-carried-1"), "offerId" to JsonPrimitive("offer-carried-1"),
    )
    private val card = PhoneCard.read(cardJson)
    private val said = "Check the buoy against the survey first."
    /** A note on the card's paragraph, in the Mac's `CardNote` shape. */
    private val note = PhoneJson.obj(
        "start" to JsonPrimitive(0), "key" to JsonPrimitive("p:0"), "kind" to JsonPrimitive("paragraph"),
        "excerpt" to JsonPrimitive("The new chart moves the north buoy twenty metres east."),
        "comment" to JsonPrimitive(said), "line" to JsonPrimitive(1),
    )

    /** A photo as the picker's would be once read: a small drawn picture, sent as a JPEG. */
    private fun photo(): PhonePhoto {
        val bitmap = Bitmap.createBitmap(320, 240, Bitmap.Config.ARGB_8888)
        Canvas(bitmap).apply {
            drawColor(Color.rgb(28, 92, 140))
            drawCircle(220f, 90f, 46f, Paint().apply { color = Color.rgb(250, 204, 80) })
            drawRect(0f, 170f, 320f, 240f, Paint().apply { color = Color.rgb(40, 130, 90) })
        }
        return PhonePhoto.of(bitmap)
    }

    private fun until(condition: () -> Boolean) = compose.waitUntil(5_000) {
        ShadowLooper.idleMainLooper(50, TimeUnit.MILLISECONDS)
        condition()
    }

    /** Home's stage joined to the stand-in, in reach with the one card, its field's photos held by `photos`. */
    private fun stage(computer: StandInComputer, photos: CardFieldPhotos, changes: List<String>): PhoneSession {
        val session = PhoneSession(mac, { computer }, scope, "1.0.0")
        compose.setContent {
            PhoneLook(dark = false) {
                val scene = remember { CrewSceneHost(context, session) }
                DisposableEffect(scene) { onDispose { scene.release() } }
                val cards by session.cards.collectAsState()
                HomeStage(session, cards, remember { mutableStateMapOf() }, scene, null, Modifier.fillMaxSize(), onHidePast = {}, fieldPhotos = photos)
            }
        }
        session.start()
        until { computer.sent.isNotEmpty() }
        computer.welcome(seq = 0, catchUp = "reload", changes = changes)
        until { computer.answer(JsonArray(listOf(cardJson))); session.reach.value == PhoneReach.InReach }
        compose.onNodeWithTag("card-title").assertTextEquals(card.title)
        return session
    }

    private fun queueNote(session: PhoneSession) = compose.runOnIdle { session.drafts.note(card.id, listOf(note)) }

    /** The value of the last press on `channel`, the argument a footer press or a reply carries its answers in. */
    private fun lastValue(computer: StandInComputer, channel: PhoneCardRequest, at: Int): JsonElement? {
        val press = computer.invokes.drop(at).lastOrNull { it["channel"].text == channel.raw } ?: return null
        return press["args"].list[if (channel == PhoneCardRequest.`reply`) 1 else 3]
    }

    @Test fun aChoiceCarriesThePhotoAndTheNoteAndTheFootSaysSoInTheMacsWords() {
        val computer = StandInComputer()
        val photos = CardFieldPhotos()
        val session = stage(computer, photos, listOf(PhoneContract.choiceAttachments))
        compose.onAllNodesWithTag("carried-line").assertCountEquals(0)
        val picked = photo()
        compose.runOnIdle { photos.add(card.id, picked) }
        queueNote(session)
        compose.onNodeWithTag("carried-line").assertTextEquals("1 picture and 1 note go with your choice")
        compose.onAllNodesWithTag("carried-hold").assertCountEquals(0)
        compose.onAllNodesWithTag("reply-photo-chip").assertCountEquals(1)
        compose.onNodeWithTag("card-action-hold").performScrollTo().assertIsEnabled()

        val before = computer.invokes.size
        compose.onNodeWithTag("card-action-hold").performClick()
        until { lastValue(computer, PhoneCardRequest.`act`, before) != null }
        val press = computer.invokes.drop(before).last { it["channel"].text == PhoneCardRequest.`act`.raw }
        assertEquals(listOf(card.id, "hold", "chrome"), press["args"].list.take(3).map { it.text })
        val value = lastValue(computer, PhoneCardRequest.`act`, before)!!
        assertEquals(listOf(note), value["notes"].list)
        val image = value["images"].list.single()
        assertEquals("image/jpeg", image["mimeType"].text)
        assertEquals(picked.wire["data"], image["data"])
        assertEquals(JsonArray(emptyList()), value["answers"])

        // Once the computer accepts, the field lets go of what went.
        computer.frame("t" to "result", "id" to press["id"].whole, "ok" to true, "value" to null)
        until { photos[card.id].isEmpty() && session.drafts.notes.value[card.id] == null }
    }

    @Test fun aComputerWithoutTheChangeHoldsEveryChoiceWhileANoteWaitsAndAReplyTakesIt() {
        val computer = StandInComputer()
        val session = stage(computer, CardFieldPhotos(), emptyList())
        queueNote(session)
        compose.onNodeWithTag("carried-hold").assertTextEquals(PhoneMessages.`shellCardNotesFirst`())
        compose.onAllNodesWithTag("carried-line").assertCountEquals(0)
        compose.onNodeWithTag("card-action-hold").performScrollTo().assertIsNotEnabled()
        compose.onNodeWithTag("card-action-print").assertIsNotEnabled()

        // The note alone is a reply: it goes with no words, and the choices are free once it left the field.
        val before = computer.invokes.size
        compose.onNodeWithTag("card-send").performScrollTo().assertIsEnabled().performClick()
        until { lastValue(computer, PhoneCardRequest.`reply`, before) != null }
        val value = lastValue(computer, PhoneCardRequest.`reply`, before)!!
        assertEquals("", value["text"].text)
        assertEquals(listOf(note), value["notes"].list)
        assertNull(value["images"])
        compose.onAllNodesWithTag("carried-hold").assertCountEquals(0)
        compose.onNodeWithTag("card-action-hold").assertIsEnabled()
    }

    @Test fun aPhotoAloneHoldsTheChoicesOnAComputerWithoutTheChangeInTheMacsWords() {
        val photos = CardFieldPhotos()
        stage(StandInComputer(), photos, emptyList())
        compose.runOnIdle { photos.add(card.id, photo()) }
        compose.onNodeWithTag("carried-hold").assertTextEquals(PhoneCardWords.filesFirst)
        compose.onNodeWithTag("card-action-hold").performScrollTo().assertIsNotEnabled()
        // Removing the photo frees the choices again.
        compose.onNodeWithTag("reply-photo-chip").performClick()
        compose.onAllNodesWithTag("carried-hold").assertCountEquals(0)
        compose.onNodeWithTag("card-action-hold").assertIsEnabled()
    }

    // ---- The foot, in the Before picture's frame

    @Composable private fun Foot(dark: Boolean, content: @Composable ColumnScope.() -> Unit) = PhoneLook(dark = dark) {
        val palette = LocalPalette.current
        val shape = RoundedCornerShape(PhoneTheme.cardRadius)
        Box(Modifier.background(palette.background).padding(16.dp).testTag("card-foot-picture")) {
            Column(Modifier.fillMaxWidth().clip(shape).background(palette.raised).border(1.dp, palette.line, shape).padding(vertical = PhoneTheme.space2), content = content)
        }
    }

    /** The foot in light and then dark: a test sets its content once, so the look switches in place. */
    private fun take(name: String, carry: PhoneChoiceCarry, photos: List<PhonePhoto>) {
        var dark by mutableStateOf(false)
        compose.setContent {
            Foot(dark) {
                CarriedLine(carry)
                CardChoices(card, null, enabled = !carry.holds, onChoose = {}, onNoteDone = {})
                CardField(
                    "", null, photos, canSend = photos.isNotEmpty(), onType = {}, onSend = {}, onAddPhotos = {},
                    addsPhotos = true, onRemovePhoto = {},
                )
            }
        }
        for (look in listOf("light", "dark")) {
            dark = look == "dark"
            compose.waitForIdle()
            compose.onNodeWithTag("card-foot-picture").captureRoboImage(File(pictures, "card-foot-$name-$look.png").path)
        }
    }

    @Test fun pictureOfAnEmptyField() = take("after", PhoneChoiceCarry.None, emptyList())

    @Test fun pictureOfAPhotoAndNoteGoingWithTheChoice() =
        take("carries", PhoneChoiceCarry.reading(photos = 1, notes = 1, homeTakes = true), listOf(photo()))

    @Test fun pictureOfAnOlderComputerHoldingTheChoices() =
        take("holds", PhoneChoiceCarry.reading(photos = 1, notes = 0, homeTakes = false), listOf(photo()))
}
