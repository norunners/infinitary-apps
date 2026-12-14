package com.getinfinitary.app

import android.app.Application
import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.runtime.SideEffect
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.asAndroidBitmap
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.test.assertCountEquals
import androidx.compose.ui.test.assertTextEquals
import androidx.compose.ui.test.captureToImage
import androidx.compose.ui.test.junit4.createEmptyComposeRule
import androidx.compose.ui.test.onAllNodesWithTag
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.test.performTextInput
import androidx.test.core.app.ApplicationProvider
import com.getinfinitary.kit.PhoneWords
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotSame
import org.junit.Before
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/**
 * INF-11895, as the iPhone's talk-compose part keeps them: the message box's unsent words and photo stay when Android
 * makes the activity again for the phone turning on its side, and again for it turning back.
 */
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(application = Application::class, sdk = [35], qualifiers = "w411dp-h891dp-xxhdpi")
class MessageDraftTest {
    @get:Rule val compose = createEmptyComposeRule()

    private val context: Application = ApplicationProvider.getApplicationContext()

    @Before fun words() { PhoneWords.source = ResourceWords(context.resources, context.packageName) }

    @Test fun theUnsentWordsAndPhotoStayThroughATurnOnItsSideAndBack() {
        val phone = Robolectric.buildActivity(DraftHost::class.java).setup()
        compose.onNodeWithTag("message-input").performTextInput("What does this say?")
        // A picture of this screen, as a screenshot the person adds would be.
        val photo = PhonePhoto.of(compose.onRoot().captureToImage().asAndroidBitmap())
        phone.get().draft.photos.add(photo)
        compose.onAllNodesWithTag("photo-chip").assertCountEquals(1)

        for (turn in listOf("+land", "+port")) {
            val before = phone.get()
            RuntimeEnvironment.setQualifiers(turn)
            phone.configurationChange().visible()
            assertNotSame(before, phone.get())
            compose.onNodeWithTag("message-input").assertTextEquals("What does this say?")
            compose.onAllNodesWithTag("photo-chip").assertCountEquals(1)
            assertEquals(listOf(photo.id), phone.get().draft.photos.map { it.id })
        }
    }
}

/** An activity holding the message box's draft as the workspace does, made again by a turn as MainActivity is. */
class DraftHost : ComponentActivity() {
    lateinit var draft: MessageDraft

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        setContent {
            PhoneLook(dark = false) {
                val held = rememberMessageDraft()
                SideEffect { draft = held }
                Column {
                    BasicTextField(held.text, Modifier.testTag("message-input"))
                    PhotoChips(held.photos, "photo-chip") { held.photos.remove(it) }
                }
            }
        }
    }
}
