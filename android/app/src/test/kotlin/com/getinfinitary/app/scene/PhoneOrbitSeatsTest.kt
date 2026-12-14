package com.getinfinitary.app.scene

import com.getinfinitary.kit.get
import com.getinfinitary.kit.list
import com.getinfinitary.kit.numeric
import com.getinfinitary.kit.text
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertTrue
import org.junit.Test
import kotlin.math.PI
import kotlin.math.abs
import kotlin.math.atan2
import kotlin.math.cos
import kotlin.math.hypot
import kotlin.math.sin

/**
 * Port the crew scene's painters and replay the desktop traces from generate-phone-scene.ts. The iPhone's own intent
 * (PhoneOrbitSeatsTests): the captain asked the phone's orbits to work as the desktop's updated ones do, so the desktop's
 * own seat choices, recorded through arrivals and departures, are replayed through the phone's roster and scene, a read
 * of the board per step.
 */
class PhoneOrbitSeatsTest {
    init { SceneFixtures.install() }

    private class Step(json: JsonElement) {
        val arrive = json["arrive"].list.map { it.text!! }
        val leave = json["leave"].list.map { it.text!! }
        val program = json["program"]?.takeIf { it is JsonObject }?.let { it["id"].text!! to it["parts"].list.map { p -> p.text!! } }
        val crew: Map<String, List<Double>>? = (json["crew"] as? JsonObject)?.mapValues { (_, v) -> v.list.map { it.numeric!! } }
        val marks: Map<String, List<Double>> = (json["marks"] as? JsonObject)?.mapValues { (_, v) -> v.list.map { it.numeric!! } }.orEmpty()
        val outer = json["outer"].numeric
    }

    private fun steps(name: String) = SceneFixtures.readings("PhoneOrbitSeats")[name].list.map(::Step)

    /** The board the phone reads after each step: the crew in arrival order, on one computer, and the program while it runs. */
    private fun board(
        crew: List<String>, arrived: Map<String, Int>, program: Pair<String, List<String>>?, device: String?, seq: Int,
        waits: Map<String, String> = emptyMap(), reviews: Map<String, String> = emptyMap(),
    ): SceneBoard {
        val tasks: MutableList<Map<String, Any?>> = crew.map { id ->
            SceneBoards.task(id, createdAt = (arrived[id] ?: 0).toDouble()).apply {
                waits[id]?.let { blocker ->
                    put("blockedBy", listOf(blocker)); put("activity", "idle")
                    put("workPosture", mapOf("state" to "idle", "reason" to "dependency"))
                }
                reviews[id]?.let { put("reviewOf", it) }
                device?.let { put("executionDeviceId", it) }
                if (program != null && id in program.second) put("parentId", program.first)
            }
        }.toMutableList()
        if (program != null) {
            tasks += SceneBoards.task(program.first, "p", 0.0, "program" to true).apply { remove("activity") }
        }
        return SceneBoards.board(seq, tasks)
    }

    private class Polar(val angle: Double, val radius: Double)

    /** A point drawn on an orbit, back on that orbit's own circle: its angle and its radius. */
    private fun polar(point: Pt, plane: Int): Polar {
        val p = CharacterCatalog.shared.planes[plane]; val incline = p.inclination * PI / 180
        val u = point.x * cos(p.node) + point.y * sin(p.node); val v = (-point.x * sin(p.node) + point.y * cos(p.node)) / cos(incline)
        return Polar(atan2(v, u), hypot(u, v))
    }

    /** A point drawn in the galaxy, back on the galaxy's own plane: its angle and its distance out. */
    private fun onGalaxy(point: Pt): Polar {
        val t = PhoneLargeFleet.tuning
        val u = point.x * cos(t.node) + point.y * sin(t.node); val v = (-point.x * sin(t.node) + point.y * cos(t.node)) / cos(t.tiltDeg * PI / 180)
        return Polar(atan2(v, u), hypot(u, v))
    }

    private fun local(glyph: SceneGlyph, share: Double) = Pt((glyph.point.x - glyph.center.x) / share, (glyph.point.y - glyph.center.y) / share)

