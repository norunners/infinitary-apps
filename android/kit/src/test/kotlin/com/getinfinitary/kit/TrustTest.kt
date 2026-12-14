package com.getinfinitary.kit

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertThrows
import org.junit.Test
import java.io.ByteArrayInputStream
import java.io.File
import java.security.KeyPairGenerator
import java.security.cert.CertificateFactory
import java.security.cert.X509Certificate
import java.security.spec.ECGenParameterSpec
import java.util.Base64
import okhttp3.tls.HeldCertificate

/** A join trusts the computer's link and the pin of its key, never an untrusted address or certificate envelope (iPhone's `TrustTests`). */
class TrustTest {
    private val home = PhoneJson.parse(File(System.getProperty("infinitary.iosFixtures"), "home.json").readText())
    private val link = home["link"].text!!
    private val pin = home["pin"].text!!

    @Test fun readsTheComputersLinkAndPin() {
        val joined = JoinLink.parse(link)
        assertEquals(listOf("test-mac.local:47623", "192.168.1.20:47623", "[fd00::20]:47623"), joined.addresses)
        assertEquals(pin, joined.pin)
        val certificate = CertificateFactory.getInstance("X.509")
            .generateCertificate(ByteArrayInputStream(Base64.getDecoder().decode(home["certificate"].text!!))) as X509Certificate
        assertEquals(pin, PhonePin.of(certificate))
        assertEquals("https://test-mac.local:47623/pair", JoinLink.url(joined.addresses[0], PhoneContract.pairPath))
    }

    @Test fun refusesAmbiguousAndNonDirectLinks() {
        for (text in listOf(link + "&code=another", "$link&unknown=x", "$link#fragment", link.replace("infinitary://", "https://"))) {
            assertThrows(text, PhoneError.DamagedLink::class.java) { JoinLink.parse(text) }
        }
        for (text in listOf(link.replace("as=mac", "as=work"), "$link&via=ssh")) {
            assertThrows(text, PhoneError.UnsupportedLink::class.java) { JoinLink.parse(text) }
        }
        for (address in listOf("test-mac.local:0", "test-mac.local:65536", "user@test-mac.local:47623",
            "test-mac.local:47623/other", "test-mac.local:47623?query=x", "[::1]:47623#fragment")) {
            assertThrows(address, PhoneError.DamagedLink::class.java) { JoinLink.url(address, PhoneContract.pairPath) }
        }
    }

    @Test fun thePinFollowsThePublicKeyNotTheCertificate() {
        val keys = KeyPairGenerator.getInstance("EC").apply { initialize(ECGenParameterSpec("secp256r1")) }.generateKeyPair()
        val first = HeldCertificate.Builder().keyPair(keys).commonName("first").build().certificate
        val renewed = HeldCertificate.Builder().keyPair(keys).commonName("renewed").build().certificate
        val other = HeldCertificate.Builder().ecdsa256().build().certificate
        assertEquals(PhonePin.of(first), PhonePin.of(renewed))
        assertNotEquals(PhonePin.of(first), PhonePin.of(other))
        // An RSA key is never a computer's pin.
        assertEquals(null, PhonePin.of(HeldCertificate.Builder().rsa2048().build().certificate))
    }

    @Test fun aPrivateRoutesPreferenceSurvivesASavedRecord() {
        val local = "test-mac.local:47623"
        val ip = "192.168.1.20:47623"
        val privateIp = "100.101.7.3:47623"
        val preferred = PhoneAddresses.preferred(listOf(local, ip, privateIp, local))
        assertEquals(listOf(privateIp, local, ip), preferred)
        val record = JoinedMac(preferred, "a".repeat(43), "phone", "Test Mac")
        val restored = PhoneJson.format.decodeFromString(JoinedMac.serializer(), PhoneJson.format.encodeToString(JoinedMac.serializer(), record))
        assertEquals(listOf(privateIp, local, ip), PhoneAddresses.preferred(listOf(local) + restored.addresses))
        assertEquals(listOf(privateIp, "100.64.example:47623", "100.128.1.2:47623"),
            PhoneAddresses.preferred(listOf("bad/address", "100.64.example:47623", "100.128.1.2:47623", privateIp)))
    }
}
