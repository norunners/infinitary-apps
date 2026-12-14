package com.getinfinitary.app.scene

import com.getinfinitary.app.scene.CharacterMachine.Fidget
import com.getinfinitary.app.scene.CharacterMachine.Mode
import com.getinfinitary.kit.get
import com.getinfinitary.kit.list
import com.getinfinitary.kit.numeric
import com.getinfinitary.kit.whole
import kotlinx.serialization.json.JsonElement
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import kotlin.math.cos
import kotlin.math.hypot
import kotlin.math.min
import kotlin.math.sin

/**
 * Replay the desktop traces from generate-phone-scene.ts. The supernova fidget plays on the phone as on the Mac (the
 * captain's ask: one more fidget for the first mate, somewhat like a supernova explosion, approved reaching through the
 * crew): its curves, eyes, vertices and crew kick replay the desktop's own readings, and played through the crew scene it
 * kicks and lights only the home crew, each ending on its seat (PhoneSupernovaTests).
 */
class PhoneSupernovaTest {
    init { SceneFixtures.install() }

    private fun JsonElement?.doubles(key: String): List<Double> = this[key].list.map { it.numeric!! }

    @Test
    fun theSupernovaReplaysTheDesktopsReadings() {
        val readings = SceneFixtures.readings("PhoneSupernovaTraces").list
        assertFalse(readings.isEmpty())
        val c = 100.0; val r = 27.0; val close = 0.000001
        for (reading in readings) {
            val et = reading["et"].numeric!!; val label = "at $et"
            assertEquals(label, reading["collapse"].numeric!!, CharacterSupernova.collapse(et), close)
            assertEquals(label, reading["front"].numeric!!, CharacterSupernova.front(et), close)
            assertEquals(label, reading["fade"].numeric!!, CharacterSupernova.fade(et), close)
            assertEquals(label, reading["flash"].numeric!!, CharacterSupernova.flash(et), close)
            assertEquals(label, reading["pulsar"].numeric!!, CharacterSupernova.pulsar(et), close)
            val body = CharacterSupernova.body(et); val eyes = CharacterSupernova.eyes(et)
            for ((mine, theirs) in listOf(body.squeeze, body.spin, body.glow).zip(reading.doubles("body"))) assertEquals(label, theirs, mine, close)
            val eyeReadings = listOf(eyes.look.first, eyes.look.second, eyes.lid, eyes.wide, eyes.gather)
            for ((mine, theirs) in eyeReadings.zip(reading.doubles("eyes"))) assertEquals(label, theirs, mine, close)
            val rank = reading["rank"].list.map { it.whole!! }; val points = reading["points"].list
            val progress = reading.doubles("progress"); val scale = reading.doubles("scale"); val white = reading.doubles("white")
            var trails = 0
            for (i in 0 until 16) {
                val base = Pt(c + cos(i * 0.4) * r, c + sin(i * 0.7) * r)
                val v = CharacterSupernova.vertex(i, rank[i].toDouble(), base, et, c, r, 3.5)
                val at = "$label vertex $i"
                assertEquals(at, points[i].list[0].numeric!!, v.point.x, close)
                assertEquals(at, points[i].list[1].numeric!!, v.point.y, close)
                assertEquals(at, progress[i], v.progress, close)
                assertEquals(at, scale[i], v.scale, close)
                assertEquals(at, white[i], v.white, close)
                if (v.trail != null) trails += 1
            }
            assertEquals(label, reading["trails"].whole, trails)
            val frame = CharacterSupernova.Frame(et, 3.5, 1.0, 81.0, 0.0)
            for ((d, theirs) in listOf(0.0, 60.0, 120.0, 180.0, 240.0).zip(reading.doubles("kick"))) {
                assertEquals("$label $d px out", theirs, CharacterSupernova.kick(d, frame), close)
            }
        }
    }

    private class Played(val moved: Double, val lit: Double, val last: PhoneSceneMotion.Frame, val motion: PhoneSceneMotion)

