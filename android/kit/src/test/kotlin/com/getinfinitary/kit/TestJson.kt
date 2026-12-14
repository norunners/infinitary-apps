package com.getinfinitary.kit

import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import java.io.File

/** A test's JSON written as maps and lists, as the iPhone's tests hand `JSONSerialization` theirs. */
internal fun json(value: Any?): JsonElement = when (value) {
    null -> JsonNull
    is JsonElement -> value
    is String -> JsonPrimitive(value)
    is Number -> JsonPrimitive(value)
    is Boolean -> JsonPrimitive(value)
    is Map<*, *> -> JsonObject(value.entries.associate { (key, field) -> key as String to json(field) })
    is List<*> -> JsonArray(value.map(::json))
    else -> error("No JSON for $value")
}

/** One of the iPhone kit's recorded fixtures, which the Android kit replays from where that kit keeps them. */
internal fun iosFixture(name: String): JsonElement =
    PhoneJson.parse(File(System.getProperty("infinitary.iosFixtures") ?: error("The build names the iPhone kit's fixtures"), name).readText())
