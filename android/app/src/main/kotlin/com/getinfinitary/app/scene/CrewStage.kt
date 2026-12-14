package com.getinfinitary.app.scene

import android.view.accessibility.AccessibilityManager
import androidx.activity.compose.BackHandler
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.focusable
import androidx.compose.foundation.gestures.awaitEachGesture
import androidx.compose.foundation.gestures.awaitFirstDown
import androidx.compose.foundation.gestures.detectTransformGestures
import androidx.compose.foundation.gestures.waitForUpOrCancellation
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.sizeIn
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clipToBounds
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.input.key.Key
import androidx.compose.ui.input.key.KeyEventType
import androidx.compose.ui.input.key.isAltPressed
import androidx.compose.ui.input.key.isCtrlPressed
import androidx.compose.ui.input.key.isMetaPressed
import androidx.compose.ui.input.key.isShiftPressed
import androidx.compose.ui.input.key.key
import androidx.compose.ui.input.key.onKeyEvent
import androidx.compose.ui.input.key.type
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.layout.layout
import androidx.compose.ui.layout.onGloballyPositioned
import androidx.compose.ui.layout.positionInWindow
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.onClick
import androidx.compose.ui.semantics.role
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import com.getinfinitary.app.CrewSummary
import com.getinfinitary.app.LocalDark
import com.getinfinitary.app.LocalPalette
import com.getinfinitary.app.PhoneFonts
import com.getinfinitary.app.PhoneIcons
import com.getinfinitary.app.PhoneSheet
import com.getinfinitary.app.PhoneTheme
import com.getinfinitary.kit.PhoneMessages
import com.getinfinitary.kit.PhoneReach
import com.getinfinitary.kit.PhoneSession
import com.getinfinitary.kit.PhoneTask
import kotlinx.coroutines.delay

/**
 * The empty card stage: the crew's formations, their orbits scaled so eight crewmates fit an upright phone, as on the
 * iPhone. Touch pans and pinches the scene, and a tap on a crewmate or program opens its summary; from a keyboard the
 * stage is one Tab stop whose arrow keys pan it, + and - zoom and 0 returns to full size, and Ctrl+Shift+C browses the
 * crew: Tab selects each crewmate in turn, Space opens its summary and Escape stops. While a summary is open the scene
 * stands still, so its brackets stay put. The scene itself draws under the whole window (`SceneSurface`, placed by Home),
 * lined up with this frame, so nothing cuts it at the stage's edge.
 */
