package com.getinfinitary.app

import android.app.Application
import android.content.ClipData
import android.content.ClipboardManager
import android.content.ContentValues
import android.graphics.Bitmap
import android.provider.MediaStore
import androidx.compose.ui.graphics.asAndroidBitmap
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.semantics.getOrNull
import androidx.compose.ui.test.SemanticsMatcher
import androidx.compose.ui.test.assert
import androidx.compose.ui.test.assertContentDescriptionEquals
import androidx.compose.ui.test.assertCountEquals
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.assertIsEnabled
import androidx.compose.ui.test.assertIsFocused
import androidx.compose.ui.test.assertIsNotEnabled
import androidx.compose.ui.test.assertIsSelected
import androidx.compose.ui.test.assertTextEquals
import androidx.compose.ui.test.assertTextContains
import androidx.compose.ui.test.captureToImage
import androidx.compose.ui.test.hasAnyAncestor
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.onAllNodesWithTag
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.junit4.StateRestorationTester
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.longClick
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performTextInput
import androidx.compose.ui.test.requestFocus
import androidx.compose.ui.test.performKeyInput
import androidx.compose.ui.test.performScrollTo
import androidx.compose.ui.test.performScrollToNode
import androidx.compose.ui.test.performTouchInput
import androidx.compose.ui.test.swipe
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.unit.dp
import androidx.compose.ui.test.performSemanticsAction
import androidx.compose.ui.test.pressKey
import androidx.compose.ui.test.withKeyDown
import androidx.compose.ui.input.key.Key
import com.getinfinitary.kit.PhoneKeptMacs
import com.getinfinitary.kit.PhoneContract
import com.getinfinitary.kit.PhoneConversation
import com.getinfinitary.kit.PhoneRequest
import androidx.compose.ui.text.TextLayoutResult
import androidx.test.core.app.ApplicationProvider
import com.getinfinitary.kit.JoinedMac
import com.getinfinitary.kit.PhoneCardRequest
import com.getinfinitary.kit.PhoneIntent
import com.getinfinitary.kit.PhoneMessages
import com.getinfinitary.kit.PhoneReach
import com.getinfinitary.kit.PhoneSession
import com.getinfinitary.kit.PhoneWords
import com.getinfinitary.kit.StandInComputer
import com.getinfinitary.kit.bool
import com.getinfinitary.kit.get
import com.getinfinitary.kit.list
import com.getinfinitary.kit.text
import com.getinfinitary.kit.whole
import com.github.takahirom.roborazzi.captureRoboImage
import kotlinx.coroutines.CoroutineDispatcher
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import com.getinfinitary.kit.PhoneJson
import com.getinfinitary.kit.PhoneTaskGroup
import com.getinfinitary.kit.PhoneTaskList
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.jsonObject
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Rule
import com.getinfinitary.app.scene.CrewSceneHost
import com.getinfinitary.app.scene.CrewStage
import com.getinfinitary.app.scene.SceneLevel
import androidx.compose.runtime.Composable
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.setValue
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.ui.Modifier
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode
import org.robolectric.shadows.ShadowLooper
import java.util.concurrent.TimeUnit
import java.io.File

/**
 * The Android app's first screens, from INF-10375's ask: joining a computer, and Home's card row with choices shown at
 * the tap. Home reads a stand-in computer holding the iPhone kit's own Home fixture through the real session. A test
 * that names a picture takes it into `build/outputs/roborazzi`; together they cover light and dark, Arabic and 200% text.
 *
 * Robolectric has no System WebView, so a card's body is not drawn here; the emulator's live run shows it.
 */
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(application = Application::class, sdk = [35], qualifiers = "w411dp-h891dp-xxhdpi")
class PhoneScreensTest {
    @get:Rule val compose = createComposeRule()

