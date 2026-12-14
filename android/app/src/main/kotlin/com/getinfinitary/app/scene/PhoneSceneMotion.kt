package com.getinfinitary.app.scene

import com.getinfinitary.app.scene.CharacterMachine.Fidget
import com.getinfinitary.kit.PhoneSceneSignal
import com.getinfinitary.kit.PhoneTaskGroup
import kotlin.math.PI
import kotlin.math.cos
import kotlin.math.hypot
import kotlin.math.max
import kotlin.math.min
import kotlin.math.sin

/** The kit's live effect as the crew scene hears it. */
fun PhoneSceneSignal.sceneSignal(): SceneSignal = SceneSignal(
    when (kind) {
        PhoneSceneSignal.Kind.Report -> SceneSignal.Kind.REPORT
        PhoneSceneSignal.Kind.Steer -> SceneSignal.Kind.STEER
        PhoneSceneSignal.Kind.Failed -> SceneSignal.Kind.FAILED
        PhoneSceneSignal.Kind.Usage -> SceneSignal.Kind.USAGE
    },
    taskId, tokens,
)

/**
 * Frame-only state. Board changes are settled once, never stored in the shell's display clock. The scene's render thread
 * advances it while signals and keyboard reads arrive on the main thread, so every entry takes its lock.
 *
 * `uptime` is the clock a drawn frame is stamped with, which [frame] at a touch's time reads: seconds on the clock the
 * phone stamps its touches with (`SystemClock.uptimeMillis() / 1000.0` for a `MotionEvent.eventTime`).
 */
class PhoneSceneMotion(private val uptime: () -> Double = { System.nanoTime() / 1e9 }) : SceneCrew {
    private val lock = Any()

    private class Packet(val taskId: String, val report: Boolean, val started: Double)

    data class RingPoint(val point: Pt, val near: Boolean)

    data class Mark(
        val task: SceneTask, val computerID: String, val center: Pt, val point: Pt, val parts: List<String>,
        /** Its rings as drawn round the mark, each point marked near when it lies in front of the mark. */
        val rings: List<List<RingPoint>>,
        /** How much of the gem is wired, and its turn. */
        val gem: Double, val spin: Double,
    ) {
        val id get() = computerID + ":" + task.id
    }

    data class Flight(val point: Pt, val strength: Double)
    data class Link(val from: Pt, val to: Pt, val review: Boolean)

    class Frame(
        /** Every crewmate drawn, far first; the frame's own copies, which nothing changes after it is made. */
        val glyphs: List<SceneGlyph>,
        val marks: List<Mark>,
        val packets: List<Flight>,
        val links: List<Link>,
        /** The hairline joining neighbouring fixed stars within one corner of the sky, by task id, drawn under the crew. */
        val starJoins: List<Pair<String, String>> = emptyList(),
        /** The large fleet's star dust along each galaxy's arms, drawn under everything else. */
        val dust: List<PhoneLargeFleet.Dust> = emptyList(),
    )

    private class Base(val blocker: String, val origin: Pt, val slot: Pt)

    private class Member(var glyph: SceneGlyph, var arrived: Double, val spawnDuration: Double) {
        var left: Double? = null
        var leaveFrom: Pt? = null
        var companion = Pt.ZERO
        var companionDepth = 0.0
        var companionBase: Base? = null
        var dropped = false
        var flickerAt = Double.NEGATIVE_INFINITY; var boost = 0.0; var failedAt = Double.NEGATIVE_INFINITY

        /** A fixed star's blend and its place in the sky from its computer's center, easing there. */
        var star = 0.0
        var starPlace: Pt? = null

        /** Where it was drawn last, star and circle included: a departure leaves from there. */
        var drawn: Pt? = null
    }

    private class MarkPlace(val orbit: SceneOrbit, val center: Pt)
    private class Circle(val cue: PhoneSceneCompanions.Cue, val share: Double, val time: Double, val scale: Double)
    private class Position(val point: Pt, val depth: Double, val orbit: SceneOrbit?)
    private class Snapshot(val point: Pt, val depth: Double, val orbit: SceneOrbit?)

    private val members = HashMap<String, Member>()
    private var generation: Int? = null
    private var rosterReady = false
    private var time = 0.0
    private var last: Double? = null
    private val computerTime = HashMap<String, Double>()
    private val packets = ArrayList<Packet>()

