package com.getinfinitary.kit

import kotlinx.coroutines.test.TestScope
import kotlinx.coroutines.test.runTest
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.jsonObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Assert.fail
import org.junit.Before
import org.junit.Test
import java.security.KeyFactory
import java.security.KeyPairGenerator
import java.security.Signature
import java.security.spec.ECGenParameterSpec
import java.security.spec.X509EncodedKeySpec
import java.util.Base64

/**
 * The phone's side of Secrets approvals (docs/secrets.md, "Remote decisions"; docs/android.md, "Secrets approvals"), as
 * the iPhone's `PhoneSecretsTests` holds it: a press decides only after the person confirmed it, a shared card's press
 * signs exactly the rows it did not read unticked, and the computer's switch offers this phone's key. The home stand-in
 * answers as the home's SecretsSettings.approvals, enroll and decideRemotely do (src/core/secrets/settings.ts); the key
 * stand-in is a software P-256 key, so each signature is checked as the home checks it.
 */
class PhoneSecretsTest {
    private val computer = "c41a5779-70bc-400b-929d-19f4c4ed06ea"
    private val card = "card-secrets-use-7f3a"

    @Before fun words() = EnglishWords.use()

    /** One computer with Secrets set up and open, which holds the key it enrolled for the device a phone names. */
    private class Home(var waiting: List<JsonElement> = emptyList(), var formats: List<String>? = null) : SecretsHome {
        var enrolled: Pair<String, String>? = null
        var asked: Boolean? = null
        val decided = mutableListOf<JsonObject>()
        val offered = mutableListOf<String>()

        override suspend fun request(channel: PhoneRequest, args: List<JsonElement>): JsonElement {
            val input = args.first() as JsonObject
            if (channel == PhoneRequest.`secretDecide`) { decided += input; return json(mapOf("state" to "executing")) }
            val device = input["device"].text!!
            when (channel) {
                PhoneRequest.`secretApprovals` -> {}
                PhoneRequest.`secretEnroll` -> { offered += input["key"].text!!; enrolled = device to input["key"].text!! ; asked = null }
                else -> error("No answer for $channel")
            }
            val holds = enrolled?.takeIf { it.first == device }
            return json(mapOf(
                "availability" to "available", "home" to "c41a5779-70bc-400b-929d-19f4c4ed06ea",
                "device" to holds?.let { mapOf("label" to "Pixel", "generation" to 1, "key" to it.second) },
                "offered" to false, "waiting" to waiting, "asked" to asked, "formats" to formats,
            ).filterValues { it != null })
        }
    }

    /** A software key standing in for Android Keystore; `confirms` false is a person who cancelled the system prompt. */
    private class Keys : ApprovalKeys {
        var confirms = true
        var asked = 0
        /** The sentence each confirmation showed. */
        val reasons = mutableListOf<String>()
        private var kept: ApprovalKey? = null
        override suspend fun load(): ApprovalKey? = kept
        override suspend fun create(): ApprovalKey {
            val pair = KeyPairGenerator.getInstance("EC").apply { initialize(ECGenParameterSpec("secp256r1")) }.generateKeyPair()
            return ApprovalKey("pixel-device", Base64.getEncoder().encodeToString(pair.public.encoded)) { message, reason ->
                asked += 1
                reasons += reason
                if (!confirms) throw PhoneError.Refused(ApprovalKey.notConfirmed)
                Signature.getInstance("SHA256withECDSA").run { initSign(pair.private); update(message); sign() }
            }.also { kept = it }
        }
        override suspend fun replace(damage: ApprovalKey.Damage): ApprovalKey = create()
        override val confirmation: String get() = "your fingerprint, face or screen lock"
    }

    private fun row(request: String) = json(mapOf(
        "request" to request, "card" to card, "digest" to "digest-$request", "expires" to 1792900300000L,
        "nonce" to "nonce-$request", "reason" to "Upload the nightly build", "recipient" to "Nightly upload",
        "task" to "Upload the nightly build",
        "secrets" to listOf(mapOf("ref" to "signing", "label" to "Release signing key", "version" to 1, "environment" to "")),
        "facts" to emptyList<Any>(),
    ))

    private fun verifies(key: String, message: String, signature: String): Boolean {
        val public = KeyFactory.getInstance("EC").generatePublic(X509EncodedKeySpec(Base64.getDecoder().decode(key)))
        return Signature.getInstance("SHA256withECDSA").run { initVerify(public); update(message.toByteArray()); verify(Base64.getDecoder().decode(signature)) }
    }

