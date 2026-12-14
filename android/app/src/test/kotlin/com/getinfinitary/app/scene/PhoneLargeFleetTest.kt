package com.getinfinitary.app.scene

import com.getinfinitary.app.scene.CharacterMachine.Fidget
import com.getinfinitary.app.scene.CharacterMachine.Mode
import com.getinfinitary.kit.PhoneComputerPresence
import com.getinfinitary.kit.get
import com.getinfinitary.kit.list
import com.getinfinitary.kit.numeric
import kotlinx.serialization.json.JsonObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * Port the crew scene's painters and replay the desktop traces from generate-phone-scene.ts. The iPhone's own intent
 * (PhoneLargeFleetTests): the large fleet's galaxy, the captain's pick - past 48 crew each formation's orbits become two
 * spiral arms, on the phone as on the desktop. The desktop's own readings are read back through the phone's twin.
 */
class PhoneLargeFleetTest {
    init { SceneFixtures.install() }

    private val readings = SceneFixtures.readings("PhoneLargeFleet")

    /** `count` working crew on one computer, home or `device`. */
    private fun roster(count: Int, device: String?, inReach: Boolean = true): PhoneSceneRoster {
        val tasks = (0 until count).map { i ->
            SceneBoards.task("crew-$i", createdAt = i.toDouble()).apply { device?.let { put("executionDeviceId", it) } }
        }
        return PhoneSceneRoster(SceneBoards.board(1, tasks), listOf(PhoneComputerPresence("studio", "Studio", true)), "Mac", inReach, 1)
    }

    @Test
    fun armsAndDustAreTheDesktops() {
        assertEquals(readings["arm"]["length"].numeric!!, PhoneLargeFleet.length, 1e-5)
        for (reading in readings["arm"]["turnAt"].list) {
            val along = reading.list[0].numeric!!
            assertEquals("along $along", reading.list[1].numeric!!, PhoneLargeFleet.turnAt(along), 1e-5)
        }
        val dust = readings["dust"].list
        assertFalse(dust.isEmpty())
        for ((i, desk) in dust.withIndex()) {
            val m = PhoneLargeFleet.motes[i]
            val phone = listOf(m.arm.toDouble(), m.u, m.turn, m.offsetPx, m.sizePx, m.alpha, m.twinkle, m.tint)
            for ((a, b) in phone.zip(desk.list.map { it.numeric!! })) assertEquals("mote $i", b, a, 1e-5)
        }
    }

    /** The glide in waits for the crewmate over 48 to land and lights softly; the way back is quicker, with no light. */
    @Test
    fun switchGlidesAsTheDesktops() {
        val fleet = PhoneLargeFleet.Switch()
        fleet.step(48, false, 0.0, true)
        val switching = readings["switching"].list
        assertFalse(switching.isEmpty())
        for (row in switching) {
            val reading = row.list.map { it.numeric!! }
            fleet.step(reading[0].toInt(), reading[1] == 1.0, reading[2] / 1000, false)
            assertEquals("blend at ${reading[2]} ms", reading[3], fleet.blend, 1e-6)
            assertEquals("shimmer at ${reading[2]} ms", reading[4], fleet.shimmer, 1e-6)
        }
    }

    /** Crew keep their glyph until the arms fill, then shrink to no less than 44% of it, at home and in a cluster. */
    @Test
    fun glyphsShrinkAsTheDesktops() {
        for ((device, key) in listOf(null to "home", "studio" to "cluster")) {
            val table = readings[key] as JsonObject
            assertFalse(table.isEmpty())
            for ((count, sizes) in table) {
                val roster = roster(count.toInt(), device)
                val computer = roster.computers.first { it.id == (device ?: "home") }
                val frame = PhoneSceneMotion().frame(roster, 0.0, true)
                for ((plane, px) in sizes.list.map { it.numeric!! }.withIndex()) {
                    val glyphs = frame.glyphs.filter { computer.book.crew[it.taskId]?.plane == plane }
                    assertFalse("$count crew on ${device ?: "home"}'s orbit $plane", glyphs.isEmpty())
                    for (glyph in glyphs) assertEquals("$count crew on ${device ?: "home"}", px, glyph.px, 1e-6)
                }
            }
        }
    }

