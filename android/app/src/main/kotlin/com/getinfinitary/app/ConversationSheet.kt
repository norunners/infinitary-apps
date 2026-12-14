package com.getinfinitary.app

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size

import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.selection.SelectionContainer
import androidx.compose.foundation.verticalScroll
import androidx.compose.ui.draw.clip
import androidx.compose.material3.SegmentedButton
import androidx.compose.material3.SegmentedButtonDefaults
import androidx.compose.material3.SingleChoiceSegmentedButtonRow
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextDecoration
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import com.getinfinitary.kit.PhoneConversation
import com.getinfinitary.kit.PhoneConversationPage
import com.getinfinitary.kit.PhoneConversationRound
import com.getinfinitary.kit.PhoneError
import com.getinfinitary.kit.PhoneFormats
import com.getinfinitary.kit.PhoneLastTurn
import com.getinfinitary.kit.PhoneMessages
import com.getinfinitary.kit.PhoneReach
import com.getinfinitary.kit.PhoneRequest
import com.getinfinitary.kit.PhoneSession
import kotlinx.coroutines.launch
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import java.time.Instant
import java.time.LocalDate
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import java.time.format.FormatStyle

/** The desktop's page: as many rounds as one read answers by default (`CONVERSATION_PAGE`). */
private const val PAGE = 30

/**
 * The phone's Conversation, opened from the message box's rounds: Everything draws each round oldest first with day and
 * time marks, reading earlier pages as the reader scrolls up; Cards lists the cards waiting on the captain, then those
 * they answered. A card's tile brings it forward on Home. A computer from before the Conversation answers no read: the
 * last turn stands in, said so.
 */
