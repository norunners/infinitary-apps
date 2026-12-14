package com.getinfinitary.kit

import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

/**
 * Where a card's live part, such as the architecture map, stands as the body names it: an element marked
 * `data-inf-expand` asks with its place among the body's such elements and a state of at most 4,096 bytes
 * (`docs/card-authoring.md`, `FRAME_EXPAND_STATE_MAX`), taken as the iPhone's card host takes it (`docs/ios.md`, "Cards").
 */
class PhoneCardPlaceTest {
    private fun asked(index: JsonElement?, state: JsonElement?): JsonObject = JsonObject(buildMap {
        put("type", JsonPrimitive("expand"))
        index?.let { put("index", it) }
        state?.let { put("state", it) }
    })

    @Test fun aPlaceIsAWholeIndexFromZeroAndAStateOfAtMost4096Bytes() {
        assertEquals(PhoneCardPlace(0, MAP_STATE), PhoneCardPlace.of(asked(JsonPrimitive(0), JsonPrimitive(MAP_STATE))))
        assertEquals(PhoneCardPlace(3, ""), PhoneCardPlace.of(asked(JsonPrimitive(3), JsonPrimitive(""))))
        for (index in listOf(JsonPrimitive(-1), JsonPrimitive(1.5), JsonPrimitive("1"), JsonNull, null)) {
            assertNull("index $index", PhoneCardPlace.of(asked(index, JsonPrimitive(MAP_STATE))))
        }
        for (state in listOf(JsonPrimitive(7), JsonObject(mapOf("place" to JsonPrimitive("cards"))), JsonNull, null)) {
            assertNull("state $state", PhoneCardPlace.of(asked(JsonPrimitive(0), state)))
        }
        // Two-byte letters fill the bound, so it counts the state's UTF-8 bytes, not its letters.
        val full = "é".repeat(4_096 / 2)
        assertEquals(PhoneCardPlace(1, full), PhoneCardPlace.of(asked(JsonPrimitive(1), JsonPrimitive(full))))
        assertNull(PhoneCardPlace.of(asked(JsonPrimitive(1), JsonPrimitive(full + "a"))))
    }

    @Test fun aCoverOpensAtThePlaceItWasGiven() {
        // The cover's body mounts with the place's JSON and names it back unchanged until the person moves the part.
        val place = PhoneCardPlace(2, MAP_STATE)
        assertEquals(place, PhoneCardPlace.of(place.json))
    }

    private companion object {
        /** Where an architecture map stands, as its part writes it: the boxes gone into, the comparison, the box chosen. */
        const val MAP_STATE = """{"place":["app","cards"],"changes":-1,"chosen":"cardHost","step":0}"""
    }
}
