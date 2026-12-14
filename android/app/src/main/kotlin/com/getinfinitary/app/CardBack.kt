package com.getinfinitary.app

import androidx.compose.animation.core.tween
import androidx.compose.foundation.ScrollState
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.interaction.DragInteraction
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.SideEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.runtime.snapshotFlow
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.layout.Layout
import androidx.compose.ui.layout.LayoutCoordinates
import androidx.compose.ui.layout.onPlaced
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.semantics.testTag
import androidx.compose.ui.semantics.text
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Constraints
import androidx.compose.ui.unit.dp
import com.getinfinitary.kit.PhoneFormats
import com.getinfinitary.kit.PhoneMessages
import com.getinfinitary.kit.PhoneSentFile
import com.getinfinitary.kit.PhoneSentLine
import com.getinfinitary.kit.PhoneSentPictures
import com.getinfinitary.kit.PhoneSession
import com.getinfinitary.kit.flag
import com.getinfinitary.kit.get
import com.getinfinitary.kit.numeric
import com.getinfinitary.kit.text
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.flow.filter
import kotlinx.coroutines.launch
import kotlinx.serialization.json.JsonElement

/**
 * Ctrl+backslash turns the shown card over, as Command-backslash does on the iPhone (INF-1919). The workspace hears every
 * key first, while the shown card holds what turning it means; the card registers itself while it is shown and has a back.
 */
internal object CardTurnKeys {
    private var turn: (() -> Unit)? = null

    /** Turns the shown card over and answers true, or answers false when no shown card has a back. */
    fun press(): Boolean = turn?.let { it(); true } ?: false

    @Composable
    fun Register(active: Boolean, onTurn: () -> Unit) {
        val current by rememberUpdatedState(onTurn)
        DisposableEffect(active) {
            if (!active) return@DisposableEffect onDispose {}
            val entry: () -> Unit = { current() }
            turn = entry
            onDispose { if (turn === entry) turn = null }
        }
    }
}

/** The color a thread line's writer is named in, as the iPhone's `PhoneCardThread.color`: the captain's own, the app's quiet one, the author's accent. */
@Composable
private fun whoColor(who: String) = LocalPalette.current.let {
    when (who) {
        "captain" -> it.captain
        "host" -> it.secondary
        else -> it.accent
    }
}

/**
 * INF-1919, the latest line at the card face's foot, as the iPhone's: who wrote last in their color and the newest words on
 * one line, then working while the author is at work, the lines new since the back last showed, with a dot on the chevron,
 * or how many lines there are. A press, or Ctrl+backslash, turns the card over to its thread.
 */
@Composable
internal fun ThreadCue(messages: List<JsonElement>, working: Boolean, unread: Int, onTurn: () -> Unit) {
    val palette = LocalPalette.current
    val last = messages.lastOrNull()
    val who = last["who"].text ?: "host"
    val state = when {
        working -> PhoneCardWords.threadWorking
        unread > 0 -> PhoneCardWords.newCount(unread)
        else -> PhoneCardWords.messageCount(messages.size)
    }
    val label = PhoneCardWords.threadCount(messages.size)
    Row(
        Modifier.fillMaxWidth().heightIn(min = 48.dp).clickable(role = Role.Button, onClick = onTurn)
            // One control to a screen reader and to the journeys: the thread's count, its state, and a press that turns it.
            .clearAndSetSemantics {
                testTag = "thread-cue"
                contentDescription = label
                stateDescription = state
            }
            .padding(horizontal = PhoneTheme.space4),
        horizontalArrangement = Arrangement.spacedBy(PhoneTheme.space2), verticalAlignment = Alignment.CenterVertically,
    ) {
        Text(PhoneCardWords.threadWho[who] ?: who, style = PhoneFonts.mono, color = whoColor(who))
        Text(
            PhoneSentLine.cue(last), style = PhoneFonts.caption, maxLines = 1, overflow = TextOverflow.Ellipsis,
            color = if (who == "host") palette.muted else palette.secondary, modifier = Modifier.weight(1f),
        )
        Text(state, style = PhoneFonts.mono, color = if (unread > 0 && !working) palette.accent else palette.muted)
        if (working) CircularProgressIndicator(Modifier.size(12.dp), color = palette.muted, strokeWidth = 1.5.dp)
        Box {
            Icon(PhoneIcons.chevronRight, contentDescription = null, tint = palette.muted, modifier = Modifier.size(14.dp))
            if (unread > 0) Box(Modifier.align(Alignment.TopEnd).offset(3.dp, (-3).dp).size(6.dp).background(palette.accent, CircleShape))
        }
    }
}

