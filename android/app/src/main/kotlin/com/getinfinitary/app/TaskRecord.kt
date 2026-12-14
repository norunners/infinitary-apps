package com.getinfinitary.app

import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.PickVisualMediaRequest
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.IntrinsicSize
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.ScrollState
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.selection.SelectionContainer
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableDoubleStateOf
import androidx.compose.runtime.mutableStateListOf
import androidx.compose.runtime.mutableStateMapOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.retain.retain
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.runtime.snapshotFlow
import androidx.compose.runtime.withFrameNanos
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.input.key.Key
import androidx.compose.ui.input.key.KeyEventType
import androidx.compose.ui.input.key.isCtrlPressed
import androidx.compose.ui.input.key.isMetaPressed
import androidx.compose.ui.input.key.key
import androidx.compose.ui.input.key.onPreviewKeyEvent
import androidx.compose.ui.input.key.type
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import com.getinfinitary.kit.PhoneAnswer
import com.getinfinitary.kit.PhoneCrew
import com.getinfinitary.kit.PhoneCrewLive
import com.getinfinitary.kit.PhoneIntent
import com.getinfinitary.kit.PhoneIntentFold
import com.getinfinitary.kit.PhoneIntentLedger
import com.getinfinitary.kit.PhoneTaskFiles
import kotlinx.coroutines.CancellationException
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.foundation.focusable
import com.getinfinitary.kit.PhoneLimits
import com.getinfinitary.kit.PhoneMessages
import com.getinfinitary.kit.PhonePictureBudget
import com.getinfinitary.kit.PhoneReach
import com.getinfinitary.kit.PhoneRecord
import com.getinfinitary.kit.PhoneRecordWords
import com.getinfinitary.kit.PhoneRequest
import com.getinfinitary.kit.PhoneSession
import com.getinfinitary.kit.PhoneTask
import com.getinfinitary.kit.PhoneTaskFacts
import com.getinfinitary.kit.PhoneTaskList
import com.getinfinitary.kit.TaskEnding
import com.getinfinitary.kit.sending
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive

/**
 * A task's record, the iPhone's `PhoneTaskRecord`: the pill with the task's mark and word, its key and title, then its
 * tabs. Info holds what needs attention, the relations, goal and what it does now; Crewmate holds the transcript, the
 * working line with Stop, and the steer box; the other tabs end with the record bar: Drop task, and Start, Continue, Try
 * again, Start again, Show the card or Done as the Mac offers. The open record reads itself again each second while
 * the computer is in reach. Ctrl+C stops a working crewmate, Ctrl+Enter sends a steer. `shows` hears the task the record
 * shows, a related key's included, and null once it leaves the screen, for Home's message to name.
 */
