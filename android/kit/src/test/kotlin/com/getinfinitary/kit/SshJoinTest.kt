package com.getinfinitary.kit

import java.security.KeyPair
import java.security.KeyPairGenerator
import java.security.PublicKey
import java.security.Signature
import java.security.interfaces.ECPublicKey
import java.security.spec.ECGenParameterSpec
import java.util.Collections
import java.util.concurrent.CountDownLatch
import kotlinx.coroutines.runBlocking
import org.apache.sshd.common.config.keys.KeyUtils
import org.apache.sshd.common.config.keys.PublicKeyEntry
import org.apache.sshd.common.keyprovider.KeyPairProvider
import org.apache.sshd.server.SshServer
import org.apache.sshd.server.auth.password.PasswordAuthenticator
import org.apache.sshd.server.auth.pubkey.PublickeyAuthenticator
import org.apache.sshd.server.command.AbstractCommandSupport
import org.apache.sshd.server.command.CommandFactory
import org.junit.Assert.assertEquals
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * The phone asks once about a computer's key, signs in with its own key first, lets that key in with a password typed
 * once, and says each refusal in plain words (the iPhone kit's `SSHJoinTests`, from the approved plan to join a
 * computer by its address). The computer here is an SSH server in this test that answers the fixed commands as the
 * computer's door does; the address journey signs in to OpenSSH itself.
 */
class SshJoinTest {
    private val link = "infinitary://join?as=mac&at=studio.local:47623&also=192.168.1.20:47623" +
        "&key=" + "k".repeat(43) + "&code=" + "c".repeat(43)

    @Test fun readsTheAddressItsPersonTyped() {
        assertEquals(SshAddress.parse("kun@studio", "22"), SshAddress.parse("  kun@studio ", ""))
        assertEquals("[fd00::20]:2222", SshAddress.parse("kun@[fd00::20]", "2222").trustName)
        for (text in listOf("studio", "kun@", "@studio", "kun@studio@x", "-oProxyCommand=x@studio", "kun@studio;rm")) {
            assertThrows(text, SshJoinError.Address::class.java) { SshAddress.parse(text) }
        }
        for (port in listOf("0", "65536", "ssh")) {
            assertThrows(port, SshJoinError.Port::class.java) { SshAddress.parse("kun@studio", port) }
        }
    }

    @Test fun asksOnceAboutTheComputersKeyAndStopsOnAnother() = runBlocking {
        Home.start().use { home ->
            val phone = phoneKey()
            home.letIn(phone)
            // First sight: nothing is signed in or run until the person says yes.
            val seen = assertThrows(SshJoinError.UnknownHost::class.java) { runBlocking { SshJoin.link(home.address, null, phone) } }.key
            assertEquals(home.key, seen)
            assertEquals(home.fingerprint, seen.fingerprint)
            assertEquals(emptyList<String>(), home.commands)
            val other = SshHostKey(PublicKeyEntry.toString(ecPair().public))
            assertEquals(SshJoinError.HostChanged("127.0.0.1"),
                assertThrows(SshJoinError.HostChanged::class.java) { runBlocking { SshJoin.link(home.address, other, phone) } })
            assertEquals(emptyList<String>(), home.commands)
        }
    }

    @Test fun joinsWithTheLinkTheComputerAnswersTypedAddressFirst() = runBlocking {
        Home.start(answer = "Last login: today\ninfinitary-phone-link 1 link $link\n").use { home ->
            val phone = phoneKey()
            home.letIn(phone)
            val joined = SshJoin.link(home.address, home.key, phone)
            assertEquals(listOf(PhoneSSHCommand.link), home.commands)
            assertEquals("c".repeat(43), joined.code)
            assertEquals(listOf("127.0.0.1:47623", "studio.local:47623", "192.168.1.20:47623"), joined.routes)
        }
    }

