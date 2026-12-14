package com.getinfinitary.app

import androidx.activity.compose.BackHandler
import androidx.activity.compose.LocalActivity
import androidx.activity.compose.PredictiveBackHandler
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.gestures.detectDragGestures
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.isImeVisible
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawingPadding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.input.setTextAndPlaceCursorAtEnd
import androidx.compose.material3.ButtonGroupDefaults
import androidx.compose.material3.ExperimentalMaterial3ExpressiveApi
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.SegmentedButton
import androidx.compose.material3.SegmentedButtonDefaults
import androidx.compose.material3.SingleChoiceSegmentedButtonRow
import androidx.compose.material3.Text
import androidx.compose.material3.ToggleButton
import androidx.compose.material3.ToggleButtonDefaults
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.SideEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableStateMapOf
import androidx.compose.runtime.mutableLongStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.produceState
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.saveable.rememberSaveableStateHolder
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import androidx.core.view.WindowInsetsControllerCompat
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.compose.LifecycleEventEffect
import androidx.compose.foundation.focusable
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.input.key.Key
import androidx.compose.ui.input.key.KeyEventType
import androidx.compose.ui.input.key.isAltPressed
import androidx.compose.ui.input.key.isCtrlPressed
import androidx.compose.ui.input.key.isMetaPressed
import androidx.compose.ui.input.key.isShiftPressed
import androidx.compose.ui.input.key.key
import androidx.compose.ui.input.key.onPreviewKeyEvent
import androidx.compose.ui.input.key.type
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.layout.onSizeChanged
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.IntOffset
import androidx.compose.ui.unit.dp
import androidx.compose.ui.zIndex
import com.getinfinitary.kit.PhoneMessageHint
import com.getinfinitary.kit.PhoneCard
import com.getinfinitary.kit.PhoneMessages
import com.getinfinitary.kit.PhoneNotice
import com.getinfinitary.kit.PhoneOwnThemes
import com.getinfinitary.kit.PhoneReach
import com.getinfinitary.kit.PhoneRequest
import com.getinfinitary.kit.PhoneSecrets
import com.getinfinitary.kit.PhoneSession
import androidx.compose.runtime.DisposableEffect
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.semantics.testTagsAsResourceId
import com.getinfinitary.app.scene.CharacterReactions
import com.getinfinitary.app.scene.CrewSceneHost
import com.getinfinitary.app.scene.SceneRenderer
import com.getinfinitary.app.scene.SceneSurface
import dev.chrisbanes.haze.HazeState
import dev.chrisbanes.haze.hazeSource
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.withContext
import kotlin.math.abs
import kotlin.math.min
import kotlin.math.roundToInt

/**
 * The workspace's tabs, in the strip's order; Ctrl or Meta with 1 to 4 reaches each from a keyboard. Panels shows only
 * while the computer has panels to draw (`PanelsModel.available`).
 */
enum class PhoneTab(val tag: String, val key: Key) {
    Home("tab-home", Key.One), Tasks("tab-tasks", Key.Two), Activity("tab-activity", Key.Three), Panels("tab-panels", Key.Four);

    val title: String
        get() = when (this) {
            Home -> PhoneMessages.`phoneTabHome`()
            Tasks -> PhoneMessages.`phoneTabTasks`()
            Activity -> PhoneMessages.`phoneTabActivity`()
            Panels -> PhoneMessages.`phoneTabPanels`()
        }

    val icon: ImageVector
        get() = when (this) {
            Home -> PhoneIcons.home
            Tasks -> PhoneIcons.tasks
            Activity -> PhoneIcons.activity
            Panels -> PhoneIcons.panels
        }
}

/** The sheet over the workspace, one at a time. */
enum class PhoneSheet { None, Settings, Computer, Filter, Conversation }

/**
 * The joined computer's workspace, the iPhone's `PhoneWorkspace`: Home, Tasks and Activity under one floating top bar.
 * A compact window shows one tab at a time, picked in the bar's strip; a wide one (`PhoneLayout.wide`) keeps Tasks or
 * Activity in a sidebar beside Home. The reach line and the project's focus row sit under the bar on every tab, and the
 * change notice floats under it; on a compact window's Tasks and Activity a new card's notice floats at the top of the
 * list. A task's record opens over the list it was opened from, and back closes it first.
 */
