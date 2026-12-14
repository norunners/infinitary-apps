package com.getinfinitary.app

import android.app.KeyguardManager
import android.content.Context
import android.content.SharedPreferences
import android.content.pm.PackageManager
import android.os.Build
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyPermanentlyInvalidatedException
import android.security.keystore.KeyProperties
import android.security.keystore.StrongBoxUnavailableException
import android.security.keystore.UserNotAuthenticatedException
import androidx.biometric.AuthenticationRequest
import androidx.biometric.AuthenticationRequest.Biometric
import androidx.biometric.AuthenticationResult
import androidx.biometric.AuthenticationResultLauncher
import androidx.biometric.BiometricManager
import androidx.biometric.BiometricPrompt
import com.getinfinitary.kit.ApprovalKey
import com.getinfinitary.kit.ApprovalKeys
import com.getinfinitary.kit.PhoneError
import com.getinfinitary.kit.PhoneMessages
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import org.json.JSONObject
import java.security.KeyPairGenerator
import java.security.KeyStore
import java.security.PrivateKey
import java.security.Signature
import java.security.spec.ECGenParameterSpec
import java.util.Base64
import java.util.UUID

/**
 * The system's own question before each Secrets approval is signed: the fingerprint, face or screen lock prompt, shown in
 * the window on screen. The window registers its launcher as it is made, as androidx.biometric requires, and hands it
 * here; one question waits at a time.
 */
class ApprovalPrompt {
    private var launcher: AuthenticationResultLauncher? = null
    private var waiting: CompletableDeferred<AuthenticationResult>? = null

    fun attach(launcher: AuthenticationResultLauncher) { this.launcher = launcher }

    fun detach(launcher: AuthenticationResultLauncher) { if (this.launcher === launcher) this.launcher = null }

    fun answered(result: AuthenticationResult) { waiting?.complete(result); waiting = null }

    /**
     * Whether the person confirms it is them now, with a Class 3 fingerprint or face or the screen lock, bound to no key:
     * Android 10 offers the screen lock only beside a weaker fingerprint or face.
     */
    suspend fun confirm(title: String, reason: String): Boolean {
        val request = AuthenticationRequest.biometricRequest(title, Biometric.Fallback.DeviceCredential) {
            setMinStrength(if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) Biometric.Strength.Class3() else Biometric.Strength.Class2)
            setSubtitle(reason)
        }
        return ask(request) is AuthenticationResult.Success
    }

    /** Asks the person now; null when no window is on screen to ask in. */
    suspend fun ask(request: AuthenticationRequest): AuthenticationResult? = withContext(Dispatchers.Main) {
        val launcher = launcher ?: return@withContext null
        waiting?.cancel()
        val answer = CompletableDeferred<AuthenticationResult>().also { waiting = it }
        launcher.launch(request)
        answer.await()
    }
}

/**
 * This phone's Secrets approval key in Android Keystore (docs/android.md, "Secrets approvals"): a P-256 key kept for this
 * one purpose, in StrongBox where the phone has it, that signs only once the person confirms it now with a Class 3
 * fingerprint or face, or the screen lock, for each decision. Android 10 cannot tie the screen lock to one signature, so
 * there the key signs only within a few seconds of the screen lock's own question, asked for that decision. A phone with
 * no screen lock keeps none, and removing the screen lock makes Android drop the key, which a new one then replaces.
 *
 * Beside the key, its record names the device and the key's alias. One record and one key serve every computer.
 */
