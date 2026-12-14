package com.getinfinitary.kit

import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Test

/**
 * An open card's own script on Android reads the record and the board it declares, is refused what it did not declare,
 * and stops once the card ends or goes past, as on the iPhone (docs/ui-plugins.md, "A card's reads";
 * docs/live-prototype-security.md, "Phone cards": native code passes an ask "only while the card grants a read and only
 * on a read's channel", and the grant is "the card's crewmate's declaration while the card is neither past nor ended, and
 * none for a fact strip or a cover").
 *
 * Formal verification, exhaustive check over a bounded space. The rule, in one sentence: a card's body is granted exactly
 * the reads and views its card names while the card is neither past nor ended and none in a cover, and its ask reaches
 * the computer only while that grant holds something and only on a read's channel. Every channel the generated list
 * holds and names it does not, for a card open, ended, past, and both, with every declaration below, in the body and in
 * a cover.
 */
class PhoneCardReadsTest {
    /** How a card stands: as the computer sends an open card, one its author ended, and one put away as past. */
    private val states: Map<String, Map<String, JsonElement>> = mapOf(
        "open" to emptyMap(),
        "open, both fields null" to mapOf("ended" to JsonNull, "ending" to JsonNull),
        "ended" to mapOf("ended" to ended()),
        "past" to mapOf("ending" to JsonPrimitive("You pressed Got it")),
        "ended and past" to mapOf("ended" to ended(), "ending" to JsonPrimitive("You pressed Got it")),
    )

    /** What a card's crewmate declared, by the names a card's `reads` and `sql` carry. */
    private val declarations: Map<String, Map<String, JsonElement>> = mapOf(
        "nothing" to emptyMap(),
        "empty lists" to mapOf("reads" to names(), "sql" to names()),
        "a read" to mapOf("reads" to names("tasks.board")),
        "a view" to mapOf("sql" to names("v_tasks_v1")),
        "both" to mapOf("reads" to names("tasks.board", "quota.snapshot"), "sql" to names("v_tasks_v1")),
        "a read beside entries that are not names" to mapOf("reads" to JsonArray(listOf(JsonPrimitive(7), JsonNull, JsonPrimitive("tasks.board")))),
        "only entries that are not names" to mapOf("reads" to JsonArray(listOf(JsonPrimitive(7), JsonNull)), "sql" to JsonPrimitive("v_tasks_v1")),
    )

    /** Channels a body's script might name that the computer's list does not hold. */
    private val unlisted = listOf("inf:converse", "inf:cards:answer", "inf:cards:data", "inf:plugins", "", "INF:TASKS:BOARD")

    private fun ended() = JsonObject(mapOf(
        "by" to JsonPrimitive("crewmate"), "reason" to JsonPrimitive("Superseded by a newer count"),
        "at" to JsonPrimitive(1_797_200_000_000), "line" to JsonPrimitive("The crewmate ended it: Superseded by a newer count"),
    ))

    private fun names(vararg names: String) = JsonArray(names.map(::JsonPrimitive))

    private fun card(state: String, declaration: String) = PhoneCard.read(JsonObject(mapOf(
        "id" to JsonPrimitive("card-live"), "title" to JsonPrimitive("Live count"), "author" to JsonPrimitive("crewmate"),
        "body" to JsonPrimitive("<p id=\"count\">count: waiting</p>"), "actions" to JsonArray(emptyList()),
    ) + states.getValue(state) + declarations.getValue(declaration)))

    /** Whether the card stands open, written from the rule: neither ended nor past. */
    private fun open(state: String) = state.startsWith("open")

    /** The grant the rule gives, written from the declaration: each declared list's names, for an open card's body only. */
    private fun expectedGrant(state: String, declaration: String, cover: Boolean): Map<String, List<String>> {
        if (cover || !open(state)) return emptyMap()
        return when (declaration) {
            "a read" -> mapOf("reads" to listOf("tasks.board"))
            "a view" -> mapOf("sql" to listOf("v_tasks_v1"))
            "both" -> mapOf("reads" to listOf("tasks.board", "quota.snapshot"), "sql" to listOf("v_tasks_v1"))
            "a read beside entries that are not names" -> mapOf("reads" to listOf("tasks.board"))
            else -> emptyMap()
        }
    }

    @Test fun aBodyReadsOnlyWhatItsOpenCardDeclaresAndOnlyOnARead() {
        val channels: List<String?> = PhonePanelRequest.entries.map { it.raw } + unlisted + listOf(null)
        var cases = 0
        val wrong = mutableListOf<String>()
        for (state in states.keys) for (declaration in declarations.keys) for (cover in listOf(false, true)) {
            val grant = PhoneCardReads.granted(card(state, declaration), cover)
            val want = expectedGrant(state, declaration, cover)
            val got = grant.mapValues { (_, list) -> list.list.map { it.text } }
            if (got != want) wrong += "grant for $state, $declaration, cover $cover: $got"
            for (channel in channels) {
                val allowed = PhoneCardReads.allows(channel, grant)
                val wantAllowed = want.isNotEmpty() && PhonePanelRequest.cardReads.any { it.raw == channel }
                if ((allowed != null) != wantAllowed) wrong += "$channel for $state, $declaration, cover $cover: ${allowed != null}"
                if (allowed != null) assertEquals(channel, allowed.raw)
                cases += 1
            }
        }
        assertEquals(emptyList<String>(), wrong)
        assertEquals(states.size * declarations.size * 2 * (PhonePanelRequest.entries.size + unlisted.size + 1), cases)
    }

    /**
     * A read's channel is never a change, a panel's store, files, background work or integrations (docs/live-prototype-
     * security.md, "Phone cards"), so the generated list the gate reads holds none of those.
     */
    @Test fun aReadsChannelNeverChangesOrReachesAPanelsOwnThings() {
        val panelsOwn = setOf(
            "inf:plugins:db", "inf:plugins:files", "inf:plugins:invoke", "inf:plugins:integrations", "inf:plugins:fetch",
            "inf:plugins:kept-file", "inf:plugins:settings:change", "inf:task:run", "inf:task:pin",
        )
        for (channel in PhonePanelRequest.cardReads) {
            assertFalse("${channel.raw} changes", channel.changes)
            assertFalse("${channel.raw} is a panel's own", channel.raw in panelsOwn)
        }
        val both = PhoneCardReads.granted(card("open", "both"), cover = false)
        assertEquals(PhonePanelRequest.`tasksBoard`, PhoneCardReads.allows("inf:tasks:board", both))
        assertEquals(PhonePanelRequest.`sqlQuery`, PhoneCardReads.allows("inf:sql:query", both))
    }
}
