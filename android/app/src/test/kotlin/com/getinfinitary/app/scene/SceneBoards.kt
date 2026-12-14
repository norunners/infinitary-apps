package com.getinfinitary.app.scene

import com.getinfinitary.kit.PhoneBoard
import com.getinfinitary.kit.PhoneComputerPresence
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive

/**
 * Boards for the scene's tests, written as the JSON the computer sends and read as the app reads it: the kit's
 * `PhoneBoard.read`, then `SceneBoard.of`.
 */
object SceneBoards {
    /** Plain Kotlin maps, lists and values as JSON. */
    fun json(value: Any?): JsonElement = when (value) {
        null -> JsonNull
        is JsonElement -> value
        is String -> JsonPrimitive(value)
        is Number -> JsonPrimitive(value)
        is Boolean -> JsonPrimitive(value)
        is Map<*, *> -> JsonObject(value.entries.associate { (k, v) -> k as String to json(v) })
        is List<*> -> JsonArray(value.map { json(it) })
        else -> error("Not JSON: $value")
    }

    /** A running crewmate's task row, as the board carries one. */
    fun task(id: String, project: String = "p", createdAt: Double = 0.0, vararg extra: Pair<String, Any?>): MutableMap<String, Any?> =
        mutableMapOf<String, Any?>(
            "id" to id, "key" to id, "projectId" to project, "kind" to "work", "title" to id, "status" to "active",
            "createdAt" to createdAt, "blockedBy" to emptyList<String>(), "activity" to "running",
        ).apply { putAll(extra) }

    fun board(seq: Int, tasks: List<Map<String, Any?>>, projects: List<Map<String, Any?>> = listOf(mapOf("id" to "p", "name" to "Infinitary"))): SceneBoard =
        SceneBoard.of(PhoneBoard.read(json(mapOf("seq" to seq, "tasks" to tasks, "projects" to projects, "links" to emptyList<Any>()))))!!

    val studio = listOf(PhoneComputerPresence("studio", "Studio", true))

    /** `home` crew on the Mac (`home-1`...) and `remote` on the Studio (`studio-1`...), read as the scene's cache reads them. */
    fun crew(home: Int, remote: Int): PhoneSceneRoster {
        val tasks = (1..home).map { task("home-$it") } + (1..remote).map { task("studio-$it", extra = arrayOf("executionDeviceId" to "studio")) }
        return PhoneSceneRoster.Cache().read(board(1, tasks), studio, "Mac", true, 1, 1)
    }
}
