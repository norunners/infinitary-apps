package com.getinfinitary.kit

import kotlinx.coroutines.test.runTest
import kotlinx.serialization.json.JsonObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test

/**
 * Card alerts on Android (INF-11631, following the plan INF-10380 and docs/phone-push.md, "An Android phone"): the
 * phone opens each FCM message with each kept computer's key, posts the card's words, cancels alerts by push id, hands
 * each computer that lists `phone-push-fcm` an FCM registration, and reads its computers afresh once FCM dropped what it
 * kept (review INF-11671, finding F1). Data: the sealed pushes and letters the computer's own sealing and the iPhone's
 * made (`PhonePush.json`, `PhonePushLetters.json`), opened with the keys they were sealed under.
 */
class PhonePushesTest {
    @Before fun words() = EnglishWords.use()

    private val push = iosFixture("PhonePush.json") as JsonObject
    private val letters = iosFixture("PhonePushLetters.json") as JsonObject
    private val studio = PhonePushComputer("c2VwYXJhdGUtc3R1ZGlvLXBpbg", "Personal server", push["key"].text!!)
    private val office = PhonePushComputer("c2VwYXJhdGUtb2ZmaWNlLXBpbg", "Work computer", push["secondKey"].text!!)
    private val token = "fcm:" + "dGhlLXBob25lcy1mY20tcmVnaXN0cmF0aW9uLXRva2VuLWZyb20tZmlyZWJhc2U".repeat(2)
    private val now = 1_795_000_000_000L
    private fun grant(days: Int) = "${now / 1000 + days * 86_400L}.${"G".repeat(43)}"
    private fun sealed(name: String) = mapOf("sealed" to push[name]["sealed"].text!!, "v" to "1")

    private class Outside(var held: PhonePushHeld? = null, var permission: PhonePushPermission = PhonePushPermission.On) {
        var now = 1_795_000_000_000L
        var asked: Boolean? = null
        val posted = mutableListOf<Pair<String, JsonObject>>()
        var shown = mutableListOf<PhonePushShown>()
        val removed = mutableListOf<String>()
        val handed = mutableListOf<PhonePushRegistration?>()
        var token: String? = null

        val effects = object : PhonePushEffects {
            override fun permission() = permission
            override fun available() = true
            override suspend fun askPermission() = permission == PhonePushPermission.On
            override fun askedPerson() = asked != null
            override fun noteAskedPerson(answer: Boolean) { asked = answer }
            override suspend fun token() = token
            override suspend fun dropToken() { token = null }
            override suspend fun post(path: String, body: String): Int {
                posted += path to PhoneJson.parse(body) as JsonObject
                return if (path == PhonePushes.REGISTER) 202 else 204
            }
            override fun load() = held
            override fun save(held: PhonePushHeld) { this@Outside.held = held }
            override fun shown() = shown.toList()
            override fun remove(ids: List<String>) { removed += ids; shown.removeAll { it.id in ids } }
            override fun now() = now
            override suspend fun wait(ms: Long) { now += ms }
        }

        suspend fun hand(registration: PhonePushRegistration?): Boolean { handed += registration; return true }
    }

    private fun card(id: String, title: String, seen: Boolean = false, past: Boolean = false, awaiting: String? = null): PhoneCard =
        PhoneCard.read(json(mapOf(
            "id" to id, "title" to title, "author" to "firstmate", "body" to "<p>Three dates fit; pick one.</p>", "actions" to emptyList<Any>(),
            "lifecycleId" to "$id-life", "currentUpdateId" to "$id-update", "currentUpdateSeen" to seen,
            "ending" to if (past) mapOf("kind" to "answered") else null, "awaiting" to awaiting,
        )))

    @Test fun opensACardPushWithTheKeyOfTheComputerThatSealedIt() {
        val opened = PhonePushSeal.arrival(sealed("card"), listOf(office, studio)) as PhonePushArrival.Card
        assertEquals(PhonePushNotice("Plan the launch week", "Three dates fit; pick one.", "card-7f3a9c1e-plan-launch-week", null, studio.pin, "Personal server"), opened.notice)
        val second = PhonePushSeal.arrival(sealed("second"), listOf(studio, office)) as PhonePushArrival.Card
        assertEquals(office.pin, second.notice.computer)
        assertEquals("Decision · billing", second.notice.title)
        // A reply names the push it is, which a withdrawal names to take it back; one computer kept names none under the title.
        val reply = PhonePushSeal.arrival(sealed("reply"), listOf(studio)) as PhonePushArrival.Card
        assertEquals("q3Vn8yLk0TfA", reply.notice.push)
        assertNull(reply.notice.subtitle)
    }

