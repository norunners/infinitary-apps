package com.getinfinitary.app.scene

import com.getinfinitary.app.scene.CharacterMachine.Fidget
import com.getinfinitary.app.scene.CharacterMachine.Mode
import com.getinfinitary.kit.get
import com.getinfinitary.kit.list
import com.getinfinitary.kit.numeric
import com.getinfinitary.kit.text
import com.getinfinitary.kit.whole
import kotlinx.serialization.json.JsonElement
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import kotlin.math.hypot
import kotlin.math.min

/**
 * Replay the desktop traces from generate-phone-scene.ts. The meteor fidgets play on the phone as on the Mac (the
 * captain's ask: a few meteor shower fidgets for the first mate that look pleasing and inspire awe; the approved plan
 * lights only the crew circling the first mate and moves none of them): the carriage, eyes, lights, storm points and crew
 * light replay the desktop's own readings, and played through the crew scene they light only the home crew, move none
 * and let their light go when cut short (PhoneMeteorsTests).
 */
class PhoneMeteorsTest {
    init { SceneFixtures.install() }

    private fun JsonElement?.doubles(key: String): List<Double> = this[key].list.map { it.numeric!! }

    @Test
    fun theMeteorsReplayTheDesktopsReadings() {
        val readings = SceneFixtures.readings("PhoneMeteorsTraces").list
        assertEquals(setOf("shower", "storm", "fireball"), readings.map { it["variant"].text }.toSet())
        val close = 0.000001
        val crew = listOf(0.0 to 0.0, 110.0 to -40.0, -150.0 to 60.0, 40.0 to 180.0, -90.0 to -200.0, 220.0 to 90.0)
        for (reading in readings) {
            val variant = Fidget.of(reading["variant"].text!!)!!; val et = reading["et"].numeric!!
            val label = "${variant.raw} at $et"
            val rank = reading["rank"].list.map { it.whole!! }; val home = reading.doubles("home")
            val flights = if (variant == Fidget.STORM) CharacterMeteors.flights(et, rank, home) else emptyList()
            val desktopFlights = reading["flights"].list
            assertEquals(label, desktopFlights.size, flights.size)
            for ((mine, theirs) in flights.zip(desktopFlights)) {
                for ((a, b) in listOf(mine.i.toDouble(), mine.x, mine.y, mine.dn).zip(theirs.list)) assertEquals(label, b.numeric!!, a, close)
            }
            val sky = CharacterMeteors.lights(variant, et, flights)
            assertEquals(label, reading["lights"].whole, sky.lights.size)
            for ((a, b) in listOf(sky.watch.x, sky.watch.y, sky.watch.v).zip(reading.doubles("watch"))) assertEquals(label, b, a, close)
            for ((at, theirs) in crew.zip(reading.doubles("lit"))) {
                assertEquals("$label at ${at.first}, ${at.second}", theirs, CharacterMeteors.lit(sky.lights, at.first, at.second), close)
            }
            val body = CharacterMeteors.body(variant, et)
            for ((a, b) in listOf(body.hush, body.spin, body.follow, body.wish).zip(reading.doubles("body"))) assertEquals(label, b, a, close)
            val landed = if (variant == Fidget.STORM) CharacterMeteors.landed(et, rank, home) else null
            val eyes = CharacterMeteors.eyes(variant, et, sky.watch, landed, 280 * 0.27)
            val eyeReadings = listOf(eyes.look.first, eyes.look.second, eyes.lid, eyes.wide, eyes.happy)
            for ((a, b) in eyeReadings.zip(reading.doubles("eyes"))) assertEquals(label, b, a, close)
            if (variant != Fidget.STORM) continue
            val progress = reading.doubles("progress"); val scale = reading.doubles("scale")
            val fade = reading.doubles("fade"); val white = reading.doubles("white")
            var glints = 0
            for (i in 0 until 16) {
                val v = CharacterMeteors.stormVertex(rank[i], et); val at = "$label point $i"
                assertEquals(at, progress[i], v.progress, close)
                assertEquals(at, scale[i], v.scale, close)
                assertEquals(at, fade[i], v.fade, close)
                assertEquals(at, white[i], v.white, close)
                if (v.glint != null) glints += 1
            }
            assertEquals(label, reading["glints"].whole, glints)
        }
    }

    private class Played(val moved: Double, val lit: Double, val last: PhoneSceneMotion.Frame, val still: PhoneSceneMotion.Frame, val motion: PhoneSceneMotion)

    /**
     * Plays one meteor fidget to `endAt` seconds, or the whole of it, and then a second more, beside a scene with none.
     * Returns how far any crewmate moved and how brightly the home crew lit, and checks other computers' crew stay dark.
     */
    private fun play(variant: Fidget, roster: PhoneSceneRoster, endAt: Double? = null): Played {
        val raining = PhoneSceneMotion(); val still = PhoneSceneMotion()
        val seconds = CharacterCatalog.shared.fidgets[variant.raw]!! / 1000; val end = endAt ?: seconds
        val home = List(32) { 20.0 }
        var moved = 0.0; var lit = 0.0; var last: PhoneSceneMotion.Frame? = null; var alone: PhoneSceneMotion.Frame? = null
        for (step in 0..((end + 1) * 60).toInt()) {
            val now = step.toDouble() / 60
            val pose = CharacterPose(mode = Mode.FIDGET, progress = min(1.0, now / seconds), variant = variant, milliseconds = now * 1000)
            if (now >= end) { pose.mode = Mode.IDLE; pose.variant = null }
            val a = raining.frame(roster, now, false, meteors = CharacterMeteors.frame(pose, 280 * 0.27, home))
            val b = still.frame(roster, now, false)
            val twin = b.glyphs.associateBy { it.taskId }
            for (glyph in a.glyphs) {
                val other = twin.getValue(glyph.taskId)
                moved = maxOf(moved, hypot(glyph.point.x - other.point.x, glyph.point.y - other.point.y))
                if (glyph.taskId.startsWith("studio")) assertEquals("${glyph.taskId} at $now", other.flash, glyph.flash, 0.0)
                else lit = maxOf(lit, glyph.flash - other.flash)
            }
            last = a; alone = b
        }
        return Played(moved, lit, last!!, alone!!, raining)
    }

    private fun assertAsTwin(frame: PhoneSceneMotion.Frame, twin: PhoneSceneMotion.Frame, label: String) {
        val other = twin.glyphs.associateBy { it.taskId }
        for (glyph in frame.glyphs) assertEquals("$label ${glyph.taskId}", other[glyph.taskId]?.flash, glyph.flash)
    }

    @Test
    fun theMeteorsLightOnlyTheHomeCrewAndMoveNone() {
        val roster = SceneBoards.crew(home = 12, remote = 3)
        for (variant in listOf(Fidget.SHOWER, Fidget.STORM, Fidget.FIREBALL)) {
            val played = play(variant, roster)
            assertEquals("$variant moves no crewmate", 0.0, played.moved, 0.000001)
            assertTrue("$variant lights the home crew it passes", played.lit > 0.3)
            assertNull("$variant has ended", played.motion.meteors)
            assertAsTwin(played.last, played.still, "$variant played whole")
        }
    }

    @Test
    fun aMeteorFidgetCutShortLetsItsLightGo() {
        val roster = SceneBoards.crew(home = 12, remote = 3)
        val seconds = CharacterCatalog.shared.fidgets["fireball"]!! / 1000
        val played = play(Fidget.FIREBALL, roster, endAt = seconds * 0.4)
        assertNull("the release has ended", played.motion.meteors)
        assertAsTwin(played.last, played.still, "cut short")
    }
}
