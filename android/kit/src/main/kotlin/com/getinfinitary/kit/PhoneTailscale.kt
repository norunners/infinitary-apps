package com.getinfinitary.kit

import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import kotlinx.serialization.json.JsonObject
import java.io.File
import java.time.Instant

/** The loopback SOCKS5 port the phone's own Tailscale device serves onto the tailnet, with this start's password. */
data class PhoneTailscaleProxy(val host: String, val port: Int, val password: String)

/** How the phone's own Tailscale device stands (the iPhone kit's `PhoneTailscaleState`). */
sealed interface PhoneTailscaleState {
    data object Stopped : PhoneTailscaleState
    data object Starting : PhoneTailscaleState
    data class NeedsLogin(val url: String) : PhoneTailscaleState
    /** `keyExpiry` in milliseconds since 1970, when the tailnet set one. */
    data class Running(val ip: String?, val dnsName: String?, val keyExpiry: Long?) : PhoneTailscaleState
    data class KeyExpired(val url: String?) : PhoneTailscaleState
    /** This build or phone has no Tailscale library, such as a phone of an ABI the app carries none for. */
    data object Unavailable : PhoneTailscaleState
    data class Failed(val reason: String) : PhoneTailscaleState

    val isRunning: Boolean get() = this is Running
}

/** The Tailscale device the controller drives: the app's Go library, or a stand-in in tests and journeys. */
interface PhoneTailscaleBackend {
    suspend fun start(stateDir: File, hostname: String)
    suspend fun stop()
    suspend fun status(): PhoneTailscaleState
    suspend fun loopbackProxy(): PhoneTailscaleProxy
}

/** Where Tailscale in this app's on or off is kept; it is off until the person turns it on. */
interface PhoneTailscaleSetting {
    var enabled: Boolean
}

object PhoneTailscaleStore {
    const val SIGN_UP_URL = "https://login.tailscale.com/start"

    /** Names the phone's Tailscale device `infinitary-` and a DNS label made of the phone's own name. */
    fun deviceHostname(deviceName: String): String {
        val slug = StringBuilder()
        var lastDash = false
        for (char in deviceName.lowercase()) {
            if (char in 'a'..'z' || char in '0'..'9') {
                slug.append(char); lastDash = false
            } else if (slug.isNotEmpty() && !lastDash) {
                slug.append('-'); lastDash = true
            }
        }
        var label = slug.toString().trimEnd('-')
        val most = 63 - "infinitary-".length
        if (label.length > most) label = label.take(most).trimEnd('-')
        return if (label.isEmpty()) "infinitary-android" else "infinitary-$label"
    }

    /**
     * What the Go library's status says, as a state: its JSON has `state` (tsnet's BackendState, or `Closed` before a
     * start, or `Error`), `authURL`, `ip`, `dnsName` and `keyExpiry` (RFC 3339). An error is thrown, so a status that
     * fails three times in a row reads Failed.
     */
    fun state(json: String, now: Long): PhoneTailscaleState {
        val fields = runCatching { PhoneJson.parse(json) as? JsonObject }.getOrNull() ?: throw PhoneError.InvalidReply
        val authUrl = fields["authURL"].text?.takeIf { it.isNotEmpty() }
        val expiry = fields["keyExpiry"].text?.let { runCatching { Instant.parse(it).toEpochMilli() }.getOrNull() }
        val expired = expiry != null && expiry <= now
        return when (fields["state"].text) {
            "Closed" -> PhoneTailscaleState.Stopped
            "Error" -> throw PhoneError.Refused(fields["error"].text ?: PhoneMessages.`phoneTailscaleUnavailable`())
            "Running" -> if (expired) PhoneTailscaleState.KeyExpired(authUrl)
                else PhoneTailscaleState.Running(fields["ip"].text?.takeIf { it.isNotEmpty() }, fields["dnsName"].text, expiry)
            "NeedsLogin" -> when {
                expired -> PhoneTailscaleState.KeyExpired(authUrl)
                authUrl != null -> PhoneTailscaleState.NeedsLogin(authUrl)
                else -> PhoneTailscaleState.Starting
            }
            else -> PhoneTailscaleState.Starting
        }
    }
}

