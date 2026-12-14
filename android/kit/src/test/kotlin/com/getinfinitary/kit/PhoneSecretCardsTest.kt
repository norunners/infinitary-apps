package com.getinfinitary.kit

import kotlinx.coroutines.test.runTest
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test

/**
 * Infinitary's own ask to keep a secret and its bring card, answered on the phone (docs/secrets.md, "Asking to keep a
 * secret" and "Bringing secrets from another tool"), as the iPhone's `PhoneSecretAskTests` and `PhoneSecretBringTests`
 * hold them: the phone reads the fields or rows the button's host effect names, and a press sends the values or ticks
 * with the button's pass in its own request, never as a card answer. The cards are as `secretKeepFields` and
 * `secretBringRows` write them (src/shared/secretBring.ts).
 */
class PhoneSecretCardsTest {
    @Before fun words() = EnglishWords.use()

    private class Home(private val answer: JsonElement) : SecretsHome {
        val asked = mutableListOf<Pair<PhoneRequest, JsonElement>>()
        override suspend fun request(channel: PhoneRequest, args: List<JsonElement>): JsonElement { asked += channel to args.single(); return answer }
    }

    private fun card(id: String, author: String, op: String, arg: Any) = PhoneCard.read(json(mapOf(
        "id" to id, "author" to author, "title" to "Add Stripe test key to Secrets?", "body" to "<p>Asked</p>", "awaiting" to "captain",
        "actions" to listOf(
            mapOf("id" to "pass-1", "label" to "Save secret", "effect" to mapOf("kind" to "host", "op" to op, "arg" to PhoneJson.write(json(arg)))),
            mapOf("id" to "dont", "label" to "Don’t save", "effect" to mapOf("kind" to "host", "op" to "secrets-decision", "arg" to "{}")),
        ),
    )))

    @Test fun anAskSendsEachValueWithThePassInItsOwnRequest() = runTest {
        val asked = card("card-secrets-ask-1", "host", "secrets-keep", mapOf("fields" to listOf(
            mapOf("id" to "s1", "name" to "Stripe test key", "place" to "Test"),
            mapOf("id" to "s2", "name" to "Planning calendar", "place" to "", "replaces" to mapOf("version" to 2)),
        )))
        val ask = PhoneSecretAsk.of(asked)!!
        assertEquals(listOf("Place: Test"), ask.fields[0].details)
        assertEquals("pass-1", ask.pass)
        assertEquals(2, ask.fields[1].replaces)
        // An agent's card asks for nothing, whatever its buttons say.
        assertNull(PhoneSecretAsk.of(card("card-1", "firstmate", "secrets-keep", mapOf("fields" to listOf(mapOf("id" to "s1", "name" to "x"))))))
        val home = Home(json(mapOf("kept" to true)))
        assertEquals(PhoneSecretAsk.Outcome.Kept, ask.keep(mapOf("s1" to "sk_test_1", "s2" to "cal_2"), home))
        assertEquals(PhoneRequest.`secretKeep`, home.asked.single().first)
        assertEquals(json(mapOf("pass" to "pass-1", "values" to listOf(mapOf("field" to "s1", "value" to "sk_test_1"), mapOf("field" to "s2", "value" to "cal_2")))), home.asked.single().second)
        assertEquals(PhoneSecretAsk.Outcome.Refused("It changed."), ask.keep(emptyMap(), Home(json(mapOf("kept" to false, "words" to "It changed.")))))
    }

    @Test fun aBringSendsOnlyThePassAndTheTickedRowsThatCanBeKept() = runTest {
        val offered = card("card-secrets-bring-t1-staging-keys", "host", "secrets-bring", mapOf("rows" to listOf(
            mapOf("id" to "s1", "name" to "Staging token", "place" to "Staging", "ticked" to true),
            mapOf("id" to "s2", "name" to "DB_PASSWORD", "ticked" to false, "replaces" to mapOf("version" to 1)),
            mapOf("id" to "s3", "name" to "EMPTY", "ticked" to true, "cannot" to "empty"),
        )))
        val bring = PhoneSecretBring.of(offered)!!
        assertEquals(setOf("s1"), bring.ticked)
        assertEquals("Already in Secrets, version 1. Tick to replace it.", bring.rows[1].note)
        assertEquals(PhoneSecretBring.Row.Cannot.Empty, bring.rows[2].cannot)
        assertTrue(PhoneSecretBring.isDecision(offered.actions[1], offered))
        assertFalse(PhoneSecretBring.isDecision(offered.actions[0], offered))
        val home = Home(json(mapOf("brought" to true)))
        val decision = json(mapOf("device" to "pixel", "generation" to 1, "nonce" to "n", "signature" to "s")) as JsonObject
        assertEquals(PhoneSecretBring.Outcome.Brought, bring.bring(setOf("s3", "s1"), home, decision))
        assertEquals(json(mapOf("pass" to "pass-1", "picked" to listOf("s1"), "decision" to decision)), home.asked.single().second)
        // A row whose cannot is one the phone does not know makes the whole offer unreadable, never a guess.
        assertNull(PhoneSecretBring.of(card("card-secrets-bring-t2", "host", "secrets-bring", mapOf("rows" to listOf(
            mapOf("id" to "s1", "name" to "X", "ticked" to true, "cannot" to "binary"))))))
    }

    /**
     * A confirmation only the computer asks, such as an enrollment's Confirm, is never sent from the phone, where the
     * computer would take it as the person's own confirmation there; an ask's Don't save and a bring's Don't bring are
     * the phone's to send.
     */
    @Test fun aConfirmationOnlyTheComputerAsksIsNeverSentFromThePhone() {
        val enrollment = card("card-secrets-enroll-pixel", "host", "secrets-decision", mapOf("confirm" to true))
        assertTrue(PhoneSecrets.onComputer(enrollment.actions[0], enrollment))
        val asked = card("card-secrets-ask-1", "host", "secrets-keep", mapOf("fields" to listOf(mapOf("id" to "s1", "name" to "Stripe test key"))))
        val dontSave = json(mapOf("id" to "dont", "declines" to true, "effect" to mapOf("kind" to "host", "op" to "secrets-decision", "arg" to "{}")))
        assertFalse(PhoneSecrets.onComputer(dontSave, asked))
        val offered = card("card-secrets-bring-t1-staging-keys", "host", "secrets-bring", mapOf("rows" to listOf(mapOf("id" to "s1", "name" to "Staging token", "ticked" to true))))
        assertFalse(PhoneSecrets.onComputer(offered.actions[1], offered))
        assertFalse(PhoneSecrets.onComputer(offered.actions[0], offered))
    }
}