@OptIn(ExperimentalMaterial3ExpressiveApi::class, ExperimentalLayoutApi::class)
@Composable
fun PhoneWorkspace(
    home: PhoneHome,
    session: PhoneSession,
    appearance: PhoneAppearance?,
    scene: CrewSceneHost = LocalContext.current.let { context -> remember(session) { CrewSceneHost(context, session) } },
) {
    val palette = LocalPalette.current
    val reach by session.reach.collectAsState()
    val overTailscale by session.overTailscale.collectAsState()
    val cards by session.cards.collectAsState()
    val notice by session.changeNotice.collectAsState()
    val arrival by session.notice.collectAsState()
    val density = LocalDensity.current
    // The reach line's and the focus row's height under the bar, which the new card's notice sits below.
    var underBar by remember { mutableStateOf(0.dp) }
    val haze = remember { HazeState() }
    // A card's sound clip pauses when the captain leaves the app, as on the iPhone; their next press plays it on.
    LifecycleEventEffect(Lifecycle.Event.ON_STOP) { CardSound.pause() }
    val bodies = remember { mutableStateMapOf<String, Int>() }
    // Home's card bodies wait here while another tab shows, so each card comes back with what it drew, as on the iPhone.
    val keeper = remember(session) { CardBodyKeeper() }
    DisposableEffect(keeper) { onDispose { keeper.close() } }
    val typing = remember { CardTyping() }
    val fieldPhotos = remember(session) { CardFieldPhotos() }
    LaunchedEffect(cards) { fieldPhotos.keepOnly(cards.filterNot { it.isPast }.mapTo(mutableSetOf()) { it.id }) }
    val largest by produceState(PhoneGpu.PROMISED_TEXTURE) { value = withContext(Dispatchers.Default) { PhoneGpu.largestTexture } }
    DisposableEffect(scene) { onDispose { scene.release() } }
    val google = remember(session) { home.google(session) }
    var tab by rememberSaveable { mutableStateOf(PhoneTab.Home) }
    var rail by rememberSaveable { mutableStateOf(PhoneTab.Tasks) }
    var record by rememberSaveable { mutableStateOf<String?>(null) }
    // A record a crewmate's summary opened on a compact window's Home: it covers the window, as the iPhone's sheet over
    // the scene does, and closing it goes back to the scene. A wide window opens it in the sidebar instead.
    var sceneRecord by rememberSaveable { mutableStateOf<String?>(null) }
    // The task whose record is on screen, which a related key may have moved from `record`; null while no record shows.
    // Only a send reads it, so a record opening or closing recomposes nothing here.
    var recordTask by remember { mutableStateOf<String?>(null) }
    var sheet by rememberSaveable { mutableStateOf(PhoneSheet.None) }
    // The Settings page a panel's pointing opened Settings at.
    var settingsAt by remember { mutableStateOf<String?>(null) }
    // Whether the window is wide, as the layout below last measured it: on a compact phone a record stays set while
    // Home is shown, and Back or Escape there must not close a record nobody can see.
    var wideWindow by remember { mutableStateOf(false) }
    // Compose hands key events only to a focused node and its ancestors, and focuses nothing once the focused node
    // leaves: when the focused field leaves with its tab or record, or any focused control leaves, such as the Tasks
    // search's field on Close search or Escape, the workspace itself takes focus so its shortcuts keep working. An open
    // record takes focus itself, inside the workspace, so its own keys (Ctrl+C, Escape) and the workspace's both reach it.
    val keys = remember { FocusRequester() }
    var holdsFocus by remember { mutableStateOf(false) }
    // Filter opened from the keys starts on its checked row, for the arrows to move from; opened by a tap it does not.
    var filterFromKeys by remember { mutableStateOf(false) }
    fun openFilter(fromKeys: Boolean) { filterFromKeys = fromKeys; sheet = PhoneSheet.Filter }
    val draft = rememberMessageDraft()
    val pagerKeys = remember { PagerKeys() }
    // A press of the find key asks the list to open its search and take focus, even when Tasks is already shown; the list
    // answers the ask once, so Tasks shown again later does not open a search closed since.
    var findAsked by remember { mutableStateOf(false) }
    // Tasks keeps its open groups, search, tag and place while a record or another tab takes its place, as the iPhone's
    // list does under its record: leaving the layout would otherwise drop what it remembers.
    val panes = rememberSaveableStateHolder()
    val focus = rememberProjectFocus(session)
    // The message area's rounds are read for the project focus, as the iPhone's `conversationFocus`: a computer that
    // keeps no board names no project to read for, so the read takes every project's rounds.
    val conversationFocus = if (focus.board == null) null else focus.focus
    LaunchedEffect(session, conversationFocus) { session.focusConversation(conversationFocus) }
    val mac by session.mac.collectAsState()
    val worksOwnThemes by session.homeWorksOwnThemes.collectAsState()
    // The person's own themes, worked out on the computer, are read each time it comes into reach, as the iPhone does.
    LaunchedEffect(reach, worksOwnThemes, mac.pin) {
        if (appearance == null || !worksOwnThemes || reach != PhoneReach.InReach) return@LaunchedEffect
        attempt { session.read(PhoneRequest.`ownThemes`.raw) }
            .onSuccess { appearance.heard(PhoneOwnThemes.answer(it), mac.pin) }
    }
    val context = LocalContext.current
    val panels = remember(session) { PanelsModel(session, context) }
    DisposableEffect(panels) { onDispose { panels.release() } }
    // The captain's glass answer: frost while the scene keeps Full or Light, the solid panel at Lean.
    val frosted = rememberFrost() && PhoneGpu.bodiesFit(bodies.values + panels.pageHeights.map { (it * density.density).toInt() }, largest) && scene.kept.value.frosts
    val servesPanels by session.servesPanels.collectAsState()
    LaunchedEffect(panels, servesPanels) { panels.run() }
    SideEffect { panels.focus = focus.focus }
    // The panels' own cards sit after the computer's cards; the project filter leaves them be, as the desktop's stack does.
    val stage = focus.cards(onStage(cards)) + panels.stackCards
    val stageIds = stage.map { it.id }
    SideEffect { keeper.onStage(stage) }
    val lastStage = remember(session) { arrayOf(stageIds) }
    LaunchedEffect(stageIds) {
        // The last-card fidget: a stage this phone's own presses emptied has the crew scene it uncovers fidget once.
        if (stageIds.isEmpty() && CharacterReactions.clearedByPress(lastStage[0])) CharacterReactions.fidgetOnNextSight()
        lastStage[0] = stageIds
    }
    LaunchedEffect(palette.background) {
        val color = palette.background
        scene.renderer.setBackground(SceneRenderer.SceneBackground(color.red.toDouble(), color.green.toDouble(), color.blue.toDouble()))
    }

    fun openTask(id: String) { record = id }
    // A card shown from a row or a line, or from the computer, is on Home: a compact window turns to it.
    val shownCard by session.shownCard.collectAsState()
    // Each ask turns the window once: a window made again for a new appearance keeps the tab it was on.
    var turnedFor by rememberSaveable { mutableLongStateOf(0L) }
    LaunchedEffect(shownCard) {
        val ask = shownCard ?: return@LaunchedEffect
        if (ask.id != turnedFor) { turnedFor = ask.id; tab = PhoneTab.Home; sceneRecord = null }
    }
    // A closed card the computer opened again stands alone on Home, read-only, until it is hidden, another card is shown or
    // the stage holds it again (the iPhone's `past`). The session reads it before it shows it. Like the tab, each ask is
    // answered once, so a window made again for a new appearance or language keeps the past card, or keeps it hidden.
    val pastCards by session.pastCards.collectAsState()
    var pastId by rememberSaveable { mutableStateOf<String?>(null) }
    var pastFor by rememberSaveable { mutableLongStateOf(0L) }
    LaunchedEffect(shownCard) {
        val ask = shownCard ?: return@LaunchedEffect
        if (ask.id == pastFor) return@LaunchedEffect
        pastFor = ask.id
        pastId = ask.card.takeIf { id -> id !in stageIds && session.pastCards.value.any { it.id == id } }
    }
    LaunchedEffect(stageIds) { pastId?.let { if (it in stageIds) pastId = null } }
    val past = pastId?.let { id -> pastCards.firstOrNull { it.id == id } }
    val homeStage = past?.let(::listOf) ?: stage
    // A panel's pointing, from the captain's own tap in its page (docs/android.md, "Panels").
    panels.onDraft = { words ->
        draft.text.setTextAndPlaceCursorAtEnd(if (draft.text.text.isEmpty()) words else "$words ${draft.text.text}")
        record = null
        sceneRecord = null
        tab = PhoneTab.Home
    }
    panels.onTask = { id -> tab = PhoneTab.Tasks; rail = PhoneTab.Tasks; record = id; sceneRecord = null }
    // Android's Settings has its list, Appearance, Integrations and Devices among the desktop's sections; any other, or a
    // page whose row is hidden, opens nothing.
    val secrets = LocalSecrets.current
    panels.onSettings = { section ->
        when {
            section == "general" -> { settingsAt = null; sheet = PhoneSheet.Settings; true }
            section == "appearance" && appearance != null -> { settingsAt = section; sheet = PhoneSheet.Settings; true }
            section == "integrations" && google?.state?.value?.read == true -> { settingsAt = section; sheet = PhoneSheet.Settings; true }
            section == "devices" && secrets != null && secrets.standing != PhoneSecrets.Standing.Unavailable ->
                { settingsAt = section; sheet = PhoneSheet.Settings; true }
            else -> false
        }
    }
    // Until the panels are read, a window made again on Panels keeps its tab rather than closing it on an empty list.
    val panelsShown = panels.available || (!panels.settled && (tab == PhoneTab.Panels || rail == PhoneTab.Panels))
    val tabs = PhoneTab.entries.filter { it != PhoneTab.Panels || panelsShown }
    // A tab that loses its last panel gives way to Home, and a sidebar to Tasks.
    LaunchedEffect(panelsShown) {
        if (!panelsShown) {
            if (tab == PhoneTab.Panels) tab = PhoneTab.Home
            if (rail == PhoneTab.Panels) rail = PhoneTab.Tasks
        }
    }
    fun find() {
        record = null
        sceneRecord = null
        tab = PhoneTab.Tasks; rail = PhoneTab.Tasks
        findAsked = true
    }

    BoxWithConstraints(
        Modifier.fillMaxSize().semantics { testTagsAsResourceId = true }.onPreviewKeyEvent { event ->
            // Back closes the record on top when the key is let go. The press is kept from the rest of Compose, which would
            // spend it on moving the focus out of the record. Where the window hands Back to the app's back handlers first
            // (Android 16 for this app), the record's own handler takes the release, which reaches here cancelled; closing
            // on the press would take that handler away first, and the release would go to the system, which sends the app
            // to the background.
            if (event.key == Key.Back) {
                val close: () -> Unit = when {
                    sceneRecord != null && !wideWindow && tab == PhoneTab.Home && sheet == PhoneSheet.None -> { { sceneRecord = null } }
                    record != null && (wideWindow || tab != PhoneTab.Home) && sheet == PhoneSheet.None -> { { record = null } }
                    else -> return@onPreviewKeyEvent false
                }
                if (event.type == KeyEventType.KeyUp && !event.nativeKeyEvent.isCanceled) close()
                return@onPreviewKeyEvent true
            }
            if (event.type != KeyEventType.KeyDown) return@onPreviewKeyEvent false
            val command = event.isCtrlPressed || event.isMetaPressed
            when {
                command && !event.isShiftPressed && tabs.any { it.key == event.key } -> {
                    val picked = tabs.first { it.key == event.key }
                    tab = picked
                    if (picked != PhoneTab.Home) rail = picked
                    record = null
                    sceneRecord = null
                    true
                }
                // Ctrl+Shift+C browses the crew while the stage shows it, as Shift-Command-C does on the iPhone.
                command && event.isShiftPressed && event.key == Key.C && sceneRecord == null -> scene.browse()
                command && event.isShiftPressed && event.key == Key.F -> { find(); true }
                command && event.isShiftPressed && event.key == Key.P && focus.offered -> { openFilter(fromKeys = true); true }
                // Ctrl+Shift+] and [ show the next and previous card on Home's stage, as the desktop's ⇧⌘] and ⇧⌘[ do; like
                // theirs, a held chord turns one card. A sheet keeps them from the stage behind it, as on the iPhone.
                command && event.isShiftPressed && (event.key == Key.RightBracket || event.key == Key.LeftBracket) &&
                    sheet == PhoneSheet.None && pagerKeys.turn != null -> {
                    if (event.nativeKeyEvent.repeatCount == 0) pagerKeys.turn?.invoke(if (event.key == Key.RightBracket) 1 else -1)
                    true
                }
                command && event.key == Key.Comma -> { sheet = PhoneSheet.Settings; true }
                command && event.key == Key.I -> { sheet = PhoneSheet.Computer; true }
                command && event.key == Key.J && !event.isAltPressed && (wideWindow || tab == PhoneTab.Home) && sheet == PhoneSheet.None ->
                    CardQuestionKeys.step(back = event.isShiftPressed)
                // Turns the shown card over to its thread or back, while Home shows with nothing over it.
                command && event.key == Key.Backslash && (wideWindow || tab == PhoneTab.Home) && sheet == PhoneSheet.None &&
                    CardTurnKeys.press() -> true
                // Escape closes what is on top: a record; a sheet closes itself. With nothing open it does nothing,
                // so the app is never left by Escape.
                event.key == Key.Escape && sceneRecord != null && !wideWindow && tab == PhoneTab.Home && sheet == PhoneSheet.None -> { sceneRecord = null; true }
                event.key == Key.Escape && record != null && (wideWindow || tab != PhoneTab.Home) && sheet == PhoneSheet.None -> { record = null; true }
                else -> false
            }
        }.onFocusChanged { holdsFocus = it.hasFocus }.focusRequester(keys).focusable(),
    ) {
        val wide = PhoneLayout.wide(maxWidth.value.toInt(), maxHeight.value.toInt())
        val shown = if (wide) PhoneTab.Home else tab
        // A phone on its side leaves Home about two lines above the keyboard, so while the keyboard is up there the bar,
        // and the reach line and the focus row under it, step aside for the field and come back as it closes.
        val onItsSide = maxHeight < PhoneLayout.REGULAR_HEIGHT.dp
        val barAside = onItsSide && shown == PhoneTab.Home && WindowInsets.isImeVisible
        // The status bar steps aside with it, as an iPhone on its side shows none, which leaves a three-line reply room
        // above the keyboard; a swipe from the screen's edge shows it for a moment.
        val activity = LocalActivity.current
        DisposableEffect(barAside, activity) {
            val bars = activity?.window?.takeIf { barAside }?.let { WindowCompat.getInsetsController(it, it.decorView) }
            bars?.systemBarsBehavior = WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE
            bars?.hide(WindowInsetsCompat.Type.statusBars())
            onDispose {
                bars?.show(WindowInsetsCompat.Type.statusBars())
                bars?.systemBarsBehavior = WindowInsetsControllerCompat.BEHAVIOR_DEFAULT
            }
        }
        SideEffect {
            wideWindow = wide
            panels.visible = if (wide) rail == PhoneTab.Panels && record == null else shown == PhoneTab.Panels
        }
        val overScene = sceneRecord?.takeIf { !wide && shown == PhoneTab.Home }
        val recordShown = record != null && (wide || tab != PhoneTab.Home) || overScene != null
        // An empty stage on a shown Home draws the crew scene under the whole window, as on the iPhone; a card on stage,
        // or another tab on a compact window, takes its place. A wide window's sidebar keeps its own panel over it.
        val sceneShown = homeStage.isEmpty() && shown == PhoneTab.Home && overScene == null
        fun over(key: String, radius: androidx.compose.ui.unit.Dp) = if (sceneShown) OverScene(scene, key, radius) else null
        if (sceneShown) SceneSurface(scene.renderer, Modifier.fillMaxSize())
        else Box(Modifier.fillMaxSize().background(palette.background))
        PanelsOutOfSight(panels)
        LaunchedEffect(tab, record, recordShown) { if (!recordShown) runCatching { keys.requestFocus() } }
        LaunchedEffect(holdsFocus, recordShown) { if (!holdsFocus && !recordShown) runCatching { keys.requestFocus() } }
        // Open task in a crewmate's summary: the sidebar's record on a wide window, else the record over Home.
        fun openFromScene(id: String) { if (wide) { rail = PhoneTab.Tasks; record = id } else sceneRecord = id }

        @Composable
        fun side(which: PhoneTab, modifier: Modifier) {
            val open = record
            if (open != null && (wide || which == PhoneTab.Tasks || which == PhoneTab.Activity)) {
                RecordPane(session, open, focus, onClose = { record = null }, shows = { recordTask = it }, modifier)
            } else when (which) {
                PhoneTab.Tasks -> panes.SaveableStateProvider(PhoneTab.Tasks.name) {
                    TasksPane(session, focus, findAsked, { findAsked = false }, ::openTask, modifier)
                }
                PhoneTab.Activity -> ActivityPane(session, focus, frosted, ::openTask, modifier)
                PhoneTab.Panels -> PanelsColumn(panels, modifier)
                PhoneTab.Home -> {}
            }
        }

        Column(Modifier.fillMaxSize().hazeSource(haze).safeDrawingPadding()) {
            Spacer(Modifier.height(if (barAside) 0.dp else TOP_BAR))
            Column(Modifier.fillMaxWidth().stepAside(barAside).onSizeChanged { underBar = with(density) { it.height.toDp() } }) {
                // The sample says so on the same line, with Leave the sample beside it.
                if (session.isSample) SampleLine(home::leaveSample) else ReachLine(session, reach) { sheet = PhoneSheet.Computer }
                FocusRow(session, focus) { openFilter(fromKeys = false) }
            }
            if (wide) {
                Row(Modifier.weight(1f).fillMaxWidth()) {
                    Column(Modifier.width(380.dp).fillMaxHeight().background(palette.panel).testTag("phone-sidebar")) {
                        if (record == null) {
                            SingleChoiceSegmentedButtonRow(
                                Modifier.fillMaxWidth().padding(horizontal = PhoneTheme.space4, vertical = PhoneTheme.space2)
                                    .testTag("sidebar-picker"),
                            ) {
                                val choices = tabs.filter { it != PhoneTab.Home }
                                choices.forEachIndexed { index, choice ->
                                    SegmentedButton(
                                        selected = rail == choice, onClick = { rail = choice },
                                        shape = SegmentedButtonDefaults.itemShape(index, choices.size),
                                        colors = SegmentedButtonDefaults.colors(
                                            activeContainerColor = palette.accentDim, activeContentColor = palette.text,
                                            inactiveContainerColor = palette.panel, inactiveContentColor = palette.secondary,
                                            activeBorderColor = palette.line, inactiveBorderColor = palette.line,
                                        ),
                                        icon = {},
                                        modifier = Modifier.testTag("sidebar-${choice.tag}"),
                                    ) { Text(choice.title, style = PhoneFonts.subheadline) }
                                }
                            }
                        }
                        side(rail, Modifier.weight(1f).fillMaxWidth())
                    }
                    HomeColumn(session, panels, draft, homeStage, past?.id, { pastId = null }, bodies, keeper, fieldPhotos, scene, focus.focus, { recordTask }, haze, frosted, over("message-box", 24.dp), pagerKeys, { sheet = PhoneSheet.Conversation }, ::openFromScene, typing, onItsSide, keys, Modifier.weight(1f))
                }
            } else when (shown) {
                PhoneTab.Home -> HomeColumn(session, panels, draft, homeStage, past?.id, { pastId = null }, bodies, keeper, fieldPhotos, scene, focus.focus, { recordTask }, haze, frosted, over("message-box", 24.dp), pagerKeys, { sheet = PhoneSheet.Conversation }, ::openFromScene, typing, onItsSide, keys, Modifier.weight(1f))
                else -> side(shown, Modifier.weight(1f).fillMaxWidth())
            }
        }

        // The top bar floats over the content, frosted where the phone keeps up.
        if (!barAside) Row(
            Modifier.safeDrawingPadding().fillMaxWidth().height(TOP_BAR).padding(horizontal = PhoneTheme.space2),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            IconButton(
                onClick = { sheet = PhoneSheet.Settings },
                modifier = Modifier.size(48.dp).floating(haze, CircleShape, palette, frosted, over("settings", 24.dp)).testTag("settings-button")
                    .semantics {
                        contentDescription = PhoneMessages.`phoneCommonSettings`()
                        // The button names the computer shown and its reach, as Settings' Your computer row does.
                        stateDescription = PhoneMessages.`phoneSettingsComputerSummary`(
                            `computer` = mac.name, `reach` = if (session.isSample) PhoneMessages.`phoneSampleReach`() else reachWords(reach, overTailscale),
                        )
                    },
            ) {
                Icon(PhoneIcons.settings, contentDescription = null, tint = palette.text, modifier = Modifier.size(20.dp))
            }
            Box(Modifier.weight(1f), contentAlignment = Alignment.Center) {
                if (!wide) TabStrip(tabs, tab, haze, frosted, over("tabs", 24.dp)) { picked ->
                    tab = picked
                    if (picked != PhoneTab.Home) rail = picked
                    sceneRecord = null
                }
            }
            if (focus.offered) {
                IconButton(
                    onClick = { openFilter(fromKeys = false) },
                    modifier = Modifier.size(48.dp).floating(haze, CircleShape, palette, frosted, over("project-filter", 24.dp)).testTag("project-filter")
                        .semantics { contentDescription = PhoneMessages.`phoneFilterTitle`() },
                ) {
                    Icon(PhoneIcons.filter, contentDescription = null, tint = if (focus.focus == null) palette.text else palette.accent, modifier = Modifier.size(20.dp))
                }
            } else Spacer(Modifier.size(48.dp))
        }

        notice?.let { change ->
            LaunchedEffect(change.id) {
                delay(4_000)
                session.noticeShown(change)
            }
            Box(
                Modifier.safeDrawingPadding().padding(top = TOP_BAR + PhoneTheme.space2).align(Alignment.TopCenter)
                    .widthIn(max = 520.dp).padding(horizontal = PhoneTheme.space4)
                    .floating(haze, RoundedCornerShape(22.dp), palette, frosted, over("notice", 22.dp)).padding(horizontal = PhoneTheme.space4, vertical = PhoneTheme.space3)
                    .testTag("change-notice"),
            ) {
                Text(change.words, style = PhoneFonts.callout, color = palette.text)
            }
        }
        // As on the iPhone, the change notice comes first, since it is about what the captain just did; Home counts a
        // new card beside its pager instead, so the pill shows only over Tasks and Activity on a compact window, at the
        // top of the list under the reach line and the focus row, which it would otherwise cover.
        val newCard = arrival
        if (notice == null && newCard != null && shown != PhoneTab.Home) {
            NewCardNotice(
                newCard, haze, frosted,
                open = { focus.letThrough(newCard.cardId); session.show(newCard.cardId); session.dismissNotice(newCard) },
                dismiss = { session.dismissNotice(newCard) },
                modifier = Modifier.safeDrawingPadding().padding(top = TOP_BAR + underBar + PhoneTheme.space2).align(Alignment.TopCenter),
            )
        }
        overScene?.let { id ->
            RecordPane(session, id, focus, onClose = { sceneRecord = null }, shows = { recordTask = it }, Modifier.fillMaxSize().background(palette.background).safeDrawingPadding())
        }
    }

    when (sheet) {
        PhoneSheet.None -> {}
        PhoneSheet.Settings -> SettingsSheet(home, session, appearance, google, frosted, opening = settingsAt, onClose = { sheet = PhoneSheet.None; settingsAt = null })
        PhoneSheet.Computer -> ComputerSheet(home, session, frosted, onClose = { sheet = PhoneSheet.None })
        PhoneSheet.Filter -> FilterSheet(session, focus, frosted, filterFromKeys, onClose = { sheet = PhoneSheet.None })
        PhoneSheet.Conversation -> ConversationSheet(session, focus, frosted, onClose = { sheet = PhoneSheet.None })
    }
}