@Composable
fun CrewStage(
    session: PhoneSession,
    host: CrewSceneHost,
    focus: String?,
    modifier: Modifier = Modifier,
    frosted: Boolean = false,
    /** Open task in a crewmate's summary: the workspace opens that task's record. */
    openTask: (String) -> Unit = {},
) {
    val palette = LocalPalette.current
    val dark = LocalDark.current
    val density = LocalDensity.current
    val board by session.taskBoard.collectAsState()
    val computers by session.computers.collectAsState()
    val mac by session.mac.collectAsState()
    val reach by session.reach.collectAsState()
    val busy by session.firstmateBusy.collectAsState()
    val observed by session.firstmateObserved.collectAsState()
    val grouping by session.crewGrouping.collectAsState()
    val cache = remember(host) { PhoneSceneRoster.Cache() }
    val read = remember(board) { SceneBoard.of(board) }
    val roster = cache.read(
        read, computers, mac.name, reach == PhoneReach.InReach, generation = 0, revision = System.identityHashCode(board),
        grouping = grouping, focus = focus,
    )
    val pan = host.pan
    var scale by host.scale
    var size by remember { mutableStateOf(PenSize(0.0, 0.0)) }
    var corner by remember { mutableStateOf(Offset.Zero) }
    var point by remember { mutableStateOf(Pt.ZERO) }
    var focused by remember { mutableStateOf(false) }
    var browsing by remember { mutableStateOf(false) }
    var selected by remember { mutableStateOf<String?>(null) }
    var preview by remember { mutableStateOf<Opened?>(null) }
    var computerPreview by remember { mutableStateOf<String?>(null) }
    val keys = remember { FocusRequester() }
    val viewport = PhoneSceneViewport(PenSize(roster.width, roster.height), Pt(roster.homeX, roster.height / 2), size, roster.generation, scale)
    val latest by rememberUpdatedState(roster)

    fun place(next: Pt, within: PhoneSceneViewport) { pan.point = next; pan.viewport = within; point = next }
    fun zoomTo(change: Pair<PhoneSceneViewport, Pt>) { scale = change.first.scale; place(change.second, change.first) }
    fun stopBrowsing() { browsing = false; selected = null }
    fun open(task: SceneTask, group: String) { preview = Opened(task.id, group); computerPreview = null; stopBrowsing() }
    fun keyboardTargets() = PhoneSceneTouches.keyboardTargets(host.painter.crew.current, latest)
    fun browseNext(within: PhoneSceneViewport) {
        val next = PhoneSceneTouches.browseNext(keyboardTargets(), selected, within)
        if (next == null) { selected = null; return }
        selected = next.first.id
        place(next.second, within)
    }

    LaunchedEffect(viewport) {
        if (size.width > 0) place(viewport.placing(pan.point, pan.viewport), viewport)
    }
    // A selection browsing can no longer reach lets go, an open summary follows its task's newest row while the task is
    // on the board, and a computer that left closes its card.
    LaunchedEffect(roster) {
        selected?.let { id -> if (keyboardTargets().none { it.id == id }) selected = null }
        preview?.let { opened -> if (roster.allTasks.none { it.id == opened.task }) preview = null }
        computerPreview?.let { id -> if (roster.computers.none { it.id == id }) computerPreview = null }
    }
    DisposableEffect(host) {
        host.stageShown = true
        onDispose { host.stageShown = false }
    }
    // Ctrl+Shift+C's asks, counted from the stage's arrival so an ask made while it was away starts nothing.
    val asked by host.browseAsked
    var seen by remember { mutableIntStateOf(host.browseAsked.intValue) }
    LaunchedEffect(asked) {
        if (asked == seen) return@LaunchedEffect
        seen = asked
        if (preview != null || computerPreview != null) return@LaunchedEffect
        browsing = true
        selected = null
        runCatching { keys.requestFocus() }
    }
    DisposableEffect(host) {
        val character = host.painter.character
        CharacterReactions.shown(character, true)
        CharacterReactions.crew(host.painter.crew, true)
        onDispose {
            CharacterReactions.shown(character, false)
            CharacterReactions.crew(host.painter.crew, false)
            CharacterReactions.left(character)
            character.discardReactions(); host.painter.crew.discardEffects()
            host.painter.nextSight()
        }
    }
    // The captain's pick, as on the iPhone: the scene stands still where it is while a summary is open, and takes no
    // reactions meanwhile. Declared after the effect above so that, when the stage leaves with a summary open, this one
    // lets go first and the stage's own leaving runs last.
    val holding = preview != null
    DisposableEffect(host, holding) {
        if (holding) {
            val character = host.painter.character
            host.renderer.setRunning(false)
            CharacterReactions.shown(character, false)
            CharacterReactions.crew(host.painter.crew, false)
            character.discardReactions(); host.painter.crew.discardEffects()
        }
        onDispose {
            if (holding) {
                host.renderer.setRunning(true)
                CharacterReactions.shown(host.painter.character, true)
                CharacterReactions.crew(host.painter.crew, true)
            }
        }
    }
    LaunchedEffect(host) { session.sceneSignals.collect { CharacterReactions.signal(it.sceneSignal()) } }
    LaunchedEffect(host) { session.emotes.collect { CharacterReactions.reacted(it) } }

    // The crewmate whose summary is open, or that browsing selects: its light replaces the held focus's.
    val rested = preview?.let { opened -> roster.allTasks.firstOrNull { it.id == opened.task } } ?: selected?.let { roster.task(it) }
    val characterPalette = remember(palette, dark) { CharacterPainter.Palette.of(palette, dark) }
    val input = CrewScenePainter.Input(
        roster = roster,
        state = if (busy) CharacterState.WORKING else CharacterState.IDLE,
        offsetX = viewport.offset.width + with(density) { corner.x.toDp().value } - point.x,
        offsetY = viewport.offset.height + with(density) { corner.y.toDp().value } - point.y,
        scale = viewport.scale,
        palette = characterPalette,
        selection = selected,
        bracketed = preview?.let { it.task to it.computer },
        // The phone's project focus lights its project's crew and dims the rest, as on the iPhone.
        lit = PhoneFocusLight.project(held = focus, rested = rested?.let { if (roster.byProject) PhoneSceneRoster.computerID(it) else it.projectId }),
        litComputer = roster.byProject && rested != null,
    )
    LaunchedEffect(input) { host.painter.input = input; host.renderer.wake() }

    // Accessibility reads each crewmate from the frame last drawn, refreshed while a service listens; with none, no
    // control is laid out per crewmate.
    val listening = rememberAccessibilityOn()
    var targets by remember { mutableStateOf(emptyList<PhoneSceneTouches.Target>()) }
    LaunchedEffect(listening, host) {
        if (!listening) { targets = emptyList(); return@LaunchedEffect }
        while (true) {
            pan.viewport?.let { targets = PhoneSceneTouches.targets(host.painter.crew.current, latest, it.offset, it.scale) }
            // The outer crew orbit at about 20 points a second, so a tenth of a second keeps each square on its crewmate.
            delay(100)
        }
    }

    BackHandler(enabled = computerPreview != null) { computerPreview = null }
    BoxWithConstraints(
        modifier
            .onGloballyPositioned { coordinates ->
                corner = coordinates.positionInWindow()
                with(density) { size = PenSize(coordinates.size.width.toDp().value.toDouble(), coordinates.size.height.toDp().value.toDouble()) }
            }
            .pointerInput(host) {
                detectTransformGestures { centroid, move, zoom, _ ->
                    val current = pan.viewport ?: return@detectTransformGestures
                    val dx = with(density) { move.x.toDp().value.toDouble() }
                    val dy = with(density) { move.y.toDp().value.toDouble() }
                    if (zoom != 1f) {
                        val anchor = with(density) { Pt(centroid.x.toDp().value.toDouble(), centroid.y.toDp().value.toDouble()) }
                        zoomTo(current.zooming(zoom.toDouble(), pan.point, anchor))
                    }
                    val now = pan.viewport ?: current
                    place(now.clamped(Pt(pan.point.x - dx, pan.point.y - dy)), now)
                }
            }
            .pointerInput(host) {
                // A tap opens the crewmate the frame on screen drew under the finger as it landed, since the crew keep
                // moving until it lifts. A drag or pinch consumes the moves and so is never a tap; a name over the scene
                // takes its own press first.
                awaitEachGesture {
                    val down = awaitFirstDown(requireUnconsumed = true)
                    waitForUpOrCancellation() ?: return@awaitEachGesture
                    val current = pan.viewport ?: return@awaitEachGesture
                    val at = with(density) { Pt(down.position.x.toDp().value + pan.point.x, down.position.y.toDp().value + pan.point.y) }
                    val drawn = PhoneSceneTouches.targets(host.painter.crew.frame(at = down.uptimeMillis / 1000.0), latest, current.offset, current.scale)
                    PhoneSceneTouches.target(at, drawn)?.let { open(it.task, it.computer) }
                }
            }
            .onFocusChanged { focused = it.isFocused; if (!it.hasFocus) stopBrowsing() }
            .onKeyEvent { event ->
                if (event.type != KeyEventType.KeyDown) return@onKeyEvent false
                val current = pan.viewport ?: return@onKeyEvent false
                val plain = !event.isCtrlPressed && !event.isMetaPressed && !event.isAltPressed && !event.isShiftPressed
                when {
                    event.key == Key.Escape && computerPreview != null -> computerPreview = null
                    event.key == Key.Escape && browsing -> stopBrowsing()
                    event.key == Key.Tab && browsing && plain -> browseNext(current)
                    event.key == Key.Spacebar && browsing && plain -> {
                        val target = keyboardTargets().firstOrNull { it.id == selected } ?: return@onKeyEvent true
                        open(target.task, target.computer)
                    }
                    event.key == Key.DirectionLeft -> place(PhoneSceneTouches.panBy(-STEP, 0.0, current, pan.point), current)
                    event.key == Key.DirectionRight -> place(PhoneSceneTouches.panBy(STEP, 0.0, current, pan.point), current)
                    event.key == Key.DirectionUp -> place(PhoneSceneTouches.panBy(0.0, -STEP, current, pan.point), current)
                    event.key == Key.DirectionDown -> place(PhoneSceneTouches.panBy(0.0, STEP, current, pan.point), current)
                    event.key == Key.Plus || event.key == Key.Equals || event.key == Key.NumPadAdd -> zoomTo(PhoneSceneTouches.zoom(1.25, current, pan.point))
                    event.key == Key.Minus || event.key == Key.NumPadSubtract -> zoomTo(PhoneSceneTouches.zoom(0.8, current, pan.point))
                    event.key == Key.Zero || event.key == Key.NumPad0 -> zoomTo(PhoneSceneTouches.resetZoom(current, pan.point))
                    else -> return@onKeyEvent false
                }
                true
            }
            .focusRequester(keys)
            .focusable()
            .border(1.5.dp, if (focused || browsing) palette.accent else Color.Transparent, RoundedCornerShape(PhoneTheme.controlRadius))
            .semantics {
                contentDescription = PhoneMessages.`phoneSceneLabel`()
                stateDescription = if (browsing) PhoneMessages.`phoneSceneBrowsing`() else PhoneMessages.`phoneSceneNotBrowsing`()
            }
            .testTag("crew-scene"),
    ) {
        val stage = maxHeight
        // The first mate's square where the scene draws it, as the iPhone's `phone-character` marks it, so a journey
        // reads its place on the stage and accessibility its state; it draws nothing and takes no touch. It comes before
        // the crewmates' squares: Android's accessibility leaves out a node that a later one covers whole, and this
        // square would hide every crewmate passing in front of the first mate.
        val side = CrewScenePainter.FIRSTMATE * viewport.scale
        Box(
            Modifier.offset((viewport.home.x - point.x - side / 2).dp, (viewport.home.y - point.y - side / 2).dp)
                .size(side.dp).testTag("phone-character")
                .semantics {
                    contentDescription = PhoneMessages.`phoneCharacterFirstMate`()
                    // Until the computer says what the first mate is doing, the phone does not guess. The state's own
                    // name, as the iPhone's accessibility value gives it, not a catalog word.
                    stateDescription = if (observed) input.state.name.lowercase() else PhoneMessages.`phoneSceneActivityUnknown`()
                },
        )
        // Each crewmate and program as accessibility reads it: its 44-point square where the last frame drew it, inside
        // the stage. These take no touch; the stage's own tap answers it.
        Box(Modifier.matchParentSize().clipToBounds()) {
            for (target in targets) key(target.id) {
                val chosen = selected == target.id
                Box(
                    Modifier.offset((target.point.x - point.x - 22).dp, (target.point.y - point.y - 22).dp).size(44.dp)
                        .testTag("crew-task-" + target.id)
                        .semantics {
                            contentDescription = target.label
                            stateDescription = if (chosen) PhoneMessages.`phoneSceneSelected`(target.words) else target.words
                            role = Role.Button
                            if (chosen) this.selected = true
                            onClick { open(target.task, target.computer); true }
                        },
                )
            }
        }
        // Each computer's or project's name under its ring, cut at the stage's edge as the iPhone's scroller cuts it, so a
        // name never lies over the conversation below.
        if (roster.computers.size > 1) Box(Modifier.matchParentSize().clipToBounds()) {
            // An unnamed group, the first mate's ring with no project of its own, shows no name to press.
            for (computer in roster.computers.filter { it.name.isNotEmpty() }) key(computer.id) {
                val x = computer.x * viewport.scale + viewport.offset.width - point.x
                val y = (roster.height / 2 + computer.radius + 24) * viewport.scale + viewport.offset.height - point.y
                Column(
                    Modifier.centeredAt(x, y),
                    horizontalAlignment = Alignment.CenterHorizontally,
                    verticalArrangement = Arrangement.spacedBy(2.dp),
                ) {
                    Box(
                        Modifier.sizeIn(minWidth = 44.dp, minHeight = 44.dp).testTag("crew-computer-" + computer.id)
                            .clickable(role = Role.Button) { preview = null; computerPreview = computer.id },
                        contentAlignment = Alignment.Center,
                    ) {
                        Text(computer.name, style = PhoneFonts.caption, color = palette.secondary, textAlign = TextAlign.Center)
                    }
                    if (!computer.reachable) Text(PhoneMessages.`phoneSceneActivityUnknown`(), style = PhoneFonts.caption, color = palette.muted)
                }
            }
        }
        computerPreview?.let { id -> roster.computers.firstOrNull { it.id == id } }?.let { computer ->
            Box(
                Modifier.align(Alignment.BottomCenter).padding(PhoneTheme.space3).widthIn(max = 364.dp)
                    .heightIn(max = (stage - PhoneTheme.space3 * 2).coerceAtLeast(44.dp)),
            ) {
                ComputerCard(computer, close = { computerPreview = null }) { task -> open(task, computer.id) }
            }
        }
    }

    // A crewmate's summary is a sheet over the scene; Open task gives way to the task's record.
    preview?.let { opened -> board?.tasks?.firstOrNull { it.id == opened.task } }?.let { task ->
        PhoneSheet(frosted, onClose = { preview = null }, tall = true) {
            CrewSummary(
                session, task, board?.tasks.orEmpty(),
                show = { shown -> preview = Opened(shown.id, roster.allTasks.firstOrNull { it.id == shown.id }?.let(roster::groupID) ?: groupOf(shown)) },
                open = { shown -> preview = null; openTask(shown.id) },
            )
        }
    }
}

