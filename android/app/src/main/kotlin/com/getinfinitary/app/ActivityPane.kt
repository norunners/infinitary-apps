package com.getinfinitary.app

import kotlinx.coroutines.flow.filter
import kotlinx.coroutines.flow.drop
import androidx.compose.runtime.snapshotFlow
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.text.selection.SelectionContainer
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.derivedStateOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableDoubleStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.text.style.TextDecoration
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import com.getinfinitary.kit.ActivityLine
import com.getinfinitary.kit.PhoneFormats
import com.getinfinitary.kit.PhoneMessages
import com.getinfinitary.kit.PhoneProjectFocus
import com.getinfinitary.kit.PhoneSession
import kotlinx.coroutines.delay
import kotlinx.serialization.json.JsonArray

/**
 * Activity as the Mac's panel draws it, with the Mac's own words: the newest line at the bottom, each line its dot, its
 * key, its words cut with "…" and its age. The list opens at its newest line and follows each new one while the reader
 * is at the bottom; once they scroll up it stays where they read. A press on a line shows its summary; a press on its
 * key opens the task's record.
 */
@Composable
fun ActivityPane(session: PhoneSession, focus: ProjectFocus, frosted: Boolean, openTask: (String) -> Unit, modifier: Modifier) {
    val palette = LocalPalette.current
    val feed by session.feed.collectAsState()
    val mac by session.mac.collectAsState()
    val board by session.taskBoard.collectAsState()
    val all = remember(feed, mac.name) {
        (feed as? JsonArray).orEmpty().mapNotNull { runCatching { ActivityLine.read(it, mac.name) }.getOrNull() }
    }
    val lines = remember(all, focus.key) { PhoneProjectFocus.lines(all, focus.key) }
    var summary by remember { mutableStateOf<ActivityLine?>(null) }
    // Ages move on once a minute, as the Mac's do.
    var now by remember { mutableDoubleStateOf(System.currentTimeMillis().toDouble()) }
    LaunchedEffect(Unit) { while (true) { delay(60_000); now = System.currentTimeMillis().toDouble() } }

    val state = rememberLazyListState()
    val atBottom by remember { derivedStateOf { state.layoutInfo.visibleItemsInfo.lastOrNull()?.index == state.layoutInfo.totalItemsCount - 1 } }
    var pinned by remember { mutableStateOf(true) }
    // Only the end of a scroll moves the pin: read at first composition, before the list is laid out at its newest line,
    // the list would read as scrolled up and never open at the bottom.
    LaunchedEffect(state) {
        snapshotFlow { state.isScrollInProgress }.drop(1).filter { !it }
            .collect { pinned = atBottom || state.layoutInfo.totalItemsCount == 0 }
    }
    // The list's height changes too when the reach line above it comes or goes; the newest line stays in view.
    val viewport by remember { derivedStateOf { state.layoutInfo.viewportSize } }
    LaunchedEffect(lines.size, lines.lastOrNull()?.at, lines.lastOrNull()?.text, viewport) {
        if (pinned && lines.isNotEmpty()) state.scrollToItem(lines.lastIndex)
    }

    fun taskOf(key: String?) = key?.let { k -> board?.tasks?.firstOrNull { it.key == k } }
    // A key the board read without its closed rows does not list may be work closed this week: those are read, and the
    // key opens once they arrive.
    var asked by remember { mutableStateOf<String?>(null) }
    LaunchedEffect(board, asked) { taskOf(asked)?.let { asked = null; openTask(it.id) } }
    fun openKey(key: String) {
        val task = taskOf(key)
        if (task != null) openTask(task.id) else if (board?.closedLeftOut != null) { asked = key; session.readClosedRows() }
    }

    Box(modifier.testTag("activity-pane")) {
        if (lines.isEmpty()) {
            Text(PhoneMessages.`phoneActivityEmpty`(), style = PhoneFonts.callout, color = palette.muted,
                modifier = Modifier.padding(PhoneTheme.space4).testTag("activity-empty"))
        }
        LazyColumn(Modifier.fillMaxWidth().widthIn(max = 720.dp), state = state, contentPadding = PaddingValues(PhoneTheme.space4)) {
            itemsIndexed(lines) { index, line ->
                Row(
                    Modifier.fillMaxWidth().clickable(role = Role.Button) { summary = line }.padding(vertical = 6.dp).testTag("activity-line-$index"),
                    verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(PhoneTheme.space2),
                ) {
                    Box(Modifier.size(6.dp).background(tone(line.kind), CircleShape))
                    line.taskKey?.let { key ->
                        val opens = taskOf(key) != null || board?.closedLeftOut != null
                        Text(
                            key, style = PhoneFonts.micro.copy(textDecoration = if (opens) TextDecoration.Underline else null),
                            color = palette.muted,
                            modifier = if (opens) Modifier.clickable(role = Role.Button) { openKey(key) }
                                .semantics { stateDescription = PhoneMessages.`phoneActivityOpenTaskHint`() }.testTag("activity-key") else Modifier,
                        )
                    }
                    Text(line.text, style = PhoneFonts.callout, color = palette.secondary, maxLines = 1, overflow = TextOverflow.Ellipsis,
                        modifier = Modifier.weight(1f).testTag("activity-text"))
                    Text(PhoneFormats.relativeAge(line.at, now), style = PhoneFonts.micro, color = palette.muted,
                        modifier = Modifier.semantics { contentDescription = PhoneFormats.dateTime(line.at) })
                }
            }
        }
    }

    summary?.let { line ->
        val task = taskOf(line.taskKey)
        val project = task?.let { t -> board?.projects?.firstOrNull { it.id == t.projectId }?.name }
        PhoneSheet(frosted = frosted, onClose = { summary = null }) {
            Column(
                Modifier.fillMaxWidth().verticalScroll(rememberScrollState()).padding(PhoneTheme.space5).testTag("activity-summary"),
                verticalArrangement = Arrangement.spacedBy(PhoneTheme.space3),
            ) {
                Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(PhoneTheme.space2)) {
                    line.taskKey?.let { Text(it, style = PhoneFonts.micro, color = palette.muted) }
                    Box(Modifier.size(6.dp).background(tone(line.kind), CircleShape))
                    Text(PhoneFormats.dateTime(line.at), style = PhoneFonts.micro, color = palette.muted)
                }
                SelectionContainer {
                    Text(line.text, style = PhoneFonts.body, color = palette.text, modifier = Modifier.testTag("activity-summary-text"))
                }
                if (task != null) {
                    Fact(PhoneMessages.`phoneActivityTask`(), task.title)
                    project?.let { Fact(PhoneMessages.`phoneActivityProject`(), it) }
                }
            }
        }
    }
}

@Composable
private fun Fact(label: String, value: String) {
    val palette = LocalPalette.current
    Row {
        Text(label.uppercase(), style = PhoneFonts.micro, color = palette.muted, modifier = Modifier.width(64.dp))
        Spacer(Modifier.width(PhoneTheme.space3))
        Text(value, style = PhoneFonts.callout, color = palette.secondary)
    }
}

@Composable
private fun tone(kind: String): Color {
    val palette = LocalPalette.current
    return when (kind) {
        "ok" -> palette.accent
        "warn" -> palette.warning
        "danger" -> palette.danger
        "you" -> palette.captain
        else -> palette.muted
    }
}
