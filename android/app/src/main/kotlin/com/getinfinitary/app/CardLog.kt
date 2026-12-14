package com.getinfinitary.app

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.text.selection.SelectionContainer
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.Text
import androidx.compose.material3.SheetValue
import androidx.compose.material3.rememberBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import com.getinfinitary.kit.PhoneCardAssets
import com.getinfinitary.kit.PhoneLogBlocks
import com.getinfinitary.kit.PhoneLogSize
import com.getinfinitary.kit.PhoneMessages
import com.getinfinitary.kit.get
import com.getinfinitary.kit.numeric
import com.getinfinitary.kit.text
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import kotlinx.serialization.json.JsonElement

/** What the log reader shows: the log's blocks once read, or why it could not be. */
sealed interface CardLogState {
    data object Reading : CardLogState
    data class Read(val blocks: List<String>, val bytes: Long) : CardLogState
    data class Failed(val words: String) : CardLogState
}

/**
 * A merge card's proof log in a sheet of its own (the iPhone's `CardLogView`, INF-3887): the card names each log by one
 * line, its name and size, and a press reads its text from the computer by its kept name, never from the card itself.
 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun CardLogSheet(presentation: JsonElement, assets: PhoneCardAssets, onClose: () -> Unit) {
    val palette = LocalPalette.current
    var state by remember { mutableStateOf<CardLogState>(CardLogState.Reading) }
    var attempt by remember { mutableIntStateOf(0) }
    LaunchedEffect(attempt) {
        val source = presentation["src"].text ?: return@LaunchedEffect
        state = CardLogState.Reading
        state = try {
            val bytes = assets.load(source).bytes
            // A long log is cut off the main thread: splitting half a megabyte takes longer than a frame.
            withContext(Dispatchers.Default) {
                PhoneLogBlocks.text(bytes)?.let { CardLogState.Read(PhoneLogBlocks.split(it), bytes.size.toLong()) }
            } ?: CardLogState.Failed(PhoneMessages.`uiLogReaderUnreadable`())
        } catch (error: CancellationException) {
            throw error
        } catch (_: Throwable) {
            CardLogState.Failed(PhoneMessages.`uiLogReaderUnreachable`())
        }
    }
    ModalBottomSheet(onDismissRequest = onClose, sheetState = rememberBottomSheetState(SheetValue.Hidden, enabledValues = setOf(SheetValue.Hidden, SheetValue.Expanded)), containerColor = palette.background) {
        val name = presentation["name"].text.orEmpty()
        CardLogReader(
            name.ifEmpty { PhoneMessages.`uiLogReaderUntitled`() }, state,
            (presentation["bytes"].numeric ?: 0.0).toLong(), onRetry = { attempt += 1 }, onClose = onClose,
        )
    }
}

/** The log reader's face: its name and Done, the text in blocks that each draw, and its size in a bar of its own. */
@Composable
fun CardLogReader(title: String, state: CardLogState, namedBytes: Long, onRetry: () -> Unit, onClose: () -> Unit) {
    val palette = LocalPalette.current
    Column(Modifier.fillMaxSize().then(escapeOrBackCloses(onClose)).testTag("card-log")) {
        ViewerHead(title, onClose, PhoneMessages.`uiLogReaderDone`())
        Box(Modifier.weight(1f).fillMaxWidth(), contentAlignment = Alignment.Center) {
            when (state) {
                // One text holding a whole log draws nothing past the tallest layer the phone draws, so the log is drawn
                // in short blocks, each laid out only as it scrolls into view.
                is CardLogState.Read -> SelectionContainer {
                    LazyColumn(Modifier.fillMaxSize().background(palette.surface).testTag("card-log-text"), contentPadding = PaddingValues(PhoneTheme.space4)) {
                        itemsIndexed(state.blocks) { _, block ->
                            Text(block, style = PhoneFonts.mono.ownDirection(), color = palette.text, modifier = Modifier.fillMaxWidth().testTag("card-log-block"))
                        }
                    }
                }
                is CardLogState.Failed -> Column(
                    Modifier.padding(PhoneTheme.space4),
                    horizontalAlignment = Alignment.CenterHorizontally,
                    verticalArrangement = Arrangement.spacedBy(PhoneTheme.space3),
                ) {
                    Text(state.words, style = PhoneFonts.callout, color = palette.warning, textAlign = TextAlign.Center, modifier = Modifier.testTag("card-log-failure"))
                    PhoneButton(PhoneMessages.`uiLogReaderRetry`(), tag = "card-log-retry", onClick = onRetry)
                }
                CardLogState.Reading -> Column(horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(PhoneTheme.space2)) {
                    CircularProgressIndicator(color = palette.accent, modifier = Modifier.size(24.dp), strokeWidth = 2.dp)
                    Text(PhoneMessages.`uiLogReaderReading`(), style = PhoneFonts.callout, color = palette.secondary)
                }
            }
        }
        // The size sits in its own bar under the text, so it never covers a line of the log.
        HorizontalDivider(thickness = 1.dp, color = palette.line)
        Text(
            PhoneLogSize.words(if (state is CardLogState.Read) state.bytes else namedBytes), style = PhoneFonts.micro.ownDirection(), color = palette.secondary,
            textAlign = TextAlign.Center,
            modifier = Modifier.fillMaxWidth().background(palette.surface).padding(vertical = PhoneTheme.space2).testTag("card-log-size"),
        )
    }
}