    /**
     * Plays one supernova to `endAt` seconds, or the whole of it, and then a second more, beside a scene with none.
     * Returns how far the home crew were kicked and how far each lit up, and checks other computers' crew stay put.
     */
    private fun play(roster: PhoneSceneRoster, endAt: Double? = null): Played {
        val bursting = PhoneSceneMotion(); val still = PhoneSceneMotion()
        val seconds = CharacterCatalog.shared.fidgets["supernova"]!! / 1000; val end = endAt ?: seconds
        var moved = 0.0; var lit = 0.0; var last: PhoneSceneMotion.Frame? = null
        for (step in 0..((end + 1) * 60).toInt()) {
            val now = step.toDouble() / 60
            val pose = CharacterPose(mode = Mode.FIDGET, progress = min(1.0, now / seconds), variant = Fidget.SUPERNOVA, milliseconds = now * 1000)
            if (now >= end) { pose.mode = Mode.IDLE; pose.variant = null }
            val a = bursting.frame(roster, now, false, supernova = CharacterSupernova.frame(pose, 280 * 0.27))
            val b = still.frame(roster, now, false)
            val alone = b.glyphs.associateBy { it.taskId }
            for (glyph in a.glyphs) {
                val other = alone.getValue(glyph.taskId)
                if (glyph.taskId.startsWith("studio")) {
                    assertEquals("${glyph.taskId} at $now", other.point.x, glyph.point.x, 0.000001)
                    assertEquals("${glyph.taskId} at $now", other.point.y, glyph.point.y, 0.000001)
                    assertEquals("${glyph.taskId} at $now", 0.0, glyph.flash, 0.0)
                } else {
                    moved = maxOf(moved, hypot(glyph.point.x - other.point.x, glyph.point.y - other.point.y))
                    lit = maxOf(lit, glyph.flash)
                }
            }
            last = a
        }
        return Played(moved, lit, last!!, bursting)
    }

    private fun assertSeated(frame: PhoneSceneMotion.Frame, roster: PhoneSceneRoster, label: String) {
        val home = roster.computers.first { it.id == "home" }
        for (glyph in frame.glyphs.filter { it.taskId.startsWith("home") }) {
            val seat = home.book.crew.getValue(glyph.taskId); val orbit = glyph.orbit!!
            assertEquals("$label ${glyph.taskId}'s orbit", seat.plane, SeatBook.swiftRound(orbit.plane).toInt())
            val drawn = PhoneSceneRoster.projected(orbit)
            assertEquals("$label ${glyph.taskId}", glyph.center.x + drawn.point.x, glyph.point.x, 0.5)
            assertEquals("$label ${glyph.taskId}", glyph.center.y + drawn.point.y, glyph.point.y, 0.5)
            assertEquals("$label ${glyph.taskId}", 0.0, glyph.flash, 0.0)
        }
    }

    @Test
    fun theBlastKicksOnlyTheHomeCrewAndEachEndsOnItsSeat() {
        val roster = SceneBoards.crew(home = 8, remote = 3)
        val played = play(roster)
        assertTrue("the front kicks the home crew outward", played.moved > 10)
        assertTrue("the flash lights the home crew", played.lit > 0.5)
        assertNull("the supernova has ended", played.motion.supernova)
        assertSeated(played.last, roster, "played whole")
    }

    @Test
    fun aSupernovaCutShortLetsTheCrewGoHome() {
        val roster = SceneBoards.crew(home = 8, remote = 3)
        val seconds = CharacterCatalog.shared.fidgets["supernova"]!! / 1000
        // Cut while the front is still passing the crew.
        val played = play(roster, endAt = seconds * 0.3)
        assertTrue("the front reached the crew before the cut", played.moved > 5)
        assertNull("the release has ended", played.motion.supernova)
        assertSeated(played.last, roster, "cut short")
    }
}
