package com.getinfinitary.kit

import kotlinx.coroutines.channels.Channel
import kotlinx.coroutines.test.runTest
import kotlinx.serialization.json.JsonElement
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Assert.fail
import org.junit.Test

/**
 * Taking over from the phone (docs/devices.md, "Taking over from a phone"; docs/android.md, "Taking over"), as the
 * iPhone's `PhoneTakeOverTests` holds it: the phone keeps each computer that keeps a copy from every welcome, follows the
 * one that took over at number 2, refuses number 1, and refuses a second home with the same number and another takeover;
 * an ask over a standby's own link reads its answer, its refusal, and a computer from before.
 */
class PhoneTakeOverTest {
    private val pin = "a".repeat(43)
    private val miniPin = "m".repeat(43)
    private val paired = JoinedMac(listOf("192.168.1.20:47213"), pin, "phone", "MacBook Pro")
    private val mini = mapOf("deviceId" to "mini", "name" to "Mac mini", "pin" to miniPin, "listens" to listOf("192.168.1.30:47624", "100.101.4.7:47624"))

    /** A welcome as `src/core/connection/connection.ts` sends it to a phone, its `standbys` in `phoneStandbySchema`'s shape. */
    private fun welcome(extra: Map<String, Any?>): JsonElement = json(mapOf(
        "t" to "welcome", "epoch" to "e1", "seq" to 4, "catchUp" to "reload", "name" to "MacBook Pro",
        "addresses" to listOf("192.168.1.20:47213", "192.168.1.30:47213"),
    ) + extra)

    @Test fun keepsTheComputersThatKeepACopyFromAWelcome() {
        val kept = PhoneTakeOver.welcomed(paired, welcome(mapOf("standbys" to listOf(mini, mapOf("deviceId" to "broken", "name" to "No pin")))))!!
        // The private network first, as every route the phone dials; an entry that is not whole is left out.
        assertEquals(listOf(PhoneStandby("mini", "Mac mini", miniPin, listOf("100.101.4.7:47624", "192.168.1.30:47624"))), PhoneStandby.of(kept))
        assertNull(kept.takeOver)
        // A home from before lists none, and the record keeps what it had.
        assertNull(PhoneTakeOver.welcomed(kept, welcome(emptyMap())))
        // The home lists none any more.
        val routed = PhoneTakeOver.routed(kept, json(mapOf("addresses" to listOf("192.168.1.20:47213"), "standbys" to emptyList<Any>())))!!
        assertEquals(emptyList<PhoneStandby>(), PhoneStandby.of(routed))
    }

    /** The Mac mini took over at number 2; number 1 coming back is refused by the session, and so is another number 2. */
    @Test fun followsTheComputerThatTookOverAndRefusesTheOthers() {
        val tookOver = welcome(mapOf("name" to "Mac mini", "homeNumber" to 2, "takeOver" to "7e6d5c4b-3a2f-4e1d-9c8b-7a6f5e4d3c2b"))
        assertFalse(PhoneTakeOver.secondHome(tookOver, paired))
        val mac = PhoneTakeOver.welcomed(paired, tookOver)!!.copy(homeNumber = 2)
        assertEquals("7e6d5c4b-3a2f-4e1d-9c8b-7a6f5e4d3c2b", mac.takeOver)
        val other = welcome(mapOf("name" to "Mac Studio", "homeNumber" to 2, "takeOver" to "5c1d2e3f-4a5b-4c6d-8e7f-9a0b1c2d3e4f"))
        assertTrue(PhoneTakeOver.secondHome(other, mac))
        assertFalse(PhoneTakeOver.secondHome(tookOver, mac))
        // A move from there makes number 3 with no takeover, which the phone takes, and then keeps no takeover.
        val moved = welcome(mapOf("homeNumber" to 3))
        assertFalse(PhoneTakeOver.secondHome(moved, mac))
        assertNull(PhoneTakeOver.welcomed(mac, moved)!!.takeOver)
    }

