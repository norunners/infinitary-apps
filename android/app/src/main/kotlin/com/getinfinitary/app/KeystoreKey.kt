package com.getinfinitary.app

import android.content.Context
import android.content.pm.PackageManager
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import android.security.keystore.StrongBoxUnavailableException
import java.security.KeyPairGenerator
import java.security.KeyStore
import java.security.spec.ECGenParameterSpec

/**
 * A P-256 signing key made once in Android Keystore under [alias], in StrongBox where the phone has it, that signs there
 * and never leaves it. [spec] adds what the key's one use needs to Keystore's description of it.
 */
internal class KeystoreKey(
    private val context: Context,
    private val alias: String,
    private val spec: KeyGenParameterSpec.Builder.() -> KeyGenParameterSpec.Builder,
) {
    private val store by lazy { KeyStore.getInstance(STORE).apply { load(null) } }

    @Synchronized
    fun entry(): KeyStore.PrivateKeyEntry =
        store.getEntry(alias, null) as? KeyStore.PrivateKeyEntry ?: make().let { store.getEntry(alias, null) as KeyStore.PrivateKeyEntry }

    private fun make() {
        val strong = context.packageManager.hasSystemFeature(PackageManager.FEATURE_STRONGBOX_KEYSTORE)
        try {
            generate(strong)
        } catch (_: StrongBoxUnavailableException) {
            // A phone can name StrongBox and still refuse a key there; the phone's trusted environment holds it instead.
            generate(false)
        }
    }

    private fun generate(strongBox: Boolean) {
        val described = KeyGenParameterSpec.Builder(alias, KeyProperties.PURPOSE_SIGN)
            .setAlgorithmParameterSpec(ECGenParameterSpec("secp256r1"))
            .spec()
            .setIsStrongBoxBacked(strongBox)
            .build()
        KeyPairGenerator.getInstance(KeyProperties.KEY_ALGORITHM_EC, STORE).apply { initialize(described) }.generateKeyPair()
    }

    internal companion object {
        const val STORE = "AndroidKeyStore"
    }
}