    /** Each program ring's place on its computer's first orbit, gliding as the crew's do. */
    private var markOrbits = HashMap<String, MarkPlace>()
    private var home: Pt? = null
    private val drawingBooks = HashMap<String, SeatBook>()

    /** Each formation's switch into the large fleet's galaxy and its crew's places along the arms. */
    private val fleets = HashMap<String, PhoneLargeFleet.Switch>()
    private val arms = HashMap<String, PhoneLargeFleet.Arms>()
    private var ride = CharacterWarp.Ride()

    /** The warp the crew ride this frame and how many ride it, for the backdrop under them. */
    private var playing: CharacterWarp.Frame? = null
    private var riding = 0
    private var blast = CharacterSupernova.Ride()

    /** The supernova the home crew are kicked by this frame, for the blast under them. */
    private var exploding: CharacterSupernova.Frame? = null
    val supernova: CharacterSupernova.Frame? get() = synchronized(lock) { exploding }
    private var sky = CharacterMeteors.Ride()

    /** The meteor fidget lighting the home crew this frame, for the sky round them. */
    private var falling: CharacterMeteors.Frame? = null
    val meteors: CharacterMeteors.Frame? get() = synchronized(lock) { falling }
    private var latest = Frame(emptyList(), emptyList(), emptyList(), emptyList())
    val warp: CharacterWarp.Frame? get() = synchronized(lock) { playing }
    val riders: Int get() = synchronized(lock) { riding }

    /** The last frame drawn, which touch, the keyboard and accessibility read between frames. */
    val current: Frame get() = synchronized(lock) { latest }

    /**
     * The frames drawn over the last half second, each with the uptime it was drawn at, so a touch finds the frame that
     * was on screen when the finger landed rather than the one drawn when its tap was recognized.
     */
    private val drawn = ArrayList<Pair<Double, Frame>>()

    /** The frame drawn last at or before `uptime` (a touch's time), or the oldest kept when it is older still. */
    fun frame(at: Double): Frame = synchronized(lock) {
        drawn.lastOrNull { it.first <= at }?.second ?: drawn.firstOrNull()?.second ?: latest
    }

    override fun receive(signal: SceneSignal) = synchronized(lock) { receiveLocked(signal) }

    fun receive(signal: PhoneSceneSignal) = receive(signal.sceneSignal())

    private fun receiveLocked(signal: SceneSignal) {
        val member = members[signal.taskId] ?: return
        if (member.glyph.unknown || member.left != null) return
        when (signal.kind) {
            SceneSignal.Kind.REPORT, SceneSignal.Kind.STEER -> packets += Packet(signal.taskId, signal.kind == SceneSignal.Kind.REPORT, time)
            SceneSignal.Kind.FAILED -> member.failedAt = time
            SceneSignal.Kind.USAGE -> {
                member.boost = max(CharacterFlicker.intensity(signal.tokens), member.boost * CharacterFlicker.envelope(time - member.flickerAt))
                member.flickerAt = time
            }
        }
    }

    fun discardEffects() = synchronized(lock) { discardLocked() }

    private fun discardLocked() {
        packets.clear()
        val iterator = members.values.iterator()
        while (iterator.hasNext()) {
            val member = iterator.next()
            if (member.left != null) { iterator.remove(); continue }
            member.arrived = Double.NEGATIVE_INFINITY
            member.glyph.alpha = 1.0; member.glyph.unfold = 1.0
            member.boost = 0.0; member.failedAt = Double.NEGATIVE_INFINITY
        }
    }

    /**
     * `warp` is the warp the first mate plays (CharacterWarp.frame), `supernova` its supernova (CharacterSupernova.frame)
     * and `meteors` its meteor fidget (CharacterMeteors.frame), each null when none. `now` is seconds on the scene's clock.
     */
    fun frame(
        roster: PhoneSceneRoster, now: Double, settled: Boolean, warp: CharacterWarp.Frame? = null,
        supernova: CharacterSupernova.Frame? = null, meteors: CharacterMeteors.Frame? = null,
    ): Frame = synchronized(lock) { frameLocked(roster, now, settled, warp, supernova, meteors) }

