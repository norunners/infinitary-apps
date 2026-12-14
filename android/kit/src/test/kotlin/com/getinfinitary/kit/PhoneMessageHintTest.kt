package com.getinfinitary.kit

import kotlinx.serialization.json.JsonNull
import org.junit.Assert.assertEquals
import org.junit.Test

/**
 * INF-11896: a message sent while a card is on Home names that card as `visibleCardId`; INF-13064: one sent while a
 * task's record shows beside Home names that task as `taskId` instead. Both as the iPhone's
 * `testMessageContextFollowsTheShownEntry` reads its `PhoneMessageContext.fields`.
 */
class PhoneMessageHintTest {
    private fun card(id: String, title: String, ending: Map<String, String>? = null) = PhoneCard.read(json(mapOf(
        "id" to id, "title" to title, "author" to "firstmate", "meta" to "firstmate", "body" to "<p>$title?</p>",
        "actions" to listOf(mapOf("id" to "yes", "label" to "Move them", "default" to true)), "ending" to ending,
    )))

    private val hero = card("card-fm-phone-hero", "Move harbour-tides into harbour-charts")

    @Test fun theComputersCardOnHomeIsNamed() {
        assertEquals(mapOf("visibleCardId" to "card-fm-phone-hero"), PhoneMessageHint.fields(hero, record = null))
    }

    @Test fun noCardOnHomeNamesNone() {
        assertEquals(emptyMap<String, String>(), PhoneMessageHint.fields(null, record = null))
    }

    @Test fun anOpenRecordNamesItsTaskAndNoCard() {
        assertEquals(mapOf("taskId" to "phone-work"), PhoneMessageHint.fields(hero, record = "phone-work"))
    }

    @Test fun aPanelsOwnCardIsNeverNamed() {
        val panelCard = PhoneCard.panelCard(PhonePanelCardEntry(
            panel = "tide-tables", id = "today", view = "card.html", title = "Today's tides", width = "medium",
            height = "content", data = JsonNull, revision = 1, kept = JsonNull,
        ))
        assertEquals(emptyMap<String, String>(), PhoneMessageHint.fields(panelCard, record = null))
    }

    @Test fun aPastCardIsNotTheCardInView() {
        val answered = card("card-fm-phone-hero", "Move harbour-tides into harbour-charts", mapOf("how" to "chose", "actionId" to "yes"))
        assertEquals(emptyMap<String, String>(), PhoneMessageHint.fields(answered, record = null))
    }
}