/**
 * When a dial round reaches the computer through the phone's own Tailscale device: the saved addresses are dialed
 * directly at once, and the computer's Tailscale addresses join the same round through the device `TAILSCALE_LEAD_MS`
 * later, so a direct address that answers in that time wins and an away-from-home dial still reaches Tailscale well
 * inside the round's limit. The next round starts with direct addresses again.
 */
object PhoneTailscaleRoutePolicy {
    const val TAILSCALE_LEAD_MS = 1_500L

    /** True for a Tailscale address: `100.64.0.0/10` or a MagicDNS `.ts.net` name. */
    fun isTailscaleAddress(address: String): Boolean {
        if (PhoneAddresses.isPrivate(address)) return true
        val host = JoinLink.host(address)?.lowercase()?.trimEnd('.') ?: return false
        return host.endsWith(".ts.net")
    }

    fun tailscaleAddresses(addresses: List<String>): List<String> =
        PhoneAddresses.preferred(addresses).filter(::isTailscaleAddress)
}

/**
 * A join through a link spends a one-use invitation, so its pairing request goes to one route once: once a direct route
 * answered the pinned preflight, the join is never tried again over Tailscale. Only a join no route answered tries the
 * link's Tailscale addresses through the device, or, while Tailscale in this app is off, asks to turn it on.
 */
object PhoneTailscaleJoin {
    sealed interface Outcome {
        data class Joined(val mac: JoinedMac) : Outcome
        data object NeedsTailscaleEnabled : Outcome
    }

    suspend fun pair(
        link: JoinLink,
        direct: suspend () -> JoinedMac,
        directPreflightAnswered: () -> Boolean,
        tailscaleEnabled: () -> Boolean,
        tailscaleProxy: suspend () -> PhoneTailscaleProxy?,
        tailscalePair: suspend (List<String>, PhoneTailscaleProxy) -> JoinedMac,
    ): Outcome {
        try {
            return Outcome.Joined(direct())
        } catch (error: PhoneError.Unavailable) {
            if (directPreflightAnswered()) throw error
            val routes = PhoneTailscaleRoutePolicy.tailscaleAddresses(link.routes)
            if (routes.isEmpty()) throw error
            tailscaleProxy()?.let { return Outcome.Joined(tailscalePair(routes, it)) }
            if (!tailscaleEnabled()) return Outcome.NeedsTailscaleEnabled
            throw error
        }
    }
}

/**
 * The phone's own Tailscale device, the iPhone's `PhoneTailscaleController`: it runs while the app is on screen and a
 * while after, as the connection does, and only while the person turned it on. Used on `scope`'s one thread.
 */
