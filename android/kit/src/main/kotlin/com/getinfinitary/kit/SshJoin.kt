package com.getinfinitary.kit

import com.jcraft.jsch.ChannelExec
import com.jcraft.jsch.HostKey
import com.jcraft.jsch.HostKeyRepository
import com.jcraft.jsch.Identity
import com.jcraft.jsch.JSch
import com.jcraft.jsch.JSchChangedHostKeyException
import com.jcraft.jsch.JSchException
import com.jcraft.jsch.JSchUnknownHostKeyException
import com.jcraft.jsch.Session
import com.jcraft.jsch.SocketFactory
import com.jcraft.jsch.UserInfo
import java.io.ByteArrayOutputStream
import java.io.IOException
import java.io.InputStream
import java.io.OutputStream
import java.math.BigInteger
import java.net.ConnectException
import java.net.InetSocketAddress
import java.net.Socket
import java.security.MessageDigest
import java.security.interfaces.ECPublicKey
import java.util.Base64
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.async
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.withTimeoutOrNull
import kotlinx.serialization.Serializable

/**
 * Joining a computer by the address its person typed (docs/android.md, "Joining by its address"), as the iPhone's
 * `SSHJoin` does: the phone signs in over SSH, runs one fixed command there that asks the open Infinitary for a one-use
 * phone link, and joins with that link as with a scanned code. SSH carries only the joining; every connection after it
 * is the pinned connection. The commands are the home's own text (`PhoneSSHCommand`, generated from
 * src/shared/phoneLink.ts).
 */

/** The address its person typed, such as `kun@studio`, and the port, 22 unless said. */
data class SshAddress(val user: String, val host: String, val port: Int) {
    /** Where the phone keeps its yes to this computer's key. */
    val trustName: String get() = "$dialHost:$port"

    /** The host as a pinned address names it, with an IPv6 literal in brackets. */
    val dialHost: String get() = if (host.contains(':')) "[$host]" else host

    companion object {
        // One account name and one host: nothing an option or a shell could read as more.
        private val userShape = Regex("^[A-Za-z0-9_][A-Za-z0-9._-]{0,63}$")
        private val hostShape = Regex("^(?:[0-9a-fA-F:.]{2,45}|[a-zA-Z0-9][a-zA-Z0-9.-]{0,252})$")

        fun parse(text: String, port: String = ""): SshAddress {
            val parts = text.trim().split('@')
            if (parts.size != 2) throw SshJoinError.Address
            val user = parts[0]
            var host = parts[1]
            if (host.startsWith("[") && host.endsWith("]")) host = host.substring(1, host.length - 1)
            if (!userShape.matches(user) || !hostShape.matches(host)) throw SshJoinError.Address
            val portText = port.trim()
            val number = if (portText.isEmpty()) 22 else portText.toIntOrNull()
            if (number == null || number !in 1..65535) throw SshJoinError.Port
            return SshAddress(user, host, number)
        }
    }
}

/** A computer's SSH key, as OpenSSH writes it (`type base64`), and the fingerprint people compare. */
@Serializable
data class SshHostKey(val line: String) {
    /** `SHA256:` and the unpadded base64 of the key's own bytes, as `ssh-keygen -l` prints it. */
    val fingerprint: String get() {
        val blob = runCatching { Base64.getDecoder().decode(line.split(' ').getOrNull(1).orEmpty()) }.getOrDefault(ByteArray(0))
        return "SHA256:" + Base64.getEncoder().withoutPadding().encodeToString(MessageDigest.getInstance("SHA-256").digest(blob))
    }

    internal val blob: ByteArray get() = Base64.getDecoder().decode(line.split(' ')[1])

    companion object {
        /** The line for a key as the wire carries it: its type is the blob's own first string. */
        fun of(blob: ByteArray): SshHostKey = SshHostKey(SshWire.readString(blob, 0).toString(Charsets.US_ASCII) + " " + Base64.getEncoder().encodeToString(blob))
    }
}

