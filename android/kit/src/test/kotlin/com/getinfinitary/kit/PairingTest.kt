package com.getinfinitary.kit

import kotlinx.coroutines.runBlocking
import mockwebserver3.MockResponse
import mockwebserver3.MockWebServer
import mockwebserver3.SocketEffect
import okhttp3.tls.HandshakeCertificates
import okhttp3.tls.HeldCertificate
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNotSame
import org.junit.Assert.assertNull
import org.junit.Assert.assertThrows
import org.junit.Before
import org.junit.Test
import java.security.PrivateKey
import java.security.cert.X509Certificate
import java.util.concurrent.TimeUnit

/**
 * A join spends a one-use invitation, so its order is the contract's (`docs/connection.md`): a non-mutating pinned
 * `GET /connection` must answer 426 before the one `POST /pair`, a computer whose key is not the link's pin gets no POST,
 * and the phone presents its own certificate over TLS 1.3.
 */
class PairingTest {
    private val computer = HeldCertificate.Builder().ecdsa256().commonName("computer").build()
    private val stranger = HeldCertificate.Builder().ecdsa256().commonName("stranger").build()
    private val held = HeldCertificate.Builder().ecdsa256().commonName("phone").build()
    private val phone = object : PhoneIdentity {
        override val privateKey: PrivateKey = held.keyPair.private
        override val certificate: X509Certificate = held.certificate
    }
    private val code = "c".repeat(43)
    private lateinit var server: MockWebServer

    private fun serve(key: HeldCertificate) {
        server = MockWebServer()
        val tls = HandshakeCertificates.Builder().heldCertificate(key).addTrustedCertificate(held.certificate).build()
        server.useHttps(tls.sslSocketFactory())
        server.requireClientAuth()
        server.start()
    }

    @Before fun open() { EnglishWords.use(); serve(computer) }
    @After fun close() = server.close()

    private fun link(pin: String = PhonePin.of(computer.certificate)!!) =
        JoinLink.parse("infinitary://join?as=view&at=127.0.0.1:${server.port}&key=$pin&code=$code")

    private fun reply(status: Int, body: String = "") = MockResponse.Builder().code(status).body(body).build()

    private fun pair(link: JoinLink) = runBlocking { PinnedTransport(link.pin, phone, PinnedTransport.Purpose.Pairing).pair(link, "Pixel") }

    @Test fun thePreflightAnswersBeforeTheOnePairingPost() {
        server.enqueue(reply(426))
        server.enqueue(reply(201, """{"kind":"view","deviceId":"phone-1"}"""))
        val joined = pair(link())
        assertEquals("phone-1", joined.deviceId)
        assertEquals(link().pin, joined.pin)
        val preflight = server.takeRequest()
        assertEquals("GET", preflight.method)
        assertEquals(PhoneContract.connectionPath, preflight.url.encodedPath)
        assertEquals("TLSv1.3", preflight.handshake?.tlsVersion?.javaName)
        assertEquals(held.certificate, preflight.handshake?.peerCertificates?.firstOrNull())
        val post = server.takeRequest()
        assertEquals("POST", post.method)
        assertEquals(PhoneContract.pairPath, post.url.encodedPath)
        val sent = PhoneJson.parse(post.body!!.utf8())
        assertEquals(code, sent["code"].text)
        assertEquals("android", sent["system"].text)
        assertEquals(2, server.requestCount)
    }

