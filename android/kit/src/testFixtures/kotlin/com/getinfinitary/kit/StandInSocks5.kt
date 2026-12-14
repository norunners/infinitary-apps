package com.getinfinitary.kit

import java.io.DataInputStream
import java.io.InputStream
import java.io.OutputStream
import java.net.InetAddress
import java.net.ServerSocket
import java.net.Socket
import java.util.concurrent.CopyOnWriteArrayList
import kotlin.concurrent.thread

/**
 * The loopback SOCKS5 port a phone's Tailscale device serves (RFC 1928 with RFC 1929's password), for the kit's tests and
 * the emulator journey: it takes the user `tsnet` and `password` alone, and forwards each address `forward` maps to a
 * port on this machine, as the tailnet would carry it to the computer. Each request's address is kept in `asked`.
 */
class StandInSocks5(private val password: String, private val forward: (String) -> Int?) : AutoCloseable {
    // Android's loopback address is ::1, and the device's proxy, like a test home's reversed port, is on 127.0.0.1.
    private val server = ServerSocket(0, 50, LOOPBACK)
    val port: Int get() = server.localPort
    val proxy: PhoneTailscaleProxy get() = PhoneTailscaleProxy("127.0.0.1", port, password)
    /** Each address a client asked for, as `host:port`; an IPv4 address in dotted form, a name as sent. */
    val asked = CopyOnWriteArrayList<String>()
    /** How many connections reached their address through this proxy. */
    @Volatile var forwarded = 0
        private set
    private val open = CopyOnWriteArrayList<Socket>()

    init {
        thread(isDaemon = true, name = "stand-in-socks5") {
            while (!server.isClosed) {
                val client = runCatching { server.accept() }.getOrNull() ?: break
                open += client
                thread(isDaemon = true) { runCatching { serve(client) }.onFailure { client.close() } }
            }
        }
    }

    private fun serve(client: Socket) {
        val input = DataInputStream(client.getInputStream())
        val output = client.getOutputStream()
        if (input.readByte().toInt() != 5) return client.close()
        val methods = ByteArray(input.readUnsignedByte()).also(input::readFully)
        if (2.toByte() !in methods) { output.write(byteArrayOf(5, 0xFF.toByte())); return client.close() }
        output.write(byteArrayOf(5, 2))
        if (input.readByte().toInt() != 1) return client.close()
        val user = String(ByteArray(input.readUnsignedByte()).also(input::readFully))
        val given = String(ByteArray(input.readUnsignedByte()).also(input::readFully))
        if (user != "tsnet" || given != password) { output.write(byteArrayOf(1, 1)); return client.close() }
        output.write(byteArrayOf(1, 0))
        if (input.readByte().toInt() != 5 || input.readByte().toInt() != 1) return client.close()
        input.readByte()
        val host = when (input.readByte().toInt()) {
            1 -> ByteArray(4).also(input::readFully).joinToString(".") { (it.toInt() and 0xFF).toString() }
            3 -> String(ByteArray(input.readUnsignedByte()).also(input::readFully))
            else -> return client.close()
        }
        val port = input.readUnsignedShort()
        asked += "$host:$port"
        val target = forward("$host:$port")?.let { runCatching { Socket(LOOPBACK, it) }.getOrNull() }
        if (target == null) { output.write(byteArrayOf(5, 4, 0, 1, 0, 0, 0, 0, 0, 0)); return client.close() }
        open += target
        forwarded += 1
        output.write(byteArrayOf(5, 0, 0, 1, 127, 0, 0, 1, (port shr 8).toByte(), port.toByte()))
        thread(isDaemon = true) { pipe(input, target.getOutputStream(), target, client) }
        pipe(target.getInputStream(), output, client, target)
    }

    private fun pipe(from: InputStream, to: OutputStream, vararg sockets: Socket) {
        runCatching { from.copyTo(to) }
        sockets.forEach { runCatching { it.close() } }
    }

    private companion object {
        val LOOPBACK: InetAddress = InetAddress.getByAddress(byteArrayOf(127, 0, 0, 1))
    }

    override fun close() {
        server.close()
        open.forEach { runCatching { it.close() } }
    }
}