class KeystoreApprovalKeys(
    private val context: Context,
    private val prompt: ApprovalPrompt,
    private val saved: SharedPreferences = context.getSharedPreferences(PREFERENCES, Context.MODE_PRIVATE),
) : ApprovalKeys {
    private data class Record(val device: String, val alias: String) {
        fun text(): String = JSONObject().put("device", device).put("alias", alias).toString()
    }

    private val store by lazy { KeyStore.getInstance(STORE).apply { load(null) } }

    // Making a key, above all in StrongBox, and saving its record can take seconds, so the Keystore and the record are
    // worked off the main thread; each step stays synchronized so one key is made or read at a time.
    override suspend fun load(): ApprovalKey? = withContext(Dispatchers.IO) { loadKept() }

    override suspend fun create(): ApprovalKey = withContext(Dispatchers.IO) { createKey() }

    override suspend fun replace(damage: ApprovalKey.Damage): ApprovalKey = withContext(Dispatchers.IO) { replaceKey(damage) }

    @Synchronized
    private fun loadKept(): ApprovalKey? {
        val record = record() ?: return null
        val public = runCatching { store.getCertificate(record.alias)?.publicKey }.getOrElse { throw PhoneError.Refused(ApprovalKey.notKept) }
            ?: throw PhoneError.UnusableApproval
        return key(record, public.encoded)
    }

    @Synchronized
    private fun createKey(): ApprovalKey {
        val kept = record()
        return make(kept?.device ?: UUID.randomUUID().toString(), kept?.alias)
    }

    @Synchronized
    private fun replaceKey(damage: ApprovalKey.Damage): ApprovalKey {
        val raw = saved.getString(RECORD, null) ?: throw PhoneError.Refused(ApprovalKey.changed)
        if (ApprovalKey.Damage(raw.toByteArray(Charsets.UTF_8)) != damage) throw PhoneError.Refused(ApprovalKey.changed)
        return make(UUID.randomUUID().toString(), null)
    }

    override val confirmation: String
        get() = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R &&
            BiometricManager.from(context).canAuthenticate(BiometricManager.Authenticators.BIOMETRIC_STRONG) == BiometricManager.BIOMETRIC_SUCCESS
        ) PhoneMessages.`phoneApprovalConfirmAndroid`() else PhoneMessages.`phoneApprovalConfirmScreenLock`()

    /**
     * The kept record, or null only when this phone keeps none; bytes that do not decode are a damaged record, which
     * nothing here rewrites but `replace`.
     */
    private fun record(): Record? {
        val raw = saved.getString(RECORD, null) ?: return null
        return runCatching { JSONObject(raw).let { Record(it.getString("device"), it.getString("alias")) } }.getOrNull()?.takeIf { it.device.isNotEmpty() && it.alias.startsWith(ALIAS_PREFIX) }
            ?: throw PhoneError.DamagedApproval(ApprovalKey.Damage(raw.toByteArray(Charsets.UTF_8)))
    }

    /**
     * A new key under `device`, saved in place of the record before the old key goes, so a failure leaves the record as
     * it was.
     */
    private fun make(device: String, old: String?): ApprovalKey {
        if (!context.getSystemService(KeyguardManager::class.java).isDeviceSecure) throw PhoneError.Refused(ApprovalKey.unsupported)
        val alias = ALIAS_PREFIX + UUID.randomUUID()
        val strong = context.packageManager.hasSystemFeature(PackageManager.FEATURE_STRONGBOX_KEYSTORE)
        val pair = try {
            generate(alias, strong)
        } catch (_: StrongBoxUnavailableException) {
            // A phone can name StrongBox and still refuse a key there; the phone's trusted environment holds it instead.
            try { generate(alias, false) } catch (_: Exception) { throw PhoneError.Refused(ApprovalKey.unsupported) }
        } catch (_: Exception) {
            throw PhoneError.Refused(ApprovalKey.unsupported)
        }
        val record = Record(device, alias)
        if (!saved.edit().putString(RECORD, record.text()).commit()) {
            runCatching { store.deleteEntry(alias) }
            throw PhoneError.Refused(ApprovalKey.notKept)
        }
        old?.let { runCatching { store.deleteEntry(it) } }
        return key(record, pair.public.encoded)
    }

    private fun generate(alias: String, strongBox: Boolean) =
        KeyPairGenerator.getInstance(KeyProperties.KEY_ALGORITHM_EC, STORE).apply {
            initialize(KeyGenParameterSpec.Builder(alias, KeyProperties.PURPOSE_SIGN)
                .setAlgorithmParameterSpec(ECGenParameterSpec("secp256r1"))
                .setDigests(KeyProperties.DIGEST_SHA256)
                .setUserAuthenticationRequired(true)
                // A fingerprint or face added later still confirms the person; the key goes only with the screen lock.
                .setInvalidatedByBiometricEnrollment(false)
                .apply {
                    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
                        // Zero seconds: each signature needs its own confirmation, never an earlier one.
                        setUserAuthenticationParameters(0, KeyProperties.AUTH_BIOMETRIC_STRONG or KeyProperties.AUTH_DEVICE_CREDENTIAL)
                    } else {
                        @Suppress("DEPRECATION")
                        setUserAuthenticationValidityDurationSeconds(ANDROID_10_WINDOW_SECONDS)
                    }
                }
                .setIsStrongBoxBacked(strongBox)
                .build())
        }.generateKeyPair()

    private fun key(record: Record, spki: ByteArray) =
        ApprovalKey(record.device, Base64.getEncoder().encodeToString(spki)) { message, reason -> sign(record.alias, message, reason) }

    private suspend fun sign(alias: String, message: ByteArray, reason: String): ByteArray {
        val private = withContext(Dispatchers.IO) { store.getKey(alias, null) as? PrivateKey } ?: throw PhoneError.UnusableApproval
        val title = PhoneMessages.`phoneApprovalPromptTitle`()
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            val signature = try {
                Signature.getInstance(SIGNATURE).apply { initSign(private) }
            } catch (_: KeyPermanentlyInvalidatedException) {
                throw PhoneError.UnusableApproval
            }
            val request = AuthenticationRequest.biometricRequest(title, Biometric.Fallback.DeviceCredential) {
                setMinStrength(Biometric.Strength.Class3(BiometricPrompt.CryptoObject(signature)))
                setSubtitle(reason)
            }
            val confirmed = (prompt.ask(request) as? AuthenticationResult.Success)?.crypto?.signature
                ?: throw PhoneError.Refused(ApprovalKey.notConfirmed)
            return withContext(Dispatchers.IO) { confirmed.run { update(message); sign() } }
        }
        // Android 10 cannot bind the screen lock's answer to one signature, so the answer opens the key's short window;
        // a weak face Keystore does not trust leaves the key locked, which reads as not confirmed.
        if (!prompt.confirm(title, reason)) throw PhoneError.Refused(ApprovalKey.notConfirmed)
        return try {
            withContext(Dispatchers.IO) { Signature.getInstance(SIGNATURE).run { initSign(private); update(message); sign() } }
        } catch (_: KeyPermanentlyInvalidatedException) {
            throw PhoneError.UnusableApproval
        } catch (_: UserNotAuthenticatedException) {
            throw PhoneError.Refused(ApprovalKey.notConfirmed)
        }
    }

    private companion object {
        const val STORE = "AndroidKeyStore"
        const val PREFERENCES = "secrets-approval"
        const val RECORD = "record"
        const val ALIAS_PREFIX = "approval-"
        const val SIGNATURE = "SHA256withECDSA"
        const val ANDROID_10_WINDOW_SECONDS = 10
    }
}