/**
 * INF-1919, the card's back: Card turns it over again, then the thread's count and the face's own minus, the card's title in
 * one muted line, the thread, and the same field and choices at its foot ([foot]). When the room left between the head and
 * the foot is shorter than [threadFloor], as on a small phone under its last turn or with the keyboard up, the foot, with
 * the field, stays in view and the head goes above the card's top edge, as INF-2568 keeps it on the iPhone; here the back
 * then scrolls as a whole, so the head comes back down.
 */
@Composable
internal fun CardBack(
    session: PhoneSession,
    title: String,
    messages: List<JsonElement>,
    working: Boolean,
    updated: Boolean,
    asideEnabled: Boolean,
    onReturn: () -> Unit,
    onAside: () -> Unit,
    modifier: Modifier,
    foot: @Composable () -> Unit,
) {
    val palette = LocalPalette.current
    val dark = LocalDark.current
    val floor = with(LocalDensity.current) { threadFloor.roundToPx() }
    // Read from its end, so the foot stays in view however the room or the content changes.
    val whole = rememberScrollState()
    BoxWithConstraints(
        modifier
            // A press on the back never reaches the face turned away under it.
            .pointerInput(Unit) { awaitPointerEventScope { while (true) awaitPointerEvent() } }
            .testTag("card-back"),
    ) {
        val room = if (constraints.hasBoundedHeight) constraints.maxHeight else 0
        Layout(
            modifier = Modifier.fillMaxWidth().verticalScroll(whole, reverseScrolling = true),
            content = {
                Column(Modifier.fillMaxWidth()) {
                    Box(Modifier.fillMaxWidth().height(PhoneTheme.cardEdgeHeight(dark)).background(PhoneTheme.cardEdge(dark)))
                    Row(Modifier.fillMaxWidth().padding(start = PhoneTheme.space2, end = PhoneTheme.space2, top = PhoneTheme.space2), verticalAlignment = Alignment.CenterVertically) {
                        Row(
                            Modifier.heightIn(min = 48.dp).clip(RoundedCornerShape(PhoneTheme.controlRadius))
                                .clickable(role = Role.Button, onClick = onReturn)
                                .semantics { if (updated) stateDescription = PhoneCardWords.threadCardUpdated }
                                .padding(horizontal = PhoneTheme.space2).testTag("thread-return"),
                            horizontalArrangement = Arrangement.spacedBy(4.dp), verticalAlignment = Alignment.CenterVertically,
                        ) {
                            // The latest line's own mark: a dot on the chevron, here for a revision behind the thread.
                            Box {
                                Icon(PhoneIcons.chevronLeft, contentDescription = null, tint = palette.secondary, modifier = Modifier.size(16.dp))
                                if (updated) Box(Modifier.align(Alignment.TopEnd).offset(3.dp, (-3).dp).size(6.dp).background(palette.accent, CircleShape))
                            }
                            Text(PhoneCardWords.threadCard, style = PhoneFonts.callout, color = palette.secondary)
                        }
                        Spacer(Modifier.weight(1f))
                        Text(PhoneCardWords.threadCount(messages.size).uppercase(), style = PhoneFonts.micro, color = palette.muted,
                            modifier = Modifier.testTag("thread-count"))
                        // A tap the back's scroll or the row took still puts the card aside, as on the face (`tapThroughScroll`).
                        IconButton(onClick = onAside, enabled = asideEnabled, modifier = Modifier.size(48.dp)
                            .tapThroughScroll(enabled = asideEnabled, onTap = onAside).testTag("card-aside")
                            .semantics { contentDescription = PhoneMessages.`phoneRecordCardAside`() }) {
                            Icon(PhoneIcons.minus, contentDescription = null, tint = palette.secondary, modifier = Modifier.size(18.dp))
                        }
                    }
                    Text(title, style = PhoneFonts.caption, color = palette.muted, maxLines = 1, overflow = TextOverflow.Ellipsis,
                        modifier = Modifier.padding(start = PhoneTheme.space4, end = PhoneTheme.space4, bottom = PhoneTheme.space2).testTag("thread-title"))
                }
                ThreadScroller(session, messages, working)
                Column(
                    Modifier.fillMaxWidth().drawBehind { drawRect(palette.line, size = size.copy(height = 1.dp.toPx())) }
                        .padding(top = PhoneTheme.space2, bottom = PhoneTheme.space3),
                    verticalArrangement = Arrangement.spacedBy(PhoneTheme.space2),
                ) { foot() }
            },
        ) { (head, thread, footer), limits ->
            val loose = limits.copy(minHeight = 0, maxHeight = Constraints.Infinity)
            val footPlaced = footer.measure(loose)
            val headPlaced = head.measure(loose)
            val between = room - headPlaced.height - footPlaced.height
            // Short of the floor the head yields wholly, never a cut sliver of it, and the thread takes its place.
            val height = if (between >= floor) between else maxOf(room - footPlaced.height, floor)
            val threadPlaced = thread.measure(limits.copy(minHeight = height, maxHeight = height))
            layout(limits.maxWidth, headPlaced.height + height + footPlaced.height) {
                headPlaced.place(0, 0)
                threadPlaced.place(0, headPlaced.height)
                footPlaced.place(0, headPlaced.height + height)
            }
        }
    }
}