@Composable
fun TaskRecord(session: PhoneSession, id: String, focus: ProjectFocus, onClose: () -> Unit, shows: (String?) -> Unit) {
    val palette = LocalPalette.current
    val scope = rememberCoroutineScope()
    val liveCards by session.cards.collectAsState()
    // The Files tab's thumbnails, kept while another tab shows.
    val thumbnails = remember { mutableStateMapOf<String, ImageBitmap>() }
    val board by session.taskBoard.collectAsState()
    val reach by session.reach.collectAsState()
    val changesOff by session.changesOff.collectAsState()
    val notice by session.changeNotice.collectAsState()
    var opened by rememberSaveable { mutableStateOf(id) }
    LaunchedEffect(id) { opened = id }
    DisposableEffect(opened) {
        shows(opened)
        onDispose { shows(null) }
    }
    val listed = board?.tasks?.firstOrNull { it.id == opened }
    var detail by remember(opened) { mutableStateOf<PhoneTask?>(null) }
    var crew by remember(opened) { mutableStateOf<PhoneCrew?>(null) }
    var steerFocused by remember { mutableStateOf(false) }
    // A related key the board read without its closed rows does not list opens once those rows arrive.
    var askedKey by remember { mutableStateOf<String?>(null) }
    LaunchedEffect(board, askedKey) { board?.tasks?.firstOrNull { it.key == askedKey }?.let { askedKey = null; opened = it.id } }
    val intents by session.intents.collectAsState()
    var live by remember(opened) { mutableStateOf<PhoneCrewLive?>(null) }
    var readProblem by remember { mutableStateOf<String?>(null) }
    var problem by remember { mutableStateOf<String?>(null) }
    var busy by remember { mutableStateOf<String?>(null) }
    var dropping by remember { mutableStateOf(false) }
    var tab by rememberSaveable(opened) { mutableStateOf("info") }
    // Compose hands keys only to the focused node and its ancestors, so the record takes focus as it opens and as its
    // tab changes, unless focus already sits inside it: requestFocus on the record would take it from the pressed tab
    // or the steer box. The workspace leaves focus to an open record (PhoneWorkspace), and Ctrl+C and Escape reach it.
    val keys = remember { FocusRequester() }
    var holdsFocus by remember { mutableStateOf(false) }
    LaunchedEffect(opened, tab) { if (!holdsFocus) runCatching { keys.requestFocus() } }
    var now by remember { mutableDoubleStateOf(System.currentTimeMillis().toDouble()) }
    // The board's row already carries the person's changes; the record's own read takes them the same way.
    val task = detail?.let { PhoneIntentFold.task(it, intents) } ?: listed

    suspend fun refresh(crewmate: Boolean) {
        try {
            val next = PhoneTask.read(session.readDetail(opened))
            detail = next; readProblem = null
            if (crewmate && next.startedAt != null) {
                try {
                    // An unmoved transcript comes back as null, so the record keeps drawing the one it holds.
                    session.readCrew(opened, crew)?.let { crew = it }
                    live = PhoneCrewLive.read(session.read(PhoneRequest.`live`.raw, listOf(JsonPrimitive(opened))))
                } catch (error: CancellationException) { throw error } catch (_: Exception) {}
            }
        } catch (error: CancellationException) { throw error } catch (error: Exception) { readProblem = error.message }
    }

    val tabs = task?.let { PhoneRecord.tabs(it, files = PhoneTaskFiles.list(it.cards.orEmpty()).count) }.orEmpty()
    val shown = if (tabs.any { it.id == tab }) tab else "info"
    // The transcript as the computer last read it, with the person's steers it does not carry yet at its end. The read
    // names `crew` itself, never this, since the computer's revision speaks of the lines it wrote.
    val transcript = crew?.let { PhoneIntentFold.crew(it, intents) }
    val scroll = rememberScrollState()
    FollowTheEnd(scroll, shown, transcript, live)
    LaunchedEffect(opened, reach, shown) {
        if (reach != PhoneReach.InReach) return@LaunchedEffect
        // Only the open record polls; the board follows pushes.
        while (true) {
            refresh(shown == "crewmate")
            now = System.currentTimeMillis().toDouble()
            delay(1_000)
        }
    }

    fun change(kind: PhoneIntent.Kind, args: List<JsonElement>, control: String, channel: PhoneRequest = PhoneRequest.`run`, restore: (() -> Unit)? = null) {
        if (busy != null || !session.canChange) return
        busy = control; problem = null
        scope.launch {
            try {
                session.change(kind, channel, args, restore)
                refresh(kind is PhoneIntent.Kind.Steer)
            } catch (error: CancellationException) { throw error } catch (_: Exception) {
                // The session says why in the change notice and takes the change back.
            } finally { busy = null }
        }
    }

    // A move the phone draws no intent for: Start again, Drop task and Show the card wait on the computer's answer.
    fun run(op: String, args: List<JsonElement>, then: suspend () -> Unit = {}) {
        if (busy != null || !session.canChange) return
        busy = op; problem = null
        scope.launch {
            try {
                val answer = PhoneAnswer.read(session.change(PhoneRequest.`run`, args))
                if (answer.ok) { dropping = false; then() } else problem = answer.text ?: PhoneMessages.`phoneTaskChangeRefused`()
            } catch (error: CancellationException) { throw error } catch (error: Exception) { problem = error.message }
            finally { busy = null }
            refresh(false)
        }
    }

    // A Cards row, or a Files group's link, shows its card on Home as the iPhone's record does: one put aside comes back
    // first, and a closed one is read again before the show, so Home finds it among the past cards and stands it alone.
    // Home still turns when that read fails, as on the iPhone.
    fun showCard(id: String) {
        val row = task?.cards?.firstOrNull { it.id == id } ?: return
        if (row.state != "open") {
            scope.launch {
                attempt { session.readPast(id) }
                session.show(id)
            }
            return
        }
        if (liveCards.firstOrNull { it.id == id }?.minimized == true) scope.launch { attempt { session.bringBack(id) } }
        session.show(id)
    }

    val crewState = task?.let { PhoneRecord.crewState(it, live) }
    val stopping = task?.activity == "stopping" || busy == "crew-stop"
    fun stop() {
        val shownTask = task ?: return
        change(PhoneIntent.Kind.Interrupt(shownTask.id), listOf(JsonPrimitive(shownTask.id)), "crew-stop", PhoneRequest.`interrupt`)
    }
    Column(
        Modifier.fillMaxSize().background(palette.background).testTag("task-record").onPreviewKeyEvent { event ->
            if (event.type != KeyEventType.KeyDown) return@onPreviewKeyEvent false
            when {
                event.key == Key.Escape -> { onClose(); true }
                // Ctrl+C stops a working crewmate anywhere in the Crewmate tab, as the iPhone's shortcut does; in the
                // steer box it still copies.
                event.key == Key.C && event.isCtrlPressed && tab == "crewmate" && !steerFocused &&
                    crewState == PhoneRecord.CrewState.working && !stopping && session.canChange -> { stop(); true }
                else -> false
            }
        }.onFocusChanged { holdsFocus = it.hasFocus }.focusRequester(keys).focusable(),
    ) {
        Row(Modifier.fillMaxWidth().padding(horizontal = PhoneTheme.space2), verticalAlignment = Alignment.CenterVertically) {
            IconButton(
                onClick = onClose,
                modifier = Modifier.size(48.dp).testTag("record-back").semantics { contentDescription = PhoneMessages.`phoneTabTasks`() },
            ) { Icon(PhoneIcons.chevronLeft, contentDescription = null, tint = palette.accent, modifier = Modifier.size(20.dp)) }
        }
        if (task == null) {
            Text(readProblem ?: PhoneMessages.`phoneRecordReading`(), style = PhoneFonts.callout, color = palette.secondary,
                modifier = Modifier.padding(PhoneTheme.space4))
            return@Column
        }
        Column(
            Modifier.weight(1f).fillMaxWidth().verticalScroll(scroll).padding(horizontal = PhoneTheme.space4)
                .widthIn(max = 720.dp),
            verticalArrangement = Arrangement.spacedBy(PhoneTheme.space4),
        ) {
            Head(task, now)
            if (tabs.size > 1) Tabs(tabs, shown) { tab = it }
            changesOff?.let { Text(it, style = PhoneFonts.callout, color = palette.secondary) }
            readProblem?.let { Text(it, style = PhoneFonts.callout, color = palette.warning) }
            when (shown) {
                "crewmate" -> CrewContent(session, transcript, live)
                "cards" -> CardsContent(session, task, ::showCard)
                "files" -> TaskFilesContent(session, task, thumbnails, ::showCard)
                "activity" -> ActivityContent(task, now)
                "timeline" -> task.timeRead?.let { TimelineContent(it) }
                else -> InfoContent(session, task, now) { key ->
                    val linked = board?.tasks?.firstOrNull { it.key == key }
                    if (linked != null) opened = linked.id else if (board?.closedLeftOut != null) { askedKey = key; session.readClosedRows() }
                }
            }
            Spacer(Modifier.size(PhoneTheme.space4))
        }
        // The foot reads as a card's footer, on the panel color under a hairline.
        val bar = PhoneRecord.bar(task)
        val crewmate = shown == "crewmate"
        val showsBar = !crewmate && bar != null && (bar.end != null || bar.next != null)
        if (crewmate || showsBar || problem != null || notice != null) {
            HorizontalDivider(color = palette.line)
            Column(
                Modifier.fillMaxWidth().background(palette.panel).padding(PhoneTheme.space4).testTag("record-foot"),
                verticalArrangement = Arrangement.spacedBy(PhoneTheme.space3),
            ) {
                problem?.let { Text(it, style = PhoneFonts.callout, color = palette.warning, modifier = Modifier.testTag("task-problem")) }
                notice?.let { Text(it.words, style = PhoneFonts.callout, color = palette.warning, modifier = Modifier.testTag("task-change-notice")) }
                if (crewmate) {
                    val state = PhoneRecord.crewState(task, live)
                    CrewStatus(state, live, now, stopping = stopping, canChange = session.canChange, stop = ::stop)
                    if (state == PhoneRecord.CrewState.closed) {
                        Text(PhoneRecordWords.crewClosed, style = PhoneFonts.callout, color = palette.muted, modifier = Modifier.testTag("crew-closed"))
                    } else SteerBox(session, session.canChange, task, transcript, state == PhoneRecord.CrewState.working, busy != null, { steerFocused = it }) { kind, args, restore ->
                        change(kind, args, "steer-task", PhoneRequest.`steer`, restore)
                    }
                } else if (bar != null && showsBar) {
                    RecordBar(task, bar, dropping, busy, session.canChange,
                        drop = { end ->
                            val refusal = PhoneRecord.dropRefusal(task, end)
                            problem = refusal
                            dropping = refusal == null
                        },
                        cancelDrop = { dropping = false },
                        confirmDrop = { end ->
                            val args = mutableListOf<JsonElement>(JsonPrimitive(task.id), JsonPrimitive(end.raw))
                            task.dropEffects?.takeIf { end == PhoneRecord.End.dropTask }?.let { effects ->
                                args += JsonObject(mapOf(
                                    "parts" to JsonArray(effects.parts.map { JsonPrimitive(it.key) }),
                                    "waiting" to JsonArray(effects.waiting.map { JsonPrimitive(it.key) }),
                                    "underway" to JsonArray(effects.underway.map { JsonPrimitive(it.key) }),
                                ))
                            }
                            run(end.raw, args)
                        },
                        dismiss = {
                            change(PhoneIntent.Kind.Finish(task.id, TaskEnding.DismissQuestion), listOf(JsonPrimitive(task.id), JsonPrimitive(TaskEnding.DismissQuestion.raw)), "dismiss-question")
                        },
                        next = { next ->
                            when (next) {
                                PhoneRecord.Next.starting -> {}
                                PhoneRecord.Next.showCard -> run("show-card", listOf(JsonPrimitive(task.id), JsonPrimitive("show-card"))) {
                                    val card = attempt { PhoneTask.read(session.readDetail(task.id)).waitingCardId }.getOrNull() ?: task.waitingCardId
                                    if (card != null) { session.show(card); onClose() } else problem = PhoneMessages.`phoneRecordShowCardRefused`()
                                }
                                PhoneRecord.Next.answerDone -> change(
                                    PhoneIntent.Kind.Finish(task.id, TaskEnding.AnswerDone),
                                    listOf(JsonPrimitive(task.id), JsonPrimitive(TaskEnding.AnswerDone.raw)), "record-answer-done",
                                )
                                PhoneRecord.Next.startAgain -> run("start-again", listOf(JsonPrimitive(task.id), JsonPrimitive("start-again")))
                                else -> {
                                    val move = next.move ?: "start-task"
                                    change(PhoneIntent.Kind.Start(task.id, move), listOf(JsonPrimitive(task.id), JsonPrimitive(move)), move)
                                }
                            }
                        },
                    )
                }
            }
        }
    }
}

