package com.getinfinitary.kit

import kotlinx.serialization.json.JsonElement

/** A computer's public presence: its name and whether it is in reach. It carries no address, sign-in or device operation. */
data class PhoneComputerPresence(val id: String, val name: String, val inReach: Boolean?) {
    companion object {
        /** The presence list, or null when the reply is not one; an entry without an id or name is left out. */
        fun list(value: JsonElement?): List<PhoneComputerPresence>? {
            if (value !is kotlinx.serialization.json.JsonArray) return null
            return value.mapNotNull { entry ->
                val id = entry["id"].text ?: return@mapNotNull null
                val name = entry["name"].text ?: return@mapNotNull null
                PhoneComputerPresence(id, name, entry["inReach"].bool)
            }
        }
    }
}

/** An effect heard live, which the crew scene plays once; never rebuilt from a replay or a board snapshot. */
data class PhoneSceneSignal(val kind: Kind, val taskId: String, val tokens: Double) {
    enum class Kind { Report, Steer, Failed, Usage }

    companion object {
        fun read(event: JsonElement): PhoneSceneSignal? {
            val type = event["type"].text ?: return null
            val id = event["taskId"].text ?: return null
            return when {
                type == "task_report" -> PhoneSceneSignal(Kind.Report, id, 0.0)
                type == "task_event" && event["reached"].bool == true -> PhoneSceneSignal(Kind.Steer, id, 0.0)
                type == "turn_failed" && event["crewmate"].bool == true -> PhoneSceneSignal(Kind.Failed, id, 0.0)
                type == "turn_end" -> {
                    val usage = event["usage"] ?: return null
                    val total = listOf("input", "output", "cacheRead", "cacheWrite").sumOf { usage[it].numeric ?: 0.0 }
                    if (total > 0 && total.isFinite()) PhoneSceneSignal(Kind.Usage, id, total) else null
                }
                else -> null
            }
        }
    }
}