    @Test fun aPushNoKeptKeyOpensStaysUnopened() {
        assertEquals(PhonePushArrival.Unopened, PhonePushSeal.arrival(sealed("otherKey"), listOf(studio, office)))
        assertEquals(PhonePushArrival.Unopened, PhonePushSeal.arrival(sealed("card"), emptyList()))
        assertEquals(PhonePushArrival.Unknown, PhonePushSeal.arrival(sealed("card") + ("v" to "2"), listOf(studio)))
    }

    @Test fun readsTheRelaysGrant() {
        val grant = grant(30)
        assertEquals(PhonePushArrival.Grant(grant), PhonePushSeal.arrival(mapOf("grant" to grant, "v" to "1"), listOf(studio)))
        assertEquals(PhonePushArrival.Unknown, PhonePushSeal.arrival(mapOf("grant" to "not a grant", "v" to "1"), listOf(studio)))
    }

    @Test fun aWithdrawalCancelsOnlyTheAlertsOfThePushesItNamesFromItsComputer() = runTest {
        val outside = Outside(PhonePushHeld(listOf(studio, office)))
        outside.shown = mutableListOf(
            PhonePushShown("n1", "card-2b81d0aa-review-onboarding", "q3Vn8yLk0TfA", studio.pin),
            PhonePushShown("n2", "card-2b81d0aa-review-onboarding", "another-push", studio.pin),
            PhonePushShown("n3", "card-7f3a9c1e-plan-launch-week", "Hs2pW9cXe4Rm", office.pin),
            PhonePushShown("n4", "card-7f3a9c1e-plan-launch-week", null, studio.pin),
            PhonePushShown("n5", "card-7f3a9c1e-plan-launch-week", "b7JtQ0uZa1Nd", studio.pin),
        )
        val pushes = PhonePushes(outside.effects)
        val arrival = PhonePushSeal.arrival(sealed("withdrawal"), pushes.computers()) as PhonePushArrival.Withdraw
        pushes.withdraw(arrival.withdrawal, arrival.computer)
        assertEquals(listOf("n1", "n5"), outside.removed)
    }

    @Test fun afterFcmDroppedItsMessagesAlertsMatchTheComputersCardsAgain() = runTest {
        val outside = Outside(PhonePushHeld(listOf(studio, office)))
        outside.shown = mutableListOf(
            PhonePushShown("gone", "card-2b81d0aa-review-onboarding", "q3Vn8yLk0TfA", studio.pin),
            PhonePushShown("seen", "card-9d4e6b20-renew-certificate", null, studio.pin),
            PhonePushShown("kept", "card-7f3a9c1e-plan-launch-week", "Hs2pW9cXe4Rm", studio.pin),
            PhonePushShown("office", "card-41d6e0b2-export-retries", "Zr5dK2mWq8Tc", office.pin),
        )
        val cards = listOf(
            card("card-7f3a9c1e-plan-launch-week", "Plan the launch week"),
            card("card-9d4e6b20-renew-certificate", "Renew the signing certificate", seen = true),
            card("card-5c0e7a13-pick-a-name", "Pick the release name"),
            card("card-e2a9b4f0-old-plan", "An answered plan", past = true),
            card("card-a8d3c6e1-waiting", "A card put aside for its task", awaiting = "task"),
        )
        val posted = PhonePushes(outside.effects).resynced(cards, studio.pin)
        // Gone: the card that left the stage and the card seen elsewhere. The other computer's alert stays.
        assertEquals(listOf("gone", "seen"), outside.removed)
        // Posted: the one due card that shows no alert, under its computer's name since two are kept, naming no push.
        assertEquals(listOf(PhonePushNotice("Pick the release name", "", "card-5c0e7a13-pick-a-name", null, studio.pin, "Personal server")), posted)
    }

    @Test fun handsAnFcmRegistrationOnlyToAComputerThatTakesOne() = runTest {
        val grant = grant(20)
        val outside = Outside(PhonePushHeld(listOf(studio), token = token, grant = grant))
        val pushes = PhonePushes(outside.effects)
        pushes.opened()
        pushes.tokenArrived(token)
        pushes.reached(studio.pin, takesPushes = false, takesWithdrawals = true, hand = outside::hand)
        assertEquals(emptyList<PhonePushRegistration?>(), outside.handed)
        pushes.reached(studio.pin, takesPushes = true, takesWithdrawals = true, hand = outside::hand)
        val argument = outside.handed.single()!!.argument
        assertEquals(
            json(mapOf("service" to "fcm", "token" to token, "environment" to "production", "grant" to grant, "key" to studio.key, "withdrawals" to true)),
            argument,
        )
        // Turned off in Android's settings: the next welcome hands null, so the computer sends nothing.
        outside.permission = PhonePushPermission.Off
        pushes.opened()
        pushes.reached(studio.pin, takesPushes = true, takesWithdrawals = true, hand = outside::hand)
        assertNull(outside.handed.last())
    }