    @Test fun saysEachThingTheComputerFound() = runBlocking {
        val phone = phoneKey()
        for ((answer, refusal) in listOf(
            "infinitary-phone-link 1 none not-open" to SshJoinError.NotOpen("127.0.0.1"),
            "infinitary-phone-link 1 none too-old" to SshJoinError.TooOld("127.0.0.1"),
            "infinitary-phone-link 1 none no-curl" to SshJoinError.NoCurl("127.0.0.1"),
            "infinitary-phone-link 1 none refused" to SshJoinError.NoLink("127.0.0.1"),
            "infinitary-phone-link 2 link $link" to SshJoinError.PhoneTooOld("127.0.0.1"),
            "zsh: command not found" to SshJoinError.TooOld("127.0.0.1"),
        )) {
            Home.start(answer = answer + "\n").use { home ->
                home.letIn(phone)
                val thrown = assertThrows(answer, SshJoinError::class.java) { runBlocking { SshJoin.link(home.address, home.key, phone) } }
                assertEquals(answer, refusal, thrown)
            }
        }
    }

    @Test fun letsItsKeyInWithThePasswordOnce() = runBlocking {
        Home.start(password = "right horse", answer = PhoneSSHCommand.placed + "\n").use { home ->
            val phone = phoneKey()
            assertEquals(SshJoinError.KeyRefused("127.0.0.1", password = true),
                assertThrows(SshJoinError::class.java) { runBlocking { SshJoin.link(home.address, home.key, phone) } })
            val wrong = "wrong".toByteArray()
            assertEquals(SshJoinError.WrongPassword("127.0.0.1"),
                assertThrows(SshJoinError::class.java) { runBlocking { SshJoin.placeKey(home.address, home.key, phone, wrong) } })
            assertEquals(emptyList<String>(), home.commands)
            SshJoin.placeKey(home.address, home.key, phone, "right horse".toByteArray())
            assertEquals(listOf(PhoneSSHCommand.placeKey + " '" + phone.line + "'"), home.commands)
            assertTrue(phone.line, phone.line.startsWith("ecdsa-sha2-nistp256 "))
            assertTrue(phone.line, phone.line.endsWith(" infinitary-phone"))
        }
    }

    @Test fun signsInWithTheKeyThePasswordLetIn() = runBlocking {
        Home.start(password = "right horse", answer = "infinitary-phone-link 1 link $link\n").use { home ->
            val phone = phoneKey()
            home.placesKeys = true
            SshJoin.placeKey(home.address, home.key, phone, "right horse".toByteArray())
            // The server now holds the line placeKey sent; the key itself signs in, with no password.
            assertEquals("c".repeat(43), SshJoin.link(home.address, home.key, phone).code)
        }
    }

    @Test fun saysWhenTheComputerTakesNoPassword() = runBlocking {
        Home.start().use { home ->
            assertEquals(SshJoinError.KeyRefused("127.0.0.1", password = false),
                assertThrows(SshJoinError::class.java) { runBlocking { SshJoin.link(home.address, home.key, phoneKey()) } })
        }
    }

    @Test fun saysRemoteLoginIsOffWhenNothingListens() = runBlocking {
        val address = Home.start().use { it.address }
        assertEquals(SshJoinError.LoginOff("127.0.0.1"),
            assertThrows(SshJoinError::class.java) { runBlocking { SshJoin.link(address, null, phoneKey()) } })
    }

    @Test(timeout = 30_000) fun letsGoOfAComputerWhoseCommandNeverEnds() = runBlocking {
        Home.start().use { home ->
            val phone = phoneKey()
            home.letIn(phone)
            home.holds = true
            // The server keeps the sign-in alive, so only the whole run's bound ends it; the iPhone's is 60 seconds.
            assertEquals(SshJoinError.Failed("127.0.0.1"),
                assertThrows(SshJoinError::class.java) {
                    runBlocking { SshJoin.run(home.address, home.key, SshJoin.SignIn.Key(phone), PhoneSSHCommand.link, answerMs = 3_000) }
                })
            assertEquals(listOf(PhoneSSHCommand.link), home.commands)
        }
    }

