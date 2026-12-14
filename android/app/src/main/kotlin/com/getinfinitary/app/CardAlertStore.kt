package com.getinfinitary.app

import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import com.getinfinitary.kit.PhoneJson
import com.getinfinitary.kit.PhonePushHeld
import java.io.File
import java.security.KeyStore
import java.security.UnrecoverableKeyException
import javax.crypto.AEADBadTagException
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec

/**
 * What card alerts keep (`PhonePushHeld`): each kept computer's sealing key, the FCM token and the relay's grant, in
 * one file in the app's no-backup folder, sealed with AES-256-GCM under a key Android Keystore makes and never lets
 * out. Neither a backup nor a move to a new phone carries a sealing key along. The file is written whole and renamed
 * into place.
 */
class CardAlertStore(folder: File) {
    private val file = File(folder, "alerts.sealed")
    private val staged = File(folder, "alerts.sealed.new")

    /**
     * The kept record, or null when none is kept. A record the Keystore key no longer opens, such as after Android
     * cleared the app's keys, reads as none and is let go: each computer then gets a new key at its next welcome.
     * Any other failure throws, and the caller asks again later.
     */
    fun read(): PhonePushHeld? {
        if (!file.exists()) return null
        val bytes = file.readBytes()
        val key = existingKey()
        if (key == null || bytes.size <= NONCE) { file.delete(); return null }
        val plain = try {
            Cipher.getInstance(CIPHER).run {
                init(Cipher.DECRYPT_MODE, key, GCMParameterSpec(TAG_BITS, bytes, 0, NONCE))
                doFinal(bytes, NONCE, bytes.size - NONCE)
            }
        } catch (_: AEADBadTagException) {
            file.delete(); return null
        }
        return PhoneJson.format.decodeFromString(PhonePushHeld.serializer(), plain.decodeToString())
    }

    fun write(held: PhonePushHeld) {
        val cipher = Cipher.getInstance(CIPHER).apply { init(Cipher.ENCRYPT_MODE, key()) }
        val sealed = cipher.iv + cipher.doFinal(PhoneJson.format.encodeToString(PhonePushHeld.serializer(), held).encodeToByteArray())
        staged.writeBytes(sealed)
        if (!staged.renameTo(file)) error("The card alert record could not be saved")
    }

    private fun store(): KeyStore = KeyStore.getInstance(KeystoreKey.STORE).apply { load(null) }

    private fun existingKey(): SecretKey? = try {
        (store().getEntry(ALIAS, null) as? KeyStore.SecretKeyEntry)?.secretKey
    } catch (_: UnrecoverableKeyException) { null }

    private fun key(): SecretKey = existingKey() ?: KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, KeystoreKey.STORE).run {
        init(
            KeyGenParameterSpec.Builder(ALIAS, KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT)
                .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
                .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
                .setKeySize(256)
                .build(),
        )
        generateKey()
    }

    private companion object {
        const val ALIAS = "infinitary-card-alerts"
        const val CIPHER = "AES/GCM/NoPadding"
        /** Keystore picks each nonce itself: 12 bytes, written ahead of the sealed bytes. */
        const val NONCE = 12
        const val TAG_BITS = 128
    }
}
