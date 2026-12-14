package com.getinfinitary.kit

import kotlinx.coroutines.runBlocking
import mockwebserver3.MockResponse
import mockwebserver3.MockWebServer
import okhttp3.tls.HandshakeCertificates
import okhttp3.tls.HeldCertificate
import org.junit.After
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import java.net.InetAddress
import java.net.ServerSocket
import java.net.Socket
import java.security.PrivateKey
import java.security.cert.X509Certificate
import java.util.concurrent.CopyOnWriteArrayList
import kotlin.concurrent.thread

/**
 * Your computer marks each other kept computer by whether it answers (docs/android.md, "Several computers"). A computer
 * keeps several addresses, and one that accepts a connection and never answers must not hold the mark back until its
 * timeout: the phone looks at every address at once, and the first that answers the pinned `GET /connection` with 426
 * marks the computer.
 */
class PinnedAnswersTest {
    private val computer = HeldCertificate.Builder().ecdsa256().commonName("computer").build()
    private val held = HeldCertificate.Builder().ecdsa256().commonName("phone").build()
    private val phone = object : PhoneIdentity {
        override val privateKey: PrivateKey = held.keyPair.private
        override val certificate: X509Certificate = held.certificate
    }
    private lateinit var server: MockWebServer
    private lateinit var silent: ServerSocket
    private val accepted = CopyOnWriteArrayList<Socket>()

    @Before fun open() {
        server = MockWebServer()
        val tls = HandshakeCertificates.Builder().heldCertificate(computer).addTrustedCertificate(held.certificate).build()
        server.useHttps(tls.sslSocketFactory())
        server.requireClientAuth()
        server.start()
        // Accepts every connection and never writes a byte, as an address on a network the computer left can.
        silent = ServerSocket(0, 50, InetAddress.getLoopbackAddress())
        thread(isDaemon = true) { while (!silent.isClosed) runCatching { accepted += silent.accept() } }
    }

    @After fun close() {
        server.close()
        silent.close()
        accepted.forEach { runCatching { it.close() } }
    }

    @Test fun anAddressThatNeverAnswersDoesNotHoldBackOneThatDoes() {
        server.enqueue(MockResponse.Builder().code(426).build())
        val transport = PinnedTransport(PhonePin.of(computer.certificate)!!, phone, PinnedTransport.Purpose.Pairing)
        val started = System.nanoTime()
        val answers = try {
            runBlocking { transport.answers(listOf("127.0.0.1:${silent.localPort}", "127.0.0.1:${server.port}")) }
        } finally {
            transport.close()
        }
        val tookMs = (System.nanoTime() - started) / 1_000_000
        assertTrue("The computer answers on its second address", answers)
        // The silent address gives up only at the pairing read's 10-second timeout.
        assertTrue("The mark waited ${tookMs} ms on the silent address", tookMs < 3_000)
    }
}