    @Test fun keepsTheFirstKeyForAnAddress() {
        val address = SshAddress.parse("kun@studio")
        val first = SshHostKey(PublicKeyEntry.toString(ecPair().public))
        val second = SshHostKey(PublicKeyEntry.toString(ecPair().public))
        val homes = TrustedHomes().trusting(first, address).trusting(second, address)
        assertEquals(first, homes.key(address))
        assertEquals(second, homes.trusting(second, SshAddress.parse("kun@studio", "2222")).key(SshAddress.parse("kun@studio", "2222")))
    }

    private fun ecPair(): KeyPair = KeyPairGenerator.getInstance("EC").apply { initialize(ECGenParameterSpec("secp256r1")) }.generateKeyPair()

    /** The phone's key as a software key: the app signs the same way in Keystore. */
    private fun phoneKey(): PhoneSshKey {
        val pair = ecPair()
        return PhoneSshKey(object : PhoneSshSigner {
            override val publicKey = pair.public as ECPublicKey
            override fun sign(data: ByteArray): ByteArray =
                Signature.getInstance("SHA256withECDSA").apply { initSign(pair.private); update(data) }.sign()
        })
    }
}

/** A computer's SSH server: its own key, the keys it lets in, at most one password, and what each command prints. */
private class Home private constructor(private val server: SshServer, val key: SshHostKey, private val keys: MutableList<PublicKey>) : AutoCloseable {
    val address = SshAddress.parse("kun@127.0.0.1", server.port.toString())
    val commands: MutableList<String> = Collections.synchronizedList(mutableListOf())
    /** Takes the line placeKey sends as a key it lets in, as the fixed command does to `authorized_keys`. */
    @Volatile var placesKeys = false
    /** Runs each command without ever ending it, until the server stops. */
    @Volatile var holds = false
    private val stopped = CountDownLatch(1)

    /** As `ssh-keygen -l` derives it: SHA-256 of the key's bytes, unpadded base64. */
    val fingerprint: String = KeyUtils.getFingerPrint(PublicKeyEntry.parsePublicKeyEntry(key.line).resolvePublicKey(null, null, null))

    fun letIn(phone: PhoneSshKey) { keys += phone.signer.publicKey }

    override fun close() { stopped.countDown(); server.stop(true) }

    companion object {
        fun start(password: String? = null, answer: String = ""): Home {
            val hostPair = KeyPairGenerator.getInstance("EC").apply { initialize(ECGenParameterSpec("secp256r1")) }.generateKeyPair()
            val keys: MutableList<PublicKey> = Collections.synchronizedList(mutableListOf())
            val server = SshServer.setUpDefaultServer()
            lateinit var home: Home
            server.host = "127.0.0.1"
            server.port = 0
            server.keyPairProvider = KeyPairProvider.wrap(hostPair)
            server.publickeyAuthenticator = PublickeyAuthenticator { _, offered, _ -> keys.any { KeyUtils.compareKeys(it, offered) } }
            if (password != null) server.passwordAuthenticator = PasswordAuthenticator { _, typed, _ -> typed == password }
            server.commandFactory = CommandFactory { _, command ->
                object : AbstractCommandSupport(command, null) {
                    override fun run() {
                        home.commands += command
                        if (home.holds) { home.stopped.await(); return }
                        var said = answer
                        if (home.placesKeys && command.startsWith(PhoneSSHCommand.placeKey + " '")) {
                            val line = command.removePrefix(PhoneSSHCommand.placeKey + " '").removeSuffix("'")
                            keys += PublicKeyEntry.parsePublicKeyEntry(line).resolvePublicKey(null, null, null)
                            said = PhoneSSHCommand.placed + "\n"
                        }
                        outputStream.write(said.toByteArray())
                        outputStream.flush()
                        onExit(0)
                    }
                }
            }
            server.start()
            home = Home(server, SshHostKey(PublicKeyEntry.toString(hostPair.public)), keys)
            return home
        }
    }
}
