package com.getinfinitary.kit

import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive

/**
 * The phone's own usage events, as the iPhone's `PhoneDiagnosticsQueue` (docs/sharing.md, "A phone's events"): they wait
 * here, in memory only, until the computer is in reach, and go to that computer alone. The computer decides from its own
 * Diagnostics switch whether anything leaves, so the phone holds no switch, no install ID and no address but its
 * computer's.
 */
class PhoneDiagnosticsQueue {
    class Waiting(val event: PhoneDiagnosticEvent, val device: PhoneDiagnosticDevice, val level: String?, val at: Long)

    private val waiting = ArrayList<Waiting>()

    val count: Int get() = waiting.size

    /** `level` rides only the scene level event, which always carries it (`contract-changes/phone-scene-level.md`). */
    fun note(event: PhoneDiagnosticEvent, device: PhoneDiagnosticDevice, level: String?, atMillis: Long) {
        if (waiting.size >= HELD) return
        waiting += Waiting(event, device, level, atMillis)
    }

    /** Every waiting event as the computer's request reads it, oldest first, leaving none: one is handed over once. */
    fun handOver(version: String): List<JsonElement> {
        val handed = waiting.map { w ->
            val data = buildMap<String, JsonElement> {
                put("device", JsonPrimitive(w.device.raw))
                w.level?.let { put("level", JsonPrimitive(it)) }
            }
            PhoneJson.obj(
                "name" to JsonPrimitive(w.event.raw),
                "data" to JsonObject(data),
                "version" to JsonPrimitive(version),
                "at" to JsonPrimitive(w.at),
            )
        }
        waiting.clear()
        return handed
    }

    /** The computer takes none of them: it is older than this change, or this phone may only read from it. */
    fun drop() = waiting.clear()

    companion object {
        /** The most that wait while the computer is away, as many as the computer itself keeps; past it a new one is dropped. */
        const val HELD = 200
    }
}
