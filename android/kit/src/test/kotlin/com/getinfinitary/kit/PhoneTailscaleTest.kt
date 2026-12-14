package com.getinfinitary.kit

import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.awaitCancellation
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.test.StandardTestDispatcher
import kotlinx.coroutines.test.TestScope
import kotlinx.coroutines.test.advanceTimeBy
import kotlinx.coroutines.test.runCurrent
import kotlinx.coroutines.test.runTest
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Assert.fail
import org.junit.Before
import org.junit.Test
import java.io.File

/**
 * Tailscale in this app (docs/android.md, "Tailscale in this app"), ported from the iPhone's: how the device's status
 * reads, which addresses are Tailscale's, the one-use invitation rule of a join, the dial round that tries the device
 * after direct addresses, the controller that runs the device only while it is turned on, and what the phone reports.
 */
@OptIn(ExperimentalCoroutinesApi::class)
class PhoneTailscaleTest {
    @Before fun words() = EnglishWords.use()

    // MARK: status

    /** The Go library's status JSON (`android/tailscale/tailscale.go`), as tsnet's BackendState names each moment. */
    @Test fun theLibrarysStatusReadsAsTheStatesTheScreensShow() {
        val now = 1_797_000_000_000L
        assertEquals(PhoneTailscaleState.Stopped, PhoneTailscaleStore.state("""{"state":"Closed"}""", now))
        assertEquals(PhoneTailscaleState.Starting, PhoneTailscaleStore.state("""{"state":"Stopped"}""", now))
        assertEquals(PhoneTailscaleState.Starting, PhoneTailscaleStore.state("""{"state":"NoState"}""", now))
        assertEquals(PhoneTailscaleState.Starting, PhoneTailscaleStore.state("""{"state":"NeedsLogin"}""", now))
        assertEquals(
            PhoneTailscaleState.NeedsLogin("https://login.tailscale.com/a/1a2b3c4d5e6f"),
            PhoneTailscaleStore.state("""{"state":"NeedsLogin","authURL":"https://login.tailscale.com/a/1a2b3c4d5e6f"}""", now),
        )
        assertEquals(
            PhoneTailscaleState.Running("100.101.102.104", "infinitary-pixel-8.tail1234.ts.net.", 1_812_000_000_000L),
            PhoneTailscaleStore.state(
                """{"state":"Running","ip":"100.101.102.104","dnsName":"infinitary-pixel-8.tail1234.ts.net.","keyExpiry":"2027-06-03T05:20:00Z"}""", now,
            ),
        )
        // A key past its expiry asks for a new sign-in, whatever tsnet still calls the state.
        assertEquals(
            PhoneTailscaleState.KeyExpired(null),
            PhoneTailscaleStore.state("""{"state":"Running","ip":"100.101.102.104","keyExpiry":"2026-01-01T00:00:00Z"}""", now),
        )
        val refused = runCatching { PhoneTailscaleStore.state("""{"state":"Error","error":"tsnet: no state folder"}""", now) }.exceptionOrNull()
        assertEquals("tsnet: no state folder", (refused as PhoneError.Refused).reason)
    }

    @Test fun theDeviceIsNamedAfterThePhoneAsOneDnsLabel() {
        assertEquals("infinitary-pixel-8-pro", PhoneTailscaleStore.deviceHostname("Pixel 8 Pro"))
        assertEquals("infinitary-sam-s-phone", PhoneTailscaleStore.deviceHostname("Sam’s phone"))
        assertEquals("infinitary-android", PhoneTailscaleStore.deviceHostname("✨"))
        assertEquals(63, PhoneTailscaleStore.deviceHostname("a".repeat(80)).length)
    }

    // MARK: addresses

