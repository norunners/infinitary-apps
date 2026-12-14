package com.getinfinitary.kit

import okhttp3.Dns
import java.io.DataInputStream
import java.io.IOException
import java.net.Inet4Address
import java.net.Inet6Address
import java.net.InetAddress
import java.net.InetSocketAddress
import java.net.Socket
import java.net.SocketAddress
import javax.net.SocketFactory

/**
 * Sockets that reach their address through the phone's own Tailscale device: each connects to the device's loopback
 * SOCKS5 port, signs in as `tsnet` with this start's password (RFC 1929) and asks for the address (RFC 1928). OkHttp
 * dials through them with no proxy of its own, because Java's SOCKS client reads its password from the process-wide
 * `Authenticator`; these keep it to the one transport, and the pinned TLS above them is unchanged.
 */
class PhoneSocks5Sockets(private val proxy: PhoneTailscaleProxy) : SocketFactory() {
    override fun createSocket(): Socket = Socks5Socket(proxy)
    override fun createSocket(host: String, port: Int): Socket = createSocket().apply { connect(InetSocketAddress.createUnresolved(host, port)) }
    override fun createSocket(host: String, port: Int, localHost: InetAddress?, localPort: Int): Socket = createSocket(host, port)
    override fun createSocket(host: InetAddress, port: Int): Socket = createSocket().apply { connect(InetSocketAddress(host, port)) }
    override fun createSocket(address: InetAddress, port: Int, localAddress: InetAddress?, localPort: Int): Socket = createSocket(address, port)

    /**
     * OkHttp resolves a name before it dials, and a MagicDNS name resolves only on the tailnet: this answers each name
     * with a placeholder address that keeps the name, which the socket then sends for the device to resolve.
     */
    object TailnetNames : Dns {
        override fun lookup(hostname: String): List<InetAddress> = listOf(InetAddress.getByAddress(hostname, byteArrayOf(0, 0, 0, 0)))
    }

    private class Socks5Socket(private val proxy: PhoneTailscaleProxy) : Socket() {
        override fun connect(endpoint: SocketAddress, timeout: Int) {
            val target = endpoint as? InetSocketAddress ?: throw IOException("Only an internet address can be dialed")
            super.connect(InetSocketAddress(InetAddress.getByName(proxy.host), proxy.port), timeout)
            val before = soTimeout
            soTimeout = timeout
            try {
                handshake(target)
            } catch (error: IOException) {
                close()
                throw error
            } finally {
                if (!isClosed) soTimeout = before
            }
        }

        override fun connect(endpoint: SocketAddress) = connect(endpoint, 0)

        private fun handshake(target: InetSocketAddress) {
            val output = getOutputStream()
            val input = DataInputStream(getInputStream())
            output.write(byteArrayOf(VERSION, 1, USER_PASSWORD))
            output.flush()
            if (input.readByte() != VERSION || input.readByte() != USER_PASSWORD) throw IOException("The Tailscale proxy refused sign-in by password")
            val user = USER.toByteArray()
            val password = proxy.password.toByteArray()
            output.write(byteArrayOf(1, user.size.toByte()) + user + byteArrayOf(password.size.toByte()) + password)
            output.flush()
            input.readByte()
            if (input.readByte() != 0.toByte()) throw IOException("The Tailscale proxy refused this password")
            output.write(byteArrayOf(VERSION, CONNECT, 0) + destination(target) + byteArrayOf((target.port shr 8).toByte(), target.port.toByte()))
            output.flush()
            if (input.readByte() != VERSION) throw IOException("The Tailscale proxy answered in another protocol")
            val reply = input.readByte().toInt()
            if (reply != 0) throw IOException("The Tailscale proxy could not reach the computer ($reply)")
            input.readByte()
            when (input.readByte().toInt()) {
                1 -> input.skipBytes(4)
                3 -> input.skipBytes(input.readUnsignedByte())
                4 -> input.skipBytes(16)
                else -> throw IOException("The Tailscale proxy answered an unknown address kind")
            }
            input.skipBytes(2)
        }

        /** An address goes as its bytes; a name, kept by `TailnetNames` behind 0.0.0.0 or never resolved, goes as the name. */
        private fun destination(target: InetSocketAddress): ByteArray {
            when (val address = target.address?.takeUnless { it.isAnyLocalAddress }) {
                is Inet4Address -> return byteArrayOf(1) + address.address
                is Inet6Address -> return byteArrayOf(4) + address.address
                else -> {}
            }
            val bytes = target.hostString.toByteArray()
            if (bytes.size > 255) throw IOException("The computer's name is too long to dial")
            return byteArrayOf(3, bytes.size.toByte()) + bytes
        }
    }

    private companion object {
        const val VERSION: Byte = 5
        const val USER_PASSWORD: Byte = 2
        const val CONNECT: Byte = 1
        const val USER = "tsnet"
    }
}