/**
 * The pill with the Tasks list's own mark and word, the reason beside it in its tone, the priority mark of an urgent,
 * high or low open or active task, then the key; the title under them.
 */
@Composable
private fun Head(task: PhoneTask, now: Double) {
    val palette = LocalPalette.current
    val status = PhoneRecord.status(task, now)
    val tone = PhoneRecord.pillTone(task)
    val (fg, bg) = when (tone) {
        "accent" -> palette.accent to palette.accentDim
        "danger" -> palette.danger to palette.danger.copy(alpha = 0.14f)
        else -> palette.secondary to palette.raised
    }
    Column(verticalArrangement = Arrangement.spacedBy(PhoneTheme.space2)) {
        FlowRow(horizontalArrangement = Arrangement.spacedBy(10.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
            Row(
                Modifier.background(bg, CircleShape).padding(horizontal = PhoneTheme.space2, vertical = 3.dp),
                verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp),
            ) {
                TaskMark(status)
                Text(status.word, style = PhoneFonts.caption, color = fg, modifier = Modifier.testTag("task-record-status"))
            }
            if (status.reason.isNotEmpty()) {
                Text(status.reason, style = PhoneFonts.caption,
                    color = if (PhoneRecord.reasonTone(status.reason) == "plain") palette.secondary else palette.muted,
                    modifier = Modifier.align(Alignment.CenterVertically).testTag("task-record-reason"))
            }
            PhoneTaskList.priority(task)?.let { TaskPriorityMark(it, named = true, modifier = Modifier.align(Alignment.CenterVertically)) }
            Text(task.key, style = PhoneFonts.mono, color = palette.muted, modifier = Modifier.align(Alignment.CenterVertically).testTag("task-record-key"))
        }
        Text(task.title, style = PhoneFonts.title, color = palette.text, modifier = Modifier.semantics { heading() }.testTag("task-record-title"))
    }
}

