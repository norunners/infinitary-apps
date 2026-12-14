package com.getinfinitary.kit

import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.currentCoroutineContext
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import kotlinx.serialization.json.JsonElement
import java.io.File
import java.io.FileOutputStream
import java.security.MessageDigest
import java.util.Base64
import java.util.UUID

/**
 * A file for the captain a card carries (docs/card-authoring.md, "Files for the captain"), as the phone reads the card's
 * reference: never the bytes, which move only when Open is pressed (docs/android.md, "Files on a card"). A reference's
 * `kind` is the desktop's and the phone ignores it, as the iPhone does (`card-file-kind`).
 */
data class PhoneCardFile(val id: String, val name: String, val bytes: Int, val sha256: String) {
    companion object {
        private val SHA256 = Regex("^[0-9a-f]{64}$")

        /** A reference the computer's `cardFileSchema` would keep; anything else draws no row. */
        fun of(value: JsonElement?): PhoneCardFile? {
            val id = value["id"].text?.takeIf { it.isNotEmpty() } ?: return null
            val name = value["name"].text?.takeIf { it.isNotEmpty() } ?: return null
            val size = value["bytes"].numeric ?: return null
            if (size < 1 || size != Math.rint(size) || size > Int.MAX_VALUE) return null
            val sha256 = value["sha256"].text?.takeIf { SHA256.matches(it) } ?: return null
            return PhoneCardFile(id, name, size.toInt(), sha256)
        }

        fun list(value: JsonElement?): List<PhoneCardFile> = value.list.mapNotNull(::of)
    }
}

/**
 * A file the captain's own panel's background work kept for its pages to show (docs/personal-panels.md, "Files a panel
 * shows"), which the panel names only by its id: the computer's first piece of it says its name, size and sha256, which
 * every later piece and the whole file must then match (docs/android.md, "Files a panel shows").
 */
object PhonePanelKeptFile {
    /** `PANEL_KEPT_FILE_ID` (src/shared/personal/keptFiles.ts): the first half of the file's sha256. */
    private val ID = Regex("^[0-9a-f]{32}$")

    fun isId(id: String): Boolean = ID.matches(id)

    /**
     * The file a first piece names, or null when it is not the start of the file asked for: a piece at another offset, a
     * reference a card's would not pass, or a sha256 that does not begin with the id.
     */
    fun file(id: String, first: JsonElement?): PhoneCardFile? {
        if (!isId(id) || first["offset"].numeric != 0.0) return null
        val file = PhoneCardFile.of(PhoneJson.obj("id" to PhoneJson.of(id), "name" to first["name"], "bytes" to first["bytes"], "sha256" to first["sha256"]))
            ?: return null
        return file.takeIf { it.sha256.startsWith(id) }
    }
}

/** The size words a file row shows, "48 KB" or "1.2 GB" (`fileSizeWords`, src/shared/attachments.ts). */
object PhoneFileSize {
    fun words(bytes: Long): String = when {
        bytes < 1024 -> "$bytes B"
        bytes < 1024 * 1024 -> "${maxOf(1L, Math.round(bytes / 1024.0))} KB"
        bytes < 1024L * 1024 * 1024 -> String.format(java.util.Locale.ROOT, "%.1f MB", bytes / (1024.0 * 1024))
        else -> String.format(java.util.Locale.ROOT, "%.1f GB", bytes / (1024.0 * 1024 * 1024))
    }

    fun words(bytes: Int): String = words(bytes.toLong())
}

/**
 * Where an opened file's copy waits while its viewer shows it: one folder per open inside [root], in the app's private
 * cache. Nothing else is ever written there, so a start removes the whole of it, a copy the app was closed over included.
 */
class PhoneCardFileStore(val root: File) {
    /** At each start: every copy a viewer left. */
    fun sweep() {
        root.deleteRecursively()
    }

    /** When the viewer returns: the copy and its folder, and only a folder directly inside [root]. */
    fun remove(copy: File) {
        val folder = copy.absoluteFile.normalize().parentFile ?: return
        if (folder.parentFile?.path != root.absoluteFile.normalize().path) return
        folder.deleteRecursively()
    }