@Composable
fun ConversationSheet(session: PhoneSession, focus: ProjectFocus, frosted: Boolean, onClose: () -> Unit) {
    val palette = LocalPalette.current
    val scope = rememberCoroutineScope()
    val lastTurnJson by session.lastTurn.collectAsState()
    val busy by session.firstmateBusy.collectAsState()
    val reach by session.reach.collectAsState()
    val cards by session.cards.collectAsState()
    val revision by session.conversationRevision.collectAsState()
    val turn = remember(lastTurnJson) { lastTurnJson?.let { runCatching { PhoneLastTurn.read(it) }.getOrNull() } }

    var cardsShown by rememberSaveable { mutableStateOf(false) }
    var rounds by remember { mutableStateOf<List<PhoneConversationRound>>(emptyList()) }
    var more by remember { mutableStateOf(false) }
    var read by remember { mutableStateOf(false) }
    var partial by remember { mutableStateOf(false) }
    var readAt by remember { mutableStateOf<PhoneLastTurn?>(null) }
    var readFor by remember { mutableStateOf<String?>(null) }
    var readingEarlier by remember { mutableStateOf(false) }

    suspend fun page(before: PhoneConversationRound?, project: String?): PhoneConversationPage {
        val query = buildMap<String, JsonElement> {
            put("limit", JsonPrimitive(PAGE))
            before?.let { put("before", JsonObject(mapOf("at" to JsonPrimitive(it.at), "id" to JsonPrimitive(it.id)))) }
            project?.let { put("projectId", JsonPrimitive(it)) }
        }
        return PhoneConversationPage.read(session.read(PhoneRequest.`conversation`.raw, listOf(JsonObject(query))))
    }

    // Read on opening, again whenever the last turn moved, the strip read a newest page unlike the one it held (a card
    // answered or a line under a card) or the focus moved, and once the computer is back in reach.
    LaunchedEffect(lastTurnJson, revision, focus.focus, reach) {
        if (reach != PhoneReach.InReach) return@LaunchedEffect
        val project = focus.focus
        val asked = turn
        try {
            val newest = page(null, project)
            // A page read across a message sent meanwhile cannot say which messages it holds; the turn's move reads again.
            if (PhoneConversation.sentSince(asked, turn) != 0) return@LaunchedEffect
            readAt = turn
            val kept = read && !partial && readFor == project
            val deeper = kept && rounds.size > newest.rounds.size
            rounds = if (kept) PhoneConversation.merged(rounds, newest.rounds) else newest.rounds
            if (!deeper) more = newest.more
            read = true; partial = false; readFor = project
        } catch (refused: PhoneError.Refused) {
            if (!read || partial) { read = true; partial = true; rounds = emptyList(); more = false }
        } catch (invalid: PhoneError.InvalidReply) {
            if (!read || partial) { read = true; partial = true; rounds = emptyList(); more = false }
        } catch (error: kotlinx.coroutines.CancellationException) { throw error } catch (_: Exception) {}
    }

    fun readEarlier() {
        val oldest = rounds.lastOrNull() ?: return
        if (!read || partial || !more || readingEarlier) return
        val project = readFor
        readingEarlier = true
        scope.launch {
            attempt { page(oldest, project) }.onSuccess { earlier ->
                if (readFor == project) { rounds = PhoneConversation.merged(rounds, earlier.rounds); more = earlier.more }
            }
            readingEarlier = false
        }
    }

    val shown = PhoneConversation.strip(turn, if (read && !partial) rounds else null, readAt, count = Int.MAX_VALUE)
    val openCard: (String) -> Unit = { id -> focus.letThrough(id); session.show(id); onClose() }

    PhoneSheet(frosted, onClose, tall = true) {
        Column(Modifier.fillMaxWidth().fillMaxHeight(0.92f).testTag("conversation-sheet")) {
            Text(
                PhoneMessages.`shellConversationHeading`(), style = PhoneFonts.title, color = palette.text,
                modifier = Modifier.padding(horizontal = PhoneTheme.space5).semantics { heading() },
            )
            SingleChoiceSegmentedButtonRow(
                Modifier.fillMaxWidth().padding(horizontal = PhoneTheme.space4, vertical = PhoneTheme.space2).testTag("conversation-show"),
            ) {
                val choices = listOf(false to PhoneMessages.`shellConversationEverything`(), true to PhoneMessages.`shellConversationCards`())
                choices.forEachIndexed { index, (cardsChoice, label) ->
                    SegmentedButton(
                        selected = cardsShown == cardsChoice, onClick = { cardsShown = cardsChoice },
                        shape = SegmentedButtonDefaults.itemShape(index, choices.size),
                        colors = SegmentedButtonDefaults.colors(
                            activeContainerColor = palette.accentDim, activeContentColor = palette.text,
                            inactiveContainerColor = palette.panel, inactiveContentColor = palette.secondary,
                            activeBorderColor = palette.line, inactiveBorderColor = palette.line,
                        ),
                        icon = {},
                        modifier = Modifier.testTag(if (cardsChoice) "conversation-show-cards" else "conversation-show-everything"),
                    ) { Text(label, style = PhoneFonts.subheadline) }
                }
            }
            if (cardsShown) {
                CardsView(cards, focus, shown, openCard)
            } else {
                Everything(session, shown, partial, more, read || turn == null, busy, ::readEarlier, openCard)
            }
        }
    }
}

