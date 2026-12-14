package com.getinfinitary.kit

import kotlinx.coroutines.channels.Channel
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import java.io.File

/**
 * A computer's end of one connection, for the kit's and the app's tests: what the phone sent, and frames to send it.
 * It answers reads as a computer holding the iPhone kit's own Home fixture does; `served` answers other reads by
 * channel, such as a board, a feed or a conversation page the iPhone kit's fixtures recorded.
 */
class StandInComputer(private val served: Map<String, JsonElement> = emptyMap()) : PhoneSocket {
    val inbox = Channel<String>(Channel.UNLIMITED)
    val sent = mutableListOf<JsonObject>()
    var cancelled: Int? = null
    override var pongs = 0
    override var closeCode: Int? = null
    private var answered = 0

    override fun send(text: String) {
        if (cancelled != null) throw PhoneSocketEnded(cancelled)
        synchronized(sent) { sent += PhoneJson.parse(text) as JsonObject }
    }

    override suspend fun receive(): String = inbox.receiveCatching().getOrNull() ?: throw PhoneSocketEnded(closeCode)

    override fun cancel(code: Int) { if (cancelled == null) cancelled = code; inbox.close() }

    fun frame(vararg fields: Pair<String, Any?>) { inbox.trySend(PhoneJson.write(json(fields.toMap()) as JsonObject)) }

    val invokes: List<JsonObject> get() = synchronized(sent) { sent.filter { it["t"].text == "invoke" } }

    fun welcome(seq: Int, catchUp: String, access: String = "full", name: String = "Studio", changes: List<String> = emptyList(), laterChanges: List<String> = emptyList()) = frame(
        "t" to "welcome", "epoch" to "e1", "seq" to seq, "catchUp" to catchUp, "access" to access,
        "name" to name, "protocolVersion" to PhoneContract.version,
        "changes" to listOf(PhoneContract.catchUpShown) + changes,
        "laterChanges" to laterChanges,
    )

    /** Answers every read the phone has out, as a computer holding `cards` does. */
    fun answer(cards: JsonElement = home) {
        val reads = invokes
        for (read in reads.drop(answered)) {
            val value: JsonElement = served[read["channel"].text] ?: when (read["channel"].text) {
                PhoneContract.cards -> cards
                PhoneContract.feed -> JsonArray(emptyList())
                // An empty board in the shape the computer answers: a board without its seq or projects fails the frame.
                PhoneRequest.`board`.raw -> PhoneJson.obj("seq" to JsonPrimitive(0), "tasks" to JsonArray(emptyList()), "projects" to JsonArray(emptyList()))
                PhoneRequest.`firstRun`.raw -> PhoneJson.obj("done" to JsonPrimitive(true))
                else -> JsonNull
            }
            frame("t" to "result", "id" to read["id"].whole, "ok" to true, "value" to value)
        }
        answered = reads.size
    }

    companion object {
        /** The iPhone kit's Home fixture (`PhoneIntents.json`), which both phones replay. */
        val fixture: JsonElement by lazy {
            PhoneJson.parse(File(System.getProperty("infinitary.iosFixtures") ?: error("The build names the iPhone kit's fixtures"), "PhoneIntents.json").readText())
        }
        val home: JsonElement get() = fixture["home"]!!

        /** One of the iPhone kit's recorded fixtures by its file name, such as `PhoneTaskList.generated.json`. */
        fun recorded(name: String): JsonElement =
            PhoneJson.parse(File(System.getProperty("infinitary.iosFixtures") ?: error("The build names the iPhone kit's fixtures"), name).readText())

        /** A frame's fields as JSON: maps, lists, words, numbers and flags as written in the test. */
        fun json(value: Any?): JsonElement = when (value) {
            null -> JsonNull
            is JsonElement -> value
            is String -> JsonPrimitive(value)
            is Number -> JsonPrimitive(value)
            is Boolean -> JsonPrimitive(value)
            is Map<*, *> -> JsonObject(value.entries.associate { (key, field) -> key as String to json(field) })
            is List<*> -> JsonArray(value.map(::json))
            else -> error("No JSON for $value")
        }
    }
}
