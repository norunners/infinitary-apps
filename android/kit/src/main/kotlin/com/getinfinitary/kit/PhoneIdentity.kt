package com.getinfinitary.kit

import java.math.BigInteger
import java.security.MessageDigest
import java.security.PrivateKey
import java.security.cert.X509Certificate
import java.security.interfaces.ECPublicKey
import java.util.Base64

/**
 * The phone's own key and certificate, which the computer pins at the join. On Android the key lives in Android
 * Keystore and never leaves it; the kit sees only a handle it can sign with.
 */
interface PhoneIdentity {
    val privateKey: PrivateKey
    val certificate: X509Certificate
}

object PhonePin {
    /** RFC 5480 id-ecPublicKey with prime256v1, the DER head of an uncompressed P-256 SubjectPublicKeyInfo. */
    private val spkiPrefix = byteArrayOf(
        0x30, 0x59, 0x30, 0x13, 0x06, 0x07, 0x2a, 0x86.toByte(), 0x48, 0xce.toByte(), 0x3d, 0x02, 0x01,
        0x06, 0x08, 0x2a, 0x86.toByte(), 0x48, 0xce.toByte(), 0x3d, 0x03, 0x01, 0x07, 0x03, 0x42, 0x00,
    )

    /** P-256's order, which tells the curve apart from any other 256-bit curve a certificate could name. */
    private val p256Order = BigInteger("FFFFFFFF00000000FFFFFFFFFFFFFFFFBCE6FAADA7179E84F3B9CAC2FC632551", 16)

    /**
     * The computer pins SHA-256 of the DER SubjectPublicKeyInfo, never the certificate or the raw point, as base64url
     * without padding. The info is rebuilt from the point so another encoding of the same key pins the same; a key on
     * any other curve has no pin.
     */
    fun of(certificate: X509Certificate): String? {
        val key = certificate.publicKey as? ECPublicKey ?: return null
        if (key.params.order != p256Order) return null
        val point = byteArrayOf(0x04) + fixed(key.w.affineX) + fixed(key.w.affineY)
        val digest = MessageDigest.getInstance("SHA-256").digest(spkiPrefix + point)
        return Base64.getUrlEncoder().withoutPadding().encodeToString(digest)
    }

    private fun fixed(value: BigInteger): ByteArray {
        val bytes = value.toByteArray().dropWhile { it == 0.toByte() }.toByteArray()
        require(bytes.size <= 32)
        return ByteArray(32 - bytes.size) + bytes
    }
}