@Composable
private fun Everything(
    session: PhoneSession,
    rounds: List<PhoneConversationRound>,
    partial: Boolean,
    more: Boolean,
    read: Boolean,
    busy: Boolean,
    readEarlier: () -> Unit,
    openCard: (String) -> Unit,
) {
    val palette = LocalPalette.current
    // Oldest at the top: the newest round sits at the foot, nearest the message box.
    val oldestFirst = rounds.asReversed()
    val newestMessage = rounds.firstOrNull { it.sentAsMessage }?.id
    val state = rememberLazyListState()
    val extra = (if (partial) 1 else 0) + (if (more) 1 else 0)
    LaunchedEffect(oldestFirst.lastOrNull()?.id) { if (oldestFirst.isNotEmpty()) state.scrollToItem(oldestFirst.lastIndex + extra) }
    LazyColumn(
        Modifier.fillMaxWidth().testTag("conversation-scroll"), state = state,
        contentPadding = PaddingValues(horizontal = PhoneTheme.space5, vertical = PhoneTheme.space4),
        verticalArrangement = Arrangement.spacedBy(PhoneTheme.space4),
    ) {
        if (partial) item {
            Text(PhoneMessages.`shellConversationPartial`(), style = PhoneFonts.caption, color = palette.muted, textAlign = TextAlign.Center,
                modifier = Modifier.fillMaxWidth().testTag("conversation-partial"))
        }
        if (more) item {
            LaunchedEffect(Unit) { readEarlier() }
            Text(PhoneMessages.`shellConversationReadingEarlier`(), style = PhoneFonts.caption, color = palette.muted, textAlign = TextAlign.Center,
                modifier = Modifier.fillMaxWidth())
        }
        if (rounds.isEmpty() && read) item {
            Text(PhoneMessages.`shellConversationEmpty`(), style = PhoneFonts.callout, color = palette.muted, textAlign = TextAlign.Center,
                modifier = Modifier.fillMaxWidth().padding(top = PhoneTheme.space5).testTag("conversation-empty"))
        }
        itemsIndexed(oldestFirst, key = { _, round -> round.id }) { index, round ->
            RoundView(session, round, oldestFirst.getOrNull(index - 1), working = busy && round.id == newestMessage, openCard)
        }
    }
}

@Composable
private fun CardsView(
    cards: List<com.getinfinitary.kit.PhoneCard>,
    focus: ProjectFocus,
    rounds: List<PhoneConversationRound>,
    openCard: (String) -> Unit,
) {
    val palette = LocalPalette.current
    val waiting = PhoneConversation.waiting(cards, focus.focus, focus.board)
    val answered = PhoneConversation.answered(rounds, waiting.map { it.id }.toSet())
    Column(
        Modifier.fillMaxWidth().verticalScroll(rememberScrollState())
            .padding(horizontal = PhoneTheme.space5, vertical = PhoneTheme.space4).testTag("conversation-cards"),
        verticalArrangement = Arrangement.spacedBy(PhoneTheme.space5),
    ) {
        if (waiting.isEmpty() && answered.isEmpty()) {
            Text(PhoneMessages.`shellConversationNoCards`(), style = PhoneFonts.callout, color = palette.muted, textAlign = TextAlign.Center,
                modifier = Modifier.fillMaxWidth().padding(top = PhoneTheme.space5).testTag("conversation-no-cards"))
        }
        if (waiting.isNotEmpty()) Section(PhoneMessages.`shellConversationWaitingOnYou`(), "waiting") {
            for (card in waiting) {
                Tile(card.id, card.title, PhoneConversation.presentation(card), null, openCard)
                (card.value["createdAt"] as? JsonPrimitive)?.content?.toDoubleOrNull()?.let { Text(ConversationTime.whenAt(it), style = PhoneFonts.caption, color = palette.muted) }
            }
        }
        if (answered.isNotEmpty()) Section(PhoneMessages.`shellConversationAnswered`(), "answered") {
            for (done in answered) {
                Tile(done.card.id, done.card.title, done.card.presentation, done.card.taskKey, openCard)
                val act = if (done.round.kind == PhoneConversationRound.Kind.choice) PhoneMessages.`shellConversationYouChose`(`label` = done.round.you)
                else PhoneMessages.`shellConversationYouReplied`(`words` = done.round.cue)
                Text("$act · ${ConversationTime.whenAt(done.at)}", style = PhoneFonts.caption, color = palette.muted, maxLines = 2,
                    overflow = TextOverflow.Ellipsis)
            }
        }
    }
}

@Composable
private fun Section(title: String, id: String, rows: @Composable () -> Unit) {
    val palette = LocalPalette.current
    Column(Modifier.fillMaxWidth().testTag("conversation-section-$id"), verticalArrangement = Arrangement.spacedBy(PhoneTheme.space2)) {
        Text(title.uppercase(), style = PhoneFonts.micro, color = palette.muted, modifier = Modifier.semantics { heading() })
        rows()
    }
}