/** An open summary: the task, and the group it was opened in, which the brackets mark. */
private data class Opened(val task: String, val computer: String)

/** The group a task without a glyph would sit in: the computer it runs on. */
private fun groupOf(task: PhoneTask): String = task.executionDeviceId ?: task.place?.let { "legacy:" + (it.name ?: it.where) } ?: "home"

/** Lays the content out with its center at (`x`, `y`) points from the parent's top left. */
private fun Modifier.centeredAt(x: Double, y: Double): Modifier = layout { measurable, constraints ->
    val placeable = measurable.measure(constraints.copy(minWidth = 0, minHeight = 0))
    layout(placeable.width, placeable.height) {
        placeable.place(x.dp.roundToPx() - placeable.width / 2, y.dp.roundToPx() - placeable.height / 2)
    }
}

/** A computer's card, as the iPhone's: its name, Activity unknown while it is out of reach, and each crewmate it runs. */
@Composable
private fun ComputerCard(computer: PhoneSceneRoster.Computer, close: () -> Unit, open: (SceneTask) -> Unit) {
    val palette = LocalPalette.current
    val shape = RoundedCornerShape(PhoneTheme.cardRadius)
    Column(
        Modifier.background(palette.panel, shape).border(1.dp, palette.line, shape)
            // A press on the card's own ground stops here, so it never opens a crewmate drawn behind the card.
            .pointerInput(Unit) { awaitEachGesture { awaitFirstDown(requireUnconsumed = false).consume() } }
            .verticalScroll(rememberScrollState())
            .padding(PhoneTheme.space3).testTag("crew-computer-preview"),
        verticalArrangement = Arrangement.spacedBy(PhoneTheme.space2),
    ) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Text(computer.name, style = PhoneFonts.headline, color = palette.text)
            Spacer(Modifier.weight(1f))
            Box(Modifier.size(44.dp).clickable(role = Role.Button, onClick = close), contentAlignment = Alignment.Center) {
                Icon(PhoneIcons.close, contentDescription = PhoneMessages.`phoneSceneCloseComputerPreview`(), tint = palette.secondary, modifier = Modifier.size(18.dp))
            }
        }
        if (!computer.reachable) Text(PhoneMessages.`phoneSceneActivityUnknown`(), style = PhoneFonts.body, color = palette.secondary)
        for (task in computer.tasks) {
            Column(
                Modifier.fillMaxWidth().heightIn(min = 44.dp).clickable(role = Role.Button) { open(task) },
                verticalArrangement = Arrangement.spacedBy(4.dp),
            ) {
                Text(task.key, style = PhoneFonts.mono, color = palette.secondary)
                Text(task.title, style = PhoneFonts.body, color = palette.text)
                Text(PhoneSceneRoster.words(task, computer), style = PhoneFonts.caption, color = palette.secondary)
            }
        }
    }
}

/** Whether an accessibility service listens, followed as services come and go. */
@Composable
private fun rememberAccessibilityOn(): Boolean {
    val context = LocalContext.current
    val manager = remember(context) { context.getSystemService(AccessibilityManager::class.java) }
    var on by remember(manager) { mutableStateOf(manager?.isEnabled == true) }
    DisposableEffect(manager) {
        val listener = AccessibilityManager.AccessibilityStateChangeListener { on = it }
        manager?.addAccessibilityStateChangeListener(listener)
        on = manager?.isEnabled == true
        onDispose { manager?.removeAccessibilityStateChangeListener(listener) }
    }
    return on
}

/** One arrow key's pan, in points, as on the iPhone. */
private const val STEP = 44.0
