package com.getinfinitary.kit

import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import java.net.Inet4Address
import java.net.NetworkInterface

/**
 * What the phone tells the computer it is paired with of its own Tailscale (`phone-tailscale`; docs/android.md,
 * "Tailscale in this app"), so that computer's Settings → Devices can say whether the phone could reach it from another
 * network: whether Tailscale in this app runs, and whether the phone holds a private-network address of its own, as the
 * Tailscale app gives it.
 */
data class PhoneTailscaleReading(val inApp: Boolean, val privateNetwork: Boolean) {
    /** The one argument of `inf:devices:phone-tailscale`. */
    val argument: JsonObject get() = JsonObject(mapOf("inApp" to JsonPrimitive(inApp), "privateNetwork" to JsonPrimitive(privateNetwork)))

    companion object {
        /**
         * What to send, or nothing while Tailscale in this app is turned on and still starting: each return to the front
         * starts it again just before the connection, so a welcome read then would tell the computer it is off.
         */
        fun of(enabled: Boolean, state: PhoneTailscaleState, privateNetwork: Boolean): PhoneTailscaleReading? {
            if (enabled && state == PhoneTailscaleState.Starting) return null
            return PhoneTailscaleReading(state.isRunning, privateNetwork)
        }
    }
}

/**
 * The phone's own private-network address: the shared range the Tailscale app hands out (`100.64.0.0/10`) on its VPN
 * tunnel. Tailscale in this app runs in user space and adds no address here, so this reads the Tailscale app alone.
 * Some carriers and networks hand out the same range for carrier-grade NAT on a cellular or Wi-Fi interface, so only a
 * tunnel interface (`tun*`, the name Android gives a VPN's) counts.
 */
object PhonePrivateNetwork {
    /** Whether one of these interfaces is a VPN tunnel holding an IPv4 address in `100.64.0.0/10`. */
    fun holds(interfaces: List<Pair<String, String>>): Boolean = interfaces.any { (name, address) ->
        val parts = address.split('.').map { it.toIntOrNull() ?: -1 }
        name.startsWith("tun") && parts.size == 4 && parts.all { it in 0..255 } && parts[0] == 100 && parts[1] in 64..127
    }

    /** This phone's own IPv4 addresses on interfaces that are up, loopback aside, each with its interface's name. */
    fun ownAddresses(): List<Pair<String, String>> = runCatching {
        NetworkInterface.getNetworkInterfaces()?.toList().orEmpty()
            .filter { it.isUp && !it.isLoopback }
            .flatMap { network -> network.inetAddresses.toList().filterIsInstance<Inet4Address>().map { network.name to it.hostAddress } }
    }.getOrDefault(emptyList())
}

/**
 * Hands the computer the phone's reading once at each welcome and again whenever it reads differently, looking every
 * `LOOK_EVERY_MS`: nothing tells an app when the Tailscale app connects, and a Devices map a quarter minute behind is
 * soon enough, as a computer's own look is. A computer that does not list `phone-tailscale` is sent nothing, and its
 * Devices reads the phone unknown.
 */
class PhoneTailscaleReporter(private val scope: CoroutineScope) {
    private var following: Job? = null

    /**
     * Starts again for a new welcome, ending what an earlier one followed. `alive` false ends the following, such as
     * when the phone shows another computer; a send that fails, or a look that reads nothing yet, is tried again at the
     * next look.
     */
    fun reached(
        takesReport: Boolean,
        everyMs: Long = LOOK_EVERY_MS,
        alive: () -> Boolean,
        read: () -> PhoneTailscaleReading?,
        send: suspend (PhoneTailscaleReading) -> Unit,
    ) {
        following?.cancel()
        following = null
        if (!takesReport) return
        following = scope.launch {
            var sent: PhoneTailscaleReading? = null
            while (isActive && alive()) {
                val now = read()
                if (now != null && now != sent) {
                    try { send(now); sent = now } catch (error: kotlinx.coroutines.CancellationException) { throw error } catch (_: Throwable) {}
                }
                delay(everyMs)
            }
        }
    }

    fun stop() {
        following?.cancel()
        following = null
    }

    companion object {
        const val LOOK_EVERY_MS = 15_000L
    }
}