/** Day and time words for the Conversation, in the phone's own formats. */
private object ConversationTime {
    private fun date(at: Double): LocalDate = Instant.ofEpochMilli(at.toLong()).atZone(ZoneId.systemDefault()).toLocalDate()

    fun day(at: Double): String {
        val day = date(at)
        val today = LocalDate.now()
        return when (day) {
            today -> PhoneMessages.`shellConversationToday`()
            today.minusDays(1) -> PhoneMessages.`shellConversationYesterday`()
            else -> DateTimeFormatter.ofLocalizedDate(FormatStyle.FULL).withLocale(PhoneFormats.locale).format(day)
        }
    }

    fun sameDay(a: Double, b: Double): Boolean = date(a) == date(b)

    /** The time alone today; the day and the time before. */
    fun whenAt(at: Double): String = if (date(at) == LocalDate.now()) PhoneFormats.time(at) else "${day(at)} ${PhoneFormats.time(at)}"
}

/** One round as the desktop draws it: a day mark where the day changes, the time where the minute changes, a card's
 *  tile before an act on it, the captain's words in the bubble and what came back under them. */
@Composable
private fun RoundView(session: PhoneSession, round: PhoneConversationRound, before: PhoneConversationRound?, working: Boolean, openCard: (String) -> Unit) {
    val palette = LocalPalette.current
    var showsReplaced by remember(round.id) { mutableStateOf(false) }
    val newDay = round.at > 0 && (before?.let { !ConversationTime.sameDay(it.at, round.at) } ?: true)
    val newTime = round.at > 0 && (newDay || PhoneFormats.time(before?.at ?: 0.0) != PhoneFormats.time(round.at))
    Column(Modifier.fillMaxWidth().testTag("conversation-round-${round.id}"), verticalArrangement = Arrangement.spacedBy(PhoneTheme.space2)) {
        if (newDay) {
            Row(Modifier.padding(vertical = PhoneTheme.space2).semantics { heading() }, verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(PhoneTheme.space3)) {
                Box(Modifier.weight(1f).height(1.dp).background(palette.line))
                Text(ConversationTime.day(round.at), style = PhoneFonts.mono, color = palette.muted)
                Box(Modifier.weight(1f).height(1.dp).background(palette.line))
            }
        }
        if (newTime) Text(PhoneFormats.time(round.at), style = PhoneFonts.micro, color = palette.muted, textAlign = TextAlign.Center,
            modifier = Modifier.fillMaxWidth())
        round.card?.let { Tile(it.id, it.title, it.presentation, it.taskKey, openCard) }

        // A message that sent only pictures or files shows what it sent alone, as on the Mac.
        val choice = round.kind == PhoneConversationRound.Kind.choice
        val rowsOnly = !choice && round.shown.isBlank() && (round.sent != null || round.files.isNotEmpty())
        Column(Modifier.fillMaxWidth(), horizontalAlignment = Alignment.End, verticalArrangement = Arrangement.spacedBy(4.dp)) {
            if (round.through) Text(PhoneMessages.`shellLastTurnFromCommand`(`command` = "infinitary-axi"), style = PhoneFonts.micro, color = palette.muted)
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                if (round.takenBack) Text(PhoneMessages.`shellLastTurnReverted`(), style = PhoneFonts.caption, color = palette.muted,
                    modifier = Modifier.testTag("conversation-reverted"))
                if (!rowsOnly) SelectionContainer(Modifier.weight(1f, fill = false)) {
                    Text(
                        if (choice) PhoneMessages.`shellConversationChose`(`label` = round.you) else round.cue,
                        style = PhoneFonts.callout.copy(textDecoration = if (round.takenBack) TextDecoration.LineThrough else null),
                        color = if (round.takenBack) palette.muted else palette.text,
                        modifier = Modifier.background(palette.text.copy(alpha = if (round.takenBack) 0.04f else 0.1f), BUBBLE)
                            .padding(horizontal = 12.dp, vertical = 6.dp).testTag("conversation-you"),
                    )
                }
            }
            SentRows(session, round.sent, round.files)
            round.replaces?.let { replaced ->
                Text(
                    PhoneMessages.`shellConversationEdited`() + if (showsReplaced) " ▴" else " ▾", style = PhoneFonts.micro, color = palette.muted,
                    modifier = Modifier.clickable(role = Role.Button) { showsReplaced = !showsReplaced }.testTag("conversation-edited"),
                )
                if (showsReplaced) Text(replaced.ifBlank { PhoneMessages.`phoneComposerPictureOnly`() }, style = PhoneFonts.caption,
                    color = palette.secondary, modifier = Modifier.testTag("conversation-replaced"))
            }
        }
        val answer = round.answer
        val reply = round.reply
        when {
            answer != null -> Mate(answer.text, problem = false, crewmate = answer.who == "crewmate", working = false)
            reply != null -> Mate(reply.whole, problem = reply.problem == true, crewmate = false, working = false)
            working -> Mate(null, problem = false, crewmate = false, working = true)
        }
    }
}

