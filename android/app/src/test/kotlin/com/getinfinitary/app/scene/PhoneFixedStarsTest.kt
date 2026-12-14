package com.getinfinitary.app.scene

import com.getinfinitary.app.scene.CharacterMachine.Fidget
import com.getinfinitary.app.scene.CharacterMachine.Mode
import com.getinfinitary.kit.get
import com.getinfinitary.kit.list
import com.getinfinitary.kit.numeric
import com.getinfinitary.kit.text
import com.getinfinitary.kit.whole
import kotlinx.serialization.json.JsonObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertTrue
import org.junit.Test
import kotlin.math.PI
import kotlin.math.atan2
import kotlin.math.cos
import kotlin.math.hypot
import kotlin.math.sin

/**
 * Replay the desktop traces from generate-phone-scene.ts. The captain approved the fixed stars - every crewmate pinned in
 * the Tasks list leaves its orbit for a place in the upper-left sky, lit by a glint - reaching the phone's scene from the
 * same numbers as the desktop (PhoneFixedStarsTests): the constellation's places, the settled stages, a steady settled
 * frame, and a pin that eases out, holds through a warp and eases back.
 */
class PhoneFixedStarsTest {
    init { SceneFixtures.install() }

    private val readings = SceneFixtures.readings("PhoneFixedStars")

    /** The board the phone reads: `crew` crewmates in creation order on one computer, `pinned` pinned in that order. */
    private fun board(crew: Int, pinned: List<String>, device: String? = null, seq: Int = 1, waits: Map<String, String> = emptyMap()): SceneBoard {
        val tasks = (1..crew).map { i ->
            val id = "crew-$i"
            SceneBoards.task(id, createdAt = i.toDouble()).apply {
                val at = pinned.indexOf(id)
                if (at >= 0) put("pinnedAt", (100 + at).toDouble())
                waits[id]?.let { blocker ->
                    put("blockedBy", listOf(blocker)); put("activity", "idle")
                    put("workPosture", mapOf("state" to "idle", "reason" to "dependency"))
                }
                device?.let { put("executionDeviceId", it) }
            }
        }
        return SceneBoards.board(seq, tasks)
    }

    private fun read(cache: PhoneSceneRoster.Cache, board: SceneBoard): PhoneSceneRoster =
        cache.read(board, SceneBoards.studio, "Mac", true, 1, board.seq)

    /** A point drawn on an orbit, back on that orbit's own circle: its angle and its radius. */
    private fun polar(point: Pt, plane: Int): Pair<Double, Double> {
        val p = CharacterCatalog.shared.planes[plane]; val incline = p.inclination * PI / 180
        val u = point.x * cos(p.node) + point.y * sin(p.node); val v = (-point.x * sin(p.node) + point.y * cos(p.node)) / cos(incline)
        return atan2(v, u) to hypot(u, v)
    }

    /** The crew still seated on each orbit sit evenly round it, at its size, with the stars' seats closed up. */
    private fun evenlySeated(frame: PhoneSceneMotion.Frame, computer: PhoneSceneRoster.Computer, stars: Set<String>, label: String) {
        val share = computer.share * PhoneSceneRoster.ringScale
        for (plane in CharacterCatalog.shared.planes.indices) {
            val seated = frame.glyphs.filter { computer.book.crew[it.taskId]?.plane == plane && it.taskId !in stars }
            val places = seated.map { polar(Pt((it.point.x - it.center.x) / share, (it.point.y - it.center.y) / share), plane) }
            for (place in places) {
                assertEquals("$label: orbit $plane's size", PhoneSceneRoster.desktopRadius(plane, computer.book.counts), place.second, 1e-5)
            }
            val angles = places.map { it.first }.sorted()
            for ((i, angle) in angles.withIndex()) {
                val next = angles[(i + 1) % angles.size] + if (i == angles.size - 1) 2 * PI else 0.0
                assertEquals("$label: orbit $plane's spacing", 2 * PI / angles.size, next - angle, 1e-6)
            }
        }
    }

