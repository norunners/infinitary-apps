package com.getinfinitary.kit

import java.security.MessageDigest
import java.util.Base64

/**
 * This phone's Secrets approval capability (docs/secrets.md, "Remote decisions"), the iPhone's `ApprovalKey`: a P-256 key
 * kept for this one purpose, never the pairing identity. On a phone Android Keystore holds it and signs only once the
 * person confirms it now, for each decision; the app owns that store (`approvalKeys` in the app). One key serves every
 * computer this phone joined, and each computer enrolls it on its own.
 */
class ApprovalKey(
    /** The phone's own name for this capability, kept beside the key; a new key keeps it, so a computer enrolls the same device at its next generation. */
    val device: String,
    /** SPKI DER, base64: what a computer enrolls and checks each decision against. */
    val publicKey: String,
    private val signer: Signer,
) {
    /** Signs one decision's exact bytes once the person confirms it now; `reason` is what the system's question names. */
    fun interface Signer {
        suspend fun sign(message: ByteArray, reason: String): ByteArray
    }

    /** The decision's signature, ECDSA P-256 over SHA-256, DER, in base64. Throws when the person did not confirm. */
    suspend fun sign(message: String, reason: String): String =
        Base64.getEncoder().encodeToString(signer.sign(message.toByteArray(Charsets.UTF_8), reason))

    /** The eight digits the person compares with the computer's card before it enrolls this key. */
    val code: String get() = code(publicKey) ?: ""

    /**
     * A kept record the phone reads but cannot use, named by the SHA-256 of its bytes, so that only the record the person
     * was told about is replaced.
     */
    class Damage(record: ByteArray) {
        val digest: String = MessageDigest.getInstance("SHA-256").digest(record).joinToString("") { "%02x".format(it) }
        override fun equals(other: Any?) = other is Damage && other.digest == digest
        override fun hashCode() = digest.hashCode()
    }

    companion object {
        /**
         * SHA-256 of the SPKI, its first four bytes as one big-endian number, modulo 10^8, written `1234 5678`: the home's
         * `approvalCode`.
         */
        fun code(publicKey: String): String? {
            val spki = runCatching { Base64.getDecoder().decode(publicKey) }.getOrNull() ?: return null
            val digest = MessageDigest.getInstance("SHA-256").digest(spki)
            val value = ((digest[0].toLong() and 0xff) shl 24 or ((digest[1].toLong() and 0xff) shl 16) or
                ((digest[2].toLong() and 0xff) shl 8) or (digest[3].toLong() and 0xff)) % 100_000_000
            val digits = "%08d".format(value)
            return "${digits.take(4)} ${digits.takeLast(4)}"
        }

        val unsupported: String get() = PhoneMessages.`phoneApprovalUnsupportedAndroid`()
        val notConfirmed: String get() = PhoneMessages.`phoneApprovalNotConfirmed`()
        val notKept: String get() = PhoneMessages.`phoneApprovalNotKept`()
        val changed: String get() = PhoneMessages.`phoneApprovalChanged`()
    }
}

/**
 * Where the approval key lives: the app's Android Keystore and its record beside it, or a test's stand-in. A store it
 * cannot read now throws, never answers that it keeps none.
 */
interface ApprovalKeys {
    /** The kept key, or null only when this phone keeps no record; a record it cannot use throws `PhoneError.DamagedApproval`. */
    suspend fun load(): ApprovalKey?

    /** A new key, replacing any key this phone kept, under the same device name; a damaged record is refused. */
    suspend fun create(): ApprovalKey

    /** Set up approvals again: a new key under a new device name in place of exactly this damaged record. */
    suspend fun replace(damage: ApprovalKey.Damage): ApprovalKey

    /** What confirms each Allow on this phone, in the words its Settings use. */
    val confirmation: String
}