    @Test fun tailscaleAddressesAreTheSharedRangeAndMagicDnsNames() {
        assertTrue(PhoneTailscaleRoutePolicy.isTailscaleAddress("100.64.0.1:47623"))
        assertTrue(PhoneTailscaleRoutePolicy.isTailscaleAddress("100.127.255.254:47623"))
        assertTrue(PhoneTailscaleRoutePolicy.isTailscaleAddress("studio.tail1234.ts.net:47623"))
        assertFalse(PhoneTailscaleRoutePolicy.isTailscaleAddress("100.128.0.1:47623"))
        assertFalse(PhoneTailscaleRoutePolicy.isTailscaleAddress("100.63.255.255:47623"))
        assertFalse(PhoneTailscaleRoutePolicy.isTailscaleAddress("192.168.1.20:47623"))
        assertFalse(PhoneTailscaleRoutePolicy.isTailscaleAddress("studio.local:47623"))
    }

    // MARK: the one-use invitation

    private enum class Direct { Joins, NoRoute, WrongComputer }

    /**
     * Formal verification, bounded check: a join spends a one-use invitation (docs/connection.md), so its pairing
     * request goes through Tailscale at most once, and never once a direct route answered the pinned preflight. Every
     * combination of the direct join's outcome, the preflight, Tailscale on or off, a running device or none, the
     * link's kinds of address and the Tailscale join's outcome runs through the real `PhoneTailscaleJoin.pair`.
     */
    @Test fun aJoinGoesThroughTailscaleOnlyWhenNoDirectRouteAnsweredThePreflight() = runBlocking {
        val links = listOf(
            listOf("192.168.1.20:47623"),
            listOf("100.64.0.99:47623"),
            listOf("studio.tail1234.ts.net:47623"),
            listOf("192.168.1.20:47623", "100.100.1.2:47623"),
            listOf("100.128.0.1:47623"),
        )
        val directMac = JoinedMac(listOf("192.168.1.20:47623"), "a".repeat(43), "phone-direct", "Studio")
        val tailnetMac = directMac.copy(deviceId = "phone-tailnet")
        val proxy = PhoneTailscaleProxy("127.0.0.1", 41641, "start-password")
        var cases = 0
        for (direct in Direct.entries) for (preflight in listOf(false, true)) for (enabled in listOf(false, true))
        for (running in listOf(false, true)) for (addresses in links) for (tailnetJoins in listOf(false, true)) {
            cases += 1
            val link = JoinLink(addresses, "a".repeat(43), "c".repeat(43), "view")
            val tailnet = addresses.filter { it.startsWith("100.64.") || it.startsWith("100.100.") || it.endsWith(".ts.net:47623") }
            val sent = mutableListOf<List<String>>()
            val outcome = runCatching {
                PhoneTailscaleJoin.pair(
                    link,
                    direct = {
                        when (direct) {
                            Direct.Joins -> directMac
                            Direct.NoRoute -> throw PhoneError.Unavailable
                            Direct.WrongComputer -> throw PhoneError.WrongMac
                        }
                    },
                    directPreflightAnswered = { preflight },
                    tailscaleEnabled = { enabled },
                    tailscaleProxy = { if (running) proxy else null },
                    tailscalePair = { routes, through ->
                        assertEquals(proxy, through)
                        sent += routes
                        if (tailnetJoins) tailnetMac else throw PhoneError.Unavailable
                    },
                )
            }
            val case = "direct $direct, preflight $preflight, enabled $enabled, running $running, $addresses, tailnet joins $tailnetJoins"
            val mayGoThrough = direct == Direct.NoRoute && !preflight && running && tailnet.isNotEmpty()
            assertEquals(case, if (mayGoThrough) listOf(tailnet) else emptyList<List<String>>(), sent)
            val expected: Any = when {
                direct == Direct.Joins -> PhoneTailscaleJoin.Outcome.Joined(directMac)
                direct == Direct.WrongComputer -> PhoneError.WrongMac
                mayGoThrough -> if (tailnetJoins) PhoneTailscaleJoin.Outcome.Joined(tailnetMac) else PhoneError.Unavailable
                !preflight && tailnet.isNotEmpty() && !running && !enabled -> PhoneTailscaleJoin.Outcome.NeedsTailscaleEnabled
                else -> PhoneError.Unavailable
            }
            assertEquals(case, expected, outcome.getOrNull() ?: outcome.exceptionOrNull())
        }
        assertEquals(240, cases)
    }

