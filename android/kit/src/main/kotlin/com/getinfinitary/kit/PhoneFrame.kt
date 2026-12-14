package com.getinfinitary.kit

import kotlinx.coroutines.CoroutineDispatcher
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject

/**
 * One frame from the computer, parsed and its heavy payloads decoded off the main thread, so a large card list or board
 * never holds the screens (the iPhone's `PhoneFrame`). The session reads it on its own thread in arrival order; a payload
 * whose decoding failed throws only where the session reads it, so a payload the session ignores fails nothing.
 */
class PhoneFrame private constructor(
    val frame: JsonObject,
    private val cards: Result<List<PhoneCard>>?,
    private val board: Result<PhoneBoard>? = null,
    private val delta: Result<PhoneBoardDelta>? = null,
) {
    val kind: String? get() = frame["t"].text

    fun cards(): List<PhoneCard> = cards?.getOrThrow() ?: throw PhoneError.InvalidReply

    /** A board the kit refuses fails the frame, so the phone reads it again rather than showing Tasks empty. */
    fun board(): PhoneBoard = board?.getOrNull() ?: throw PhoneError.InvalidReply

    fun delta(): PhoneBoardDelta = delta?.getOrNull() ?: throw PhoneError.InvalidReply

    companion object {
        /** Parses `text` on a worker thread, so a long frame never stalls a swipe; `reads` maps each read the session waits for to its channel. */
        suspend fun decode(text: String, reads: Map<Int, String>, on: CoroutineDispatcher = Dispatchers.Default, home: String? = null): PhoneFrame =
            withContext(on) { read(text, reads, home) }

        /** `home` is the computer's name, which the board's activity lines say in the phone's words. */
        fun read(text: String, reads: Map<Int, String>, home: String? = null): PhoneFrame {
            val parsed = try { PhoneJson.parse(text) } catch (_: Exception) { throw PhoneError.InvalidReply }
            val obj = parsed as? JsonObject ?: throw PhoneError.InvalidReply
            val channel = when (obj["t"].text) {
                "push" -> obj["channel"].text?.takeIf { obj.containsKey("payload") }
                "result" -> obj["id"].whole?.let { reads[it] }?.takeIf { obj["ok"].flag && obj.containsKey("value") }
                else -> null
            }
            val value: JsonElement? = if (obj["t"].text == "push") obj["payload"] else obj["value"]
            val cards = if (value != null && (channel == "inf:cards" || channel == PhoneContract.cards)) {
                runCatching { PhoneCard.list(value) }
            } else null
            val board = if (value != null && (channel == "inf:tasks" || channel == PhoneRequest.`board`.raw)) {
                runCatching { PhoneBoard.read(value, home) }
            } else null
            val delta = if (value != null && channel == "inf:tasks:delta") runCatching { PhoneBoardDelta.read(value, home) } else null
            return PhoneFrame(obj, cards, board, delta)
        }
    }
}

/**
 * `frame-parts`: a frame longer than one piece comes as `{"t":"parts","bytes":N}`, then whole text messages that add up
 * to its N UTF-8 bytes with nothing between them. Each part is heard as it arrives, so an answer still arriving is never
 * taken for one that is stuck.
 */
class PhoneParts {
    private var owed = 0
    private var have = 0
    private val gathered = StringBuilder()

    /** The frame `text` is or completes, or null while a frame's parts are still arriving. */
    fun read(text: String): String? {
        if (owed == 0) {
            owed = header(text) ?: return text
            return null
        }
        gathered.append(text)
        have += text.toByteArray(Charsets.UTF_8).size
        if (have < owed) return null
        val whole = gathered.toString()
        val exact = have == owed
        owed = 0; have = 0; gathered.setLength(0)
        if (!exact) throw PhoneError.InvalidReply
        return whole
    }

    private fun header(text: String): Int? {
        if (text.toByteArray(Charsets.UTF_8).size > 64) return null
        val obj = runCatching { PhoneJson.parse(text) }.getOrNull() as? JsonObject ?: return null
        if (obj["t"].text != "parts") return null
        val bytes = obj["bytes"].whole
        if (bytes == null || bytes <= 0 || bytes > PhoneContract.maxFrameBytes) throw PhoneError.InvalidReply
        return bytes
    }
}
