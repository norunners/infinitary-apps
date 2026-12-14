package com.getinfinitary.app

import java.net.InetAddress
import org.junit.Assert.assertEquals
import org.junit.Test

/**
 * The sweep tries only the person's own Wi-Fi or Ethernet network (docs/android.md, "Joining by its address"), never a
 * carrier's cellular network, which is often numbered 10.x, or a VPN's.
 */
class SshSweepTest {
    private fun network(local: Boolean, vararg addresses: Pair<String, Int>) =
        PhoneNetwork(local, addresses.map { (address, length) -> InetAddress.getByName(address) to length })

    // A phone on cellular and Wi-Fi at once, with the cellular network listed first.
    private val cellular = network(false, "10.183.42.7" to 8)
    private val wifi = network(true, "fe80::1c2b:3aff:fe4d:5e6f" to 64, "192.168.1.23" to 24)

    @Test fun triesTheWiFiNetworkAndNeverTheCellularOne() {
        val tried = sweepAddresses(listOf(cellular, wifi))
        // 192.168.1.1 to 192.168.1.254 without the phone's own .23.
        assertEquals(253, tried.size)
        assertEquals("192.168.1.1", tried.first())
        assertEquals("192.168.1.254", tried.last())
        assertEquals(false, "192.168.1.23" in tried)
    }

    @Test fun triesNothingWhenOnlyCellularHasAPrivateAddress() {
        assertEquals(emptyList<String>(), sweepAddresses(listOf(cellular)))
    }

    @Test fun triesOnlyTheTwoHundredFiftyFourAroundThePhoneOnAWiderNetwork() {
        val tried = sweepAddresses(listOf(network(true, "10.0.5.9" to 16)))
        assertEquals("10.0.5.1", tried.first())
        assertEquals("10.0.5.254", tried.last())
        assertEquals(253, tried.size)
    }
}
