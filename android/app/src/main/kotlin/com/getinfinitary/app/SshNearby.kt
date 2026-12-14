package com.getinfinitary.app

import android.content.Context
import android.net.ConnectivityManager
import android.net.NetworkCapabilities
import java.net.Inet4Address
import java.net.InetAddress
import java.net.InetSocketAddress
import java.net.Socket
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.Job
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.SharingStarted
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.flow.stateIn
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.Semaphore
import kotlinx.coroutines.sync.withPermit
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeoutOrNull

/** A computer on this network that takes a sign-in, announced with Remote Login on or answering the sweep. */
data class SshComputer(val name: String, val host: String, val port: Int, val swept: Boolean = false) {
    val id: String get() = "$host:$port"
}

/**
 * Join by its address lists the computers on this network with Remote Login on (`_ssh._tcp`), as the Mac's own By its
 * address list does, while its sheet shows the address fields. Only on the person's yes does it also try each address
 * on this phone's own private network for a sign-in banner. Like Nearby on the first screen, it says where to try, never
 * who to trust: the sign-in still asks about the computer's fingerprint.
 */
class SshNearby(private val context: Context, private val scope: CoroutineScope) {
    sealed interface Sweep {
        data object Idle : Sweep
        data class Sweeping(val addresses: Int) : Sweep
        data object Done : Sweep
        data object NoNetwork : Sweep
    }

    /** What a journey names in place of the network: one announced computer and the addresses a sweep tries. */
    class StandIn(val announced: List<SshComputer>, val sweep: List<Pair<String, Int>>)

    private val announcing = NearbyComputers(context, SERVICE, LIMIT)
    private val announced = MutableStateFlow<List<SshComputer>>(emptyList())
    private val answered = MutableStateFlow<List<SshComputer>>(emptyList())
    private val _sweep = MutableStateFlow<Sweep>(Sweep.Idle)
    val sweep: StateFlow<Sweep> = _sweep.asStateFlow()
    /** Whether the phone could not look; the person can still type an address. */
    val refused: StateFlow<Boolean> = announcing.refused
    private var sweeping: Job? = null
    private var listening: Job? = null

    /** Announced computers first, then each swept address no announcement already names. */
    val computers: StateFlow<List<SshComputer>> = combine(announced, answered) { shown, swept ->
        val hosts = shown.map { it.host }.toSet()
        shown + swept.filter { it.host !in hosts }
    }.stateIn(scope, SharingStarted.Eagerly, emptyList())

    fun start() {
        val standIn = standIn
        if (standIn != null) { announced.value = standIn.announced; return }
        announcing.start()
        listening?.cancel()
        listening = scope.launch {
            announcing.found.collect { found -> announced.value = found.map { SshComputer(it.name, it.host, it.port) } }
        }
    }

    fun stop() {
        announcing.stop()
        listening?.cancel(); listening = null
        sweeping?.cancel(); sweeping = null
        announced.value = emptyList(); answered.value = emptyList()
        _sweep.value = Sweep.Idle
    }

    /** The person said yes: try each address on this phone's own private network for a sign-in banner. */
    @OptIn(ExperimentalCoroutinesApi::class)
    fun sweepNetwork() {
        if (sweeping != null || _sweep.value == Sweep.Done) return
        val targets = standIn?.sweep ?: sweepAddresses(localNetworks()).map { it to 22 }
        if (targets.isEmpty()) { _sweep.value = Sweep.NoNetwork; return }
        _sweep.value = Sweep.Sweeping(targets.size)
        sweeping = scope.launch {
            // A few at a time, so the sweep stays a gentle one on someone's network.
            val gentle = Semaphore(AT_ONCE)
            val tries = targets.map { (host, port) ->
                launch {
                    val answers = gentle.withPermit { withContext(Dispatchers.IO) { answersSignIn(host, port) } }
                    if (answers) answered.value = (answered.value + SshComputer(host, host, port, swept = true)).sortedBy { it.host }
                }
            }
            tries.forEach { it.join() }
            sweeping = null
            _sweep.value = Sweep.Done
        }
    }