    /** The constellation's places over every crew size and star count the desktop recorded, and its hairline. */
    @Test
    fun placesMatchTheDesktop() {
        val places = readings["places"].list
        assertFalse(places.isEmpty())
        for (reading in places) {
            val count = reading["count"].whole!!; val crew = reading["crew"].whole!!
            val label = "$count stars over $crew crew"
            val book = SeatBook((1..crew).map { "crew-$it" }, emptyList())
            val orbits = PhoneFixedStars.orbits(book.counts)
            val desktopOrbits = reading["orbits"].list
            assertEquals(label, desktopOrbits.map { it["plane"].whole }, orbits.map { it.plane })
            for ((orbit, desktop) in orbits.zip(desktopOrbits)) assertEquals(label, desktop["radius"].numeric!!, orbit.radius, 1e-5)
            val placed = PhoneFixedStars.places(count, orbits)
            val points = reading["points"].list
            assertEquals(label, points.size, placed.points.size)
            for ((point, desktop) in placed.points.zip(points)) {
                assertEquals(label, desktop.list[0].numeric!!, point.x, 1e-4)
                assertEquals(label, desktop.list[1].numeric!!, point.y, 1e-4)
            }
            assertEquals(label, reading["joins"].list.map { j -> j.list.map { it.whole } }, placed.joins.map { listOf(it.first, it.second) })
        }
    }

    /**
     * A settled stage hangs each pinned crewmate where the desktop does, at the phone's scale, joins them as it does, and
     * closes the gaps they leave on the orbits; another computer's group hangs its own constellation at its share.
     */
    @Test
    fun pinnedCrewLeaveTheirSeatsForTheDesktopsPlaces() {
        val stages = readings["stages"].list
        assertFalse(stages.isEmpty())
        for (stage in stages) {
            val crew = stage["crew"].whole!!; val pinned = stage["pinned"].list.map { it.text!! }
            for (device in listOf(null, "studio")) {
                val label = "$crew crew, ${pinned.size} pinned, on ${device ?: "home"}"
                val roster = read(PhoneSceneRoster.Cache(), board(crew, pinned, device))
                val computer = roster.computers.first { it.id == (device ?: "home") }
                assertEquals(label, pinned, computer.pinned)
                val frame = PhoneSceneMotion().frame(roster, 0.0, true)
                val share = computer.share * PhoneSceneRoster.ringScale
                val byID = frame.glyphs.associateBy { it.taskId }
                for ((id, desktop) in stage["stars"] as JsonObject) {
                    val star = byID[id]; assertNotNull(label, star); star!!
                    assertEquals(label, 1.0, star.star, 0.0)
                    assertEquals("$label: a settled frame holds the glint steady", 0.0, star.twinkle, 0.0)
                    assertEquals("$label: $id", desktop.list[0].numeric!!, (star.point.x - star.center.x) / share, 1e-4)
                    assertEquals("$label: $id", desktop.list[1].numeric!!, (star.point.y - star.center.y) / share, 1e-4)
                    assertEquals(label, CharacterCatalog.shared.fixedStars.depth, star.depth, 1e-9)
                }
                for (glyph in frame.glyphs.filter { it.taskId !in pinned }) assertEquals(label, 0.0, glyph.star, 0.0)
                assertEquals(label, stage["joins"].list.map { j -> j.list.map { it.text } }, frame.starJoins.map { listOf(it.first, it.second) })
                // A star keeps its orbit: the orbits keep their size, and the crew left on them close up.
                assertEquals(label, crew, computer.book.counts.sum())
                evenlySeated(frame, computer, pinned.toSet(), label)
            }
        }
    }

    @Test
    fun aSettledFrameIsSteady() {
        val roster = read(PhoneSceneRoster.Cache(), board(8, listOf("crew-4", "crew-7")))
        val motion = PhoneSceneMotion()
        val first = motion.frame(roster, 1.0, true); val later = motion.frame(roster, 7.3, true)
        val a = first.glyphs.associateBy { it.taskId }
        for (glyph in later.glyphs.filter { it.star > 0 }) {
            val earlier = a.getValue(glyph.taskId)
            assertEquals(earlier.point, glyph.point)
            assertEquals(0.0, glyph.twinkle, 0.0); assertEquals(0.0, earlier.twinkle, 0.0)
        }
        assertEquals(2, later.glyphs.count { it.star == 1.0 })
    }