/** Why a join by address stopped, in the words the sheet shows. */
sealed class SshJoinError(words: () -> String) : PhoneError(words) {
    data object Address : SshJoinError({ PhoneMessages.`phoneSshJoinAddressInvalid`() })
    data object Port : SshJoinError({ PhoneMessages.`phoneSshJoinPortInvalid`() })
    data class NotReached(val host: String) : SshJoinError({ PhoneMessages.`phoneSshJoinNotReached`(`host` = host) })
    data class LoginOff(val host: String) : SshJoinError({ PhoneMessages.`phoneSshJoinLoginOff`(`host` = host) })
    /** First sight of this computer's key: the phone asks its person and sends nothing until then. */
    data class UnknownHost(val key: SshHostKey) : SshJoinError({ PhoneMessages.`phoneSshJoinUnknownHost`() })
    data class HostChanged(val host: String) : SshJoinError({ PhoneMessages.`phoneSshJoinHostChanged`(`host` = host) })
    /** The computer did not let the phone's key in; `password` says whether it takes one. */
    data class KeyRefused(val host: String, val password: Boolean) : SshJoinError({
        if (password) PhoneMessages.`phoneSshJoinKeyRefused`(`host` = host) else PhoneMessages.`phoneSshJoinKeyRefusedNoPassword`(`host` = host)
    })
    data class WrongPassword(val host: String) : SshJoinError({ PhoneMessages.`phoneSshJoinWrongPassword`(`host` = host) })
    data class NotOpen(val host: String) : SshJoinError({ PhoneMessages.`phoneSshJoinNotOpen`(`host` = host) })
    data class TooOld(val host: String) : SshJoinError({ PhoneMessages.`phoneSshJoinComputerTooOld`(`host` = host) })
    data class NoCurl(val host: String) : SshJoinError({ PhoneMessages.`phoneSshJoinNoCurl`(`host` = host) })
    data class NoLink(val host: String) : SshJoinError({ PhoneMessages.`phoneSshJoinNoLink`(`host` = host) })
    data class PhoneTooOld(val host: String) : SshJoinError({ PhoneMessages.`phoneSshJoinPhoneTooOld`(`host` = host) })
    data class Failed(val host: String) : SshJoinError({ PhoneMessages.`phoneSshJoinFailed`(`host` = host) })
}

/**
 * The phone's own SSH key, which lives where the app keeps it (Android Keystore) and signs there: the kit sees its
 * public point and asks it to sign, and never holds the private key.
 */
interface PhoneSshSigner {
    val publicKey: ECPublicKey

    /** An ECDSA P-256 signature over SHA-256 of `data`, DER-encoded as Java's `SHA256withECDSA` gives it. */
    fun sign(data: ByteArray): ByteArray
}

/** The phone's key as SSH names it. */
class PhoneSshKey(val signer: PhoneSshSigner) {
    /** The SSH public key blob: the type, the curve and the uncompressed point. */
    val blob: ByteArray get() = SshWire.strings(
        TYPE.toByteArray(), CURVE.toByteArray(),
        byteArrayOf(4) + fixed(signer.publicKey.w.affineX) + fixed(signer.publicKey.w.affineY),
    )

    /** The key's public line, as the computer's `authorized_keys` holds it, the same line the iPhone writes. */
    val line: String get() = "$TYPE ${Base64.getEncoder().encodeToString(blob)} infinitary-phone"

    /** An SSH signature: the type, then the DER signature's r and s as two mpints (RFC 5656 3.1.2). */
    internal fun sshSignature(data: ByteArray): ByteArray {
        val (r, s) = SshWire.derToRs(signer.sign(data))
        return SshWire.strings(TYPE.toByteArray(), SshWire.mpint(r) + SshWire.mpint(s))
    }

    private fun fixed(value: BigInteger): ByteArray {
        val bytes = value.toByteArray().dropWhile { it == 0.toByte() }.toByteArray()
        require(bytes.size <= 32)
        return ByteArray(32 - bytes.size) + bytes
    }

    companion object {
        const val TYPE = "ecdsa-sha2-nistp256"
        private const val CURVE = "nistp256"
    }
}

/** The computers' keys this phone said yes to, by address and port: a saved yes, never a secret. */
@Serializable
data class TrustedHomes(val keys: Map<String, SshHostKey> = emptyMap()) {
    fun key(address: SshAddress): SshHostKey? = keys[address.trustName]
    /** Keeps a yes; an address already kept keeps its first key, since a changed key is a different computer. */
    fun trusting(key: SshHostKey, address: SshAddress): TrustedHomes =
        if (address.trustName in keys) this else copy(keys = keys + (address.trustName to key))
}