    private suspend fun TestScope.enrolled(home: Home, keys: Keys = Keys()): Pair<PhoneSecrets, ApprovalKey> {
        val key = keys.create()
        home.enrolled = key.device to key.publicKey
        val secrets = PhoneSecrets(home, "Pixel", keys, backgroundScope)
        secrets.read()
        assertEquals(PhoneSecrets.Standing.Enrolled, secrets.standing)
        return secrets to key
    }

    /** How a press reads one row's Allow box, as the card's form sends it. */
    private enum class Box(val answer: List<String>?) { Absent(null), Ticked(listOf("allow")), Unticked(emptyList()), Other(listOf("maybe")), Twice(listOf("allow", "allow")) }

    /**
     * A bounded check of "a press on a shared card signs exactly the rows it did not read unticked, in the card's order,
     * and refuses the rest; when it cannot read a box it allows only the oldest row it read ticked, alone": every card of
     * one to three rows, each row's box in each of five readings, is pressed with Only this time, and what the home
     * received is compared with the rows worked out here.
     */
    @Test fun everyPressSignsExactlyTheRowsItDidNotReadUnticked() = runTest {
        var checked = 0
        for (count in 1..3) {
            val requests = (1..count).map { "r$it" }
            var readings = listOf(emptyList<Box>())
            repeat(count) { readings = readings.flatMap { so -> Box.entries.map { so + it } } }
            for (boxes in readings) {
                val home = Home(requests.map(::row), listOf(PhoneDecision.rowsFormat))
                val (secrets, key) = enrolled(home)
                val answers = requests.zip(boxes).mapNotNull { (request, box) ->
                    box.answer?.let { json(mapOf("name" to "inf-secret-allow-$request", "values" to it)) }
                }
                val unreadable = boxes.any { it == Box.Other || it == Box.Twice }
                val ticked = requests.zip(boxes).filter { it.second == Box.Absent || it.second == Box.Ticked }.map { it.first }
                val unticked = requests.zip(boxes).filter { it.second == Box.Unticked }.map { it.first }
                val use = secrets.use(card, answers)
                if (ticked.isEmpty()) {
                    // Every row read unticked: the press answers no use.
                    assertNull("$boxes", use)
                    checked += 1
                    continue
                }
                secrets.decide(PhoneSecrets.Choice.Allow, use!!, card, "allow-once:5b0e", answers)
                val sent = home.decided.single()
                if (count == 1 || unreadable) {
                    // One row, or a box it cannot read: only the oldest row read ticked is allowed, alone.
                    assertEquals("$boxes", "allow", sent["kind"].text)
                    assertEquals("$boxes", ticked.first(), sent["request"].text)
                    if (unreadable) assertNull("$boxes", secrets.listed(card, answers))
                } else {
                    assertEquals("$boxes", "allow-rows", sent["kind"].text)
                    assertEquals("$boxes", ticked, sent["uses"].list.map { it["request"].text })
                    assertEquals("$boxes", ticked.map { "nonce-$it" }, sent["uses"].list.map { it["nonce"].text })
                    assertEquals("$boxes", unticked, sent["refused"].list.map { it.text })
                    val lines = listOf("infinitary-secrets-decision/2", "home:$computer", "device:${key.device}", "generation:1", "uses:${ticked.size}") +
                        ticked.flatMap { listOf("request:$it", "digest:digest-$it", "nonce:nonce-$it", "expires:1792900300000") } + "decision:allow"
                    assertTrue("$boxes", verifies(key.publicKey, lines.joinToString("\n"), sent["signature"].text!!))
                }
                checked += 1
            }
        }
        // 5 + 25 + 125 cards.
        assertEquals(155, checked)
    }

    @Test fun eachPassAnswersWithItsOwnChoice() = runTest {
        val home = Home(listOf(row("7f3a")), listOf(PhoneDecision.rowsFormat, PhoneDecision.taskFormat))
        val (secrets, _) = enrolled(home)
        val use = secrets.use(card)!!
        val passes = listOf("allow-once:5b0e", "deny:9b3e", "allow-always:c2a8", "allow-task:e7f9")
        assertEquals(listOf(PhoneSecrets.Choice.Allow, PhoneSecrets.Choice.Deny, PhoneSecrets.Choice.OnComputer, PhoneSecrets.Choice.AllowTask),
            passes.map { secrets.choice(it, use) })
        // A computer that does not read Allow for this task signed keeps it there.
        home.formats = listOf(PhoneDecision.rowsFormat)
        secrets.read()
        assertEquals(PhoneSecrets.Choice.OnComputer, secrets.choice("allow-task:e7f9", secrets.use(card)!!))
        // A phone not enrolled says where to set up instead of allowing.
        val fresh = PhoneSecrets(Home(listOf(row("7f3a"))), "Pixel", Keys(), backgroundScope)
        fresh.read()
        assertEquals(PhoneSecrets.Choice.SetUpFirst, fresh.choice("allow-once:5b0e", fresh.use(card)!!))
        assertEquals("To allow here, turn on Approves secret uses in Settings. You can also allow on Mac mini.",
            PhoneSecrets.Choice.SetUpFirst.notice("Mac mini"))
        assertEquals("Mac mini cannot confirm it is you, so allow this once on Pixel or MacBook Air.",
            PhoneSecrets.Choice.SetUpFirst.notice("Mac mini", listOf("Pixel", "MacBook Air")))
    }