class PhoneTailscaleController(
    private val backend: PhoneTailscaleBackend,
    val hostname: String,
    private val setting: PhoneTailscaleSetting,
    private val stateDir: () -> File,
    private val scope: CoroutineScope,
    private val now: () -> Long = System::currentTimeMillis,
) {
    private val _enabled = MutableStateFlow(setting.enabled)
    val enabled: StateFlow<Boolean> = _enabled.asStateFlow()
    private val _state = MutableStateFlow<PhoneTailscaleState>(PhoneTailscaleState.Stopped)
    val state: StateFlow<PhoneTailscaleState> = _state.asStateFlow()
    /** Called when the device comes to run, such as after a sign-in. */
    var onReady: (() -> Unit)? = null
    /** Called with a new sign-in address. */
    var onNeedsLogin: ((String) -> Unit)? = null

    private var polling: Job? = null
    private var stopping: Job? = null
    private var running = false
    private var statusFailures = 0

    fun setEnabled(on: Boolean) {
        _enabled.value = on
        setting.enabled = on
        if (on) startIfNeeded() else stopNow()
    }

    fun activate() { if (_enabled.value) startIfNeeded() }

    fun deactivate() = stopNow()

    /** Starts the device again, so tsnet begins a new sign-in with a new address. */
    fun signInAgain() {
        if (!_enabled.value) return
        stopNow()
        startIfNeeded()
    }

    /**
     * The loopback proxy while Tailscale in this app is on and running. With `waitMs`, a device still starting is
     * waited for until it runs, fails or the time is up, so a round that began as the app came back still dials it.
     */
    suspend fun activeProxy(waitMs: Long = 0): PhoneTailscaleProxy? {
        if (!_enabled.value) return null
        if (!running) startIfNeeded()
        if (!_state.value.isRunning) refreshStatus()
        val deadline = System.nanoTime() / 1_000_000 + waitMs
        while (waitMs > 0 && _enabled.value && (_state.value == PhoneTailscaleState.Stopped || _state.value == PhoneTailscaleState.Starting) &&
            System.nanoTime() / 1_000_000 < deadline) {
            delay(100)
            refreshStatus()
        }
        if (!_enabled.value || !_state.value.isRunning) return null
        return runCatching { backend.loopbackProxy() }.getOrNull()
    }

    suspend fun refreshStatus() {
        if (!_enabled.value || !running) return
        val previous = _state.value
        // A start that fails here counts as a failed look, as on the iPhone: it runs from the polling loop and from
        // dial rounds, where nothing would catch it.
        val next = try {
            val read = backend.status()
            if (read == PhoneTailscaleState.Stopped && _enabled.value && running) {
                // A stop that finished after this start began closed the device: it is started again.
                backend.start(stateDir(), hostname)
                PhoneTailscaleState.Starting
            } else read
        } catch (error: Exception) {
            if (error is kotlinx.coroutines.CancellationException) throw error
            if (!_enabled.value || !running) return
            statusFailures += 1
            if (statusFailures >= 3) _state.value = PhoneTailscaleState.Failed(error.message ?: "")
            return
        }
        if (!_enabled.value || !running) return
        statusFailures = 0
        when (next) {
            PhoneTailscaleState.Unavailable -> { _state.value = next; running = false }
            else -> {
                _state.value = next
                if (next.isRunning && !previous.isRunning) onReady?.invoke()
                else if (next is PhoneTailscaleState.NeedsLogin && next != previous) onNeedsLogin?.invoke(next.url)
            }
        }
    }

    private fun startIfNeeded() {
        if (!_enabled.value || running) return
        running = true
        _state.value = PhoneTailscaleState.Starting
        polling?.cancel()
        val pendingStop = stopping
        polling = scope.launch {
            pendingStop?.join()
            if (!_enabled.value || !running) return@launch
            try {
                backend.start(stateDir(), hostname)
            } catch (error: Exception) {
                if (error is kotlinx.coroutines.CancellationException) throw error
                if (!_enabled.value || !running) return@launch
                _state.value = if (error is PhoneTailscaleUnavailable) PhoneTailscaleState.Unavailable
                    else PhoneTailscaleState.Failed(error.message ?: "")
                running = false
                return@launch
            }
            while (isActive && _enabled.value && running) {
                refreshStatus()
                delay(if (_state.value.isRunning) RUNNING_LOOK_MS else STARTING_LOOK_MS)
            }
        }
    }

    private fun stopNow() {
        polling?.cancel(); polling = null
        running = false
        _state.value = PhoneTailscaleState.Stopped
        val previous = stopping
        stopping = scope.launch {
            previous?.join()
            backend.stop()
        }
    }

    companion object {
        const val RUNNING_LOOK_MS = 30_000L
        const val STARTING_LOOK_MS = 500L
    }
}

/** The library could not be loaded on this phone, so Tailscale in this app is unavailable here. */
class PhoneTailscaleUnavailable : Exception("Tailscale in this app is unavailable on this phone")
