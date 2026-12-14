package com.getinfinitary.app

import android.view.ViewGroup
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.requiredSize
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.runtime.snapshotFlow
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.rotate
import androidx.compose.ui.draw.shadow
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.semantics.testTagsAsResourceId
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.text.withStyle
import androidx.compose.ui.unit.dp
import androidx.compose.ui.viewinterop.AndroidView
import com.getinfinitary.kit.PhoneCardFileOpening
import com.getinfinitary.kit.PhoneFileSize
import com.getinfinitary.kit.PhoneMessages
import com.getinfinitary.kit.PhonePanel
import com.getinfinitary.kit.PhonePanelStatus
import com.getinfinitary.kit.PhonePanelWords
import java.time.Instant
import java.time.format.DateTimeParseException

/** The Panels tab: every panel under its title, its status mark and an added one's owner word, one under another. */
@Composable
fun PanelsColumn(model: PanelsModel, modifier: Modifier) {
    val scroll = rememberScrollState()
    // The column's scroller moves a panel's whole view with the finger, which its page cannot tell: a press it holds
    // does nothing once the column moves.
    LaunchedEffect(scroll) {
        snapshotFlow { scroll.isScrollInProgress }.collect { moving -> if (moving) for (page in model.pages.values) page.pressMoved() }
    }
    BoxWithConstraints(modifier.fillMaxWidth().testTag("panels-list"), contentAlignment = Alignment.TopCenter) {
        val fillHeight = maxOf(240, (maxHeight.value * 0.7f).toInt())
        Column(
            Modifier.widthIn(max = 576.dp).fillMaxWidth().verticalScroll(scroll)
                .padding(start = PhoneTheme.space4, end = PhoneTheme.space4, top = PhoneTheme.space2, bottom = PhoneTheme.space5),
            verticalArrangement = Arrangement.spacedBy(PhoneTheme.space2),
        ) {
            for (panel in model.drawn) key(panel.id) {
                model.pages[panel.id]?.let { page -> PanelSection(model, panel, page, fillHeight) }
            }
        }
    }
}

/** One panel, as a rail draws it on the computer: its title, its status mark, an added one's maker and a fold, then its body. */
@Composable
private fun PanelSection(model: PanelsModel, panel: PhonePanel, page: PanelPage, fillHeight: Int) {
    val palette = LocalPalette.current
    val folded = panel.id in model.folded
    val fold = { model.toggleFold(panel.id) }
    Column(Modifier.fillMaxWidth().testTag("panel-${panel.id}")) {
        // As on the computer's rail, the panel's own buttons sit in its title row beside the fold; one that asks the panel
        // shows only while its body does (`headerButtons`).
        Row(Modifier.fillMaxWidth().heightIn(min = 48.dp), verticalAlignment = Alignment.CenterVertically) {
            Text(
                panel.title.uppercase(), style = PhoneFonts.micro, color = palette.secondary, maxLines = 1, overflow = TextOverflow.Ellipsis,
                modifier = Modifier.heightIn(min = 48.dp).clickable(onClick = fold).padding(vertical = 16.dp)
                    .testTag("panel-header-${panel.id}").semantics { stateDescription = if (folded) "folded" else "open" },
            )
            if (panel.statusSections.isNotEmpty()) PanelStatusMark(model, panel)
            Row(
                Modifier.weight(1f).heightIn(min = 48.dp).clickable(onClick = fold).padding(start = PhoneTheme.space2),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                panel.owner?.let { Text(it, style = PhoneFonts.micro, color = palette.muted, maxLines = 1, overflow = TextOverflow.Ellipsis) }
            }
            for (button in panel.headerButtons(folded)) {
                IconButton(
                    onClick = { model.press(button, panel) },
                    modifier = Modifier.size(48.dp).testTag("panel-button-${panel.id}-${button.id}").semantics { contentDescription = button.label },
                ) {
                    Icon(PhoneIcons.panelHeader(button.icon), contentDescription = null, tint = palette.secondary, modifier = Modifier.size(16.dp))
                }
            }
            Box(Modifier.width(28.dp).heightIn(min = 48.dp).clickable(onClick = fold).clearAndSetSemantics {}, contentAlignment = Alignment.CenterEnd) {
                Icon(PhoneIcons.chevronDown, contentDescription = null, tint = palette.muted, modifier = Modifier.size(14.dp).rotate(if (folded) -90f else 0f))
            }
        }
        val stand = page.stand
        when {
            folded -> {}
            stand is PanelPage.Stand.CouldNotOpen -> PanelLine(PhonePanelWords.couldNotOpen(stand.failure), tag = "panel-failed-${panel.id}")
            stand == PanelPage.Stand.Unresponsive ->
                PanelLine(PhonePanelWords.unresponsive, action = PhonePanelWords.retry, tag = "panel-unresponsive-${panel.id}", perform = page::retry)
            // Folded, the panel's view leaves the column and its page keeps running out of sight.
            else -> PanelView(
                page, "panel-body-${panel.id}",
                // The space under the panel goes outside its height, which is the page's own drawing.
                Modifier.fillMaxWidth().padding(bottom = PhoneTheme.space3)
                    .height((if (panel.size == "fill") fillHeight else page.contentHeight).dp)
                    .alpha(if (stand == PanelPage.Stand.Drawn) 1f else 0f),
            )
        }
        // A file the panel showed keeps its progress and Cancel in reach while the panel is folded.
        PanelFileStrip(page.files)
    }
}