/**
 * The iPhone's notice pill: a card that arrived while Tasks or Activity is shown, named by its title. A tap opens it on
 * Home, letting it through the project focus; a swipe up or to the side dismisses it.
 */
@Composable
internal fun NewCardNotice(notice: PhoneNotice, haze: HazeState, frosted: Boolean, open: () -> Unit, dismiss: () -> Unit, modifier: Modifier = Modifier) {
    val palette = LocalPalette.current
    val density = LocalDensity.current
    var drag by remember(notice) { mutableStateOf(Offset.Zero) }
    val shape = RoundedCornerShape(percent = 50)
    Row(
        modifier.widthIn(max = 520.dp).padding(horizontal = PhoneTheme.space4)
            // Pulled down it stays put, as on the iPhone: only up or aside moves it.
            .offset { IntOffset(drag.x.roundToInt(), min(0f, drag.y).roundToInt()) }
            .pointerInput(notice) {
                detectDragGestures(
                    onDragEnd = {
                        val away = with(density) { drag.y < -16.dp.toPx() || abs(drag.x) > 60.dp.toPx() }
                        if (away) dismiss() else drag = Offset.Zero
                    },
                    onDragCancel = { drag = Offset.Zero },
                ) { change, amount -> change.consume(); drag += amount }
            }
            .floating(haze, shape, palette, frosted)
            .clickable(role = Role.Button, onClick = open)
            .heightIn(min = 44.dp).padding(horizontal = PhoneTheme.space4)
            .testTag("phone-notice"),
        horizontalArrangement = Arrangement.spacedBy(PhoneTheme.space2),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Text(PhoneMessages.`phoneNoticeNewCard`().uppercase(), style = PhoneFonts.micro, color = palette.accent, maxLines = 1, softWrap = false)
        Text(notice.title, style = PhoneFonts.callout, color = palette.text, maxLines = 1, overflow = TextOverflow.Ellipsis)
    }
}

