package com.getinfinitary.kit

import kotlinx.coroutines.test.StandardTestDispatcher
import kotlinx.coroutines.test.TestScope
import kotlinx.coroutines.test.runCurrent
import kotlinx.coroutines.test.runTest
import org.junit.Assert.assertEquals
import org.junit.Before
import org.junit.Test

/**
 * INF-10376's goal: "The settled level goes to anonymous diagnostics where diagnostics are on". The phone hands the
 * crew scene's settled level to its computer, which alone decides whether it leaves, and only to a computer that takes
 * the event (`contract-changes/phone-scene-level.md`) with full access; any other is sent nothing.
 */
class PhoneDiagnosticsTest {
    private val mac = JoinedMac(listOf("192.168.1.20:47623"), "a".repeat(43), "phone-1", "Studio")

    @Before fun words() = EnglishWords.use()

    private fun TestScope.session(computer: StandInComputer) = PhoneSession(
        mac = mac,
        dialer = { computer },
        scope = backgroundScope,
        appVersion = "1.0.0",
        now = { testScheduler.currentTime },
        wall = { testScheduler.currentTime },
        random = { 1.0 },
        decoding = StandardTestDispatcher(testScheduler),
    )

    private fun TestScope.reach(computer: StandInComputer, session: PhoneSession, access: String, laterChanges: List<String>) {
        session.start(); runCurrent()
        // A home lists both names in `laterChanges`: neither is among the names listed first (changesListedFirst.ts).
        computer.welcome(seq = 0, catchUp = "reload", access = access, laterChanges = laterChanges); runCurrent()
        computer.answer(); runCurrent()
    }

    private fun StandInComputer.handed() = invokes.filter { it["channel"].text == PhoneDiagnosticEvent.request }

    @Test fun aSettledLevelWaitsUntilTheComputerIsInReachThenGoesWithOnlyTheKindAndLevel() = runTest {
        val computer = StandInComputer()
        val session = session(computer)
        session.noteSceneLevel("light", PhoneDiagnosticDevice.`android_phone`)
        reach(computer, session, "full", listOf(PhoneContract.androidSystem, PhoneContract.phoneSceneLevel))
        val handed = computer.handed()
        assertEquals(1, handed.size)
        val event = handed.single()["args"]!!.list.single()
        assertEquals("ios_scene_level", event["name"].text)
        assertEquals(PhoneJson.parse("""{"device":"android_phone","level":"light"}"""), event["data"])
        assertEquals("1.0.0", event["version"].text)
        assertEquals(setOf("name", "data", "version", "at"), (event as kotlinx.serialization.json.JsonObject).keys)

        session.noteSceneLevel("lean", PhoneDiagnosticDevice.`android_tablet`)
        runCurrent()
        assertEquals(PhoneJson.parse("""{"device":"android_tablet","level":"lean"}"""), computer.handed().last()["args"]!!.list.single()["data"])
    }

    @Test fun aComputerWithoutTheChangeOrWithReadAccessIsSentNothing() = runTest {
        val older = StandInComputer()
        val first = session(older)
        first.noteSceneLevel("full", PhoneDiagnosticDevice.`android_phone`)
        reach(older, first, "full", listOf(PhoneContract.androidSystem))
        assertEquals(0, older.handed().size)

        val reading = StandInComputer()
        val second = session(reading)
        second.noteSceneLevel("full", PhoneDiagnosticDevice.`android_phone`)
        reach(reading, second, "read", listOf(PhoneContract.androidSystem, PhoneContract.phoneSceneLevel))
        assertEquals(0, reading.handed().size)
    }
}