    /**
     * A newly pinned crewmate eases out to its place over a second or so, twinkling as it hangs; a wait on it neither
     * circles it nor makes it circle; it holds still through a warp while the rest ride; unpinned, it eases back to a
     * seat and the orbit spaces evenly again.
     */
    @Test
    fun aPinEasesOutHoldsThroughAWarpAndAnUnpinReturns() {
        val cache = PhoneSceneRoster.Cache(); val motion = PhoneSceneMotion()
        val waits = mapOf("crew-2" to "crew-4")
        val plain = read(cache, board(6, emptyList(), seq = 1, waits = waits))
        motion.frame(plain, 0.0, true)
        assertNotNull(motion.frame(plain, 0.016, false).links.firstOrNull())
        val pinned = read(cache, board(6, listOf("crew-4"), seq = 2, waits = waits))
        val first = motion.frame(pinned, 0.032, false).glyphs.first { it.taskId == "crew-4" }
        assertTrue("it eases out, never jumps", first.star < 0.2)
        var frame = motion.frame(pinned, 0.048, false)
        var now = 0.048
        while (now < 3) { now += 1.0 / 60; frame = motion.frame(pinned, now, false) }
        val held = frame.glyphs.first { it.taskId == "crew-4" }
        assertTrue(held.star > 0.99)
        assertNotEquals("a moving frame twinkles", 0.0, held.twinkle, 0.0)
        val home = pinned.computers.first()
        val place = PhoneFixedStars.places(1, PhoneFixedStars.orbits(home.book.counts)).points[0]
        assertEquals(place.x, (held.point.x - held.center.x) / PhoneSceneRoster.ringScale, 0.5)
        assertEquals(place.y, (held.point.y - held.center.y) / PhoneSceneRoster.ringScale, 0.5)
        // The wait on the star keeps its slot and its arrow: no circle round a star.
        val waiting = frame.glyphs.first { it.taskId == "crew-2" }
        assertEquals(0.0, waiting.star, 0.0)
        val drawn = PhoneSceneRoster.projected(waiting.orbit!!)
        assertEquals("the waiting crewmate stays on its orbit", waiting.center.x + drawn.point.x, waiting.point.x, 0.5)
        assertEquals(1, frame.links.size)
        val seconds = CharacterCatalog.shared.fidgets[Fidget.TUNNEL.raw]!! / 1000
        var moved = 0.0; var drift = 0.0
        val rest = frame.glyphs.associate { it.taskId to it.point }
        for (step in 1..(seconds * 60 * 0.6).toInt()) {
            val at = now + step.toDouble() / 60
            val pose = CharacterPose(mode = Mode.FIDGET, progress = step.toDouble() / 60 / seconds, variant = Fidget.TUNNEL, milliseconds = at * 1000)
            val riding = motion.frame(pinned, at, false, warp = CharacterWarp.frame(pose, 280 * 0.27))
            for (glyph in riding.glyphs) {
                val before = rest.getValue(glyph.taskId)
                if (glyph.taskId == "crew-4") {
                    drift = maxOf(drift, hypot(glyph.point.x - before.x, glyph.point.y - before.y))
                    assertTrue(glyph.streak.isEmpty())
                } else moved = maxOf(moved, hypot(glyph.point.x - before.x, glyph.point.y - before.y))
            }
            if (motion.warp != null) assertEquals("the star rides no warp", 5, motion.riders)
            now = at
        }
        assertTrue("the star holds still through the warp", drift < 0.5)
        assertTrue("the rest ride the warp", moved > 20)
        val unpinned = read(cache, board(6, emptyList(), seq = 3, waits = waits))
        val leaving = motion.frame(unpinned, now + 1.0 / 60, false).glyphs.first { it.taskId == "crew-4" }
        assertTrue("it eases back, never jumps", leaving.star > 0.5)
        val back = motion.frame(unpinned, now + 0.1, true)
        assertTrue(back.glyphs.all { it.star == 0.0 })
        assertTrue(back.starJoins.isEmpty())
        evenlySeated(back, unpinned.computers.first(), setOf("crew-2"), "unpinned")
    }

    /**
     * The fixed stars take the Tasks list's Pinned order - priority, then pin time - so a later pin of a more urgent
     * task stands before an earlier, plainer one in both places (INF-11097's question 2; PhoneSceneRoster on the iPhone).
     */
    @Test
    fun pinnedStarsFollowTheTasksListsPriorityOrder() {
        val tasks = listOf(
            SceneBoards.task("plain", createdAt = 1.0, extra = arrayOf("pinnedAt" to 100.0, "priority" to 2)),
            SceneBoards.task("urgent", createdAt = 2.0, extra = arrayOf("pinnedAt" to 101.0, "priority" to 0)),
        )
        val board = SceneBoards.board(1, tasks)
        assertEquals(listOf("urgent", "plain"), board.pinnedOrder)
        assertEquals(listOf("urgent", "plain"), read(PhoneSceneRoster.Cache(), board).computers.first().pinned)
    }
}