@Composable
private fun PanelLine(words: String, tag: String, action: String? = null, perform: () -> Unit = {}) {
    Column(
        Modifier.fillMaxWidth().padding(bottom = PhoneTheme.space3).testTag(if (action == null) tag else "$tag-line"),
        verticalArrangement = Arrangement.spacedBy(PhoneTheme.space2),
    ) {
        Text(words, style = PhoneFonts.callout, color = LocalPalette.current.secondary)
        if (action != null) PhoneButton(action, tag = tag, onClick = perform)
    }
}

/**
 * A panel's page in the view tree, the one WebView its host keeps for this generation. A folded panel's view leaves
 * the tree and comes back the same view, so it leaves its old holder first.
 */
@Composable
fun PanelView(page: PanelPage, tag: String, modifier: Modifier) {
    val dark = LocalDark.current
    val colorTheme = LocalColorTheme.current
    val scale = PhoneTextSize.scale(LocalConfiguration.current.fontScale)
    // A card's page released while its card stayed in the row (another card showed for a moment) comes back as a new page
    // at generation 0: keyed on the generation alone, the old holder would keep the destroyed view and never load the new.
    key(page, page.generation) {
        AndroidView(
            modifier = modifier.testTag(tag),
            factory = { context ->
                page.makeView(context, dark, colorTheme, scale).also { (it.parent as? ViewGroup)?.removeView(it) }
            },
            update = {
                page.updateTheme(dark, colorTheme)
                page.updateTextScale(scale)
            },
            // The page outlives its view: the model closes it when its panel or card goes.
            onRelease = {},
        )
    }
}

/**
 * The panels that decide for themselves and have not said they show, mounted where nothing sees them so their code runs
 * and says whether they show; each moves into the column once it does. The workspace keeps this behind every tab.
 */
@Composable
fun PanelsOutOfSight(model: PanelsModel) {
    Box(Modifier.size(1.dp).alpha(0f).clearAndSetSemantics {}) {
        for (panel in model.undecided) key(panel.id) {
            val page = model.pages[panel.id]
            if (page != null && (page.stand == PanelPage.Stand.Loading || page.stand == PanelPage.Stand.Drawn)) {
                PanelView(page, "panel-unseen-${panel.id}", Modifier.requiredSize(360.dp, maxOf(1, page.contentHeight).dp))
            }
        }
    }
}

/**
 * The small dot by a panel's title for what the computer knows about it and its code cannot say (design skill
 * Panel.prompt.md, "The status mark"): the desktop's mark, tone and order. A tap opens the same details beside it, each
 * section with the desktop's sentence and button; TalkBack reads the most urgent line.
 */
