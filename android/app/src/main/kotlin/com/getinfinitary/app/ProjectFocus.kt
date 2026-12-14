package com.getinfinitary.app

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusProperties
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import com.getinfinitary.kit.PhoneBoard
import com.getinfinitary.kit.PhoneCard
import com.getinfinitary.kit.PhoneMessages
import com.getinfinitary.kit.PhoneProjectFocus
import com.getinfinitary.kit.PhoneSaved
import com.getinfinitary.kit.PhoneSession

/**
 * The phone's own project focus, picked from the Filter button (`PhoneProjectFocus`, docs/project-focus.md): it narrows
 * Tasks, Activity and Home's cards to one project. It is saved on the phone for the computer it was picked on, so a
 * relaunch opens on it; a project that leaves the board lets go by itself.
 */
class ProjectFocus(
    val board: PhoneBoard?,
    val pills: PhoneProjectFocus.Pills,
    /** The project in focus, or null for All projects. */
    val focus: String?,
    private val letThrough: PhoneProjectFocus.LetThrough,
    private val pick: (String?) -> Unit,
    private val point: (String) -> Unit,
) {
    /** The Filter button shows only while there is a choice, two projects or more. */
    val offered: Boolean get() = pills.shown
    val pill: PhoneProjectFocus.Pill? get() = pills.projects.firstOrNull { it.id == focus }
    /** The focused project's key, which every one of its tasks' keys starts with. */
    val key: String? get() = PhoneProjectFocus.key(focus, board)
    val waitingElsewhere: Int get() = PhoneProjectFocus.waitingElsewhere(pills, focus)

    fun choose(project: String?) = pick(project)

    /** A card the person pointed at from Tasks or Activity comes forward on Home without moving the focus. */
    fun letThrough(card: String) = point(card)

    /** Home's cards without those the focus holds back. */
    fun cards(cards: List<PhoneCard>): List<PhoneCard> = PhoneProjectFocus.shown(cards, focus, board, letThrough)
}

@Composable
fun rememberProjectFocus(session: PhoneSession): ProjectFocus {
    val context = LocalContext.current
    val saved: PhoneSaved = remember { PreferencesSaved(context) }
    val board by session.taskBoard.collectAsState()
    val mac by session.mac.collectAsState()
    var picked by remember(mac.pin) { mutableStateOf(PhoneProjectFocus.saved(mac.pin, saved)) }
    var through by remember(mac.pin) { mutableStateOf(PhoneProjectFocus.LetThrough()) }
    val pills = remember(board) { board?.let(PhoneProjectFocus::pills) ?: PhoneProjectFocus.Pills.none }
    val focus = PhoneProjectFocus.held(picked, board)
    return ProjectFocus(
        board, pills, focus, through,
        pick = { project ->
            // As on the iPhone, a card pointed at stays only until the focus changes, so All projects and back holds it again.
            if (project != picked) through = PhoneProjectFocus.LetThrough()
            picked = project
            PhoneProjectFocus.save(project, mac.pin, saved)
        },
        point = { card -> through = through.point(card, focus) },
    )
}

/** The pill under the bar while a project is in focus: its name, × to show every project, and what waits elsewhere. */
@Composable
fun FocusRow(session: PhoneSession, focus: ProjectFocus, openFilter: () -> Unit) {
    val palette = LocalPalette.current
    val pill = focus.pill ?: return
    Row(
        Modifier.fillMaxWidth().padding(horizontal = PhoneTheme.space4, vertical = 4.dp).testTag("focus-row"),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Row(
            Modifier.clip(RoundedCornerShape(18.dp)).background(palette.accentDim).border(1.dp, palette.accent, RoundedCornerShape(18.dp))
                .clickable(role = Role.Button, onClick = openFilter).padding(start = PhoneTheme.space3),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Text(pill.name, style = PhoneFonts.subheadline, color = palette.text, maxLines = 1, overflow = TextOverflow.Ellipsis,
                modifier = Modifier.weight(1f, fill = false))
            IconButton(
                onClick = { focus.choose(null) },
                modifier = Modifier.size(36.dp).testTag("focus-clear").semantics { contentDescription = PhoneMessages.`shellProjectShowAll`() },
            ) { Icon(PhoneIcons.close, contentDescription = null, tint = palette.secondary, modifier = Modifier.size(14.dp)) }
        }
        val elsewhere = focus.waitingElsewhere
        if (elsewhere > 0) {
            Spacer(Modifier.width(PhoneTheme.space2))
            Text(
                PhoneMessages.`phoneFilterWaitingElsewhere`(`count` = elsewhere), style = PhoneFonts.caption, color = palette.warning,
                maxLines = 1, overflow = TextOverflow.Ellipsis,
                modifier = Modifier.clickable(onClick = { focus.choose(null) }).testTag("focus-elsewhere"),
            )
        }
    }
}