    /** What `phoneOffer` in `src/core/standby/takeOver.ts` answers, as the phone reads it. */
    @Test fun readsWhatTakeOverRestsOn() {
        val offer = PhoneTakeOverOffer.read(json(mapOf(
            "copyAt" to 1_763_000_000_000L, "homeNumber" to 1, "ready" to true, "asked" to null,
            "home" to mapOf("name" to "MacBook Pro", "contact" to "lost", "heardAt" to 1_762_999_000_000L, "slept" to true),
            "copies" to listOf(mapOf("name" to "Mac Studio", "copyAt" to null, "newer" to false)),
        )))!!
        assertEquals(1_763_000_000_000L, offer.copyAt)
        assertTrue(offer.contact == PhoneTakeOverOffer.Contact.Lost && offer.slept && offer.homeName == "MacBook Pro")
        assertEquals(listOf(PhoneTakeOverOffer.Copy("Mac Studio", null, false)), offer.copies)
        assertTrue(offer.canTakeOver)
        // A computer that still hears the home offers no Take over: the home there refuses it anyway.
        val hears = PhoneTakeOverOffer.read(json(mapOf(
            "copyAt" to 1_763_000_000_000L, "homeNumber" to 1, "ready" to true, "asked" to null, "copies" to emptyList<Any>(),
            "home" to mapOf("name" to "MacBook Pro", "contact" to "in-reach", "heardAt" to 1_763_000_000_000L, "slept" to false),
        )))!!
        assertFalse(hears.canTakeOver)
    }

    /** A standby's link for phones: one ask frame out, its answer or refusal back. */
    private class Link(private val reply: (JsonElement) -> String) : PhoneSocket {
        val sent = mutableListOf<JsonElement>()
        private val inbox = Channel<String>(Channel.UNLIMITED)
        var cancelled = false
        override fun send(text: String) { PhoneJson.parse(text).also { sent += it; inbox.trySend(reply(it)) } }
        override suspend fun receive(): String = inbox.receive()
        override val pongs = 0
        override val closeCode: Int? = null
        override fun cancel(code: Int) { cancelled = true }
    }

    @Test fun asksOverTheStandbysOwnLinkAndReadsItsAnswers() = runTest {
        val standby = PhoneStandby("mini", "Mac mini", miniPin, listOf("192.168.1.30:47624", "100.101.4.7:47624"))
        val dialed = mutableListOf<String>()
        val link = Link { ask -> PhoneJson.write(json(mapOf("t" to "answer", "id" to 1, "value" to mapOf("state" to "started", "text" to "Mac mini started the first mate.")))) }
        val answer = StandbyLink({ _, address ->
            dialed += address
            // The first address is a computer from before, which has no link for phones.
            if (address.startsWith("100.")) throw PhoneDialStatus(404) else link
        }).takeOver(standby, "7E6D5C4B-3A2F-4E1D-9C8B-7A6F5E4D3C2B")
        assertEquals(listOf("100.101.4.7:47624", "192.168.1.30:47624"), dialed)
        assertEquals(PhoneTakeOverOffer.Answer(PhoneTakeOverOffer.Asked.Started, "Mac mini started the first mate."), answer)
        assertEquals(json(mapOf("t" to "ask", "id" to 1, "channel" to "inf:standby:take-over", "args" to listOf(mapOf("id" to "7e6d5c4b-3a2f-4e1d-9c8b-7a6f5e4d3c2b")))), link.sent.single())
        assertTrue(link.cancelled)

        for ((status, expected) in listOf(404 to StandbyLinkError.NeedsUpdate, 403 to StandbyLinkError.NotListed, 401 to StandbyLinkError.NotListed)) {
            try {
                StandbyLink({ _, _ -> throw PhoneDialStatus(status) }).offer(standby)
                fail("An ask no address answered came back")
            } catch (error: StandbyLinkError) { assertEquals(expected, error) }
        }
        try {
            StandbyLink({ _, _ -> Link { PhoneJson.write(json(mapOf("t" to "refused", "id" to 1, "error" to "This computer still hears MacBook Pro."))) } }).offer(standby)
            fail("A refused ask came back")
        } catch (error: StandbyLinkError) { assertEquals(StandbyLinkError.Refused("This computer still hears MacBook Pro."), error) }
    }
}