@Composable
private fun PanelStatusMark(model: PanelsModel, panel: PhonePanel) {
    val palette = LocalPalette.current
    val sections = panel.statusSections
    val first = sections.firstOrNull() ?: return
    var open by remember { mutableStateOf(false) }
    Box {
        Box(
            Modifier.size(28.dp, 48.dp).clickable { open = true }.testTag("panel-status-${panel.id}")
                .semantics { contentDescription = restWords(first) },
            contentAlignment = Alignment.Center,
        ) {
            Box(Modifier.size(6.dp).background(toneColor(first.tone), CircleShape))
        }
        // A menu is a window of its own, so it says again that its tags are its views' names.
        DropdownMenu(open, onDismissRequest = { open = false }, containerColor = palette.panel, modifier = Modifier.semantics { testTagsAsResourceId = true }) {
            Column(
                Modifier.width(320.dp).padding(PhoneTheme.space4).semantics { contentDescription = PhoneMessages.`panelMarkDetails`(panel.title) },
                verticalArrangement = Arrangement.spacedBy(PhoneTheme.space4),
            ) {
                for (section in sections) {
                    Column(Modifier.testTag("panel-status-${panel.id}-${section.key}"), verticalArrangement = Arrangement.spacedBy(PhoneTheme.space2)) {
                        StatusSection(model, panel, section)
                    }
                }
            }
        }
    }
}

@Composable
private fun StatusSection(model: PanelsModel, panel: PhonePanel, section: PhonePanelStatus) {
    val palette = LocalPalette.current
    @Composable fun words(text: String) = Text(text, style = PhoneFonts.callout, color = palette.secondary)
    @Composable fun button(label: String, press: PanelStatusPress) = PhoneButton(
        label, enabled = press.key(panel.id) !in model.pressing, tag = press.key("panel-status-${panel.id}"),
    ) { model.statusPress(press, panel) }
    when (section) {
        is PhonePanelStatus.Stopped -> {
            words(if (section.exited) PhoneMessages.`panelBackgroundExited`() else PhoneMessages.`panelBackgroundStopped`())
            button(PhoneMessages.`panelRetry`(), PanelStatusPress.Retry)
        }
        is PhonePanelStatus.Failing -> {
            Text(PhoneMessages.`panelFailingHeading`(), style = PhoneFonts.callout, color = palette.text)
            for (row in section.reads) {
                words("${failingLine(row)} ${PhoneMessages.`panelFailingStillShows`()}")
                if (row.answer.isNotEmpty()) {
                    Row {
                        Box(Modifier.width(2.dp).height(16.dp).background(palette.lineStrong))
                        Text(row.answer, style = PhoneFonts.mono, color = palette.secondary, modifier = Modifier.padding(start = PhoneTheme.space2))
                    }
                }
            }
            Text(PhoneMessages.`panelFailingClears`(), style = PhoneFonts.caption, color = palette.muted)
            if (section.reads.all { it.asked }) {
                PhoneButton(PhoneMessages.`panelFailingAsked`(), enabled = false) {}
                Text(PhoneMessages.`panelFailingLooking`(), style = PhoneFonts.caption, color = palette.muted)
            } else button(PhoneMessages.`panelFailingAsk`(), PanelStatusPress.AskFirstmate)
        }
        is PhonePanelStatus.Asking, is PhonePanelStatus.Declined -> {
            val asks = (section as? PhonePanelStatus.Asking)?.asks ?: (section as PhonePanelStatus.Declined).asks
            for (ask in asks) {
                val action = ask.label.replaceFirstChar { it.lowercase() }
                words(
                    if (ask.state == "asking") PhoneMessages.`panelIntegrationAsking`(action, ask.place)
                    else PhoneMessages.`panelIntegrationDeclined`(action, ask.place),
                )
                button(PhoneMessages.`panelIntegrationAskAgain`(), PanelStatusPress.AskAgain(ask.integration, ask.action))
            }
        }
        is PhonePanelStatus.Paused -> {
            words(PhoneMessages.`panelBackgroundPaused`())
            PhoneButton(
                PhoneMessages.`panelBackgroundUpdate`(), enabled = !section.asked && PanelStatusPress.Update.key(panel.id) !in model.pressing,
                tag = PanelStatusPress.Update.key("panel-status-${panel.id}"),
            ) { model.statusPress(PanelStatusPress.Update, panel) }
        }
    }
}