    private fun frameLocked(
        roster: PhoneSceneRoster, now: Double, settled: Boolean, playingWarp: CharacterWarp.Frame?,
        bursting: CharacterSupernova.Frame?, raining: CharacterMeteors.Frame?,
    ): Frame {
        val dt = min(0.05, max(0.0, now - (last ?: now))); last = now; time = now
        if (settled) { ride = CharacterWarp.Ride(); blast = CharacterSupernova.Ride(); sky = CharacterMeteors.Ride() }
        val warp = if (settled) null else ride.resolve(playingWarp, now)
        playing = warp
        val supernova = if (settled) null else blast.resolve(bursting, now)
        exploding = supernova
        val meteors = if (settled) null else sky.resolve(raining, now)
        falling = meteors
        if (generation != roster.generation) rosterReady = false
        val initial = generation != roster.generation || !rosterReady
        if (initial) {
            members.clear(); packets.clear(); computerTime.clear(); drawingBooks.clear(); fleets.clear(); arms.clear()
            generation = roster.generation; home = null
        }
        val firstmate = Pt(roster.homeX, roster.height / 2)
        home?.let { home ->
            val shift = firstmate - home
            if (shift.x != 0.0 || shift.y != 0.0) {
                for (member in members.values) {
                    member.glyph.point = member.glyph.point + shift
                    member.glyph.center = member.glyph.center + shift
                    member.leaveFrom = member.leaveFrom?.let { it + shift }
                }
            }
        }
        home = firstmate
        if (roster.sequence >= 0 && roster.inReach) rosterReady = true
        val target = LinkedHashMap<String, SceneGlyph>(); val marks = ArrayList<Mark>()
        val parts = roster.computers.flatMap { it.programParts }.toSet()
        val cues = PhoneSceneCompanions.cues(roster.tasks, parts, roster::groupID)
        val circles = HashMap<String, Circle>()
        // Each computer hangs its own constellation over its own orbits: places from its center, and the joins.
        val starPlaces = HashMap<String, Pt>(); val starJoins = ArrayList<Pair<String, String>>()
        // Re-spacing and a resized orbit glide each crewmate around its orbit, never straight across it.
        val eased = if (initial || settled) 1.0 else min(1.0, dt * 6)
        val markPlaces = HashMap<String, MarkPlace>()
        val dust = ArrayList<PhoneLargeFleet.Dust>()
        val groups = roster.computers.map { it.id }.toSet()
        for (id in fleets.keys.toList()) if (id !in groups) {
            fleets.remove(id); arms.remove(id); computerTime.remove(id); drawingBooks.remove(id)
        }
        for (computer in roster.computers) {
            val turning = computer.reachable && !settled
            // A warp lends the home crew its lead, which stays where the warp leaves it; other computers keep their pace.
            val travel = if (computer.id == "home") warp?.let { CharacterWarp.crewTravel(it.variant, it.sp) } ?: 1.0 else 1.0
            if (turning) computerTime[computer.id] = (computerTime[computer.id] ?: 0.0) + dt * travel
            val localTime = computerTime[computer.id] ?: 0.0; val center = Pt(computer.x, roster.height / 2)
            val counts = computer.book.counts
            // Past 48 crew this formation takes the large fleet's galaxy on its own count (PhoneLargeFleet).
            val firstFrame = fleets[computer.id] == null
            val fleet = fleets[computer.id] ?: PhoneLargeFleet.Switch(); val arm = arms[computer.id] ?: PhoneLargeFleet.Arms()
            val spiral = PhoneLargeFleet.phase(localTime); val reach = PhoneSceneRoster.ringScale * computer.share
            fun orbit(plane: Int, slot: Double, key: String): SceneOrbit {
                val rate = CharacterCatalog.shared.planes[plane].speedDegPerSec * PI / 180
                return SceneOrbit(
                    plane.toDouble(), slot - localTime * rate, PhoneSceneRoster.planeRadius(plane, counts) * computer.share,
                    if (turning) -dt * travel * rate else 0.0, fleet.blend, arm.along(key), spiral, reach,
                )
            }
            fun place(orbit: SceneOrbit, around: Pt): Pair<Pt, Double> {
                val projected = PhoneSceneRoster.projected(orbit)
                return Pt(around.x + projected.point.x, around.y + projected.point.y) to projected.depth
            }
            var book = (drawingBooks[computer.id] ?: computer.book).copy()
            book.synchronize(computer.book)
            val ids = computer.tasks.map { it.id }.toSet(); val stars = computer.pinned.toSet()
            // A fixed star neither circles nor is circled: a wait on one, or by one, keeps its slot and its arrow.
            val eligible = cues.filter { (id, cue) ->
                cue.circles && id in ids && cue.blocker in ids && id !in stars && cue.blocker !in stars &&
                    (initial || settled || (members[id]?.glyph?.unfold == 1.0 && members[cue.blocker]?.glyph?.unfold == 1.0))
            }
            // A fixed star gives up its seat, so the crew left on its orbit close the gap; it keeps its orbit membership.
            val excluded = HashSet<String>().apply { addAll(computer.programParts); addAll(eligible.keys); addAll(stars) }
            // No bound holds a circle in: only a blocker without a seat leaves its group on the main orbit for this
            // frame. Each pass removes a group, so resolution always terminates.
            val startingSeats = book
            while (true) {
                book = startingSeats.copy()
                book.show(excluded.toSet())
                val rejected = HashSet<String>()
                for ((blocker, group) in eligible.entries.filter { it.key in excluded }.groupBy { it.value.blocker }) {
                    if (book.crew[blocker] == null) rejected.addAll(group.map { it.key })
                }
                if (rejected.isEmpty()) break
                excluded.removeAll(rejected)
            }
            drawingBooks[computer.id] = book
            val landed = if (initial || settled || !computer.reachable) computer.tasks.size else computer.tasks.count { task ->
                members[task.id]?.let { now - it.arrived >= it.spawnDuration } ?: false
            }
            fleet.step(
                computer.tasks.size, !PhoneLargeFleet.large(landed), now,
                settled || initial || (firstFrame && !computer.reachable), computer.reachable,
            )
            if (fleet.usesArms) {
                if (computer.reachable || firstFrame) {
                    arm.seat(
                        CharacterCatalog.shared.planes.indices.map { plane ->
                            book.crew.filter { it.value.plane == plane && it.key !in excluded }.map { it.key to it.value.slot } +
                                if (plane == 0) book.marks.map { "mark:" + it.key to it.value } else emptyList()
                        },
                        eased,
                    )
                }
                arms[computer.id] = arm
            } else arms.remove(computer.id)
            fleets[computer.id] = fleet
            dust += PhoneLargeFleet.dust(center, reach, fleet.blend, spiral, fleet.time, fleet.still, if (computer.reachable) 1.0 else 0.45)
            val sky = computer.sky
            val scale = PhoneSceneRoster.ringScale * computer.share
            for ((index, id) in computer.pinned.withIndex()) {
                starPlaces[id] = Pt(sky.points[index].x * scale, sky.points[index].y * scale)
            }
            if (CharacterCatalog.shared.fixedStars.joined) {
                starJoins += sky.joins.map { computer.pinned[it.first] to computer.pinned[it.second] }
            }
            // In the galaxy a circle round a crewmate, and a program's rings, shrink with the arm's glyphs (the captain's choice).
            val glyphPx = SceneGlyph.px(computer.id, computer.tasks.size, false)
            fun circleScale(plane: Int) = PhoneLargeFleet.glyphShare(arm.seats(plane), computer.share, glyphPx, fleet.blend)
            for ((id, cue) in eligible) if (id in excluded) {
                circles[id] = Circle(cue, computer.share, localTime, circleScale(book.crew[cue.blocker]?.plane ?: 0))
            }
            val positions = HashMap<String, Position>()
            for ((id, seat) in book.crew) {
                val at = orbit(seat.plane, seat.slot, id); val (point, depth) = place(at, center)
                positions[id] = Position(point, depth, at)
            }
            for (program in computer.programs) {
                val slot = book.marks[program.id] ?: continue
                val markID = computer.id + ":" + program.task.id
                var root = MarkPlace(orbit(0, slot, "mark:" + program.id), center)
                val had = markOrbits[markID]
                if (had != null && eased < 1) {
                    val gliding = had.orbit.copy()
                    glide(gliding, root.orbit, eased)
                    root = MarkPlace(gliding, Pt(had.center.x + (center.x - had.center.x) * eased, had.center.y + (center.y - had.center.y) * eased))
                }
                markPlaces[markID] = root
                val (rootPoint, _) = place(root.orbit, root.center)
                // Each running part circles its program's mark on a tilted ring, nearer when it swings in front.
                val moon = circleScale(0)
                for (part in program.places(localTime)) {
                    positions[part.id] = Position(Pt(rootPoint.x + part.x * moon, rootPoint.y + part.y * moon), 0.65 + part.z * moon / 512, null)
                }
                val steps = 48
                val rings = program.rings.map { ring ->
                    (0..steps).map { i ->
                        val at = PhoneSceneRoster.Program.point(ring, 2 * PI * i / steps)
                        RingPoint(Pt(rootPoint.x + at[0] * moon, rootPoint.y + at[1] * moon), at[2] > 0)
                    }
                }
                marks += Mark(
                    program.task, computer.id, root.center, rootPoint, program.parts.map { it.id }, rings, program.share,
                    localTime * CharacterCatalog.shared.program["gemSpinRadS"]!!,
                )
            }
            for (task in computer.tasks) {
                val position = positions[task.id] ?: continue
                val programPart = task.id in computer.programParts
                val taskPx = SceneGlyph.px(computer.id, computer.tasks.size, programPart)
                val unknown = PhoneSceneRoster.unknown(task, computer)
                // A background wait keeps it working at an idle pace, banked, as on the desktop.
                val wait = if (unknown) null else PhoneSceneRoster.wait(task)
                val hot = !unknown && wait == null && PhoneSceneRoster.working(task)
                target[task.id] = SceneGlyph(task, position.point, center).also {
                    it.orbit = position.orbit; it.group = computer.id; it.depth = position.depth
                    it.spin = localTime * (if (hot) 1.6 else 0.35); it.work = if (hot) 1.0 else 0.0
                    it.unknown = unknown; it.programPart = programPart
                    it.wait = if (wait == null) 0.0 else 1.0; it.job = if (wait == "job") 1.0 else 0.0
                    it.batch = wait == "batch" || wait == "batch-running"; it.batchRunning = wait == "batch-running"
                    it.captain = if (task.group == PhoneTaskGroup.`waiting`) 1.0 else 0.0; it.captainSince = now
                    // In the galaxy a crewmate shrinks only once its arm fills, as on the desktop; the glide's shimmer lights it.
                    it.flash = fleet.shimmer
                    it.px = taskPx * PhoneLargeFleet.glyphShare(arm.seats(book.crew[task.id]?.plane ?: 0), computer.share, taskPx, fleet.blend)
                }
            }
        }
        markOrbits = markPlaces
        val orbit = CharacterCatalog.shared.orbit
        for ((id, glyph) in target) {
            val member = members.getOrPut(id) {
                Member(
                    glyph.copy(), if (initial || settled || glyph.unknown) Double.NEGATIVE_INFINITY else now,
                    duration(orbit["spawnMs"]!!, glyph, firstmate),
                )
            }
            member.left = null; member.leaveFrom = null
            if (!glyph.unknown) {
                member.glyph.point = member.glyph.point - member.companion
                member.glyph.depth -= member.companionDepth
            }
            val had = member.glyph
            val next = glyph
            if (glyph.unknown && !initial) {
                // Shift by the center's own move, so an unmoved computer leaves the frozen point exact.
                next.point = Pt(had.point.x + (glyph.center.x - had.center.x), had.point.y + (glyph.center.y - had.center.y))
                next.spin = had.spin
            } else if (!initial && !settled) next.spin = had.spin + dt * (if (glyph.work > 0) 1.6 else 0.35)
            next.work = had.work + (glyph.work - had.work) * eased
            next.wait = had.wait + (glyph.wait - had.wait) * eased
            // The wires' color only moves while it waits, so a wait ending keeps its hue as the ring fades.
            next.job = if (glyph.wait > 0) had.job + (glyph.job - had.job) * eased else had.job
            // The beacon eases in with the heat; its breath starts from the faintest light when the wait begins.
            val captain = had.captain + (glyph.captain - had.captain) * eased
            next.captainSince = if (glyph.captain > 0 && had.captain < 0.001) now else had.captainSince
            next.captain = captain
            val arrive = if (settled || glyph.unknown) 1.0 else clamp01((now - member.arrived) / member.spawnDuration)
            next.unfold = if (glyph.unknown) had.unfold else if (arrive >= 1) 1.0 else clamp01((arrive - 0.55) / 0.45)
            if (arrive < 1) {
                next.point = travel(firstmate, glyph.point, easeInOut(arrive)); next.alpha = min(1.0, arrive * 4)
            } else if (!initial && !settled && !glyph.unknown) {
                val from = had.orbit; val goal = glyph.orbit
                if (from != null && goal != null) {
                    val place = from.copy()
                    glide(place, goal, eased)
                    val center = Pt(had.center.x + (glyph.center.x - had.center.x) * eased, had.center.y + (glyph.center.y - had.center.y) * eased)
                    val projected = PhoneSceneRoster.projected(place)
                    next.orbit = place; next.center = center; next.depth = projected.depth
                    next.point = Pt(center.x + projected.point.x, center.y + projected.point.y)
                } else {
                    next.point = Pt(had.point.x + (glyph.point.x - had.point.x) * eased, had.point.y + (glyph.point.y - had.point.y) * eased)
                }
            } else if (glyph.unknown && !initial) {
                next.orbit = had.orbit
            }
            next.flicker = if (settled || glyph.unknown) 0.0 else member.boost * CharacterFlicker.envelope(now - member.flickerAt)
            next.nudge = if (settled || glyph.unknown) 0.0 else max(0.0, 1 - (now - member.failedAt) / 0.6)
            member.glyph = next
        }
        val leaving = members.entries.iterator()
        while (leaving.hasNext()) {
            val (id, member) = leaving.next()
            if (target.containsKey(id)) continue
            if (settled || initial) { leaving.remove(); continue }
            if (member.left == null) {
                member.left = now; member.leaveFrom = member.drawn ?: member.glyph.point
                member.dropped = roster.allTasks.firstOrNull { it.id == id }?.status == "dropped"
            }
            val duration = if (member.dropped) orbit["awayMs"]!! / 1000 else duration(orbit["homeMs"]!!, member.glyph, firstmate, member.leaveFrom)
            val progress = clamp01((now - member.left!!) / duration)
            if (progress >= 1) { leaving.remove(); continue }
            member.glyph.alpha = 1 - progress; member.glyph.unfold = 1 - progress
            val from = member.leaveFrom ?: member.glyph.point
            val destination = if (member.dropped) Pt(from.x, from.y - 30) else firstmate
            member.glyph.point = travel(from, destination, easeInOut(progress))
        }
        // Keep base-orbit easing and companion easing independent. Unknown computers keep their already-painted frame,
        // and a returning crewmate glides back, never jumps.
        val bases = HashMap<String, Snapshot>(members.size)
        for ((id, member) in members) bases[id] = Snapshot(member.glyph.point, member.glyph.depth, member.glyph.orbit)
        for ((id, member) in members) {
            if (member.glyph.unknown || member.left != null) continue
            var offset = Pt.ZERO; var depth = 0.0
            val slot = member.glyph.point
            var base: Base? = null
            val circle = circles[id]; val builder = circle?.let { bases[it.cue.blocker] }; val at = builder?.orbit
            if (circle != null && builder != null && at != null) {
                val radius = PhoneSceneCompanions.radius(circle.share) * circle.scale
                val (delta, z) = PhoneSceneCompanions.offset(circle.cue, at, circle.time, settled, radius)
                base = Base(circle.cue.blocker, builder.point, slot)
                val previous = member.companionBase
                if (previous != null && previous.blocker == circle.cue.blocker && eased < 1) {
                    member.companion = Pt(
                        member.companion.x + builder.point.x - previous.origin.x - (slot.x - previous.slot.x),
                        member.companion.y + builder.point.y - previous.origin.y - (slot.y - previous.slot.y),
                    )
                }
                offset = Pt(builder.point.x + delta.x - member.glyph.point.x, builder.point.y + delta.y - member.glyph.point.y)
                depth = builder.depth + z / (512 * PhoneSceneRoster.ringScale * circle.share) - member.glyph.depth
            }
            member.companionBase = base
            member.companion = Pt(
                member.companion.x + (offset.x - member.companion.x) * eased,
                member.companion.y + (offset.y - member.companion.y) * eased,
            )
            member.companionDepth += (depth - member.companionDepth) * eased
            member.glyph.point = member.glyph.point + member.companion
            member.glyph.depth += member.companionDepth
        }
        if (settled) discardLocked()
        // A new scene hangs its stars at once, as it seats its crew; a settled frame holds them steady.
        val shown = applyStars(starPlaces, now, settled || initial, settled, dt)
        for ((id, member) in members) member.drawn = shown[id]?.point
        val glyphs = members.values.mapTo(ArrayList(members.size)) { shown[it.glyph.taskId] ?: it.glyph.copy() }
        riding = 0
        if (warp != null) riding = ride(glyphs, warp, roster, firstmate, members.mapValues { it.value.companion })
        if (supernova != null) {
            for (glyph in glyphs) if (rides(glyph)) CharacterSupernova.kick(glyph, firstmate, supernova, PhoneSceneRoster.ringScale)
        }
        if (meteors != null) {
            val lights = CharacterMeteors.crewLights(meteors, PhoneSceneRoster.ringScale)
            for (glyph in glyphs) if (rides(glyph)) CharacterMeteors.light(glyph, firstmate, meteors, lights, PhoneSceneRoster.ringScale)
        }
        glyphs.sortBy { it.depth }
        val byId = HashMap<String, SceneGlyph>(); for (glyph in glyphs) byId[glyph.taskId] = glyph
        val byKey = HashMap<String, SceneGlyph>(); for (glyph in glyphs) byKey[glyph.task.key] = glyph
        val links = ArrayList<Link>()
        for (glyph in glyphs) {
            glyph.task.reviewOf?.let { review -> byId[review]?.let { links += Link(glyph.point, it.point, true) } }
            for (key in glyph.task.blockedBy) {
                val blocker = byKey[key] ?: continue
                if (blocker.task.reviewOf != glyph.taskId && glyph.task.reviewOf != blocker.taskId) links += Link(glyph.point, blocker.point, false)
            }
        }
        packets.removeAll { packet ->
            val glyph = byId[packet.taskId] ?: return@removeAll true
            now - packet.started >= duration(orbit["packetMs"]!!, glyph, firstmate)
        }
        val flying = packets.mapNotNull { packet ->
            val glyph = byId[packet.taskId] ?: return@mapNotNull null
            if (glyph.unknown) return@mapNotNull null
            val progress = clamp01((now - packet.started) / duration(orbit["packetMs"]!!, glyph, firstmate))
            // A part's report goes to its program's ring, which carries the program's word home.
            val toward = marks.firstOrNull { it.computerID == glyph.group && packet.taskId in it.parts }?.point ?: firstmate
            Flight(
                travel(if (packet.report) glyph.point else toward, if (packet.report) toward else glyph.point, easeInOut(progress)),
                sin(progress * PI),
            )
        }
        val lit = glyphs.filter { it.star > 0.01 }.map { it.taskId }.toSet()
        latest = Frame(glyphs, marks, flying, links, starJoins.filter { it.first in lit && it.second in lit }, dust)
        val drawnAt = uptime()
        drawn += drawnAt to latest
        val stale = drawn.indexOfFirst { drawnAt - it.first <= 0.5 }
        if (stale > 0) drawn.subList(0, stale).clear()
        return latest
    }