@Composable
internal fun Tabs(tabs: List<PhoneRecord.Tab>, shown: String, pick: (String) -> Unit) {
    val palette = LocalPalette.current
    Row(Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()).testTag("record-tabs"), horizontalArrangement = Arrangement.spacedBy(PhoneTheme.space2)) {
        for (tab in tabs) {
            val on = tab.id == shown
            Row(
                Modifier.clip(CircleShape).background(if (on) palette.accentDim else palette.raised).border(1.dp, if (on) palette.accent else palette.line, CircleShape)
                    .clickable(role = Role.Tab) { pick(tab.id) }.semantics { selected = on }
                    .heightIn(min = 36.dp).padding(horizontal = PhoneTheme.space3, vertical = 8.dp).testTag("record-tab-${tab.id}"),
                horizontalArrangement = Arrangement.spacedBy(6.dp),
            ) {
                Text(tab.label, style = PhoneFonts.subheadline, color = if (on) palette.text else palette.secondary)
                tab.count?.let { Text(it.toString(), style = PhoneFonts.mono, color = palette.muted) }
            }
        }
    }
}

@Composable
private fun InfoContent(session: PhoneSession, task: PhoneTask, now: Double, openKey: (String) -> Unit) {
    val palette = LocalPalette.current
    val board by session.taskBoard.collectAsState()
    val attention = PhoneRecord.attention(task, now)
    val facts = PhoneTaskFacts(task, modelName = { task.modelLabel ?: it })
    Column(verticalArrangement = Arrangement.spacedBy(PhoneTheme.space4)) {
        if (attention != null) {
            Column(
                Modifier.fillMaxWidth().background((if (attention.danger) palette.danger else palette.warning).copy(alpha = 0.14f), RoundedCornerShape(PhoneTheme.controlRadius))
                    .padding(PhoneTheme.space3).testTag("task-record-attention"),
                verticalArrangement = Arrangement.spacedBy(4.dp),
            ) {
                Text(attention.title, style = PhoneFonts.callout, color = palette.text)
                if (attention.guidance.isNotEmpty()) Text(attention.guidance, style = PhoneFonts.callout, color = palette.secondary)
            }
        }
        task.filing?.takeIf { task.status == "open" }?.let { filing ->
            Fact(PhoneMessages.`phoneRecordWhy`(), "task-record-why") {
                Text(filing.why.ifEmpty { PhoneMessages.`phoneRecordNoReason`() }, style = PhoneFonts.callout, color = palette.text)
                Text(filing.verdict?.let { PhoneMessages.`phoneRecordFirstMateVerdict`(`verdict` = it) } ?: PhoneMessages.`phoneRecordFirstMatePending`(),
                    style = PhoneFonts.callout, color = palette.muted)
            }
        }
        if (attention == null) PhoneRecord.closedLine(task)?.let {
            Text(it.words(now), style = PhoneFonts.callout, color = palette.muted, modifier = Modifier.testTag("task-record-closed"))
        }
        task.parentId?.let { parent -> board?.tasks?.firstOrNull { it.id == parent } }?.let { parent ->
            Fact(PhoneMessages.`phoneRecordPartOf`(), "task-record-part-of") { Keys(listOf(parent.key), openKey) }
        }
        if (task.blockedBy.isNotEmpty()) Fact(PhoneMessages.`phoneRecordWaitsOn`(), "task-record-waits-on") { Keys(task.blockedBy, openKey) }
        task.blocks?.takeIf { it.isNotEmpty() }?.let { Fact(PhoneMessages.`phoneRecordHoldsUp`(), "task-record-holds-up") { Keys(it, openKey) } }
        task.children?.takeIf { it.total > 0 }?.let { children ->
            Fact(PhoneMessages.`phoneRecordParts`(), "task-record-parts") {
                Text(PhoneMessages.`phoneRecordPartsClosed`(`closed` = children.closed.toString(), `total` = children.total.toString()), style = PhoneFonts.callout, color = palette.text)
            }
        }
        val fold = PhoneRecord.wordsFoldName(task)
        if (task.goal != null || fold != null) {
            Fact(PhoneMessages.`phoneRecordGoal`(), "task-record-goal") {
                task.goal?.let { goal -> SelectionContainer { Text(goal, style = PhoneFonts.callout, color = palette.text) } }
                if (fold != null) Fold(fold, preview = "", tag = "task-record-words") { WordsFold(task, now) }
            }
        }
        PhoneRecord.projectFact(task, board)?.let { Fact(PhoneMessages.`phoneRecordProject`(), "task-record-project") { Text(it, style = PhoneFonts.callout, color = palette.text) } }
        PhoneRecord.tagsFact(task, board)?.let { tags ->
            Fact(PhoneMessages.`recordFactTags`(), "task-record-tags-row") {
                Text(tags, style = PhoneFonts.callout, color = if (task.tags.isNullOrEmpty()) palette.muted else palette.text,
                    modifier = Modifier.testTag("task-record-tags"))
            }
        }
        facts.now?.let { current ->
            Fact(PhoneMessages.`phoneRecordNow`(), "task-record-now") {
                Text(current.text, style = PhoneFonts.callout, color = palette.text)
            }
        }
        facts.plan?.takeIf { it.items.isNotEmpty() }?.let { plan ->
            Fact(PhoneMessages.`phoneRecordProgress`(), "task-record-progress") {
                for (item in plan.items) {
                    Row(horizontalArrangement = Arrangement.spacedBy(PhoneTheme.space2)) {
                        Text(when (item.state) { "done" -> "✓"; "current" -> "●"; "skipped" -> "–"; else -> "○" },
                            style = PhoneFonts.mono, color = if (item.state == "current") palette.accent else palette.muted)
                        Text(item.label, style = PhoneFonts.callout, color = if (item.state == "done" || item.state == "skipped") palette.muted else palette.text)
                    }
                }
            }
        }
        facts.model?.let { model -> Fact(PhoneMessages.`phoneRecordModel`(), "task-record-model") { Text(model, style = PhoneFonts.callout, color = palette.text) } }
        PhoneRecord.deliveryWords(task).takeIf { it.isNotEmpty() }?.let { delivery ->
            Fact(PhoneMessages.`phoneRecordDelivery`(), "task-record-delivery") { Text(delivery, style = PhoneFonts.callout, color = palette.text) }
        }
        PhoneRecord.more(task)?.let { more ->
            Fold(PhoneMessages.`phoneRecordMore`(), preview = more.preview, tag = "task-record-more") {
                for (fact in more.facts) {
                    Fact(fact.term, "task-record-more-${fact.id}") {
                        Text(listOfNotNull(fact.value, fact.source).joinToString("  "), style = PhoneFonts.callout, color = palette.text)
                    }
                }
                if (more.helper.isNotEmpty()) Text(more.helper, style = PhoneFonts.caption, color = palette.muted)
            }
        }
    }
}