@Composable
private fun toneColor(tone: String) = LocalPalette.current.let { palette ->
    when (tone) {
        "warn" -> palette.warning
        "captain" -> palette.captain
        else -> palette.idle
    }
}

/** The one line the desktop's mark says on rest: its most urgent section's. */
private fun restWords(section: PhonePanelStatus): String = when (section) {
    is PhonePanelStatus.Stopped -> PhoneMessages.`panelMarkStopped`()
    is PhonePanelStatus.Failing -> PhoneMessages.`panelMarkFailing`(since(section.reads.firstOrNull()?.since ?: ""))
    is PhonePanelStatus.Asking -> PhoneMessages.`panelMarkAsking`(section.asks.firstOrNull()?.place ?: "")
    is PhonePanelStatus.Paused -> PhoneMessages.`panelMarkPaused`()
    is PhonePanelStatus.Declined -> PhoneMessages.`panelMarkDeclined`(section.asks.firstOrNull()?.place ?: "")
}

/** A time today alone, or with its date when it is not today, as the desktop writes it. */
private fun since(iso: String): String = try {
    com.getinfinitary.kit.PhoneFormats.since(Instant.parse(iso).toEpochMilli().toDouble())
} catch (_: DateTimeParseException) { iso }

private fun failingLine(row: PhonePanel.FailingRead): String {
    val time = since(row.since)
    return if (row.kind == "background") PhoneMessages.`panelFailingJob`(row.tries, row.task ?: "", time)
    else PhoneMessages.`panelFailingPlace`(row.tries, row.place ?: "", time)
}

/**
 * A file the captain's own panel showed with `files.show` (docs/android.md, "Files a panel shows"), under the panel's
 * page on the Panels tab or its card on Home: from the press, a line waiting for the computer and Cancel; while the
 * computer sends it, a card file row's line, progress bar and Cancel; once it arrived whole, the system viewer; if it
 * stopped, why on a line under the file's name and size, until the panel shows a file again.
 */
@Composable
fun PanelFileStrip(opening: PhoneCardFileOpening) {
    val context = LocalContext.current
    val palette = LocalPalette.current
    val state by opening.state.collectAsState()
    DisposableEffect(opening) { onDispose { CardFileViewer.close(context, opening) } }
    LaunchedEffect(state.shown) {
        val copy = state.shown ?: return@LaunchedEffect
        if (!CardFileViewer.show(context, copy, opening, returned = opening::dismiss, lent = opening::lend)) opening.dismiss()
    }
    val id = state.keptId ?: return
    val received = state.reading?.takeIf { it.id == id }?.received
    val failure = state.failures[id]
    if (received == null && failure == null) return
    val file = state.kept
    Column(Modifier.fillMaxWidth().padding(bottom = PhoneTheme.space3).testTag("panel-file"), verticalArrangement = Arrangement.spacedBy(PhoneTheme.space2)) {
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(PhoneTheme.space3)) {
            Text(PhoneMessages.`cardFileLabel`().uppercase(), style = PhoneFonts.micro, color = palette.secondary, maxLines = 1)
            if (file != null) {
                val size = received?.let { PhoneMessages.`phoneCardFileProgress`(PhoneFileSize.words(it), PhoneFileSize.words(file.bytes)) }
                    ?: PhoneFileSize.words(file.bytes)
                Text(
                    buildAnnotatedString {
                        withStyle(SpanStyle(fontFamily = PhoneFonts.mono.fontFamily, color = palette.text)) { append(file.name) }
                        append(" · $size")
                    },
                    style = PhoneFonts.caption, color = palette.secondary, maxLines = 1, overflow = TextOverflow.MiddleEllipsis,
                    modifier = Modifier.weight(1f).testTag("panel-file-line"),
                )
            } else {
                Text(
                    if (received != null) PhoneMessages.`phonePanelFileWaiting`() else "", style = PhoneFonts.caption, color = palette.secondary,
                    maxLines = 1, modifier = Modifier.weight(1f).then(if (received != null) Modifier.testTag("panel-file-waiting") else Modifier),
                )
            }
            if (received != null) PhoneButton(PhoneMessages.`phoneCommonCancel`(), tag = "panel-file-cancel", onClick = opening::cancel)
        }
        if (received != null && file != null) {
            LinearProgressIndicator(
                progress = { if (file.bytes > 0) received.toFloat() / file.bytes else 0f },
                color = palette.accent, trackColor = palette.line, modifier = Modifier.fillMaxWidth().testTag("panel-file-progress"),
            )
        }
        failure?.let { Text(it, style = PhoneFonts.caption, color = palette.text, modifier = Modifier.testTag("panel-file-failure")) }
    }
}