    @Test fun aNewTokenAsksTheRelayForAGrantAndLettersEachComputer() = runTest {
        val outside = Outside(PhonePushHeld(listOf(studio)))
        val pushes = PhonePushes(outside.effects)
        pushes.opened()
        pushes.reached(studio.pin, takesPushes = true, takesWithdrawals = false, hand = outside::hand)
        pushes.tokenArrived(token)
        val (path, ask) = outside.posted.single()
        assertEquals(PhonePushes.REGISTER, path)
        assertEquals(json(mapOf("service" to "fcm", "token" to token, "environment" to "production")), ask)
        val grant = grant(30)
        pushes.grantArrived(grant)
        assertEquals(grant, outside.handed.single()!!.grant)
        val (letterPath, letter) = outside.posted.last()
        assertEquals(PhonePushes.LETTER, letterPath)
        assertEquals(PhonePushSeal.letterBox(studio.key), letter["box"].text)
        val opened = PhonePushSeal.openLetter(letter["sealed"].text!!, studio.key)!!
        assertEquals(listOf("renew", "fcm", token, "production", grant), listOf("kind", "service", "token", "environment", "grant").map { opened[it].text })
    }

    /**
     * Review INF-12205 F5, the brief's "on a new token re-register and write renew letters": FCM starts the app in the
     * background to hand a new token or the grant, before anything read Android's setting.
     */
    @Test fun aTokenOrGrantHandedToAProcessStartedInTheBackgroundStillAsksAndLetters() = runTest {
        val outside = Outside(PhonePushHeld(listOf(studio), token = "fcm:" + "b2xkLXRva2Vu".repeat(8), grant = grant(20)))
        outside.token = token
        PhonePushes(outside.effects).tokenArrived(token)
        val (path, ask) = outside.posted.single()
        assertEquals(PhonePushes.REGISTER, path)
        assertEquals(token, ask["token"].text)

        val grant = grant(30)
        PhonePushes(outside.effects).grantArrived(grant)
        val (letterPath, letter) = outside.posted.last()
        assertEquals(PhonePushes.LETTER, letterPath)
        // Review INF-12205 F13: a second fresh process gets the grant, and the letter pairs it with the token it was made for.
        val renewed = PhonePushSeal.openLetter(letter["sealed"].text!!, studio.key)!!
        assertEquals(listOf(token, grant), listOf(renewed["token"].text, renewed["grant"].text))
        assertEquals(token, outside.held!!.token)
    }

    @Test fun forgettingAComputerLeavesItAStopLetterAndLetsGoOfTheTokenWithTheLast() = runTest {
        val outside = Outside(PhonePushHeld(listOf(studio, office), token = token, grant = grant(20)))
        outside.token = token
        outside.shown = mutableListOf(PhonePushShown("office", "card-41d6e0b2-export-retries", null, office.pin))
        val pushes = PhonePushes(outside.effects)
        pushes.kept(listOf(studio.pin to studio.name))
        val stop = outside.posted.single { it.first == PhonePushes.LETTER && it.second["box"].text == PhonePushSeal.letterBox(office.key) }.second
        assertEquals("stop", PhonePushSeal.openLetter(stop["sealed"].text!!, office.key)!!["kind"].text)
        assertEquals(listOf("office"), outside.removed)
        assertEquals(listOf(studio.pin), outside.held!!.computers.map { it.pin })
        pushes.kept(emptyList())
        assertNull(outside.token)
        assertTrue(outside.held!!.computers.isEmpty() && outside.held!!.token == null)
    }

    @Test fun lettersOpenAsTheComputerSealsThem() {
        val key = letters["key"].text!!
        assertEquals(letters["box"].text, PhonePushSeal.letterBox(key))
        assertEquals(letters["renew"]["opens"], PhonePushSeal.openLetter(letters["computerSealed"]["sealed"].text!!, key))
        assertEquals(letters["stop"]["opens"], PhonePushSeal.openLetter(letters["stop"]["sealed"].text!!, key))
        assertNull(PhonePushSeal.openLetter(letters["otherKeyRenew"]["sealed"].text!!, key))
    }

    @Test fun aSealedPushOpensOnlyWithItsOwnKey() {
        val key = PhonePushSeal.fromBase64url(studio.key)!!
        val sealed = PhonePushSeal.sealBytes("{}".encodeToByteArray(), key)
        assertEquals("{}", PhonePushSeal.openBytes(sealed, studio.key)!!.decodeToString())
        assertNull(PhonePushSeal.openBytes(sealed, office.key))
    }
}