@Composable
private fun Mate(words: String?, problem: Boolean, crewmate: Boolean, working: Boolean) {
    val palette = LocalPalette.current
    Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(PhoneTheme.space2)) {
        if (crewmate) Text(PhoneMessages.`shellConversationCrewmate`(), style = PhoneFonts.mono, color = palette.muted)
        else Box(Modifier.padding(top = 5.dp).size(10.dp).background(if (working) palette.hot else palette.accent, CircleShape))
        SelectionContainer(Modifier.weight(1f)) {
            Text(
                words ?: PhoneMessages.`phoneComposerWorking`(), style = PhoneFonts.callout,
                color = when { words == null -> palette.muted; problem -> palette.danger; else -> palette.text },
                modifier = Modifier.testTag("conversation-words"),
            )
        }
    }
}

/** The captain's bubble, its corner nearest the box tucked in, as on the strip. */
private val BUBBLE = RoundedCornerShape(topStart = 14.dp, topEnd = 14.dp, bottomEnd = 5.dp, bottomStart = 14.dp)

/** A card the captain acted on, drawn small: its kind's chip, its title and its task's key; a press opens it on Home. */
@Composable
private fun Tile(id: String, title: String, presentation: String, taskKey: String?, open: (String) -> Unit) {
    val palette = LocalPalette.current
    val shape = RoundedCornerShape(PhoneTheme.controlRadius)
    Row(
        Modifier.fillMaxWidth().heightIn(min = 44.dp).clip(shape).border(1.dp, palette.line, shape)
            .clickable(role = Role.Button) { open(id) }.padding(horizontal = PhoneTheme.space3, vertical = PhoneTheme.space2)
            .testTag("conversation-tile-$id"),
        verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(PhoneTheme.space2),
    ) {
        val tone: Color = when (presentation) { "decision" -> palette.accent; "attention" -> palette.danger; else -> palette.muted }
        val kind = when (presentation) {
            "decision" -> PhoneMessages.`uiCardKindDecision`()
            "attention" -> PhoneMessages.`uiCardKindAttention`()
            else -> PhoneMessages.`uiCardKindNote`()
        }
        Row(
            Modifier.border(1.dp, tone.copy(alpha = 0.4f), CircleShape).padding(horizontal = 6.dp, vertical = 2.dp),
            verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(4.dp),
        ) {
            Box(Modifier.size(6.dp).background(tone, CircleShape))
            Text(kind, style = PhoneFonts.micro, color = tone)
        }
        Text(title, style = PhoneFonts.callout, color = palette.text, maxLines = 2, overflow = TextOverflow.Ellipsis, modifier = Modifier.weight(1f))
        taskKey?.let { Text(it, style = PhoneFonts.mono, color = palette.muted) }
        Spacer(Modifier.size(0.dp))
    }
}
