package com.getinfinitary.app.scene

import com.getinfinitary.app.scene.CharacterMachine.Fidget
import com.getinfinitary.app.scene.CharacterMachine.Mode
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import kotlin.math.hypot
import kotlin.math.min

/**
 * Port the crew scene's painters and replay the desktop traces from generate-phone-scene.ts. The iPhone's own intent
 * (PhoneWarpTests): the warp fidgets play on the phone as on the Mac (the captain's ask: add all three), only the crew
 * circling the first mate ride along (the captain's answer: only the crew circling the first mate), and every rider
 * comes home to its own seat on its own orbit.
 */
class PhoneWarpTest {
    init { SceneFixtures.install() }

    @Test
    fun everyWarpTakesOnlyTheHomeCrewAndBringsEachHomeToItsSeat() {
        val roster = SceneBoards.crew(home = 8, remote = 3)
        val home = roster.computers.first { it.id == "home" }
        for (variant in listOf(Fidget.TUNNEL, Fidget.SPHERE, Fidget.CORKSCREW)) {
            val riding = PhoneSceneMotion(); val still = PhoneSceneMotion()
            val seconds = CharacterCatalog.shared.fidgets[variant.raw]!! / 1000
            var moved = 0.0; var last: PhoneSceneMotion.Frame? = null
            for (step in 0..((seconds + 1) * 60).toInt()) {
                val now = step.toDouble() / 60
                val pose = CharacterPose(mode = Mode.FIDGET, progress = min(1.0, now / seconds), variant = variant, milliseconds = now * 1000)
                if (now >= seconds) { pose.mode = Mode.IDLE; pose.variant = null }
                val a = riding.frame(roster, now, false, warp = CharacterWarp.frame(pose, 280 * 0.27))
                val b = still.frame(roster, now, false)
                val alone = b.glyphs.associateBy { it.taskId }
                for (glyph in a.glyphs) {
                    val other = alone.getValue(glyph.taskId)
                    if (glyph.taskId.startsWith("studio")) {
                        assertEquals("$variant ${glyph.taskId} at $now", other.point.x, glyph.point.x, 0.000001)
                        assertEquals("$variant ${glyph.taskId} at $now", other.point.y, glyph.point.y, 0.000001)
                    } else moved = maxOf(moved, hypot(glyph.point.x - other.point.x, glyph.point.y - other.point.y))
                }
                last = a
            }
            assertTrue("$variant: the home crew ride the warp", moved > 20)
            assertNull("$variant: the warp has ended", riding.warp)
            for (glyph in last!!.glyphs.filter { it.taskId.startsWith("home") }) {
                val seat = home.book.crew.getValue(glyph.taskId); val orbit = glyph.orbit!!
                assertEquals("$variant ${glyph.taskId}'s orbit", seat.plane, SeatBook.swiftRound(orbit.plane).toInt())
                val drawn = PhoneSceneRoster.projected(orbit)
                assertEquals("$variant ${glyph.taskId}", glyph.center.x + drawn.point.x, glyph.point.x, 0.5)
                assertEquals("$variant ${glyph.taskId}", glyph.center.y + drawn.point.y, glyph.point.y, 0.5)
                assertEquals(1.0, glyph.scale, 0.0)
                assertTrue(glyph.streak.isEmpty())
            }
        }
    }
}
