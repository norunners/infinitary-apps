package com.getinfinitary.kit

import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.doubleOrNull
import kotlinx.serialization.json.longOrNull

/**
 * An object's fields read as the iPhone kit's `Decodable` types read them: a required field missing or of another kind
 * refuses the whole value, as `decode` throws, and an optional one is null while absent or null but still refuses a
 * value of another kind, as `decodeIfPresent` does.
 */
internal class PhoneFields(val obj: JsonObject) {
    /** Whether the key is there at all, null included, as a keyed container's `contains`. */
    fun has(key: String): Boolean = obj.containsKey(key)

    private fun present(key: String): JsonElement? = obj[key]?.takeUnless { it is JsonNull }

    fun string(key: String): String = stringOr(key) ?: refuse()
    fun stringOr(key: String): String? = present(key)?.let { readString(it) }

    fun double(key: String): Double = doubleOr(key) ?: refuse()
    fun doubleOr(key: String): Double? = present(key)?.let { readDouble(it) }

    fun int(key: String): Int = intOr(key) ?: refuse()
    fun intOr(key: String): Int? = present(key)?.let { readInt(it) }

    fun bool(key: String): Boolean = boolOr(key) ?: refuse()
    fun boolOr(key: String): Boolean? = present(key)?.let { readBool(it) }

    fun <T> obj(key: String, read: (JsonElement) -> T): T = objOr(key, read) ?: refuse()
    fun <T> objOr(key: String, read: (JsonElement) -> T): T? = present(key)?.let(read)

    fun <T> list(key: String, read: (JsonElement) -> T): List<T> = listOr(key, read) ?: refuse()
    fun <T> listOr(key: String, read: (JsonElement) -> T): List<T>? =
        present(key)?.let { (it as? JsonArray ?: refuse()).map(read) }

    fun <T> map(key: String, read: (JsonElement) -> T): Map<String, T> = mapOr(key, read) ?: refuse()
    fun <T> mapOr(key: String, read: (JsonElement) -> T): Map<String, T>? =
        present(key)?.let { value -> (value as? JsonObject ?: refuse()).mapValues { (_, field) -> read(field) } }

    /** The field as it came, kept whole where the iPhone keeps it whole; null while absent or null. */
    fun raw(key: String): JsonElement? = present(key)

    companion object {
        fun of(value: JsonElement): PhoneFields = PhoneFields(value as? JsonObject ?: refuse())

        fun refuse(): Nothing = throw PhoneError.InvalidReply

        fun readString(value: JsonElement): String = (value as? JsonPrimitive)?.takeIf { it.isString }?.content ?: refuse()
        fun readDouble(value: JsonElement): Double = (value as? JsonPrimitive)?.takeIf { !it.isString }?.doubleOrNull ?: refuse()
        /** A whole number; one written with a fraction of zero, as JSON may, reads whole too. */
        fun readInt(value: JsonElement): Int {
            val number = value as? JsonPrimitive ?: refuse()
            if (number.isString) refuse()
            number.longOrNull?.let { if (it in Int.MIN_VALUE..Int.MAX_VALUE) return it.toInt() }
            val double = number.doubleOrNull ?: refuse()
            if (double % 1.0 != 0.0 || double < Int.MIN_VALUE || double > Int.MAX_VALUE) refuse()
            return double.toInt()
        }
        fun readBool(value: JsonElement): Boolean = (value as? JsonPrimitive)?.takeIf { !it.isString }?.booleanOrNull ?: refuse()
    }
}