    /** Each orbit's crew on its own arm, at the desktop's distances out, every one on the arm's spiral. */
    private fun galaxy(frame: PhoneSceneMotion.Frame, computer: PhoneSceneRoster.Computer, desktop: Map<String, List<Double>>, share: Double, label: String) {
        val t = PhoneLargeFleet.tuning; val sweep = t.sweepTurns * 2 * PI; val span = t.outerRadiusPx - t.innerRadiusPx
        for (plane in CharacterCatalog.shared.planes.indices) {
            val expected = desktop.values.filter { it[0].toInt() == plane }.map { onGalaxy(Pt(it[1], it[2])).radius }.sorted()
            val places = frame.glyphs.filter { computer.book.crew[it.taskId]?.plane == plane }.map { onGalaxy(local(it, share)) }
            assertEquals("$label: crew on arm $plane", expected.size, places.size)
            for ((phone, desk) in places.map { it.radius }.sorted().zip(expected)) assertEquals("$label: arm $plane's spacing", desk, phone, 1e-4)
            // A settled scene's galaxy has not turned, so each arm starts where the desktop's starts.
            for (place in places) {
                val start = place.angle - (place.radius - t.innerRadiusPx) / span * sweep - t.armStarts[plane]
                assertEquals("$label: on arm $plane's spiral", 0.0, atan2(sin(start), cos(start)), 1e-6)
            }
        }
    }

    private fun replay(name: String, device: String? = null) {
        val steps = steps(name)
        assertTrue(steps.isNotEmpty())
        // The phone draws the desktop's ring at its own scale, so the eight crewmates of the captain's ask fit a phone.
        val share = (if (device == null) 1.0 else CharacterCatalog.shared.ring["remoteShare"]!!) * PhoneSceneRoster.ringScale
        val cache = PhoneSceneRoster.Cache(); val motion = PhoneSceneMotion()
        cache.read(board(emptyList(), emptyMap(), null, device, 0), SceneBoards.studio, "Mac", true, 1, 0)
        val present = ArrayList<String>(); val arrived = HashMap<String, Int>()
        for ((index, step) in steps.withIndex()) {
            present.removeAll { it in step.leave }
            for (id in step.arrive) { present += id; arrived[id] = arrived.size + 1 }
            val seq = index + 1
            val roster = cache.read(board(present, arrived, step.program, device, seq), SceneBoards.studio, "Mac", true, 1, seq)
            val crew = step.crew ?: continue
            if (present.isEmpty()) continue
            val computer = roster.computers.firstOrNull { it.id == (device ?: "home") }
            assertNotNull(computer); computer!!
            val frame = motion.frame(roster, 0.0, true)
            val label = "$name step ${index + 1}"
            assertEquals(label, present.toSet(), computer.book.crew.keys)
            for ((id, reading) in crew) assertEquals("$label: $id's orbit", reading[0].toInt(), computer.book.crew[id]?.plane)
            val marks = frame.marks.filter { it.computerID == computer.id }
            assertEquals(label, step.marks.keys, marks.map { it.task.id }.toSet())
            // Past 48 crew each orbit's crew sit along its own arm of the galaxy, where the desktop seats them.
            if (PhoneLargeFleet.large(present.size)) {
                galaxy(frame, computer, crew, share, label)
            } else {
                // Each orbit has the desktop's size, its crew and program rings evenly spaced around it. Which of several
                // equal gaps a newcomer takes rests on the last bit of the desktop's rounding, so the turn of the whole
                // orbit is not compared.
                for (plane in CharacterCatalog.shared.planes.indices) {
                    val desktop = crew.values.filter { it[0].toInt() == plane }.map { Pt(it[1], it[2]) }
                    val expected = desktop.firstOrNull()?.let { polar(it, plane).radius } ?: continue
                    val parts = step.program?.second.orEmpty().toSet()
                    val points = frame.glyphs.filter { computer.book.crew[it.taskId]?.plane == plane && it.taskId !in parts }
                        .map { local(it, share) }.toMutableList()
                    assertEquals("$label: crew on orbit $plane", desktop.size, points.size)
                    if (plane == 0) points += marks.map { Pt((it.point.x - it.center.x) / share, (it.point.y - it.center.y) / share) }
                    val places = points.map { polar(it, plane) }
                    for (place in places) assertEquals("$label: orbit $plane's size", expected, place.radius, 1e-4)
                    val angles = places.map { it.angle }.sorted()
                    for (i in 1 until angles.size) {
                        assertEquals("$label: orbit $plane's visible spacing", 2 * PI / places.size, angles[i] - angles[i - 1], 1e-6)
                    }
                }
            }
            if (computer.programs.isEmpty()) {
                assertEquals("$label: the area follows the first orbit", step.outer!! * share, computer.radius, 1e-4)
            }
        }
    }