    companion object {
        /**
         * The name a copy takes: its own last part, without control characters or a leading dot (`downloadsName`,
         * src/core/files/downloadsSave.ts), so a name never reaches outside its folder.
         */
        fun copyName(name: String): String {
            val last = name.replace('\\', '/').split('/').lastOrNull { it.isNotEmpty() } ?: ""
            val plain = buildString {
                var i = 0
                while (i < last.length) {
                    val point = last.codePointAt(i)
                    if (point >= 0x20 && point != 0x7f) appendCodePoint(point)
                    i += Character.charCount(point)
                }
            }
            // Leading spaces and dots go together, so ". .." can never become "..".
            val trimmed = plain.dropWhile { it == '.' || it.isWhitespace() }.trim()
            return trimmed.ifEmpty { "file" }
        }
    }
}

/** Why an open stopped before the file arrived whole. */
sealed class PhoneCardFileRefusal(message: String) : Exception(message) {
    /** A piece or the whole file did not match the card's reference. */
    class Mismatch : PhoneCardFileRefusal(PhoneMessages.phoneCardFileMismatch())

    /** Larger than the most a card may carry (`CARD_FILES_PARAM`'s 1 GB, src/core/pi/cardTool.ts). */
    class TooLarge : PhoneCardFileRefusal(PhoneMessages.phoneCardFileTooLarge())
}

/**
 * Opening a card's file: it is read from the computer a piece of 1 MB at a time (`inf:cards:file`, the read the desktop's
 * Save makes), each piece checked against the card's reference, into a part file in a folder of its own; only once its
 * sha256 matches does it take its name. A refusal, a mismatch or Cancel leaves nothing behind.
 */
object PhoneCardFileFetch {
    /** `CARD_FILE_PIECE_BYTES` (src/shared/cardFiles.ts): the most one answer carries. */
    const val PIECE_BYTES = 1024 * 1024
    const val LARGEST = 1024 * 1024 * 1024

    /** [read] asks the computer for the piece at an offset; [progress] hears the bytes checked so far. */
    suspend fun fetch(
        file: PhoneCardFile,
        store: PhoneCardFileStore,
        read: suspend (Int) -> JsonElement,
        progress: suspend (Int) -> Unit = {},
    ): File {
        if (file.bytes > LARGEST) throw PhoneCardFileRefusal.TooLarge()
        val folder = File(store.root, UUID.randomUUID().toString())
        if (!folder.mkdirs()) throw java.io.IOException("card file folder")
        try {
            val part = File(folder, ".part")
            val hash = MessageDigest.getInstance("SHA-256")
            var written = 0
            FileOutputStream(part).use { out ->
                while (written < file.bytes) {
                    currentCoroutineContext().ensureActive()
                    val answer = read(written)
                    currentCoroutineContext().ensureActive()
                    val data = answer["data"].text?.let { runCatching { Base64.getDecoder().decode(it) }.getOrNull() }
                    if (answer["offset"].numeric != written.toDouble() || answer["bytes"].numeric != file.bytes.toDouble() ||
                        answer["sha256"].text != file.sha256 || data == null || data.isEmpty() ||
                        data.size > PIECE_BYTES || written.toLong() + data.size > file.bytes
                    ) throw PhoneCardFileRefusal.Mismatch()
                    out.write(data)
                    hash.update(data)
                    written += data.size
                    progress(written)
                }
            }
            val digest = hash.digest().joinToString("") { "%02x".format(it) }
            if (digest != file.sha256) throw PhoneCardFileRefusal.Mismatch()
            val copy = File(folder, PhoneCardFileStore.copyName(file.name))
            if (!part.renameTo(copy)) throw java.io.IOException("card file rename")
            return copy
        } catch (error: Throwable) {
            folder.deleteRecursively()
            throw error
        }
    }
}

/**
 * The one open a card's rows run at a time, why each file last failed, and the copy the viewer shows (docs/android.md,
 * "Files on a card"). The copy goes when the viewer returns ([dismiss]), when another open starts, and, with the read,
 * when the rows that own this go ([close]): a card revised, answered or removed takes its rows away. A copy handed to the
 * share sheet ([lend]) frees the rows at once and goes at the next open or with the rows, since the sheet's close is not
 * heard.
 */
class PhoneCardFileOpening(private val store: PhoneCardFileStore, private val scope: CoroutineScope) {
    data class Reading(val id: String, val received: Int)

    data class State(
        val reading: Reading? = null,
        val failures: Map<String, String> = emptyMap(),
        /** The copy a viewer shows, until it returns. */
        val shown: File? = null,
        /** The id of the panel's kept file last asked for ([startKept]), whose strip shows under the panel from the press. */
        val keptId: String? = null,
        /** That file, once its first piece named it. */
        val kept: PhoneCardFile? = null,
    )