object SshJoin {
    /** The fixed commands answer in seconds; a computer that holds the sign-in open is let go after this, as on the iPhone. */
    private const val ANSWER_MS = 60_000L
    private const val CONNECT_MS = 10_000
    private const val MOST_SAID = 64 * 1024

    /** Lets the phone's key in with the password, typed once: the one command it signs in for. */
    suspend fun placeKey(address: SshAddress, trusted: SshHostKey?, key: PhoneSshKey, password: ByteArray) {
        val said = run(address, trusted, SignIn.Password(password), PhoneSSHCommand.placeKey + " '" + key.line + "'")
        if (answer(said) != PhoneSSHCommand.placed.split(' ').drop(1)) throw SshJoinError.Failed(address.host)
    }

    /**
     * Asks the open Infinitary there for a one-use phone link, signed in with the phone's key. The link is never shown;
     * the phone tries the typed address first, at the link's port.
     */
    suspend fun link(address: SshAddress, trusted: SshHostKey?, key: PhoneSshKey): JoinLink {
        val words = answer(run(address, trusted, SignIn.Key(key), PhoneSSHCommand.link))
        val version = words.firstOrNull() ?: throw SshJoinError.TooOld(address.host)
        if (version != PhoneSSHCommand.version) throw SshJoinError.PhoneTooOld(address.host)
        val kind = words.getOrNull(1)
        val rest = words.getOrNull(2)
        return when {
            kind == "link" && rest != null -> {
                val link = try { JoinLink.parse(rest) } catch (_: PhoneError) { throw SshJoinError.Failed(address.host) }
                link.trying(link.typedAddress(address.dialHost))
            }
            kind == "none" && rest == PhoneSSHCommand.notOpen -> throw SshJoinError.NotOpen(address.host)
            kind == "none" && rest == PhoneSSHCommand.tooOld -> throw SshJoinError.TooOld(address.host)
            kind == "none" && rest == PhoneSSHCommand.noCurl -> throw SshJoinError.NoCurl(address.host)
            kind == "none" -> throw SshJoinError.NoLink(address.host)
            else -> throw SshJoinError.Failed(address.host)
        }
    }

    /** The words after the header on the last line naming it; a login shell may print more. */
    internal fun answer(said: String): List<String> =
        said.lines().lastOrNull { it.startsWith(PhoneSSHCommand.header + " ") }?.split(' ')?.drop(1).orEmpty()

    internal sealed interface SignIn {
        class Key(val key: PhoneSshKey) : SignIn
        class Password(val password: ByteArray) : SignIn
    }

    /**
     * One SSH sign-in that runs one command and answers what it printed, within [answerMs] in all. A cancelled caller
     * closes the sign-in's socket, so a cancelled join sends nothing more.
     */
    internal suspend fun run(address: SshAddress, trusted: SshHostKey?, signIn: SignIn, command: String, answerMs: Long = ANSWER_MS): String =
        // session.timeout bounds each read only: JSch answers it with a keep-alive and waits again, so a command that
        // never ends would hold the sheet on Working; the whole run is bounded here instead.
        withTimeoutOrNull(answerMs) { signInAndRun(address, trusted, signIn, command, answerMs) } ?: throw SshJoinError.Failed(address.host)