    /** Growth, two orbits and no third, refills from the second orbit, and a new start from empty. */
    @Test fun homeSeatsMatchTheDesktop() = replay("ring")

    /** Another computer's group follows the same rule at the desktop's share of home's size. */
    @Test fun anotherComputerSeatsAtItsShare() = replay("ring", device = "studio")

    /** A program's ring sits on the first orbit; branch parts keep logical membership but no angular reservation. */
    @Test fun programRingSitsOnTheFirstOrbit() = replay("program")

    /** The iPhone's approved wait and review circles: only visible occupants take angular space, on both native devices. */
    @Test
    fun visibleSeatsCloseWaitAndReviewGapsAndOpenOnReturn() {
        val ids = (1..8).map { "crew-$it" }; val arrived = (1..8).associate { "crew-$it" to it }
        for (device in listOf(null, "studio")) {
            val cache = PhoneSceneRoster.Cache(); val motion = PhoneSceneMotion()
            fun read(seq: Int, waits: Map<String, String> = emptyMap(), reviews: Map<String, String> = emptyMap(), crew: List<String>? = null) =
                cache.read(board(crew ?: ids, arrived, null, device, seq, waits, reviews), SceneBoards.studio, "Mac", true, 1, seq)
            fun even(frame: PhoneSceneMotion.Frame, roster: PhoneSceneRoster, offMain: Set<String> = emptySet()) {
                val computer = roster.computers.first { it.id == (device ?: "home") }
                val share = computer.share * PhoneSceneRoster.ringScale
                for (plane in CharacterCatalog.shared.planes.indices) {
                    val glyphs = frame.glyphs.filter { computer.book.crew[it.taskId]?.plane == plane && it.taskId !in offMain }
                    val places = glyphs.map { polar(local(it, share), plane) }
                    val angles = places.map { it.angle }.sorted()
                    for (place in places) assertEquals(PhoneSceneRoster.desktopRadius(plane, computer.book.counts), place.radius, 1e-5)
                    for ((i, angle) in angles.withIndex()) {
                        val next = angles[(i + 1) % angles.size] + if (i == angles.size - 1) 2 * PI else 0.0
                        assertEquals("$device, orbit $plane", 2 * PI / angles.size, next - angle, 1e-6)
                    }
                }
            }
            val ordinary = read(1)
            even(motion.frame(ordinary, 0.0, true), ordinary)
            val waiting = read(2, waits = mapOf("crew-2" to "crew-1"))
            val waitFrame = motion.frame(waiting, 0.0, true)
            even(waitFrame, waiting, setOf("crew-2"))
            assertEquals(1, waitFrame.links.size)
            val review = read(3, reviews = mapOf("crew-2" to "crew-1"))
            even(motion.frame(review, 0.0, true), review, setOf("crew-2"))
            val returned = read(4)
            even(motion.frame(returned, 0.0, true), returned)
            val fallback = read(5, reviews = (2..5).associate { "crew-$it" to "crew-1" })
            even(motion.frame(fallback, 0.0, true), fallback)
            val departed = read(6, crew = ids.filter { it != "crew-2" })
            even(motion.frame(departed, 0.0, true), departed)
            // A fresh scene at restart resolves the same seven visible seats without a prior frame.
            even(PhoneSceneMotion().frame(waiting, 0.0, true), waiting, setOf("crew-2"))
        }
    }

