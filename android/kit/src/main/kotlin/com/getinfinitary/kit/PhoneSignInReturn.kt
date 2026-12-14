package com.getinfinitary.kit

import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import kotlinx.serialization.json.JsonElement
import java.io.IOException
import java.net.InetAddress
import java.net.InetSocketAddress
import java.net.ServerSocket
import java.net.Socket
import java.net.URI

/**
 * A sign-in page the computer would open for its view (`inf:app:sign-in-page`): the page, the return's id, and the port
 * of the computer's own loopback address the page sends the browser back to (docs/android.md, "Google in Settings").
 */
data class PhoneSignInPage(val url: String, val id: String, val port: Int) {
    companion object {
        fun read(payload: JsonElement?): PhoneSignInPage? {
            val url = payload["url"].text ?: return null
            val scheme = runCatching { URI(url).scheme }.getOrNull()
            if (scheme != "https" && scheme != "http") return null
            val id = payload["id"].text?.takeIf { it.isNotEmpty() } ?: return null
            val port = payload["port"].whole?.takeIf { it in 1..65535 } ?: return null
            return PhoneSignInPage(url, id, port)
        }
    }
}

/** What the waiting sign-in answered the browser: its status and its page. */
data class PhoneSignInAnswer(val status: Int, val page: String) {
    companion object {
        fun read(value: JsonElement): PhoneSignInAnswer =
            PhoneSignInAnswer(value["status"].whole ?: throw PhoneError.InvalidReply, value["page"].text ?: throw PhoneError.InvalidReply)
    }
}

/**
 * Listens on this phone's own loopback address, at the port the sign-in's page sends the browser back to, and passes
 * what the browser asked to the computer, answering the browser with the page the computer said: the iPhone's
 * `PhoneSignInReturnListener`. Only GET is passed on, and only while the sign-in waits; the computer hands it once to
 * its own waiting sign-in.
 */
class PhoneSignInReturnListener private constructor(
    private val server: ServerSocket,
    private val handBack: suspend (String) -> PhoneSignInAnswer,
) {
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)

    private fun accept() = scope.launch {
        while (!server.isClosed) {
            val connection = try { server.accept() } catch (_: IOException) { return@launch }
            launch { serve(connection) }
        }
    }

    fun stop() {
        runCatching { server.close() }
        scope.cancel()
    }

    private suspend fun serve(connection: Socket) = connection.use {
        connection.soTimeout = READ_MS
        val head = readHead(connection) ?: return@use
        val line = head.substringBefore("\r\n")
        val parts = line.split(" ")
        val answer = if (parts.size == 3 && parts[0] == "GET" && parts[1].startsWith("/")) handBack(parts[1])
            else PhoneSignInAnswer(405, "")
        send(connection, answer)
    }

    /** The request's head, at most 16 KB; its body, if any, is never read. */
    private fun readHead(connection: Socket): String? {
        val input = connection.getInputStream()
        val head = java.io.ByteArrayOutputStream()
        val buffer = ByteArray(1024)
        while (head.size() < HEAD_BYTES) {
            val read = try { input.read(buffer, 0, minOf(buffer.size, HEAD_BYTES - head.size())) } catch (_: IOException) { return null }
            if (read < 0) return null
            head.write(buffer, 0, read)
            val text = head.toString(Charsets.UTF_8)
            val end = text.indexOf("\r\n\r\n")
            if (end >= 0) return text.substring(0, end)
        }
        return null
    }

    private fun send(connection: Socket, answer: PhoneSignInAnswer) {
        val body = answer.page.toByteArray(Charsets.UTF_8)
        val reason = when (answer.status) { 200 -> "OK"; 405 -> "Method Not Allowed"; else -> "Not OK" }
        val head = "HTTP/1.1 ${answer.status} $reason\r\ncontent-type: text/html; charset=utf-8\r\n" +
            "content-length: ${body.size}\r\nconnection: close\r\n\r\n"
        runCatching {
            connection.getOutputStream().apply { write(head.toByteArray(Charsets.US_ASCII)); write(body); flush() }
        }
    }

    companion object {
        private const val HEAD_BYTES = 16 * 1024
        private const val READ_MS = 10_000

        /** Listens on `port`, or answers null when this phone cannot: the port is taken, or the system refused. */
        suspend fun start(port: Int, handBack: suspend (String) -> PhoneSignInAnswer): PhoneSignInReturnListener? =
            withContext(Dispatchers.IO) {
                val server = ServerSocket()
                try {
                    // A taken port is refused, never shared: the browser's return must reach this listener alone.
                    server.reuseAddress = false
                    server.bind(InetSocketAddress(InetAddress.getByName("127.0.0.1"), port))
                } catch (_: IOException) {
                    runCatching { server.close() }
                    return@withContext null
                }
                PhoneSignInReturnListener(server, handBack).also { it.accept() }
            }
    }
}
