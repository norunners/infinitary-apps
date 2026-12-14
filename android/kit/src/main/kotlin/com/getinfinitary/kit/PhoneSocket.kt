package com.getinfinitary.kit

import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.channels.Channel
import kotlinx.coroutines.channels.ClosedReceiveChannelException
import okhttp3.Response
import okhttp3.WebSocket
import okhttp3.WebSocketListener
import okhttp3.internal.ws.RealWebSocket
import okio.ByteString

/** The connection's socket: a WebSocket to the computer, or a test's stand-in. The session reads both alike. */
interface PhoneSocket {
    companion object {
        /**
         * The most one message may be, in UTF-8 bytes: OkHttp closes the socket rather than queue more than 16 MiB
         * (`RealWebSocket.MAX_QUEUE_SIZE`, fixed), so a longer message would cut the connection and be lost unsent.
         */
        const val MOST_BYTES = 16 * 1024 * 1024
    }

    /** Sends one text message; throws once the socket has ended. */
    fun send(text: String)

    /** The next text message, in arrival order; throws `PhoneSocketEnded` once the socket ended. */
    suspend fun receive(): String

    /** How many pongs the computer answered so far: hearing one counts as hearing the computer. */
    val pongs: Int

    /** The computer's close code, once it closed the socket with one. */
    val closeCode: Int?

    fun cancel(code: Int = 1001)
}

class PhoneSocketEnded(val code: Int?, cause: Throwable? = null) : Exception("The connection ended", cause)

/** A dial the computer answered with an HTTP status instead of an upgrade: 401 is a phone it no longer lists. */
class PhoneDialStatus(val status: Int) : Exception("The computer answered $status")

internal class OkHttpPhoneSocket(private val maxBytes: Int) : PhoneSocket {
    private val messages = Channel<String>(Channel.UNLIMITED)
    private val open = CompletableDeferred<Unit>()
    private lateinit var socket: WebSocket
    @Volatile private var code: Int? = null
    @Volatile private var ended: Throwable? = null

    fun attach(socket: WebSocket) { this.socket = socket }

    suspend fun opened() {
        try { open.await() } catch (error: Throwable) { socket.cancel(); throw error }
    }

    val listener = object : WebSocketListener() {
        override fun onOpen(webSocket: WebSocket, response: Response) { open.complete(Unit) }

        override fun onMessage(webSocket: WebSocket, text: String) {
            if (overLimit(text, maxBytes)) { end(PhoneError.InvalidReply); webSocket.cancel(); return }
            messages.trySend(text)
        }

        // The contract sends text frames only; a binary one is a computer the phone does not understand.
        override fun onMessage(webSocket: WebSocket, bytes: ByteString) { end(PhoneError.InvalidReply); webSocket.cancel() }

        override fun onClosing(webSocket: WebSocket, code: Int, reason: String) {
            this@OkHttpPhoneSocket.code = code
            webSocket.close(code, null)
            end(null)
        }

        override fun onClosed(webSocket: WebSocket, code: Int, reason: String) {
            this@OkHttpPhoneSocket.code = this@OkHttpPhoneSocket.code ?: code
            end(null)
        }

        override fun onFailure(webSocket: WebSocket, t: Throwable, response: Response?) {
            val status = response?.code?.takeIf { it != 101 }
            open.completeExceptionally(status?.let { PhoneDialStatus(it) } ?: t)
            end(t)
        }
    }

    private fun end(cause: Throwable?) {
        if (ended == null) ended = cause ?: PhoneSocketEnded(code)
        messages.close()
    }

    override fun send(text: String) {
        if (ended != null || !socket.send(text)) throw PhoneSocketEnded(code, ended)
    }

    override suspend fun receive(): String = try {
        messages.receive()
    } catch (_: ClosedReceiveChannelException) {
        throw PhoneSocketEnded(code, ended)
    }

    // OkHttp sends the pings itself (`pingInterval`) and fails the socket when a pong is late past the next ping; its
    // count of the pongs that came back is public on its own socket class.
    override val pongs: Int get() = (socket as? RealWebSocket)?.receivedPongCount() ?: 0

    override val closeCode: Int? get() = code

    override fun cancel(code: Int) {
        if (!socket.close(code, null)) socket.cancel()
        end(null)
    }
}

/**
 * Whether `text` is longer than `maxBytes` once written as UTF-8, the unit the contract's frame limit counts: a frame of
 * characters wider than one byte passes a character count up to three times the limit.
 */
internal fun overLimit(text: String, maxBytes: Int): Boolean {
    // No UTF-16 unit writes as more than three UTF-8 bytes, so a short frame needs no count.
    if (text.length.toLong() * 3 <= maxBytes) return false
    var bytes = 0L
    var index = 0
    while (index < text.length) {
        val unit = text[index]
        bytes += when {
            unit.code < 0x80 -> 1
            unit.code < 0x800 -> 2
            Character.isHighSurrogate(unit) && index + 1 < text.length && Character.isLowSurrogate(text[index + 1]) -> { index += 1; 4 }
            else -> 3
        }
        if (bytes > maxBytes) return true
        index += 1
    }
    return false
}