/**
 * One of a panel's cards on Home, as the desktop draws one in its stack (`PanelCardView`): the card's title, whose panel
 * it is and a Hide, over the panel's own card view. Only the shown card runs a page; a card beside it in the row is its
 * surface and title until it shows. The computer never hears of it.
 */
@Composable
fun PanelCardPage(model: PanelsModel, entryId: String, shown: Boolean) {
    val palette = LocalPalette.current
    val dark = LocalDark.current
    val entry = model.entry(entryId) ?: return
    LaunchedEffect(shown) { if (shown) model.seen(entryId) }
    val page = if (shown) model.cardPage(entryId) else model.cardPages[entryId]
    val shape = RoundedCornerShape(PhoneTheme.cardRadius)
    val shadow = PhoneTheme.cardShadows(dark).firstOrNull()
    BoxWithConstraints(Modifier.fillMaxSize().padding(vertical = PhoneTheme.space2)) {
        val room = maxHeight
        Column(
            Modifier.fillMaxWidth()
                .shadow(shadow?.blur?.div(2) ?: 8.dp, shape, ambientColor = shadow?.color ?: palette.background, spotColor = shadow?.color ?: palette.background)
                .clip(shape).background(palette.raised).border(1.dp, palette.line, shape)
                .then(if (entry.height == "fill") Modifier.height(room) else Modifier.heightIn(max = room).verticalScroll(rememberScrollState()))
                .testTag("panel-card-${entry.panel}-${entry.id}"),
        ) {
            Box(Modifier.fillMaxWidth().height(PhoneTheme.cardEdgeHeight(dark)).background(PhoneTheme.cardEdge(dark)))
            Row(Modifier.fillMaxWidth().padding(start = PhoneTheme.space4, end = PhoneTheme.space2, top = PhoneTheme.space2), verticalAlignment = Alignment.CenterVertically) {
                Column(Modifier.weight(1f)) {
                    Text(entry.title, style = PhoneFonts.headline, color = palette.text, maxLines = 2, modifier = Modifier.testTag("panel-card-title"))
                    model.panelOf(entryId)?.owner?.let { Text(it, style = PhoneFonts.micro, color = palette.muted, maxLines = 1) }
                }
                IconButton(
                    onClick = { model.hide(entryId) },
                    modifier = Modifier.size(48.dp).testTag("panel-card-hide").semantics { contentDescription = PhoneCardWords.panelLeave },
                ) {
                    Icon(PhoneIcons.minus, contentDescription = null, tint = palette.secondary, modifier = Modifier.size(18.dp))
                }
            }
            Column(
                Modifier.fillMaxWidth().then(if (entry.height == "fill") Modifier.weight(1f) else Modifier)
                    .padding(start = PhoneTheme.space4, end = PhoneTheme.space4, bottom = PhoneTheme.space3),
            ) {
                val stand = page?.stand
                when {
                    page == null -> Spacer(Modifier.height(48.dp))
                    stand is PanelPage.Stand.CouldNotOpen -> Text(PhonePanelWords.couldNotOpen(stand.failure), style = PhoneFonts.callout, color = palette.secondary)
                    stand == PanelPage.Stand.Unresponsive -> PanelLine(PhonePanelWords.unresponsive, action = PhonePanelWords.retry, tag = "panel-card-unresponsive", perform = page::retry)
                    else -> PanelView(
                        page, "panel-card-body-${entry.panel}-${entry.id}",
                        Modifier.fillMaxWidth().then(if (entry.height == "fill") Modifier.weight(1f) else Modifier.height(page.contentHeight.dp))
                            .alpha(if (stand == PanelPage.Stand.Drawn) 1f else 0f),
                    )
                }
                page?.let { PanelFileStrip(it.files) }
            }
        }
    }
}
