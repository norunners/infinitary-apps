package com.getinfinitary.kit

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test

/**
 * INF-4012's direction 1, the captain's "1 and 2 together", as the iPhone's `PhoneHomeUpdateTests` hold it: the phone
 * sees the computer's own update and presses Update or Update later, even while it only reads across a version split.
 */
class PhoneHomeUpdateTest {
    @Before fun words() = EnglishWords.use()

    private val offered = PhoneHomeUpdate(
        version = "0.7.2-alpha.585", offered = "0.7.2-alpha.590", step = "offered",
        stops = PhoneHomeUpdate.Stops(listOf("Fix the footer", "Plan the release"), 1),
    )

    /** The computer's answer, as `src/shared/homeUpdate.ts` shapes it, reads whole. */
    @Test fun readsTheComputersAnswer() {
        val answer = PhoneJson.parse(
            """{"version":"0.7.2-alpha.585","channel":"alpha","offered":"0.7.2-alpha.590","step":"offered","waitingFor":[],"stops":{"tasks":["Fix the footer","Plan the release"],"jobs":1},"problem":null}""",
        )
        assertEquals(offered, PhoneHomeUpdate.read(answer))
    }

    @Test fun offersOnlyWhatTheComputerInstallsFromAfar() {
        assertTrue(offered.offersUpdate && !offered.offersLater)
        assertEquals("Mac mini has 0.7.2-alpha.590 ready.", offered.line("Mac mini"))
        val elsewhere = PhoneHomeUpdate(
            version = "0.7.2-alpha.585", offered = null, step = "elsewhere",
            problem = "This copy is updated at the computer itself, not from afar.",
        )
        assertFalse(elsewhere.offersUpdate)
        assertEquals(elsewhere.problem, elsewhere.line("Mac mini"))
        val saving = PhoneHomeUpdate(version = "0.7.2-alpha.585", offered = "0.7.2-alpha.590", step = "saving", waitingFor = listOf("Fix the footer"))
        assertTrue(saving.offersLater && !saving.offersUpdate && saving.aboutToRestart && saving.underWay)
        assertEquals("Saving work on Mac mini. Waiting for Fix the footer to finish what is running.", saving.line("Mac mini"))
    }

    @Test fun confirmsAgainstTheWorkItStops() {
        assertEquals(
            listOf(
                "Running work finishes first, then carries on after the restart: Fix the footer and Plan the release.",
                "Background jobs that stop at the restart: 1.",
                "If the new version does not start, someone needs to be at Mac mini. It cannot be undone from here.",
            ),
            offered.confirmLines("Mac mini"),
        )
    }

    /** A step this phone does not know shows the version alone and offers nothing. */
    @Test fun showsTheVersionForAStepItDoesNotKnow() {
        val later = PhoneHomeUpdate(version = "0.7.2-alpha.585", offered = "0.7.2-alpha.590", step = "verifying")
        assertNull(later.line("Mac mini"))
        assertEquals("0.7.2-alpha.585", later.status("Mac mini"))
        assertFalse(later.offersUpdate || later.underWay)
        val current = PhoneHomeUpdate(version = "0.7.2-alpha.585", offered = null, step = "current")
        assertEquals("0.7.2-alpha.585, up to date.", current.status("Mac mini"))
    }

    /** The computer answers by the change's name, or by the major that folds it in. */
    @Test fun knowsWhichComputersAnswer() {
        assertTrue(PhoneHomeUpdate.supported("15.2.0", setOf(PhoneContract.homeUpdate)))
        assertFalse(PhoneHomeUpdate.supported("15.2.0", emptySet()))
        assertTrue(PhoneHomeUpdate.supported("${PhoneContract.homeUpdateFolded}.0.0", emptySet()))
        assertFalse(PhoneHomeUpdate.supported(null, emptySet()))
    }

    /** Update and Update later, with no arguments, are the changes a reading-only phone sends beside plain words. */
    @Test fun sendsTheUpdateAsksWhileReading() {
        assertTrue(PhoneSession.homeUpdateAsk(PhoneRequest.`homeUpdateInstall`.raw, emptyList()))
        assertTrue(PhoneSession.homeUpdateAsk(PhoneRequest.`homeUpdateLater`.raw, emptyList()))
        assertFalse(PhoneSession.homeUpdateAsk(PhoneRequest.`homeUpdateInstall`.raw, listOf(kotlinx.serialization.json.JsonPrimitive("0.7.2-alpha.590"))))
        assertFalse(PhoneSession.homeUpdateAsk(PhoneRequest.`homeUpdate`.raw, emptyList()))
    }
}