/** The least of the thread the back keeps in view: a few lines, enough to read where the reader is. */
private val threadFloor = 96.dp

/**
 * The back's thread, keeping the reader's place by [ThreadPlace]: it opens at its foot, follows there, holds where the reader
 * left it, and floats the jump down over its foot while the view is above it, counting the lines that came below.
 */
@Composable
private fun ThreadScroller(session: PhoneSession, messages: List<JsonElement>, working: Boolean) {
    val palette = LocalPalette.current
    val slack = with(LocalDensity.current) { PhoneTheme.space5.roundToPx() }
    val place = remember { ThreadPlace(slack) }
    // Opens at its foot from its first frame: the scroll comes down to the content's end once it is measured.
    val scroll = remember { ScrollState(Int.MAX_VALUE) }
    val scope = rememberCoroutineScope()
    var follows by remember { mutableStateOf(true) }
    var unread by remember { mutableIntStateOf(0) }
    // Where each line and the content sit, read for a move to a line's top; layout state, never drawn from.
    val lines = remember { HashMap<Int, LayoutCoordinates>() }
    val content = remember { arrayOfNulls<LayoutCoordinates>(1) }
    fun refresh() { follows = place.follows; unread = place.unreadCount }
    fun lineTop(index: Int): Int? {
        val inside = content[0]?.takeIf { it.isAttached } ?: return null
        val line = lines[index]?.takeIf { it.isAttached } ?: return null
        return inside.localPositionOf(line, Offset.Zero).y.toInt()
    }
    val latest by rememberUpdatedState(messages)
    // The lines are taken in as the composition that brings them is applied, before the layout they make is read below.
    SideEffect {
        place.took(messages.size) { latest.getOrNull(it)?.get("who").text == "captain" }
        refresh()
    }
    LaunchedEffect(scroll) {
        snapshotFlow { Triple(scroll.value, scroll.maxValue, scroll.isScrollInProgress) }
            .filter { it.second != Int.MAX_VALUE }
            .collect { (value, max, scrolling) ->
                val move = place.read(top = value, below = max - value, scrolling = scrolling)
                refresh()
                val target = move?.let { ThreadPlace.target(it, max, ::lineTop) } ?: return@collect
                // A scroll the reader starts meanwhile outranks this move, which then gives way and keeps their place.
                if (target != value) try { scroll.scrollTo(target) } catch (_: CancellationException) { ensureActive() }
            }
    }
    // The reader's own drag, which a move of the place's asking never starts, tells their scroll from the thread's own.
    LaunchedEffect(scroll) {
        scroll.interactionSource.interactions.collect {
            when (it) {
                is DragInteraction.Start -> place.drag(true)
                is DragInteraction.Stop, is DragInteraction.Cancel -> place.drag(false)
            }
        }
    }
    Box(Modifier.fillMaxWidth()) {
        Column(
            Modifier.fillMaxWidth().verticalScroll(scroll).testTag("card-thread")
                .onPlaced { content[0] = it }
                .padding(horizontal = PhoneTheme.space4, vertical = PhoneTheme.space3),
            verticalArrangement = Arrangement.spacedBy(PhoneTheme.space2),
        ) {
            messages.forEachIndexed { index, message ->
                Box(Modifier.fillMaxWidth().onPlaced { lines[index] = it }) { ThreadLine(session, message) }
            }
            if (working) {
                Row(Modifier.testTag("thread-working"), horizontalArrangement = Arrangement.spacedBy(PhoneTheme.space2), verticalAlignment = Alignment.CenterVertically) {
                    Text(PhoneCardWords.threadWorking, style = PhoneFonts.mono, color = palette.secondary)
                    CircularProgressIndicator(Modifier.size(12.dp), color = palette.secondary, strokeWidth = 1.5.dp)
                }
            }
        }
        if (!follows) {
            val counted = unread > 0
            val words = PhoneCardWords.threadJump(unread).uppercase()
            Box(
                Modifier.align(Alignment.BottomCenter).padding(bottom = PhoneTheme.space2).heightIn(min = 48.dp)
                    .clip(CircleShape).testTag("thread-jump")
                    .clickable(role = Role.Button) {
                        val move = place.jump()
                        refresh()
                        scope.launch {
                            val target = ThreadPlace.target(move, scroll.maxValue, ::lineTop) ?: return@launch
                            // Removed animations make this move at once, as the iPhone's does under Reduce Motion.
                            try { scroll.animateScrollTo(target, tween(PhoneTheme.surfaceMillis, easing = PhoneTheme.surfaceMove)) }
                            catch (_: CancellationException) { ensureActive() }
                        }
                    }
                    // One control with its words, as the iPhone's button reads: the count is what a reader and the journeys hear.
                    .clearAndSetSemantics { text = AnnotatedString(words) },
                contentAlignment = Alignment.Center,
            ) {
                Text(
                    words, style = PhoneFonts.micro,
                    color = if (counted) palette.accent else palette.secondary,
                    modifier = Modifier.background(palette.surface, CircleShape)
                        .then(if (counted) Modifier.background(palette.accentDim, CircleShape) else Modifier)
                        .border(1.dp, palette.line, CircleShape).padding(horizontal = PhoneTheme.space3, vertical = 6.dp),
                )
            }
        }
    }
}