    /**
     * Ease each pinned crewmate to its place in the sky and back, as the desktop's applyStars: it rises once it has
     * arrived, a little nearer than the orbit's middle; one leaving keeps its glint fading where it hangs. Returns a copy
     * of every drawn glyph the stars move, keyed by task id; the members keep their orbit places, so a star returning to
     * a seat glides back from the orbit it never left.
     */
    private fun applyStars(places: Map<String, Pt>, now: Double, snap: Boolean, settled: Boolean, dt: Double): Map<String, SceneGlyph> {
        val tuning = CharacterCatalog.shared.fixedStars
        val blend = if (snap) 1.0 else min(dt * tuning.blendRate, 1.0); val glide = if (snap) 1.0 else min(dt * tuning.placeRate, 1.0)
        val drawn = HashMap<String, SceneGlyph>()
        for ((id, member) in members) {
            val place = places[id]
            if (member.left == null && !member.glyph.unknown) {
                val target = if (place != null && member.glyph.unfold >= 1) 1.0 else 0.0
                member.star += (target - member.star) * blend
                if (target == 0.0 && member.star < 0.001) member.star = 0.0
                if (place != null) {
                    val at = member.starPlace
                    member.starPlace = if (member.star < 0.02 || at == null) place else Pt(at.x + (place.x - at.x) * glide, at.y + (place.y - at.y) * glide)
                }
            }
            val at = member.starPlace
            if (member.star <= 0 || at == null) continue
            val k = member.star * member.star * (3 - 2 * member.star)
            val glyph = member.glyph.copy()
            if (member.left == null) {
                val point = Pt(glyph.center.x + at.x, glyph.center.y + at.y)
                glyph.point = Pt(glyph.point.x + (point.x - glyph.point.x) * k, glyph.point.y + (point.y - glyph.point.y) * k)
                glyph.depth += (tuning.depth - glyph.depth) * k
            }
            glyph.star = k
            glyph.twinkle = PhoneFixedStars.twinkle(PhoneFixedStars.seed(id), now, settled)
            drawn[id] = glyph
        }
        return drawn
    }