/** A closed row the person opens with a press: its name, what it holds named beside it while closed, then its body. */
@Composable
private fun Fold(name: String, preview: String, tag: String, body: @Composable () -> Unit) {
    val palette = LocalPalette.current
    var open by rememberSaveable(tag) { mutableStateOf(false) }
    Column(Modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(PhoneTheme.space2)) {
        Row(
            Modifier.fillMaxWidth().heightIn(min = 44.dp).clickable(role = Role.Button) { open = !open }
                .semantics { stateDescription = if (open) PhoneMessages.`phoneTasksGroupExpanded`() else PhoneMessages.`phoneTasksGroupCollapsed`() }.testTag(tag),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(PhoneTheme.space2),
        ) {
            Text(if (open) "▾" else "▸", style = PhoneFonts.caption, color = palette.muted)
            Text(name, style = PhoneFonts.caption, color = palette.secondary)
            if (!open && preview.isNotEmpty()) Text(preview, style = PhoneFonts.caption, color = palette.muted, maxLines = 1,
                overflow = TextOverflow.Ellipsis, modifier = Modifier.weight(1f))
        }
        if (open) Column(Modifier.testTag("$tag-body"), verticalArrangement = Arrangement.spacedBy(PhoneTheme.space3)) { body() }
    }
}

/** What the goal's fold holds: why it was filed, why there was no plan, and the person's words with their later messages. */
@Composable
private fun WordsFold(task: PhoneTask, now: Double) {
    val palette = LocalPalette.current
    val words = task.intent?.userWords ?: ""
    val asks = PhoneRecord.asks(task)
    val closed = task.status == "done" || task.status == "dropped"
    task.filing?.takeIf { task.status != "open" }?.let { filing ->
        Fact(PhoneMessages.`phoneRecordWhyFiled`(), "task-record-why-filed") {
            Text(filing.why.ifEmpty { PhoneMessages.`phoneRecordNoReason`() }, style = PhoneFonts.callout, color = palette.secondary)
            if (!closed) Text(filing.verdict?.let { PhoneMessages.`phoneRecordFirstMateVerdict`(`verdict` = it) } ?: PhoneMessages.`phoneRecordFirstMatePending`(),
                style = PhoneFonts.callout, color = palette.muted)
        }
    }
    task.skippedPlanBecause?.takeIf { it.isNotEmpty() }?.let { skipped ->
        Fact(PhoneMessages.`phoneRecordWhyNoPlan`(), "task-record-why-no-plan") { Text(skipped, style = PhoneFonts.callout, color = palette.secondary) }
    }
    if (words.isNotEmpty() || asks.isNotEmpty()) {
        Fact(PhoneMessages.`phoneRecordYouSaid`(), "task-record-you-said") {
            if (words.isNotEmpty()) Row(Modifier.height(IntrinsicSize.Min)) {
                Box(Modifier.width(2.dp).fillMaxHeight().background(palette.line))
                Spacer(Modifier.width(PhoneTheme.space3))
                SelectionContainer { Text(words, style = PhoneFonts.callout, color = palette.text) }
            }
            for (ask in asks) {
                Row(horizontalArrangement = Arrangement.spacedBy(PhoneTheme.space2)) {
                    Text(com.getinfinitary.kit.PhoneFormats.relativeAge(ask.at, maxOf(now, ask.at)), style = PhoneFonts.micro, color = palette.muted)
                    SelectionContainer { Text(ask.text, style = PhoneFonts.callout, color = palette.text) }
                }
            }
        }
    }
}