    /**
     * The captain's ask: no box holds a crewmate in. Through a whole turn of its blocker on a crowded home, a waiter keeps
     * its full circle, even where the circle passes the scene's edge.
     */
    @Test
    fun waiterKeepsItsFullCircleThroughAWholeLoop() {
        for (count in listOf(19, 24)) {
            val crew = (1..count).map { "crew-$it" }; val arrived = crew.withIndex().associate { it.value to it.index + 1 }
            val roster = PhoneSceneRoster(board(crew, arrived, null, null, 1, waits = mapOf("crew-2" to "crew-1")), emptyList(), "Mac", true, 1)
            val computer = roster.computers.first { it.id == "home" }
            val plane = computer.book.crew["crew-1"]!!.plane
            val full = PhoneSceneCompanions.radius(computer.share)
            assertEquals(CharacterCatalog.shared.dependency["radiusPx"]!! * PhoneSceneRoster.ringScale * computer.share, full, 0.0)
            val cue = PhoneSceneCompanions.Cue("crew-1", 0, 1, true)
            val motion = PhoneSceneMotion(); val turn = 360 / abs(CharacterCatalog.shared.planes[plane].speedDegPerSec)
            // Settled frames seat the waiter exactly on its circle; follow its blocker through one loop.
            for (step in 0..(turn * 4).toInt()) {
                val now = step / 4.0; val frame = motion.frame(roster, now, true)
                val glyphs = frame.glyphs.associateBy { it.taskId }
                val waiter = glyphs["crew-2"]!!; val blocker = glyphs["crew-1"]!!
                val orbit = blocker.orbit; assertNotNull("$count crew at $now s", orbit)
                val expected = PhoneSceneCompanions.offset(cue, orbit!!, now, true, full).first
                assertEquals("$count crew at $now s", expected.x, waiter.point.x - blocker.point.x, 0.01)
                assertEquals("$count crew at $now s", expected.y, waiter.point.y - blocker.point.y, 0.01)
            }
        }
    }

    /** The captain's choice on the large fleet: in the galaxy a waiter's circle shrinks with its arm's glyphs, so it stays round its blocker as the arms fill. */
    @Test
    fun waiterCircleShrinksWithTheGalaxysGlyphs() {
        val count = 96; val crew = (1..count).map { "crew-$it" }; val arrived = crew.withIndex().associate { it.value to it.index + 1 }
        val roster = PhoneSceneRoster(board(crew, arrived, null, null, 1, waits = mapOf("crew-2" to "crew-1")), emptyList(), "Mac", true, 1)
        val computer = roster.computers.first { it.id == "home" }
        val plane = computer.book.crew["crew-1"]!!.plane
        val seats = computer.book.crew.count { it.value.plane == plane && it.key != "crew-2" }
        val share = PhoneLargeFleet.glyphShare(seats, computer.share, SceneGlyph.px(computer.id, computer.tasks.size, false), 1.0)
        assertTrue("$count crew fill the arm", share < 1)
        val radius = PhoneSceneCompanions.radius(computer.share) * share
        val cue = PhoneSceneCompanions.Cue("crew-1", 0, 1, true)
        val motion = PhoneSceneMotion()
        for (step in 0..40) {
            val now = step / 4.0; val frame = motion.frame(roster, now, true)
            val glyphs = frame.glyphs.associateBy { it.taskId }
            val waiter = glyphs["crew-2"]!!; val blocker = glyphs["crew-1"]!!
            val expected = PhoneSceneCompanions.offset(cue, blocker.orbit!!, now, true, radius).first
            assertEquals("at $now s", expected.x, waiter.point.x - blocker.point.x, 0.01)
            assertEquals("at $now s", expected.y, waiter.point.y - blocker.point.y, 0.01)
        }
    }

    /**
     * The captain's ask: "by default 8 crewmates should all be visible on a portrait screen". Through a whole turn of the
     * first orbit, every one of eight crewmates stays inside the narrowest portrait phone the scene is sized for, around home.
     */
    @Test
    fun eightCrewmatesFitTheNarrowestPortraitPhone() {
        val crew = (1..8).map { "crew-$it" }; val arrived = crew.withIndex().associate { it.value to it.index + 1 }
        val roster = PhoneSceneRoster(board(crew, arrived, null, null, 1), emptyList(), "Mac", true, 1)
        val motion = PhoneSceneMotion(); val half = PhoneSceneRoster.NARROWEST_PORTRAIT_WIDTH / 2
        val turn = 360 / abs(CharacterCatalog.shared.planes[0].speedDegPerSec)
        for (step in 0..(turn * 4).toInt()) {
            val frame = motion.frame(roster, step / 4.0, false)
            assertEquals(crew.size, frame.glyphs.size)
            for (glyph in frame.glyphs) {
                assertTrue("${glyph.taskId} at ${step / 4.0} s", abs(glyph.point.x - roster.homeX) + glyph.size / 2 <= half)
            }
        }
    }
}
