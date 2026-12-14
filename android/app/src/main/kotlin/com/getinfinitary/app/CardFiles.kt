package com.getinfinitary.app

import android.app.Activity
import android.content.ActivityNotFoundException
import android.content.ClipData
import android.content.Context
import android.content.ContextWrapper
import android.content.Intent
import android.webkit.MimeTypeMap
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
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
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.text.withStyle
import androidx.core.content.FileProvider
import com.getinfinitary.kit.PhoneCardFile
import com.getinfinitary.kit.PhoneCardFileOpening
import com.getinfinitary.kit.PhoneCardFileStore
import com.getinfinitary.kit.PhoneCardRequest
import com.getinfinitary.kit.PhoneFileSize
import com.getinfinitary.kit.PhoneMessages
import com.getinfinitary.kit.PhoneSession
import kotlinx.serialization.json.JsonPrimitive
import java.io.File

/**
 * Where an opened file's copy waits and how it is shown (docs/android.md, "Files on a card"): the copy sits in the app's
 * private cache, reached by the system viewer through this app's FileProvider with a read grant, or handed to the share
 * sheet when no app views its type. The viewer is started for a result in this app's own task, so its return reaches the
 * rows that opened it, and a card that goes while its viewer shows takes the viewer with it.
 */
internal object CardFileViewer {
    /** The request code the viewer is started and finished by. */
    const val REQUEST = 7850

    private var owner: Any? = null
    private var onReturn: (() -> Unit)? = null

    fun store(context: Context): PhoneCardFileStore = PhoneCardFileStore(File(context.cacheDir, "card-files"))

    fun authority(context: Context): String = "${context.packageName}.cardfiles"

    /**
     * Shows [copy] in the system viewer, or the share sheet when no app views its type; [returned] hears the viewer come
     * back, and [lent] hears the copy handed to the share sheet.
     */
    fun show(context: Context, copy: File, owner: Any, returned: () -> Unit, lent: () -> Unit): Boolean {
        val activity = context.activity() ?: return false
        val uri = FileProvider.getUriForFile(activity, authority(activity), copy)
        val type = MimeTypeMap.getSingleton().getMimeTypeFromExtension(copy.extension.lowercase()) ?: "application/octet-stream"
        val view = Intent(Intent.ACTION_VIEW).setDataAndType(uri, type).addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
        @Suppress("DEPRECATION")
        try {
            activity.startActivityForResult(view, REQUEST)
            this.owner = owner
            onReturn = returned
        } catch (_: ActivityNotFoundException) {
            val send = Intent(Intent.ACTION_SEND).setType(type).putExtra(Intent.EXTRA_STREAM, uri)
                .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
            send.clipData = ClipData.newRawUri(copy.name, uri)
            try {
                // The share sheet's close reaches this app by no signal it can trust: it starts through trampolines that
                // answer a result and pause, resume and focus this app before the sheet shows. Its copy is lent instead.
                activity.startActivity(Intent.createChooser(send, null))
                lent()
            } catch (_: ActivityNotFoundException) {
                return false
            }
        }
        return true
    }

    /** The viewer came back: MainActivity hands its result here. */
    fun returned() {
        val heard = onReturn
        owner = null
        onReturn = null
        heard?.invoke()
    }

    /** The rows that opened the viewer went: the viewer goes too, its copy with the rows. */
    fun close(context: Context, owner: Any) {
        if (this.owner !== owner) return
        this.owner = null
        onReturn = null
        context.activity()?.finishActivity(REQUEST)
    }

    private fun Context.activity(): Activity? {
        var context: Context? = this
        while (context != null) {
            if (context is Activity) return context
            context = (context as? ContextWrapper)?.baseContext
        }
        return null
    }
}

/**
 * A card's files for the captain (the iPhone's `PhoneCardFileRows`, the desktop's `CardFiles.tsx` with Open in place of
 * Save): Open reads the file from the computer with a progress bar and Cancel, then shows it in the system viewer. Five
 * or more fold to three rows and a counting row with Show all, and no Save all.
 */
@Composable
fun CardFileRows(session: PhoneSession, cardId: String, files: List<PhoneCardFile>, inset: Boolean = true) {
    // A revision's list is a new list: it folds again from its own count, as on the desktop.
    key(files.map { it.id }) { CardFileList(session, cardId, files, inset) }
}

/** The desktop's FOLD_AT and SHOWN_FOLDED (`CardFiles.tsx`): never taller than four rows folded. */
private const val FOLD_AT = 4
private const val SHOWN_FOLDED = 3