/**
 * One line of the thread, as the iPhone's `PhoneThreadMessage`: who wrote it in their color and when, then the words, the
 * app's own in the quiet color, and what the person sent drawn apart. A reply the computer has not carried yet is marked
 * Sending where its time will be (INF-2553).
 */
@Composable
private fun ThreadLine(session: PhoneSession, message: JsonElement) {
    val palette = LocalPalette.current
    if (message["text"].text == null) return
    val who = message["who"].text ?: "host"
    // A captain's line shows their own words, with what they sent drawn apart (`sent-pictures`, `sent-files`).
    val sent = if (who == "captain") PhoneSentPictures.of(message["sent"]) else null
    val files = if (who == "captain") PhoneSentFile.list(message["files"]) else emptyList()
    val text = PhoneSentLine.words(message)
    Column(Modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(2.dp)) {
        Row(horizontalArrangement = Arrangement.spacedBy(PhoneTheme.space2)) {
            Text(PhoneCardWords.threadWho[who] ?: who, style = PhoneFonts.mono, color = whoColor(who), modifier = Modifier.alignByBaseline())
            if (message["sending"].flag) {
                Text(PhoneMessages.`phoneCommonSendingEllipsis`(), style = PhoneFonts.micro, color = palette.muted,
                    modifier = Modifier.alignByBaseline().testTag("thread-sending"))
            } else message["at"].numeric?.let {
                Text(PhoneFormats.time(it), style = PhoneFonts.micro, color = palette.muted, modifier = Modifier.alignByBaseline())
            }
        }
        if (text.isNotEmpty() || (sent == null && files.isEmpty())) {
            Text(text, style = PhoneFonts.callout, color = if (who == "host") palette.secondary else palette.text)
        }
        SentRows(session, sent, files)
    }
}