/**
 * Home: the stage's row of cards and, under it, the message box with its last two rounds, or the newest alone over a
 * card. While a card's reply or a text box in its body holds the keyboard, the pager and the message box step aside, the
 * box keeping its draft and photos, and the card grows down to 8 dp above the keyboard; they come back as the keyboard
 * closes. On a phone on its side (`onItsSide`) the message box draws no last rounds, and whenever the keyboard is up the
 * pager steps aside, the message box shortens and the card drops the 8 dp above and under it.
 */
@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun HomeColumn(
    session: PhoneSession,
    panels: PanelsModel,
    draft: MessageDraft,
    stage: List<PhoneCard>,
    /** The past card standing alone on the stage, which a message sent beside it names. */
    past: String?,
    onHidePast: () -> Unit,
    bodies: MutableMap<String, Int>,
    keeper: CardBodyKeeper,
    fieldPhotos: CardFieldPhotos,
    scene: CrewSceneHost,
    focus: String?,
    recordTask: () -> String?,
    haze: HazeState,
    frosted: Boolean,
    over: OverScene?,
    pagerKeys: PagerKeys,
    openConversation: () -> Unit,
    openTask: (String) -> Unit,
    typing: CardTyping,
    onItsSide: Boolean,
    /** The workspace's focus, which takes the focus back from a field whose keyboard a card or the message box puts down. */
    keys: FocusRequester,
    modifier: Modifier,
) {
    var inView by remember { mutableStateOf<com.getinfinitary.kit.PhoneCard?>(null) }
    val keyboardUp = WindowInsets.isImeVisible
    val cardTyping = keyboardUp && typing.card != null
    CompositionLocalProvider(LocalWorkspaceFocus provides keys) {
        Column(modifier.fillMaxHeight().imePadding()) {
            // The stage sits above the message box so the card pager keeps its whole 48dp touch area: Compose widens a
            // shorter round's touch area up into the pager, and the node drawn on top keeps the overlap.
            HomeStage(session, stage, bodies, scene, focus, Modifier.weight(1f).zIndex(1f), panels, pagerKeys, frosted, openTask, keeper, onHidePast, typing, fieldPhotos, pagerAside = cardTyping || (keyboardUp && onItsSide), snug = keyboardUp && onItsSide) { inView = it }
            Box(Modifier.stepAside(cardTyping)) {
                MessageBox(session, draft, focus, cardUp = stage.isNotEmpty(), { PhoneMessageHint.fields(inView, recordTask()) }, haze, frosted, over, openConversation, pastCard = past, onItsSide = onItsSide, short = keyboardUp && onItsSide, aside = cardTyping)
            }
        }
    }
}

