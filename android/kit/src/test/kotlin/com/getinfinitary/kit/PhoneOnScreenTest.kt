package com.getinfinitary.kit

import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.test.StandardTestDispatcher
import kotlinx.coroutines.test.TestScope
import kotlinx.coroutines.test.advanceTimeBy
import kotlinx.coroutines.test.runCurrent
import kotlinx.coroutines.test.runTest
import kotlinx.serialization.json.JsonArray
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test

/**
 * A short trip away from the app keeps its connection, as on the iPhone (INF-1528, the captain: "the moment i minimize
 * the ios app, it seems it immediately disconnects. reopening the app even only after a short while needs to wait for
 * reconnection"), and Android's emulator journey found the Android app closing it at once (INF-11681). Against a
 * stand-in computer on virtual time that answers each ping, as a computer in reach does.
 */
@OptIn(ExperimentalCoroutinesApi::class)
class PhoneOnScreenTest {
    @Before fun words() = EnglishWords.use()

    private class Phone(val test: TestScope) {
        /** Every connection the phone opened, oldest first; each one is a new computer end. */
        val computers = mutableListOf<StandInComputer>()
        val session = PhoneSession(
            mac = JoinedMac(listOf("192.168.1.20:47623"), "a".repeat(43), "phone-1", "Studio"),
            dialer = { StandInComputer().also { computers += it } },
            scope = test.backgroundScope,
            appVersion = "1.0.0",
            now = { test.testScheduler.currentTime },
            wall = { test.testScheduler.currentTime },
            random = { 1.0 },
            decoding = StandardTestDispatcher(test.testScheduler),
        )
        val screen = PhoneOnScreen { session }
        private var greeted = 0

        val open: Boolean get() = computers.isNotEmpty() && computers.last().cancelled == null

        /**
         * Lets the computer greet and answer each connection the phone opened since, so the phone is in reach on it, then
         * answer the reads the reach itself makes, such as the message area's rounds, as a computer in reach does.
         */
        fun greet() {
            test.runCurrent()
            while (greeted < computers.size) {
                val computer = computers[greeted++]
                computer.welcome(0, "reload"); test.runCurrent()
                computer.answer(); test.runCurrent()
                computer.answer(); test.runCurrent()
            }
        }

        /** Time passes while the open connection answers OkHttp's pings, a pong at least every five seconds. */
        fun pass(ms: Long) {
            var left = ms
            while (left > 0) {
                val step = minOf(left, 5_000L)
                computers.lastOrNull()?.let { it.pongs += 1 }
                test.advanceTimeBy(step); test.runCurrent()
                left -= step
            }
        }
    }

    @Test fun aShortTripAwayComesBackInReachOnTheSameConnectionWithWhatChangedMeanwhile() = runTest {
        val phone = Phone(this)
        phone.screen.started()
        phone.greet()
        assertEquals(PhoneReach.InReach, phone.session.reach.value)

        phone.screen.stopped()
        phone.pass(2_000)
        val first = phone.computers.single()
        first.frame("t" to "push", "seq" to 1, "channel" to "inf:cards", "payload" to JsonArray(StandInComputer.home.list.filter { it["id"].text != "c-chart" }))
        phone.pass(3_000)
        assertEquals("Away a few seconds, the words still say in reach", PhoneReach.InReach, phone.session.reach.value)

        phone.screen.started()
        runCurrent()
        assertEquals("The return opens no new connection", 1, phone.computers.size)
        assertNull(first.cancelled)
        assertEquals(PhoneReach.InReach, phone.session.reach.value)
        assertEquals("What changed while away is already read", listOf("c-buoys", "c-tide"), phone.session.cards.value.map { it.id })

        // The return checks the kept connection still answers: a computer that pongs keeps it.
        phone.pass(PinnedTransport.PING_EVERY_MS + PhoneSession.REOPEN_ANSWER_MS + 1_000)
        assertNull(first.cancelled)
        assertEquals(1, phone.computers.size)
        assertEquals(PhoneReach.InReach, phone.session.reach.value)
    }

    @Test fun anAbsenceAsLongAsTheKeepClosesTheConnectionAndTheReturnCatchesUpFromWhereItWas() = runTest {
        val phone = Phone(this)
        phone.screen.started()
        phone.greet()
        phone.screen.stopped()
        phone.pass(PhoneSession.AWAY_KEEP_MS - 1_000)
        val first = phone.computers.single()
        assertNull("Still kept a second before the keep ends", first.cancelled)

        phone.pass(1_000)
        assertEquals(1001, first.cancelled)
        assertEquals("A deliberate close says out of reach at once", PhoneReach.Lost, phone.session.reach.value)

        phone.screen.started()
        runCurrent()
        assertEquals(2, phone.computers.size)
        val hello = phone.computers.last().sent.first()
        assertEquals("The return asks for what it missed since its last read", "e1", hello["cursor"]["epoch"].text)
    }