    // MARK: the dial round

    private inner class Dials(val directAnswers: Boolean) : PhoneDialer {
        val computer = StandInComputer()
        val direct = mutableListOf<String>()
        val through = mutableListOf<Pair<String, PhoneTailscaleProxy>>()

        override suspend fun open(address: String): PhoneSocket {
            direct += address
            if (directAnswers && address.startsWith("192.168.")) return computer
            awaitCancellation()
        }

        override suspend fun open(address: String, tailscale: PhoneTailscaleProxy): PhoneSocket {
            through += address to tailscale
            return computer
        }
    }

    private inner class Route(override val enabled: Boolean) : PhoneTailscaleRoute {
        val proxy = PhoneTailscaleProxy("127.0.0.1", 41641, "start-password")
        var asked = 0
        override suspend fun proxy(waitMs: Long): PhoneTailscaleProxy? { asked += 1; return proxy }
    }

    private fun TestScope.session(dials: Dials, route: Route) = PhoneSession(
        mac = JoinedMac(listOf("192.168.1.20:47623", "100.64.0.99:47623"), "a".repeat(43), "phone-1", "Studio"),
        dialer = dials,
        scope = backgroundScope,
        appVersion = "1.0.0",
        now = { testScheduler.currentTime },
        wall = { testScheduler.currentTime },
        random = { 1.0 },
        decoding = StandardTestDispatcher(testScheduler),
        tailscale = route,
    )

    @Test fun withNoDirectAnswerTheRoundReachesTheComputersTailscaleAddressThroughTheDevice() = runTest {
        val dials = Dials(directAnswers = false)
        val route = Route(enabled = true)
        val session = session(dials, route)
        session.start()
        advanceTimeBy(PhoneTailscaleRoutePolicy.TAILSCALE_LEAD_MS - 1)
        assertEquals(setOf("192.168.1.20:47623", "100.64.0.99:47623"), dials.direct.toSet())
        assertTrue("Nothing goes through the device before the lead", dials.through.isEmpty())
        advanceTimeBy(2)
        assertEquals(listOf("100.64.0.99:47623" to route.proxy), dials.through)
        assertTrue(session.overTailscale.value)
        assertEquals("hello", dials.computer.sent.first()["t"].text)
    }

    @Test fun aDirectAnswerWithinTheLeadWinsAndTheDeviceIsNeverAsked() = runTest {
        val dials = Dials(directAnswers = true)
        val route = Route(enabled = true)
        val session = session(dials, route)
        session.start()
        advanceTimeBy(PhoneSession.DIAL_LIMIT_MS)
        assertTrue(dials.through.isEmpty())
        assertEquals(0, route.asked)
        assertFalse(session.overTailscale.value)
        assertEquals("hello", dials.computer.sent.first()["t"].text)
    }

    @Test fun withTailscaleInThisAppOffTheRoundNeverUsesTheDevice() = runTest {
        val dials = Dials(directAnswers = false)
        val route = Route(enabled = false)
        val session = session(dials, route)
        session.start()
        advanceTimeBy(PhoneSession.DIAL_LIMIT_MS + 1)
        assertTrue(dials.through.isEmpty())
        assertEquals(0, route.asked)
        assertEquals(PhoneReach.Lost, session.reach.value)
    }

    // MARK: the controller

    private class Setting(override var enabled: Boolean = false) : PhoneTailscaleSetting

    private fun TestScope.controller(backend: PhoneTailscaleBackend, setting: Setting = Setting()) =
        PhoneTailscaleController(backend, "infinitary-pixel-8", setting, { File("tailscale") }, backgroundScope, now = { 1_797_000_000_000L })

