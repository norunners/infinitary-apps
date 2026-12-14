package com.getinfinitary.kit

import java.util.concurrent.atomic.AtomicLong
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.launch

/** Joining a computer by its address, one step at a time on its sheet (the iPhone's `AddressJoin`). */
data class AddressJoin(
    val address: SshAddress,
    val step: Step,
    val problem: String? = null,
    /** This attempt, apart from a later one at the same or another address: a sign-in's answer lands only on its own. */
    val attempt: Long,
) {
    sealed interface Step {
        /** Signing in and asking the computer for a link. */
        data object Working : Step
        /** First sight of the computer's key: the person says yes, or Not this one. */
        data class Trust(val key: SshHostKey) : Step
        /** The computer did not let the phone's key in; `password` says whether it takes one. */
        data class KeyRefused(val password: Boolean) : Step
        /** The join stopped; `problem` says why, and the person may try again. */
        data object Stopped : Step
    }
}

/** The two sign-ins a join by address makes, with the phone's own key; the app binds them to Keystore. */
interface AddressSignIn {
    suspend fun link(address: SshAddress, trusted: SshHostKey?): JoinLink
    suspend fun placeKey(address: SshAddress, trusted: SshHostKey?, password: ByteArray)
}

/** Where the computers' keys this phone said yes to are kept. */
interface TrustedHomesStore {
    fun read(): TrustedHomes
    fun keep(homes: TrustedHomes)
}

/**
 * The join by address's steps, as the sheet shows them. One sign-in runs at a time; only the attempt on the sheet acts
 * on its sign-in's answer, and a key is kept for an address only when its person said yes to the key that address's
 * own sign-in showed.
 */
class AddressJoinSteps(
    private val scope: CoroutineScope,
    private val signIn: AddressSignIn,
    private val homes: TrustedHomesStore,
    /** Joins with the link the computer answered; the link is never shown. */
    private val joined: (JoinLink) -> Unit,
) {
    private val shown = MutableStateFlow<AddressJoin?>(null)
    val join: StateFlow<AddressJoin?> = shown
    private var signingIn: Job? = null
    private val attempts = AtomicLong()

    /** Starts a join at the typed address; answers why when the address is not one. */
    fun start(text: String, port: String): String? {
        if (signingIn != null) return null
        val address = try { SshAddress.parse(text, port) } catch (error: SshJoinError) { shown.value = null; return error.message }
        shown.value = AddressJoin(address, AddressJoin.Step.Working, attempt = attempts.incrementAndGet())
        askForLink()
        return null
    }

    /** The person said this is their computer: keep the yes, then sign in. */
    fun trust() {
        val join = shown.value ?: return
        val step = join.step as? AddressJoin.Step.Trust ?: return
        try {
            homes.keep(homes.read().trusting(step.key, join.address))
        } catch (_: Exception) {
            shown.value = join.copy(problem = PhoneMessages.`phoneModelKeepFingerprintFailed`())
            return
        }
        askForLink()
    }

    /** Lets the phone's key in with the password, typed once and never kept, then signs in with the key. */
    fun sendPassword(password: String) {
        val join = shown.value ?: return
        if (join.step != AddressJoin.Step.KeyRefused(password = true) || signingIn != null || password.isEmpty()) return
        shown.value = join.copy(step = AddressJoin.Step.Working, problem = null)
        signingIn = scope.launch {
            val bytes = password.toByteArray(Charsets.UTF_8)
            try {
                signIn.placeKey(join.address, homes.read().key(join.address), bytes)
            } catch (error: Exception) {
                if (!asking(join)) return@launch
                shown.value = shown.value?.copy(step = AddressJoin.Step.KeyRefused(password = true), problem = error.message)
                return@launch
            } finally {
                bytes.fill(0)
            }
            if (!asking(join)) return@launch
            askForLink()
        }
    }

    fun tryAgain() { if (shown.value != null) askForLink() }

    fun cancel() {
        signingIn?.cancel()
        signingIn = null
        shown.value = null
    }

    private fun askForLink() {
        val join = shown.value ?: return
        if (signingIn != null) return
        shown.value = join.copy(step = AddressJoin.Step.Working, problem = null)
        signingIn = scope.launch {
            val link = try {
                signIn.link(join.address, homes.read().key(join.address))
            } catch (error: Exception) {
                if (!asking(join)) return@launch
                shown.value = shown.value?.copy(
                    step = when (error) {
                        is SshJoinError.UnknownHost -> AddressJoin.Step.Trust(error.key)
                        is SshJoinError.KeyRefused -> AddressJoin.Step.KeyRefused(error.password)
                        else -> AddressJoin.Step.Stopped
                    },
                    problem = if (error is SshJoinError.UnknownHost || error is SshJoinError.KeyRefused) null else error.message,
                )
                return@launch
            }
            if (!asking(join)) return@launch
            shown.value = null
            joined(link)
        }
    }

    /**
     * Whether `join` is still the attempt on the sheet. Its sign-in has answered, so the attempt asks no more. A
     * cancelled or replaced attempt's answer changes nothing, and leaves the next attempt's sign-in running.
     */
    private fun asking(join: AddressJoin): Boolean {
        if (shown.value?.attempt != join.attempt) return false
        signingIn = null
        return true
    }
}