    companion object {
        /**
         * The warp's riders, on the drawn frame only: every home crewmate on its orbit, opened face-on and drawn in as the
         * tunnel and sphere do, then moved by CharacterWarp.ride. Returns how many ride.
         */
        private fun ride(glyphs: List<SceneGlyph>, warp: CharacterWarp.Frame, roster: PhoneSceneRoster, home: Pt, offsets: Map<String, Pt>): Int {
            val flat = if (warp.variant == Fidget.TUNNEL) warp.k else 0.0
            val shrink = 1 - (if (warp.variant == Fidget.TUNNEL) 0.12 else if (warp.variant == Fidget.SPHERE) 0.05 else 0.0) * warp.k
            val riders = glyphs.filter { rides(it) }
                .sortedWith(compareBy<SceneGlyph>({ roster.order[it.taskId] ?: Int.MAX_VALUE }, { it.taskId }))
            for ((index, glyph) in riders.withIndex()) {
                val orbit = glyph.orbit
                val offset = offsets[glyph.taskId] ?: Pt.ZERO
                if (orbit != null && offset.x == 0.0 && offset.y == 0.0) {
                    val projected = PhoneSceneRoster.projected(orbit, flat, shrink)
                    glyph.point = Pt(glyph.center.x + projected.point.x, glyph.center.y + projected.point.y)
                    glyph.depth = projected.depth
                }
                CharacterWarp.ride(glyph, index, riders.size, home, warp, PhoneSceneRoster.ringScale)
            }
            return riders.size
        }

        /** A home crewmate on its orbit, which a warp or a supernova takes along; a fixed star holds its place. */
        private fun rides(g: SceneGlyph): Boolean =
            !g.unknown && !g.programPart && g.star < 0.5 && g.unfold >= 1 && g.alpha >= 1 && g.orbit != null && g.group == "home"

        /** Ride the plane's turn, then close on the target by the nearest way round, its radius and plane with it. */
        internal fun glide(place: SceneOrbit, goal: SceneOrbit, eased: Double) {
            place.angle += goal.turn
            var gap = goal.angle - place.angle
            gap -= SeatBook.swiftRound(gap / (2 * PI)) * 2 * PI
            place.angle += gap * eased
            place.radius += (goal.radius - place.radius) * eased
            place.plane += (goal.plane - place.plane) * eased
            place.turn = goal.turn
            place.galaxy = goal.galaxy; place.along = goal.along; place.spiral = goal.spiral; place.reach = goal.reach
        }

        private fun duration(base: Double, glyph: SceneGlyph, home: Pt, from: Pt? = null): Double {
            if (glyph.group == "home") return base / 1000
            val trip = CharacterCatalog.shared.remoteTrip; val at = from ?: glyph.point
            val distance = hypot(at.x - home.x, at.y - home.y)
            val extra = (trip["acrossMs"]!! - CharacterCatalog.shared.orbit["spawnMs"]!!) * (distance - trip["homeDistancePx"]!!) /
                (trip["acrossPx"]!! - trip["homeDistancePx"]!!)
            return (base + max(0.0, extra)) / 1000
        }

        fun travel(a: Pt, b: Pt, t: Double): Pt {
            val dx = b.x - a.x; val dy = b.y - a.y; val q = 1 - t
            val first = Pt(a.x + (dx * cos(0.8) - dy * sin(0.8)) * 0.38, a.y + (dy * cos(0.8) + dx * sin(0.8)) * 0.38)
            val second = Pt(b.x - dx * 0.22 - dy * 0.1, b.y - dy * 0.22 + dx * 0.1)
            return Pt(
                q * q * q * a.x + 3 * q * q * t * first.x + 3 * q * t * t * second.x + t * t * t * b.x,
                q * q * q * a.y + 3 * q * q * t * first.y + 3 * q * t * t * second.y + t * t * t * b.y,
            )
        }
    }
}