    @Test fun itIsOffUntilTurnedOnAndRunsTheDeviceOnlyWhileOn() = runTest {
        val proxy = PhoneTailscaleProxy("127.0.0.1", 41641, "start-password")
        val device = PhoneTailscaleStandIn(proxy = proxy)
        val setting = Setting()
        val tailscale = controller(device, setting)
        tailscale.activate()
        runCurrent()
        assertEquals(0, device.starts)
        assertNull(tailscale.activeProxy())

        tailscale.setEnabled(true)
        runCurrent()
        assertTrue(setting.enabled)
        assertTrue(device.open)
        assertEquals(PhoneTailscaleState.Running("100.64.0.42", "infinitary-android.tail.ts.net", null), tailscale.state.value)
        assertEquals(proxy, tailscale.activeProxy())

        // Away from the screen the device stops, and it starts again on return while still turned on.
        tailscale.deactivate()
        runCurrent()
        assertFalse(device.open)
        tailscale.activate()
        runCurrent()
        assertTrue(device.open)
        assertEquals(2, device.starts)

        tailscale.setEnabled(false)
        runCurrent()
        assertFalse(setting.enabled)
        assertFalse(device.open)
        assertEquals(PhoneTailscaleState.Stopped, tailscale.state.value)
        assertNull(tailscale.activeProxy())
    }

    @Test fun aSignInPageIsHandedOnAndTheFinishedSignInSaysReady() = runTest {
        val device = PhoneTailscaleStandIn(current = PhoneTailscaleState.NeedsLogin("https://login.tailscale.com/a/1a2b3c4d5e6f"))
        val tailscale = controller(device, Setting(enabled = true))
        val pages = mutableListOf<String>()
        var ready = 0
        tailscale.onNeedsLogin = { pages += it }
        tailscale.onReady = { ready += 1 }
        tailscale.activate()
        runCurrent()
        assertEquals(listOf("https://login.tailscale.com/a/1a2b3c4d5e6f"), pages)
        device.current = PhoneTailscaleState.Running("100.64.0.42", null, null)
        advanceTimeBy(PhoneTailscaleController.STARTING_LOOK_MS + 1)
        assertEquals(1, ready)
        assertTrue(tailscale.state.value.isRunning)
    }

    /** Review finding on this port: a start refused while the device read Stopped escaped every dial round and crashed the app. */
    @Test fun aDeviceThatWillNotStartAgainReadsFailedInsteadOfThrowing() = runTest {
        val proxy = PhoneTailscaleProxy("127.0.0.1", 41641, "start-password")
        var starts = 0
        val closed = object : PhoneTailscaleBackend {
            // The first start opens the device; a stop from elsewhere closed it, and tsnet then refuses to start.
            override suspend fun start(stateDir: File, hostname: String) {
                starts += 1
                if (starts > 1) throw PhoneError.Refused("tsnet: listen udp4 :41641: address already in use")
            }
            override suspend fun stop() {}
            override suspend fun status(): PhoneTailscaleState = PhoneTailscaleState.Stopped
            override suspend fun loopbackProxy(): PhoneTailscaleProxy = proxy
        }
        val tailscale = controller(closed, Setting(enabled = true))
        tailscale.activate()
        runCurrent()
        // The polling loop's first look and then each dial round's ask for the proxy start it again, and each refusal
        // counts as one failed look; the third reads Failed.
        assertNull(tailscale.activeProxy())
        assertNull(tailscale.activeProxy())
        assertEquals(4, starts)
        assertEquals(PhoneTailscaleState.Failed("tsnet: listen udp4 :41641: address already in use"), tailscale.state.value)
        advanceTimeBy(PhoneTailscaleController.STARTING_LOOK_MS * 4)
        assertTrue(tailscale.state.value is PhoneTailscaleState.Failed)
    }