    private suspend fun signInAndRun(address: SshAddress, trusted: SshHostKey?, signIn: SignIn, command: String, answerMs: Long): String = coroutineScope {
        val hosts = HostCheck(trusted)
        val asked = Asked()
        val session = JSch().apply {
            hostKeyRepository = hosts
            if (signIn is SignIn.Key) addIdentity(KeyIdentity(signIn.key), null)
        }.getSession(address.user, address.host, address.port)
        val socket = OwnSocket(CONNECT_MS)
        session.setSocketFactory(socket)
        // StrictHostKeyChecking yes: an unknown or changed key ends the sign-in before the phone signs in or sends
        // anything; the phone asks its person itself, by the key HostCheck saw.
        session.setConfig("StrictHostKeyChecking", "yes")
        session.setConfig("prefer_known_host_key_types", "yes")
        // Only the one way in each sign-in offers. With the key, a password the computer would take is asked of
        // Asked, which says no and remembers that it was offered; the phone never sends a password it was not given.
        session.setConfig("PreferredAuthentications", if (signIn is SignIn.Key) "publickey,password" else "password")
        session.setConfig("PubkeyAcceptedAlgorithms", PhoneSshKey.TYPE)
        session.setConfig("MaxAuthTries", "1")
        if (signIn is SignIn.Password) session.setPassword(signIn.password) else session.userInfo = asked
        session.timeout = answerMs.toInt()
        val work = async(Dispatchers.IO) {
            try {
                connect(session, address, hosts, asked, signIn)
                // A cancel that came while JSch was signing in still runs no command.
                ensureActive()
                exec(session, command, address)
            } finally {
                session.disconnect()
            }
        }
        try {
            work.await()
        } catch (error: CancellationException) {
            // Session.disconnect does nothing until JSch's connect has made its socket, so the socket is closed here:
            // a cancel at any moment ends the sign-in before a password or command goes out.
            socket.close()
            session.disconnect()
            throw error
        }
    }

    private fun connect(session: Session, address: SshAddress, hosts: HostCheck, asked: Asked, signIn: SignIn) {
        try {
            session.connect(CONNECT_MS)
        } catch (_: JSchUnknownHostKeyException) {
            throw hosts.seen?.let { SshJoinError.UnknownHost(it) } ?: SshJoinError.Failed(address.host)
        } catch (_: JSchChangedHostKeyException) {
            throw SshJoinError.HostChanged(address.host)
        } catch (error: JSchException) {
            val said = error.message.orEmpty()
            when {
                said.startsWith("Auth fail") || said.startsWith("Auth cancel") -> throw when (signIn) {
                    is SignIn.Password -> SshJoinError.WrongPassword(address.host)
                    is SignIn.Key -> SshJoinError.KeyRefused(address.host, password = asked.passwordOffered)
                }
                refused(error) -> throw SshJoinError.LoginOff(address.host)
                hosts.seen == null -> throw SshJoinError.NotReached(address.host)
                else -> throw SshJoinError.Failed(address.host)
            }
        }
    }

    /** Runs the one command and reads what it prints, at most 64 KiB; what it says on its errors is not read. */
    private fun exec(session: Session, command: String, address: SshAddress): String {
        val channel = session.openChannel("exec") as ChannelExec
        channel.setCommand(command)
        val input = channel.inputStream
        try {
            channel.connect(CONNECT_MS)
            val said = ByteArrayOutputStream()
            val buffer = ByteArray(8192)
            while (true) {
                val count = input.read(buffer)
                if (count < 0) break
                if (said.size() + count > MOST_SAID) throw SshJoinError.Failed(address.host)
                said.write(buffer, 0, count)
            }
            return said.toString(Charsets.UTF_8)
        } catch (error: SshJoinError) {
            throw error
        } catch (_: Exception) {
            throw SshJoinError.Failed(address.host)
        } finally {
            channel.disconnect()
        }
    }

    /** Every connection refused: nothing listens there for SSH. */
    private fun refused(error: Throwable): Boolean {
        var cause: Throwable? = error
        while (cause != null) {
            if (cause is ConnectException && cause.message.orEmpty().contains("refused", ignoreCase = true)) return true
            cause = cause.cause
        }
        return false
    }
}

/** The sign-in's one socket, which a cancel closes even while JSch is still making it or signing in on it. */
private class OwnSocket(private val connectMs: Int) : SocketFactory {
    private var socket: Socket? = null
    private var closed = false

    fun close() {
        val open = synchronized(this) { closed = true; socket }
        try { open?.close() } catch (_: IOException) {}
    }

    override fun createSocket(host: String, port: Int): Socket {
        val made = Socket()
        synchronized(this) {
            if (closed) throw IOException("The sign-in was cancelled")
            socket = made
        }
        made.connect(InetSocketAddress(host, port), connectMs)
        return made
    }

    override fun getInputStream(socket: Socket): InputStream = socket.getInputStream()
    override fun getOutputStream(socket: Socket): OutputStream = socket.getOutputStream()
}

/**
 * Answers the computer's key: the one this phone trusted goes on; any other is refused before the phone signs in or
 * sends anything, and the key seen is kept so the phone can show its fingerprint.
 */
