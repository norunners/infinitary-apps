package com.getinfinitary.kit

import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.doubleOrNull
import kotlinx.serialization.json.longOrNull

/** JSON at the published connection boundary, read the way the iPhone kit's `PhoneJSON` reads it. */
object PhoneJson {
    val format: Json = Json { ignoreUnknownKeys = true; explicitNulls = false }

    fun parse(text: String): JsonElement = format.parseToJsonElement(text)

    fun write(value: JsonElement): String = format.encodeToString(JsonElement.serializer(), value)

    fun obj(vararg pairs: Pair<String, JsonElement?>): JsonObject =
        JsonObject(pairs.mapNotNull { (key, value) -> value?.let { key to it } }.toMap())

    fun of(value: String?): JsonElement = value?.let(::JsonPrimitive) ?: JsonNull
    fun of(value: Number?): JsonElement = value?.let(::JsonPrimitive) ?: JsonNull
    fun of(value: Boolean?): JsonElement = value?.let(::JsonPrimitive) ?: JsonNull
    fun list(values: List<JsonElement>): JsonArray = JsonArray(values)
}

/** A member of an object, or null on anything else. */
operator fun JsonElement?.get(key: String): JsonElement? = (this as? JsonObject)?.get(key)

/** A string, never a number or flag written as one. */
val JsonElement?.text: String? get() = (this as? JsonPrimitive)?.takeIf { it.isString }?.content

val JsonElement?.numeric: Double? get() = (this as? JsonPrimitive)?.takeIf { !it.isString }?.doubleOrNull

/** A whole number, as `JSONSerialization` reads `Int` on the iPhone: a fraction is none. */
val JsonElement?.whole: Int?
    get() = (this as? JsonPrimitive)?.takeIf { !it.isString }?.longOrNull?.takeIf { it in Int.MIN_VALUE..Int.MAX_VALUE }?.toInt()

val JsonElement?.flag: Boolean get() = (this as? JsonPrimitive)?.takeIf { !it.isString }?.booleanOrNull == true

val JsonElement?.bool: Boolean? get() = (this as? JsonPrimitive)?.takeIf { !it.isString }?.booleanOrNull

val JsonElement?.list: List<JsonElement> get() = (this as? JsonArray) ?: emptyList()

val JsonElement?.isNull: Boolean get() = this == null || this is JsonNull
