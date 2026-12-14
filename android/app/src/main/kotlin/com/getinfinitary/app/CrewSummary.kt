package com.getinfinitary.app

import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableDoubleStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import com.getinfinitary.kit.PhoneMessages
import com.getinfinitary.kit.PhoneReach
import com.getinfinitary.kit.PhoneSession
import com.getinfinitary.kit.PhoneTask
import com.getinfinitary.kit.PhoneTaskFacts
import com.getinfinitary.kit.PhoneTaskRowWords
import kotlinx.coroutines.delay

/**
 * A crewmate's summary, the desktop's crew summary (src/renderer/src/character/crew/CrewSummary.tsx and
 * design/core/TaskFacts.tsx) in its words and order, as the iPhone's `PhoneCrewSummary`: the board row at once, then the
 * task record's own read, live. A key shows that task here; Open task opens its record. Reasoning, its footnote, the
 * check counts and a refusal's reason are the record's, so the summary leaves them out.
 */
@OptIn(ExperimentalLayoutApi::class)
@Composable
fun CrewSummary(
    session: PhoneSession,
    task: PhoneTask,
    /** The board's tasks, which name its blockers, the task it reviews, its program and a program's parts. */
    tasks: List<PhoneTask>,
    show: (PhoneTask) -> Unit,
    open: (PhoneTask) -> Unit,
) {
    val palette = LocalPalette.current
    val reach by session.reach.collectAsState()
    val board by session.taskBoard.collectAsState()
    // The record's read for the task shown, null when it could not be read.
    var read by remember { mutableStateOf<Pair<String, PhoneTask?>?>(null) }
    var now by remember { mutableDoubleStateOf(System.currentTimeMillis().toDouble()) }
    LaunchedEffect(task.id, reach) {
        if (reach != PhoneReach.InReach) return@LaunchedEffect
        // Only the open summary polls the record, as the open task record does; the board follows pushes.
        while (true) {
            read = task.id to attempt { PhoneTask.read(session.readDetail(task.id)) }.getOrNull()
            now = System.currentTimeMillis().toDouble()
            delay(1_000)
        }
    }
    val answered = read?.takeIf { it.first == task.id }
    val shown = answered?.second ?: task
    val facts = PhoneTaskFacts(shown, modelName = { shown.modelLabel ?: modelTail(it) }, unreadable = answered != null && answered.second == null)
    val project = listOfNotNull(board?.projects.orEmpty().firstOrNull { it.id == task.projectId }?.name, task.place?.where)
        .filter { it.isNotEmpty() }.joinToString(" · ")
    val plan = if (facts.status.mark == "done" || facts.status.mark == "dropped") null else facts.plan?.takeIf { it.items.isNotEmpty() }

    Column(
        Modifier.fillMaxWidth().verticalScroll(rememberScrollState())
            .padding(start = 20.dp, end = 20.dp, top = PhoneTheme.space2, bottom = PhoneTheme.space4).testTag("crew-preview"),
    ) {
        // The head: the key, a pinned task's pin, the status mark and its words.
        Row(Modifier.padding(bottom = 10.dp), horizontalArrangement = Arrangement.spacedBy(PhoneTheme.space2), verticalAlignment = Alignment.CenterVertically) {
            Text(facts.key, style = PhoneFonts.micro, color = palette.muted, maxLines = 1)
            if (task.pinnedAt != null) {
                Icon(PhoneIcons.pin, contentDescription = PhoneTaskRowWords.pinned, tint = palette.muted, modifier = Modifier.size(12.dp).testTag("crew-summary-pinned"))
            }
            TaskMark(facts.status)
            Text(facts.status.label, style = PhoneFonts.subheadline, color = palette.secondary, modifier = Modifier.testTag("crew-summary-status"))
        }
        task.reviewOf?.let { builderID ->
            val builder = tasks.firstOrNull { it.id == builderID }
            KeyRow(PhoneMessages.`crewSummaryReviewing`(), "crew-summary-reviewing") {
                if (builder != null) KeyButton(builder.key) { show(builder) }
                else Text(PhoneMessages.`crewSummaryAnotherTask`(), style = PhoneFonts.micro, color = palette.secondary)
            }
        }
        task.parentId?.let { parentID -> tasks.firstOrNull { it.id == parentID && it.program == true } }?.let { program ->
            KeyRow(PhoneMessages.`crewSummaryPartOf`(), "crew-summary-part-of") { KeyButton(program.key) { show(program) } }
        }
        if (task.blockedBy.isNotEmpty()) {
            // Each blocker by its key only; when each wait was recorded is the task record's.
            KeyRow(PhoneMessages.`crewSummaryBlockedBy`(), "crew-summary-blocked") {
                for (key in task.blockedBy) {
                    val blocker = tasks.firstOrNull { it.key == key }
                    if (blocker != null) KeyButton(key) { show(blocker) } else Text(key, style = PhoneFonts.micro, color = palette.secondary)
                }
            }
        }
        if (task.program == true) Parts(task, tasks, show)
        Column(verticalArrangement = Arrangement.spacedBy(ROW_GAP)) {
            FactRow(PhoneMessages.`uiTaskFactsTask`()) {
                Text(facts.title, style = PhoneFonts.subheadline, fontWeight = FontWeight.Medium, color = palette.text, modifier = Modifier.testTag("crew-summary-task"))
            }
            if (project.isNotEmpty()) FactRow(PhoneMessages.`uiTaskFactsProject`()) {
                Text(project, style = PhoneFonts.subheadline, fontWeight = FontWeight.Medium, color = palette.text, modifier = Modifier.testTag("crew-summary-project"))
            }
            // Held open while the record is read, so the sheet does not jump.
            if (!facts.read || facts.now != null) FactRow(PhoneMessages.`uiTaskFactsNow`()) {
                Row(horizontalArrangement = Arrangement.spacedBy(PhoneTheme.space2), verticalAlignment = Alignment.CenterVertically) {
                    val current = facts.now
                    if (current != null) {
                        Text(current.text, style = PhoneFonts.subheadline, color = palette.secondary, maxLines = 1, overflow = TextOverflow.Ellipsis,
                            modifier = Modifier.weight(1f, fill = false).testTag("crew-summary-now"))
                        Text(PhoneTaskFacts.relativeAge(current.at, maxOf(now, current.at)), style = PhoneFonts.micro, color = palette.muted, maxLines = 1)
                    } else Text(" ", style = PhoneFonts.subheadline)
                }
            }
            plan?.let { shownPlan ->
                val counts = PhoneTaskFacts.planCounts(shownPlan.items)
                FactRow(PhoneMessages.`uiTaskFactsProgress`()) {
                    Row(horizontalArrangement = Arrangement.spacedBy(PhoneTheme.space2), verticalAlignment = Alignment.CenterVertically) {
                        Text(PhoneMessages.`uiTaskFactsPlanCount`(`done` = counts.done.toString(), `total` = counts.total.toString()), style = PhoneFonts.micro, color = palette.muted, maxLines = 1)
                        if (counts.skipped > 0) Text(PhoneMessages.`uiTaskFactsPlanSkipped`(`count` = counts.skipped), style = PhoneFonts.micro, color = palette.muted, maxLines = 1)
                        Text("·", style = PhoneFonts.subheadline, color = palette.muted)
                        Text(
                            counts.current ?: if (counts.done == counts.total) PhoneMessages.`uiTaskFactsAllDone`() else PhoneMessages.`uiTaskFactsBetweenItems`(),
                            style = PhoneFonts.subheadline, color = palette.secondary, maxLines = 1, overflow = TextOverflow.Ellipsis,
                            modifier = Modifier.weight(1f, fill = false).testTag("crew-summary-plan"),
                        )
                        shownPlan.at?.let { at -> Text(PhoneTaskFacts.relativeAge(at, maxOf(now, at)), style = PhoneFonts.micro, color = palette.muted, maxLines = 1) }
                    }
                }
            }
        }
        plan?.let { PlanDots(PhoneTaskFacts.planNodes(it.items)) }
        if (facts.model != null || facts.delivery != null || facts.priority != null) Strip(facts, now)
        Row(Modifier.padding(top = PhoneTheme.space4)) {
            PhoneButton(PhoneMessages.`phoneCrewSummaryOpenTask`(), tag = "open-crew-task") { open(shown) }
        }
    }
}