private class HostCheck(private val trusted: SshHostKey?) : HostKeyRepository {
    @Volatile var seen: SshHostKey? = null

    override fun check(host: String?, key: ByteArray): Int {
        val shown = runCatching { SshHostKey.of(key) }.getOrNull()
        seen = shown
        return when {
            trusted == null || shown == null -> HostKeyRepository.NOT_INCLUDED
            trusted.blob.contentEquals(key) -> HostKeyRepository.OK
            else -> HostKeyRepository.CHANGED
        }
    }

    override fun add(hostkey: HostKey?, ui: UserInfo?) {}
    override fun remove(host: String?, type: String?) {}
    override fun remove(host: String?, type: String?, key: ByteArray?) {}
    override fun getKnownHostsRepositoryID(): String = "TrustedHomes"
    override fun getHostKey(): Array<HostKey> = known()

    /** The trusted key leads the key types the phone asks for, so a computer with several keys shows the same one. */
    override fun getHostKey(host: String?, type: String?): Array<HostKey> = known()

    private fun known(): Array<HostKey> =
        trusted?.let { arrayOf(HostKey("trusted", it.blob)) } ?: emptyArray()
}

/** Says no to every question JSch would put to a person, and notes that the computer offered a password. */
private class Asked : UserInfo {
    @Volatile var passwordOffered = false
    override fun getPassphrase(): String? = null
    override fun getPassword(): String? = null
    override fun promptPassword(message: String?): Boolean { passwordOffered = true; return false }
    override fun promptPassphrase(message: String?): Boolean = false
    override fun promptYesNo(message: String?): Boolean = false
    override fun showMessage(message: String?) {}
}

/** The phone's key as JSch signs with it: every signature is the signer's, made where the key lives. */
private class KeyIdentity(private val key: PhoneSshKey) : Identity {
    override fun setPassphrase(passphrase: ByteArray?): Boolean = true
    override fun getPublicKeyBlob(): ByteArray = key.blob
    override fun getSignature(data: ByteArray): ByteArray? = runCatching { key.sshSignature(data) }.getOrNull()
    override fun getSignature(data: ByteArray, alg: String?): ByteArray? = getSignature(data)
    override fun getAlgName(): String = PhoneSshKey.TYPE
    override fun getName(): String = "infinitary-phone"
    override fun isEncrypted(): Boolean = false
    override fun clear() {}
}

/** The few pieces of SSH's wire format the phone's key needs (RFC 4251 5). */
internal object SshWire {
    fun strings(vararg parts: ByteArray): ByteArray {
        val out = ByteArrayOutputStream()
        for (part in parts) { out.write(length(part.size)); out.write(part) }
        return out.toByteArray()
    }

    fun mpint(value: BigInteger): ByteArray {
        val bytes = if (value.signum() == 0) ByteArray(0) else value.toByteArray()
        return length(bytes.size) + bytes
    }

    fun readString(blob: ByteArray, at: Int): ByteArray {
        val size = ((blob[at].toInt() and 0xff) shl 24) or ((blob[at + 1].toInt() and 0xff) shl 16) or
            ((blob[at + 2].toInt() and 0xff) shl 8) or (blob[at + 3].toInt() and 0xff)
        require(size in 0..(blob.size - at - 4))
        return blob.copyOfRange(at + 4, at + 4 + size)
    }

    /** r and s from a DER `SEQUENCE { INTEGER r, INTEGER s }`, as Java's ECDSA signatures are written. */
    fun derToRs(der: ByteArray): Pair<BigInteger, BigInteger> {
        var at = 0
        fun byte(): Int = der[at++].toInt() and 0xff
        fun size(): Int {
            val first = byte()
            if (first < 0x80) return first
            var value = 0
            repeat(first and 0x7f) { value = (value shl 8) or byte() }
            return value
        }
        require(byte() == 0x30)
        size()
        fun integer(): BigInteger {
            require(byte() == 0x02)
            val length = size()
            val value = BigInteger(der.copyOfRange(at, at + length))
            at += length
            return value
        }
        return integer() to integer()
    }

    private fun length(size: Int) = byteArrayOf((size ushr 24).toByte(), (size ushr 16).toByte(), (size ushr 8).toByte(), size.toByte())
}