    private val _state = MutableStateFlow(State())
    val state: StateFlow<State> = _state.asStateFlow()

    private var fetch: Job? = null

    /** The copy the share sheet was handed, until the next open or the rows go. */
    private var lent: File? = null

    /** The running read, for a test to await. */
    val pending: Job? get() = fetch

    /** [read] asks the computer for the piece of [file] at an offset (`inf:cards:file`). */
    fun start(file: PhoneCardFile, read: suspend (Int) -> JsonElement) {
        fetch?.cancel()
        _state.value.shown?.let(store::remove)
        lent?.let(store::remove)
        lent = null
        _state.update { State(Reading(file.id, 0), it.failures - file.id, null, it.keptId, it.kept) }
        begin(file.id, { error -> (error as? PhoneCardFileRefusal)?.message ?: (error as? PhoneError)?.message ?: PhoneMessages.cardFileOpenFailed() }) {
            file to read
        }
    }

    /**
     * A panel's `files.show` (docs/android.md, "Files a panel shows"): [read] asks the computer for the piece of the kept
     * file [id] at an offset (`inf:plugins:kept-file`). From the press the strip waits with Cancel, since a read waits for
     * the computer to be in reach; the first piece names the file, and the read goes on from it as a card's does. [answer]
     * hears true once that piece names the file asked for, and false when one already reads or shows, or Cancel, the page
     * going, a refusal or a piece that is not that file stopped it first.
     */
    fun startKept(id: String, read: suspend (Int) -> JsonElement, answer: (Boolean) -> Unit) {
        val now = _state.value
        if (now.reading != null || now.shown != null || !PhonePanelKeptFile.isId(id)) { answer(false); return }
        lent?.let(store::remove)
        lent = null
        _state.update { State(Reading(id, 0), it.failures - id, null, keptId = id, kept = null) }
        val words = { error: Exception ->
            if (error is PhoneCardFileRefusal.Mismatch) PhoneMessages.`phonePanelFileMismatch`()
            else (error as? PhoneCardFileRefusal)?.message ?: (error as? PhoneError)?.message ?: PhoneMessages.cardFileOpenFailed()
        }
        begin(id, words, answer) {
            val first = read(0)
            val file = PhonePanelKeptFile.file(id, first) ?: throw PhoneCardFileRefusal.Mismatch()
            _state.update { if (it.keptId == id) it.copy(kept = file) else it }
            file to { offset: Int -> if (offset == 0) first else read(offset) }
        }
    }

    /** [name] finds the file and how to read it; [answer] hears, once, whether it did. All of it runs in the one read Cancel stops. */
    private fun begin(
        id: String,
        words: (Exception) -> String,
        answer: (Boolean) -> Unit = {},
        name: suspend () -> Pair<PhoneCardFile, suspend (Int) -> JsonElement>,
    ) {
        lateinit var job: Job
        job = scope.launch {
            var answered = false
            try {
                val (file, read) = name()
                currentCoroutineContext().ensureActive()
                answered = true; answer(true)
                val copy = PhoneCardFileFetch.fetch(file, store, read) { received ->
                    _state.update { if (it.reading?.id == id) it.copy(reading = Reading(id, received)) else it }
                }
                // Cancel may land after the last piece: the copy it no longer wants goes at once.
                if (!isActive || fetch !== job) { store.remove(copy); return@launch }
                fetch = null
                _state.update { it.copy(reading = null, shown = copy) }
            } catch (error: CancellationException) {
                throw error
            } catch (error: Exception) {
                if (fetch !== job) return@launch
                fetch = null
                _state.update { it.copy(reading = null, failures = it.failures + (id to words(error))) }
            } finally {
                if (!answered) answer(false)
            }
        }
        fetch = job
    }

    fun cancel() {
        fetch?.cancel()
        fetch = null
        _state.update { it.copy(reading = null) }
    }

    /** The viewer returned: its copy goes. */
    fun dismiss() {
        val shown = _state.value.shown ?: return
        store.remove(shown)
        _state.update { it.copy(shown = null) }
    }

    /** The share sheet has the copy: the rows free up, and the copy stays for the app the person picks to read. */
    fun lend() {
        val shown = _state.value.shown ?: return
        lent = shown
        _state.update { it.copy(shown = null) }
    }

    /** The rows went: the read stops and the copy goes. */
    fun close() {
        cancel()
        dismiss()
        lent?.let(store::remove)
        lent = null
    }
}
