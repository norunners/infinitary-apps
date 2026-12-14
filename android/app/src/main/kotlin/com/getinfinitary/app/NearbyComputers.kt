package com.getinfinitary.app

import android.content.Context
import android.net.nsd.NsdManager
import android.net.nsd.NsdServiceInfo
import java.net.Inet6Address
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow

/** A computer announcing Infinitary on this network: the name it announces and the address it answers at. */
data class NearbyComputer(val name: String, val address: String, val port: Int = 0) {
    /** The host part of the address, brackets kept off an IPv6 address. */
    val host: String get() = address.substringBeforeLast(':').removePrefix("[").removeSuffix("]")
}

/**
 * Computers that announce Infinitary (`_infinitary._tcp`) on this network, found through Android's network service
 * discovery while the joining screen shows. An announcement says where to try, never who to trust: picking one opens the
 * scanner, and only the pin in the computer's code says which computer answered.
 */
class NearbyComputers(context: Context, private val service: String = SERVICE, private val limit: Int = LIMIT) {
    private val nsd = context.getSystemService(NsdManager::class.java)
    private val _found = MutableStateFlow<List<NearbyComputer>>(emptyList())
    val found: StateFlow<List<NearbyComputer>> = _found.asStateFlow()
    private val _refused = MutableStateFlow(false)
    val refused: StateFlow<Boolean> = _refused.asStateFlow()
    private var listener: NsdManager.DiscoveryListener? = null
    private var seen = 0
    // Android before 14 resolves one service at a time and refuses a second resolve while one runs, so found services
    // wait their turn here and every computer on the network is listed.
    private val waiting = ArrayDeque<NsdServiceInfo>()
    private var resolving = false

    fun start() {
        if (listener != null) return
        seen = 0
        synchronized(this) { waiting.clear(); resolving = false }
        val next = object : NsdManager.DiscoveryListener {
            override fun onDiscoveryStarted(serviceType: String) { _refused.value = false }
            override fun onDiscoveryStopped(serviceType: String) {}
            override fun onStartDiscoveryFailed(serviceType: String, errorCode: Int) { _refused.value = true; listener = null }
            override fun onStopDiscoveryFailed(serviceType: String, errorCode: Int) {}
            override fun onServiceFound(info: NsdServiceInfo) {
                // A network that announces without end never grows the list past what the iPhone keeps.
                if (listener !== this || seen >= limit) return
                seen += 1
                synchronized(this@NearbyComputers) { waiting.addLast(info) }
                resolveNext(this)
            }
            override fun onServiceLost(info: NsdServiceInfo) {
                _found.value = _found.value.filter { it.name != info.serviceName }
            }
        }
        listener = next
        runCatching { nsd.discoverServices(service, NsdManager.PROTOCOL_DNS_SD, next) }.onFailure { _refused.value = true; listener = null }
    }

    @Synchronized private fun resolveNext(owner: NsdManager.DiscoveryListener) {
        if (resolving || listener !== owner) return
        val info = waiting.removeFirstOrNull() ?: return
        resolving = true
        @Suppress("DEPRECATION")
        runCatching { nsd.resolveService(info, resolver(owner)) }.onFailure { resolved(owner) }
    }

    @Synchronized private fun resolved(owner: NsdManager.DiscoveryListener) { resolving = false; resolveNext(owner) }

    @Suppress("DEPRECATION")
    private fun resolver(owner: NsdManager.DiscoveryListener) = object : NsdManager.ResolveListener {
        override fun onResolveFailed(info: NsdServiceInfo, errorCode: Int) = resolved(owner)
        override fun onServiceResolved(info: NsdServiceInfo) {
            resolved(owner)
            val host = info.host ?: return
            val name = info.serviceName
            if (listener !== owner || name.isEmpty() || name.length > 64 || info.port !in 1..65535) return
            val address = if (host is Inet6Address) "[${host.hostAddress?.substringBefore('%')}]:${info.port}" else "${host.hostAddress}:${info.port}"
            _found.value = (_found.value.filter { it.name != name } + NearbyComputer(name, address, info.port)).sortedBy { it.name }
        }
    }

    fun stop() {
        val current = listener ?: return
        listener = null
        runCatching { nsd.stopServiceDiscovery(current) }
        _found.value = emptyList()
    }

    internal companion object {
        const val SERVICE = "_infinitary._tcp."
        const val LIMIT = 16
    }
}