/** The host's own name for a model the catalog does not name: the id after its provider. */
private fun modelTail(model: String): String = model.substringAfter('/')

/** One fact: its small label in a fixed column on the first line of its value, as the iPhone sets it, its value beside it. */
@Composable
private fun FactRow(label: String, value: @Composable () -> Unit) {
    Row(horizontalArrangement = Arrangement.spacedBy(LABEL_GAP)) {
        FactLabel(label, Modifier.width(LABEL_WIDTH).alignByBaseline())
        Box(Modifier.weight(1f).alignByBaseline()) { value() }
    }
}

@Composable
private fun FactLabel(text: String, modifier: Modifier = Modifier) {
    Text(text.uppercase(), style = PhoneFonts.micro, color = LocalPalette.current.muted, maxLines = 1, modifier = modifier)
}

/** Reviewing, Part of and Blocked by: a small label, then each key, which shows that task here. */
@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun KeyRow(label: String, tag: String, keys: @Composable () -> Unit) {
    FlowRow(
        Modifier.fillMaxWidth().padding(bottom = 10.dp).testTag(tag),
        horizontalArrangement = Arrangement.spacedBy(6.dp), verticalArrangement = Arrangement.spacedBy(6.dp),
    ) {
        Text(label, style = PhoneFonts.micro, color = LocalPalette.current.muted)
        keys()
    }
}