    @Test fun aPhoneWithoutTheLibraryReadsUnavailable() = runTest {
        val missing = object : PhoneTailscaleBackend {
            override suspend fun start(stateDir: File, hostname: String) = throw PhoneTailscaleUnavailable()
            override suspend fun stop() {}
            override suspend fun status(): PhoneTailscaleState = PhoneTailscaleState.Unavailable
            override suspend fun loopbackProxy(): PhoneTailscaleProxy = throw PhoneError.Unavailable
        }
        val tailscale = controller(missing, Setting(enabled = true))
        tailscale.activate()
        runCurrent()
        assertEquals(PhoneTailscaleState.Unavailable, tailscale.state.value)
    }

    // MARK: what the computer hears

    @Test fun theReadingWaitsWhileTheDeviceStartsAndSaysWhetherItRuns() {
        assertNull(PhoneTailscaleReading.of(enabled = true, state = PhoneTailscaleState.Starting, privateNetwork = false))
        assertEquals(PhoneTailscaleReading(inApp = false, privateNetwork = true),
            PhoneTailscaleReading.of(enabled = false, state = PhoneTailscaleState.Starting, privateNetwork = true))
        assertEquals(PhoneTailscaleReading(inApp = true, privateNetwork = false),
            PhoneTailscaleReading.of(enabled = true, state = PhoneTailscaleState.Running("100.64.0.42", null, null), privateNetwork = false))
        assertEquals("""{"inApp":true,"privateNetwork":false}""", PhoneJson.write(PhoneTailscaleReading(true, false).argument))
    }

    /** The Tailscale app's VPN gives a tunnel an address in the shared range; a carrier's NAT gives the same range elsewhere. */
    @Test fun onlyATunnelInTheSharedRangeIsTheTailscaleAppsAddress() {
        assertTrue(PhonePrivateNetwork.holds(listOf("wlan0" to "192.168.1.31", "tun0" to "100.101.102.104")))
        assertFalse(PhonePrivateNetwork.holds(listOf("rmnet_data0" to "100.72.14.9")))
        assertFalse(PhonePrivateNetwork.holds(listOf("tun0" to "10.8.0.2")))
        assertFalse(PhonePrivateNetwork.holds(listOf("tun0" to "100.128.0.1")))
    }

    @Test fun theReportGoesAtTheWelcomeAndAgainOnlyWhenItChanges() = runTest {
        val reporter = PhoneTailscaleReporter(backgroundScope)
        var reading = PhoneTailscaleReading(inApp = true, privateNetwork = false)
        val sent = mutableListOf<PhoneTailscaleReading>()
        var failNext = false
        reporter.reached(takesReport = true, alive = { true }, read = { reading }) {
            if (failNext) { failNext = false; throw PhoneError.Unavailable }
            sent += it
        }
        runCurrent()
        assertEquals(listOf(reading), sent)
        advanceTimeBy(PhoneTailscaleReporter.LOOK_EVERY_MS * 2)
        assertEquals(1, sent.size)
        reading = PhoneTailscaleReading(inApp = false, privateNetwork = false)
        failNext = true
        advanceTimeBy(PhoneTailscaleReporter.LOOK_EVERY_MS)
        assertEquals("A failed send is tried again at the next look", 1, sent.size)
        advanceTimeBy(PhoneTailscaleReporter.LOOK_EVERY_MS)
        assertEquals(listOf(PhoneTailscaleReading(true, false), PhoneTailscaleReading(false, false)), sent)
        reporter.stop()
    }

    @Test fun aComputerThatDoesNotTakeTheReportIsSentNothing() = runTest {
        val reporter = PhoneTailscaleReporter(backgroundScope)
        reporter.reached(takesReport = false, alive = { true }, read = { PhoneTailscaleReading(true, false) }) { fail("Sent $it") }
        advanceTimeBy(PhoneTailscaleReporter.LOOK_EVERY_MS * 2)
    }
}