@Composable
private fun CardFileList(session: PhoneSession, cardId: String, files: List<PhoneCardFile>, inset: Boolean) {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    val opening = remember { PhoneCardFileOpening(CardFileViewer.store(context), scope) }
    val state by opening.state.collectAsState()
    var open by remember { mutableStateOf(false) }
    DisposableEffect(opening) {
        onDispose {
            CardFileViewer.close(context, opening)
            opening.close()
        }
    }
    LaunchedEffect(state.shown) {
        val copy = state.shown ?: return@LaunchedEffect
        if (!CardFileViewer.show(context, copy, opening, returned = opening::dismiss, lent = opening::lend)) opening.dismiss()
    }
    val folds = files.size > FOLD_AT
    // A file still opening keeps its row, and so its Cancel, when the list folds over it.
    val rows = if (folds && !open) files.filterIndexed { index, file -> index < SHOWN_FOLDED || file.id == state.reading?.id } else files
    Column(
        Modifier.fillMaxWidth().then(if (inset) Modifier.padding(horizontal = PhoneTheme.space4, vertical = PhoneTheme.space2) else Modifier)
            .testTag("card-files"),
        verticalArrangement = Arrangement.spacedBy(PhoneTheme.space2),
    ) {
        for (file in rows) key(file.id) {
            CardFileRow(file, state, busy = state.reading != null || state.shown != null, onOpen = {
                opening.start(file) { offset ->
                    session.readCardFile(PhoneCardRequest.`file`, listOf(JsonPrimitive(cardId), JsonPrimitive(file.id), JsonPrimitive(offset)))
                }
            }, onCancel = opening::cancel)
        }
        if (folds) {
            val hidden = files.filter { file -> rows.none { it.id == file.id } }
            val counted = if (open) files else hidden
            val count = if (open) PhoneMessages.`cardFilesAll`(files.size) else PhoneMessages.`cardFilesMore`(hidden.size)
            CountingRow(count, PhoneFileSize.words(counted.sumOf { it.bytes.toLong() }), open) { open = !open }
        }
    }
}

@Composable
private fun CardFileRow(file: PhoneCardFile, state: PhoneCardFileOpening.State, busy: Boolean, onOpen: () -> Unit, onCancel: () -> Unit) {
    val palette = LocalPalette.current
    val received = state.reading?.takeIf { it.id == file.id }?.received
    val failure = state.failures[file.id]
    Column(Modifier.fillMaxWidth().testTag("card-file-row"), verticalArrangement = Arrangement.spacedBy(PhoneTheme.space2)) {
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(PhoneTheme.space3)) {
            FileLabel()
            val size = received?.let { PhoneMessages.`phoneCardFileProgress`(PhoneFileSize.words(it), PhoneFileSize.words(file.bytes)) }
                ?: PhoneFileSize.words(file.bytes)
            Text(
                buildAnnotatedString {
                    withStyle(SpanStyle(fontFamily = PhoneFonts.mono.fontFamily, color = palette.text)) { append(file.name) }
                    append(" · $size")
                },
                style = PhoneFonts.caption, color = palette.secondary, maxLines = 1, overflow = TextOverflow.MiddleEllipsis,
                modifier = Modifier.weight(1f).testTag("card-file-line"),
            )
            if (received != null) PhoneButton(PhoneMessages.`phoneCommonCancel`(), tag = "card-file-cancel", onClick = onCancel)
            // One file reads at a time, and the viewer shows one file.
            else PhoneButton(PhoneMessages.`cardFileOpen`(), enabled = !busy, tag = "card-file-open", onClick = onOpen)
        }
        if (received != null) {
            LinearProgressIndicator(
                progress = { if (file.bytes > 0) received.toFloat() / file.bytes else 0f },
                color = palette.accent, trackColor = palette.line,
                modifier = Modifier.fillMaxWidth().testTag("card-file-progress"),
            )
        }
        // The refusal's own words, whole: the phone has no hover to show a cut line.
        failure?.let { Text(it, style = PhoneFonts.caption, color = palette.text, modifier = Modifier.testTag("card-file-failure")) }
    }
}

@Composable
private fun CountingRow(count: String, size: String, open: Boolean, onToggle: () -> Unit) {
    val palette = LocalPalette.current
    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(PhoneTheme.space3)) {
        FileLabel()
        Text(
            buildAnnotatedString {
                withStyle(SpanStyle(color = palette.text)) { append(count) }
                append(" · $size")
            },
            style = PhoneFonts.caption, color = palette.secondary, maxLines = 1,
            modifier = Modifier.weight(1f).testTag("card-files-count"),
        )
        PhoneButton(
            if (open) PhoneMessages.`cardFilesShowFewer`() else PhoneMessages.`cardFilesShowAll`(),
            tag = "card-files-toggle", onClick = onToggle,
        )
    }
}

@Composable
private fun FileLabel() {
    Text(PhoneMessages.`cardFileLabel`().uppercase(), style = PhoneFonts.micro, color = LocalPalette.current.secondary, maxLines = 1)
}
