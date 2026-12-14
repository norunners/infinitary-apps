package com.getinfinitary.app

import android.content.Context
import android.security.keystore.KeyProperties
import com.getinfinitary.kit.PhoneError
import com.getinfinitary.kit.PhoneMessages
import com.getinfinitary.kit.PhoneSshKey
import com.getinfinitary.kit.PhoneSshSigner
import java.security.Signature
import java.security.interfaces.ECPublicKey

/**
 * The phone's own SSH key, which a computer lets in for a join by its address (docs/android.md, "Joining by its
 * address"): a P-256 key made once in Android Keystore, in StrongBox where the phone has it, that signs there and never
 * leaves it. It is apart from the key a computer pins, so letting it into an account there grants nothing else.
 */
class PhoneSshKeys(context: Context) : PhoneSshSigner {
    private val stored = KeystoreKey(context, ALIAS) {
        // ecdsa-sha2-nistp256 signs SHA-256 of what SSH hands it (RFC 5656 6.2.1).
        setDigests(KeyProperties.DIGEST_SHA256)
    }

    override val publicKey: ECPublicKey get() = stored.entry().certificate.publicKey as ECPublicKey

    override fun sign(data: ByteArray): ByteArray =
        Signature.getInstance("SHA256withECDSA").apply { initSign(stored.entry().privateKey); update(data) }.sign()

    /** The key as SSH names it; a phone whose Keystore cannot make or read it says so in the sheet's words. */
    fun key(): PhoneSshKey = try {
        stored.entry()
        PhoneSshKey(this)
    } catch (_: Exception) {
        throw PhoneError.Refused(PhoneMessages.`phoneSSHKeyStorageFailed`())
    }

    private companion object {
        const val ALIAS = "infinitary-phone-ssh"
    }
}