    /**
     * Google's page opens in a Custom Tab over the app, which sends the app away for as long as the person takes to
     * sign in; the browser's return reaches the computer only on the connection the waiting sign-in keeps
     * (docs/android.md, "Google in Settings").
     */
    @Test fun aSignInWaitingOnTheBrowserKeepsTheConnectionAndTheKeepStartsWhenItEnds() = runTest {
        val phone = Phone(this)
        phone.screen.started()
        phone.greet()
        phone.session.holdsWhileAway = true
        phone.screen.stopped()
        phone.pass(PhoneSession.AWAY_KEEP_MS * 4)
        val first = phone.computers.single()
        assertNull("Kept for two minutes while the sign-in waits", first.cancelled)
        assertEquals(PhoneReach.InReach, phone.session.reach.value)

        phone.session.holdsWhileAway = false
        phone.pass(PhoneSession.AWAY_KEEP_MS - 1_000)
        assertNull("The keep starts when the sign-in ends", first.cancelled)
        phone.pass(1_000)
        assertEquals(1001, first.cancelled)
    }

    /**
     * INF-12007's review: a sign-in whose end never reaches the phone, as across the computer's restart, holds the
     * connection only while the computer still waits for the browser, 15 minutes (`SIGN_IN_WAIT_MS`); then the row
     * stops waiting and the usual keep runs out.
     */
    @Test fun anAcceptedSignInHoldsTheConnectionOnlyWhileTheComputerWaits() = runTest {
        val phone = Phone(this)
        phone.screen.started()
        phone.greet()
        val google = PhoneGoogle(phone.session, backgroundScope, wall = { testScheduler.currentTime })
        google.begin()
        google.accept()
        runCurrent()
        assertTrue(google.state.value.stage is PhoneGoogle.Stage.Waiting)
        phone.screen.stopped()
        phone.pass(15 * 60_000L - 5_000)
        val first = phone.computers.single()
        assertNull("Held while the computer still waits for the browser", first.cancelled)
        assertTrue(google.state.value.stage is PhoneGoogle.Stage.Waiting)

        phone.pass(5_000)
        assertEquals(PhoneGoogle.Stage.Idle, google.state.value.stage)
        phone.pass(PhoneSession.AWAY_KEEP_MS)
        assertEquals(1001, first.cancelled)
        google.close()
    }

    private enum class Step { Start, Stop, FewSeconds, Keep }

    /**
     * The rule, from INF-1528 and INF-11681: whatever order the app's windows start and stop in, the connection is open
     * while any window is started, and closes only once no window has been started for the whole keep. A window made
     * again, such as a relaunch over the shown one, can start before the old one stops. Every order of up to six steps,
     * each a window starting, a window stopping, five seconds passing or the keep passing, is run on the real session;
     * the expected connections are worked out step by step from the rule.
     */
    @Test fun everyOrderOfUpToSixWindowStartsStopsAndWaitsKeepsTheConnectionByTheRule() {
        val steps = Step.entries
        val length = 6
        var orders = 0
        for (code in 0 until (1 shl (2 * length))) {
            val order = List(length) { steps[(code shr (2 * it)) and 3] }
            runTest { follow(order) }
            orders += 1
        }
        assertEquals(4096, orders)
    }

    private fun TestScope.follow(order: List<Step>) {
        val phone = Phone(this)
        var windows = 0
        var open = false
        var away = 0L
        var connections = 0
        order.forEachIndexed { index, step ->
            when (step) {
                Step.Start -> {
                    windows += 1
                    if (!open) { open = true; connections += 1 }
                    phone.screen.started()
                    phone.greet()
                }
                Step.Stop -> {
                    if (windows > 0) { windows -= 1; if (windows == 0) away = 0 }
                    phone.screen.stopped()
                    runCurrent()
                }
                Step.FewSeconds, Step.Keep -> {
                    val ms = if (step == Step.Keep) PhoneSession.AWAY_KEEP_MS else 5_000L
                    if (open && windows == 0) { away += ms; if (away >= PhoneSession.AWAY_KEEP_MS) open = false }
                    phone.pass(ms)
                }
            }
            val where = "after step ${index + 1} of $order"
            assertEquals("Connections opened $where", connections, phone.computers.size)
            assertEquals("Connection open $where", open, phone.open)
            if (windows > 0) assertTrue("Open while a window is started $where", phone.open)
        }
    }
}