@Composable
private fun Fact(label: String, tag: String, value: @Composable () -> Unit) {
    val palette = LocalPalette.current
    Column(Modifier.fillMaxWidth().testTag(tag), verticalArrangement = Arrangement.spacedBy(4.dp)) {
        Text(label.uppercase(), style = PhoneFonts.micro, color = palette.muted)
        value()
    }
}

@Composable
private fun Keys(keys: List<String>, open: (String) -> Unit) {
    val palette = LocalPalette.current
    FlowRow(horizontalArrangement = Arrangement.spacedBy(PhoneTheme.space3)) {
        for (key in keys) {
            Text(key, style = PhoneFonts.mono, color = palette.accent,
                modifier = Modifier.clickable(role = Role.Button) { open(key) }.padding(vertical = 8.dp).testTag("task-record-key-$key"))
        }
    }
}

@Composable
private fun CardsContent(session: PhoneSession, task: PhoneTask, show: (String) -> Unit) {
    val palette = LocalPalette.current
    val cards by session.cards.collectAsState()
    Column(verticalArrangement = Arrangement.spacedBy(PhoneTheme.space2)) {
        for (row in task.cards.orEmpty()) {
            val live = cards.firstOrNull { it.id == row.id }
            // An open card the phone's stack does not hold yet has nothing to show; a closed one is read when pressed.
            Row(
                Modifier.fillMaxWidth().clip(RoundedCornerShape(PhoneTheme.controlRadius)).background(palette.raised)
                    .clickable(enabled = live != null || row.state != "open", role = Role.Button) { show(row.id) }
                    .padding(PhoneTheme.space3).testTag("record-card-${row.id}"),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Icon(PhoneIcons.card, contentDescription = null, tint = if (live != null) palette.accent else palette.muted, modifier = Modifier.size(16.dp))
                Spacer(Modifier.width(PhoneTheme.space3))
                Text(row.title, style = PhoneFonts.callout, color = palette.text, modifier = Modifier.weight(1f))
            }
        }
    }
}

@Composable
private fun ActivityContent(task: PhoneTask, now: Double) {
    val palette = LocalPalette.current
    Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
        for (row in task.activityLog.orEmpty()) {
            Row(horizontalArrangement = Arrangement.spacedBy(PhoneTheme.space2)) {
                Text(row.text, style = PhoneFonts.callout, color = palette.secondary, modifier = Modifier.weight(1f))
                Text(com.getinfinitary.kit.PhoneFormats.relativeAge(row.at, now), style = PhoneFonts.micro, color = palette.muted)
            }
        }
    }
}

@Composable
private fun CrewContent(session: PhoneSession, crew: PhoneCrew?, live: PhoneCrewLive?) {
    val palette = LocalPalette.current
    Column(verticalArrangement = Arrangement.spacedBy(PhoneTheme.space3), modifier = Modifier.testTag("crew-transcript")) {
        if (crew == null) return@Column
        if (crew.earlier > 0) Text(PhoneMessages.`phoneRecordCrewEarlier`(`count` = crew.earlier), style = PhoneFonts.caption, color = palette.muted)
        if (crew.lines.isEmpty()) Text(PhoneRecordWords.crewEmpty, style = PhoneFonts.callout, color = palette.secondary)
        for (line in crew.lines) {
            Column(verticalArrangement = Arrangement.spacedBy(PhoneTheme.space2), modifier = Modifier.testTag("crew-line-${line.kind}")) {
                if (line.kind == "sent" && line.from != "captain") {
                    Text(if (line.from == "firstmate") PhoneRecordWords.crewFirstmate else PhoneRecordWords.crewApp, style = PhoneFonts.caption, color = palette.muted)
                }
                if (line.sending) {
                    Text(PhoneMessages.`phoneCommonSendingEllipsis`(), style = PhoneFonts.micro, color = palette.muted, modifier = Modifier.testTag("crew-sending"))
                }
                line.name?.let { Text("$it · ${line.target.orEmpty()}", style = PhoneFonts.mono, color = palette.muted) }
                if (line.kind == "brief" || line.kind == "report") {
                    var open by remember(line.id) { mutableStateOf(false) }
                    Text(
                        line.summary ?: (if (line.kind == "brief") PhoneRecordWords.crewBrief else PhoneMessages.`phoneRecordReport`()),
                        style = PhoneFonts.callout, color = palette.accent,
                        modifier = Modifier.clickable(role = Role.Button) { open = !open },
                    )
                    if (open) SelectionContainer { Text(line.words, style = PhoneFonts.callout, color = palette.text) }
                } else {
                    SelectionContainer {
                        Text(line.words, style = PhoneFonts.callout, color = if (line.kind == "sent" && line.from == "captain") palette.captain else palette.text)
                    }
                }
                if (line.kind == "sent" && line.from == "captain") SentRows(session, line.sentPictures, line.files.orEmpty())
            }
        }
        live?.text?.takeIf { it.isNotEmpty() }?.let { Text(it, style = PhoneFonts.callout, color = palette.secondary, modifier = Modifier.testTag("crew-live")) }
    }
}

/**
 * The Crewmate tab follows its end while the person reads there and stays where they scrolled otherwise, as the Mac's
 * and the iPhone's do (docs/ios.md): it opens at its end and the other tabs at their top, and while it follows, a new
 * line, a steer shown at the tap among them, or a view the keyboard shortens brings the end back into sight.
 */