    /**
     * The session cuts a quiet socket on the main thread, and closing a TLS connection writes its close notice, which
     * Android refuses there (NetworkOnMainThreadException); the live proof crashed the app on the silence watch's cut.
     */
    @Test fun closingTheTransportClosesItsConnectionsOffTheCallersThread() {
        val closedOn = java.util.concurrent.LinkedBlockingQueue<Thread>()
        val sockets = object : javax.net.SocketFactory() {
            override fun createSocket(): java.net.Socket = object : java.net.Socket() {
                override fun close() { closedOn.offer(Thread.currentThread()); super.close() }
            }
            override fun createSocket(host: String, port: Int) = createSocket().apply { connect(java.net.InetSocketAddress(host, port)) }
            override fun createSocket(host: String, port: Int, local: java.net.InetAddress, localPort: Int) = createSocket(host, port)
            override fun createSocket(host: java.net.InetAddress, port: Int) = createSocket().apply { connect(java.net.InetSocketAddress(host, port)) }
            override fun createSocket(host: java.net.InetAddress, port: Int, local: java.net.InetAddress, localPort: Int) = createSocket(host, port)
        }
        server.enqueue(reply(426))
        server.enqueue(reply(201, """{"kind":"view","deviceId":"phone-1"}"""))
        val transport = PinnedTransport(link().pin, phone, PinnedTransport.Purpose.Pairing, sockets)
        runBlocking { transport.pair(link(), "Pixel") }
        assertEquals("The pairing left its connection open in the pool", 0, closedOn.size)

        transport.close()
        val closer = closedOn.poll(5, TimeUnit.SECONDS)
        assertNotNull("The pool's connection was closed", closer)
        assertNotSame(Thread.currentThread(), closer)
    }

    @Test fun aComputerThatIsNotThePinGetsNoPost() {
        server.close()
        serve(stranger)
        server.enqueue(reply(426))
        assertThrows(PhoneError.WrongMac::class.java) { pair(link(PhonePin.of(computer.certificate)!!)) }
        assertNull(server.takeRequest(200, TimeUnit.MILLISECONDS)?.takeIf { it.method != null })
    }

    @Test fun aPreflightThatIsNotTheConnectionSpendsNothing() {
        server.enqueue(reply(200))
        assertThrows(PhoneError.Unavailable::class.java) { pair(link()) }
        assertEquals("GET", server.takeRequest().method)
        assertEquals(1, server.requestCount)
    }

    @Test fun aRefusedPostIsNeverSentAgainExceptAnExplicitAlreadyPaired() {
        server.enqueue(reply(426))
        server.enqueue(reply(410, """{"refused":"expired"}"""))
        val spent = assertThrows(PhoneError.Refused::class.java) { pair(link()) }
        assertEquals(PhoneMessages.`phonePairLinkSpent`(), spent.message)
        assertEquals(2, server.requestCount)

        server.enqueue(reply(426))
        server.enqueue(reply(409, """{"refused":"paired"}"""))
        server.enqueue(reply(201, """{"kind":"view","deviceId":"phone-2"}"""))
        assertEquals("phone-2", pair(link()).deviceId)
        repeat(3) { server.takeRequest() }
        server.takeRequest() // the 409's POST
        val again = server.takeRequest()
        assertEquals(true, PhoneJson.parse(again.body!!.utf8())["again"].bool)
        assertEquals(5, server.requestCount)
    }

    /**
     * A pairing POST the computer may have taken is never sent twice: when the computer reads it whole and its
     * connection closes before any answer, the join ends. OkHttp, left to retry, sends such a POST again on a new
     * connection, which would reach the 201 waiting behind it and join.
     */
    @Test fun aPostWhoseConnectionDropsIsNotSentAgain() {
        server.enqueue(reply(426))
        server.enqueue(MockResponse.Builder().onResponseStart(SocketEffect.CloseSocket()).build())
        server.enqueue(reply(201, """{"kind":"view","deviceId":"phone-1"}"""))
        assertThrows(PhoneError.Unavailable::class.java) { pair(link()) }
        assertEquals("GET", server.takeRequest().method)
        assertEquals("POST", server.takeRequest().method)
        assertEquals("One POST reached the computer", 2, server.requestCount)
    }

    @Test fun aServerErrorOnThePostIsNotRetried() {
        server.enqueue(reply(426))
        server.enqueue(reply(500, "{}"))
        assertThrows(PhoneError.Refused::class.java) { pair(link()) }
        assertEquals(2, server.requestCount)
    }
}