/**
 * A task's key that shows that task in the summary. It keeps its text's height so a wrapped row of keys stays close, as
 * on the iPhone: Compose already widens a touch on a node smaller than the 48 dp minimum touch target.
 */
@Composable
private fun KeyButton(key: String, show: () -> Unit) {
    Box(Modifier.clickable(role = Role.Button, onClick = show), contentAlignment = Alignment.Center) {
        Text(key, style = PhoneFonts.micro, color = LocalPalette.current.secondary)
    }
}

/** A program's parts: the counts, one bar with each state's share, and each running part's key. */
@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun Parts(program: PhoneTask, tasks: List<PhoneTask>, show: (PhoneTask) -> Unit) {
    val palette = LocalPalette.current
    val parts = tasks.filter { it.parentId == program.id && it.kind == "work" && it.reviewOf == null && it.status != "dropped" }
        .sortedWith(compareBy<PhoneTask>({ it.createdAt }, { it.key }))
    val finished = parts.count { it.status == "done" }
    val running = parts.filter { it.status == "active" }
    val waiting = parts.count { it.status == "open" }
    val total = finished + running.size + waiting
    if (total == 0) return
    Column(Modifier.padding(bottom = 10.dp)) {
        FactRow(PhoneMessages.`crewSummaryParts`()) {
            Text(
                PhoneMessages.`crewPartsCount`(`finished` = finished.toString(), `running` = running.size.toString(), `waiting` = waiting.toString()),
                style = PhoneFonts.subheadline, color = palette.secondary, modifier = Modifier.testTag("crew-program-counts"),
            )
        }
        Row(
            Modifier.fillMaxWidth().padding(start = LABEL_WIDTH + LABEL_GAP, top = 5.dp).height(3.dp).clearAndSetSemantics {},
            horizontalArrangement = Arrangement.spacedBy(2.dp),
        ) {
            for ((part, count) in listOf("finished" to finished, "running" to running.size, "waiting" to waiting).filter { it.second > 0 }) {
                val shape = RoundedCornerShape(2.dp)
                val bar = Modifier.weight(count.toFloat()).height(3.dp)
                Box(if (part == "waiting") bar.border(1.dp, palette.lineStrong, shape) else bar.background(if (part == "finished") palette.muted else palette.accent, shape))
            }
        }
        if (running.isNotEmpty()) {
            Spacer(Modifier.height(ROW_GAP))
            FactRow(PhoneMessages.`crewSummaryRunning`()) {
                FlowRow(horizontalArrangement = Arrangement.spacedBy(10.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
                    for (part in running) {
                        Row(verticalAlignment = Alignment.CenterVertically) {
                            KeyButton(part.key) { show(part) }
                            part.place?.where?.takeIf { it.isNotEmpty() }?.let { Text(" $it", style = PhoneFonts.micro, color = palette.muted) }
                        }
                    }
                }
            }
        }
    }
}

/**
 * The footer, one row that never wraps: the model with its level's badge, then the change with its checks as one state
 * and its time; a priority other than normal and a review's verdict take a second row.
 */
@Composable
private fun Strip(facts: PhoneTaskFacts, now: Double) {
    val palette = LocalPalette.current
    val change = facts.delivery?.change
    val checks = facts.delivery?.checks
    val review = facts.delivery?.review
    Column(Modifier.fillMaxWidth().padding(top = 10.dp)) {
        Box(Modifier.fillMaxWidth().height(1.dp).background(palette.line))
        Spacer(Modifier.height(10.dp))
        Column(verticalArrangement = Arrangement.spacedBy(PhoneTheme.space2)) {
            if (facts.model != null || change != null || checks != null) {
                Row(horizontalArrangement = Arrangement.spacedBy(PhoneTheme.space4)) {
                    facts.model?.let { model ->
                        Cell(PhoneMessages.`uiTaskFactsModel`(), Modifier.weight(1f, fill = false)) {
                            Row(horizontalArrangement = Arrangement.spacedBy(PhoneTheme.space2), verticalAlignment = Alignment.CenterVertically) {
                                Text(model, style = PhoneFonts.subheadline, color = palette.secondary, maxLines = 1, overflow = TextOverflow.Ellipsis,
                                    modifier = Modifier.weight(1f, fill = false).testTag("crew-summary-model"))
                                facts.tier?.let { SlotBadge(it) }
                            }
                        }
                    }
                    if (change != null || checks != null) {
                        Cell(change?.noun ?: PhoneMessages.`uiTaskFactsChecks`(), Modifier.weight(1f, fill = false)) {
                            Row(horizontalArrangement = Arrangement.spacedBy(PhoneTheme.space2), verticalAlignment = Alignment.CenterVertically) {
                                change?.let {
                                    Text(it.label ?: it.noun, style = PhoneFonts.subheadline, color = palette.secondary, maxLines = 1, overflow = TextOverflow.Ellipsis,
                                        modifier = Modifier.weight(1f, fill = false).testTag("crew-summary-change"))
                                }
                                checks?.let {
                                    Row(horizontalArrangement = Arrangement.spacedBy(4.dp), verticalAlignment = Alignment.CenterVertically) {
                                        FactDot(it.dot)
                                        Text(it.stateWords(now), style = PhoneFonts.subheadline, color = palette.secondary, maxLines = 1, modifier = Modifier.testTag("crew-summary-checks"))
                                    }
                                }
                            }
                        }
                    }
                }
            }
            if (facts.priority != null || review != null) {
                Row(horizontalArrangement = Arrangement.spacedBy(PhoneTheme.space4)) {
                    facts.priority?.let { priority ->
                        Cell(PhoneMessages.`uiTaskFactsPriority`()) {
                            Text(priority, style = PhoneFonts.subheadline, color = palette.secondary, modifier = Modifier.testTag("crew-summary-priority"))
                        }
                    }
                    review?.let {
                        Cell(PhoneMessages.`uiTaskFactsReview`()) {
                            Row(horizontalArrangement = Arrangement.spacedBy(4.dp), verticalAlignment = Alignment.CenterVertically) {
                                FactDot(it.dot)
                                Text(it.words, style = PhoneFonts.subheadline, color = palette.secondary, modifier = Modifier.testTag("crew-summary-review"))
                            }
                        }
                    }
                }
            }
        }
    }
}

@Composable
private fun Cell(label: String, modifier: Modifier = Modifier, value: @Composable () -> Unit) {
    Column(modifier, verticalArrangement = Arrangement.spacedBy(5.dp)) {
        FactLabel(label)
        value()
    }
}

/** A fact cell's state at 10 dp, as the Mac's FactDot: a disc with a tick, cross or bang, or a ring. */
@Composable
private fun FactDot(state: String) {
    val palette = LocalPalette.current
    Canvas(Modifier.size(10.dp).clearAndSetSemantics {}) {
        val unit = size.width / 10f
        val center = Offset(5 * unit, 5 * unit)
        val fill: Color = when (state) {
            "ok" -> palette.ok
            "failed" -> palette.danger
            "warn" -> palette.warning
            else -> {
                drawCircle(if (state == "running") palette.accent else palette.idle, 4 * unit, center, style = Stroke(1.5f * unit))
                return@Canvas
            }
        }
        drawCircle(fill, 4.5f * unit, center)
        val mark = Path()
        when (state) {
            "ok" -> { mark.moveTo(3 * unit, 5.2f * unit); mark.lineTo(4.4f * unit, 6.6f * unit); mark.lineTo(7.2f * unit, 3.7f * unit) }
            "failed" -> {
                mark.moveTo(3.4f * unit, 3.4f * unit); mark.lineTo(6.6f * unit, 6.6f * unit)
                mark.moveTo(6.6f * unit, 3.4f * unit); mark.lineTo(3.4f * unit, 6.6f * unit)
            }
            else -> { mark.moveTo(5 * unit, 2.6f * unit); mark.lineTo(5 * unit, 5.6f * unit); mark.moveTo(5 * unit, 7.2f * unit); mark.lineTo(5 * unit, 7.4f * unit) }
        }
        drawPath(mark, palette.surface, style = Stroke(1.4f * unit, cap = StrokeCap.Round))
    }
}

/** The level - Premium, Hard, Normal, Simple - as four rising bars and its word, in the level's own color. */
@Composable
private fun SlotBadge(slot: String) {
    val palette = LocalPalette.current
    val (label, color, bars) = when (slot) {
        "premium" -> Triple(PhoneMessages.`uiSlotPremium`(), palette.slotPremium, 4)
        "high" -> Triple(PhoneMessages.`uiSlotHigh`(), palette.slotHigh, 3)
        "low" -> Triple(PhoneMessages.`uiSlotLow`(), palette.slotLow, 1)
        else -> Triple(PhoneMessages.`uiSlotMedium`(), palette.slotMedium, 2)
    }
    Row(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalAlignment = Alignment.CenterVertically) {
        Row(horizontalArrangement = Arrangement.spacedBy(2.dp), verticalAlignment = Alignment.Bottom) {
            for (i in 0 until 4) Box(Modifier.width(3.dp).height((4 + i * 2).dp).background(if (i < bars) color else palette.raised, RoundedCornerShape(1.dp)))
        }
        Text(label.uppercase(), style = PhoneFonts.micro, fontWeight = FontWeight.Medium, color = color, maxLines = 1)
    }
}

/**
 * The plan on the line (PlanDots): one dot per item with its short label under it, the line filled in behind the
 * finished dots. Past eight dots the labels stagger above and below.
 */
@Composable
private fun PlanDots(nodes: List<PhoneTaskFacts.PlanNode>) {
    val palette = LocalPalette.current
    val stagger = nodes.size > 8
    val markY = if (stagger) 15.dp else 0.dp
    BoxWithConstraints(
        Modifier.fillMaxWidth().padding(top = 8.dp, start = 2.dp, end = 2.dp).height(markY + 12.dp + 15.dp)
            .testTag("crew-summary-plan-dots").clearAndSetSemantics {},
    ) {
        val column = maxWidth / maxOf(1, nodes.size)
        Canvas(Modifier.fillMaxWidth().height(markY + 12.dp)) {
            val step = size.width / maxOf(1, nodes.size)
            val y = markY.toPx() + 6.dp.toPx()
            nodes.forEachIndexed { index, node ->
                val center = step * (index + 0.5f)
                if (index > 0) {
                    drawLine(if (nodes[index - 1].state == "done") palette.muted else palette.lineStrong,
                        Offset(center - step + 6.dp.toPx(), y), Offset(center - 6.dp.toPx(), y), 1.dp.toPx())
                }
                val unit = 12.dp.toPx() / 16f
                when (node.state) {
                    "skipped" -> drawLine(palette.muted, Offset(center - 4 * unit, y), Offset(center + 4 * unit, y), 1.5f * unit, StrokeCap.Round)
                    "done" -> drawCircle(palette.secondary, 4 * unit, Offset(center, y))
                    "current" -> {
                        drawCircle(palette.accentDim, 5 * unit, Offset(center, y))
                        drawCircle(palette.accent, 5 * unit, Offset(center, y), style = Stroke(1.8f * unit))
                    }
                    else -> drawCircle(palette.idle, 4 * unit, Offset(center, y), style = Stroke(1.2f * unit))
                }
            }
        }
        nodes.forEachIndexed { index, node ->
            val above = stagger && index % 2 == 0
            val room = if (stagger) column * 2 - 6.dp else column - 4.dp
            val first = stagger && index == 0
            val last = stagger && index == nodes.size - 1
            val left = when {
                first -> column * index
                last -> column * (index + 1) - room
                else -> column * index + column / 2 - room / 2
            }
            Text(
                node.short, style = PhoneFonts.caption, maxLines = 1, overflow = TextOverflow.Ellipsis,
                textAlign = if (first) TextAlign.Start else if (last) TextAlign.End else TextAlign.Center,
                fontWeight = if (node.state == "current") FontWeight.Medium else FontWeight.Normal,
                color = when (node.state) { "current" -> palette.text; "done" -> palette.secondary; else -> palette.muted },
                modifier = Modifier.offset(x = left, y = if (above) 0.dp else markY + 12.dp).width(room),
            )
        }
    }
}

private val LABEL_WIDTH = 66.dp
private val LABEL_GAP = 10.dp
private val ROW_GAP = 6.dp