    /** Whether an address answers on its port with an SSH banner (`SSH-`) within a few seconds. */
    private suspend fun answersSignIn(host: String, port: Int): Boolean = withTimeoutOrNull(ANSWER_MS) {
        runCatching {
            Socket().use { socket ->
                socket.connect(InetSocketAddress(host, port), CONNECT_MS)
                socket.soTimeout = ANSWER_MS.toInt()
                val banner = ByteArray(4)
                var read = 0
                while (read < 4) {
                    val count = socket.getInputStream().read(banner, read, 4 - read)
                    if (count < 0) break
                    read += count
                }
                read == 4 && String(banner, Charsets.US_ASCII) == "SSH-"
            }
        }.getOrDefault(false)
    } ?: false

    /** The Wi-Fi and Ethernet networks this phone is on; cellular and VPN networks never take part in a sweep. */
    private fun localNetworks(): List<PhoneNetwork> {
        val connectivity = context.getSystemService(ConnectivityManager::class.java) ?: return emptyList()
        return runCatching {
            @Suppress("DEPRECATION") // allNetworks is the one call that lists every network on API 29, the app's minimum.
            connectivity.allNetworks.mapNotNull { network ->
                val kinds = connectivity.getNetworkCapabilities(network) ?: return@mapNotNull null
                val link = connectivity.getLinkProperties(network) ?: return@mapNotNull null
                val local = !kinds.hasTransport(NetworkCapabilities.TRANSPORT_VPN) &&
                    (kinds.hasTransport(NetworkCapabilities.TRANSPORT_WIFI) || kinds.hasTransport(NetworkCapabilities.TRANSPORT_ETHERNET))
                PhoneNetwork(local, link.linkAddresses.map { it.address to it.prefixLength })
            }
        }.getOrDefault(emptyList())
    }

    companion object {
        /** Set by a journey before the app starts; null on every phone a person holds. */
        @Volatile var standIn: StandIn? = null

        private const val SERVICE = "_ssh._tcp."
        private const val LIMIT = 32
        private const val AT_ONCE = 24
        private const val CONNECT_MS = 2_000
        private const val ANSWER_MS = 3_000L
    }
}

/** One network this phone is on: whether it is the phone's own Wi-Fi or Ethernet, and its addresses with prefix lengths. */
internal class PhoneNetwork(val local: Boolean, val addresses: List<Pair<InetAddress, Int>>)

/**
 * The addresses a sweep tries: the others on the first private IPv4 network (10/8, 172.16/12, 192.168/16) of a Wi-Fi or
 * Ethernet network, at most the 254 around the phone. A carrier often numbers its cellular network 10.x, so a private
 * address alone does not make a network the person's own, as the iPhone sweeps only its en interfaces.
 */
internal fun sweepAddresses(networks: List<PhoneNetwork>): List<String> {
    for (network in networks) {
        if (!network.local) continue
        for ((address, length) in network.addresses) {
            if (address !is Inet4Address) continue
            val own = address.address.fold(0L) { value, byte -> (value shl 8) or (byte.toLong() and 0xFF) }
            if (own shr 24 != 10L && own shr 20 != 0xAC1L && own shr 16 != 0xC0A8L) continue
            val prefix = length.coerceIn(24, 32)
            val mask = (0xFFFFFFFFL shl (32 - prefix)) and 0xFFFFFFFFL
            val start = own and mask
            val broadcast = start or (mask.inv() and 0xFFFFFFFFL)
            if (broadcast <= start + 1) continue
            return ((start + 1) until broadcast).filter { it != own }
                .map { "${it shr 24 and 0xFF}.${it shr 16 and 0xFF}.${it shr 8 and 0xFF}.${it and 0xFF}" }
        }
    }
    return emptyList()
}
