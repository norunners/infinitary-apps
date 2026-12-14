package com.getinfinitary.kit

import kotlinx.coroutines.runBlocking
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.net.ServerSocket
import java.net.Socket
import java.util.Collections

/**
 * The sign-in's return caught on this phone's own loopback address (docs/android.md, "Google in Settings"): the browser's
 * GET reaches the computer's waiting sign-in once, and the browser gets the page the computer said. Against a real
 * socket, as the browser asks it.
 */
class PhoneSignInReturnTest {
    private val handed = Collections.synchronizedList(mutableListOf<String>())
    private var listener: PhoneSignInReturnListener? = null

    @After fun stop() { listener?.stop() }

    private fun freePort(): Int = ServerSocket(0).use { it.localPort }

    private fun ask(port: Int, request: String): String = Socket("127.0.0.1", port).use { socket ->
        socket.getOutputStream().apply { write(request.toByteArray(Charsets.US_ASCII)); flush() }
        socket.getInputStream().readBytes().toString(Charsets.UTF_8)
    }

    @Test fun theBrowsersReturnReachesTheComputerAndGetsItsPage() = runBlocking {
        val port = freePort()
        listener = PhoneSignInReturnListener.start(port) { path ->
            handed += path
            PhoneSignInAnswer(200, "<p>Signed in. You can close this page.</p>")
        }
        assertNotNull(listener)
        val answer = ask(port, "GET /?code=4%2F0Ab&state=s1&scope=email HTTP/1.1\r\nHost: 127.0.0.1:$port\r\nAccept: text/html\r\n\r\n")
        assertEquals(listOf("/?code=4%2F0Ab&state=s1&scope=email"), handed.toList())
        assertTrue(answer, answer.startsWith("HTTP/1.1 200 OK\r\n"))
        assertTrue(answer, answer.endsWith("\r\n\r\n<p>Signed in. You can close this page.</p>"))
    }

    /** Only GET is passed on: anything else is refused here and never reaches the computer. */
    @Test fun aPostIsRefusedAndNeverPassedOn() = runBlocking {
        val port = freePort()
        listener = PhoneSignInReturnListener.start(port) { path -> handed += path; PhoneSignInAnswer(200, "") }
        val answer = ask(port, "POST /?code=x HTTP/1.1\r\nHost: 127.0.0.1:$port\r\nContent-Length: 0\r\n\r\n")
        assertTrue(answer, answer.startsWith("HTTP/1.1 405 "))
        assertTrue(handed.isEmpty())
    }

    /** A port something else holds is never shared: the return must reach this listener alone. */
    @Test fun aTakenPortIsRefused() = runBlocking {
        ServerSocket(0, 1, java.net.InetAddress.getByName("127.0.0.1")).use { taken ->
            assertNull(PhoneSignInReturnListener.start(taken.localPort) { PhoneSignInAnswer(200, "") })
        }
    }

    @Test fun readsOnlyAPageTheBrowserCanOpen() {
        val page = PhoneSignInPage.read(json(mapOf("url" to "https://accounts.google.com/o/oauth2/v2/auth?client_id=c", "id" to "s1", "port" to 53682)))
        assertEquals(PhoneSignInPage("https://accounts.google.com/o/oauth2/v2/auth?client_id=c", "s1", 53682), page)
        assertNull(PhoneSignInPage.read(json(mapOf("url" to "javascript:alert(1)", "id" to "s1", "port" to 53682))))
        assertNull(PhoneSignInPage.read(json(mapOf("url" to "https://accounts.google.com/", "id" to "s1", "port" to 70000))))
    }
}
