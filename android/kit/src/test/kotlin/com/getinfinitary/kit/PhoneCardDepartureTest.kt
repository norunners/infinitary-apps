package com.getinfinitary.kit

import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * The card that comes up after the shown one leaves Home's row picks what the desktop stack picks after a close, from
 * the desktop's recorded choices the iPhone's `PhoneCardDepartureTests` replays too (`scripts/generate-phone-scene.ts`).
 */
class PhoneCardDepartureTest {
    @Test fun picksTheCardTheMacPicks() {
        val readings = iosFixture("PhoneCardDeparture.generated.json").list
        assertTrue(readings.isNotEmpty())
        for (reading in readings) {
            val unread = reading["unread"].list.map { it.text }.toSet()
            val picked = PhoneCardDeparture.comesUp(
                reading["left"].text, reading["previous"].list.mapNotNull { it.text }, reading["ids"].list.mapNotNull { it.text }, unread::contains,
            )
            assertEquals(reading["name"].text, reading["comesUp"].text, picked)
        }
    }
}