@Composable
private fun FollowTheEnd(scroll: ScrollState, shown: String, crew: PhoneCrew?, live: PhoneCrewLive?) {
    val crewmate = shown == "crewmate"
    val reading by rememberUpdatedState(crewmate)
    var following by remember { mutableStateOf(true) }
    val slack = with(LocalDensity.current) { PhoneTheme.space2.roundToPx() }
    LaunchedEffect(scroll) {
        // A scroll at rest on the Crewmate tab decides it: the person's own, or one of the scrolls below, which end at the end.
        snapshotFlow { scroll.isScrollInProgress }.collect { moving ->
            if (!moving && reading) following = scroll.value >= scroll.maxValue - slack
        }
    }
    // A content's end is measured in the frame it composes in, so each scroll reads it a frame later.
    LaunchedEffect(shown) {
        following = true
        withFrameNanos {}
        scroll.scrollTo(if (crewmate) scroll.maxValue else 0)
    }
    val last = crew?.lines?.lastOrNull()
    val newest = listOf(crew?.lines?.size, last?.id, last?.sending, live?.text?.length)
    LaunchedEffect(newest, scroll.viewportSize) {
        if (!crewmate || !following) return@LaunchedEffect
        withFrameNanos {}
        scroll.scrollTo(scroll.maxValue)
    }
}

/** Working with how long its turn has run and Stop; Paused, Waiting on you or Idle; nothing once the task closed. */
@Composable
private fun CrewStatus(state: PhoneRecord.CrewState, live: PhoneCrewLive?, now: Double, stopping: Boolean, canChange: Boolean, stop: () -> Unit) {
    val palette = LocalPalette.current
    val words = PhoneRecord.crewWords(state) ?: return
    Row(
        Modifier.fillMaxWidth().heightIn(min = 44.dp),
        verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(PhoneTheme.space2),
    ) {
        val dot = when (state) {
            PhoneRecord.CrewState.working, PhoneRecord.CrewState.paused -> palette.accent
            PhoneRecord.CrewState.waiting -> palette.warning
            else -> palette.idle
        }
        Box(Modifier.size(7.dp).background(dot, CircleShape))
        Text(words, style = PhoneFonts.callout, color = palette.secondary, modifier = Modifier.testTag("crew-status"))
        if (state == PhoneRecord.CrewState.working) {
            live?.since?.let { since -> Text(PhoneRecord.elapsed(now - since), style = PhoneFonts.mono, color = palette.muted, modifier = Modifier.testTag("crew-elapsed")) }
            Spacer(Modifier.weight(1f))
            PhoneButton(if (stopping) PhoneRecordWords.crewStopping else PhoneRecordWords.crewStop, enabled = !stopping && canChange, tag = "crew-stop", onClick = stop)
        }
    }
}

/**
 * The Crewmate tab's box: words, and photos from the system Photo Picker, sent beside them as the Mac's box sends them.
 * Both stay across the activity being made again for a turn on its side, a new appearance or a new language.
 */
@Composable
private fun SteerBox(
    session: PhoneSession,
    // Passed in rather than read from the session inside, so a reach change redraws the box (see TaskRow).
    canChange: Boolean,
    task: PhoneTask,
    crew: PhoneCrew?,
    working: Boolean,
    busy: Boolean,
    focused: (Boolean) -> Unit,
    send: (PhoneIntent.Kind, List<JsonElement>, () -> Unit) -> Unit,
) {
    val palette = LocalPalette.current
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    val sets by session.homeTakesPictureSets.collectAsState()
    var draft by rememberSaveable(task.id) { mutableStateOf("") }
    // A photo can pass the size Android lets an activity's saved state hold, so the photos are retained in memory, not
    // saved beside the words, and go with the process.
    val photos = retain(task.id) { mutableStateListOf<PhonePhoto>() }
    var loading by remember { mutableStateOf(false) }
    var problem by remember { mutableStateOf<String?>(null) }
    val picker = rememberLauncherForActivityResult(
        PhonePictureBudget.selectionLimit(photos.map { it.data.size }, sets)
            ?.let { ActivityResultContracts.PickMultipleVisualMedia(maxOf(2, it)) } ?: ActivityResultContracts.PickMultipleVisualMedia(),
    ) { picked ->
        if (picked.isEmpty()) return@rememberLauncherForActivityResult
        scope.launch {
            loading = true
            problem = addPickedPhotos(context.contentResolver, picked, { photos }, { photos.add(it) }, sets, PhoneMessages.`phoneComposerPhotoFailed`())
            loading = false
        }
    }
    val sendable = (draft.isNotBlank() || photos.isNotEmpty()) && !busy && !loading && canChange

    fun steer() {
        if (!sendable) return
        if (draft.length > PhoneLimits.steer) { problem = PhoneMessages.`phoneRecordSteerTooLong`(); return }
        val words = draft
        val pictures = photos.toList()
        val args = mutableListOf<JsonElement>(JsonPrimitive(task.id), JsonPrimitive(words))
        if (pictures.isNotEmpty()) args += JsonObject(mapOf("images" to JsonArray(pictures.map { it.wire })))
        val before = PhoneIntentLedger.captainSteers(crew)
        draft = ""; photos.clear(); problem = null
        send(PhoneIntent.Kind.Steer(task.id, words, before), args) {
            if (draft.isEmpty()) draft = words
            val kept = PhonePictureBudget.kept(pictures + photos, sets) { it.data.size }
            photos.clear(); photos.addAll(kept)
        }
    }

    Column(verticalArrangement = Arrangement.spacedBy(PhoneTheme.space2)) {
        if (photos.isNotEmpty()) PhotoChips(photos, "steer-photo-chip") { photos.remove(it) }
        Row(
            Modifier.fillMaxWidth().background(palette.surface, CircleShape).border(1.dp, palette.line, CircleShape).padding(horizontal = PhoneTheme.space2),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            IconButton(
                onClick = { picker.launch(PickVisualMediaRequest(ActivityResultContracts.PickVisualMedia.ImageOnly)) },
                enabled = !loading && !busy && canChange && PhonePictureBudget.hasRoom(photos.map { it.data.size }, sets),
                modifier = Modifier.size(44.dp).testTag("steer-photos").semantics { contentDescription = PhoneMessages.`phoneComposerPhotos`() },
            ) { Icon(PhoneIcons.image, contentDescription = null, tint = palette.secondary, modifier = Modifier.size(18.dp)) }
            Box(Modifier.weight(1f).padding(vertical = PhoneTheme.space2), contentAlignment = Alignment.CenterStart) {
                if (draft.isEmpty()) Text(if (working) PhoneRecordWords.crewPlaceholderWorking else PhoneRecordWords.crewPlaceholderIdle,
                    style = PhoneFonts.callout, color = palette.muted, maxLines = 1)
                BasicTextField(
                    draft, { draft = it; problem = null }, maxLines = 4,
                    textStyle = PhoneFonts.callout.copy(color = palette.text), cursorBrush = SolidColor(palette.accent),
                    modifier = Modifier.fillMaxWidth().testTag("steer-box").semantics { contentDescription = PhoneRecordWords.crewField }
                        .onFocusChanged { focused(it.isFocused) }
                        .onPreviewKeyEvent { event ->
                            if (event.type == KeyEventType.KeyDown && event.key == Key.Enter && (event.isCtrlPressed || event.isMetaPressed)) { steer(); true } else false
                        },
                )
            }
            IconButton(
                onClick = ::steer, enabled = sendable,
                modifier = Modifier.size(44.dp).testTag("steer-task").semantics { contentDescription = PhoneMessages.`phoneRecordSteer`() },
            ) { Icon(PhoneIcons.send, contentDescription = null, tint = if (sendable) palette.accent else palette.muted, modifier = Modifier.size(18.dp)) }
        }
        val line = if (loading) PhoneMessages.`phoneComposerAddingPhotos`() else problem
        line?.let { Text(it, style = PhoneFonts.caption, color = if (problem != null) palette.warning else palette.secondary) }
    }
}