    /**
     * The captain's choice for a phone 320 dp wide, where a long sentence leaves the system's confirmation without its PIN
     * field: the confirmation names a program by its file name, and a recipient that is no path whole.
     */
    @Test fun theConfirmationNamesAProgramByItsFileName() = runTest {
        val program = "/private/var/folders/5x/4nqprl/T/infinitary-phone-home-02n7re/bring-project/av"
        val untasked = JsonObject(row("7f3a").jsonObject - "task" + ("recipient" to JsonPrimitive(program)))
        val home = Home(listOf(untasked))
        val keys = Keys()
        val (secrets, _) = enrolled(home, keys)
        secrets.decide(PhoneSecrets.Choice.Allow, secrets.use(card)!!, card, "allow-once:5b0e", emptyList())
        assertEquals(listOf("Give Release signing key to av once"), keys.reasons)

        val bring = PhoneApprovals.Bring("card-bring", "pass", "request", "digest", 1792900300000L, null, """C:\Tools\Vault\av.exe""", listOf("Vault login"))
        assertEquals("Give Vault login to av.exe once", bring.giving)
        assertEquals("https://www.googleapis.com", PhoneApprovals.program("https://www.googleapis.com"))
        assertEquals("Planning calendar", PhoneApprovals.program("Planning calendar"))
    }

    @Test fun aCancelledConfirmationDecidesNothing() = runTest {
        val home = Home(listOf(row("7f3a")))
        val keys = Keys()
        val (secrets, _) = enrolled(home, keys)
        keys.confirms = false
        try {
            secrets.decide(PhoneSecrets.Choice.Allow, secrets.use(card)!!, card, "allow-once:5b0e", emptyList())
            fail("A cancelled confirmation allowed the use")
        } catch (refused: PhoneError.Refused) {
            assertEquals("Not confirmed. Nothing was allowed.", refused.message)
        }
        assertEquals(1, keys.asked)
        assertEquals(emptyList<JsonObject>(), home.decided)
        // Not now asks for no confirmation.
        secrets.decide(PhoneSecrets.Choice.Deny, secrets.use(card)!!, card, "deny:9b3e", emptyList())
        assertEquals(1, keys.asked)
        assertEquals(json(mapOf("kind" to "deny", "request" to "7f3a")), home.decided.single())
    }

    @Test fun theComputersSwitchOffersThisPhonesKey() = runTest {
        val home = Home().apply { asked = true }
        val secrets = PhoneSecrets(home, "Pixel", Keys(), this)
        secrets.read()
        testScheduler.advanceUntilIdle()
        assertEquals(1, home.offered.size)
        assertEquals(PhoneSecrets.Standing.Enrolled, secrets.standing)
        assertEquals(ApprovalKey.code(home.offered.single()), secrets.key.value?.code)
    }

    @Test fun onlyTheRequestedDecisionIsAccepted() {
        assertEquals(PhoneSecrets.Outcome.Accepted, PhoneSecrets.Outcome.of("executing", allowing = true))
        assertEquals(PhoneSecrets.Outcome.Accepted, PhoneSecrets.Outcome.of("denied", allowing = false))
        assertEquals(PhoneSecrets.Outcome.StillWaiting, PhoneSecrets.Outcome.of("waiting", allowing = true))
        assertEquals(PhoneSecrets.Outcome.Refused("This request was denied. Nothing was allowed."), PhoneSecrets.Outcome.of("denied", allowing = true))
        assertTrue(PhoneSecrets.Outcome.of("executing", allowing = false) is PhoneSecrets.Outcome.Refused)
    }

    @Test fun anEnrolledPhoneSignsABringThatGivesAKeptKey() = runTest {
        val home = Home()
        val (secrets, key) = enrolled(home)
        val bring = PhoneApprovals.Bring("card-secrets-bring-k1", "bring:1", "b-1", "digest-b", 1792900300000L, "nonce-b", "deploy.sh", listOf("API key"))
        val decision = secrets.bringDecision(bring)
        assertEquals("nonce-b", decision["nonce"].text)
        assertTrue(verifies(key.publicKey, PhoneDecision.message(computer, key.device, 1, "b-1", "digest-b", "nonce-b", 1792900300000L), decision["signature"].text!!))
    }
}