/**
 * The bar's strip: Home, Tasks and Activity as Material 3's connected button group, each an icon with its name read
 * aloud, the lit one filled with the accent. The icons keep the bar's own size at every text size.
 */
@OptIn(ExperimentalMaterial3ExpressiveApi::class)
@Composable
private fun TabStrip(tabs: List<PhoneTab>, selected: PhoneTab, haze: HazeState, frosted: Boolean, over: OverScene?, pick: (PhoneTab) -> Unit) {
    val palette = LocalPalette.current
    Row(
        Modifier.floating(haze, RoundedCornerShape(24.dp), palette, frosted, over).padding(4.dp).testTag("phone-tabs")
            .semantics { contentDescription = PhoneMessages.`phoneWorkspaceTabs`() },
        horizontalArrangement = Arrangement.spacedBy(ButtonGroupDefaults.ConnectedSpaceBetween),
    ) {
        tabs.forEachIndexed { index, tab ->
            ToggleButton(
                checked = selected == tab,
                onCheckedChange = { pick(tab) },
                shapes = when (index) {
                    0 -> ButtonGroupDefaults.connectedLeadingButtonShapes()
                    tabs.lastIndex -> ButtonGroupDefaults.connectedTrailingButtonShapes()
                    else -> ButtonGroupDefaults.connectedMiddleButtonShapes()
                },
                colors = ToggleButtonDefaults.colors(
                    containerColor = palette.raised.copy(alpha = 0f), contentColor = palette.secondary,
                    checkedContainerColor = palette.accent, checkedContentColor = palette.onAccent,
                ),
                modifier = Modifier.width(56.dp).height(40.dp).testTag(tab.tag).semantics { contentDescription = tab.title },
            ) {
                Icon(tab.icon, contentDescription = null, modifier = Modifier.size(20.dp))
            }
        }
    }
}

/**
 * A task's record over the list it was opened from. Predictive back draws the record following the gesture and closes
 * it once the gesture commits; a cancelled gesture puts it back.
 */
@Composable
private fun RecordPane(session: PhoneSession, id: String, focus: ProjectFocus, onClose: () -> Unit, shows: (String?) -> Unit, modifier: Modifier) {
    var progress by remember { mutableFloatStateOf(0f) }
    PredictiveBackHandler { gestures ->
        try {
            gestures.collect { progress = it.progress }
            onClose()
        } catch (cancelled: CancellationException) {
            progress = 0f
            throw cancelled
        }
    }
    Box(
        modifier.graphicsLayer {
            val scale = 1f - 0.08f * progress
            scaleX = scale; scaleY = scale
            translationX = size.width * 0.1f * progress
            alpha = 1f - 0.3f * progress
        },
    ) {
        TaskRecord(session, id, focus, onClose, shows)
    }
}