/** The Mac's record bar: Drop task or Decline at the leading edge, the next step at the trailing edge. */
@Composable
private fun RecordBar(
    task: PhoneTask,
    bar: PhoneRecord.Bar,
    dropping: Boolean,
    busy: String?,
    canChange: Boolean,
    drop: (PhoneRecord.End) -> Unit,
    cancelDrop: () -> Unit,
    confirmDrop: (PhoneRecord.End) -> Unit,
    dismiss: () -> Unit,
    next: (PhoneRecord.Next) -> Unit,
) {
    val palette = LocalPalette.current
    val end = bar.end
    if (dropping && end != null && end != PhoneRecord.End.dismissQuestion) {
        Text(PhoneRecord.dropQuestion(task, end), style = PhoneFonts.callout, color = palette.secondary, modifier = Modifier.testTag("drop-question"))
        Row(horizontalArrangement = Arrangement.spacedBy(PhoneTheme.space2)) {
            PhoneButton(PhoneRecordWords.dropCancel, enabled = busy == null, tag = "drop-cancel", onClick = cancelDrop)
            Spacer(Modifier.weight(1f))
            PhoneButton(PhoneRecordWords.dropTask, danger = true, enabled = busy == null && canChange, tag = "drop-confirm") { confirmDrop(end) }
        }
        return
    }
    PhoneRecord.startNotice(task)?.let { Text(it, style = PhoneFonts.callout, color = palette.warning, modifier = Modifier.testTag("record-start-notice")) }
    Row(verticalAlignment = Alignment.CenterVertically) {
        when (end) {
            PhoneRecord.End.dismissQuestion -> PhoneButton(PhoneMessages.`cardDecline`(), enabled = busy == null && canChange, tag = "dismiss-question", onClick = dismiss)
            PhoneRecord.End.dropTask, PhoneRecord.End.stopTask -> PhoneButton(PhoneRecordWords.dropTask, enabled = busy == null && canChange, tag = "drop-task") { drop(end) }
            null -> {}
        }
        Spacer(Modifier.weight(1f))
        bar.next?.let { step ->
            val tag = when (step) {
                PhoneRecord.Next.starting -> "record-starting"
                PhoneRecord.Next.showCard -> "show-card"
                PhoneRecord.Next.answerDone -> "record-answer-done"
                PhoneRecord.Next.startAgain -> "start-again"
                else -> step.move ?: "start-task"
            }
            val label = if (busy == tag) PhoneMessages.`phoneCommonSendingEllipsis`() else step.label
            PhoneButton(
                label, primary = true, tag = tag,
                enabled = busy == null && canChange && step != PhoneRecord.Next.starting && !(bar.blocked && step in BLOCKED_STEPS),
            ) { next(step) }
        }
    }
}

/** The steps a still-open wait holds back, as the Mac's record disables them; Show the card and Done stay pressable. */
private val BLOCKED_STEPS = setOf(PhoneRecord.Next.start, PhoneRecord.Next.tryAgain, PhoneRecord.Next.`continue`, PhoneRecord.Next.startAgain)