/**
 * Filter: All projects, then each project with what waits on you, works and stands idle in it. A pick applies at once.
 * Opened from the keys, it starts on the checked row, so the arrows move from it and Enter picks: the arrows search only
 * among the focused node's neighbours, so from the sheet itself, which holds focus otherwise, they reach no row.
 */
@Composable
fun FilterSheet(session: PhoneSession, focus: ProjectFocus, frosted: Boolean, fromKeys: Boolean, onClose: () -> Unit) {
    val palette = LocalPalette.current
    val checked = remember { FocusRequester() }
    PhoneSheet(frosted, onClose) {
        Column(
            Modifier.fillMaxWidth().verticalScroll(rememberScrollState()).padding(horizontal = PhoneTheme.space4)
                .padding(bottom = PhoneTheme.space5).testTag("filter-sheet"),
            verticalArrangement = Arrangement.spacedBy(PhoneTheme.space2),
        ) {
            Text(PhoneMessages.`phoneFilterTitle`(), style = PhoneFonts.title, color = palette.text)
            Text(PhoneMessages.`phoneFilterProject`(), style = PhoneFonts.callout, color = palette.secondary)
            val pills = focus.pills
            FilterChoice(PhoneMessages.`shellProjectAll`(), counts(pills.waiting, pills.working, pills.idle), focus.focus == null, "filter-all", checked) {
                focus.choose(null); onClose()
            }
            for (pill in pills.projects) {
                FilterChoice(pill.name, counts(pill.waiting, pill.working, pill.idle), focus.focus == pill.id, "filter-${pill.id}", checked) {
                    focus.choose(pill.id); onClose()
                }
            }
        }
        if (fromKeys) LaunchedEffect(checked) { runCatching { checked.requestFocus() } }
    }
}

private fun counts(waiting: Int, working: Int, idle: Int): String =
    PhoneMessages.`phoneFilterCounts`(`waiting` = waiting.toString(), `working` = working.toString(), `idle` = idle.toString())

/** One row of Filter; the chosen row carries `checked`, the requester the sheet opens on. */
@Composable
private fun FilterChoice(name: String, counts: String, chosen: Boolean, tag: String, checked: FocusRequester, pick: () -> Unit) {
    val palette = LocalPalette.current
    val shape = RoundedCornerShape(PhoneTheme.controlRadius)
    Row(
        Modifier.fillMaxWidth().clip(shape).background(if (chosen) palette.accentDim else palette.raised)
            .border(1.dp, if (chosen) palette.accent else palette.line, shape)
            .then(if (chosen) Modifier.focusRequester(checked) else Modifier)
            // A row keeps focus under touch: a swipe on a sheet the keys opened would otherwise take it from the row and
            // leave nothing in the sheet focused, and Escape would reach no one.
            .focusProperties { canFocus = true }
            .clickable(role = Role.RadioButton, onClick = pick).semantics { selected = chosen }
            .padding(PhoneTheme.space3).testTag(tag),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Column(Modifier.weight(1f)) {
            Text(name, style = PhoneFonts.body, color = palette.text, maxLines = 1, overflow = TextOverflow.Ellipsis)
            Text(counts, style = PhoneFonts.caption, color = palette.secondary)
        }
        if (chosen) Icon(PhoneIcons.check, contentDescription = null, tint = palette.accent, modifier = Modifier.size(18.dp))
    }
}