    private val context: Application = ApplicationProvider.getApplicationContext()
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Main)
    private val pictures = File("build/outputs/roborazzi")
    private val mac = JoinedMac(listOf("192.168.1.20:47623"), "a".repeat(43), "phone-1", "Studio")

    @Before fun words() { PhoneWords.source = ResourceWords(context.resources, context.packageName) }

    @After fun end() = scope.cancel()

    /**
     * Waits for `condition` while moving the main looper's clock: the session's waits run on Robolectric's paused main
     * looper, whose clock stands still unless a test moves it.
     */
    private fun until(condition: () -> Boolean) = compose.waitUntil(5_000) {
        ShadowLooper.idleMainLooper(50, TimeUnit.MILLISECONDS)
        condition()
    }

    private fun picture(name: String) = compose.onRoot().captureRoboImage(File(pictures, "$name.png").path)

    /** A session joined to the stand-in, in reach with the fixture's cards once every first read is answered. */
    private fun inReach(
        computer: StandInComputer,
        dark: Boolean = false,
        cards: JsonElement = StandInComputer.home,
        appearance: PhoneAppearance? = null,
        now: () -> Long = { System.nanoTime() / 1_000_000 },
        scene: ((PhoneSession) -> CrewSceneHost)? = null,
        changes: List<String> = emptyList(),
        decoding: CoroutineDispatcher = Dispatchers.Default,
        restoration: StateRestorationTester? = null,
    ): PhoneSession {
        val session = PhoneSession(mac, { computer }, scope, "1.0.0", now = now, decoding = decoding)
        val host = scene?.invoke(session)
        val content = @Composable {
            PhoneLook(dark = dark, appearance = appearance) {
                val home = PhoneHome(context, scope, "1.0.0")
                if (host == null) PhoneWorkspace(home, session, appearance) else PhoneWorkspace(home, session, appearance, host)
            }
        }
        // Home is on screen first: the test's main looper runs the session only while Compose has content to idle.
        if (restoration == null) compose.setContent(content) else restoration.setContent(content)
        session.start()
        until { computer.sent.isNotEmpty() }
        computer.welcome(seq = 0, catchUp = "reload", changes = changes)
        // The stand-in answers each first read as it arrives; the reach waits on all of them.
        until { computer.answer(cards); session.reach.value == PhoneReach.InReach }
        return session
    }

    @Test fun joiningOffersTheCameraCodeAndAPastedLink() {
        compose.setContent { PhoneLook(dark = false) { JoinScreen(PhoneHome(context, scope, "1.0.0")) } }
        compose.onNodeWithText(PhoneMessages.`phoneJoinScanTitle`()).assertIsDisplayed()
        compose.onNodeWithText(PhoneMessages.`phoneJoinPasteTitle`()).assertIsDisplayed()
        picture("join-light")
    }

    @Test @Config(qualifiers = "+night") fun joiningInDark() {
        compose.setContent { PhoneLook(dark = true) { JoinScreen(PhoneHome(context, scope, "1.0.0")) } }
        compose.onNodeWithText(PhoneMessages.`phoneJoinScanTitle`()).assertIsDisplayed()
        picture("join-dark")
    }

    @Test @Config(qualifiers = "ar") fun joiningInArabicReadsRightToLeft() {
        compose.setContent { PhoneLook(dark = false) { JoinScreen(PhoneHome(context, scope, "1.0.0")) } }
        compose.onNodeWithText(PhoneMessages.`phoneJoinScanTitle`()).assertIsDisplayed()
        picture("join-arabic")
    }

    @Test @Config(fontScale = 2.0f) fun joiningAtTwiceTheTextSize() {
        compose.setContent { PhoneLook(dark = false) { JoinScreen(PhoneHome(context, scope, "1.0.0")) } }
        compose.onNodeWithText(PhoneMessages.`phoneJoinScanTitle`()).assertIsDisplayed()
        picture("join-text-200")
    }

    @Test fun reachingSaysSoUnderTheBar() {
        val session = PhoneSession(mac, { StandInComputer() }, scope, "1.0.0")
        session.start()
        compose.setContent { PhoneLook(dark = false) { HomeScreen(PhoneHome(context, scope, "1.0.0"), session) } }
        compose.onNodeWithTag("reach-line").assertIsDisplayed()
        compose.onNodeWithText(PhoneMessages.`phoneReachReaching`()).assertIsDisplayed()
        picture("home-reaching")
    }

    @Test fun homeShowsTheComputersCardsOnTheStage() {
        val computer = StandInComputer()
        val session = inReach(computer)
        // The fixture's third card is put aside, so the stage holds two, and the reach line says nothing while in reach.
        compose.onNodeWithText("Chart the northern entrance").assertIsDisplayed()
        compose.onNodeWithText(PhoneMessages.`phoneCardsPagerPosition`(`position` = "1", `total` = "2")).assertIsDisplayed()
        compose.onNodeWithTag("reach-line").assertDoesNotExist()
        val model = compose.onNodeWithText(PhoneMessages.cardModelAndEffort(level = PhoneMessages.phoneTaskFactsLevelMedium(), model = "GPT-6.2 Astra"))
        model.assertIsDisplayed()
        picture("home-light")
        computer.cancel(1001)
        until { session.changesOff.value != null }
        model.assertIsDisplayed()
    }

    /**
     * INF-10335's answer on graphics across phones: card bodies are capped by the phone's memory class. The neighbour
     * whose edge shows is composed by the pager either way, so the cap must hold its body back on a low-memory phone.
     */
    @Test fun aLowMemoryPhoneHoldsBackTheNeighboursBody() {
        val activities = context.getSystemService(android.app.ActivityManager::class.java)
        org.robolectric.Shadows.shadowOf(activities).setMemoryClass(128)
        inReach(StandInComputer())
        compose.onAllNodesWithTag("card-body-held").assertCountEquals(1)
    }

    @Test fun aPhoneWithMoreMemoryKeepsTheNeighboursBody() {
        val activities = context.getSystemService(android.app.ActivityManager::class.java)
        org.robolectric.Shadows.shadowOf(activities).setMemoryClass(256)
        inReach(StandInComputer())
        compose.onAllNodesWithTag("card-body-held").assertCountEquals(0)
    }

    @Test @Config(qualifiers = "+night") fun homeInDark() {
        inReach(StandInComputer(), dark = true)
        compose.onNodeWithText("Chart the northern entrance").assertIsDisplayed()
        picture("home-dark")
    }

    /**
     * The iPhone reads the shown card's thread and marks it seen when the computer comes in reach. Home draws the cards
     * while the first reads still run, so a card read only when first shown kept no thread and stayed new, as the live
     * proof showed.
     */
    @Test fun theShownCardReadsItsThreadAndIsMarkedSeenOnceInReach() {
        val computer = StandInComputer()
        inReach(computer)
        until { computer.answer(); computer.invokes.any { it["channel"].text == PhoneCardRequest.`seenUpdate`.raw } }
        val calls = computer.invokes.map { it["channel"].text to it["args"].list.firstOrNull().text }
        assertTrue("The shown card's thread is read", PhoneCardRequest.`thread`.raw to "c-chart" in calls)
        assertTrue("The shown card is marked seen", PhoneCardRequest.`seenUpdate`.raw to "c-chart" in calls)
    }

    /**
     * The iPhone's footer (INF-2794): a live note has no choices, only its one button, Done or Got it, which sends
     * `inf:cards:note-done` with the card and its submission. The live proof found Android drawing no button on a note.
     */
    @Test fun aNoteShowsItsOneButtonAndPressingItSendsNoteDone() {
        val note = PhoneJson.obj(
            "id" to JsonPrimitive("c-note"), "title" to JsonPrimitive("The tide note"), "author" to JsonPrimitive("firstmate"),
            "body" to JsonPrimitive("<p>The next tide is in the morning.</p>"), "actions" to JsonArray(emptyList()),
            "noteDone" to PhoneJson.obj("label" to JsonPrimitive("Got it"), "restWords" to JsonPrimitive("Got it · the note stays saved"),
                "closesTask" to JsonPrimitive(false)),
            "lifecycleId" to JsonPrimitive("life-note-1"), "offerId" to JsonPrimitive("offer-note-1"),
        )
        val computer = StandInComputer()
        val session = inReach(computer, cards = JsonArray(listOf(note)))
        val before = computer.invokes.size
        compose.onNodeWithTag("note-done").assertIsDisplayed()
        compose.onNodeWithText("Got it").performClick()
        until { computer.invokes.size > before }

        val done = computer.invokes.last()
        assertEquals(PhoneCardRequest.`noteDone`.raw, done["channel"].text)
        assertEquals("c-note", done["args"].list[0].text)
        assertEquals("offer-note-1", done["args"].list[1]["offerId"].text)
        until { session.cards.value.none { it.id == "c-note" } }
    }

    /**
     * The iPhone's choice wraps a label wider than the row instead of cutting it. The live proof found Android cutting
     * "Move the four newest builds to the backlog", a choice the desktop's test home offers, after its first line.
     */
    @Test fun aChoiceWiderThanTheRowWrapsItsWholeLabel() {
        val label = "Move the four newest builds to the backlog"
        val card = PhoneJson.obj(
            "id" to JsonPrimitive("c-flip"), "title" to JsonPrimitive("Crewmates are waiting in the test line"), "author" to JsonPrimitive("firstmate"),
            "body" to JsonPrimitive("<p>Four builds wait behind one long check.</p>"),
            "actions" to JsonArray(listOf(
                PhoneJson.obj("id" to JsonPrimitive("backlog"), "label" to JsonPrimitive(label)),
                PhoneJson.obj("id" to JsonPrimitive("drain"), "label" to JsonPrimitive("Let it drain"), "default" to JsonPrimitive(true)),
            )),
            "lifecycleId" to JsonPrimitive("life-flip-1"), "offerId" to JsonPrimitive("offer-flip-1"),
        )
        inReach(StandInComputer(), cards = JsonArray(listOf(card)))
        val layouts = mutableListOf<TextLayoutResult>()
        compose.onNodeWithText(label).fetchSemanticsNode().config[SemanticsActions.GetTextLayoutResult].action!!.invoke(layouts)
        assertTrue("The long choice's label is drawn whole", !layouts.single().hasVisualOverflow)
        assertTrue("The long choice's label takes more than one line", layouts.single().lineCount > 1)
    }

    @Test fun aChoiceLeavesAtTheTapAndARefusalBringsItBackWithTheComputersWords() {
        val computer = StandInComputer()
        val session = inReach(computer)
        val before = computer.invokes.size
        compose.onNodeWithTag("card-action-publish").performClick()
        until { computer.invokes.size > before }

        val act = computer.invokes.last()
        assertEquals(PhoneCardRequest.`act`.raw, act["channel"].text)
        assertEquals(listOf("c-chart", "publish", "chrome"), act["args"].list.take(3).map { it.text })
        // Shown at the tap: the stage moves to the next card before the computer answers.
        until { session.cards.value.none { it.id == "c-chart" } }
        compose.onNodeWithText("The buoy count is in").assertIsDisplayed()

        computer.frame("t" to "result", "id" to act["id"].whole, "ok" to false, "error" to "The chart is already published")
        until { session.cards.value.any { it.id == "c-chart" } }
        compose.onNodeWithTag("change-notice").assertIsDisplayed()
        compose.onNodeWithText("The chart is already published").assertIsDisplayed()
        picture("home-refused")
    }

    /**
     * Swipes a lone note's card down at its left edge, as the journeys do, then presses its minus with the clock held
     * `framesAfterLift` frames after the finger lifts. The note has nothing to scroll, yet the swipe leaves the card's
     * fling at its edge and then the row's settle in progress for a frame or two, and a scroll in progress takes the next
     * press to stop itself; INF-11922 found the minus lost such a press.
     */
    private fun pressTheMinusRightAfterASwipe(framesAfterLift: Int): StandInComputer {
        val note = PhoneJson.obj(
            "id" to JsonPrimitive("c-tide"), "title" to JsonPrimitive("The tide note"), "author" to JsonPrimitive("firstmate"),
            "body" to JsonPrimitive("<p>The next tide is in the morning.</p>"), "actions" to JsonArray(emptyList()),
            "noteDone" to PhoneJson.obj("label" to JsonPrimitive("Got it"), "restWords" to JsonPrimitive("Got it · the note stays saved"),
                "closesTask" to JsonPrimitive(false)),
            "lifecycleId" to JsonPrimitive("life-tide-1"), "offerId" to JsonPrimitive("offer-tide-1"),
        )
        val computer = StandInComputer()
        inReach(computer, cards = JsonArray(listOf(note)))
        until { compose.onAllNodesWithTag("card-c-tide").fetchSemanticsNodes().isNotEmpty() }
        compose.onNodeWithTag("card-aside").assertIsEnabled()
        compose.mainClock.autoAdvance = false
        compose.onNodeWithTag("card-c-tide").performTouchInput {
            val x = left + 6.dp.toPx()
            swipe(Offset(x, top + height / 4f), Offset(x, top + height * 3 / 4f), durationMillis = 200)
        }
        repeat(framesAfterLift) { compose.mainClock.advanceTimeByFrame() }
        compose.onNodeWithTag("card-aside").performClick()
        compose.mainClock.autoAdvance = true
        until { computer.invokes.any { it["channel"].text == PhoneCardRequest.`minimize`.raw } }
        return computer
    }

    @Test fun theMinusPutsTheCardAsideAsASwipeThatMovedNothingEnds() {
        val computer = pressTheMinusRightAfterASwipe(framesAfterLift = 0)
        val minimize = computer.invokes.single { it["channel"].text == PhoneCardRequest.`minimize`.raw }
        assertEquals(listOf("c-tide"), minimize["args"].list.take(1).map { it.text })
        until { compose.onAllNodesWithTag("card-c-tide").fetchSemanticsNodes().isEmpty() }
    }

    @Test fun theMinusShowsTheComputersRefusalAFrameAfterASwipeThatMovedNothing() {
        val computer = pressTheMinusRightAfterASwipe(framesAfterLift = 1)
        val minimize = computer.invokes.single { it["channel"].text == PhoneCardRequest.`minimize`.raw }
        computer.frame("t" to "result", "id" to minimize["id"].whole, "ok" to false, "error" to "The tide note stays on the stage")
        until { compose.onAllNodesWithTag("change-notice").fetchSemanticsNodes().isNotEmpty() }
        compose.onNodeWithText("The tide note stays on the stage").assertIsDisplayed()
        compose.onNodeWithTag("card-c-tide").assertIsDisplayed()
    }

    // INF-10377's ask: Tasks with search and the task record, Activity, the project filter, the message box with its
    // last two rounds and the conversation sheet, and Settings, each read from the iPhone kit's recorded desktop readings.

    private val taskList by lazy { StandInComputer.recorded("PhoneTaskList.generated.json") }
    private val projectFocus by lazy { StandInComputer.recorded("PhoneProjectFocus.generated.json") }
    private val conversation by lazy { StandInComputer.recorded("PhoneConversation.generated.json") }

    private fun reading(name: String) = taskList["readings"].list.single { it["name"].text == name }

    private fun idOf(board: JsonElement, key: String) = board["tasks"].list.single { it["key"].text == key }["id"].text!!

    private fun keys(reading: JsonElement) = reading["sections"].list.flatMap { section -> section["rows"].list.map { it["key"].text!! } }

    @Test fun tasksListsTheBoardsRowsUnderTheirSections() {
        val several = reading("several projects")
        inReach(StandInComputer(mapOf(PhoneRequest.`board`.raw to several["board"]!!)))
        compose.onNodeWithTag("tab-tasks").performClick()
        val first = keys(several).first()
        compose.onNodeWithTag("task-${idOf(several["board"]!!, first)}").assertIsDisplayed()
        picture("tasks-light")
    }

    @Test fun aSearchKeepsOnlyTheRowsTheKitFinds() {
        val all = reading("several projects")
        val search = reading("a search")
        inReach(StandInComputer(mapOf(PhoneRequest.`board`.raw to all["board"]!!)))
        compose.onNodeWithTag("tab-tasks").performClick()
        compose.onNodeWithTag("tasks-search-open").performClick()
        compose.onNodeWithTag("tasks-search").performTextInput(search["query"].text!!)
        val found = keys(search)
        val left = keys(all).first { it !in found }
        compose.onNodeWithTag("task-${idOf(all["board"]!!, found.first())}").assertIsDisplayed()
        compose.onNodeWithTag("task-${idOf(all["board"]!!, left)}").assertDoesNotExist()
        picture("tasks-search")
    }

    /**
     * INF-11893: Ctrl+Shift+F opens the search again after Close search or Escape closed it, as Find a task does on the
     * iPhone and the Mac (docs/android.md, "Keyboard"). The search's field held the focus, and once it left Compose
     * handed the keys to no one.
     */
    @Test fun findATaskOpensTheSearchAgainAfterItClosed() {
        inReach(StandInComputer(mapOf(PhoneRequest.`board`.raw to reading("several projects")["board"]!!)))
        compose.onNodeWithTag("tab-tasks").performClick()
        val window = (compose as androidx.compose.ui.test.junit4.AndroidComposeTestRule<*, *>).activity.window.decorView
        // The keys go in where the system delivers them, at the window's root, so they pass through Compose's focus.
        fun press(code: Int, meta: Int = 0) {
            compose.runOnUiThread {
                for (action in listOf(android.view.KeyEvent.ACTION_DOWN, android.view.KeyEvent.ACTION_UP))
                    window.dispatchKeyEvent(android.view.KeyEvent(0, 0, action, code, 0, meta))
            }
            compose.waitForIdle()
        }
        val ctrlShift = android.view.KeyEvent.META_CTRL_ON or android.view.KeyEvent.META_CTRL_LEFT_ON or
            android.view.KeyEvent.META_SHIFT_ON or android.view.KeyEvent.META_SHIFT_LEFT_ON
        compose.onNodeWithTag("tasks-search-open").performClick()
        compose.onNodeWithTag("tasks-search").assertIsFocused()
        compose.onNodeWithTag("tasks-search-close").performClick()
        compose.onNodeWithTag("tasks-search").assertDoesNotExist()
        press(android.view.KeyEvent.KEYCODE_F, ctrlShift)
        picture("tasks-search-find-after-close")
        compose.onNodeWithTag("tasks-search").assertIsFocused()
        press(android.view.KeyEvent.KEYCODE_ESCAPE)
        compose.onNodeWithTag("tasks-search").assertDoesNotExist()
        press(android.view.KeyEvent.KEYCODE_F, ctrlShift)
        compose.onNodeWithTag("tasks-search").assertIsFocused()
    }

    @Test fun pressingARowWithNoCardOpensItsRecord() {
        val several = reading("several projects")
        val board = several["board"]!!
        val task = board["tasks"].list.first { it["waitingCardId"].text == null && it["parentId"].text == null }
        inReach(StandInComputer(mapOf(PhoneRequest.`board`.raw to board, PhoneRequest.`detail`.raw to task)))
        compose.onNodeWithTag("tab-tasks").performClick()
        compose.onNodeWithTag("task-${task["id"].text}").performClick()
        compose.onNodeWithTag("task-record").assertIsDisplayed()
        compose.onNodeWithTag("task-record-title").assertIsDisplayed()
        compose.onNodeWithTag("task-record-title").assertTextEquals(task["title"].text!!)
        picture("task-record")
    }

    // The iPhone's priority mark on Android (INF-10606's mark, ported after INF-10377 merged): an urgent, high or low open
    // or active task draws the Mac's chevron between its status mark and its key, on its row and at the top of its record.

    private fun priorityWord(level: String) = when (level) {
        "urgent" -> PhoneMessages.`uiTaskPriorityUrgent`()
        "high" -> PhoneMessages.`uiTaskPriorityHigh`()
        "low" -> PhoneMessages.`uiTaskPriorityLow`()
        else -> error("no priority mark reads $level")
    }

    private val aPriorityMark = SemanticsMatcher("a priority mark") {
        it.config.getOrNull(SemanticsProperties.TestTag)?.startsWith("task-priority-") == true
    }

    /** The rows the desktop read for the board, in every group that never folds, each with the mark it draws. */
    private fun unfoldedRows(reading: JsonElement) =
        reading["sections"].list.filter { it["folds"].bool != true }.flatMap { it["rows"].list }

    /**
     * Each row the desktop marks urgent, high or low draws that mark after its status mark and before its key, and its
     * spoken label ends with the level's word; every other row draws none and names none.
     */
    @Test fun aRowDrawsItsPriorityMarkBeforeItsKeyAndEndsItsLabelWithItsWord() {
        val several = reading("several projects")
        val board = several["board"]!!
        val rows = unfoldedRows(several)
        assertEquals(setOf("urgent", "high", "low"), rows.mapNotNull { it["priority"].text }.toSet())
        inReach(StandInComputer(mapOf(PhoneRequest.`board`.raw to board)))
        compose.onNodeWithTag("tab-tasks").performClick()
        picture("tasks-priority")
        compose.onNodeWithTag("tasks-list").performScrollToNode(hasTestTag("task-${idOf(board, rows.last()["key"].text!!)}"))
        picture("tasks-priority-queued")
        for (row in rows) {
            val key = row["key"].text!!
            val tag = "task-${idOf(board, key)}"
            fun inRow(matcher: SemanticsMatcher) = matcher and hasAnyAncestor(hasTestTag(tag))
            compose.onNodeWithTag("tasks-list").performScrollToNode(hasTestTag(tag))
            val label = compose.onNodeWithTag(tag).fetchSemanticsNode().config[SemanticsProperties.ContentDescription].single()
            // A clickable row merges its children, so the mark and the title are found in the unmerged tree.
            val marks = compose.onAllNodes(inRow(aPriorityMark), useUnmergedTree = true).fetchSemanticsNodes()
            val level = row["priority"].text
            if (level == null) {
                assertEquals("$key: no mark", 0, marks.size)
                assertTrue("$key names no priority: $label", listOf("urgent", "high", "low").none { label.endsWith(", ${priorityWord(it)}") })
                continue
            }
            assertEquals("$key: its mark", listOf("task-priority-$level"), marks.map { it.config[SemanticsProperties.TestTag] })
            assertTrue("$key ends naming $level: $label", label.endsWith(", ${priorityWord(level)}"))
            val status = compose.onNode(inRow(hasTestTag("task-status-mark")), useUnmergedTree = true).fetchSemanticsNode().boundsInRoot
            val mark = marks.single().boundsInRoot
            val title = compose.onNode(inRow(hasText(key, substring = true)), useUnmergedTree = true).fetchSemanticsNode().boundsInRoot
            assertTrue("$key: the mark sits after the status mark", status.right <= mark.left)
            assertTrue("$key: the mark sits before the key", mark.right <= title.left)
        }
    }

    /** The record's top row draws an urgent task's mark, named by its word, after the status pill and before the key. */
    @Test fun anUrgentTasksRecordDrawsItsMarkBeforeItsKey() {
        val several = reading("several projects")
        val board = several["board"]!!
        val task = unfoldedRows(several).filter { it["priority"].text == "urgent" }
            .map { row -> board["tasks"].list.single { it["key"].text == row["key"].text } }
            .first { it["waitingCardId"].text == null }
        inReach(StandInComputer(mapOf(PhoneRequest.`board`.raw to board, PhoneRequest.`detail`.raw to task)))
        compose.onNodeWithTag("tab-tasks").performClick()
        compose.onNodeWithTag("tasks-list").performScrollToNode(hasTestTag("task-${task["id"].text}"))
        compose.onNodeWithTag("task-${task["id"].text}").performClick()
        compose.onNodeWithTag("task-record-title").assertIsDisplayed()
        picture("task-record-priority")
        val inRecord = hasAnyAncestor(hasTestTag("task-record"))
        val mark = compose.onNode(hasTestTag("task-priority-urgent") and inRecord)
        mark.assertContentDescriptionEquals(PhoneMessages.`uiTaskPriorityUrgent`())
        val reason = compose.onAllNodes(hasTestTag("task-record-reason") and inRecord).fetchSemanticsNodes().singleOrNull()
        val before = (reason ?: compose.onNode(hasTestTag("task-record-status") and inRecord).fetchSemanticsNode()).boundsInRoot
        val drawn = mark.fetchSemanticsNode().boundsInRoot
        val key = compose.onNode(hasTestTag("task-record-key") and inRecord).fetchSemanticsNode().boundsInRoot
        assertTrue("the mark sits after the pill and its reason: $before, $drawn", before.right <= drawn.left)
        assertTrue("the mark sits before the key: $drawn, $key", drawn.right <= key.left)
    }

    /**
     * The phone part of #457's ask: a record whose detail read carries the desktop's `time` shows a Timeline tab beside
     * Info, its lanes in the Mac's order with their totals, and a press on a lane lists that lane's stretches.
     */
    @Test fun theTimelineTabDrawsTheDesktopsLanesAndAPressListsALanesStretches() {
        val board = reading("several projects")["board"]!!
        val row = board["tasks"].list.first { it["waitingCardId"].text == null && it["parentId"].text == null }
        val read = StandInComputer.recorded("PhoneTaskRecord.generated.json")["cases"].list
            .single { it["name"].text == "working, its time read" }["row"]
        val detail = JsonObject(row.jsonObject + mapOf("time" to read["time"]!!, "activityLog" to read["activityLog"]!!))
        val computer = StandInComputer(mapOf(PhoneRequest.`board`.raw to board, PhoneRequest.`detail`.raw to detail))
        inReach(computer)
        compose.onNodeWithTag("tab-tasks").performClick()
        compose.onNodeWithTag("task-${row["id"].text}").performClick()
        // The board's row has no time; the tab comes with the detail read's answer.
        until { computer.answer(); compose.onAllNodesWithTag("record-tab-timeline").fetchSemanticsNodes().isNotEmpty() }
        compose.onNodeWithTag("record-tab-timeline").performScrollTo().assertIsDisplayed().performClick()
        compose.onNodeWithTag("task-timeline").performScrollTo().assertIsDisplayed()
        val lanes = read["time"]["lanes"].list.map { it["lane"].text!! }
        for (lane in lanes) compose.onNodeWithTag("task-time-lane-$lane").assertExists()
        compose.onNodeWithTag("task-time-stretches").assertDoesNotExist()
        compose.onNodeWithTag("task-time-lane-working").performClick().assertIsSelected()
        compose.onNodeWithTag("task-time-stretches").performScrollTo().assertIsDisplayed()
        picture("task-timeline-picked")
    }

    /**
     * docs/android.md's keyboard table, "Ctrl+C in the Crewmate tab | Stop": after a row opens a working task's record and
     * a press picks the Crewmate tab, Ctrl+C asks the computer to stop that task, with no field focused by hand.
     */
    @OptIn(androidx.compose.ui.test.ExperimentalTestApi::class)
    @Test fun ctrlCInTheCrewmateTabStopsTheWorkingTask() {
        val board = reading("several projects")["board"]!!
        val task = board["tasks"].list.first { it["activity"].text == "running" && it["waitingCardId"].text == null }
        val computer = StandInComputer(mapOf(PhoneRequest.`board`.raw to board, PhoneRequest.`detail`.raw to task))
        inReach(computer)
        compose.onNodeWithTag("tab-tasks").performClick()
        compose.onNodeWithTag("task-${task["id"].text}").performClick()
        compose.onNodeWithTag("record-tab-crewmate").performClick()
        compose.waitForIdle()
        compose.onRoot().performKeyInput { withKeyDown(Key.CtrlLeft) { pressKey(Key.C) } }
        until { computer.answer(); computer.invokes.any { it["channel"].text == PhoneRequest.`interrupt`.raw } }
        assertEquals(task["id"].text, computer.invokes.last { it["channel"].text == PhoneRequest.`interrupt`.raw }["args"].list[0].text)
    }

    /**
     * docs/keyboard.md, every action works from the keyboard: a record tab picked with Enter keeps focus, so the focus
     * ring stays on it and the next Tab moves on from it rather than starting again at the back button.
     */
    @Test fun aRecordTabPickedFromTheKeyboardKeepsFocus() {
        val board = reading("several projects")["board"]!!
        val task = board["tasks"].list.first { it["activity"].text == "running" && it["waitingCardId"].text == null }
        inReach(StandInComputer(mapOf(PhoneRequest.`board`.raw to board, PhoneRequest.`detail`.raw to task)))
        compose.onNodeWithTag("tab-tasks").performClick()
        compose.onNodeWithTag("task-${task["id"].text}").performClick()
        compose.waitForIdle()
        val crewmate = compose.onNodeWithTag("record-tab-crewmate")
        fun focused() = crewmate.fetchSemanticsNode().config.getOrNull(SemanticsProperties.Focused) == true
        val window = (compose as androidx.compose.ui.test.junit4.AndroidComposeTestRule<*, *>).activity.window.decorView
        leaveTouchMode(window)
        repeat(40) { if (!focused()) press(window, android.view.KeyEvent.KEYCODE_TAB) }
        crewmate.assertIsFocused()
        press(window, android.view.KeyEvent.KEYCODE_ENTER)
        compose.waitForIdle()
        compose.onNodeWithTag("record-tab-crewmate").assertIsSelected().assertIsFocused()
    }

    /**
     * A hardware key takes a phone out of touch mode, which lets buttons take focus; a window Robolectric builds never
     * leaves it on a dispatched key, so a test leaves it as the system would.
     */
    private fun leaveTouchMode(window: android.view.View) {
        val attachInfo = android.view.View::class.java.getDeclaredField("mAttachInfo").apply { isAccessible = true }.get(window)
        attachInfo.javaClass.getDeclaredField("mInTouchMode").apply { isAccessible = true }.setBoolean(attachInfo, false)
        android.view.ViewTreeObserver::class.java.getDeclaredMethod("dispatchOnTouchModeChanged", Boolean::class.javaPrimitiveType)
            .apply { isAccessible = true }.invoke(window.viewTreeObserver, false)
        compose.waitForIdle()
    }

    /** One hardware key pressed and let go in `window`, the way the system hands it to the focused window. */
    private fun press(window: android.view.View, code: Int) {
        for (action in listOf(android.view.KeyEvent.ACTION_DOWN, android.view.KeyEvent.ACTION_UP))
            window.dispatchKeyEvent(android.view.KeyEvent(action, code))
        compose.waitForIdle()
    }

    /**
     * The layouts-keyboard scenario: Back closes the topmost surface. One Back from the keyboard or the system closes a
     * record a row opened, though the record holds focus for its own keys.
     */
    @Test fun oneBackClosesARecordARowOpened() {
        val board = reading("several projects")["board"]!!
        val task = board["tasks"].list.first { it["activity"].text == "running" && it["waitingCardId"].text == null }
        inReach(StandInComputer(mapOf(PhoneRequest.`board`.raw to board, PhoneRequest.`detail`.raw to task)))
        compose.onNodeWithTag("tab-tasks").performClick()
        compose.onNodeWithTag("task-${task["id"].text}").performClick()
        compose.onNodeWithTag("task-record").assertIsDisplayed()
        val window = (compose as androidx.compose.ui.test.junit4.AndroidComposeTestRule<*, *>).activity.window.decorView
        compose.runOnUiThread {
            for (action in listOf(android.view.KeyEvent.ACTION_DOWN, android.view.KeyEvent.ACTION_UP))
                window.dispatchKeyEvent(android.view.KeyEvent(action, android.view.KeyEvent.KEYCODE_BACK))
        }
        compose.waitForIdle()
        compose.onNodeWithTag("task-record").assertDoesNotExist()
        compose.onNodeWithTag("task-${task["id"].text}").assertIsDisplayed()
    }

    /**
     * One press of a Back key closes the record on its release and leaves the app open, delivered as Android 16 delivers
     * it to this app: the press starts the record's back handler and reaches Compose, then the release invokes that
     * handler and reaches Compose cancelled.
     */
    @Test fun aBackPressLeavesTheRecordForItsRelease() {
        val board = reading("several projects")["board"]!!
        val task = board["tasks"].list.first { it["activity"].text == "running" && it["waitingCardId"].text == null }
        inReach(StandInComputer(mapOf(PhoneRequest.`board`.raw to board, PhoneRequest.`detail`.raw to task)))
        compose.onNodeWithTag("tab-tasks").performClick()
        compose.onNodeWithTag("task-${task["id"].text}").performClick()
        compose.onNodeWithTag("task-record").assertIsDisplayed()
        val activity = (compose as androidx.compose.ui.test.junit4.AndroidComposeTestRule<*, *>).activity
        val window = activity.window.decorView
        val handlers = activity.onBackPressedDispatcher
        compose.runOnUiThread {
            handlers.dispatchOnBackStarted(androidx.activity.BackEventCompat(0f, 0f, 0f, androidx.activity.BackEventCompat.EDGE_LEFT))
            window.dispatchKeyEvent(android.view.KeyEvent(android.view.KeyEvent.ACTION_DOWN, android.view.KeyEvent.KEYCODE_BACK))
        }
        compose.waitForIdle()
        compose.onNodeWithTag("task-record").assertIsDisplayed()
        compose.runOnUiThread {
            handlers.onBackPressed()
            val release = android.view.KeyEvent(android.view.KeyEvent.ACTION_UP, android.view.KeyEvent.KEYCODE_BACK)
            window.dispatchKeyEvent(android.view.KeyEvent.changeFlags(release, android.view.KeyEvent.FLAG_CANCELED))
        }
        compose.waitForIdle()
        compose.onNodeWithTag("task-record").assertDoesNotExist()
        compose.onNodeWithTag("task-${task["id"].text}").assertIsDisplayed()
        assertTrue("Back leaves the app open", !activity.isFinishing)
    }

    /**
     * Review finding: on a compact phone a record opened under Tasks stays set while Home shows, so Escape on Home must
     * leave it for Tasks, and Back on Home must reach the system rather than close a record nobody can see.
     */
    @Test fun keysOnHomeLeaveTheRecordUnderTasks() {
        val board = reading("several projects")["board"]!!
        val task = board["tasks"].list.first { it["activity"].text == "running" && it["waitingCardId"].text == null }
        inReach(StandInComputer(mapOf(PhoneRequest.`board`.raw to board, PhoneRequest.`detail`.raw to task)))
        compose.onNodeWithTag("tab-tasks").performClick()
        compose.onNodeWithTag("task-${task["id"].text}").performClick()
        compose.onNodeWithTag("task-record").assertIsDisplayed()
        compose.onNodeWithTag("tab-home").performClick()
        compose.waitForIdle()
        val activity = (compose as androidx.compose.ui.test.junit4.AndroidComposeTestRule<*, *>).activity
        fun key(code: Int) = compose.runOnUiThread {
            for (action in listOf(android.view.KeyEvent.ACTION_DOWN, android.view.KeyEvent.ACTION_UP))
                activity.window.decorView.dispatchKeyEvent(android.view.KeyEvent(action, code))
        }
        key(android.view.KeyEvent.KEYCODE_ESCAPE)
        compose.waitForIdle()
        compose.onNodeWithTag("tab-tasks").performClick()
        compose.onNodeWithTag("task-record").assertIsDisplayed()
        compose.onNodeWithTag("tab-home").performClick()
        compose.waitForIdle()
        key(android.view.KeyEvent.KEYCODE_BACK)
        compose.waitForIdle()
        assertTrue("Back on Home reaches the system", activity.isFinishing)
    }

    /**
     * INF-11894's ask: Backlog opened on Tasks is still open, where it was, once a record one of its rows opened closes,
     * as on the iPhone, whose record covers the list rather than taking its place.
     */
    @Test fun aRecordLeavesBacklogOpen() = backlogAfterARecord("compact")

    @Test @Config(qualifiers = WIDE) fun aRecordInTheSidebarLeavesBacklogOpen() = backlogAfterARecord("wide")

    private fun backlogAfterARecord(look: String) {
        val several = reading("several projects")
        val board = several["board"]!!
        val backlog = several["sections"].list.single { it["section"].text == "backlog" }["rows"].list.map { idOf(board, it["key"].text!!) }
        val task = board["tasks"].list.first { it["id"].text in backlog && it["waitingCardId"].text == null && it["parentId"].text == null }
        inReach(StandInComputer(mapOf(PhoneRequest.`board`.raw to board, PhoneRequest.`detail`.raw to task)))
        openSide("tab-tasks")
        val row = "task-${task["id"].text}"
        compose.onNodeWithTag("tasks-list").performScrollToNode(hasTestTag("group-backlog"))
        compose.onNodeWithTag("group-backlog").performClick()
        compose.onNodeWithTag("tasks-list").performScrollToNode(hasTestTag(row))
        compose.onNodeWithTag(row).performClick()
        compose.onNodeWithTag("task-record").assertIsDisplayed()
        compose.onNodeWithTag("record-back").performClick()
        compose.onNodeWithTag("tasks-list").assertIsDisplayed()
        picture("tasks-after-record-$look")
        compose.onNodeWithTag(row).assertIsDisplayed()
        compose.onNodeWithTag("group-backlog").assert(SemanticsMatcher.expectValue(SemanticsProperties.StateDescription, PhoneMessages.`phoneTasksGroupExpanded`()))
    }

    /**
     * INF-11894's ask, for the search: its words and the rows they find are still there once a record a found row opened
     * closes, and a search closed before a record stays closed, though the find key opened it.
     */
    @OptIn(androidx.compose.ui.test.ExperimentalTestApi::class)
    @Test fun aRecordLeavesTheSearchAsItWas() {
        val all = reading("several projects")
        val search = reading("a search")
        val board = all["board"]!!
        val task = board["tasks"].list.first { it["key"].text in keys(search) && it["waitingCardId"].text == null && it["parentId"].text == null }
        val left = "task-${idOf(board, keys(all).first { it !in keys(search) })}"
        inReach(StandInComputer(mapOf(PhoneRequest.`board`.raw to board, PhoneRequest.`detail`.raw to task)))
        compose.onNodeWithTag("tab-tasks").performClick()
        compose.onRoot().performKeyInput { withKeyDown(Key.CtrlLeft) { withKeyDown(Key.ShiftLeft) { pressKey(Key.F) } } }
        compose.onNodeWithTag("tasks-search").performTextInput(search["query"].text!!)
        val row = "task-${task["id"].text}"
        compose.onNodeWithTag(left).assertDoesNotExist()
        fun throughARecord() {
            compose.onNodeWithTag(row).performClick()
            compose.onNodeWithTag("task-record").assertIsDisplayed()
            compose.onNodeWithTag("record-back").performClick()
            compose.onNodeWithTag("tasks-list").assertIsDisplayed()
        }
        throughARecord()
        picture("tasks-search-after-record")
        compose.onNodeWithTag("tasks-search").assertTextEquals(search["query"].text!!)
        compose.onNodeWithTag(row).assertIsDisplayed()
        compose.onNodeWithTag(left).assertDoesNotExist()
        compose.onNodeWithTag("tasks-search-close").performClick()
        throughARecord()
        compose.onNodeWithTag("tasks-search").assertDoesNotExist()
        compose.onNodeWithTag(left).assertIsDisplayed()
    }

    /**
     * Review finding: a row's controls go off the moment changes do, not when the reach words come 20 seconds later.
     */
    @Test fun leavingReachTurnsTheRowsOff() {
        val several = reading("several projects")["board"]!!
        val free = StandInComputer.recorded("PhoneRowMoves.generated.json")["readings"].list
            .single { it["name"].text == "backlog, free to start" }["row"]!!
        val board = JsonObject(several.jsonObject + ("tasks" to JsonArray(several["tasks"].list + free)))
        val computer = StandInComputer(mapOf(PhoneRequest.`board`.raw to board))
        val session = inReach(computer)
        compose.onNodeWithTag("tab-tasks").performClick()
        val group = "group-${PhoneTaskList.Section.group(PhoneTaskGroup.backlog).id}"
        compose.onNodeWithTag("tasks-list").performScrollToNode(hasTestTag(group))
        compose.onNodeWithTag(group).performClick()
        val tag = "row-start-${free["id"].text}"
        compose.onNodeWithTag("tasks-list").performScrollToNode(hasTestTag(tag))
        val start = compose.onNodeWithTag(tag, useUnmergedTree = true)
        start.assertIsEnabled()
        computer.cancel(1001)
        until { session.changesOff.value != null }
        start.assertIsNotEnabled()
    }

    /**
     * The stop-steer-continue scenario's adverse case: while the computer is out of reach the Crewmate tab's controls are
     * off, the steer box's photo button among them, though nothing else on the record changed.
     */
    @Test fun leavingReachTurnsTheSteerBoxOff() {
        val board = reading("several projects")["board"]!!
        val task = board["tasks"].list.first { it["activity"].text == "running" && it["waitingCardId"].text == null }
        val computer = StandInComputer(mapOf(PhoneRequest.`board`.raw to board, PhoneRequest.`detail`.raw to task))
        val session = inReach(computer)
        compose.onNodeWithTag("tab-tasks").performClick()
        compose.onNodeWithTag("task-${task["id"].text}").performClick()
        compose.onNodeWithTag("record-tab-crewmate").performClick()
        compose.onNodeWithTag("steer-photos").assertIsEnabled()
        computer.cancel(1001)
        // Changes stop at once; the reach words wait out the session's patience before saying so.
        until { session.changesOff.value != null }
        compose.onNodeWithTag("steer-photos").assertIsNotEnabled()
    }

    /**
     * INF-11932, the iPhone's INF-2553 on Android: a steer the computer still holds shows at the end of the Crewmate tab's
     * transcript at the tap, marked Sending…, in sight below a transcript longer than the record's view; once the
     * computer takes it and its transcript carries the line, that line shows once and no longer reads Sending…. The
     * window is the emulator journeys' phone, where TalkTasksJourney's steer missed (INF-11720's run of Dec 11).
     */
    @Test @Config(qualifiers = "w320dp-h640dp-xhdpi") fun aHeldSteerShowsAtTheEndOfTheTranscriptAtTheTap() {
        val board = reading("several projects")["board"]!!
        val task = board["tasks"].list.first { it["activity"].text == "running" && it["waitingCardId"].text == null }
        val id = task["id"].text!!
        val steer = "Count the ones by the breakwater first."
        val served = mutableMapOf(
            PhoneRequest.`board`.raw to board, PhoneRequest.`detail`.raw to task, PhoneRequest.`crew`.raw to crewmateSession(id, emptyList()),
        )
        val computer = StandInComputer(served)
        inReach(computer)
        compose.onNodeWithTag("tab-tasks").performClick()
        compose.onNodeWithTag("tasks-list").performScrollToNode(hasTestTag("task-$id"))
        compose.onNodeWithTag("task-$id").performClick()
        compose.onNodeWithTag("record-tab-crewmate").performClick()
        until { computer.answer(); compose.onAllNodesWithTag("crew-line-said").fetchSemanticsNodes().isNotEmpty() }
        compose.onNodeWithTag("steer-box").performTextInput(steer)
        compose.onNodeWithTag("steer-task").performClick()
        // From the tap on, the computer answers nothing: it holds the steer, as TalkTasksJourney's test home does.
        until { compose.onAllNodesWithTag("crew-sending").fetchSemanticsNodes().isNotEmpty() }
        compose.waitForIdle()
        picture("crewmate-steer-sending")
        val inTranscript = hasText(steer) and hasAnyAncestor(hasTestTag("crew-transcript"))
        compose.onNodeWithTag("crew-sending").assertIsDisplayed()
        compose.onNode(inTranscript).assertIsDisplayed()

        served[PhoneRequest.`crew`.raw] = crewmateSession(id, listOf(steer))
        until { computer.answer(); compose.onAllNodesWithTag("crew-sending").fetchSemanticsNodes().isEmpty() }
        compose.onAllNodes(inTranscript).assertCountEquals(1)
    }

    /**
     * A crewmate's session on `task` as the computer's transcript read answers it (`inf:tasks:crewmate`, in the lines of
     * `src/shared/crewTranscript.ts`): its brief, words and tool calls, longer than a phone's record shows at once, then
     * the captain's `steers`.
     */
    private fun crewmateSession(task: String, steers: List<String>): JsonElement {
        val start = 1_793_982_000_000L
        fun said(n: Int, text: String) = mapOf("id" to "s1:$n", "kind" to "said", "at" to start + n * 20_000, "text" to text)
        fun tool(n: Int, name: String, target: String, reading: String) =
            mapOf("id" to "s1:$n", "kind" to "tool", "at" to start + n * 20_000, "name" to name, "target" to target, "reading" to reading, "result" to null)
        val lines = listOf(
            mapOf("id" to "brief", "kind" to "brief", "at" to start, "text" to "Move the phone's list to the desktop's order"),
            said(1, "I'll read how the desktop orders the task list's sections first."),
            tool(2, "Read", "src/renderer/src/tasks/taskSections.ts", "Reading the desktop's section order"),
            tool(3, "Read", "android/kit/src/main/kotlin/com/getinfinitary/kit/PhoneTaskList.kt", "Reading the phone's section order"),
            said(4, "The phone lists Backlog before Working; the desktop lists it after. I'll move it."),
            tool(5, "Edit", "android/kit/src/main/kotlin/com/getinfinitary/kit/PhoneTaskList.kt", "Moving Backlog after Working"),
            tool(6, "Bash", "./gradlew :kit:test", "Running the kit's tests"),
            said(7, "The kit's tests pass with Backlog after Working."),
        ) + steers.mapIndexed { at, words ->
            mapOf("id" to "s1:${8 + at}", "kind" to "sent", "at" to start + (8 + at) * 20_000, "from" to "captain", "text" to words, "queued" to false, "via" to "crewmate-tab")
        }
        return StandInComputer.json(mapOf("taskId" to task, "earlier" to 0, "revision" to "s1.jsonl:${lines.size}|s0:0|r0|i0|open", "lines" to lines))
    }

    /**
     * docs/android.md: Activity opens at its newest line, at the bottom. A short window at twice the text size holds
     * fewer lines than the kit's recorded feed, so the newest is on screen only if the list opened at it.
     */
    @Test @Config(qualifiers = "w411dp-h260dp-xxhdpi", fontScale = 2.0f) fun activityOpensAtItsNewestLine() {
        val shown = projectFocus["kept"].list.single { it["focus"].text == null }["lines"].list.map { it.text!! }
        inReach(StandInComputer(mapOf(PhoneRequest.`board`.raw to projectFocus["board"]!!, PhoneContract.feed to projectFocus["lines"]!!)))
        compose.onNodeWithTag("tab-activity").performClick()
        compose.waitForIdle()
        compose.onNodeWithText(shown.first()).assertDoesNotExist()
        compose.onNodeWithText(shown.last()).assertIsDisplayed()
    }

    /** The activity scenario's adverse case: out of reach the lines stay, the newest whole under the reach line. */
    @Test @Config(qualifiers = "w411dp-h260dp-xxhdpi", fontScale = 2.0f) fun activityKeepsItsNewestLineWholeOutOfReach() {
        val shown = projectFocus["kept"].list.single { it["focus"].text == null }["lines"].list.map { it.text!! }
        val computer = StandInComputer(mapOf(PhoneRequest.`board`.raw to projectFocus["board"]!!, PhoneContract.feed to projectFocus["lines"]!!))
        var clock = 0L
        // Frames decode on the main looper, so waitForIdle hears every frame the stand-in sent before the clock moves.
        // A frame still decoding on another thread would be heard after the move, at the new time, and restart the
        // 20 s patience on the looper's clock, which `until` moves only 50 ms a step.
        val session = inReach(computer, now = { clock }, decoding = Dispatchers.Main)
        compose.onNodeWithTag("tab-activity").performClick()
        compose.waitForIdle()
        computer.cancel(1001)
        // The reach words wait out the session's patience, read on the session's own clock.
        clock += PhoneSession.PATIENCE_MS + 1
        until { session.reach.value != PhoneReach.InReach }
        compose.waitForIdle()
        val pane = compose.onNodeWithTag("activity-pane").fetchSemanticsNode().boundsInRoot
        // Bounds in root are clipped to the list; the line's own position and size say where it really ends.
        val newest = compose.onNodeWithText(shown.last()).fetchSemanticsNode().let { it.positionInRoot.y + it.size.height }
        assertTrue("the newest line ends at $newest, below the list's ${pane.bottom}", newest <= pane.bottom)
    }

    /** Activity keeps only the focused project's lines, as the kit's recorded `kept` reading names them. */
    @Test fun theProjectFilterNarrowsActivityToItsLines() {
        val focused = projectFocus["kept"].list.single { it["focus"].text == "p-inf" }
        val dropped = projectFocus["kept"].list.single { it["focus"].text == null }["lines"].list.map { it.text!! } -
            focused["lines"].list.map { it.text!! }.toSet()
        inReach(StandInComputer(mapOf(PhoneRequest.`board`.raw to projectFocus["board"]!!, PhoneContract.feed to projectFocus["lines"]!!)))
        compose.onNodeWithTag("tab-activity").performClick()
        compose.onNodeWithText(dropped.first()).assertIsDisplayed()
        compose.onNodeWithTag("project-filter").performClick()
        compose.onNodeWithTag("filter-p-inf").performClick()
        until { compose.onAllNodesWithTag("focus-row").fetchSemanticsNodes().isNotEmpty() }
        compose.onNodeWithText(focused["lines"].list.first().text!!).assertIsDisplayed()
        compose.onNodeWithText(dropped.first()).assertDoesNotExist()
        picture("activity-focused")
    }

    /**
     * INF-11856, the iPhone's new-card notice: a card that arrives while Tasks is shown is named by the pill under the bar,
     * a card the project focus holds back included, and the pill's tap opens Home on that card with the focus kept. The
     * card stays only until the focus changes (docs/project-focus.md, "A card the captain points at"), so All projects
     * and back holds it again, as the iPhone's project-filter-cards part checks.
     */
    @Test fun aNewCardsNoticeOnTasksOpensItOnHomeUntilTheFocusChanges() {
        val read = projectFocus["cards"].list.filter { it["id"].text == "card-1" || it["id"].text == "card-fm" }
        val held = projectFocus["cards"].list.single { it["id"].text == "card-5" }
        val computer = StandInComputer(mapOf(PhoneRequest.`board`.raw to projectFocus["board"]!!, PhoneRequest.`notifications`.raw to JsonPrimitive(true)))
        inReach(computer, cards = JsonArray(read))
        compose.onNodeWithTag("project-filter").performClick()
        compose.onNodeWithTag("filter-p-inf").performClick()
        until { compose.onAllNodesWithTag("focus-row").fetchSemanticsNodes().isNotEmpty() }
        compose.onNodeWithTag("tab-tasks").performClick()
        compose.onNodeWithTag("phone-notice").assertDoesNotExist()

        computer.frame("t" to "push", "seq" to 1, "channel" to "inf:cards", "payload" to JsonArray(read + held))
        until { computer.answer(); compose.onAllNodesWithTag("phone-notice").fetchSemanticsNodes().isNotEmpty() }
        compose.onNodeWithTag("phone-notice").assertTextContains("NEW CARD").assertTextContains("Relight the lamp")
        val pill = compose.onNodeWithTag("phone-notice").fetchSemanticsNode().boundsInRoot
        val row = compose.onNodeWithTag("focus-row").fetchSemanticsNode().boundsInRoot
        assertTrue("The pill sits under the focus row, leaving its × and count uncovered", pill.top >= row.bottom)
        picture("tasks-new-card-notice")

        compose.onNodeWithTag("phone-notice").performClick()
        until { compose.onAllNodes(hasTestTag("card-title") and hasText("Relight the lamp")).fetchSemanticsNodes().isNotEmpty() }
        compose.onNodeWithText(PhoneMessages.`phoneCardsPagerPosition`(`position` = "3", `total` = "3")).assertIsDisplayed()
        compose.onNodeWithTag("focus-row").assertIsDisplayed()
        compose.onNodeWithTag("phone-notice").assertDoesNotExist()

        compose.onNodeWithTag("focus-clear").performClick()
        until { compose.onAllNodesWithTag("focus-row").fetchSemanticsNodes().isEmpty() }
        compose.onNodeWithTag("project-filter").performClick()
        compose.onNodeWithTag("filter-p-inf").performClick()
        until { compose.onAllNodesWithTag("focus-row").fetchSemanticsNodes().isNotEmpty() }
        compose.onAllNodes(hasTestTag("card-title") and hasText("Relight the lamp")).assertCountEquals(0)
    }

    /**
     * The scene lights the project in focus and dims the rest, as the iPhone's does (docs/android.md, "The project filter
     * ... lights that project's crew"); with All projects it lights everyone.
     */
    @Test fun theProjectFocusLightsItsProjectInTheScene() {
        val session = PhoneSession(mac, { StandInComputer(emptyMap()) }, scope, "1.0.0")
        val host = CrewSceneHost(context, session)
        var focus by mutableStateOf<String?>("p-inf")
        compose.setContent { PhoneLook(dark = false) { CrewStage(session, host, focus, Modifier.fillMaxSize()) } }
        until { host.painter.input?.lit == "p-inf" }
        compose.runOnIdle { focus = null }
        until { host.painter.input != null && host.painter.input?.lit == null }
        compose.runOnIdle { host.release() }
    }

    /**
     * Over an empty Home the scene itself frosts under the top bar's tabs, settings and project filter and under the
     * message box, while the scene keeps Full or Light and window blur is on (the captain's glass answer: frosted where
     * the phone keeps up); at Lean none is frosted and each draws the solid panel.
     */
    @Test @Config(shadows = [BlurOnWindows::class]) fun theSceneFrostsUnderHomesFloatingSurfacesUntilLean() {
        lateinit var host: CrewSceneHost
        inReach(
            StandInComputer(mapOf(PhoneRequest.`board`.raw to projectFocus["board"]!!)),
            cards = JsonArray(emptyList()),
            scene = { session -> CrewSceneHost(context, session).also { host = it } },
        )
        compose.runOnIdle { host.kept.value = SceneLevel.FULL }
        until { host.frosting == setOf("settings", "tabs", "project-filter", "message-box") }
        compose.runOnIdle { host.kept.value = SceneLevel.LEAN }
        until { host.frosting.isEmpty() }
    }

    /**
     * Live proof: Escape closes the sheet on top (docs/android.md, "Keyboard") even right after it opens, while nothing
     * in it holds focus yet.
     */
    @Test fun escapeClosesASheetJustOpened() {
        inReach(StandInComputer(mapOf(PhoneRequest.`board`.raw to projectFocus["board"]!!)))
        compose.onNodeWithTag("project-filter").performClick()
        compose.onNodeWithTag("filter-sheet").assertIsDisplayed()
        val sheet = org.robolectric.shadows.ShadowDialog.getLatestDialog().window!!.decorView
        compose.runOnUiThread {
            for (action in listOf(android.view.KeyEvent.ACTION_DOWN, android.view.KeyEvent.ACTION_UP))
                sheet.dispatchKeyEvent(android.view.KeyEvent(action, android.view.KeyEvent.KEYCODE_ESCAPE))
        }
        compose.waitForIdle()
        compose.onNodeWithTag("filter-sheet").assertDoesNotExist()
    }

    @Test fun theMessageBoxShowsTheLastTwoRoundsAndSendsTheWords() {
        val computer = StandInComputer(mapOf(PhoneRequest.`lastTurn`.raw to conversation["lastTurn"]!!))
        // An empty stage: over a card only the newest round shows (INF-13077).
        inReach(computer, cards = JsonArray(emptyList()))
        compose.onNodeWithText(conversation["lastTurn"]["you"].text!!).assertIsDisplayed()
        compose.onNodeWithText(conversation["lastTurn"]["previous"]["you"].text!!).assertIsDisplayed()
        picture("home-message-box")
        val before = computer.invokes.size
        compose.onNodeWithTag("message-input").performTextInput("Check the tide table")
        compose.onNodeWithTag("send-button").performClick()
        until { computer.invokes.drop(before).any { it["channel"].text == PhoneRequest.`converse`.raw } }
        val sent = computer.invokes.drop(before).last { it["channel"].text == PhoneRequest.`converse`.raw }
        assertEquals("Check the tide table", sent["args"].list[0]["text"].text)
    }

    /** The fixture's newest message as a computer that takes messages back serves it, accepted just now. */
    private fun freshTurn(): JsonElement = JsonObject(conversation["lastTurn"]!!.jsonObject + ("sentAt" to JsonPrimitive(System.currentTimeMillis())))

    private fun asked(computer: StandInComputer, request: PhoneRequest, from: Int = 0) =
        computer.invokes.drop(from).filter { it["channel"].text == request.raw }

    private fun shown(tag: String) = compose.onAllNodesWithTag(tag, useUnmergedTree = true).fetchSemanticsNodes().isNotEmpty()

    /**
     * docs/android.md, "The message box and the Conversation": for the minute after the computer names the newest
     * message, a long press on it offers Revert and Edit. Edit puts its words back in the box, marked as replacing it,
     * and the send names the message it replaces, which reads Reverted under the new one at the tap.
     */
    @Test fun aLongPressOnTheNewestMessageOffersEditWhoseSendReplacesIt() {
        val words = conversation["lastTurn"]["you"].text!!
        val computer = StandInComputer(mapOf(PhoneRequest.`lastTurn`.raw to freshTurn()))
        // An empty stage: the replaced message's Reverted mark is the older round, which a card up hides (INF-13077).
        inReach(computer, cards = JsonArray(emptyList()), changes = listOf(PhoneContract.takeBackMessage))
        until { shown("last-turn-revert") }
        compose.onNodeWithTag("last-turn-revert").assertContentDescriptionEquals(PhoneMessages.`shellLastTurnRevert`())
        compose.onNodeWithTag("last-turn-you", useUnmergedTree = true).performTouchInput { longClick() }
        until { shown("last-turn-menu-edit") }
        compose.onNodeWithTag("last-turn-menu-revert").assertIsDisplayed()
        compose.onNodeWithTag("last-turn-menu-edit").performClick()
        until { shown("replacing-mark") }
        compose.onNodeWithTag("message-input").assertTextEquals(words).assertIsFocused()
        compose.onNodeWithTag("replacing-drop").assertContentDescriptionEquals(PhoneMessages.`phoneComposerSendAsNew`())
        picture("message-box-replacing")
        val before = computer.invokes.size
        // The words go back with the cursor after them, so what is typed next follows them.
        compose.onNodeWithTag("message-input").performTextInput(", and Monday")
        compose.onNodeWithTag("send-button").performClick()
        until { asked(computer, PhoneRequest.`converse`, before).isNotEmpty() }
        val sent = asked(computer, PhoneRequest.`converse`, before).single()["args"].list[0]
        assertEquals("$words, and Monday", sent["text"].text)
        assertEquals("ask-2", sent["replaces"].text)
        until { shown("last-turn-older-reverted") }
        compose.onNodeWithTag("replacing-mark").assertDoesNotExist()
    }

    /**
     * The context-menu key opens Revert and Edit from a keyboard. Revert reads Reverted at the tap and takes the icon away,
     * asks the computer once, and reads the last turn again, since no push follows a take back.
     */
    @Test fun theContextMenuKeyOffersRevertWhichTakesTheNewestMessageBack() {
        val served = mutableMapOf(
            PhoneRequest.`lastTurn`.raw to freshTurn(),
            PhoneRequest.`takeBack`.raw to PhoneJson.obj("outcome" to JsonPrimitive("withdrawn")),
        )
        val computer = StandInComputer(served)
        val session = inReach(computer, changes = listOf(PhoneContract.takeBackMessage))
        until { shown("last-turn-revert") }
        leaveTouchMode((compose as androidx.compose.ui.test.junit4.AndroidComposeTestRule<*, *>).activity.window.decorView)
        compose.onNodeWithTag("last-turn").requestFocus().assertIsFocused().performKeyInput { pressKey(Key.Menu) }
        until { shown("last-turn-menu-revert") }
        compose.onNodeWithTag("last-turn-menu-edit").assertIsDisplayed()
        val before = computer.invokes.size
        compose.onNodeWithTag("last-turn-menu-revert").performClick()
        until { shown("last-turn-reverted") }
        compose.onNodeWithTag("last-turn-revert").assertDoesNotExist()
        picture("message-box-reverted")
        val asks = asked(computer, PhoneRequest.`takeBack`, before)
        assertEquals(1, asks.size)
        assertEquals("ask-2", asks.single()["args"].list[0]["askId"].text)
        // The computer marks the message taken back in the last turn it serves from now on.
        served[PhoneRequest.`lastTurn`.raw] = JsonObject(served.getValue(PhoneRequest.`lastTurn`.raw).jsonObject + ("takenBack" to JsonPrimitive(true)))
        until { computer.answer(); asked(computer, PhoneRequest.`lastTurn`, before).isNotEmpty() }
        // The last turn read again holds the mark, which settles the take back; the strip still reads Reverted.
        until { computer.answer(); session.intents.value.none { it.kind is PhoneIntent.Kind.TakeBack } }
        assertTrue(shown("last-turn-reverted"))
        assertEquals(1, asked(computer, PhoneRequest.`takeBack`, before).size)
    }

    /** A computer that refuses the take back leaves the message standing, with the icon, and says why. */
    @Test fun aRefusedTakeBackLeavesTheMessageStanding() {
        val computer = StandInComputer(mapOf(
            PhoneRequest.`lastTurn`.raw to freshTurn(),
            PhoneRequest.`takeBack`.raw to PhoneJson.obj("outcome" to JsonPrimitive("refused"), "reason" to JsonPrimitive("past-window")),
        ))
        inReach(computer, changes = listOf(PhoneContract.takeBackMessage))
        until { shown("last-turn-revert") }
        compose.onNodeWithTag("last-turn-revert").performClick()
        until { shown("last-turn-reverted") }
        until { computer.answer(); !shown("last-turn-reverted") }
        compose.onNodeWithText(PhoneMessages.`refuseNoMessageToRevert`()).assertIsDisplayed()
        compose.onNodeWithTag("last-turn-revert").assertIsDisplayed()
    }

    /** A computer from before take backs offers neither the icon nor the long press's menu. */
    @Test fun aComputerThatCannotTakeBackOffersNoRevert() {
        inReach(StandInComputer(mapOf(PhoneRequest.`lastTurn`.raw to freshTurn())))
        compose.onNodeWithText(conversation["lastTurn"]["you"].text!!).assertIsDisplayed()
        compose.onNodeWithTag("last-turn-revert").assertDoesNotExist()
        compose.onNodeWithTag("last-turn-you", useUnmergedTree = true).performTouchInput { longClick() }
        compose.waitForIdle()
        compose.onNodeWithTag("last-turn-menu-edit").assertDoesNotExist()
    }

    /**
     * The computer's past card (`pastCardSchema` in src/shared/cards.ts): the fixture's chart card as it closed, which has
     * no offer any more, with how it ended, the answers its choice sent and its thread.
     */
    private fun closedChart(): JsonObject {
        val chart = StandInComputer.home.list.first { it["id"].text == "c-chart" }.jsonObject
        return JsonObject(chart - setOf("lifecycleId", "offerId", "currentUpdateId") + mapOf(
            "meta" to JsonPrimitive("firstmate"),
            "ending" to PhoneJson.obj(
                "how" to JsonPrimitive("chose"), "at" to JsonPrimitive(1_797_199_000_000), "actionId" to JsonPrimitive("publish"),
                "label" to JsonPrimitive("Publish the chart"), "by" to JsonPrimitive("captain"),
            ),
            "answers" to JsonArray(listOf(PhoneJson.obj(
                "name" to JsonPrimitive(PhoneCardWords.anythingElse), "values" to JsonArray(emptyList()),
                "changed" to JsonPrimitive(true), "written" to JsonPrimitive("Use the March soundings"),
            ))),
            "messages" to JsonArray(emptyList()),
        ))
    }

    /**
     * INF-11874, as on the iPhone: a closed card the computer opens again stands alone on Home, read-only, with its Past
     * mark, how it ended and the words its choice carried, and a message sent beside it names it as `pastCardId`. Hide
     * gives the stage back, and the next message names no card.
     */
    @Test fun aClosedCardOpenedAgainStandsAloneOnHomeAsAPastCard() {
        val computer = StandInComputer(mapOf(PhoneCardRequest.`past`.raw to closedChart()))
        val window = StateRestorationTester(compose)
        inReach(computer, cards = JsonArray(StandInComputer.home.list.filter { it["id"].text != "c-chart" }), restoration = window)
        compose.onNodeWithTag("card-c-buoys").assertIsDisplayed()
        computer.frame("t" to "push", "seq" to 1, "channel" to "inf:event", "payload" to mapOf("type" to "past_card_shown", "cardId" to "c-chart"))
        until { computer.answer(); compose.onAllNodesWithTag("card-c-chart").fetchSemanticsNodes().isNotEmpty() }
        compose.onNodeWithTag("card-c-buoys").assertDoesNotExist()
        compose.onNodeWithTag("card-kind").assertTextEquals("Past")
        compose.onNodeWithTag("past-ending").assertTextContains("You chose Publish the chart · ", substring = true)
        compose.onNodeWithTag("past-sent-words").assertTextEquals("${PhoneCardWords.sentWithChoice} Use the March soundings")
        compose.onNodeWithTag("card-action-publish").assertIsNotEnabled()
            .assert(SemanticsMatcher.expectValue(SemanticsProperties.StateDescription, "Chosen"))
        compose.onNodeWithTag("card-action-hold").assertIsNotEnabled()
        compose.onNodeWithTag("card-reply").assertDoesNotExist()
        picture("home-past-card")
        // A window made again, as for a new appearance or language, keeps the past card on Home.
        window.emulateSavedInstanceStateRestore()
        compose.onNodeWithTag("card-kind").assertTextEquals("Past")

        val words = "Why was the chart published?"
        fun send(): JsonObject {
            val before = computer.invokes.size
            compose.onNodeWithTag("send-button").performClick()
            until { computer.invokes.drop(before).any { it["channel"].text == PhoneRequest.`converse`.raw } }
            return computer.invokes.drop(before).last { it["channel"].text == PhoneRequest.`converse`.raw }
        }
        compose.onNodeWithTag("message-input").performTextInput(words)
        val beside = send()
        assertEquals("c-chart", beside["args"].list[0]["pastCardId"].text)
        // A message holds Send until its turn is answered; the computer refuses this one, which puts its words back.
        computer.frame("t" to "result", "id" to beside["id"].whole, "ok" to false, "error" to "The first mate is restarting")
        until { compose.onNodeWithTag("message-input").fetchSemanticsNode().config.getOrNull(SemanticsProperties.EditableText)?.text == words }
        compose.onNodeWithTag("card-aside").assertContentDescriptionEquals("Hide").performClick()
        until { compose.onAllNodesWithTag("card-c-buoys").fetchSemanticsNodes().isNotEmpty() }
        compose.onNodeWithTag("card-c-chart").assertDoesNotExist()
        // And keeps it hidden once Hide let it go.
        window.emulateSavedInstanceStateRestore()
        compose.onNodeWithTag("card-c-buoys").assertIsDisplayed()
        compose.onNodeWithTag("card-c-chart").assertDoesNotExist()
        assertEquals(null, send()["args"].list[0]["pastCardId"])
    }

    /**
     * INF-11895, as the iPhone's talk-compose part takes a paste: a picture copied to the clipboard pastes into the
     * message box as one more photo, the words already typed stay as they are, and the message carries both.
     */
    @Test fun aCopiedPicturePastesIntoTheMessageBoxAsAPhoto() {
        val computer = StandInComputer(mapOf(PhoneRequest.`lastTurn`.raw to conversation["lastTurn"]!!))
        inReach(computer)
        // A screenshot of this screen in the phone's photos, copied as a gallery copies one: by its address in the library.
        val resolver = context.contentResolver
        val screenshot = requireNotNull(resolver.insert(MediaStore.Images.Media.EXTERNAL_CONTENT_URI, ContentValues().apply {
            put(MediaStore.Images.Media.DISPLAY_NAME, "Screenshot_20261213_101800.png")
            put(MediaStore.Images.Media.MIME_TYPE, "image/png")
            put(MediaStore.Images.Media.RELATIVE_PATH, "Pictures/Screenshots")
        }))
        resolver.openOutputStream(screenshot)!!.use { compose.onRoot().captureToImage().asAndroidBitmap().compress(Bitmap.CompressFormat.PNG, 100, it) }
        context.getSystemService(ClipboardManager::class.java).setPrimaryClip(ClipData.newUri(resolver, "Screenshot", screenshot))

        compose.onNodeWithTag("message-input").performTextInput("What does this say?")
        compose.onNodeWithTag("message-input").performSemanticsAction(SemanticsActions.PasteText)
        until { compose.onAllNodesWithTag("photo-chip").fetchSemanticsNodes().size == 1 }
        compose.onNodeWithTag("message-input").assertTextEquals("What does this say?")

        val before = computer.invokes.size
        compose.onNodeWithTag("send-button").performClick()
        until { computer.invokes.drop(before).any { it["channel"].text == PhoneRequest.`converse`.raw } }
        val sent = computer.invokes.drop(before).last { it["channel"].text == PhoneRequest.`converse`.raw }["args"].list[0]
        assertEquals("What does this say?", sent["text"].text)
        assertEquals(1, sent["images"].list.size)
    }

    /**
     * INF-13079, as the iPhone's record shows a card (`PhoneTaskRecord.show`): a closed card's row on a task's record reads
     * the card again and opens it on Home as a past card, which a message sent beside it names as `pastCardId`. The Files
     * tab's link to that card opens it the same way, as the iPhone's does, once Hide let it go.
     */
    @Test fun aClosedCardsRowOnATasksRecordOpensItOnHomeAsAPastCard() {
        val board = reading("several projects")["board"]!!
        val task = board["tasks"].list.first { it["waitingCardId"].text == null && it["parentId"].text == null }
        // The record's row for the chart card once it closed: a recorded record's closed row holding files, named for it.
        val held = StandInComputer.recorded("PhoneTaskRecord.generated.json")["cases"].list
            .single { it["name"].text == "working, its cards holding files, pictures, a recording and clips" }["row"]["cards"].list
            .first { it["state"].text == "closed" && it["files"].list.isNotEmpty() }.jsonObject
        val row = JsonObject(held + mapOf(
            "id" to JsonPrimitive("c-chart"), "title" to JsonPrimitive("Chart the northern entrance"),
            "ending" to JsonPrimitive("You picked Publish the chart"),
        ))
        val computer = StandInComputer(mapOf(
            PhoneRequest.`board`.raw to board,
            PhoneRequest.`detail`.raw to JsonObject(task.jsonObject + mapOf("cards" to JsonArray(listOf(row)))),
            PhoneCardRequest.`past`.raw to closedChart(),
        ))
        inReach(computer, cards = JsonArray(StandInComputer.home.list.filter { it["id"].text != "c-chart" }))
        fun pastReads() = computer.invokes.filter { it["channel"].text == PhoneCardRequest.`past`.raw }.map { it["args"].list[0].text }
        fun pastCardShows() {
            until { computer.answer(); compose.onAllNodesWithTag("card-c-chart").fetchSemanticsNodes().isNotEmpty() }
            compose.onNodeWithTag("card-c-buoys").assertDoesNotExist()
            compose.onNodeWithTag("card-kind").assertTextEquals("Past")
            compose.onNodeWithTag("past-ending").assertTextContains("You chose Publish the chart · ", substring = true)
        }
        fun recordTab(tab: String) {
            until { computer.answer(); compose.onAllNodesWithTag("record-tab-$tab").fetchSemanticsNodes().isNotEmpty() }
            compose.onNodeWithTag("record-tab-$tab").performScrollTo().performClick()
        }
        compose.onNodeWithTag("tab-tasks").performClick()
        compose.onNodeWithTag("task-${task["id"].text}").performClick()
        recordTab("cards")
        compose.onNodeWithTag("record-card-c-chart").performScrollTo().assertIsEnabled()
        picture("task-record-cards")
        compose.onNodeWithTag("record-card-c-chart").performClick()
        pastCardShows()
        picture("home-past-card-from-record")
        assertEquals(listOf("c-chart"), pastReads())

        val before = computer.invokes.size
        compose.onNodeWithTag("message-input").performTextInput("Why was the chart published?")
        compose.onNodeWithTag("send-button").performClick()
        until { computer.invokes.drop(before).any { it["channel"].text == PhoneRequest.`converse`.raw } }
        assertEquals("c-chart", computer.invokes.drop(before).last { it["channel"].text == PhoneRequest.`converse`.raw }["args"].list[0]["pastCardId"].text)

        compose.onNodeWithTag("card-aside").performClick()
        until { compose.onAllNodesWithTag("card-c-buoys").fetchSemanticsNodes().isNotEmpty() }
        compose.onNodeWithTag("tab-tasks").performClick()
        recordTab("files")
        compose.onNodeWithTag("task-files-card-link").performScrollTo().performClick()
        pastCardShows()
        // Each open reads the card again, as the iPhone's record does, so Home shows it as the computer keeps it now.
        assertEquals(listOf("c-chart", "c-chart"), pastReads())
    }

    /**
     * INF-11857: a card the captain answered stands as a round in the message area, as on the iPhone (INF-6366), drawn as
     * INF-8555's plan draws a card round: clear of the first mate's 24dp logo column, the answer at the row's end within
     * 55% of the row, 8dp after the card's name.
     */
    @Test fun aCardTheCaptainAnsweredShowsAsARoundInTheMessageArea() {
        val computer = StandInComputer(mapOf(
            PhoneRequest.`lastTurn`.raw to conversation["lastTurn"]!!, PhoneRequest.`conversation`.raw to conversation["pages"].list[0],
        ))
        // An empty stage: over a card only the newest round shows (INF-13077).
        inReach(computer, cards = JsonArray(emptyList()))
        until { computer.answer(); compose.onAllNodesWithTag("last-turn-older-card", useUnmergedTree = true).fetchSemanticsNodes().isNotEmpty() }
        compose.onNodeWithTag("last-turn-older").assertTextContains("Usage this week")
        compose.onNodeWithTag("last-turn-older-you", useUnmergedTree = true).assertTextEquals(PhoneMessages.`shellConversationChose`("Got it"))
        compose.onNodeWithTag("last-turn-you", useUnmergedTree = true).assertTextEquals(conversation["lastTurn"]["you"].text!!)
        val bounds = { tag: String -> compose.onNodeWithTag(tag, useUnmergedTree = true).fetchSemanticsNode().boundsInRoot }
        val row = bounds("last-turn-older")
        val name = bounds("last-turn-older-card")
        val dp = compose.density.density
        // The answer's tag sits inside the bubble's side padding, so the bubble's edges lie that far out.
        val pad = PhoneTheme.space3.value * dp
        val answer = bounds("last-turn-older-you").let { it.copy(left = it.left - pad, right = it.right + pad) }
        assertTrue("The card's name clears the logo column: $name in $row", name.left >= row.left + 24 * dp - 1)
        assertEquals(row.right, answer.right, 1f)
        assertEquals(8 * dp, answer.left - name.right, 1f)
        assertTrue("The answer keeps within 55% of the row: $answer in $row", answer.width <= row.width * 0.55f + 1)
    }

    /**
     * A phone on its side draws no rounds in the message area, as the iPhone's composer on its side draws none: there two
     * rounds leave the card above them too little height to bring a text box in its body into view.
     */
    @Test @Config(qualifiers = "w891dp-h411dp-xxhdpi") fun aPhoneOnItsSideDrawsNoRoundsInTheMessageArea() {
        val computer = StandInComputer(mapOf(
            PhoneRequest.`lastTurn`.raw to conversation["lastTurn"]!!, PhoneRequest.`conversation`.raw to conversation["pages"].list[0],
        ))
        val session = inReach(computer)
        // The page an upright phone draws as a message and a card round is read before the picture.
        until { computer.answer(); session.stripRounds.value.any { it.card != null } }
        compose.waitForIdle()
        picture("home-on-its-side")
        compose.onNodeWithTag("message-box").assertIsDisplayed()
        compose.onNodeWithTag("last-turn").assertDoesNotExist()
        compose.onNodeWithTag("last-turn-older").assertDoesNotExist()
    }

    /**
     * INF-13077, the iPhone's rule (`MessageComposer.lastTurn`; docs/ios.md, "Talk and tasks"): while a card is up the
     * message area shows only the newest round, and once the stage empties the older round shows again. Data: the
     * conversation page whose older round is the answered card Usage this week, Home's fixture cards, then a cards push
     * that empties the stage.
     */
    @Test fun theMessageAreaShowsOnlyTheNewestRoundWhileACardIsUp() {
        val computer = StandInComputer(mapOf(
            PhoneRequest.`lastTurn`.raw to conversation["lastTurn"]!!, PhoneRequest.`conversation`.raw to conversation["pages"].list[0],
        ))
        val session = inReach(computer)
        until { computer.answer(); session.stripRounds.value.getOrNull(1)?.card != null }
        compose.onNodeWithText("Chart the northern entrance").assertIsDisplayed()
        compose.onNodeWithTag("last-turn-you", useUnmergedTree = true).assertTextEquals(conversation["lastTurn"]["you"].text!!)
        compose.onNodeWithTag("last-turn-older").assertDoesNotExist()

        computer.frame("t" to "push", "seq" to 1, "channel" to "inf:cards", "payload" to JsonArray(emptyList()))
        until {
            computer.answer(JsonArray(emptyList()))
            compose.onAllNodesWithTag("last-turn-older-card", useUnmergedTree = true).fetchSemanticsNodes().isNotEmpty()
        }
        compose.onNodeWithTag("last-turn-older").assertTextContains("Usage this week")
        compose.onNodeWithTag("last-turn-you", useUnmergedTree = true).assertTextEquals(conversation["lastTurn"]["you"].text!!)
    }

    @Test fun theConversationSheetReadsThePagesOldestFirst() {
        val page = conversation["pages"].list[0]
        val computer = StandInComputer(mapOf(
            PhoneRequest.`lastTurn`.raw to conversation["lastTurn"]!!, PhoneRequest.`conversation`.raw to page,
        ))
        inReach(computer)
        compose.onNodeWithTag("last-turn").performClick()
        until { compose.onAllNodesWithTag("conversation-sheet").fetchSemanticsNodes().isNotEmpty() }
        val oldest = page["rounds"].list.last()
        until { computer.answer(); compose.onAllNodesWithTag("conversation-round-${oldest["id"].text}").fetchSemanticsNodes().isNotEmpty() }
        compose.onNodeWithText(oldest["answer"]["text"].text!!).assertExists()
        // The page lists rounds newest first; the sheet reads them oldest first, so the newest sits under the oldest.
        val newest = page["rounds"].list.first()
        val top = { id: String? -> compose.onNodeWithTag("conversation-round-$id").fetchSemanticsNode().boundsInRoot.top }
        assertTrue(top(oldest["id"].text) < top(newest["id"].text))
        picture("conversation")
    }

    /**
     * The conversation-sheet scenario's adverse case: a computer from before the Conversation refuses its read, and the
     * sheet says only part of the conversation shows, with the last turn's rounds, as the iPhone's sheet does.
     */
    @Test fun aComputerWithNoConversationShowsTheLastTurnAsPart() {
        val computer = StandInComputer(mapOf(PhoneRequest.`lastTurn`.raw to conversation["lastTurn"]!!))
        inReach(computer)
        // The reach itself reads the conversation for the message area; the sheet's read is the one after the press.
        val before = computer.invokes.size
        compose.onNodeWithTag("last-turn").performClick()
        until { computer.invokes.drop(before).any { it["channel"].text == PhoneRequest.`conversation`.raw } }
        // Such a computer refuses the read, as it refuses any channel it does not know.
        val read = computer.invokes.drop(before).last { it["channel"].text == PhoneRequest.`conversation`.raw }
        computer.frame("t" to "result", "id" to read["id"].whole, "ok" to false,
            "error" to mapOf("message" to "Rejected ${PhoneRequest.`conversation`.raw}: unknown channel"))
        until { compose.onAllNodesWithTag("conversation-partial").fetchSemanticsNodes().isNotEmpty() }
        compose.onNodeWithText(PhoneMessages.`shellConversationPartial`()).assertIsDisplayed()
        compose.onNode(androidx.compose.ui.test.hasText(conversation["lastTurn"]["you"].text!!) and
            androidx.compose.ui.test.hasAnyAncestor(androidx.compose.ui.test.hasTestTag("conversation-scroll"))).assertExists()
    }

    /**
     * INF-11898: a message that sent only a picture reads the same picture words on the strip as in its Conversation
     * bubble, as on the iPhone (`PhoneJourney+TalkCompose`, `verifyLongReplyReading`). The rounds are the journeys' own
     * reply-reading fixture as the core reads it back; its picture keeps no copy, so the Conversation draws the bubble and
     * no picture row. "A picture" is the catalog's English `phoneComposerPictureOnly`.
     */
    @Test fun aPictureOnlyMessageReadsItsPictureWordsOnTheStripAndInTheConversation() {
        val reading = PhoneJson.parse(javaClass.classLoader!!.getResource("fixtures/PhoneReplyReading.generated.json")!!.readText())
        val computer = StandInComputer(mapOf(
            PhoneRequest.`lastTurn`.raw to reading["lastTurn"]!!, PhoneRequest.`conversation`.raw to reading["page"]!!,
        ))
        inReach(computer)
        until { compose.onAllNodesWithText(reading["lastTurn"]["reply"]["text"].text!!).fetchSemanticsNodes().isNotEmpty() }
        picture("home-message-box-picture-only")
        compose.onNodeWithTag("last-turn-you", useUnmergedTree = true).assertTextEquals("A picture")
        compose.onNodeWithTag("last-turn").performClick()
        val round = "conversation-round-${reading["page"]["rounds"].list.first()["id"].text}"
        until { computer.answer(); compose.onAllNodesWithTag(round).fetchSemanticsNodes().isNotEmpty() }
        picture("conversation-picture-only")
        compose.onNode(hasTestTag("conversation-you") and hasAnyAncestor(hasTestTag(round))).assertTextEquals("A picture")
    }

    /**
     * INF-13078: a card the captain answers while the Conversation is open shows there, as on the iPhone, whose sheet
     * reads again each time the message area takes a newest page unlike the one it showed. The computer answers each
     * read with the recording's own readings on each side of the captain's Got it on a note: the strip's two rounds for
     * the message area's read, the page of 30 for the sheet's.
     */
    @Test fun aCardAnsweredWhileTheConversationIsOpenShowsThere() {
        val before = conversation["notePressed"]["before"]!!
        val after = conversation["notePressed"]["after"]!!
        val computer = StandInComputer(mapOf(
            PhoneRequest.`lastTurn`.raw to before["lastTurn"]!!, PhoneRequest.`conversation`.raw to before["strip"]!!,
        ))
        val session = inReach(computer, cards = before["cards"]!!)
        val shownBefore = before["strip"]["rounds"].list.map { it["id"].text }
        until { computer.answer(before["cards"]!!); session.stripRounds.value.map { it.id } == shownBefore }
        // From here each conversation read is answered by hand, as the computer on its side of the press answers it.
        val handled = computer.invokes.size
        var answered = 0
        fun answerReads(side: JsonElement) {
            val reads = computer.invokes.drop(handled).filter { it["channel"].text == PhoneRequest.`conversation`.raw }
            for (read in reads.drop(answered)) {
                val reading = if (read["args"].list[0]["limit"].whole == PhoneConversation.roundsAtRest) side["strip"] else side["page"]
                computer.frame("t" to "result", "id" to read["id"].whole, "ok" to true, "value" to reading)
            }
            answered = reads.size
        }

        compose.onNodeWithTag("last-turn").performClick()
        val oldest = before["page"]["rounds"].list.last()["id"].text
        until { answerReads(before); compose.onAllNodesWithTag("conversation-round-$oldest").fetchSemanticsNodes().isNotEmpty() }
        // The press is the newest round once it is made.
        val press = after["page"]["rounds"].list.first()["id"].text
        compose.onNodeWithTag("conversation-round-$press").assertDoesNotExist()

        // The captain presses Got it on the computer: the note leaves the cards, and the message area reads its page.
        computer.frame("t" to "push", "seq" to 1, "channel" to "inf:cards", "payload" to after["cards"])
        until { answerReads(after); compose.onAllNodesWithTag("conversation-round-$press").fetchSemanticsNodes().isNotEmpty() }
        val inRound = hasAnyAncestor(hasTestTag("conversation-round-$press"))
        compose.onNode(hasText("Usage this week") and inRound).assertIsDisplayed()
        compose.onNode(hasText(PhoneMessages.`shellConversationChose`("Got it")) and inRound).assertIsDisplayed()
        picture("conversation-card-answered")
    }

    @Test fun settingsOffersTheComputerAppearanceAndVersion() {
        inReach(StandInComputer(), appearance = PhoneAppearance(PreferencesSaved(context)))
        compose.onNodeWithTag("settings-button").performClick()
        compose.onNodeWithTag("settings-sheet").assertIsDisplayed()
        compose.onNodeWithTag("settings-computer").assertIsDisplayed()
        compose.onNodeWithTag("settings-version").assertExists()
        picture("settings")
        compose.onNodeWithTag("settings-appearance").performClick()
        compose.onNodeWithTag("phone-theme").assertExists()
        picture("settings-appearance")
    }

    /**
     * docs/android.md, "Google in Settings" and "Updating the computer": Settings names the computer's Google sign-in
     * under Integrations, General shows the computer's own update, and the line under the message box says what the
     * update waits on, with Update later.
     */
    @Test fun settingsShowsTheComputersGoogleSignInAndItsUpdate() {
        val computer = StandInComputer(mapOf(
            PhoneRequest.`integrations`.raw to PhoneJson.parse(
                """{"integrations":[{"id":"int-google","kind":"google","account":"ada@example.com","health":"ok","client":{"kept":true,"withoutDrive":true}}],"addable":[]}""",
            ),
            // The computer's answer, as src/shared/homeUpdate.ts shapes it, while it saves work before the restart.
            PhoneRequest.`homeUpdate`.raw to PhoneJson.parse(
                """{"version":"0.7.2-alpha.585","channel":"alpha","offered":"0.7.2-alpha.590","step":"saving","waitingFor":["Fix the footer"],"stops":{"tasks":["Fix the footer"],"jobs":0},"problem":null}""",
            ),
        ))
        inReach(computer, changes = listOf(PhoneContract.homeUpdate))
        until { computer.answer(); compose.onAllNodesWithTag("home-update-line").fetchSemanticsNodes().isNotEmpty() }
        compose.onNodeWithTag("home-update-line").assertTextEquals("Saving work on Studio. Waiting for Fix the footer to finish what is running.")
        compose.onNodeWithTag("home-update-later").assertIsDisplayed()
        picture("home-update-line")

        compose.onNodeWithTag("settings-button").performClick()
        until { computer.answer(); compose.onAllNodesWithText("Google: ada@example.com").fetchSemanticsNodes().isNotEmpty() }
        compose.onNodeWithTag("settings-sheet").performScrollToNode(hasTestTag("home-update-status"))
        compose.onNodeWithTag("home-update-status").assertTextEquals("Saving work on Studio. Waiting for Fix the footer to finish what is running.")
        picture("settings-integrations-and-update")

        compose.onNodeWithTag("settings-sheet").performScrollToNode(hasTestTag("settings-integrations"))
        compose.onNodeWithTag("settings-integrations").performClick()
        until { computer.answer(); compose.onAllNodesWithTag("google-account").fetchSemanticsNodes().isNotEmpty() }
        compose.onNode(hasText("ada@example.com", substring = true) and hasTestTag("google-account")).assertIsDisplayed()
        compose.onNodeWithTag("google-client-state").assertTextEquals("Drive, Docs and Sheets not added")
        picture("settings-google")
    }

    /**
     * INF-13058: Google Play's Privacy policy declaration asks for a link to the policy within the app, and the iPhone's
     * General ends with one (docs/ios.md, "Settings"). Android's General ends with Privacy policy too, under the computer's
     * update; Tab reaches it from the keyboard (docs/keyboard.md, "A new feature") and Enter opens the published policy in
     * the phone's browser.
     */
    @Test fun settingsGeneralEndsWithThePrivacyPolicy() {
        val computer = StandInComputer(mapOf(
            // The computer's answer, as src/shared/homeUpdate.ts shapes it, while it saves work before the restart.
            PhoneRequest.`homeUpdate`.raw to PhoneJson.parse(
                """{"version":"0.7.2-alpha.585","channel":"alpha","offered":"0.7.2-alpha.590","step":"saving","waitingFor":["Fix the footer"],"stops":{"tasks":["Fix the footer"],"jobs":0},"problem":null}""",
            ),
        ))
        inReach(computer, changes = listOf(PhoneContract.homeUpdate))
        compose.onNodeWithTag("settings-button").performClick()
        val later = hasTestTag("home-update-later") and hasAnyAncestor(hasTestTag("settings-sheet"))
        until { computer.answer(); compose.onAllNodes(later).fetchSemanticsNodes().isNotEmpty() }
        compose.onNodeWithTag("settings-sheet").performScrollToNode(hasTestTag("privacy-policy"))
        val link = compose.onNodeWithTag("privacy-policy").assertIsDisplayed().assertTextEquals("Privacy policy")
        assertTrue(
            "Privacy policy sits under the computer's update",
            link.fetchSemanticsNode().boundsInRoot.top >= compose.onNode(later).fetchSemanticsNode().boundsInRoot.bottom,
        )
        picture("settings-privacy-policy")

        val window = org.robolectric.shadows.ShadowDialog.getLatestDialog().window!!.decorView
        fun focused() = link.fetchSemanticsNode().config.getOrNull(SemanticsProperties.Focused) == true
        leaveTouchMode(window)
        repeat(20) { if (!focused()) press(window, android.view.KeyEvent.KEYCODE_TAB) }
        link.assertIsFocused()
        press(window, android.view.KeyEvent.KEYCODE_ENTER)
        val opened = org.robolectric.Shadows.shadowOf(context).nextStartedActivity
        assertEquals(android.content.Intent.ACTION_VIEW, opened?.action)
        // src/shared/sitePages.ts, PRIVACY_POLICY_PAGE.
        assertEquals("https://getinfinitary.com/privacy/", opened?.dataString)
    }

    /** docs/keyboard.md, "A new feature": Ctrl+2 opens Tasks, Ctrl+1 returns Home, and Ctrl+Enter sends the message box. */
    @OptIn(androidx.compose.ui.test.ExperimentalTestApi::class)
    @Test fun theKeyboardMovesBetweenTabsAndSendsTheMessage() {
        val several = reading("several projects")
        val computer = StandInComputer(mapOf(PhoneRequest.`board`.raw to several["board"]!!))
        inReach(computer)
        compose.onNodeWithTag("message-input").performTextInput("Check the tide table")
        compose.onNodeWithTag("message-input").performKeyInput { withKeyDown(Key.CtrlLeft) { pressKey(Key.Two) } }
        compose.onNodeWithTag("tasks-pane").assertIsDisplayed()
        compose.onRoot().performKeyInput { withKeyDown(Key.CtrlLeft) { pressKey(Key.One) } }
        val before = computer.invokes.size
        // The words typed before Tasks opened are still in the box; a press puts the keyboard back in it.
        compose.onNodeWithTag("message-input").assertTextEquals("Check the tide table").performClick()
        compose.onNodeWithTag("message-input").performKeyInput { withKeyDown(Key.CtrlLeft) { pressKey(Key.Enter) } }
        until { computer.invokes.drop(before).any { it["channel"].text == PhoneRequest.`converse`.raw } }
        assertEquals("Check the tide table", computer.invokes.drop(before).last { it["channel"].text == PhoneRequest.`converse`.raw }["args"].list[0]["text"].text)
    }

    /**
     * INF-11900, docs/android.md's keyboard table: Ctrl+Shift+] shows the next card on Home's stage and Ctrl+Shift+[ the
     * previous one, going round past either end as the desktop's ⇧⌘] and ⇧⌘[ do (docs/keyboard.md); Meta works in place
     * of Ctrl, and a held chord turns one card, as the desktop's never repeat. The chords come through the window, as a
     * hardware keyboard's do.
     */
    @Test fun ctrlShiftBracketsPageHomesStageRoundEitherEnd() {
        val three = listOf("card-1", "card-5", "card-fm").map { id -> projectFocus["cards"].list.single { it["id"].text == id } }
        inReach(StandInComputer(), cards = JsonArray(three))
        val window = (compose as androidx.compose.ui.test.junit4.AndroidComposeTestRule<*, *>).activity.window.decorView
        val ctrl = android.view.KeyEvent.META_CTRL_ON or android.view.KeyEvent.META_CTRL_LEFT_ON
        fun chord(code: Int, command: Int = ctrl, repeats: Int = 0) {
            val meta = command or android.view.KeyEvent.META_SHIFT_ON or android.view.KeyEvent.META_SHIFT_LEFT_ON
            val at = android.os.SystemClock.uptimeMillis()
            compose.runOnUiThread {
                for (repeat in 0..repeats) window.dispatchKeyEvent(android.view.KeyEvent(at, at, android.view.KeyEvent.ACTION_DOWN, code, repeat, meta))
                window.dispatchKeyEvent(android.view.KeyEvent(at, at, android.view.KeyEvent.ACTION_UP, code, 0, meta))
            }
            compose.waitForIdle()
        }
        fun shows(position: Int) =
            compose.onNodeWithText(PhoneMessages.`phoneCardsPagerPosition`(`position` = "$position", `total` = "3")).assertIsDisplayed()
        shows(1)
        chord(android.view.KeyEvent.KEYCODE_LEFT_BRACKET)
        // Taken before the check, so a build without the chords pictures the stage they left unturned.
        picture("home-pager-keys")
        shows(3)
        chord(android.view.KeyEvent.KEYCODE_RIGHT_BRACKET)
        shows(1)
        chord(android.view.KeyEvent.KEYCODE_RIGHT_BRACKET, repeats = 2)
        shows(2)
        chord(android.view.KeyEvent.KEYCODE_RIGHT_BRACKET, command = android.view.KeyEvent.META_META_ON or android.view.KeyEvent.META_META_LEFT_ON)
        shows(3)
    }

    /*
     * INF-13064: on a wide window, a message sent from Home while a task's record shows in the sidebar names the task the
     * record shows as `taskId`, and no card, as the iPhone's `testMessageContextFollowsTheShownEntry` reads its message
     * context; once the record closes, the card on Home is named again. Each test sends once: the box holds its next
     * message until the computer's last turn moves past the first.
     */

    /** The several-projects board with Tasks open in the sidebar and the record of a task that is part of another. */
    private fun recordBesideHome(): Triple<StandInComputer, JsonElement, JsonElement> {
        val board = reading("several projects")["board"]!!
        val task = board["tasks"].list.first { it["parentId"].text != null && it["waitingCardId"].text == null }
        val computer = StandInComputer(mapOf(PhoneRequest.`board`.raw to board))
        inReach(computer)
        openSide("tab-tasks")
        compose.onNodeWithTag("tasks-list").performScrollToNode(hasTestTag("task-${task["id"].text}"))
        compose.onNodeWithTag("task-${task["id"].text}").performClick()
        compose.onNodeWithTag("task-record-title").assertTextEquals(task["title"].text!!)
        return Triple(computer, board, task)
    }

    /** The hint fields of the message Home's box sends with `words`. */
    private fun hintSent(computer: StandInComputer, words: String): Map<String, String?> {
        val before = computer.invokes.size
        compose.onNodeWithTag("message-input").performTextInput(words)
        compose.onNodeWithTag("send-button").performClick()
        until { computer.invokes.drop(before).any { it["channel"].text == PhoneRequest.`converse`.raw } }
        val sent = computer.invokes.drop(before).last { it["channel"].text == PhoneRequest.`converse`.raw }["args"].list[0]
        assertEquals(words, sent["text"].text)
        return listOf("taskId", "visibleCardId", "pastCardId").filter { sent[it] != null }.associateWith { sent[it].text }
    }

    @Test @Config(qualifiers = WIDE) fun aMessageBesideAnOpenRecordNamesItsTask() {
        val (computer, _, task) = recordBesideHome()
        assertEquals(mapOf("taskId" to task["id"].text), hintSent(computer, "What is this one waiting on?"))
    }

    @Test @Config(qualifiers = WIDE) fun aMessageBesideARecordARelatedKeyMovedNamesThatTask() {
        val (computer, board, task) = recordBesideHome()
        val parent = board["tasks"].list.single { it["id"].text == task["parentId"].text }
        compose.onNodeWithTag("task-record-key-${parent["key"].text}").performClick()
        compose.onNodeWithTag("task-record-title").assertTextEquals(parent["title"].text!!)
        assertEquals(mapOf("taskId" to parent["id"].text), hintSent(computer, "How far along is the whole of it?"))
    }

    @Test @Config(qualifiers = WIDE) fun aMessageAfterTheRecordClosesNamesTheCardOnHome() {
        val (computer, _, _) = recordBesideHome()
        compose.onNodeWithTag("record-back").performClick()
        compose.onNodeWithTag("task-record").assertDoesNotExist()
        // The Home fixture's first card leads the row (homeShowsTheComputersCardsOnTheStage reads its title there).
        assertEquals(mapOf("visibleCardId" to "c-chart"), hintSent(computer, "Chart it after the survey"))
    }

    /*
     * The approved plan's pictures (INF-10335): each new screen in dark, Arabic, 200% text and a wide tablet beside the
     * light compact pictures above. Each walk asserts the view it pictures is on screen, so a look that loses the view,
     * such as a wide window without the sidebar's tabs, fails rather than picturing something else.
     */

    /** Opens Tasks or Activity: the strip's tab on a compact window, the sidebar's picker on a wide one. */
    private fun openSide(tab: String) {
        val strip = compose.onAllNodesWithTag(tab).fetchSemanticsNodes().isNotEmpty()
        compose.onNodeWithTag(if (strip) tab else "sidebar-$tab").performClick()
    }

    /** Tasks, a search, and the record of a row the search keeps. */
    private fun pictureTasksSearchAndRecord(look: String, dark: Boolean = false) {
        val all = reading("several projects")
        val search = reading("a search")
        val board = all["board"]!!
        val task = board["tasks"].list.first {
            it["key"].text in keys(search) && it["waitingCardId"].text == null && it["parentId"].text == null
        }
        inReach(StandInComputer(mapOf(PhoneRequest.`board`.raw to board, PhoneRequest.`detail`.raw to task)), dark = dark)
        openSide("tab-tasks")
        compose.onNodeWithTag("task-${idOf(board, keys(all).first())}").assertIsDisplayed()
        picture("tasks-$look")
        compose.onNodeWithTag("tasks-search-open").performClick()
        compose.onNodeWithTag("tasks-search").performTextInput(search["query"].text!!)
        compose.onNodeWithTag("task-${task["id"].text}").assertIsDisplayed()
        picture("tasks-search-$look")
        compose.onNodeWithTag("task-${task["id"].text}").performClick()
        compose.onNodeWithTag("task-record-title").assertTextEquals(task["title"].text!!)
        picture("task-record-$look")
    }

    /** Activity narrowed to one project by the filter. */
    private fun pictureActivity(look: String, dark: Boolean = false) {
        val focused = projectFocus["kept"].list.single { it["focus"].text == "p-inf" }
        inReach(StandInComputer(mapOf(PhoneRequest.`board`.raw to projectFocus["board"]!!, PhoneContract.feed to projectFocus["lines"]!!)), dark = dark)
        openSide("tab-activity")
        compose.onNodeWithTag("project-filter").performClick()
        compose.onNodeWithTag("filter-p-inf").performClick()
        until { compose.onAllNodesWithTag("focus-row").fetchSemanticsNodes().isNotEmpty() }
        compose.onNodeWithText(focused["lines"].list.first().text!!).assertIsDisplayed()
        picture("activity-focused-$look")
    }

    /**
     * Home's message box over a card, with the newest round alone; then, with the stage emptied, its last two rounds, a
     * message and a card round; then the conversation sheet they open.
     */
    private fun pictureMessageBoxAndConversation(look: String, dark: Boolean = false) {
        val page = conversation["pages"].list[0]
        val computer = StandInComputer(mapOf(
            PhoneRequest.`lastTurn`.raw to conversation["lastTurn"]!!, PhoneRequest.`conversation`.raw to page,
        ))
        val session = inReach(computer, dark = dark)
        until { computer.answer(); session.stripRounds.value.getOrNull(1)?.card != null }
        compose.onNodeWithText(conversation["lastTurn"]["you"].text!!).assertIsDisplayed()
        picture("home-message-box-$look")
        computer.frame("t" to "push", "seq" to 1, "channel" to "inf:cards", "payload" to JsonArray(emptyList()))
        until {
            computer.answer(JsonArray(emptyList()))
            compose.onAllNodesWithTag("last-turn-older-card", useUnmergedTree = true).fetchSemanticsNodes().isNotEmpty()
        }
        picture("home-message-box-no-card-$look")
        compose.onNodeWithTag("last-turn").performClick()
        val oldest = page["rounds"].list.last()
        until { computer.answer(); compose.onAllNodesWithTag("conversation-round-${oldest["id"].text}").fetchSemanticsNodes().isNotEmpty() }
        compose.onNodeWithTag("conversation-sheet").assertIsDisplayed()
        picture("conversation-$look")
    }

    /** Settings, then its Appearance page. */
    private fun pictureSettings(look: String, dark: Boolean = false) {
        inReach(StandInComputer(), dark = dark, appearance = PhoneAppearance(PreferencesSaved(context)))
        compose.onNodeWithTag("settings-button").performClick()
        compose.onNodeWithTag("settings-computer").assertIsDisplayed()
        picture("settings-$look")
        compose.onNodeWithTag("settings-appearance").performClick()
        compose.onNodeWithTag("phone-theme").assertExists()
        picture("settings-appearance-$look")
    }

    @Test @Config(qualifiers = "+night") fun tasksInDark() = pictureTasksSearchAndRecord("dark", dark = true)
    @Test @Config(qualifiers = "+ar") fun tasksInArabic() = pictureTasksSearchAndRecord("arabic")
    @Test @Config(fontScale = 2.0f) fun tasksAtTwiceTheTextSize() = pictureTasksSearchAndRecord("text-200")
    @Test @Config(qualifiers = WIDE) fun tasksOnAWideTablet() = pictureTasksSearchAndRecord("wide")

    @Test @Config(qualifiers = "+night") fun activityInDark() = pictureActivity("dark", dark = true)
    @Test @Config(qualifiers = "+ar") fun activityInArabic() = pictureActivity("arabic")
    @Test @Config(fontScale = 2.0f) fun activityAtTwiceTheTextSize() = pictureActivity("text-200")
    @Test @Config(qualifiers = WIDE) fun activityOnAWideTablet() = pictureActivity("wide")

    @Test @Config(qualifiers = "+night") fun messageBoxInDark() = pictureMessageBoxAndConversation("dark", dark = true)
    @Test @Config(qualifiers = "+ar") fun messageBoxInArabic() = pictureMessageBoxAndConversation("arabic")
    @Test @Config(fontScale = 2.0f) fun messageBoxAtTwiceTheTextSize() = pictureMessageBoxAndConversation("text-200")
    @Test @Config(qualifiers = WIDE) fun messageBoxOnAWideTablet() = pictureMessageBoxAndConversation("wide")

    /** A second computer kept beside the shown one, as a phone that joined two keeps them. */
    private val laptop = JoinedMac(listOf("10.0.0.4:47623"), "b".repeat(43), "phone-2", "Laptop")

    private fun keepTwo() = JoinedStore(context.noBackupFilesDir).write(PhoneKeptMacs(mac, listOf(laptop)))

    /** Your computer with two computers kept: the shown one with Leave, the other with its look under way, and Add another. */
    private fun pictureYourComputer(look: String, dark: Boolean = false) {
        keepTwo()
        inReach(StandInComputer(), dark = dark, appearance = PhoneAppearance(PreferencesSaved(context)))
        compose.onNodeWithTag("settings-button").performClick()
        compose.onNodeWithTag("settings-computer").performClick()
        compose.onNodeWithTag("kept-computer").assertIsDisplayed()
        compose.onNodeWithTag("add-computer").assertIsDisplayed()
        picture("your-computer-$look")
    }

    @Test fun yourComputerLight() = pictureYourComputer("light")
    @Test @Config(qualifiers = "+night") fun yourComputerDark() = pictureYourComputer("dark", dark = true)
    @Test @Config(fontScale = 2.0f) fun yourComputerAtTwiceTheTextSize() = pictureYourComputer("text-200")

    /** Add another computer: the first screen's ways in under its own title, with Cancel and no sample. */
    @Test fun addAnotherComputer() {
        keepTwo()
        val home = PhoneHome(context, scope, "1.0.0")
        home.addAnother()
        compose.setContent { PhoneLook(dark = false) { JoinScreen(home) } }
        compose.onNodeWithTag("join-cancel").assertIsDisplayed()
        compose.onNodeWithTag("open-sample").assertDoesNotExist()
        picture("add-another")
    }

    @Test @Config(qualifiers = "+night") fun settingsInDark() = pictureSettings("dark", dark = true)
    @Test @Config(qualifiers = "+ar") fun settingsInArabic() = pictureSettings("arabic")
    @Test @Config(fontScale = 2.0f) fun settingsAtTwiceTheTextSize() = pictureSettings("text-200")
    @Test @Config(qualifiers = WIDE) fun settingsOnAWideTablet() = pictureSettings("wide")

    /**
     * INF-11905: Appearance's Language row names the language the app speaks in that language's own name, as the
     * iPhone's Language row does, beside its way to Android's language page.
     */
    private fun languageRowNames(name: String, look: String) {
        inReach(StandInComputer(), appearance = PhoneAppearance(PreferencesSaved(context)))
        compose.onNodeWithTag("settings-button").performClick()
        compose.onNodeWithTag("settings-appearance").performClick()
        compose.onNodeWithTag("settings-sheet").performScrollToNode(hasTestTag("settings-language"))
        picture("settings-language-$look")
        compose.onNodeWithTag("settings-language").assertTextContains(name)
        compose.onNodeWithTag("settings-language").assertTextContains(PhoneMessages.`phoneSettingsLanguageOpen`())
    }

    @Test fun languageRowInEnglish() = languageRowNames("English", "english")
    @Test @Config(qualifiers = "+ar") fun languageRowInArabic() = languageRowNames("العربية", "arabic")
    @Test @Config(qualifiers = "+ja") fun languageRowInJapanese() = languageRowNames("日本語", "japanese")

    /** A phone language the catalog lacks, such as Swahili, leaves the app speaking English, and the row says so. */
    @Test @Config(qualifiers = "+sw") fun languageRowForALanguageTheCatalogLacks() = languageRowNames("English", "swahili")
}

// A tablet held sideways, as the pictures' own Wide look (pictures/PictureVariant.kt) draws it.
private const val WIDE = "w1280dp-h800dp-xhdpi"
