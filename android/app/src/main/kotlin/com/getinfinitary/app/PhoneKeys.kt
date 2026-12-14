package com.getinfinitary.app

import android.content.Context
import android.security.keystore.KeyProperties
import com.getinfinitary.kit.PhoneIdentity
import java.math.BigInteger
import java.security.PrivateKey
import java.security.cert.X509Certificate
import java.util.Date
import javax.security.auth.x500.X500Principal

/**
 * The phone's own P-256 key, which the computer pins when the phone joins: made once in Android Keystore, in StrongBox
 * where the phone has it, and never leaving it. Keystore signs the key's own self-signed certificate, which the phone
 * presents over TLS; the computer trusts the key, not the certificate's name or dates.
 */
class PhoneKeys(context: Context) : PhoneIdentity {
    private val key = KeystoreKey(context, ALIAS) {
        // TLS 1.3 signs a hash Android's TLS stack has already taken, so the key also signs with no digest of its own.
        setDigests(KeyProperties.DIGEST_NONE, KeyProperties.DIGEST_SHA256)
            .setCertificateSubject(X500Principal("CN=Infinitary phone"))
            .setCertificateSerialNumber(BigInteger.ONE)
            .setCertificateNotBefore(Date(0))
            .setCertificateNotAfter(Date(4_102_444_800_000))
    }

    override val privateKey: PrivateKey get() = key.entry().privateKey
    override val certificate: X509Certificate get() = key.entry().certificate as X509Certificate

    internal companion object {
        const val ALIAS = "infinitary-phone"
    }
}
