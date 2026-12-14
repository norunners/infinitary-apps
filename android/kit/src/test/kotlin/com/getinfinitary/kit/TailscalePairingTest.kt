package com.getinfinitary.kit

import kotlinx.coroutines.runBlocking
import mockwebserver3.MockResponse
import mockwebserver3.MockWebServer
import mockwebserver3.SocketEffect
import okhttp3.tls.HandshakeCertificates
import okhttp3.tls.HeldCertificate
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertSame
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import java.security.PrivateKey
import java.security.cert.X509Certificate

/**
 * Tailscale in this app reaches the computer through the device's loopback SOCKS5 port (docs/android.md, "Tailscale in
 * this app"): the pinned TLS and the join's order are the same as a direct join's, the proxy is asked for the computer's
 * own Tailscale address or MagicDNS name, and it takes only this start's password.
 */
class TailscalePairingTest {
    private val computer = HeldCertificate.Builder().ecdsa256().commonName("computer").build()
    private val held = HeldCertificate.Builder().ecdsa256().commonName("phone").build()
    private val phone = object : PhoneIdentity {
        override val privateKey: PrivateKey = held.keyPair.private
        override val certificate: X509Certificate = held.certificate
    }
    private val code = "c".repeat(43)
    private val pin = PhonePin.of(computer.certificate)!!
    private lateinit var server: MockWebServer
    private lateinit var socks: StandInSocks5

    @Before fun open() {
        EnglishWords.use()
        server = MockWebServer()
        server.useHttps(HandshakeCertificates.Builder().heldCertificate(computer).addTrustedCertificate(held.certificate).build().sslSocketFactory())
        server.requireClientAuth()
        server.start()
        // The tailnet carries the computer's Tailscale address and its MagicDNS name to the computer, here on loopback.
        socks = StandInSocks5("start-password") { asked ->
            if (asked == "100.101.102.103:${server.port}" || asked == "studio.tail1234.ts.net:${server.port}") server.port else null
        }
    }

    @After fun close() { server.close(); socks.close() }

    private fun reply(status: Int, body: String = "") = MockResponse.Builder().code(status).body(body).build()

    private fun pair(route: String, proxy: PhoneTailscaleProxy = socks.proxy): JoinedMac = runBlocking {
        val link = JoinLink.parse("infinitary://join?as=view&at=127.0.0.1:1&key=$pin&code=$code")
        val transport = PinnedTransport(pin, phone, PinnedTransport.Purpose.Pairing, tailscale = proxy)
        try { transport.pair(link, "Pixel", listOf(route)) } finally { transport.close() }
    }

    @Test fun aJoinThroughTheDeviceAsksTheProxyForTheComputersTailscaleAddress() {
        server.enqueue(reply(426))
        server.enqueue(reply(201, """{"kind":"view","deviceId":"phone-1"}"""))
        val joined = pair("100.101.102.103:${server.port}")
        assertEquals("phone-1", joined.deviceId)
        assertEquals(listOf("100.101.102.103:${server.port}"), socks.asked.distinct())
        assertEquals("GET", server.takeRequest().method)
        assertEquals("POST", server.takeRequest().method)
        assertEquals(2, server.requestCount)
    }

    /** A MagicDNS name resolves only on the tailnet, so the phone sends the name for the device to resolve. */
    @Test fun aMagicDnsNameGoesToTheProxyAsTheName() {
        server.enqueue(reply(426))
        server.enqueue(reply(201, """{"kind":"view","deviceId":"phone-1"}"""))
        pair("studio.tail1234.ts.net:${server.port}")
        assertEquals(listOf("studio.tail1234.ts.net:${server.port}"), socks.asked.distinct())
    }

    @Test fun anotherPasswordIsRefusedAndNothingReachesTheComputer() {
        assertThrows(PhoneError::class.java) { pair("100.101.102.103:${server.port}", socks.proxy.copy(password = "someone-else")) }
        assertTrue(socks.asked.isEmpty())
        assertEquals(0, server.requestCount)
    }

    /**
     * The one-use invitation, through the real transports the app's join uses: the direct route answered the preflight
     * and the computer read the pairing before the connection broke, so it may have spent the invitation, and the link
     * never goes again through the device, even with Tailscale running.
     */
    @Test fun aLinkWhosePairingReachedTheComputerDirectlyNeverGoesThroughTheDevice() = runBlocking {
        server.enqueue(reply(426))
        server.enqueue(MockResponse.Builder().code(201).onResponseStart(SocketEffect.CloseSocket()).build())
        val link = JoinLink.parse("infinitary://join?as=view&at=127.0.0.1:${server.port}&also=100.101.102.103:${server.port}&key=$pin&code=$code")
        val direct = PinnedTransport(pin, phone, PinnedTransport.Purpose.Pairing)
        val failure = runCatching {
            PhoneTailscaleJoin.pair(
                link,
                direct = { direct.pair(link, "Pixel") },
                directPreflightAnswered = { direct.preflightAnswered },
                tailscaleEnabled = { true },
                tailscaleProxy = { socks.proxy },
                tailscalePair = { routes, proxy ->
                    val through = PinnedTransport(pin, phone, PinnedTransport.Purpose.Pairing, tailscale = proxy)
                    try { through.pair(link, "Pixel", routes) } finally { through.close() }
                },
            )
        }.exceptionOrNull()
        direct.close()
        assertSame(PhoneError.Unavailable, failure)
        assertTrue(socks.asked.isEmpty())
        assertEquals(2, server.requestCount)
    }

    @Test fun answersThroughTheDeviceMarksAComputerThatAnswersOnlyThere() = runBlocking {
        server.enqueue(reply(426))
        val transport = PinnedTransport(pin, phone, PinnedTransport.Purpose.Pairing, tailscale = socks.proxy)
        try {
            assertTrue(transport.answers(listOf("100.101.102.103:${server.port}")))
            assertFalse("The device carries only what the tailnet reaches", transport.answers(listOf("100.64.0.1:${server.port}")))
        } finally { transport.close() }
    }
}