    /** The dust shows only past 48, and the formation's area reaches the galaxy's rim. */
    @Test
    fun dustAndAreaFollowTheCount() {
        val at48 = roster(48, null); val at49 = roster(49, null)
        assertTrue(PhoneSceneMotion().frame(at48, 0.0, true).dust.isEmpty())
        assertFalse(PhoneSceneMotion().frame(at49, 0.0, true).dust.isEmpty())
        val home = at49.computers.first { it.id == "home" }
        assertEquals(PhoneLargeFleet.tuning.outerRadiusPx * PhoneSceneRoster.ringScale, home.radius, 1e-9)
    }

    /** Later arrivals never postpone the moment the 49th crewmate has earned. */
    @Test
    fun glideStartsWithTheNextSparkStillInFlight() {
        val motion = PhoneSceneMotion(); val start = roster(48, null); val first = roster(49, null); val both = roster(50, null)
        val duration = CharacterCatalog.shared.orbit["spawnMs"]!! / 1000
        motion.frame(start, 0.0, true)
        motion.frame(first, 1.0, false)
        motion.frame(both, 1 + duration / 2, false)
        motion.frame(both, 1 + duration + 0.01, false)
        val frame = motion.frame(both, 1 + duration + 0.05, false)
        assertTrue(frame.glyphs.first { it.taskId == "crew-49" }.unfold < 1)
        assertTrue(frame.glyphs.first { it.taskId == "crew-48" }.orbit!!.galaxy > 0)
    }

    /** Out of reach holds the last scene, including a partly formed galaxy; removing a group forgets it. */
    @Test
    fun awayGroupFreezesThenReturnsWithoutItsOldGalaxy() {
        val motion = PhoneSceneMotion(); val full = roster(49, "studio"); val less = roster(48, "studio")
        motion.frame(full, 0.0, true)
        motion.frame(less, 0.05, false)
        val showing = motion.frame(less, 0.1, false)
        val away = roster(48, "studio", inReach = false)
        val frozen = motion.frame(away, 1.0, false)
        val later = motion.frame(away, 2.0, false)
        val mote = showing.dust.firstOrNull(); assertNotNull(mote); mote!!
        for (held in listOf(frozen, later)) {
            val dim = held.dust.first()
            assertEquals(mote.point, dim.point)
            assertEquals(mote.alpha * 0.45, dim.alpha, 1e-8)
        }
        motion.frame(roster(0, null), 2.01, false)
        assertTrue(motion.frame(roster(1, "studio"), 2.02, false).dust.isEmpty())
    }

    /** Each warp contracts the galaxy by the same fraction as the base orbits before applying its rider effect. */
    @Test
    fun warpsDrawInTheGalaxyRiders() {
        val stage = roster(49, null)
        for ((variant, drawIn) in listOf(Fidget.TUNNEL to 0.12, Fidget.SPHERE to 0.05)) {
            val motion = PhoneSceneMotion()
            motion.frame(stage, 0.0, true)
            val pose = CharacterPose(mode = Mode.FIDGET, progress = 0.14, variant = variant, milliseconds = 1000.0)
            val warp = CharacterWarp.frame(pose, 280 * 0.27)!!
            val frame = motion.frame(stage, 0.016, false, warp = warp)
            val rider = frame.glyphs.first { it.taskId == "crew-0" }
            val projected = PhoneSceneRoster.projected(rider.orbit!!, if (variant == Fidget.TUNNEL) warp.k else 0.0)
            val scale = 1 - drawIn * warp.k
            val expected = rider.copy()
            expected.point = Pt(rider.center.x + projected.point.x * scale, rider.center.y + projected.point.y * scale)
            expected.depth = 0.5 + (projected.depth - 0.5) * scale
            CharacterWarp.ride(expected, 0, 49, rider.center, warp, PhoneSceneRoster.ringScale)
            assertEquals("$variant", expected.point.x, rider.point.x, 1e-8)
            assertEquals("$variant", expected.point.y, rider.point.y, 1e-8)
            assertEquals("$variant", expected.depth, rider.depth, 1e-8)
        }
    }
}
